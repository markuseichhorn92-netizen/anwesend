'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0596 Ende-zu-Ende: WhatsApp-Gespräch über den echten Twilio-Webhook – Probetraining buchen, Frage nach der Begleitung, „Ja“ → EINE Antwort
// mit persönlichem Link (ohne Modell), danach die zurückgestellte Werbe-Frage; „Nein danke“; spontane Ansage; Schalter aus = alter Weg.
// NICHTS geht an Magicline oder an die Begleitung (Attrappen).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.TWILIO_SKIP_VALIDATION = '1'; delete process.env.WA_BEGLEITUNG; process.env.WA_BEGLEITUNG_LINK = '1'; process.env.WA_AUSWEICH = '1';
delete process.env.JOURNEYS; delete process.env.JOURNEYS_MODE; delete process.env.JOURNEYS_TRACK; delete process.env.JOURNEYS_LEAD_AI;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);

// ── Modell mit Drehbuch ──
const calls = []; let script = [];
inject('lib/ai.js', {
  hasAI: true, MODEL: 'test', MODEL_PLAN: 'test', MODEL_ANALYSIS: 'test',
  async messagesRaw(o) {
    calls.push({ tools: (o.tools || []).map((t) => t.name), system: String(Array.isArray(o.system) ? o.system.map((s) => s.text).join('\n') : o.system || ''), scope: o.securityScope, last: o.messages[o.messages.length - 1] });
    const next = script.shift();
    if (!next) return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }], stopReason: 'end_turn' };
    return { ok: true, content: next, stopReason: next.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
  },
  cacheBlocks: (a, b) => [{ type: 'text', text: a }, { type: 'text', text: b }],
});
const TU = (name, input) => ({ type: 'tool_use', id: 'tu_' + name + '_' + Math.random().toString(36).slice(2, 7), name: name, input: input || {} });
const TX = (text) => ({ type: 'text', text: text });

// ── WhatsApp, Connect, Magicline ──
const sent = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, {
  hasWhatsApp: true, hasTwilio: true, hasWaButtons: false,
  sendText: async (to, text) => { sent.push({ to: String(to), text: String(text) }); return { ok: true, id: 'SM' + sent.length }; },
  sendButtons: async () => ({ ok: false, error: 'no_buttons' }),
  verifyTwilioSignature: () => true,
}));
const DAY = 86400000;
const base = Math.floor(Date.now() / DAY) * DAY + 2 * DAY;          // übermorgen 00:00 UTC
const SLOT_EVE = new Date(base + 16 * 3600000).toISOString();     // 17/18 Uhr Berlin
const SLOT_MORN = new Date(base + 7 * 3600000).toISOString();     // 8/9 Uhr Berlin
const SLOT_EVE2 = new Date(base + DAY + 17 * 3600000).toISOString();
const bookings = [];
inject('lib/connect.js', {
  wantTrainer: () => true,
  getTrialSlots: async () => ({ status: 200, json: { slots: [{ startDateTime: SLOT_MORN }, { startDateTime: SLOT_EVE }, { startDateTime: SLOT_EVE2 }] } }),
  bookTrial: async (d) => { bookings.push(d); return { ok: true, status: 200, json: { customerId: 99000 + bookings.length, customerNumber: 'L-' + (99000 + bookings.length) } }; },
});
inject('lib/members.js', { findAllByPhone: async () => [], findByPhone: async () => null, searchByEmail: async () => [], getLeadConfig: async () => null, rateLimit: async () => true, getMember: async () => null, createLead: async () => ({ ok: false }) });
const legacy = [];
inject('lib/studioReply.js', { applyMemberReply: async (m, v, t) => { legacy.push(t); } });
inject('lib/waAssistant.js', { waLog: () => {}, handleInbound: async () => {} });
inject('lib/privacy.js', { recordConsent: async () => ({}) });
const teamPush = [];
inject('lib/push.js', { notifyMember: async () => {}, sendToMember: async () => {}, sendToTeam: async (o) => { teamPush.push(o); }, hasPush: true, allPushMembers: async () => [] });

const H = require(path.join(ROOT, 'api/whatsapp-twilio.js'));
const LF = require(path.join(ROOT, 'lib/leadflow.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Channels = require(path.join(ROOT, 'lib/finn/channels.js'));
const Tools = require(path.join(ROOT, 'lib/finn/tools.js'));

function req(params) {
  const raw = new URLSearchParams(params).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, cb) { if (ev === 'data') cb(raw); else if (ev === 'end') Promise.resolve().then(cb); return r; } };
  return r;
}
let sid = 0;
async function say(from, body, name) { const res = { statusCode: 0, setHeader() {}, end() {} }; await H(req({ From: 'whatsapp:+' + from, Body: body, MessageSid: 'SMin' + (++sid), ProfileName: name || '' }), res); return res.statusCode; }


let nr = 0; const AW = require(path.join(ROOT, 'lib/ausweich.js'));
AW.antwortLink = async () => { const id = 'LinkLink' + (1000 + (++nr)); return { ok: true, id: id, url: 'https://chat.example/a/' + id }; };
const L = require(path.join(ROOT, 'lib/journeys/companionLink.js'));

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto';
  async function buchen(P, name) {
    script = [[TX('Hi! Was ist dein Ziel?')]]; await say(P, 'Hi, ich würde gern ein Probetraining machen', name);
    script = [[TU('get_trial_slots', { daypart: 'abends' })], [TX('Frei wäre: [[antworten: Termin 1 | Termin 2]]')]]; await say(P, 'abends', name);
    script = [[TU('book_trial', { startDateTime: SLOT_EVE, firstname: name.split(' ')[0], lastname: 'Neu', dateOfBirth: '01.02.1990' })]]; await say(P, 'Den ersten bitte', name);
    const s = sent.length; await say(P, 'Ja', name); return sent.slice(s).map((x) => x.text).join('\n');
  }
  // 1. Buchung → feste Frage → „Ja“ → Link ohne Modell
  const P = '4915177770001'; const t1 = await buchen(P, 'Lea Neu');
  ok('1. Frage nach der Begleitung kommt', /1\) Ja, jemand kommt mit/.test(t1) && !/Tipps und Angebote/.test(t1), t1);
  ok('1a. Prompt: Link-Regel, kein Werkzeug book_companion', /schickt das System|verschickt das System/.test(calls[calls.length - 1].system) && calls[calls.length - 1].tools.indexOf('book_companion') < 0);
  let c0 = calls.length, s0 = sent.length; await say(P, 'Ja, jemand kommt mit', 'Lea Neu'); let neu = sent.slice(s0).map((x) => x.text);
  ok('2. genau eine Nachricht mit Link, ohne Modell', calls.length === c0 && neu.filter((t) => /\/b\/LinkLink1001/.test(t)).length === 1, neu.join(' | '));
  ok('2a. ab 18 + eine Person genannt', /18/.test(neu[0]) && /eine Person/.test(neu[0]));
  ok('2b. danach die Werbe-Frage', /Tipps und Angebote/.test(neu.join('\n')) && neu.length === 2, String(neu.length));
  ok('2c. nichts angelegt', bookings.length === 1);
  await say(P, 'Nein, danke', 'Lea Neu');
  // 3. spontane Ansage → derselbe Link, kein zweiter
  c0 = calls.length; s0 = sent.length; await say(P, 'Begleitung', 'Lea Neu'); neu = sent.slice(s0).map((x) => x.text);
  ok('3. „Begleitung“ → derselbe Link', calls.length === c0 && neu.length === 1 && /LinkLink1001/.test(neu[0]) && nr === 1, neu.join(' | '));
  // 4. Begleitung trägt sich ein → Buchung im selben Termin, nichts an die Begleitung
  const r = await L.speichern('LinkLink1001', { vorname: 'Ben', nachname: 'Muster', handy: '0176 55500123', geburt: '04.05.1990', wer: 'selbst', einverstanden: true });
  ok('4. angemeldet im selben Termin', r.ok && r.status === 'angemeldet' && bookings.length === 2 && bookings[1].startDateTime === SLOT_EVE, JSON.stringify(r));
  ok('4a. nichts an die Begleitung', sent.every((x) => String(x.to).replace(/[^0-9]/g, '') !== '4917655500123'));
  const box = (await require(path.join(ROOT, 'lib/inbox.js')).list('wa' + P))[0];
  ok('4b. Team-Notiz im selben Vorgang', box && (box.notes || []).some((n) => /angemeldet: Ben Muster/.test(n.text)));
  s0 = sent.length; await say(P, 'Ich bringe noch eine Freundin mit', 'Lea Neu'); ok('5. nach Nutzung: Hinweis statt neuem Link', /schon eingetragen/.test(sent[s0].text) && nr === 1, sent[s0] && sent[s0].text);
  // 6. „Nein danke“ → kein Link
  const Q = '4915177770002'; await buchen(Q, 'Tom Neu'); s0 = sent.length; script = [[TX('Alles klar, dann bis bald!')]]; await say(Q, 'Nein danke', 'Tom Neu'); neu = sent.slice(s0).map((x) => x.text).join('\n');
  ok('6. Nein → kein Link, Werbe-Frage danach', nr === 1 && !/\/b\//.test(neu) && /Tipps und Angebote/.test(neu), neu);
  // 7. Schalter aus → alles wie vorher
  delete process.env.WA_BEGLEITUNG_LINK; const Z = '4915177770003'; const t7 = await buchen(Z, 'Ina Neu');
  ok('7. aus: keine Begleit-Frage', !/jemanden mitbringen/.test(t7), t7); s0 = sent.length; await say(Z, 'Begleitung', 'Ina Neu'); ok('7a. aus: kein Link', nr === 1 && !/\/b\//.test(sent.slice(s0).map((x) => x.text).join()));
  console.log(pass ? '\nbegleitung-link-e2e-a0596 ✓' : '\nbegleitung-link-e2e-a0596 FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
