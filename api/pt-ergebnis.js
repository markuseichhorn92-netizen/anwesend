'use strict';
// A-0509/A-0512: persönliche Ergebnis-Seite nach dem Probetraining (Kraft + Körperanalyse, schöne Seite aus lib/ptErgebnisSeite.js), erreichbar unter /e/<Code>.
//   GET  /e/<48 Zeichen>   → die Seite (immer dieselbe, verrät nichts über den Code)
//   POST /e/<48 Zeichen>   { geburt }  → { ok, daten } | { ok:false, grund }   (Geburtsdatum jedes Mal; 5 Fehlversuche sperren den Code; 7 Tage; max. 30 Öffnungen)
// Die Werte stehen nie in der Adresse und nie im Log; die Antwort ist nicht zwischenspeicherbar. Schalter WA_PT_ERGEBNISSE.

const PE = require('../lib/ptErgebnisse');

const SEITE = require('../lib/ptErgebnisSeite');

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
    const r = await PE.linkLesen(m[1], isoGeburt(b.geburt));
    res.statusCode = r.ok ? 200 : (r.grund === 'geburtsdatum' ? 401 : 410);
    return res.end(JSON.stringify(r.ok ? { ok: true, daten: r.daten } : { ok: false, grund: r.grund }));
  } catch (e) { res.statusCode = 500; return res.end('{"ok":false,"grund":"fehler"}'); }
};
