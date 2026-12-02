'use strict';

/**
 * GET /api/team/attendance?id=<memberId>&from=YYYY-MM-DD&to=YYYY-MM-DD   (Team-Session erforderlich)
 * Grundlage der Teilnahmebestätigung (A-0232): zählt die Magicline-Check-ins des
 * Mitglieds im Zeitraum je Kalendertag (Europe/Berlin, max. 1 pro Tag). Nur GET,
 * nichts wird gespeichert oder geloggt; die Antwort enthält nur Datumsangaben.
 *   -> { ok:true, from, to, checkins:N, days:N, dates:['YYYY-MM-DD', …] }
 *   -> { ok:false, error:'magicline' }  wenn Magicline nicht (vollständig) liefert –
 *      das Team-Backend lässt das Feld dann leer, es wird nie geraten.
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const M = require('../../lib/members');
const A = require('../../lib/attendance');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }
  const sess = await TA.requireTeam(req);
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unauthorized' })); }
  if (!Cap.requireCap(sess, 'checkin.manage', res)) return;

  const url = new URL(req.url, 'http://x');
  const id = String(url.searchParams.get('id') || '').trim();
  if (!id) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'missing_id' })); }
  const range = A.checkRange(url.searchParams.get('from'), url.searchParams.get('to'));
  if (!range.ok) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: range.error })); }

  let r;
  try { r = await M.checkinsBetween(id, range.from, range.to); } catch (e) { r = { ok: false }; }
  res.statusCode = 200;
  if (!r || !r.ok) return res.end(JSON.stringify({ ok: false, error: 'magicline' }));
  const c = A.countDays(r.checkins, range.from, range.to);
  return res.end(JSON.stringify({ ok: true, from: range.from, to: range.to, checkins: c.checkins, days: c.days, dates: c.dates }));
};
