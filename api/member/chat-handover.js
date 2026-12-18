'use strict';

/**
 * POST /api/member/chat-handover   (Authorization: Bearer <token>)   – A-0443
 *   -> { ok, uebergabe, gueltigBis }
 *
 * Der neue Lena-Chat im Mitgliederbereich soll das angemeldete Mitglied kennen. Das Portal holt hier einen
 * Einmal-Schlüssel (Zufallswert, 2 Minuten, einmal einlösbar, lib/chatAuth.issueHandover) und reicht ihn an das
 * Chat-Skript weiter. Der Chat-Dienst löst ihn serverseitig und signiert bei /api/chat-auth (aktion „portal“) ein –
 * die Identität kommt also immer aus dieser Sitzung, nie aus Angaben im Browser.
 * Aufgaben-Sitzungen (Links mit Scope) bekommen keinen Schlüssel (lib/linkScope).
 */

const M = require('../../lib/members');
const Auth = require('../../lib/chatAuth');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const out = (code, obj) => { res.statusCode = code; return res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') return out(405, { ok: false, error: 'method_not_allowed' });
  if (!process.env.CHAT_AUTH_SECRET) return out(200, { ok: false, error: 'aus' });
  const sess = await M.getSession(M.bearer(req), { ep: 'chat-handover', req });
  if (!sess) return out(401, { ok: false, error: 'unauthorized' });
  let firstName = '';
  try { const m = await M.getMember(sess.id); firstName = (m && m.firstName) || ''; } catch (e) {}
  const h = await Auth.issueHandover({ memberId: sess.id, firstName: firstName }).catch(() => null);
  if (!h) return out(200, { ok: false, error: 'nicht_moeglich' });
  return out(200, { ok: true, uebergabe: h.token, gueltigBis: h.expiresAt });
};
