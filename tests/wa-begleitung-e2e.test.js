'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0382 Ende-zu-Ende im Teststapel: ganzes WhatsApp-Gespräch über den echten Twilio-Webhook mit vorgegebenen
// Modellantworten – Probetraining buchen, Lena fragt nach Begleitung, Ja, Daten, Einverständnis, Bestätigung,
// Anmeldung im selben Termin. NICHTS geht an Magicline oder an die Begleitung (Attrappen, sent-Liste geprüft).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.TWILIO_SKIP_VALIDATION = '1'; process.env.WA_BEGLEITUNG = '1';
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


(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const P = '4915177770001'; const COMP = '4917655500123';
  process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto';

  // 1. Probetraining buchen (wie im Lead-Agent-Test)
  script = [[TX('Hi Lea! Was ist dein Ziel?')]];
  await say(P, 'Hi, ich würde gern ein Probetraining machen', 'Lea Neu');
  script = [[TU('get_trial_slots', { daypart: 'abends' })], [TX('Frei wäre: [[antworten: Termin 1 | Termin 2]]')]];
  await say(P, 'abends', 'Lea Neu');
  script = [[TU('book_trial', { startDateTime: SLOT_EVE, firstname: 'Lea', lastname: 'Neu', dateOfBirth: '01.02.1990' })]];
  await say(P, 'Den ersten bitte. Lea Neu, 01.02.1990', 'Lea Neu');
  const s1 = sent.length;
  await say(P, 'Ja', 'Lea Neu');
  ok('1. eigene Buchung (1 Magicline-Buchung)', bookings.length === 1 && bookings[0].startDateTime === SLOT_EVE);
  const bookData = sent.slice(s1).map((x) => x.text).join('\n');
  ok('1a. feste Frage nach der Begleitung mit „Ja, jemand kommt mit“ / „Nein danke“', /jemanden mitbringen/.test(bookData) && /1\) Ja, jemand kommt mit/.test(bookData) && /2\) Nein danke/.test(bookData), bookData.slice(-400));
  ok('1b. Werbe-Frage NICHT zugleich (bloßes „Ja“ darf keine Einwilligung erteilen)', !/Tipps und Angebote/.test(bookData) && !(await require(path.join(ROOT, 'lib/journeys/inbound.js')).pendingAsk(P)));
  ok('1c. Werkzeug im Lead-Prompt sichtbar', /jemanden mitbringen/.test(calls[calls.length - 1].system) && calls[calls.length - 1].tools.indexOf('book_companion') >= 0);

  // 2. „Nein danke“ wird respektiert – später „Ja“ geht trotzdem (separater Durchlauf unten), hier zuerst Ja
  script = [[TX('Schön! Wie heißt deine Begleitung (Vor- und Nachname)?')]];
  await say(P, 'Ja, ich bringe jemanden mit', 'Lea Neu');
  script = [[TX('Und die eigene Handynummer + Geburtsdatum? Sie sollte einverstanden sein, dass ich sie anmelde – ist das okay für sie?')]];
  await say(P, 'Ben Muster', 'Lea Neu');
  ok('2. bisher nichts angelegt', bookings.length === 1);

  // 3. alle Angaben -> Werkzeug -> Bestätigung mit Klartext, noch nichts angelegt
  script = [[TU('book_companion', { firstname: 'Ben', lastname: 'Muster', phone: '0176 55500123', dateOfBirth: '04.05.1990', agreed: true })]];
  await say(P, '0176 55500123, 04.05.1990, ja er ist einverstanden', 'Lea Neu');
  const conf = sent[sent.length - 1].text;
  ok('3. Bestätigung nennt Namen + „du hast ihn angemeldet“ + STOP, noch nicht angelegt', /Ben Muster/.test(conf) && /dass du/.test(conf) && /STOP/.test(conf) && bookings.length === 1, conf);

  // 4. Ja -> Anmeldung im selben Termin
  const s4 = sent.length;
  await say(P, 'Ja', 'Lea Neu');
  ok('4. zweite Buchung im selben Termin, eigene Nummer der Begleitung', bookings.length === 2 && bookings[1].startDateTime === SLOT_EVE && /^\+4917655500123$/.test(bookings[1].phone), JSON.stringify(bookings[1]));
  ok('4a. Notiz nennt die anmeldende Person', /BEGLEITUNG von Lea/.test(bookings[1].note), bookings[1].note);
  ok('4b. Platzhalter-E-Mail, keine Werbe-Einwilligung', /\+beg-/.test(bookings[1].email) && bookings[1].marketing === false);
  ok('4c. NICHTS an die Begleitung gesendet (nur an Lea)', sent.every((x) => String(x.to).replace(/[^0-9]/g, '') !== COMP), JSON.stringify(sent.map((x) => x.to)));
  ok('4d. Lea bekommt eine Erfolgsmeldung', sent.slice(s4).some((x) => /Erledigt/.test(x.text)));
  const Companion = require(path.join(ROOT, 'lib/journeys/companion.js'));
  const v = await Companion.view('99002');
  ok('4e. Lesesicht für den Bestätigungs-Dienst: Begleitung von Lea', v.ok && v.companion && v.by === 'Lea', JSON.stringify(v));
  const box = (await require(path.join(ROOT, 'lib/inbox.js')).list('wa' + P))[0];
  ok('4f. Team-Notiz im Vorgang', box && (box.notes || []).some((n) => /Begleitung zum Probetraining/.test(n.text)), JSON.stringify(box && box.notes));
  const lead = await LF.getLeadByPhone(P);
  const afterAll = sent.slice(s4).map((x) => x.text).join('\n');
  ok('4h. danach (nicht vorher) die Frage nach Tipps und Angeboten', /Tipps und Angebote/.test(afterAll) && !!(await require(path.join(ROOT, 'lib/journeys/inbound.js')).pendingAsk(P)));
  ok('4g. Begleitung NICHT als eigener Journey-Lead gestartet (keine Nachrichten ohne Einwilligung)', (await LF.getLeadByPhone(COMP)) == null);

  // 5. nochmal dieselbe Person -> Dublette, keine dritte Buchung
  script = [[TU('book_companion', { firstname: 'Ben', lastname: 'Muster', phone: '0176 55500123', dateOfBirth: '04.05.1990', agreed: true })]];
  await say(P, 'Ben nochmal anmelden', 'Lea Neu');
  await say(P, 'Ja', 'Lea Neu');
  ok('5. keine dritte Buchung (Dublette)', bookings.length === 2, String(bookings.length));

  // 6. Minderjährige Begleitung wird abgewiesen
  script = [[TU('book_companion', { firstname: 'Kai', lastname: 'Jung', phone: '0176 55500999', dateOfBirth: '04.05.' + (new Date().getFullYear() - 16), agreed: true })]];
  await say(P, 'Kai, 16', 'Lea Neu');
  await say(P, 'Ja', 'Lea Neu');
  ok('6. unter 18: nicht angelegt', bookings.length === 2);

  console.log(pass ? '\nwa-begleitung-e2e ✓' : '\nwa-begleitung-e2e FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
