'use strict';

/**
 * POST /api/rueckblick-anfrage   { email, dob, hp, dauerMs, einw, vorab }   (öffentlich, KEIN Bearer)
 * A-0522 „Mein Jahresrückblick“ per QR-Code. Logik und Sicherheit: lib/rueckblickAnfrage.js.
 * einw = Textversion des angekreuzten Kästchens (A-0562), sonst leer. GET → { einwilligung: true|false } (Schalter).
 * A-0585: GET meldet auch codeVorab; mit Kreuz + vorab:true antwortet POST { ok, schritt:'code', token, kanal, hint | codeFehler } – der Code ist dann schon unterwegs.
 * Antwort bei Treffer: { ok, token, ttlSec, scope:'rueckblick', go:'home', codeNoetig } – sonst immer dieselbe Form
 * { ok:false, error, message } (kein Hinweis, ob es die Adresse gibt). Keine Werte in URL oder Logs, nie zwischenspeichern.
 */

const A = require('../lib/rueckblickAnfrage');
const M = require('../lib/members');
const RB = require('../lib/waRueckblick');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  if (req.method === 'GET') return res.end(JSON.stringify({ ok: true, einwilligung: RB.einwAn(), codeVorab: require('../lib/rueckblickCodeVorab').an() }));   // A-0562: Kästchen zeigen? (nur der Schalter)
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unbekannt';
  const b = await M.readBody(req);
  let r;
  try { r = await A.anfragen({ email: b.email, dob: b.dob, hp: b.hp, dauerMs: b.dauerMs, einw: b.einw, vorab: b.vorab === true, ip: ip, host: req.headers['host'] }); }
  catch (e) { r = { status: 200, body: { ok: false, error: 'nichts_gefunden', message: A.NEUTRAL } }; }   // nie Fehlertext nach außen
  res.statusCode = r.status || 200;
  return res.end(JSON.stringify(r.body));
};
