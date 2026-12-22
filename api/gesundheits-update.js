'use strict';
// A-0588: persönliche Seite vor der Trainingsplanung, erreichbar unter /g/<Code> (Lena-Zentrale). Logik und Schutz: lib/waGesundheitsUpdate.js
//   GET  /g/<48 Zeichen>   → die Seite (immer dieselbe, enthält keine Daten und verrät nichts über den Code)
//   POST /g/<48 Zeichen>   { aktion, sitzung?, … } → { ok, … } | { ok:false, grund }
// Schalter GU_SEITE (aus = 404). Keine Werte in Adresse oder Log, nie zwischenspeichern.

const GU = require('../lib/waGesundheitsUpdate');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 20000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve('')); req.on('close', () => resolve(''));
  });
}
function kopf(res, type) {
  res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}
module.exports = async function handler(req, res, rawIn) {
  const m = /^\/g\/([a-f0-9]{48})\/?$/.exec(new URL(req.url || '/', 'http://x').pathname);
  const json = (code, o) => { kopf(res, 'application/json'); res.statusCode = code; return res.end(JSON.stringify(o)); };
  if (!GU.an() || !m) return json(404, { ok: false, grund: 'aus' });
  if (req.method === 'GET') { kopf(res, 'text/html; charset=utf-8'); res.statusCode = 200; return res.end(require('../lib/gesundheitsUpdateSeite')); }
  if (req.method !== 'POST') return json(405, { ok: false, grund: 'eingabe' });
  try {
    let b; try { b = JSON.parse(typeof rawIn === 'string' ? rawIn : await rawBody(req)); } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return json(400, { ok: false, grund: 'eingabe' });
    return json(200, await GU.seite(m[1], b));
  } catch (e) { console.log('[gesundheits-update] {"ev":"fehler","name":"' + String(e && e.name).replace(/\W/g, '') + '"}'); return json(500, { ok: false, grund: 'fehler' }); }
};
