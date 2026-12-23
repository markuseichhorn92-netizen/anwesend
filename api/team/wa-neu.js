'use strict';

/**
 * A-0556 „Neue Nachricht“: Team schreibt eine Nummer von sich aus per WhatsApp an.
 *   GET                                          -> { ok, neue_nachricht, freitext_zu } (was ist eingeschaltet?)
 *   POST { action:'pruefen', phone, name }       -> Vorschau (Fenster, bekannter Name, Hindernis), sendet nichts
 *   POST { action:'senden', phone, name, text, client_id } -> wie Antwort: { ok, memberId, id, mode, conversation }
 * Logik und Schutz: lib/waNeu. Schalter WA_NEUE_NACHRICHT=1 (Standard aus).
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const Inbox = require('../../lib/inbox');
const M = require('../../lib/members');
const View = require('../../lib/teamView');
const Tpl = require('../../lib/waTeamTemplates');
const Neu = require('../../lib/waNeu');
const FT = require('../../lib/waFreitext');
const { logToMagicline } = require('./conversation');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const ende = (status, o) => { res.statusCode = status; return res.end(JSON.stringify(o)); };
  const sess = await TA.requireTeam(req);
  if (!sess) return ende(401, { ok: false, error: 'unauthorized' });
  if (!Cap.requireCap(sess, 'conversations.manage', res)) return;
  if (!Inbox.hasStore) return ende(200, { ok: false, disabled: true });

  if (req.method === 'GET') return ende(200, { ok: true, neue_nachricht: Neu.on(), freitext_zu: FT.on() && !!FT.tuerSid() });
  if (req.method !== 'POST') return ende(405, { ok: false, error: 'method_not_allowed' });

  const body = await M.readBody(req);
  const author = sess.user === 'team' ? 'Team' : String(sess.user || 'Team');

  if (body.action === 'pruefen') {
    if (!(await M.rateLimit('team-wa-pruefen:' + author, 120, 3600))) return ende(429, { ok: false, error: 'zu_oft' });
    return ende(200, await Neu.pruefen({ phone: body.phone, name: body.name }));
  }
  if (body.action !== 'senden') return ende(400, { ok: false, error: 'unknown_action' });
  if (!(await M.rateLimit('team-wa-neu:' + author, 30, 3600))) return ende(429, { ok: false, error: 'zu_oft' });

  const r = await Neu.senden({ phone: body.phone, name: body.name, text: body.text, clientId: body.client_id, author: author });
  if (!r.ok) return ende(200, { ok: false, error: r.error, memberId: r.memberId, id: r.id });
  const v = await Inbox.get(r.memberId, r.id);
  if (!v) return ende(200, { ok: false, error: 'not_found' });
  if (!r.doppelt) await logToMagicline(r.memberId, v, String(body.text || '').trim(), 'whatsapp', author);
  return ende(200, { ok: true, memberId: r.memberId, id: r.id, mode: r.mode, doppelt: !!r.doppelt, templates: Tpl.publicList(),
    conversation: await View.fullConversation(v, r.memberId, await View.windowFor(v)) });
};
