'use strict';
// A-0509/A-0512: persönliche Ergebnis-Seite nach dem Probetraining (Kraft + Körperanalyse, schöne Seite aus lib/ptErgebnisSeite.js), erreichbar unter /e/<Code>.
//   GET  /e/<48 Zeichen>   → die Seite (immer dieselbe, verrät nichts über den Code)
//   POST /e/<48 Zeichen>   { geburt }  → { ok, daten } | { ok:false, grund }   (Geburtsdatum jedes Mal; 5 Fehlversuche sperren den Code; 7 Tage; max. 30 Öffnungen)
// Die Werte stehen nie in der Adresse und nie im Log; die Antwort ist nicht zwischenspeicherbar. Schalter WA_PT_ERGEBNISSE.

const PE = require('../lib/ptErgebnisse');

const SEITE = require('../lib/ptErgebnisSeite');
const EIN = require('../lib/ptEinschaetzung');
const EMP = require('../lib/ptEmpfehlung');
const { alterAus } = require('../lib/ptErgebnisAnsicht');

/**
 * Was die Seite zusätzlich zu den Werten zeigt: erst NACH dem richtigen Geburtsdatum, nichts davon wird gespeichert oder protokolliert.
 * Der Kunde wird dafür EINMAL frisch aus Magicline gelesen:
 *  - Einschätzung (A-0577): braucht das Geschlecht. An den Browser geht es nur als Teil des Satzes („Bereich für Frauen von …“).
 *    Antwortet Magicline nicht rechtzeitig, fehlen nur die Noten, die es brauchen. Bei einem Fehler zeigt die Seite Werte und Erklärungen ohne Einschätzung.
 *  - Empfehlung (A-0578): Mitglied, Interessent oder unklar. Bei Fehler oder Zeitablauf neutral, nie als Mitglied.
 */
const FRIST_MS = 2500;
async function kundeLaden(nr) {
  if (!process.env.ML_API_KEY || !/^\d{1,15}$/.test(String(nr == null ? '' : nr))) return null;   // ohne Schlüssel keine Anfrage (Tests)
  return require('../lib/members').getMember(String(nr));
}
async function geschlechtVon(kunde) {
  let uhr = null;
  const frist = new Promise((r) => { uhr = setTimeout(() => r(null), FRIST_MS); });
  try { const k = await Promise.race([kunde, frist]); return EIN.geschlechtAus(k && k.gender); } catch (e) { return null; } finally { clearTimeout(uhr); }
}
async function ergaenzen(daten, nr, geburt) {
  const kunde = kundeLaden(nr);
  const [geschlecht, status] = await Promise.all([
    daten.koerper ? geschlechtVon(kunde) : null,
    EMP.statusFuer(nr, { members: { getMember: () => kunde, getContract: (id) => require('../lib/members').getContract(id) } }),
  ]);
  const mehr = { empfehlung: EMP.TEXTE[status] };
  try {
    const e = EIN.einschaetzen(daten, { alter: alterAus(geburt), geschlecht });
    if (e) mehr.einschaetzung = e;
  } catch (e) { console.log('[pt-ergebnis] {"ev":"einschaetzung_fehler"}'); }
  return Object.assign({}, daten, mehr);
}

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 2000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve(''));
  });
}
function kopf(res, type) {
  res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}
function isoGeburt(s) {
  s = String(s || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (m) return s;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s); if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

module.exports = async function handler(req, res, rawIn) {
  const u = new URL(req.url || '/', 'http://x');
  const m = /^\/e\/([a-f0-9]{48})\/?$/.exec(u.pathname);
  if (!PE.on() || !m) { kopf(res, 'application/json'); res.statusCode = 404; return res.end('{"ok":false}'); }
  if (req.method === 'GET') { kopf(res, 'text/html; charset=utf-8'); res.statusCode = 200; return res.end(SEITE); }
  if (req.method !== 'POST') { kopf(res, 'application/json'); res.statusCode = 405; return res.end('{"ok":false}'); }
  kopf(res, 'application/json');
  let b = {}; try { b = JSON.parse(typeof rawIn === 'string' ? rawIn : await rawBody(req)); } catch (e) { b = {}; }
  try {
    const geburt = isoGeburt(b.geburt);
    const r = await PE.linkLesen(m[1], geburt);
    res.statusCode = r.ok ? 200 : (r.grund === 'geburtsdatum' ? 401 : 410);
    return res.end(JSON.stringify(r.ok ? { ok: true, daten: await ergaenzen(r.daten, r.nr, geburt) } : { ok: false, grund: r.grund }));
  } catch (e) { res.statusCode = 500; return res.end('{"ok":false,"grund":"fehler"}'); }
};
