'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0475 Lena-Menü im Interessenten-Weg (lib/journeys/leadchat.leadTurn): „Menü“ → Interessenten- bzw. Gast-Menü (mit gebuchtem
// Probetraining), Menüpunkt → feste Antwort ohne Lead-Agent, „weiter“-Punkt → fester Satz an den Lead-Agenten, Menü-Knopf an
// Antworten des Lead-Agenten, Schalter aus / andere Nummer → unverändert. Kein Netz.
['WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'JOURNEYS_LEAD_AI'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const PHONE = '4915100000000', ANDERE = '4915199999999';
inject('lib/journeys/config.js', { journeyOn: async () => true, aiAllowedFor: () => true, on: () => true });
inject('lib/journeys/store.js', {});
let facts = {};
inject('lib/journeys/hooks.js', { onLeadContact: async () => ({ facts: facts }) });
inject('lib/leadflow.js', { getLeadByPhone: async () => ({ id: 'L1', name: 'Gast' }), recordLead: async () => null, onLeadMessage: async () => ({}), leadIntro: () => 'Hallo' });
const alerts = [];
inject('lib/inbox.js', { reply: async () => ({}), get: async () => ({ id: 'V1', messages: [] }), save: async () => ({}), alertTeam: async (m, v, g) => { alerts.push(g); } });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/receipts.js', { track: async () => {} });
const agent = [];
inject('lib/finn/channels.js', { whatsappLead: async (o) => { agent.push(o.text); return { handled: true, text: 'Gern! Wann passt es dir?', buttons: null }; } });
const out = [];
const W = require('../lib/whatsapp');
W.hasWhatsApp = true; W.hasWaButtons = true;
W.sendButtons = async (to, b) => { out.push({ to, buttons: b }); return { ok: true, id: 'x' }; };
W.sendText = async (to, t) => { out.push({ to, text: t }); return { ok: true, id: 'y' }; };
require('../lib/ai').hasAI = true;
const LM = require('../lib/lenaMenue');
LM._setDeps({ hours: async () => ({ openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '00:00:00', timeTo: '23:59:59' }] }), utilization: async () => ({ percent: 80, status: 'high' }) });
const LC = require('../lib/journeys/leadchat');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const T = (x) => x.text || (x.buttons && x.buttons.body) || '';   // A-0494: feste Texte gehen mit „☰ Menü“-Knopf
async function turn(text, payload, from) {
  out.length = 0; agent.length = 0;
  await LC.leadTurn({ memberId: 'wa1', vorgang: { id: 'V1', messages: [] }, msg: { from: from || PHONE, text: text, payload: payload || '', id: 'm' + Math.random() } });
  return out.slice();
}
(async function () {
  process.env.WA_MENUE = 'markus'; process.env.WA_MENUE_NUR = PHONE;
  let o = await turn('Menü');
  ok(o.length === 1 && o[0].buttons.content === 'menue_lead' && o[0].buttons.options.length === 8 && agent.length === 0, 'L1 Interessenten-Menü ohne Agent');
  o = await turn('x', 'menu:preise');
  ok(/fit-inn-trier\.de\/preise/.test(T(o[0])) && agent.length === 0, 'L2 Preise fest');
  o = await turn('Wie voll ist es?');
  ok(/ziemlich voll/.test(T(o[0])) && agent.length === 0, 'L3 getippter Titel nach Menü');
  o = await turn('x', 'menu:team');
  ok(alerts.length === 1 && /Team weiter/.test(T(o[0])), 'L4 Team-Übergabe');
  o = await turn('x', 'menu:probe_chat');
  ok(agent[0] === LM.WEITER.probe_chat && o[0].buttons.options.map((x) => x.id).join() === 'menu:open', 'L5 Chat-Buchung → fester Satz an den Lead-Agenten, Antwort mit „☰ Menü“');
  facts = { trialAt: Date.now() + 2 * 86400000 };
  o = await turn('Menü');
  ok(o[0].buttons.content === 'menue_gast' && o[0].buttons.options[0].id === 'menu:g_termin', 'L6 Probetraining gebucht → Gast-Menü');
  o = await turn('x', 'menu:g_mitbringen');
  ok(/Handtuch/.test(T(o[0])) && agent.length === 0, 'L7 Was mitbringen fest');
  o = await turn('x', 'menu:g_termin');
  ok(/Dein Probetraining ist am/.test(o[0].buttons.body), 'L8 Mein Probetraining aus den Termin-Daten');
  facts = {};
  o = await turn('Menü', '', ANDERE);
  ok(agent[0] === 'Menü' && !o[0].buttons, 'L9 andere Nummer: unverändert an den Agenten');
  delete process.env.WA_MENUE;
  o = await turn('Menü');
  ok(agent[0] === 'Menü' && !o[0].buttons, 'L10 Schalter aus: unverändert');
  console.log('lena-menue-lead-a0475: ' + n + ' Prüfungen ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
