'use strict';

/**
 * WhatsApp-Sendeprotokoll (A-0381) – nur Team/Lena-Token.
 *   POST { eintraege: [ { phone, text, sid, trigger, at?, status?, code?, name? } … ] }   (höchstens 40)
 *     -> { ok, neu, bekannt, doppelt, ungueltig, fehler }
 *   POST { entfernen: true }   Rückweg: entfernt alles, was das Protokoll eingetragen hat -> { ok, entfernt, verlaeufe }
 * Trägt Direktsendungen (Twilio vom VPS) ins Postfach ein bzw. zieht den Zustellstatus nach. Siehe lib/waSendLog.js.
 * Datenschutz: Antwort und Logs enthalten nur Zahlen, nie Nummern oder Text.
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const Inbox = require('../../lib/inbox');
const M = require('../../lib/members');
const Log = require('../../lib/waSendLog');

const MAX = 40;

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  const sess = await TA.requireTeam(req);
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unauthorized' })); }
  if (!Cap.requireCap(sess, 'conversations.manage', res)) return;
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }
  if (!Inbox.hasStore) { res.statusCode = 200; return res.end(JSON.stringify({ ok: false, disabled: true })); }

  const body = await M.readBody(req);
  if (body && body.entfernen === true) {   // Rückweg (A-0381): alles vom Sendeprotokoll Eingetragene zurücknehmen
    const e = await Log.entfernen();
    res.statusCode = 200; return res.end(JSON.stringify({ ok: true, entfernt: e.nachrichten, verlaeufe: e.verlaeufe }));
  }
  const list = Array.isArray(body && body.eintraege) ? body.eintraege : null;
  if (!list) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'eintraege_fehlen' })); }
  if (list.length > MAX) { res.statusCode = 413; return res.end(JSON.stringify({ ok: false, error: 'zu_viele', max: MAX })); }

  const out = { ok: true, neu: 0, bekannt: 0, doppelt: 0, ungueltig: 0, fehler: 0 };
  const cache = {};
  for (const e of list) {
    const r = await Log.record(e, cache);   // nacheinander: gleiche Nummer = derselbe Verlauf, keine Doppel-Threads
    out[r.result] = (out[r.result] || 0) + 1;
  }
  out.ok = out.fehler === 0;
  res.statusCode = 200;
  return res.end(JSON.stringify(out));
};
