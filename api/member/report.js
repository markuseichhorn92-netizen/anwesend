'use strict';

/**
 * GET /api/member/report   (Authorization: Bearer <token>)
 * A-0474 „Mein Fit-Inn-Bericht“: liefert den von Lena erstellten Bericht der EIGENEN Sitzung (bericht:<id>, verschlüsselt,
 * 24 h). Über den Einmal-Link (Aktion report) ist die Sitzung nur für me + report freigegeben (lib/linkScope).
 * Keine Werte in Logs, nicht zwischenspeichern, nicht indexieren.
 */

const M = require('../../lib/members');
const Speicher = require('../../lib/berichtSpeicher');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method && req.method !== 'GET') { res.statusCode = 405; return res.end(JSON.stringify({ error: 'method_not_allowed' })); }
  const sess = await M.getSession(M.bearer(req), { ep: 'report', req });
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'unauthorized' })); }
  const bericht = await Speicher.lesen(sess.id);
  res.statusCode = 200;
  if (!bericht) return res.end(JSON.stringify({ ok: false, error: 'kein_bericht' }));
  return res.end(JSON.stringify({ ok: true, bericht: bericht }));
};
