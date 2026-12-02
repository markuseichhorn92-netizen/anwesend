'use strict';

/**
 * GET /api/team/attendance?id=<memberId>&from=YYYY-MM-DD&to=YYYY-MM-DD   (Team-Session erforderlich)
 * Grundlage der Teilnahmebestätigung (A-0232): zählt die Magicline-Check-ins des
 * Mitglieds im Zeitraum je Kalendertag (Europe/Berlin, max. 1 pro Tag). Nur GET,
 * nichts wird gespeichert oder geloggt; die Antwort enthält nur Datumsangaben.
 * A-0233: Hat Magicline im Zeitraum keine Check-ins (oder liefert nicht), werden die
 * Trainingstage aus dem MyWellness-Kundenkalender genommen – nur Ersatz, nie gemischt.
 *   -> { ok:true, source:'magicline', from, to, checkins:N, days:N, dates:['YYYY-MM-DD', …] }
 *   -> { ok:true, source:'mywellness', from, to, checkins:0, days:N, dates:[…], magicline:'leer'|'fehler' }
 *   -> { ok:false, source:'none', magicline:'leer'|'fehler', mywellness:'nicht_gefunden'|'leer'|'fehler'|'nicht_eingerichtet' }
 *      dann lässt das Team-Backend das Feld leer, es wird nie geraten.
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const M = require('../../lib/members');
const A = require('../../lib/attendance');
const MW = require('../../lib/mwTrainingDays');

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

  const loadMagicline = () => M.checkinsBetween(id, range.from, range.to);
  const loadMyWellness = async () => {
    const m = await M.getMember(id);
    if (!m) return { ok: false, error: 'member' };
    return MW.fetchTrainingDays({ id, firstName: m.firstName, lastName: m.lastName, dateOfBirth: m.dateOfBirth, email: m.email }, range.from, range.to);
  };
  const r = await A.resolveAttendance(range.from, range.to, loadMagicline, loadMyWellness);
  res.statusCode = 200;
  return res.end(JSON.stringify(r));
};
