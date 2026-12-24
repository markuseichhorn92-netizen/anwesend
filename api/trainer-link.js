'use strict';
// A-0657: Trainer-Ansicht per Magic-Link, erreichbar unter /t/<48 Zeichen> (Lena-Zentrale). Logik und Schutz: lib/trainerLink.js
//   GET  /t/<Code>  → die Seite (immer dieselbe, ohne Daten; Link-Vorschau von WhatsApp zählt nicht als Aufruf)
//   POST /t/<Code>  { aktion:'zeigen' } → { ok, … } | { ok:false, grund }
// Schalter WA_TRAINER_LINK (aus = 404). Nie zwischenspeichern, nie indexieren, kein Referrer.

const TL = require('../lib/trainerLink');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 2000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve('')); req.on('close', () => resolve(''));
  });
}
function kopf(res, type) {
  res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}
module.exports = async function handler(req, res, rawIn) {
  const m = /^\/t\/([a-f0-9]{48})\/?$/.exec(new URL(req.url || '/', 'http://x').pathname);
  const json = (code, o) => { kopf(res, 'application/json'); res.statusCode = code; return res.end(JSON.stringify(o)); };
  if (!TL.an() || !m) return json(404, { ok: false, grund: 'aus' });
  if (req.method === 'GET' || req.method === 'HEAD') { kopf(res, 'text/html; charset=utf-8'); res.statusCode = 200; return res.end(req.method === 'HEAD' ? '' : require('../lib/trainerLinkSeite')); }
  if (req.method !== 'POST') return json(405, { ok: false });
  let b; try { b = JSON.parse(typeof rawIn === 'string' ? rawIn : await rawBody(req)); } catch (e) { b = null; }
  if (!b || b.aktion !== 'zeigen') return json(400, { ok: false, grund: 'eingabe' });
  const r = await TL.zeigen(m[1]);
  return json(r.ok ? 200 : (r.grund === 'zu_oft' ? 429 : r.grund === 'fehler' ? 500 : 403), r);
};
