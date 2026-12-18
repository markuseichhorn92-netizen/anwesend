'use strict';
// F-1218-203301-705 (A-0458): Über-Lena stoppte im Kennenlernen-Fragebogen (18.12. 20:31) die feste Frage 7 „Wie isst du meistens?“
//   → Mitglied bekam „ich kläre das mit dem Team“. Feste Ablauf-Texte (Kennenlernen, Betreuung, Plan-Ablauf, Zwischenbestätigungen)
//   werden nie gestoppt – höchstens korrigiert; frei formulierte Lena-Antworten weiter wie bisher.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL',
  'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_WARTEN', 'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'FINN_AGENTS', 'WA_MITGLIEDSDATEN',
  'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_UEBERLENA_MODELL', 'WA_KENNENLERNEN', 'WA_PLAN_PROFIL'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1218707561, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [{ day: 'MONDAY', from: '07:00', to: '22:00' }], closingHours: [] }) });
const notes = []; const alerts = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o); return {}; }, alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('lib/waBetreuung.js', { turn: async () => ({ handled: false }) });
// Concierge (Lena-Agenten): Antwort je Fall vorgegeben – so kommt ein frei formulierter Entwurf in den Versandweg
let concierge = null;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => (concierge ? { handled: true, text: concierge, agent: 'concierge' } : { handled: false }) });

const AI = require('../lib/ai');
const UL = require('../lib/ueberLena');
const WA = require('../lib/waAssistant');
const PS = require('../lib/waPlanSchutz');
const Kanal = require('../lib/kanal');
const KV = require('../lib/finn/kv');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Modell-Attrappe: Über-Lena-Aufrufe (Werkzeug „urteil") bekommen das vorgegebene Urteil, Lena-Aufrufe das Skript.
let urteile = []; const pruefungen = []; let script = []; let haengt = false;
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  if (opts.tools && opts.tools[0] && opts.tools[0].name === 'urteil') {
    pruefungen.push(opts.messages[0].content);
    if (haengt) return new Promise(() => {});
    const u = urteile.shift();
    if (!u) throw new Error('Über-Lena ohne vorgegebenes Urteil gefragt');
    if (u.fehler) return { ok: false, error: u.fehler };
    return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: u }], usage: { input_tokens: 2000, output_tokens: 100 } };
  }
  const r = script.shift(); if (!r) throw new Error('Lena-Modell darf hier nicht gefragt werden'); return r;
};
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
global.fetch = async (u) => {
  if (/\/api\/member\/appointments$/.test(String(u))) return { text: async () => JSON.stringify({ appointments: [{ id: 'b77', title: 'Trainingsplanung', start: '2026-12-19T17:00:00+01:00', end: '2026-12-19T18:00:00+01:00' }] }) };
  return { text: async () => JSON.stringify({ ok: true, answer: coachText }) };
};
let coachText = 'Coach';   // allgemeiner Chat (Coach) – dort entstand Adrians Falschmeldung
const req = { headers: { host: 'x.test' } };
const V = { id: 'V1', messages: [] };
async function reset(modus) {
  sent.length = 0; notes.length = 0; alerts.length = 0; stats.length = 0; pruefungen.length = 0; urteile = []; script = []; concierge = null; haengt = false; V.messages = [];
  if (modus) process.env.WA_UEBERLENA = modus; else delete process.env.WA_UEBERLENA;
  await MR.store.redisPipeline([['DEL', UL.LOG_KEY(UL.berlinTag())], ['DEL', PS.DLG_KEY(MEMBER.id)], ['DEL', PS.OK_KEY(MEMBER.id)]]);
}
async function inbound(text) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: '4915100000000', text, id: 'm' + Math.random() }, vorgang: { id: V.id, messages: V.messages.slice() } });
  V.messages.push({ from: 'member', text });
  sent.slice(before).forEach((s) => V.messages.push({ from: 'team', text: s.text }));
  return sent.slice(before);
}
async function log() { return (await KV.lrange(UL.LOG_KEY(UL.berlinTag()), 0, -1)).map((x) => (typeof x === 'string' ? JSON.parse(x) : x)).reverse(); }
const KL = require('../lib/waKennenlernen');

(async () => {
  // ════════ A) Mariam (18.12. 20:31): Antwort auf Frage 6 → feste Frage 7 → Modell sagt STOPP → Frage geht trotzdem raus ════════
  await reset('an');
  process.env.WA_KENNENLERNEN = '1';
  await KV.set(KL.STATE_KEY(MEMBER.id), { step: 'magnicht', health: false, paused: false, started: Date.now(), skip: [] }, 3600);
  V.messages = [{ from: 'team', text: 'Frage 6/13: Und was magst du gar nicht? (Auch hier kannst du einfach schreiben.)' }];
  urteile = [{ ergebnis: 'STOPP', punkt: '-', grund: 'Entwurf ist eine Ernährungs-Fragebogen-Frage, aber es gibt keinen Kontext für einen laufenden Fragebogen.' }];
  let out = await inbound('Nichts Besonderes');
  ok(out.length === 1 && /Wie isst du meistens\?/.test(out[0].text), 'A Frage 7 geht raus: ' + (out[0] && out[0].text));
  ok(out[0].text !== UL.STOPP_TEXT && out[0].buttons && out[0].buttons.options.length >= 6, 'A keine Team-Kurzantwort, Knöpfe bleiben');
  ok(notes.length === 0 && alerts.length === 0, 'A keine Team-Notiz, kein Alarm');
  ok(pruefungen.length === 1 && pruefungen[0].indexOf('ART DES ENTWURFS: fester') >= 0 && pruefungen[0].indexOf('(kennenlernen)') >= 0, 'A Prüfung weiß: fester Fragebogen-Text');
  let L = await log();
  ok(L.length === 1 && L[0].ergebnis === 'STOPP' && L[0].gesendet === 'vorher' && L[0].fest === 'kennenlernen' && /Wie isst du/.test(L[0].nachher), 'A Protokoll: STOPP vermerkt, Original gesendet');

  // ════════ B) Fester Text: Ausfall mit Zusage-Wort → trotzdem raus; Korrektur → wird übernommen ════════
  await reset('an');
  urteile = [{ fehler: 'zeit' }];
  UL.beginTurn(MEMBER.id, { frage: 'Los geht\'s' });
  await WA.ownerReply(MEMBER.id, 'V1', 'Danke! Ich schicke dir ab und zu einen Tipp.', 'Lena', { fest: 'betreuung' });
  ok(sent.length === 1 && sent[0].text === 'Danke! Ich schicke dir ab und zu einen Tipp.' && alerts.length === 0, 'B Ausfall: fester Text geht unverändert raus');
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'e', grund: 'Tippfehler', fassung: 'Danke! Bis bald.' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Dnake! Bis bald.', 'Lena', { fest: 'betreuung' });
  ok(sent.length === 2 && sent[1].text === 'Danke! Bis bald.', 'B fester Text darf korrigiert werden');
  urteile = [{ ergebnis: 'STOPP', punkt: 'c', grund: 'fremde Daten' }];
  await WA.ownerChoice(MEMBER.id, 'V1', 'Wie lange soll eine Einheit dauern?', [{ id: 'o1', title: '30 Minuten' }, { id: 'o2', title: '60 Minuten' }], 'Wie lange …', 'Lena', { fest: 'plan' });
  ok(sent.length === 3 && sent[2].buttons && /Wie lange soll/.test(sent[2].buttons.body), 'B feste Plan-Frage mit Knöpfen nie gestoppt');

  // ════════ C) Frei formulierte Lena-Antwort: STOPP wirkt wie bisher ════════
  urteile = [{ ergebnis: 'STOPP', punkt: 'c', grund: 'fremde Daten' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Max war gestern auch da.', 'Lena');
  ok(sent.length === 4 && sent[3].text === UL.STOPP_TEXT && alerts.length === 1, 'C freie Antwort weiter gestoppt + Team-Alarm');
  UL.endTurn(MEMBER.id);

  // ════════ D) Verdrahtung: alle festen Ablauf-Wege sind markiert ════════
  const src = require('fs').readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  for (const f of ['kennenlernen', 'betreuung', 'empfehlung', 'bewertung', 'neustart', 'weitermachen']) ok(src.indexOf("fest: '" + f + "'") >= 0, 'D markiert: ' + f);
  ok(/act\.fest \? \{ fest: act\.fest \}/.test(src), 'D Plan-Ablauf aus dem Agenten wird durchgereicht');
  const ag = require('fs').readFileSync(path.join(ROOT, 'lib/waAgent.js'), 'utf8');
  ok((ag.match(/fest: 'plan'/g) || []).length >= 12, 'D feste Plan-Fragen im Agenten markiert');

  console.log('ueber-lena-fest-F1218: ' + n + ' ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
