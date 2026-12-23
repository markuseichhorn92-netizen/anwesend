'use strict';

/**
 * GET /api/member/appointment-slots?id=<bookableAppointmentId>&days=<n>[&start=YYYY-MM-DD][&title=<Name>]
 *   (Authorization: Bearer <token>)
 * Freie Slots einer Termin-Art (BOOKABLE_APPOINTMENTS_READ).
 *
 * Die 6-Tage-Fenster von Magicline führt lib/bookable.slotAbfrage zusammen.
 */

const M = require('../../lib/members');
const B = require('../../lib/bookable');

function ymd(d) {
  const p = (n) => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const sess = await M.getSession(M.bearer(req), { ep: 'appointment-slots', req });
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'unauthorized' })); }

  let id = '', days = 21, start = '', titel = '';
  try {
    const u = new URL(req.url, 'http://x');
    id = u.searchParams.get('id') || ''; days = parseInt(u.searchParams.get('days') || '21', 10);
    start = u.searchParams.get('start') || ''; titel = u.searchParams.get('title') || '';
  } catch (e) {}
  if (!(days > 0)) days = 21; if (days > 42) days = 42;
  const heute = ymd(new Date());
  const genau = !!start;   // mit Startdatum genau der Zeitraum, sonst wie bisher alles Gelesene
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || isNaN(Date.parse(start)) || start < heute) start = heute;

  // A-0571: gemeinsame Abfrage (lib/bookable). Unbekannte Terminart / Kalender nicht lesbar = ok:false, nie eine leere Liste mit ok:true.
  let r = null;
  try { r = await B.slotAbfrage(id, sess.id, start, days, titel); } catch (e) { r = null; }
  if (!r || !r.ok) {
    const unklar = !!(r && r.fehler === 'terminart_unklar');
    res.statusCode = unklar ? 400 : 200;
    return res.end(JSON.stringify({
      ok: false, error: unklar ? 'bad_id' : 'kalender', slots: [],
      types: unklar ? r.arten.slice(0, 10).map((t) => ({ id: t.id, title: t.title })) : [],
    }));
  }
  const x = genau ? r : r.voll;
  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, slots: x.slots, type: { id: r.art.id, title: r.art.title }, tage: x.tage, lueckenhaft: r.lueckenhaft }));
};
