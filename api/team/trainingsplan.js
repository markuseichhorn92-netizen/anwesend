'use strict';

/**
 * A-0339 Stufe 3: Trainer-Freigabe für Plan-Vorschläge von WhatsApp-Lena.
 *   GET  ?id=<vorschlag>                         -> Vorschlag + Vorschau (Übungen, Sätze, Cardio)
 *   POST { id, entscheidung:'frei'|'ab', direkt } -> frei: Plan geht ans Mitglied (WhatsApp, sonst Mail);
 *                                                   direkt: zusätzlich ins Technogym-Konto (Stufe 2, falls aktiv)
 * Nur mit Team-Anmeldung (Trainer oder Admin, Recht conversations.manage). Seite: /team-plan.html
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const M = require('../../lib/members');
const TP = require('../../lib/waTrainingsplan');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const sess = await TA.requireTeam(req);
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unauthorized' })); }
  if (!Cap.requireCap(sess, 'conversations.manage', res)) return;

  if (req.method === 'GET') {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const p = await TP.getProposal(id);
    if (!p) { res.statusCode = 404; return res.end(JSON.stringify({ ok: false, error: 'not_found' })); }
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, vorschlag: { id: p.id, status: p.status, name: p.name, at: p.at, by: p.by || null, vorschau: p.vorschau, direktMoeglich: TP.assignConfigured() && !!p.verified } }));
  }
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }
  if (!(await M.rateLimit('team-tpv:' + String(sess.user || 'team'), 60, 3600))) { res.statusCode = 429; return res.end(JSON.stringify({ ok: false, error: 'rate_limited' })); }
  const body = await M.readBody(req);
  const r = await TP.decide({ id: body.id, entscheidung: body.entscheidung, direkt: body.direkt === true, by: sess.user === 'team' ? 'Team' : String(sess.user || 'Team') });
  res.statusCode = r.ok ? 200 : (r.error === 'not_found' ? 404 : 409);
  return res.end(JSON.stringify(r));
};
