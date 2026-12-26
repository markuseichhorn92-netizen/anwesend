'use strict';

/**
 * POST /api/contract/dokument   { token }          (A-0746, nur neue Abschluss-Seite)
 * Gibt dem Kunden direkt nach dem Abschluss sein Vertrags-PDF aus Magicline. Das Token kommt nur in der Antwort des Abschlusses,
 * ist 2 Stunden gültig und wird erst nach erfolgreicher Auslieferung verbraucht. Keine Daten in der Adresse, nichts im Protokoll.
 * -> 200 application/pdf | 200 { ok:false, grund:'noch_nicht'|'fehler' } | 410 { ok:false, grund:'abgelaufen' } | 400 | 429
 */
const M = require('../../lib/members');
const D = require('../../lib/abschluss/danach');

function lesen(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 4000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
const antwort = (res, code, o) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return antwort(res, 405, { ok: false });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ip';
  if (!(await M.rateLimit('contract-dok:' + ip, 20, 900))) return antwort(res, 429, { ok: false, grund: 'zu_oft' });
  const b = await lesen(req);
  if (!D.TOKEN_RE.test(String(b.token || ''))) return antwort(res, 400, { ok: false, grund: 'eingabe' });
  const x = await D.nachschlagen(b.token);
  if (!x) return antwort(res, 410, { ok: false, grund: 'abgelaufen' });
  const p = await D.pdf(x);
  if (!p.ok) return antwort(res, 200, { ok: false, grund: p.grund });
  if (!(await D.verbrauchen(b.token))) return antwort(res, 410, { ok: false, grund: 'abgelaufen' });   // gleichzeitig schon geholt
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="' + p.name + '"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(p.buf);
};
