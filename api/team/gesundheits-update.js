'use strict';

/**
 * A-0588 Trainer-Ansicht zum Gesundheits-Update vor der Trainingsplanung.
 *   GET ?id=<tid>  -> was das Mitglied als neu / geändert / nicht mehr gemeldet hat
 * Der Link steht in der Posteingang-Notiz und enthält nur eine Zufallskennung. Nach dem Löschen oder 14 Tage nach dem Termin
 * gibt es dieselbe Antwort wie bei einer falschen Kennung (404). Nur mit Team-Anmeldung. Seite: /team-gesundheit.html
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const M = require('../../lib/members');
const GU = require('../../lib/waGesundheitsUpdate');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const ende = (code, o) => { res.statusCode = code; return res.end(JSON.stringify(o)); };
  const sess = await TA.requireTeam(req);
  if (!sess) return ende(401, { ok: false, error: 'unauthorized' });
  if (!Cap.requireCap(sess, 'conversations.manage', res)) return;
  if (req.method !== 'GET') return ende(405, { ok: false, error: 'method_not_allowed' });
  try {
    if (!(await M.rateLimit('team-gu:' + String(sess.user || 'team'), 120, 3600))) return ende(429, { ok: false, error: 'rate_limited' });
    const a = await GU.trainerAnsicht(new URL(req.url, 'http://x').searchParams.get('id'));
    return a ? ende(200, { ok: true, update: a }) : ende(404, { ok: false, error: 'not_found' });
  } catch (e) { return ende(503, { ok: false, error: 'unavailable' }); }
};
