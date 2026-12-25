'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0525 (Markus 19.12.2026 19:07): Lena schrieb „Das gebe ich ans Team weiter, jemand meldet sich hier bei dir.“ und hängte „Ja, gern“ / „Nein, danke“
// / „☰ Menü“ an – die Knöpfe gehörten zum ursprünglichen Entwurf, den die Über-Lena zur Übergabe umgeschrieben hatte. Nach einer Übergabe ans Team
// gibt es laut Knopf-Regel (A-0515) keine Knöpfe. Geprüft: ownerReply (Marker-Knöpfe), ownerChoice (eigene Knöpfe), Regel aus = wie vorher.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_ECHTE_KI', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF',
  'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER',
  'WA_KNOEPFE_REGEL', 'WA_KNOEPFE_NUR', 'WA_KNOEPFE_REGEL_WEB', 'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217025582, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
const PHONE = '4915100000000', ANDERE = '4915199999999';
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [] });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const alerts = [];
let vPhone = PHONE, takeover = null;
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}),
  get: async () => ({ id: 'V1', phone: vPhone, takeover: takeover }), save: async () => ({}) });
let fenster = 'open';
inject('lib/journeys/window.js', { state: async () => fenster, isOpen: async () => fenster === 'open', touch: async () => {} });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('api/member/coach.js', { memberDetails: async () => ({ text: 'Vertrag: aktiv' }) });
let concierge = 'Alles klar.'; const agentAufrufe = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentAufrufe.push(o); return { handled: true, text: concierge, agent: 'concierge' }; } });

const AI = require('../lib/ai');
let modellAufrufe = 0;
AI.hasAI = true;
AI.messagesRaw = async () => { modellAufrufe++; return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] }; };
global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true }) });
const LM = require('../lib/lenaMenue');
const WA = require('../lib/waAssistant');
const W = require('../lib/whatsapp');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const KR = require('../lib/knopfRegel');
const MENUE_ID = 'menu:open';

LM._setDeps({ hours: async () => null, utilization: async () => null, termine: async () => [], vertrag: async () => ({ contractId: 77, rateName: 'Basic', cancelled: false }), pausen: async () => ({ current: [] }),
  mitgliederLink: async () => ({ ok: true, text: 'Link' }), selbst: async () => ({ ok: true, text: 'x' }), berichtAn: () => true, kennenlernenAn: () => true });

const req = { headers: { host: 'x.test' } };
async function reset(regel, menue) {
  sent.length = 0; alerts.length = 0; stats.length = 0; fenster = 'open'; vPhone = PHONE; takeover = null;
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  ['WA_KNOEPFE_REGEL', 'WA_KNOEPFE_NUR', 'WA_KNOEPFE_REGEL_WEB', 'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB'].forEach((k) => { delete process.env[k]; });
  if (regel) { process.env.WA_KNOEPFE_REGEL = regel; process.env.WA_KNOEPFE_NUR = '+49 151 00000000'; }
  if (menue) { process.env.WA_MENUE = menue; process.env.WA_MENUE_NUR = '+49 151 00000000'; }
}
const ids = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.id) : []);
const titles = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.title) : []);

const UL_TEAM = 'Das gebe ich ans Team weiter, jemand meldet sich hier bei dir. 💪';
let ulUmschreiben = true;
inject('lib/ueberLena.js', { pruefe: async (o) => ({ ok: true, text: ulUmschreiben ? UL_TEAM : o.text }), kontext: () => {}, beleg: () => {}, beginTurn: () => {}, endTurn: () => {} });
const EN = 'Ich verstehe dich – ich nehme das Cardio raus und mehr Kraft dazu. Soll ich das so machen? [[antworten: Ja, gern | Nein, danke]]';
(async function () {
  // A) Regel an (nur Markus): Entwurf mit Knöpfen wird zur Team-Übergabe umgeschrieben → KEINE Knöpfe
  await reset('markus', 'markus');
  await WA.ownerReply(MEMBER.id, 'V1', EN, 'Lena');
  ok(sent.length === 1 && sent[0].text === UL_TEAM && !sent[0].buttons, 'A1 ownerReply: Übergabe-Text ohne Knöpfe (' + JSON.stringify(titles(sent[0])) + ')');
  await reset('markus', 'markus');
  await WA.ownerChoice(MEMBER.id, 'V1', 'Soll ich das Cardio rausnehmen?', [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], 'Soll ich das Cardio rausnehmen?\n\n1. Ja, gern\n2. Nein, danke', 'Lena');
  ok(sent.length === 1 && sent[0].text === UL_TEAM && !sent[0].buttons, 'A2 ownerChoice: Übergabe-Text ohne Knöpfe (' + JSON.stringify(titles(sent[0])) + ')');
  // B) Umschreibung ist KEINE Übergabe → Knöpfe bleiben wie bisher
  ulUmschreiben = false; await reset('markus', 'markus');
  await WA.ownerChoice(MEMBER.id, 'V1', 'Soll ich das Cardio rausnehmen?', [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], 'Soll ich das Cardio rausnehmen?\n\n1. Ja, gern\n2. Nein, danke', 'Lena');
  ok(sent.length === 1 && titles(sent[0]).indexOf('Ja, gern') >= 0, 'B1 normale Frage behält ihre Knöpfe');
  // C) Regel aus (andere Nummer / Schalter aus) → altes Verhalten
  ulUmschreiben = true; await reset();
  await WA.ownerChoice(MEMBER.id, 'V1', 'Soll ich das Cardio rausnehmen?', [{ id: 'opt_1', title: 'Ja, gern' }, { id: 'opt_2', title: 'Nein, danke' }], 'Soll ich das Cardio rausnehmen?\n\n1. Ja, gern\n2. Nein, danke', 'Lena');
  ok(sent.length === 1 && titles(sent[0]).length === 2, 'C1 Regel aus: unverändert wie vorher');
  console.log('knopf-team-a0525: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
