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
 *   RUECKBLICK_CODE_VORAB     = 1 | an     A-0585 (nur Modus code + RUECKBLICK_EINWILLIGUNG): mit Kreuz kommt der Code sofort und wird auf /jahr geprüft,
 *                                          BEVOR der Rückblick entsteht und startet (anfragen → schritt:'code' → codePruefen → vorbereiten)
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
  privacy: function () { return require('./privacy'); },
  mailModul: function () { try { return require('./rueckblickMail'); } catch (e) { return null; } },
  warte: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
  now: function () { return Date.now(); },
};

const RBK = require('./waRueckblick');   // nur Festwerte und reine Funktionen; Abrufe laufen über D.RB()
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
function codeVorabAn() { return RBK.einwAn() && modus() === 'code' && /^(1|an|ja|true)$/i.test(String(process.env.RUECKBLICK_CODE_VORAB || '').trim()); }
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
 * Anfrage. inp: { email, dob, hp (Honigtopf), dauerMs (Ausfüllzeit im Browser), einw, vorab (Seite kann den Code-Schritt), ip, host }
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
  const einw = RBK.einwAn(); let kreuz = einw && inp.einw === RBK.EINW_VERSION;   // A-0562: nur das Kreuz zum aktuellen Wortlaut zählt
  if (id == null) return mitMindestdauer(t0, md === 'mail' ? mailAntwort() : nichts(), fMs);   // Modus C: auch „kein Treffer“ antwortet wie ein Treffer
  id = String(id);
  // C: nichts anzeigen – Link per E-Mail an die HINTERLEGTE Adresse; Antwort für alle gleich
  if (md === 'mail') {
    try { if (!(await SP.istAbgemeldet(id)) && member && member.email) await mailLink(id); } catch (e) {}
    return mitMindestdauer(t0, mailAntwort(), fMs);
  }
  try {
    if (await SP.istAbgemeldet(id)) return mitMindestdauer(t0, nichts(), fMs);
    // A-0585: Kreuz gesetzt → erst der Code, dann der Rückblick. Unter 18 gibt es keine Werte, also auch keinen Code.
    let unter18 = false;
    if (kreuz && inp.vorab === true && codeVorabAn()) {
      if (!RBK.minderjaehrig(dob)) return await codeSchritt(id, inp.host);
      kreuz = false; unter18 = true;
    }
    // Ohne Code-Schranke (Modus A) gilt das Kreuz sofort, mit Code erst nach dem richtigen Code (codePruefen)
    if (kreuz && md === 'sofort') await einwilligen(id, true, 'jahr-seite');
    if (!(await aktuell(id)).ok) return mitMindestdauer(t0, nichts(), fMs);   // zu wenig Besuche, Fehler … → gleiche Antwort
    const token = await M.createSession(id, SESSION_SEC, { scope: 'rueckblick' });
    if (md === 'code') await D.store().redisPipeline([['SET', 'rbanf:sperre:' + tokHash(token), '1', 'EX', String(SESSION_SEC)]]);
    // A-0562: Wunsch dieser Anmeldung merken – mit Kreuz bis zum Code vorgemerkt, ohne Kreuz zeigt diese Sitzung keine Werte
    if (einw && !(kreuz && md === 'sofort')) await D.store().redisPipeline([['SET', (kreuz ? 'rbanf:einw:' : 'rbanf:ohne:') + tokHash(token), kreuz ? RBK.EINW_VERSION : '1', 'EX', String(SESSION_SEC)]]);
    await geholt(id);
    return { status: 200, body: Object.assign({ ok: true, token: token, ttlSec: SESSION_SEC, scope: 'rueckblick', go: 'home', codeNoetig: md === 'code' && (!einw || kreuz) }, unter18 ? { unter18: true } : null) };
  } catch (e) { return mitMindestdauer(t0, nichts(), fMs); }
}

/** Gespeicherten Rückblick nehmen, wenn er frisch und vollständig ist, sonst neu berechnen. → { ok, rb } | { ok:false, grund, alt } */
async function aktuell(id) {
  const RB = D.RB(); const rb = await D.SP().lesen(id);
  // A-0560: mit Schalter gilt nur ein vollständiger Rückblick (beide Quellen da) als frisch – ein lückenhafter oder älterer wird neu berechnet
  const taugt = !require('./trainingstage').on() || (rb && rb.abgleich === true && !rb.unvollstaendig);
  const werteFehlen = RBK.einwAn() && rb && !rb.minderj && !rb.werteDa && (await RB.gesundheitErlaubt(id));   // Einwilligung kam nach dem letzten Berechnen
  if (rb && taugt && !werteFehlen && rb.erzeugt && (D.now() - Date.parse(rb.erzeugt)) < 12 * 3600 * 1000) return { ok: true, rb: rb };
  const r = await RB.erzeugen(id, {});
  return r && r.ok ? { ok: true, rb: r.rb } : { ok: false, grund: r && r.grund, alt: rb };
}
/** Rückblick über die Seite geholt: Doppelversand-Schutz (A-0521) + Zähler. */
async function geholt(id) {
  await D.store().redisPipeline([['SET', 'rueckblick:gesendet:' + id, 'seite', 'EX', String(MERKER_TTL)]]);
  try { await require('./opsStat').bump('rueckblick_anfrage_seite'); } catch (e) {}
}

// ── A-0585: erst der Code, dann der Rückblick ────────────────────────────────────────────────────────
/** Gesperrte Sitzung anlegen, Kreuz vormerken, Code schicken. Der Rückblick wird hier noch nicht berechnet. Klappt der Versand nicht, bleibt codeFehler für die Seite. */
async function codeSchritt(id, host) {
  const token = await D.M().createSession(id, SESSION_SEC, { scope: 'rueckblick' }); const h = tokHash(token);
  await D.store().redisPipeline([['SET', 'rbanf:sperre:' + h, '1', 'EX', String(SESSION_SEC)], ['SET', 'rbanf:einw:' + h, RBK.EINW_VERSION, 'EX', String(SESSION_SEC)]]);
  const c = await codeSenden(id, token, host).catch(function () { return { ok: false, error: 'nicht_zugestellt' }; });
  const body = { ok: true, schritt: 'code', token: token, ttlSec: SESSION_SEC, scope: 'rueckblick', go: 'home', codeNoetig: true };
  return { status: 200, body: Object.assign(body, c.ok ? { kanal: c.kanal, hint: c.hint } : { codeFehler: c.error }) };
}
/**
 * Letzter Schritt auf /jahr: Rückblick bereitstellen, bevor er startet. Nur nach richtigem Code – oder mit o.ohne (ausdrücklich ohne Werte,
 * gilt für die ganze Sitzung). Darf wiederholt werden. → { ok, werteFehlen? } | { ok:false, error }
 */
async function vorbereiten(sessId, token, o) {
  if (!codeVorabAn()) return { ok: false, error: 'aus' };
  const h = tokHash(token);
  if (o && o.ohne === true) await D.store().redisPipeline([['SET', 'rbanf:ohne:' + h, '1', 'EX', String(SESSION_SEC)], ['DEL', 'rbanf:einw:' + h, 'rbanf:ch:' + h]]);
  const s = await D.store().redisPipeline([['GET', 'rbanf:ohne:' + h], ['GET', 'rbanf:frei:' + h]]);
  const ohne = s[0] != null;
  if (!ohne && s[1] == null) return { ok: false, error: 'code_noetig' };
  if (!(await zaehle('rbanf:bau:' + sessId, 10, 3600))) return { ok: false, error: 'zu_viele' };
  const a = await aktuell(sessId);
  const rb = a.ok ? a.rb : (a.grund !== 'abgemeldet' && a.grund !== 'zu_wenig' ? a.alt : null);   // Störung: lieber den gespeicherten zeigen
  if (!rb) return { ok: false, error: a.grund === 'zu_wenig' || a.grund === 'abgemeldet' ? 'kein_rueckblick' : 'fehler' };
  await geholt(sessId);
  return !ohne && !rb.minderj && !rb.werteDa ? { ok: true, werteFehlen: true } : { ok: true };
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
// ── A-0562: Einwilligung für Körperanalyse und Kraftwerte ─────────────────────────────────────────────
/** Ja/Nein mit Zeitstempel, Textversion und Text-Prüfsumme speichern (lib/privacy). Wirft, wenn nicht gespeichert werden konnte. */
async function einwilligen(id, ja, quelle) {
  await D.privacy().recordConsent(String(id), RBK.EINW_TYP, ja, { version: RBK.EINW_VERSION, source: quelle });
  if ((await D.RB().gesundheitErlaubt(id)) !== ja) throw new Error('einwilligung_nicht_gespeichert');
}
/** Widerruf: Nein speichern, Werte sofort aus dem gespeicherten Rückblick nehmen. → { ok } */
async function widerrufen(id) {
  await einwilligen(id, false, 'rueckblick');
  return { ok: await D.SP().aendern(id, RBK.ohneWerte) };
}
/** Was diese Sitzung sehen darf → { rueckblick, codeNoetig, einwilligung } (einwilligung = Widerruf-Knopf anbieten). Im Zweifel ohne Werte. */
async function ansicht(id, token, rb) {
  const zu = await gesperrt(token);
  if (!RBK.einwAn()) return { rueckblick: zu ? ohneGesundheit(rb) : rb, codeNoetig: zu };
  const ja = await D.RB().gesundheitErlaubt(id);
  let ohne = true, vorgemerkt = false;
  try { const r = await D.store().redisPipeline([['GET', 'rbanf:ohne:' + tokHash(token)], ['GET', 'rbanf:einw:' + tokHash(token)]]); ohne = r[0] != null; vorgemerkt = r[1] != null; } catch (e) {}
  if (!ohne && !zu && ja) return { rueckblick: rb, codeNoetig: false, einwilligung: true };
  const c = RBK.ohneWerte(rb);
  const code = zu && !ohne && !rb.minderj && (vorgemerkt || (ja && RBK.hatWerte(rb)));
  if (code) c.gesperrt = true;
  return { rueckblick: c, codeNoetig: code, einwilligung: ja };
}
/** Code an die hinterlegte E-Mail-Adresse; mit A-0585 auf Wunsch (kanal 'whatsapp') oder als Ausweichweg an die hinterlegte Handynummer. → { ok, kanal, hint } */
async function codeSenden(sessId, token, host, kanal) {
  const vorab = codeVorabAn(), wa = vorab && kanal === 'whatsapp';
  if (!(await zaehle('rbanf:code:' + sessId, 5, 3600))) return { ok: false, error: 'zu_viele' };
  const member = await D.M().getMember(sessId);
  if (!member || (!member.email && !wa)) return { ok: false, error: 'keine_adresse' };
  const r = await D.code().sendLoginCode(member, host, vorab ? { channel: wa ? 'whatsapp' : 'email', zweck: 'rueckblick' } : { channel: 'email' });
  if (!r || !r.challenge || !r.channel || (r.channel !== 'email' && !vorab)) return { ok: false, error: 'nicht_zugestellt' };
  await D.store().redisPipeline([['SET', 'rbanf:ch:' + tokHash(token), r.challenge, 'EX', '600']]);
  if (r.channel !== 'email') return { ok: true, kanal: r.channel, hint: '' };
  const e = String(member.email); const at = e.indexOf('@');
  return { ok: true, kanal: 'email', hint: at > 0 ? e[0] + '•••' + e.slice(at) : '•••' };
}
/** o.nurPruefen (A-0585): nur freischalten, der Rückblick entsteht danach in vorbereiten. */
async function codePruefen(sessId, token, code, o) {
  const M = D.M(); const nurPruefen = !!(o && o.nurPruefen);
  if (!/^\d{4,8}$/.test(String(code || ''))) return { ok: false, error: 'format' };
  const r0 = await D.store().redisPipeline([['GET', 'rbanf:ch:' + tokHash(token)], ['GET', 'rbanf:frei:' + tokHash(token)]]);
  const ch = r0 && r0[0];
  if (!ch && nurPruefen && r0 && r0[1] != null) return { ok: true };   // schon bestätigt, nur die Antwort ging verloren
  if (!ch) return { ok: false, error: 'abgelaufen' };
  const otp = await M.otpGet(ch);
  if (!otp || Date.now() > otp.exp || String(otp.id) !== String(sessId)) return { ok: false, error: 'abgelaufen' };
  otp.tries = (otp.tries || 0) + 1;
  // Zweiter Zähler läuft in einem Schritt hoch: gleichzeitige Versuche können die Grenze von 5 nicht umgehen
  if (otp.tries > 5 || !(await zaehle('rbanf:versuch:' + hash(ch), 5, 900))) { await M.otpDel(ch); return { ok: false, error: 'zu_viele' }; }
  if (M.hashCode(String(code)) !== otp.codeHash) { await M.otpSave(ch, otp, Math.max(1, Math.ceil((otp.exp - Date.now()) / 1000))); return { ok: false, error: 'falsch', versucheUebrig: Math.max(0, 5 - otp.tries) }; }
  // A-0562: Person ist bestätigt → vorgemerktes Kreuz wird zur Einwilligung. Klappt das Speichern nicht, bleibt der Code gültig (Fehler nach außen, neuer Versuch möglich).
  let neu = false;
  if (RBK.einwAn()) {
    const v = await D.store().redisPipeline([['GET', 'rbanf:einw:' + tokHash(token)]]);
    if (v && v[0] === RBK.EINW_VERSION) {
      const rb = await D.SP().lesen(sessId);
      const m = rb ? null : await M.getMember(sessId);   // A-0585: Rückblick gibt es hier oft noch nicht
      if (!rb && !m) throw new Error('mitglied_nicht_erreichbar');   // Code bleibt gültig, neuer Versuch möglich
      const mj = rb ? !!rb.minderj : RBK.minderjaehrig(m.dateOfBirth);
      if (!mj) { await einwilligen(sessId, true, 'jahr-seite'); neu = !(rb && rb.werteDa); }
    }
  }
  await M.otpDel(ch);
  await D.store().redisPipeline([['SET', 'rbanf:frei:' + tokHash(token), '1', 'EX', String(SESSION_SEC)], ['DEL', 'rbanf:ch:' + tokHash(token), 'rbanf:einw:' + tokHash(token)]]);
  if (!neu || nurPruefen) return { ok: true };
  let r = null; try { r = await D.RB().erzeugen(sessId, {}); } catch (e) {}   // jetzt mit Werten; klappt es nicht, bleibt der Rückblick ohne sie
  return r && r.ok && r.rb && r.rb.werteDa ? { ok: true } : { ok: true, werteFehlen: true };
}

// ── „Noch per E-Mail erhalten?“ (nur über die Seite, einmal am Tag) ──────────────────────────────────
async function mailNachfordern(sessId) {
  if (!(await zaehle('rbanf:mail:' + sessId + ':' + new Date(D.now()).toISOString().slice(0, 10), 1, 86400))) return { ok: false, error: 'schon_heute' };
  const member = await D.M().getMember(sessId);
  if (!member || !member.email) return { ok: false, error: 'keine_adresse' };
  return (await mailLink(String(sessId))) ? { ok: true } : { ok: false, error: 'nicht_moeglich' };
}

module.exports = { einwilligen, widerrufen, ansicht, an, modus, codeVorabAn, vorbereiten, anfragen, datumParsen, ohneGesundheit, gesperrt, codeSenden, codePruefen, mailNachfordern, TEXT, NEUTRAL, SESSION_SEC, D, _intern: { hash, tokHash, limits } };
