'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0365 WhatsApp-Posteingang: Übernahme (Lena schweigt), strikte Antwort, Vorlagen, Fenster, Medien.
// Alles mit Fakes – kein Twilio-/Netz-Aufruf.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
const TOKEN = 'c'.repeat(64);
process.env.LENA_TEAM_TOKEN = TOKEN;
process.env.WA_TEAM_TEMPLATES = JSON.stringify([{ id: 'hallo', title: 'Hallo', sid: 'HX' + 'a'.repeat(32) }, { id: 'kaputt', title: 'x', sid: 'nope' }]);
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
inject('lib/finn/audit.js', { record: async () => ({}) });
inject('lib/push.js', { hasPush: false, sendToTeam: async () => {}, sendToMember: async () => {}, notifyMember: async () => {} });
const sent = [];   // { kind, to }
let win = { state: 'open', last: Date.now() };
const OPEN_MS = 24 * 3600 * 1000 - 600000;
inject('lib/journeys/window.js', { OPEN_MS, state: async () => win.state, lastInbound: async () => win.last, touch: async () => true });
inject('lib/members.js', {
  readBody: async (r) => r.body || {}, rateLimit: async () => true, getMember: async () => null,
  ml: async () => ({}),
});
inject('lib/receipts.js', { track: async () => {}, applyStatus: async () => {} });
const WAreal = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, WAreal, {
  hasWhatsApp: true, hasTwilio: true, hasWaText: true,
  sendText: async (to) => { sent.push({ kind: 'text', to }); return { ok: true, id: 'SM1' }; },
  sendFreeText: async (to) => { sent.push({ kind: 'freetemplate', to }); return { ok: true, id: 'SM2' }; },
  sendContentTemplate: async (to, sid) => { sent.push({ kind: 'tpl', to, sid }); return { ok: true, id: 'SM3' }; },
  verifyTwilioSignature: () => true,
}));
const spy = { assistant: 0, lead: 0, member: 0, onInbound: 0 };
let stopNext = false;
inject('lib/journeys/index.js', {
  firstDelivery: async () => true,
  onInbound: async () => { spy.onInbound++; return stopNext ? { consumed: true, kind: 'stop' } : { consumed: false }; },
  isLeadConversation: async () => true, leadTurn: async () => { spy.lead++; return { handled: true }; },
  onStatus: async () => {},
});
inject('lib/waAssistant.js', { waLog() {}, handleInbound: async () => { spy.assistant++; } });
inject('lib/ai.js', { hasAI: true });
inject('lib/leadflow.js', { onLeadMessage: async () => {}, linkPhone: async () => {}, linkEmail: async () => {} });
inject('lib/studioReply.js', Object.assign({}, require(path.join(ROOT, 'lib/studioReply.js')), { applyMemberReply: async () => { spy.member++; return { ok: true }; } }));
let ident = { memberId: 'wa491511234', snapshot: { name: 'Kunde Test' }, isLead: true };
inject('lib/waIdentity.js', { resolve: async () => ident, pickTurn: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const View = require(path.join(ROOT, 'lib/teamView.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const convs = require(path.join(ROOT, 'api/team/conversations.js'));
const hook = require(path.join(ROOT, 'api/whatsapp-twilio.js'));
const media = require(path.join(ROOT, 'api/team/wa-media.js'));

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
async function call(H, method, url, body, tok) {
  const r = { method, url, headers: { authorization: 'Bearer ' + (tok === undefined ? TOKEN : tok) }, body, on() { return this; } };
  const res = res0(); await H(r, res);
  let json = {}; try { json = JSON.parse(res.body || '{}'); } catch (e) {}
  return { status: res.statusCode, json, res };
}
async function inbound(params) {
  const raw = new URLSearchParams(params).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, f) { if (ev === 'data') setTimeout(() => f(raw), 0); if (ev === 'end') setTimeout(f, 5); return this; } };
  const res = res0(); await hook(r, res); return res;
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const M = 'wa491511234';
  const v = await Inbox.addVorgang(M, { type: 'whatsapp', channel: 'whatsapp', phone: '491511234', subject: 'WhatsApp', systemText: 'x', notifyTeam: false });
  const base = { From: 'whatsapp:+491511234', Body: 'Hallo', MessageSid: 'SMa1', ProfileName: 'K' };

  // 1) ohne Übernahme: Lena-Weg läuft (Lead-Agent)
  await inbound(base);
  ok('1. ohne Übernahme arbeitet Lena (leadTurn)', spy.lead === 1);

  // 2) Übernehmen
  let r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'takeover' });
  ok('2. takeover setzt Flag', r.json.ok && r.json.conversation.takeover && r.json.conversation.takeover.by === 'Lena', JSON.stringify(r.json).slice(0, 200));
  ok('2a. window im Verlauf (open + until)', r.json.conversation.window.state === 'open' && r.json.conversation.window.until === win.last + OPEN_MS);
  ok('2b. templates ohne SID, ungültige verworfen', r.json.templates.length === 1 && r.json.templates[0].id === 'hallo' && !JSON.stringify(r.json).includes('HXaaaa'));

  // 3) Kundennachricht mit Foto + Sprachnachricht unter Übernahme: Lena schweigt
  const before = { l: spy.lead, a: spy.assistant, m: spy.member };
  await inbound({ From: 'whatsapp:+491511234', Body: '', MessageSid: 'SMa2', NumMedia: '2', MediaUrl0: 'https://api.twilio.com/2010/Media/ME1', MediaContentType0: 'image/jpeg', MediaUrl1: 'https://api.twilio.com/2010/Media/ME2', MediaContentType1: 'audio/ogg' });
  await inbound(Object.assign({}, base, { MessageSid: 'SMa3', Body: 'Bist du da?' }));
  ok('3. unter Übernahme: kein leadTurn/Assistent/Auto-Antwort', spy.lead === before.l && spy.assistant === before.a && spy.member === before.m && sent.length === 0);
  let g = await call(conv, 'GET', '/api/team/conversation?m=' + M + '&id=' + v.id);
  const msgs = g.json.conversation.messages;
  const mm = msgs.find((x) => x.media && x.media.length);
  ok('3a. Nachricht als member gespeichert, Medien als Art+Index', msgs.length >= 3 && msgs.every((x) => !x.media || x.media.every((y) => !('u' in y))) && mm && mm.from === 'member' && mm.media[0].type === 'image' && mm.media[1].type === 'audio', JSON.stringify(msgs));
  ok('3b. Twilio-URL nie im Client-JSON', JSON.stringify(g.json).indexOf('twilio.com') < 0);
  const li = (await call(convs, 'GET', '/api/team/conversations')).json.conversations.find((c) => c.id === v.id);
  ok('3c. Liste: takeover + window + teamUnread', li && li.takeover && li.window.state === 'open' && li.teamStatus === 'neu');

  // 4) STOP bleibt aktiv
  stopNext = true; const c0 = spy.onInbound;
  await inbound(Object.assign({}, base, { MessageSid: 'SMa4', Body: 'STOP' }));
  stopNext = false;
  ok('4. STOP wird weiter von Journeys behandelt', spy.onInbound === c0 + 1);

  // 5) strikte Antwort
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'reply', text: 'Hi!', strict: true });
  ok('5. strict + Fenster offen: WhatsApp-Freitext', r.json.ok && sent.length === 1 && sent[0].kind === 'text');
  win.state = 'closed';
  const cnt = (await Inbox.get(M, v.id)).messages.length;
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'reply', text: 'Hi2', strict: true });
  ok('5a. strict + Fenster zu: window_closed, nichts gesendet/gespeichert', r.json.ok === false && r.json.error === 'window_closed' && sent.length === 1 && (await Inbox.get(M, v.id)).messages.length === cnt, JSON.stringify(r.json));
  win.state = 'unknown';
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'reply', text: 'Hi3', strict: true });
  ok('5b. strict + Fenster unbekannt = window_closed', r.json.error === 'window_closed' && sent.length === 1);

  // 6) Vorlagen
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'template', templateId: 'hallo' });
  ok('6. Vorlage aus Liste wird gesendet', r.json.ok && sent.length === 2 && sent[1].kind === 'tpl');
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'template', templateId: 'kaputt' });
  ok('6a. Vorlage nicht in Liste: 400', r.status === 400 && sent.length === 2);

  // 7) Zurück an Lena
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'release' });
  ok('7. release löscht Flag', r.json.ok && r.json.conversation.takeover === null);
  win.state = 'open'; await inbound(Object.assign({}, base, { MessageSid: 'SMa5', Body: 'wieder' }));
  ok('7a. nach release arbeitet Lena wieder', spy.lead === before.l + 1);

  // 8) Auth
  r = await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'takeover' }, 'x'.repeat(64));
  ok('8. ohne gültigen Schlüssel 401', r.status === 401);

  // 9) Medien-Proxy
  const realFetch = global.fetch; const calls = [];
  global.fetch = async (u, o) => {
    calls.push({ u: String(u), auth: !!(o && o.headers && o.headers.Authorization) });
    if (String(u).startsWith('https://api.twilio.com')) return { status: 307, ok: false, headers: new Map([['location', 'https://media.twiliocdn.com/x/ME1']]) };
    return { status: 200, ok: true, headers: new Map([['content-type', 'image/jpeg'], ['content-length', '3']]), body: { getReader() { let d = false; return { read: async () => d ? { done: true } : (d = true, { done: false, value: new Uint8Array([1, 2, 3]) }), cancel: async () => {} }; } } };
  };
  const idx = (await Inbox.get(M, v.id)).messages.findIndex((x) => x.media && x.media.length);
  r = await call(media, 'GET', '/api/team/wa-media?m=' + M + '&id=' + v.id + '&n=' + idx + '&i=0');
  ok('9. wa-media: Bytes, Auth nur beim ersten Hop', r.status === 200 && r.res.headers['Content-Type'] === 'image/jpeg' && calls.length === 2 && calls[0].auth && !calls[1].auth, JSON.stringify(calls));
  const vv = await Inbox.get(M, v.id); vv.messages[idx].media[0].u = 'https://evil.example.com/a'; await Inbox.save(M, vv);
  r = await call(media, 'GET', '/api/team/wa-media?m=' + M + '&id=' + v.id + '&n=' + idx + '&i=0');
  ok('9a. fremder Host abgelehnt', r.status === 404 && calls.length === 2);
  r = await call(media, 'GET', '/api/team/wa-media?m=' + M + '&id=' + v.id + '&n=' + idx + '&i=0', null, 'x'.repeat(64));
  ok('9b. wa-media ohne Schlüssel 401', r.status === 401);
  global.fetch = realFetch;

  console.log(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
