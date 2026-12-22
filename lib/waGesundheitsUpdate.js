'use strict';

/**
 * A-0588 Gesundheits-Update vor der Trainingsplanung (Konzept A-0586, D-0666). Eigenes Modul, unabhängig von lib/waPtVorab.
 * -----------------------------------------------------------------------------
 * Mitglied bucht eine Trainingsplanung → in Bestätigung/Erinnerung steht ein persönlicher Link /g/<48 Zeichen> (ohne Name/Nummer).
 * Seite: „Nichts geändert“ (ein Tipp) oder „Ansehen oder ändern“ → Geburtsdatum → Code per E-Mail → bisheriger Stand aus MyWellness →
 * Einwilligung → Änderungen. Ergebnis: neutrale Notiz mit Link fürs Team, Einzelheiten nur in der Trainer-Ansicht (Team-Anmeldung).
 *
 * Schalter (alle Standard AUS):
 *   GU_SEITE=1   Seite + Links             GU_STAND=1  bisherigen Stand aus MyWellness anzeigen
 *   GU_MW=1      Gelenke/Muskeln in MyWellness eintragen
 *   GU_NUR=<Mitglieds-Ids, Komma>  Testmodus: nur diese Mitglieder.  GU_ALLE=1 = alle. Beides leer → niemand.
 *   (Frage stellen und E-Mail-Weg: BK_GU_FRAGE / BK_GU_MAIL im Bestätigungsdienst)
 *
 * Speicher (KV):
 *   gu:l:<code>    Link { bid, cid, start, bis }                          bis Termin + 2 Tage
 *   gu:t:<bid>     Merker je Termin { code, gefragt[], antwort, … }       bis Termin + 14 Tage, ohne Gesundheitsangaben
 *   gu:p:<cid>     letzte Antwort { art, at, bid }                        14 Tage, ohne Gesundheitsangaben
 *   gu:d:<cid>     Angaben, VERSCHLÜSSELT                                 bis Termin + 14 Tage
 *   gu:mwe:<cid>   was Lena in MyWellness gesetzt hat, VERSCHLÜSSELT      bis Termin + 14 Tage
 *   gu:mwr:<cid>   gelesener Stand, VERSCHLÜSSELT                         40 Minuten
 *   gu:a:<tid>     Trainer-Link → { cid }                                 bis Termin + 14 Tage
 *   gu:s:<hash>    Sitzung der Seite                                      30 Minuten
 * Herz und Medikamente werden NIE nach MyWellness geschrieben. Trainer-Vermerke gehen nie an das Mitglied (nur „Vermerk vorhanden“).
 * Lena ändert/löscht in MyWellness nur Einträge, deren Vermerk genau ihrem eigenen Wortlaut entspricht (Prüfung auch im Dienst).
 * Keine Gesundheitsangaben, Namen oder Kennungen im Log.
 */

const crypto = require('node:crypto');
const KV = require('./finn/kv');

const D = {   // austauschbar für Tests
  M: () => require('./members'),
  code: () => require('./loginCode'),
  privacy: () => require('./privacy'),
  inbox: () => require('./inbox'),
  krypto: () => require('./berichtSpeicher')._intern,
  // true = gesperrt, false = frei, null = unklar (dann nicht fragen)
  stop: async (cid) => { const st = await require('./journeys/store').load(cid); return st && st.phone ? !!(await require('./journeys/consent').suppressed(st.phone)) : false; },
  mailAb: (email) => { const A = require('./ausweich'); return A.abgemeldet(A.refFuer(email)); },
  fetch: (u, o) => fetch(u, o),
  now: () => Date.now(),
};

const EINW_TYP = 'gesundheits_update', EINW_VERSION = 'gesundheits-update-2026-12';
const TAG = 86400000, SITZUNG_SEK = 1800, STAND_SEK = 2400, ANTWORT_SEK = 14 * 86400;
const MW_MAX = 6;            // je Eintrag eine MyWellness-Anmeldung (Tageslimit 40 für alle) – eine Person darf es nicht aufbrauchen
const LESEN_MAX = 4;         // Lese-Abrufe je Mitglied und Tag
const K = {
  link: (c) => 'gu:l:' + c, termin: (b) => 'gu:t:' + b, person: (c) => 'gu:p:' + c, daten: (c) => 'gu:d:' + c, gesetzt: (c) => 'gu:mwe:' + c,
  stand: (c) => 'gu:mwr:' + c, liest: (c) => 'gu:mwl:' + c, trainer: (t) => 'gu:a:' + t, sitzung: (h) => 'gu:s:' + h,
};

// Stellen, die das Mitglied auf der Körperfigur neu antippen kann (wie A-0569). Vorhandene Einträge dürfen an jeder MyWellness-Stelle liegen.
const paar = (art, stelle, name) => [[art + ':' + stelle + 'Left', name + ' links'], [art + ':' + stelle + 'Right', name + ' rechts']];
const NEU = Object.fromEntries([['gelenk:CervicalVertebra', 'Nacken'], ['gelenk:ThoracicVertebra', 'Rücken oben'], ['muskel:LowerBack', 'Rücken unten']]
  .concat(paar('gelenk', 'Shoulder', 'Schulter'), paar('gelenk', 'Elbow', 'Ellbogen'), paar('gelenk', 'Wrist', 'Handgelenk'),
    paar('gelenk', 'Hip', 'Hüfte'), paar('gelenk', 'Knee', 'Knie'), paar('gelenk', 'Ankle', 'Sprunggelenk')));
const STAERKE = ['leicht', 'mittel', 'stark'];

const an = () => process.env.GU_SEITE === '1';
const standAn = () => an() && process.env.GU_STAND === '1' && !!process.env.MW_BESCHWERDE_URL;
const mwAn = () => an() && process.env.GU_MW === '1' && !!process.env.MW_BESCHWERDE_URL;
/** Testmodus: ohne GU_ALLE=1 nur die Mitglieder aus GU_NUR, ohne Liste niemand. */
function erlaubt(cid) {
  if (process.env.GU_ALLE === '1') return true;
  return String(process.env.GU_NUR || '').split(',').map((x) => x.trim()).filter(Boolean).indexOf(String(cid)) >= 0;
}

function log(o) { try { console.log('[gesundheits-update] ' + JSON.stringify(o)); } catch (e) {} }
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const zufall = (n) => crypto.randomBytes(n).toString('hex');
const sauber = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const jn = (x) => (x === 'ja' || x === 'nein' ? x : '');
const tagText = (ms) => new Date(ms).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
function terminText(ms) {
  const d = new Date(Number(ms));
  return d.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long' }) + ' um ' + d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
}
const restSek = (bisMs) => Math.max(60, Math.ceil((bisMs - D.now()) / 1000));
const datenBis = (start) => Number(start) + 14 * TAG;

// ── Verschlüsselte Ablage (gleiche Technik und gleicher Schlüssel wie lib/berichtSpeicher; ohne Schlüssel wird nichts gespeichert) ──
async function geheimSetzen(key, obj, sek) {
  const C = D.krypto(), k = C.schluessel();
  if (!k) return false;
  return (await KV.set(key, C.verschluesseln(obj, k), sek)) === true;
}
async function geheimLesen(key) {
  try { const v = await KV.get(key); return v ? D.krypto().oeffnen(v) : null; } catch (e) { return null; }
}

function alter(geb) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(geb || '')); if (!m) return null;
  const j = new Date(D.now());
  return j.getFullYear() - m[1] - ((j.getMonth() + 1 < +m[2] || (j.getMonth() + 1 === +m[2] && j.getDate() < +m[3])) ? 1 : 0);
}

// ── Link (Aufruf nur vom Bestätigungsdienst, signiert) ────────────────────────────────────────────────
/**
 * Darf in dieser Nachricht gefragt werden? Reserviert den Platz VOR dem Versand (je Anlass genau einer → nie mehr als zweimal).
 * o = { bid, cid, start, anlass:'buchung'|'erinnerung', trocken } → { ok, fragen, code?, url?, grund? }
 */
async function link(o) {
  o = o || {};
  const bid = String(o.bid || ''), cid = String(o.cid || ''), start = Number(o.start);
  const nein = (grund) => ({ ok: true, fragen: false, grund });
  if (!/^\d{1,20}$/.test(bid) || !/^\d{1,20}$/.test(cid) || !(start > 0) || ['buchung', 'erinnerung'].indexOf(o.anlass) < 0) return { ok: false, grund: 'eingabe' };
  if (!an()) return nein('aus');
  if (!erlaubt(cid)) return nein('nicht_freigegeben');
  if (start <= D.now()) return nein('vorbei');
  const t = (await KV.getJSON(K.termin(bid))) || { cid, start, gefragt: [] };
  if (t.antwort) return nein('beantwortet');
  const p = await KV.getJSON(K.person(cid));
  if (p && p.bid !== bid && D.now() - p.at < 14 * TAG) {   // Antwort aus den letzten 14 Tagen gilt für den neuen Termin weiter
    if (!o.trocken) await uebernehmen(cid, bid, start, t, p);
    return nein('gilt_weiter');
  }
  const m = await D.M().getMember(cid);
  if (!m) return { ok: false, grund: 'mitglied' };
  const a = alter(m.dateOfBirth);
  if (a == null) return nein('ohne_geburtsdatum');   // ohne Geburtsdatum weder Altersprüfung noch Anmeldung möglich
  if (a < 18) return nein('unter18');
  // Abgemeldet? STOP gilt für beide Wege, die E-Mail-Abmeldung zusätzlich für E-Mails. Unklar = später nochmal, nie auf Verdacht fragen.
  let zu; try { zu = await D.stop(cid); if (zu === false && o.kanal === 'mail') zu = await D.mailAb(m.email); } catch (e) { zu = null; }
  if (zu == null) return { ok: false, grund: 'abmeldung_unklar' };
  if (zu) return nein('abgemeldet');
  if (o.trocken) return { ok: true, fragen: true, trocken: true, code: '0'.repeat(48), url: basis() + '/g/' + '0'.repeat(48) };
  t.code = t.code || zufall(24);
  if (t.gefragt.indexOf(o.anlass) < 0) t.gefragt.push(o.anlass);
  const bis = start + 2 * TAG;
  const ok = (await KV.set(K.link(t.code), { bid, cid, start, bis, vorname: sauber(m.firstName, 40) }, restSek(bis))) === true
    && (await KV.set(K.termin(bid), t, restSek(datenBis(start)))) === true;
  if (!ok) return nein('speicher');   // ohne Merker nie fragen
  log({ ev: 'link', anlass: o.anlass, n: t.gefragt.length });
  return { ok: true, fragen: true, code: t.code, url: basis() + '/g/' + t.code };
}
const basis = () => String(process.env.GU_BASIS || 'https://wa.fit-inn-trier.de').replace(/\/+$/, '');

async function uebernehmen(cid, bid, start, t, p) {
  t.antwort = p.art; t.antwortAt = p.at; t.uebernommen = true;
  await KV.set(K.termin(bid), t, restSek(datenBis(start)));
  const rec = await geheimLesen(K.daten(cid));
  if (rec) {
    rec.bid = bid; rec.start = start; const sek = restSek(datenBis(start));
    if (await geheimSetzen(K.daten(cid), rec, sek)) { if (rec.tid) await KV.expire(K.trainer(rec.tid), sek); const g = await geheimLesen(K.gesetzt(cid)); if (g) await geheimSetzen(K.gesetzt(cid), Object.assign(g, { bid }), sek); }
  }
  await notiz({ cid, bid, start }, null, 'Die Antwort vom ' + tagText(p.at) + ' gilt auch für den Termin am ' + terminText(start) + ': ' + (p.art === 'keine' ? 'keine Änderung gemeldet.' : 'Angaben liegen vor.' + trainerZeile(rec)), p.art === 'keine');
}

// ── Seite ─────────────────────────────────────────────────────────────────────────────────────────────
/** Termin noch gebucht? Abgesagt oder unbekannt → Link ungültig. Magicline nicht erreichbar → gilt weiter (Anmeldung schützt die Angaben). */
async function terminOffen(bid) {
  const key = 'gu:b:' + bid, c = await KV.get(key);
  if (c === '1' || c === '0') return c === '1';
  let r; try { r = await D.M().ml('GET', '/appointments/booking/' + bid); } catch (e) { return true; }
  if (!r || (r.status !== 200 && r.status !== 404)) return true;
  const b = r.json || {};
  const offen = r.status === 200 && b.bookingStatus === 'BOOKED' && !/^CANCELL?ED$/.test(String(b.appointmentStatus || ''));
  await KV.set(key, offen ? '1' : '0', 120);
  return offen;
}
async function linkLesen(code) {
  if (!an()) return { grund: 'aus' };
  if (!/^[a-f0-9]{48}$/.test(String(code || ''))) return { grund: 'unbekannt' };
  const l = await KV.getJSON(K.link(code));
  if (!l) return { grund: 'unbekannt' };
  if (Number(l.bis) < D.now()) return { grund: 'abgelaufen' };
  if (!erlaubt(l.cid)) return { grund: 'aus' };
  const n = await KV.incr('gu:r:' + code + ':' + Math.floor(D.now() / 3600000), 7200);
  if (!n || n > 240) return { grund: n ? 'zu_oft' : 'fehler' };
  if (!(await terminOffen(l.bid))) return { grund: 'abgesagt' };
  return { l: Object.assign({ code }, l) };
}

/** Einziger Eingang der Seite. b = { aktion, … } → Antwort ohne Gesundheitsangaben, außer bei „stand“ nach bestätigtem Code. */
async function seite(code, b) {
  b = b || {};
  const z = await linkLesen(code);
  if (!z.l) return { ok: false, grund: z.grund };
  const l = z.l;
  if (b.aktion === 'start') {
    const t = await KV.getJSON(K.termin(l.bid)) || {};
    return { ok: true, vorname: l.vorname || '', termin: terminText(l.start), antwort: t.antwort || '', am: t.antwortAt ? tagText(t.antwortAt) : '' };
  }
  if (b.aktion === 'nichts') return nichts(l, b.sitzung);
  if (b.aktion === 'anmelden') return anmelden(l, b.geburt);
  const s = await sitzungLesen(l, b.sitzung);
  if (!s) return { ok: false, grund: 'sitzung' };
  if (b.aktion === 'code') return codePruefen(l, s, b.code);
  if (b.aktion === 'code_neu') return codeSenden(l, s);
  if (b.aktion === 'ohne_code') return ohneCode(s);
  if (b.aktion === 'stand') return stand(l, s);
  if (b.aktion === 'speichern') return speichern(l, s, b);
  if (b.aktion === 'loeschen') return loeschen(l, s);
  return { ok: false, grund: 'eingabe' };
}

async function antwortMerken(l, art) {
  const t = (await KV.getJSON(K.termin(l.bid))) || { cid: l.cid, start: l.start, gefragt: [], code: l.code };
  t.antwort = art; t.antwortAt = D.now();
  const ok = (await KV.set(K.termin(l.bid), t, restSek(datenBis(l.start)))) === true;
  await KV.set(K.person(l.cid), { art, at: t.antwortAt, bid: l.bid }, ANTWORT_SEK);
  return ok;
}
async function nichts(l) {
  const t = (await KV.getJSON(K.termin(l.bid))) || {};
  if (t.antwort === 'geaendert') return { ok: false, grund: 'schon' };   // ein weitergeleiteter Link darf echte Angaben nicht überschreiben
  if (t.antwort === 'keine') return { ok: true };
  if (!(await antwortMerken(l, 'keine'))) return { ok: false, grund: 'fehler' };
  await notiz(l, null, 'Keine Änderung gemeldet (' + tagText(D.now()) + ').', true);
  log({ ev: 'nichts' });
  return { ok: true };
}

// ── Anmeldung: Geburtsdatum, dann Code an die HINTERLEGTE E-Mail-Adresse ──
async function sitzungSpeichern(s) { const h = s.h, o = Object.assign({}, s); delete o.h; return (await KV.set(K.sitzung(h), o, SITZUNG_SEK)) === true; }
async function sitzungLesen(l, tok) {
  if (!/^[a-f0-9]{64}$/.test(String(tok || ''))) return null;
  const h = sha('gu|' + tok), s = await KV.getJSON(K.sitzung(h));
  return s && s.code === l.code && s.cid === l.cid ? Object.assign({ h }, s) : null;
}
async function anmelden(l, geburt) {
  const soll = require('./rueckblickAnfrage').datumParsen(geburt);
  if (!soll) return { ok: false, grund: 'datum' };
  const n = await KV.incr('gu:v:' + l.cid, 86400);   // zählt VOR der Prüfung, je Mitglied (nicht je Link)
  if (!n) return { ok: false, grund: 'fehler' };
  if (n > 10) return { ok: false, grund: 'gesperrt' };
  const m = await D.M().getMember(l.cid);
  if (!m) return { ok: false, grund: 'fehler' };
  if (String(m.dateOfBirth || '').slice(0, 10) !== soll) return { ok: false, grund: 'geburtsdatum' };
  if (!(alter(soll) >= 18)) return { ok: false, grund: 'unter18' };
  const tok = zufall(32);
  const s = { h: sha('gu|' + tok), code: l.code, cid: l.cid, stufe: 'code', mail: !!m.email };
  if (!m.email) s.stufe = 'ohne_code';   // keine Adresse → keine Anzeige, neue Angaben nur „nicht bestätigt“
  if (!(await sitzungSpeichern(s))) return { ok: false, grund: 'fehler' };
  if (!m.email) return { ok: true, sitzung: tok, code: false };
  if (standAn()) standHolen(l, m);         // liest schon, während das Mitglied auf den Code wartet
  return Object.assign(await codeSenden(l, s, m), { ok: true, sitzung: tok, code: true });
}
async function codeSenden(l, s, m) {
  if (s.stufe === 'bestaetigt') return { ok: true };
  const n = await KV.incr('gu:c:' + l.cid, 3600);
  if (!n || n > 5) return { ok: false, grund: 'zu_viele_codes', codeFehler: true };
  m = m || await D.M().getMember(l.cid);
  let r = null;
  if (m && m.email) { try { r = await D.code().sendLoginCode(m, null, { channel: 'email', zweck: 'gesundheit' }); } catch (e) { r = null; } }
  if (!r || r.channel !== 'email') { s.codeFehler = true; await sitzungSpeichern(s); log({ ev: 'code_fehler' }); return { ok: false, grund: 'code_versand', codeFehler: true }; }
  s.ch = r.challenge; s.codeFehler = false;
  if (!(await sitzungSpeichern(s))) return { ok: false, grund: 'fehler', codeFehler: true };
  const e = String(m.email), at = e.indexOf('@');
  return { ok: true, hinweis: at > 0 ? e[0] + '•••' + e.slice(at) : '' };
}
/** Nur wenn kein Code zugestellt werden kann: weiter ohne Anzeige, Angaben gelten als „nicht bestätigt“. */
async function ohneCode(s) {
  if (s.stufe === 'bestaetigt' || (s.mail && !s.codeFehler)) return { ok: false, grund: 'code_noetig' };
  s.stufe = 'ohne_code'; return (await sitzungSpeichern(s)) ? { ok: true } : { ok: false, grund: 'fehler' };
}
async function codePruefen(l, s, eingabe) {
  if (s.stufe === 'bestaetigt') return { ok: true };
  const c = String(eingabe || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return { ok: false, grund: 'code_format' };
  if (!s.ch) return { ok: false, grund: 'code_abgelaufen' };
  const M = D.M(), otp = await M.otpGet(s.ch);
  if (!otp || D.now() > otp.exp || String(otp.id) !== String(l.cid)) return { ok: false, grund: 'code_abgelaufen' };
  const n = await KV.incr('gu:cv:' + sha(s.ch).slice(0, 24), 900);
  if (!n || n > 5) { await M.otpDel(s.ch); return { ok: false, grund: 'code_zu_oft' }; }
  if (M.hashCode(c) !== otp.codeHash) return { ok: false, grund: 'code_falsch', rest: Math.max(0, 5 - n) };
  await M.otpDel(s.ch);
  s.stufe = 'bestaetigt'; delete s.ch;
  if (!(await sitzungSpeichern(s))) return { ok: false, grund: 'fehler' };
  log({ ev: 'bestaetigt' });
  return { ok: true };
}

// ── MyWellness lesen ──────────────────────────────────────────────────────────────────────────────────
async function mwAufruf(person, body) {
  const ctl = new AbortController();
  const uhr = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, Number(process.env.MW_BESCHWERDE_TIMEOUT_MS) || 110000);
  try {
    const r = await D.fetch(process.env.MW_BESCHWERDE_URL, { method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + String(process.env.MW_BESCHWERDE_TOKEN || '') },
      body: JSON.stringify(Object.assign({ ml: person.cid, vorname: person.vorname, nachname: person.nachname }, body)) });
    const j = await r.json().catch(() => null);
    return j && j.ok === true ? j : { ok: false, error: String((j && j.error) || 'http_' + (r && r.status)).slice(0, 30) };
  } catch (e) { return { ok: false, error: e && e.name === 'AbortError' ? 'timeout' : 'unreachable' }; } finally { clearTimeout(uhr); }
}
/** Datum aus MyWellness (JJJJMMTT oder Unix-Zeit) → TT.MM.JJJJ, sonst ''. */
function mwDatum(x) {
  const n = Number(x); if (!n) return '';
  const m = /^(20\d\d)(\d\d)(\d\d)$/.exec(String(n));
  if (m) return +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? m[3] + '.' + m[2] + '.' + m[1] : '';
  const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : 0;
  return ms ? tagText(ms) : '';
}
const EIGEN = /^Laut Mitglied vor Trainingsplanung \(Online, \d\d\.\d\d\.\d{4}\)(?:: (leicht|mittel|stark))?(, frisch verletzt oder operiert)?\. Keine ärztliche Angabe\.$/;
function vermerk(p) { return 'Laut Mitglied vor Trainingsplanung (Online, ' + tagText(D.now()) + ')' + (p.staerke ? ': ' + p.staerke : '') + (p.frisch ? ', frisch verletzt oder operiert' : '') + '. Keine ärztliche Angabe.'; }

/** Antwort des Dienstes → interner Stand. Der Wortlaut der Vermerke wird hier verworfen (nur „vorhanden“ bzw. eigener Eintrag). */
function standAus(j) {
  const a = j.anamnese || {};
  const teil = (x) => ({ hat: x && typeof x.hat === 'boolean' ? x.hat : null, datum: mwDatum(x && x.datum) });
  const gelenk = teil(a.gelenk), muskel = teil(a.muskel);
  return { gelenk, muskel, herz: teil(a.herz), medis: teil(a.medikamente),
    stellen: (j.eintraege || []).slice(0, 80).map((e) => {
      const m = EIGEN.exec(String(e.vermerk || ''));
      const o = { id: e.art + ':' + e.stelle, name: NEU[e.art + ':' + e.stelle] || sauber(e.name, 60), datum: (e.art === 'gelenk' ? gelenk : muskel).datum, vermerk: !!e.vermerk && !m, eigen: !!m };
      if (m) { o.staerke = m[1] || ''; o.frisch = !!m[2]; }
      return o;
    }) };
}
const LAEUFT = new Map();
/** Liest den Stand im Hintergrund (je Mitglied nur ein Lauf). Ergebnis verschlüsselt in gu:mwr. Wirft nie. */
function standHolen(l, m) {
  if (LAEUFT.has(l.cid)) return LAEUFT.get(l.cid);
  const p = (async () => {
    if (await geheimLesen(K.stand(l.cid))) return;
    const n = await KV.incr('gu:mwn:' + l.cid, 86400);
    let st = { fehler: true };
    if (n && n <= LESEN_MAX) {
      const j = await mwAufruf({ cid: l.cid, vorname: m.firstName, nachname: m.lastName }, { aktion: 'lesen', umfang: 'anamnese' });
      if (j.ok) st = standAus(j);
      log({ ev: 'lesen', ok: !!j.ok, fehler: j.ok ? undefined : j.error });
    }
    await geheimSetzen(K.stand(l.cid), st, st.fehler ? 120 : STAND_SEK);
  })().catch(() => {}).then(() => { LAEUFT.delete(l.cid); });
  LAEUFT.set(l.cid, p);
  return p;
}
/** Bisheriger Stand – NUR nach bestätigtem Code. */
async function stand(l, s) {
  if (s.stufe !== 'bestaetigt') return { ok: false, grund: 'code_noetig' };
  const rec = await geheimLesen(K.daten(l.cid));
  const eigene = rec && rec.bid === l.bid ? rec.eingabe : null;
  if (eigene) return { ok: true, bereit: true, abrufbar: !!rec.basis, stand: rec.basis || null, eigene };   // schon ausgefüllt: gleiche Grundlage wie beim ersten Mal
  if (!standAn()) return { ok: true, bereit: true, abrufbar: false, stand: null, eigene: null };
  const st = await geheimLesen(K.stand(l.cid));
  if (st) return { ok: true, bereit: true, abrufbar: !st.fehler, stand: st.fehler ? null : st, eigene: null };
  if (!LAEUFT.has(l.cid)) { const m = await D.M().getMember(l.cid); if (m) standHolen(l, m); else return { ok: true, bereit: true, abrufbar: false, stand: null, eigene: null }; }
  return { ok: true, bereit: false };
}

// ── Speichern ─────────────────────────────────────────────────────────────────────────────────────────
/** Eingabe der Seite prüfen und kürzen. Unbekannte Stellen fallen weg. */
function eingabeAus(e, st) {
  e = e || {};
  const alt = new Map(((st && st.stellen) || []).map((x) => [x.id, x])), out = [];
  for (const p of (Array.isArray(e.stellen) ? e.stellen : []).slice(0, 80)) {
    const id = String((p && p.id) || ''); let was = String((p && p.was) || '');
    if (['neu', 'geaendert', 'weg'].indexOf(was) < 0 || out.some((x) => x.id === id) || out.length >= 24) continue;
    if (alt.has(id)) { if (was === 'neu') was = 'geaendert'; } else if (was !== 'neu' || !Object.prototype.hasOwnProperty.call(NEU, id)) continue;
    const o = { id, was };
    if (was !== 'weg') { o.staerke = STAERKE.indexOf(p.staerke) >= 0 ? p.staerke : ''; o.frisch = p.frisch === true; o.notiz = sauber(p.notiz, 160); }
    out.push(o);
  }
  return { stellen: out, andere: sauber(e.andere, 200), herz: jn(e.herz), medis: jn(e.medis), medisText: jn(e.medis) === 'ja' ? sauber(e.medisText, 120) : '', schwanger: jn(e.schwanger), op: jn(e.op), frei: sauber(e.frei, 400) };
}
/** Ja/Nein-Frage gegen den bisherigen Stand → { alt, neu, was } | null (keine Angabe oder unverändert). */
function vergleich(neu, alt) {
  if (!neu) return null;
  const a = alt && typeof alt.hat === 'boolean' ? (alt.hat ? 'ja' : 'nein') : '';
  if (a === neu || (!a && neu === 'nein')) return null;
  return { alt: a, neu, was: !a ? 'neu' : neu === 'nein' ? 'weg' : 'geaendert' };
}
function arzthinweis(ein) {
  const g = [];
  if (ein.herz === 'ja') g.push('Herz-Kreislauf');
  if (ein.schwanger === 'ja') g.push('Schwangerschaft');
  const da = ein.stellen.filter((p) => p.was !== 'weg');
  if (ein.op === 'ja' || da.some((p) => p.frisch)) g.push('frische Operation oder Verletzung');
  if (da.some((p) => p.staerke === 'stark')) g.push('starke Beschwerden');
  const frei = [ein.andere, ein.frei, ein.medisText].concat(da.map((p) => p.notiz)).filter(Boolean);
  if (frei.length && require('./waPtVorab').warnzeichen({ gesundheit: { notizen: frei } }).length) g.push('Hinweis in den eigenen Worten');
  return g;
}
const leer = (ein) => !ein.stellen.length && !ein.andere && !ein.herz && !ein.medis && !ein.schwanger && !ein.op && !ein.frei;

async function speichern(l, s, b) {
  if (s.stufe !== 'bestaetigt' && s.stufe !== 'ohne_code') return { ok: false, grund: 'code_noetig' };
  if (b.einw !== EINW_VERSION) return { ok: false, grund: 'einwilligung' };   // ohne ausdrückliches Kreuz zum aktuellen Wortlaut wird nichts gespeichert
  const best = s.stufe === 'bestaetigt';
  const alt = await geheimLesen(K.daten(l.cid));
  if (alt && alt.bestaetigt && !best) return { ok: false, grund: 'schon' };   // Unbestätigtes ersetzt nie bestätigte Angaben
  let grundlage = null;
  if (best) { if (alt && alt.bid === l.bid && alt.bestaetigt) grundlage = alt.basis || null; else { const st = await geheimLesen(K.stand(l.cid)); grundlage = st && !st.fehler ? st : null; } }
  const ein = eingabeAus(b.daten, grundlage);
  if (leer(ein)) return { ok: false, grund: 'leer' };
  const m = await D.M().getMember(l.cid);
  if (!m) return { ok: false, grund: 'fehler' };
  try {
    await D.privacy().recordConsent(l.cid, EINW_TYP, true, { version: EINW_VERSION, source: 'trainingsplanung-link' + (best ? '' : '-unbestaetigt') });
    const c = (await D.privacy().currentConsents(l.cid))[EINW_TYP];
    if (!c || c.granted !== true) throw new Error('einwilligung');
  } catch (e) { return { ok: false, grund: 'fehler' }; }
  const eigenAlt = new Set(((grundlage && grundlage.stellen) || []).filter((x) => x.eigen).map((x) => x.id));
  const fremd = new Set(((grundlage && grundlage.stellen) || []).filter((x) => !x.eigen).map((x) => x.id));
  const namen = new Map(((grundlage && grundlage.stellen) || []).map((x) => [x.id, x.name]));
  const eintragen = best && mwAn();
  let frei = MW_MAX;
  const punkte = ein.stellen.map((p) => {
    // Trainer-Einträge fasst Lena nie an: die Meldung steht nur in der Notiz, der Trainer entscheidet
    const mw = !eintragen ? 'nein' : fremd.has(p.id) ? 'trainer' : p.was === 'weg' && !eigenAlt.has(p.id) ? 'nein' : frei-- > 0 ? 'offen' : 'limit';
    return Object.assign({ name: namen.get(p.id) || NEU[p.id] }, p, { mw });
  });
  const rec = { v: 1, rid: zufall(8), tid: (alt && alt.tid) || zufall(16), at: D.now(), bid: l.bid, start: l.start, bestaetigt: best, basis: grundlage, eingabe: ein, punkte,
    herz: vergleich(ein.herz, grundlage && grundlage.herz), medis: vergleich(ein.medis, grundlage && grundlage.medis), warn: arzthinweis(ein),
    name: [m.firstName, m.lastName].filter(Boolean).join(' ') };
  // Alles durchgesehen, aber nichts anders als hinterlegt → „keine Änderung“, dann speichern wir auch nichts
  const anders = punkte.length || rec.herz || rec.medis || ein.andere || ein.frei || ein.medisText || ein.schwanger === 'ja' || ein.op === 'ja' || !grundlage;
  if (!anders && !(alt && alt.bid === l.bid)) return Object.assign(await nichts(l), { unveraendert: true, arzt: rec.warn.length > 0 });
  const sek = restSek(datenBis(l.start));
  if (!(await geheimSetzen(K.daten(l.cid), rec, sek)) || (await KV.set(K.trainer(rec.tid), { cid: l.cid }, sek)) !== true) return { ok: false, grund: 'fehler' };
  await antwortMerken(l, 'geaendert');
  await notiz(l, m, 'Neue Angaben liegen vor' + (best ? '' : ' (nicht bestätigt: ohne Code, bitte vor Ort nachfragen)') + '. Bitte vor dem Termin lesen.' + trainerZeile(rec), false, rec.warn.length > 0);
  if (best && process.env.MW_BESCHWERDE_URL) mwAbgleichen(l, m, rec);
  log({ ev: 'gespeichert', bestaetigt: best, grundlage: !!grundlage, arzt: rec.warn.length > 0 });
  return { ok: true, arzt: rec.warn.length > 0, mw: punkte.some((p) => p.mw === 'offen') };
}

// ── MyWellness eintragen (im Hintergrund, je Mitglied nacheinander) ───────────────────────────────────
const KETTE = new Map();
function nacheinander(cid, fn) {
  const p = (KETTE.get(cid) || Promise.resolve()).then(fn).catch(() => null);
  KETTE.set(cid, p); p.then(() => { if (KETTE.get(cid) === p) KETTE.delete(cid); });
  return p;
}
const person = (l, m) => ({ cid: l.cid, vorname: m.firstName, nachname: m.lastName });
/** gu:mwe = { bid, ids: in diesem Termin angefasst, frueher: aus älteren Terminen }. Nur für Aufräumen und Löschen. */
async function angefasst(cid, bid) {
  const g = (await geheimLesen(K.gesetzt(cid))) || { bid, ids: [], frueher: [] };
  return g.bid === bid ? g : { bid, ids: [], frueher: Array.from(new Set(g.frueher.concat(g.ids))) };
}
const alleAngefassten = async (cid) => { const g = await geheimLesen(K.gesetzt(cid)); return g ? g.ids.concat(g.frueher) : []; };
async function setzen(wer, id, p) {
  const [art, stelle] = id.split(':');
  const r = await mwAufruf(wer, { aktion: 'setzen', art, stelle, vermerk: vermerk(p), nurEigene: true });
  return r.ok ? 'ok' : r.error === 'fremd' ? 'trainer' : 'fehler';
}
async function entfernen(wer, id) {
  const [art, stelle] = id.split(':');
  const r = await mwAufruf(wer, { aktion: 'entfernen', art, stelle, nurEigene: true });
  return r.ok || r.error === 'fremd' ? (r.ok ? 'ok' : 'trainer') : 'fehler';
}
/** Bringt Lenas Einträge auf den Stand von rec: nicht mehr Gewünschtes weg, Neues/Geändertes setzen; der Dienst liest jeweils nach. */
function mwAbgleichen(l, m, rec) {
  return nacheinander(l.cid, async () => {
    const wer = person(l, m), sek = () => restSek(datenBis(rec.start));
    const g = await angefasst(l.cid, rec.bid);
    const aktuell = async () => { const r = await geheimLesen(K.daten(l.cid)); return !!r && r.rid === rec.rid; };
    const merken = async (id) => { if (g.ids.indexOf(id) < 0) g.ids.push(id); await geheimSetzen(K.gesetzt(l.cid), g, sek()); };
    // Aus einer früheren Fassung für denselben Termin, jetzt nicht mehr genannt: auf die Grundlage zurück (eigener alter Eintrag) oder weg
    for (const id of g.ids.slice()) {
      if (rec.punkte.some((p) => p.id === id)) continue;
      if (!(await aktuell())) return;
      const vorher = ((rec.basis && rec.basis.stellen) || []).find((x) => x.id === id);
      if (vorher && !vorher.eigen) continue;
      if ((vorher ? await setzen(wer, id, vorher) : await entfernen(wer, id)) === 'fehler') rec.rest = true;
    }
    for (const p of rec.punkte.filter((x) => x.mw === 'offen')) {
      if (!(await aktuell())) return;   // überholt oder gelöscht: der nächste Lauf räumt anhand von gu:mwe auf
      await merken(p.id);               // VOR dem Eintragen merken, damit nichts Unbemerktes stehen bleibt
      p.mw = p.was === 'weg' ? await entfernen(wer, p.id) : await setzen(wer, p.id, p);
      if (await aktuell()) await geheimSetzen(K.daten(l.cid), rec, sek());
    }
    await KV.del(K.stand(l.cid));
    const f = rec.punkte.filter((p) => p.mw === 'fehler' || p.mw === 'limit').length + (rec.rest ? 1 : 0);
    log({ ev: 'mw', ok: rec.punkte.filter((p) => p.mw === 'ok').length, offen: f });
    if (f) await notiz(l, m, 'Nicht alles konnte in MyWellness eingetragen werden. Bitte beim Termin in der Anamnese ergänzen.' + trainerZeile(rec), false);
  });
}

/** Alles löschen: Angaben bei uns sofort, Lenas Einträge in MyWellness im Hintergrund, Einwilligung widerrufen. */
async function loeschen(l, s) {
  const rec = await geheimLesen(K.daten(l.cid));
  if (s.stufe !== 'bestaetigt' && !(s.stufe === 'ohne_code' && rec && !rec.bestaetigt)) return { ok: false, grund: 'code_noetig' };
  const gelesen = await geheimLesen(K.stand(l.cid));
  const eigen = (st) => ((st && st.stellen) || []).filter((x) => x.eigen).map((x) => x.id);
  const ids = s.stufe === 'bestaetigt' ? new Set(eigen(gelesen).concat(eigen(rec && rec.basis))) : new Set();
  const weg = [await KV.del(K.daten(l.cid)), await KV.del(K.stand(l.cid)), await KV.del(K.person(l.cid)), rec && rec.tid ? await KV.del(K.trainer(rec.tid)) : true];
  if (weg.some((x) => x !== true) || (await KV.get(K.daten(l.cid))) != null) return { ok: false, grund: 'loeschen' };
  try { await D.privacy().recordConsent(l.cid, EINW_TYP, false, { version: EINW_VERSION, source: 'trainingsplanung-link' }); } catch (e) { return { ok: false, grund: 'loeschen' }; }
  const t = (await KV.getJSON(K.termin(l.bid))) || { cid: l.cid, start: l.start, gefragt: ['buchung', 'erinnerung'], code: l.code };
  t.antwort = 'geloescht'; t.antwortAt = D.now(); await KV.set(K.termin(l.bid), t, restSek(datenBis(l.start)));   // nach dem Löschen nicht noch einmal fragen
  await notiz(l, null, 'Das Mitglied hat seine Angaben gelöscht (' + tagText(D.now()) + ').', true);
  const m = process.env.MW_BESCHWERDE_URL && s.stufe === 'bestaetigt' ? await D.M().getMember(l.cid) : null;
  let mw = false;
  if (m) {
    (await alleAngefassten(l.cid)).forEach((x) => ids.add(x));
    mw = ids.size > 0 || KETTE.has(l.cid);
    if (mw) nacheinander(l.cid, async () => {
      (await alleAngefassten(l.cid)).forEach((x) => ids.add(x));   // was ein gerade laufender Eintrag noch gesetzt hat
      let rest = 0; for (const id of ids) if ((await entfernen(person(l, m), id)) === 'fehler') rest++;
      if (!rest) await KV.del(K.gesetzt(l.cid));
      log({ ev: 'mw_loeschen', n: ids.size, rest });
      if (rest) await notiz(l, m, 'Bitte von Hand erledigen: In MyWellness konnten ' + rest + ' Einträge „Laut Mitglied vor Trainingsplanung“ nicht entfernt werden.', false, true);
    });
  }
  log({ ev: 'geloescht', mw });
  return { ok: true, mw };
}

// ── Team ──────────────────────────────────────────────────────────────────────────────────────────────
const BETREFF = 'Trainingsplanung: Gesundheits-Update';
function trainerZeile(rec) {
  return rec && rec.tid ? '\nAnsehen (nur mit Team-Anmeldung): ' + String(process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '') + '/team-gesundheit.html?id=' + rec.tid : '';
}
/** Notiz im Posteingang – bewusst OHNE Gesundheitsangaben (der Posteingang ist nicht verschlüsselt und hat keine 14-Tage-Frist). */
async function notiz(l, m, text, still, dringend) {
  try {
    const I = D.inbox();
    let v = ((await I.list(l.cid)) || []).find((x) => x && String(x.subject || '').indexOf(BETREFF) === 0 && (still || x.teamStatus !== 'abgeschlossen'));
    if (!v) {
      m = m || await D.M().getMember(l.cid) || {};
      const name = [m.firstName, m.lastName].filter(Boolean).join(' ');
      v = await I.addVorgang(l.cid, { type: 'allgemein', channel: 'portal', subject: BETREFF, systemText: 'Rückmeldung zu deiner Trainingsplanung am ' + terminText(l.start) + '.', notifyTeam: false,
        status: still ? 'abgeschlossen' : 'bearbeitung', teamUnread: !still, member: name ? { name, nr: m.customerNumber || null, initials: name[0].toUpperCase() } : null });
    }
    if (!v) { log({ ev: 'notiz_fehler' }); return false; }
    await I.addNote(l.cid, v.id, { author: 'Lena', text: 'Gesundheits-Update zur Trainingsplanung am ' + terminText(l.start) + ': ' + text });
    if (dringend) await I.alertTeam(l.cid, v.id, { code: 'mensch', notiz: 'Trainingsplanung: bitte das Gesundheits-Update vor dem Termin lesen' });
    return true;
  } catch (e) { log({ ev: 'notiz_fehler' }); return false; }
}
/** Trainer-Ansicht (api/team/gesundheits-update, nur nach Team-Anmeldung). → Daten | null (unbekannt, gelöscht, abgelaufen) */
async function trainerAnsicht(tid) {
  if (!/^[a-f0-9]{32}$/.test(String(tid || ''))) return null;
  const z = await KV.getJSON(K.trainer(tid)); if (!z || !z.cid) return null;
  const r = await geheimLesen(K.daten(z.cid));
  if (!r || r.tid !== tid || datenBis(r.start) < D.now()) return null;
  const e = r.eingabe, liste = { neu: [], geaendert: [], weg: [] };
  for (const p of r.punkte) liste[p.was].push({ name: p.name, staerke: p.staerke || '', frisch: !!p.frisch, notiz: p.notiz || '', mw: p.mw });
  const frage = (titel, x, zusatz) => { if (x) liste[x.was].push({ name: titel, alt: x.alt, neu: x.neu, notiz: zusatz || '', mw: 'nie' }); };
  frage('Herz-Kreislauf', r.herz); frage('Medikamente', r.medis, e.medisText);
  if (e.schwanger === 'ja') liste.neu.push({ name: 'Schwangerschaft', neu: 'ja', mw: 'nie' });
  if (e.op === 'ja') liste.neu.push({ name: 'Frische Operation oder Verletzung', neu: 'ja', mw: 'nie' });
  if (e.andere) liste.neu.push({ name: 'Andere Stelle', notiz: e.andere, mw: 'nie' });
  return { name: r.name, termin: terminText(r.start), am: tagText(r.at), bestaetigt: r.bestaetigt, standDa: !!r.basis, warn: r.warn, neu: liste.neu, geaendert: liste.geaendert, weg: liste.weg,
    antworten: { herz: e.herz, medis: e.medis }, medisText: e.medisText || '', frei: e.frei, bis: tagText(datenBis(r.start)) };
}

module.exports = { D, K, NEU, EIGEN, EINW_TYP, EINW_VERSION, an, standAn, mwAn, erlaubt, link, seite, trainerAnsicht, standAus, mwDatum, vermerk, eingabeAus, arzthinweis,
  _warte: async (cid) => { await LAEUFT.get(String(cid)); await KETTE.get(String(cid)); } };
