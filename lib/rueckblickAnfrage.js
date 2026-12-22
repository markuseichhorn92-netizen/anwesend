'use strict';

/**
 * A-0522 „Mein Jahresrückblick“ per QR-Code (Seite /jahr): Mitglied gibt E-Mail + Geburtsdatum ein, bekommt den Rückblick auf der Seite.
 * -----------------------------------------------------------------------------
 * Schalter (Standard AUS):
 *   RUECKBLICK_ANFRAGE        = 1 | an     Seite + Schnittstelle erreichbar (sonst „aus“, nichts passiert)
 *   RUECKBLICK_ANFRAGE_MODUS  = sofort (A, Standard) | code (B) | mail (C)
 *       sofort: nach E-Mail + Geburtsdatum sofort anzeigen
 *       code:   Anzeige sofort, Körperanalyse + Kraftwerte erst nach 6-stelligem Code, der per E-Mail an die HINTERLEGTE Adresse geht
 *       mail:   nichts auf der Seite; der Link kommt per E-Mail an die hinterlegte Adresse (Antwort der Seite immer gleich)
 *
 * Sicherheit: Treffer / kein Treffer / zu wenig Besuche / abgemeldet liefern DIESELBE Antwort (+ gleiche Mindestdauer);
 * Rate-Limit je Adresse (5/h), je IP (30/h, Studio-WLAN teilt eine IP) und global; Adresse nur als Hash im Speicher;
 * keine Werte in URL oder Logs; Sitzung 30 Min (Scope rueckblick); Honeypot + Mindest-Ausfüllzeit gegen Bots.
 * Doppelversand-Schutz: Merker rueckblick:gesendet:<id> = 'seite' (derselbe wie in A-0521, lib/rueckblickMail).
 */

const crypto = require('node:crypto');

const D = {
  M: function () { return require('./members'); },
  RB: function () { return require('./waRueckblick'); },
  SP: function () { return require('./rueckblickSpeicher'); },
  store: function () { return require('./store'); },
  code: function () { return require('./loginCode'); },
  mailModul: function () { try { return require('./rueckblickMail'); } catch (e) { return null; } },
  warte: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
  now: function () { return Date.now(); },
};

const SESSION_SEC = 1800;
const MERKER_TTL = 90 * 86400;
const NEUTRAL = 'Dazu haben wir nichts gefunden – prüf E-Mail und Geburtsdatum oder frag an der Theke.';
const TEXT = {
  nichts: NEUTRAL,
  eingabe: 'Bitte gib deine E-Mail-Adresse und dein Geburtsdatum ein.',
  zuViele: 'Das waren zu viele Versuche. Bitte probier es in einer Stunde noch einmal – oder frag an der Theke.',
  aus: 'Der Jahresrückblick ist gerade nicht über diese Seite erreichbar. Frag an der Theke oder schreib Lena „Mein Jahresrückblick“.',
  mailGesendet: 'Wenn zu deinen Angaben ein Mitglied gehört, schicken wir den Link per E-Mail an die hinterlegte Adresse.',
};

function an() { const s = String(process.env.RUECKBLICK_ANFRAGE || '0').trim().toLowerCase(); return s === '1' || s === 'an' || s === 'ja' || s === 'true'; }
function modus() { const s = String(process.env.RUECKBLICK_ANFRAGE_MODUS || 'sofort').trim().toLowerCase(); return s === 'code' || s === 'b' ? 'code' : (s === 'mail' || s === 'c' ? 'mail' : 'sofort'); }
function failMs() { const n = parseInt(process.env.RUECKBLICK_ANFRAGE_FAIL_MS, 10); return isFinite(n) && n >= 0 ? n : 4000; }
function limits() {
  const p = function (k, d) { const n = parseInt(process.env[k], 10); return n > 0 ? n : d; };
  return { adresse: p('RUECKBLICK_ANFRAGE_MAX_ADRESSE', 5), ip: p('RUECKBLICK_ANFRAGE_MAX_IP', 30), gesamt: p('RUECKBLICK_ANFRAGE_MAX_GESAMT', 400) };
}

function hash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24); }
function tokHash(t) { return hash('rbt:' + t); }

/** Geburtsdatum aus TT.MM.JJJJ | JJJJ-MM-TT | TTMMJJJJ → 'JJJJ-MM-TT' oder null (prüft, dass es das Datum gibt). */
function datumParsen(s) {
  s = String(s == null ? '' : s).trim();
  let j, m, t, x;
  if ((x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { j = +x[1]; m = +x[2]; t = +x[3]; }
  else if ((x = /^(\d{1,2})[.\/\s-](\d{1,2})[.\/\s-](\d{4})$/.exec(s))) { t = +x[1]; m = +x[2]; j = +x[3]; }
  else if ((x = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) { t = +x[1]; m = +x[2]; j = +x[3]; }
  else return null;
  if (j < 1900 || j > new Date().getUTCFullYear() || m < 1 || m > 12 || t < 1 || t > 31) return null;
  const d = new Date(Date.UTC(j, m - 1, t));
  if (d.getUTCFullYear() !== j || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== t) return null;
  return String(j) + '-' + String(m).padStart(2, '0') + '-' + String(t).padStart(2, '0');
}
const MAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

async function zaehle(key, max, sek) {
  const S = D.store();
  if (!S.hasStore) return false;                       // ohne Speicher: sperren (fail closed)
  const r = await S.redisPipeline([['INCR', key], ['EXPIRE', key, String(sek)]]);
  return (parseInt(Array.isArray(r) ? r[0] : r, 10) || 0) <= max;
}

/** Antwort mit Mindestdauer (Fehler/Nicht-Treffer gleich lang wie ein echter Anlauf – kein Zeit-Orakel). */
async function mitMindestdauer(t0, antwort, ms) {
  const rest = ms - (D.now() - t0);
  if (rest > 0) await D.warte(rest + Math.floor(Math.random() * 600));
  return antwort;
}
const mailAntwort = function () { return { status: 200, body: { ok: true, mail: true, message: TEXT.mailGesendet } }; };
const nichts = function () { return { status: 200, body: { ok: false, error: 'nichts_gefunden', message: TEXT.nichts } }; };

/**
 * Anfrage. inp: { email, dob, hp (Honigtopf), dauerMs (Ausfüllzeit im Browser), ip, host }
 * → { status, body }  – body nie mit Werten außer dem Sitzungs-Token bei Erfolg.
 */
async function anfragen(inp) {
  const t0 = D.now();
  if (!an()) return { status: 200, body: { ok: false, error: 'aus', message: TEXT.aus } };
  const fMs = failMs();
  inp = inp || {};
  // Bot-Schutz: Honigtopf gefüllt oder in unter 1,5 s „ausgefüllt“ → wie „nichts gefunden“, ohne Zählung/Abfrage
  if (String(inp.hp || '') !== '' || (inp.dauerMs != null && Number(inp.dauerMs) < 1500)) return mitMindestdauer(t0, nichts(), fMs);
  const email = String(inp.email || '').trim().toLowerCase();
  const dob = datumParsen(inp.dob);
  if (!MAIL_RE.test(email) || !dob) return { status: 200, body: { ok: false, error: 'eingabe', message: TEXT.eingabe } };
  const L = limits(); const ip = String(inp.ip || 'unbekannt');
  let erlaubt = false;
  try {
    const a = await zaehle('rbanf:e:' + hash(email), L.adresse, 3600);
    const b = await zaehle('rbanf:ip:' + hash(ip), L.ip, 3600);
    const c = await zaehle('rbanf:all', L.gesamt, 3600);
    erlaubt = a && b && c;
  } catch (e) { erlaubt = false; }
  if (!erlaubt) return { status: 429, body: { ok: false, error: 'zu_viele', message: TEXT.zuViele } };

  const M = D.M(); const RB = D.RB(); const SP = D.SP();
  let id = null, member = null;
  try {
    const r = await M.resolveLogin(email, dob);
    member = r && r.member; id = member ? (member.id != null ? member.id : member.customerId) : null;
  } catch (e) { id = null; }
  const md = modus();
  if (id == null) return mitMindestdauer(t0, md === 'mail' ? mailAntwort() : nichts(), fMs);   // Modus C: auch „kein Treffer“ antwortet wie ein Treffer
  id = String(id);
  // C: nichts anzeigen – Link per E-Mail an die HINTERLEGTE Adresse; Antwort für alle gleich
  if (md === 'mail') {
    try { if (!(await SP.istAbgemeldet(id)) && member && member.email) await mailLink(id); } catch (e) {}
    return mitMindestdauer(t0, mailAntwort(), fMs);
  }
  try {
    if (await SP.istAbgemeldet(id)) return mitMindestdauer(t0, nichts(), fMs);
    const rb = await SP.lesen(id);
    // A-0560: mit Schalter gilt nur ein vollständiger Rückblick (beide Quellen da) als frisch – ein lückenhafter oder älterer wird neu berechnet
    const taugt = !require('./trainingstage').on() || (rb && rb.abgleich === true && !rb.unvollstaendig);
    const frisch = rb && taugt && rb.erzeugt && (D.now() - Date.parse(rb.erzeugt)) < 12 * 3600 * 1000;
    if (!frisch) {
      const r = await RB.erzeugen(id, {});
      if (!r || !r.ok) return mitMindestdauer(t0, nichts(), fMs);   // zu wenig Besuche, Fehler … → gleiche Antwort
    }
    const token = await M.createSession(id, SESSION_SEC, { scope: 'rueckblick' });
    if (md === 'code') await D.store().redisPipeline([['SET', 'rbanf:sperre:' + tokHash(token), '1', 'EX', String(SESSION_SEC)]]);
    await D.store().redisPipeline([['SET', 'rueckblick:gesendet:' + id, 'seite', 'EX', String(MERKER_TTL)]]);   // Doppelversand-Schutz (A-0521)
    try { await require('./opsStat').bump('rueckblick_anfrage_seite'); } catch (e) {}
    return { status: 200, body: { ok: true, token: token, ttlSec: SESSION_SEC, scope: 'rueckblick', go: 'home', codeNoetig: md === 'code' } };
  } catch (e) { return mitMindestdauer(t0, nichts(), fMs); }
}

/** Link per E-Mail (A-0521-Modul, falls vorhanden). Hebt dafür kurz den Seiten-Merker auf; schon per WhatsApp/Mail Erhaltene werden nicht doppelt bedient. */
async function mailLink(id) {
  const MM = D.mailModul();
  if (!MM || typeof MM.sendeEine !== 'function') return false;
  const r0 = await D.store().redisPipeline([['GET', 'rueckblick:gesendet:' + id]]);
  const gemerkt = r0 && r0[0];
  if (gemerkt != null && gemerkt !== 'seite') return false;
  if (gemerkt === 'seite') await D.store().redisPipeline([['DEL', 'rueckblick:gesendet:' + id]]);
  const r = await MM.sendeEine(id, { anlass: 'silvester' });
  if (!(r && r.status === 'gesendet') && gemerkt === 'seite') { try { await D.store().redisPipeline([['SET', 'rueckblick:gesendet:' + id, 'seite', 'EX', String(MERKER_TTL)]]); } catch (e) {} }
  return !!(r && r.status === 'gesendet');
}

// ── Modus B: Körperanalyse/Kraftwerte erst nach Code ─────────────────────────────────────────────────
async function gesperrt(token) {
  try { const r = await D.store().redisPipeline([['GET', 'rbanf:sperre:' + tokHash(token)], ['GET', 'rbanf:frei:' + tokHash(token)]]); return !!(r && r[0] != null && r[1] == null); } catch (e) { return true; }   // im Zweifel gesperrt
}
/** Rückblick ohne Körperanalyse/Kraftwerte (Kopie); gesperrt=true, wenn dort etwas war. */
function ohneGesundheit(rb) {
  if (!rb) return rb;
  const c = Object.assign({}, rb);
  const hatte = !!(c.kraft || c.koerper || c.letzteMessung);
  c.kraft = null; c.koerper = null; c.letzteMessung = null;
  if (hatte) c.gesperrt = true;
  return c;
}
/** Code per E-Mail an die hinterlegte Adresse. → { ok, hint } */
async function codeSenden(sessId, token, host) {
  if (!(await zaehle('rbanf:code:' + sessId, 5, 3600))) return { ok: false, error: 'zu_viele' };
  const member = await D.M().getMember(sessId);
  if (!member || !member.email) return { ok: false, error: 'keine_adresse' };
  const r = await D.code().sendLoginCode(member, host, { channel: 'email' });
  if (!r || !r.challenge || r.channel !== 'email') return { ok: false, error: 'nicht_zugestellt' };
  await D.store().redisPipeline([['SET', 'rbanf:ch:' + tokHash(token), r.challenge, 'EX', '600']]);
  const e = String(member.email); const at = e.indexOf('@');
  return { ok: true, hint: at > 0 ? e[0] + '•••' + e.slice(at) : '•••' };
}
async function codePruefen(sessId, token, code) {
  const M = D.M();
  if (!/^\d{4,8}$/.test(String(code || ''))) return { ok: false, error: 'format' };
  const r0 = await D.store().redisPipeline([['GET', 'rbanf:ch:' + tokHash(token)]]);
  const ch = r0 && r0[0];
  if (!ch) return { ok: false, error: 'abgelaufen' };
  const otp = await M.otpGet(ch);
  if (!otp || Date.now() > otp.exp || String(otp.id) !== String(sessId)) return { ok: false, error: 'abgelaufen' };
  otp.tries = (otp.tries || 0) + 1;
  if (otp.tries > 5) { await M.otpDel(ch); return { ok: false, error: 'zu_viele' }; }
  if (M.hashCode(String(code)) !== otp.codeHash) { await M.otpSave(ch, otp, Math.max(1, Math.ceil((otp.exp - Date.now()) / 1000))); return { ok: false, error: 'falsch', versucheUebrig: Math.max(0, 5 - otp.tries) }; }
  await M.otpDel(ch);
  await D.store().redisPipeline([['SET', 'rbanf:frei:' + tokHash(token), '1', 'EX', String(SESSION_SEC)], ['DEL', 'rbanf:ch:' + tokHash(token)]]);
  return { ok: true };
}

// ── „Noch per E-Mail erhalten?“ (nur über die Seite, einmal am Tag) ──────────────────────────────────
async function mailNachfordern(sessId) {
  if (!(await zaehle('rbanf:mail:' + sessId + ':' + new Date(D.now()).toISOString().slice(0, 10), 1, 86400))) return { ok: false, error: 'schon_heute' };
  const member = await D.M().getMember(sessId);
  if (!member || !member.email) return { ok: false, error: 'keine_adresse' };
  return (await mailLink(String(sessId))) ? { ok: true } : { ok: false, error: 'nicht_moeglich' };
}

module.exports = { an, modus, anfragen, datumParsen, ohneGesundheit, gesperrt, codeSenden, codePruefen, mailNachfordern, TEXT, NEUTRAL, SESSION_SEC, D, _intern: { hash, tokHash, limits } };
