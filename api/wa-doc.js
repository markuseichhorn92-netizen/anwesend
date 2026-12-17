'use strict';

/**
 * GET /api/wa-doc?t=<Einmal-Token>   (A-0395)
 * Liefert das PDF, das Lena gerade per WhatsApp verschickt (Twilio holt es hier ab, bevor es als
 * Dokument im Chat erscheint). Der Link ist 10 Minuten gültig und nur EINMAL abrufbar; der Token
 * ist ein 256-Bit-Zufallswert, in KV nur als Hash abgelegt (lib/waDoc). Keine personenbezogenen
 * Daten in der URL; Antwort immer ohne Cache. Unbekannt/abgelaufen/verbraucht -> 404 ohne Details.
 */

const M = require('../lib/members');
const WaDoc = require('../lib/waDoc');

function clientIp(req) { return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unknown'; }

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex');
  const fail = (code) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ ok: false })); };
  if (req.method !== 'GET') return fail(405);
  const url = new URL(req.url, 'http://x');
  const token = String(url.searchParams.get('t') || '');
  if (!WaDoc.TOKEN_RE.test(token)) return fail(404);
  if (!(await M.rateLimit('wa-doc:' + clientIp(req), 120, 3600))) return fail(429);
  const r = await WaDoc.redeem(token);
  if (!r.ok) return fail(404);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="' + r.filename.replace(/"/g, '') + '"');
  res.setHeader('Content-Length', String(r.pdf.length));
  return res.end(r.pdf);
};
