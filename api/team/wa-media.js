'use strict';

/**
 * Team-Backend: eingehendes WhatsApp-Medium (Foto/Sprache/Video/Datei) ausliefern (A-0365).
 *   GET ?m=<memberId>&id=<vorgangId>&n=<Nachrichten-Index>&i=<Medien-Index>  -> Bytes
 * Die Twilio-URL liegt nur serverseitig an der Nachricht. Abruf per Twilio-Basic-Auth, die
 * Weiterleitung (CDN) wird ohne Auth verfolgt. Nur Twilio-Hosts, https, höchstens 16 MB.
 * Nichts mit Nummer/Text wird geloggt.
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const Inbox = require('../../lib/inbox');

const MAX_BYTES = 16 * 1024 * 1024;
const TW_SID = process.env.TWILIO_ACCOUNT_SID || '';
const TW_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';

function twilioHost(h) { return h === 'api.twilio.com' || /\.twilio\.com$/.test(h) || /\.twiliocdn\.com$/.test(h); }
function plainHttps(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' || x.username || x.password) return null;
    if (/^[\d.:\[\]]+$/.test(x.hostname) || x.hostname === 'localhost') return null;   // keine IP-Literale
    return x;
  } catch (e) { return null; }
}
const SAFE_CT = /^(image|audio|video)\/[a-z0-9.+-]+$|^application\/(pdf|ogg)$/;

function fail(res, code, err) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ ok: false, error: err })); }

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const sess = await TA.requireTeam(req);
  if (!sess) return fail(res, 401, 'unauthorized');
  if (!Cap.requireCap(sess, 'conversations.manage', res)) return;
  if (req.method !== 'GET') return fail(res, 405, 'method_not_allowed');
  if (!Inbox.hasStore) return fail(res, 200, 'disabled');
  if (!(TW_SID && TW_TOKEN)) return fail(res, 503, 'no_twilio');

  const q = new URL(req.url, 'http://x').searchParams;
  const n = parseInt(q.get('n'), 10), i = parseInt(q.get('i'), 10);
  if (!q.get('m') || !q.get('id') || !(n >= 0) || !(i >= 0)) return fail(res, 400, 'bad_request');
  const v = await Inbox.get(q.get('m'), q.get('id'));
  const msg = v && (v.messages || [])[n];
  const med = msg && msg.media && msg.media[i];
  if (!med || !med.u) return fail(res, 404, 'not_found');

  let url = plainHttps(med.u);
  if (!url || !twilioHost(url.hostname)) return fail(res, 404, 'not_found');
  try {
    let r = null, auth = 'Basic ' + Buffer.from(TW_SID + ':' + TW_TOKEN).toString('base64');
    for (let hop = 0; hop < 4; hop++) {
      r = await fetch(url.toString(), { redirect: 'manual', headers: hop === 0 ? { Authorization: auth } : {} });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
        const next = plainHttps(new URL(r.headers.get('location'), url).toString());
        if (!next) return fail(res, 502, 'bad_redirect');
        url = next; continue;   // ab hier ohne Auth
      }
      break;
    }
    if (!r || !r.ok) return fail(res, 502, 'upstream');
    const len = parseInt(r.headers.get('content-length') || '0', 10);
    if (len > MAX_BYTES) return fail(res, 413, 'too_large');
    const chunks = []; let total = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BYTES) { try { await reader.cancel(); } catch (e) {} return fail(res, 413, 'too_large'); }
      chunks.push(Buffer.from(value));
    }
    let ct = String(r.headers.get('content-type') || med.ct || '').split(';')[0].trim().toLowerCase();
    if (!SAFE_CT.test(ct)) ct = SAFE_CT.test(String(med.ct || '')) ? med.ct : 'application/octet-stream';
    res.statusCode = 200;
    res.setHeader('Content-Type', ct);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    return res.end(Buffer.concat(chunks));
  } catch (e) { return fail(res, 502, 'upstream'); }
};
