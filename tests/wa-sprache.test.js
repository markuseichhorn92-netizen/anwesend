'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0373 Kunden-Sprachnachrichten: Weiche schickt die Abschrift als Body + WaVoice=1, Original bleibt als Medium.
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
  isLeadConversation: async () => true, leadTurn: async () => { spy.lead++; return { handled: false }; },
  onStatus: async () => {},
});
inject('lib/waAssistant.js', { waLog() {}, handleInbound: async () => { spy.assistant++; } });
inject('lib/ai.js', { hasAI: true });
inject('lib/leadflow.js', { onLeadMessage: async () => {}, linkPhone: async () => {}, linkEmail: async () => {} });
let ident = { memberId: 'wa491511234', snapshot: { name: 'Kunde Test' }, isLead: true };
inject('lib/waIdentity.js', { resolve: async () => ident, pickTurn: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const View = require(path.join(ROOT, 'lib/teamView.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const convs = require(path.join(ROOT, 'api/team/conversations.js'));
const hook = require(path.join(ROOT, 'api/whatsapp-twilio.js'));
const WA = require(path.join(ROOT, 'lib/whatsapp.js'));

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
  const audio = { NumMedia: '1', MediaUrl0: 'https://api.twilio.com/2010/Media/ME9', MediaContentType0: 'audio/ogg' };
  const von = { From: 'whatsapp:+491511234', ProfileName: 'K' };

  // 1) Parser
  let p = WA.parseTwilioInbound(Object.assign({ Body: 'Hallo Lena', MessageSid: 'S1', WaVoice: '1' }, von, audio))[0];
  ok('1. WaVoice=1 + Text + Audio -> voice, Medium bleibt', p.voice === true && p.text === 'Hallo Lena' && p.media[0].type === 'audio');
  p = WA.parseTwilioInbound(Object.assign({ Body: 'Hallo', MessageSid: 'S2' }, von, audio))[0];
  ok('1a. ohne WaVoice nie voice (Kunde kann es nicht selbst setzen, Signatur schützt)', p.voice === false);
  p = WA.parseTwilioInbound(Object.assign({ Body: 'Hallo', MessageSid: 'S3', WaVoice: '1' }, von))[0];
  ok('1b. WaVoice ohne Audio-Medium -> kein voice', p.voice === false);
  p = WA.parseTwilioInbound(Object.assign({ Body: '', MessageSid: 'S4', WaVoice: '1' }, von, audio))[0];
  ok('1c. leere Abschrift -> kein voice', p.voice === false);

  // 2) Nachricht ohne Übernahme (Mitglieds-/Interessentenweg): als Text gespeichert, Kennzeichen + Original
  await inbound(Object.assign({ Body: 'Wann habt ihr morgen auf?', MessageSid: 'SMv1', WaVoice: '1' }, von, audio));
  let g = await call(conv, 'GET', '/api/team/conversation?m=' + M + '&id=' + v.id);
  let msgs = g.json.conversation.messages;
  let mv = msgs.find((x) => x.voice);
  ok('2. Abschrift als Kundennachricht mit Kennzeichen', mv && mv.from === 'member' && mv.text === '🎤 abgeschrieben: Wann habt ihr morgen auf?', JSON.stringify(msgs));
  ok('2a. Original zum Anhören (Medium audio, ohne URL)', mv && mv.media.length === 1 && mv.media[0].type === 'audio' && JSON.stringify(g.json).indexOf('twilio.com') < 0);
  const roh = (await Inbox.get(M, v.id)).messages.find((x) => x.voice);
  ok('2b. gespeicherter Text ohne Kennzeichen (Lena sieht reinen Text)', roh && roh.text === 'Wann habt ihr morgen auf?');

  // 3) normale Textnachricht bleibt unverändert
  await inbound(Object.assign({ Body: 'Danke', MessageSid: 'SMv2' }, von));
  g = await call(conv, 'GET', '/api/team/conversation?m=' + M + '&id=' + v.id);
  const t = g.json.conversation.messages.find((x) => x.text === 'Danke');
  ok('3. Textnachricht ohne Kennzeichen', t && !t.voice && t.media.length === 0);

  // 4) Sprachnachricht ohne Abschrift (Weiche leitet Original ohne WaVoice): wie bisher ignoriert
  const n0 = (await Inbox.get(M, v.id)).messages.length;
  await inbound(Object.assign({ Body: '', MessageSid: 'SMv3' }, von, audio));
  ok('4. Audio ohne Abschrift: unverändert ignoriert', (await Inbox.get(M, v.id)).messages.length === n0);

  // 5) unter Übernahme: Lena schweigt, Abschrift + Original im Verlauf
  await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'takeover' });
  const l0 = spy.lead;
  await inbound(Object.assign({ Body: 'Bin gleich da', MessageSid: 'SMv4', WaVoice: '1' }, von, audio));
  g = await call(conv, 'GET', '/api/team/conversation?m=' + M + '&id=' + v.id);
  const tv = g.json.conversation.messages.filter((x) => x.voice);
  ok('5. Übernahme: Abschrift mit Kennzeichen + Audio, Lena schweigt', tv.length === 2 && tv[1].text === '🎤 abgeschrieben: Bin gleich da' && tv[1].media[0].type === 'audio' && spy.lead === l0 && sent.length === 0);
  ok('5a. Liste: Vorgang für Team ungelesen', (await call(convs, 'GET', '/api/team/conversations')).json.conversations.find((c) => c.id === v.id).teamStatus === 'neu');
  console.log(pass ? '\nalle bestanden' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
