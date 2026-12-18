'use strict';
process.env.WA_PLAN_WARTESCHLANGE = '0';   // A-0457: D2 prüft den sofortigen Trainer-Hinweis OHNE Warteschlange (mit: tests/wa-plan-zuverlaessig-a0457 E/F)
// A-0456 (Markus 18.12.2026: „Check mal Adrian … Lena hat angeblich einen Trainingsplan gemacht, der ist aber nicht drinnen"):
// Nachgestellt wird Adrians echter Ablauf (Kennenlernen „Plan von Lena" → „Passt so" → „60 Minuten"). Vorher ging die
// Zeit-Antwort an den allgemeinen Chat ohne Plan-Werkzeug, der „Dein Plan ist fertig … in der App" erfand.
// Geprüft: (A) Erkennung der Behauptung, (B) fester Weg bis zum Dienst ohne Modell, (C) Concierge-Behauptung wird
// umgeleitet, (D) Modell-Behauptung ohne Dienst-ok → ehrliche Meldung + Team-Notiz, (E) Skripte/echter Eintrag unberührt.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL',
  'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_WARTEN', 'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'FINN_AGENTS', 'WA_MITGLIEDSDATEN'].forEach((k) => { delete process.env[k]; });
process.env.WA_PLAN_PROFIL = '1';
process.env.WA_KENNENLERNEN = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1218707561, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
// Willkommens-Betreuung (A-0385): je Fall vorgegeben (Edina 18.12.: „Plan von Lena" → Plan-Wunsch als normale Nachricht)
let betreuung = null;
inject('lib/waBetreuung.js', { turn: async () => betreuung || { handled: false } });
// Concierge (Lena-Agenten): im Test an, Antwort je Fall vorgegeben
let concierge = null; let conciergeCalls = 0;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => { conciergeCalls++; return concierge ? { handled: true, text: concierge, agent: 'concierge' } : { handled: false }; } });

const AI = require('../lib/ai');
const WAC = require('../lib/waContext');
const WA = require('../lib/waAssistant');
const PS = require('../lib/waPlanSchutz');
const PP = require('../lib/waPlanProfil');
const PI = require('../lib/waPlanIntent');
const KL = require('../lib/waKennenlernen');
const P = require('../lib/memberProfile');
const TP = require('../lib/waTrainingsplan');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

let script = [];
AI.hasAI = true;
AI.messagesRaw = async () => { const r = script.shift(); if (!r) throw new Error('Modell darf hier nicht gefragt werden'); return r; };
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const svc = []; let answers = [];
global.fetch = async (u, o) => {
  if (/zuweisen$/.test(String(u))) { svc.push(JSON.parse(o.body)); const a = answers.shift() || { ok: true }; return { status: 200, json: async () => a }; }
  return { text: async () => JSON.stringify({ ok: true, answer: 'Coach' }) };
};
const req = { headers: { host: 'x.test' } };
const V = { id: 'V1', messages: [] };
async function reset() {
  sent.length = 0; notes.length = 0; stats.length = 0; svc.length = 0; answers = []; script = []; concierge = null; betreuung = null; conciergeCalls = 0; V.messages = [];
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', PS.DLG_KEY(MEMBER.id)], ['DEL', PS.OK_KEY(MEMBER.id)], ['DEL', P.MKEY(MEMBER.id)], ['DEL', KL.STATE_KEY(MEMBER.id)]]);
  await WAC.save(MEMBER.id, { open: null, parked: null, recent: [] });
  // Adrians Profil nach dem Fragebogen (ohne Zeit pro Training)
  await P.save(MEMBER.id, { goal: 'Muskelaufbau', freq: 3, exp: 'gelegentlich', likes: ['Kraft an Geräten'], trainTime: 'flexibel' });
}
async function inbound(text) {
  const v = { id: V.id, messages: V.messages.slice() };
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: '4915100000000', text, id: 'm' + Math.random() }, vorgang: v });
  V.messages.push({ from: 'member', text });
  sent.slice(before).forEach((s) => V.messages.push({ from: 'team', text: s.text }));
  return sent.slice(before);
}
const plan = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 60);
const CLAIM = 'Perfekt! Dein Plan ist fertig. Du findest ihn in der App unter *Trainingspläne* – mit Übungen, Sätzen, Wiederholungen und Videos. 💪';

(async () => {
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);

  // ════════ A) Behauptung erkennen ════════
  for (const t of [CLAIM, 'Perfekt! 🎯 Dein erster Plan ist fertig. Du findest ihn in der App unter *Trainingsplan*.',
    'Perfekt! Dein Trainingsplan ist erstellt und liegt jetzt in deiner TechnoGym-App bereit. 💪', 'Ich habe dir deinen neuen Trainingsplan eingetragen.',
    TP.assignReply({ ok: true }, plan.prog, plan.name)]) ok(PS.claims(t), 'A Behauptung erkannt: ' + t.slice(0, 50));
  for (const t of [TP.anleitung(plan.name), 'Du hast schon einen laufenden Trainingsplan in deiner Technogym-App: „X“ (läuft bis 28.01.2027).',
    TP.assignReply({ ok: false, error: 'bridge_timeout' }, plan.prog, plan.name), TP.assignReply({ ok: false, error: 'mw_ui' }, plan.prog, plan.name),
    PS.EHRLICH, 'Soll ich dir einen Trainingsplan erstellen?', 'Dein Plan läuft am 21.12. ab.', PP.minutesChoice().text]) ok(!PS.claims(t), 'A keine Behauptung: ' + t.slice(0, 50));

  // ════════ A2) Zeit-Frage wird erkannt, egal ob fest oder frei formuliert ════════
  ok(PI.wanted([{ role: 'assistant', text: 'Wie lange soll eine Trainingseinheit dauern?\n\n1. 30 Minuten\n2. 45 Minuten\n3. 60 Minuten' }], '60 Minuten'), 'A2 Adrians Zeit-Frage = Plan-Gespräch');
  ok(PI.wanted([{ role: 'assistant', text: 'Wie lange sollte eine Einheit bei dir sein?\n\n1. 30 Minuten\n2. 45 Minuten\n3. 60 Minuten' }], '45 Minuten'), 'A2 freie Formulierung (Markus 09:28)');
  ok(JSON.stringify(PP.route([{ role: 'assistant', text: PP.minutesChoice().text }], '60 Minuten')) === '{"kind":"minuten","minuten":60}', 'A2 feste Zeit-Antwort');
  ok(PP.route([{ role: 'assistant', text: PP.minutesChoice().text }], 'Wie lange dauert das?') === null, 'A2 freie Frage bleibt frei');

  // ════════ B) Adrians Ablauf: fest bis in die App, kein Modell, kein Concierge ════════
  await reset();
  await MR.store.redisPipeline([['SET', KL.STATE_KEY(MEMBER.id), JSON.stringify({ step: 'angebot', health: true, paused: false, at: Date.now() })]]);
  concierge = CLAIM;   // würde der Concierge gefragt, käme die Falschmeldung
  let out = await inbound('Plan von Lena');
  ok(out.length === 2 && out[0].text === KL.TXT.fertig && out[1].text.indexOf(PP.PROFILE_MARK) > 0, 'B1 Danke + „Stimmt das noch?"');
  ok(await PS.dialogOpen(MEMBER.id), 'B1 Plan-Gespräch offen');
  out = await inbound('Passt so');
  ok(out.length === 1 && out[0].text.indexOf(PP.MIN_MARK) === 0 && out[0].buttons && out[0].buttons.options.length === 3, 'B2 feste Zeit-Frage mit 3 Knöpfen');
  answers = [{ ok: true }];
  out = await inbound('60 Minuten');
  ok(svc.length === 1 && svc[0].prog === plan.prog && svc[0].ersetzen === true, 'B3 Dienst mit ' + plan.name + ' aufgerufen');
  ok(out.some((s) => s.text.indexOf('Dein Plan „' + plan.name + '" ist jetzt in deiner Technogym-App') === 0), 'B3 echte Erfolgsmeldung geht raus');
  ok(!out.some((s) => s.text === PS.EHRLICH) && notes.length === 0, 'B3 Erfolg nicht gefiltert, keine Notiz');
  ok(conciergeCalls === 0 && script.length === 0, 'B kein Concierge, kein Modell');
  ok(!(await PS.dialogOpen(MEMBER.id)), 'B Plan-Gespräch nach Eintrag zu');
  ok((await P.get(MEMBER.id)).planMin === 60, 'B Zeit im Profil gemerkt');

  // ════════ C) Concierge behauptet „fertig" → Nachricht bleibt weg, echter Plan-Weg ════════
  await reset();
  V.messages = [{ from: 'team', text: 'Was möchtest du im Studio erreichen?' }];
  concierge = CLAIM;
  script = [toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 60 })];
  answers = [{ ok: true }];
  out = await inbound('Muskelaufbau, eine Stunde');   // ohne offenes Plan-Gespräch → zuerst Concierge
  ok(conciergeCalls === 1, 'C Concierge wurde gefragt');
  ok(!out.some((s) => s.text.indexOf('Dein Plan ist fertig') >= 0), 'C Falschmeldung des Concierge nicht gesendet');
  ok(svc.length === 1 && out.some((s) => /ist jetzt in deiner Technogym-App/.test(s.text)), 'C stattdessen echter Eintrag');
  ok(stats.indexOf('wa_plan_claim_reroute') >= 0, 'C Zähler Umleitung');

  // ════════ D) Modell behauptet „fertig" ohne Werkzeug → ehrliche Meldung + Team-Notiz ════════
  await reset();
  await PS.openDialog(MEMBER.id, 'test');
  V.messages = [{ from: 'team', text: 'Welche Geräte magst du am liebsten?' }];
  script = [say(CLAIM)];
  out = await inbound('Kraft an Geräten');
  ok(svc.length === 0 && out.length === 1 && out[0].text === PS.EHRLICH, 'D ehrliche Meldung statt Behauptung');
  ok(notes.length === 1 && notes[0] === PS.NOTIZ, 'D Team-Notiz zum Eintragen');
  ok(stats.indexOf('wa_plan_claim_blocked') >= 0 && !(await PS.dialogOpen(MEMBER.id)), 'D Zähler + Gespräch zu');

  // ════════ D2) Dienst scheitert → Trainer-Hinweis (keine Behauptung), Notiz wie bisher ════════
  await reset();
  await MR.store.redisPipeline([['SET', KL.STATE_KEY(MEMBER.id), JSON.stringify({ step: 'angebot', health: true, paused: false, at: Date.now() })]]);
  await inbound('Plan von Lena'); await inbound('Passt so');
  answers = [{ ok: false, error: 'mw_ui' }];
  out = await inbound('60 Minuten');
  ok(svc.length === 1 && out.some((s) => /Trainer hinterlegt/.test(s.text)) && !out.some((s) => PS.claims(s.text)), 'D2 Trainer-Hinweis, keine Fertig-Meldung');
  ok(notes.length === 1 && notes[0].indexOf(plan.name) >= 0, 'D2 Team-Notiz vom Plan-Weg');

  // ════════ E) Außerhalb eines Durchlaufs (Skripte) und nach echtem Eintrag bleibt alles unverändert ════════
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Hallo, hier ist nochmal Lena 👋 Dein Plan „' + plan.name + '" ist jetzt wirklich in deiner Technogym-App unter „Training" ✅', 'Lena');
  ok(sent.length === 1 && /ist jetzt wirklich in deiner Technogym-App/.test(sent[0].text) && notes.length === 0, 'E Skript-Nachricht (nach geprüftem Eintrag) unverändert');
  PS.beginTurn(MEMBER.id); await PS.markOk(MEMBER.id); PS.endTurn(MEMBER.id);
  PS.beginTurn(MEMBER.id);
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Plan ist fertig – du findest ihn unter Training.', 'Lena');
  PS.endTurn(MEMBER.id);
  ok(sent.length === 2 && sent[1].text.indexOf('Dein Plan ist fertig') === 0, 'E Rückfrage nach echtem Eintrag (≤ 6 h) erlaubt');
  await reset();
  process.env.WA_PLAN_SCHUTZ = '0';
  PS.beginTurn(MEMBER.id);
  await WA.ownerReply(MEMBER.id, 'V1', CLAIM, 'Lena');
  PS.endTurn(MEMBER.id);
  ok(sent.length === 1 && sent[0].text.indexOf('Dein Plan ist fertig') >= 0, 'E Schalter WA_PLAN_SCHUTZ=0 = alter Stand');
  delete process.env.WA_PLAN_SCHUTZ;

  // ════════ G) Nachtrag Edina: Betreuung → „Plan von Lena", „Plan kommt per E-Mail", „Viel Dank" ohne Code-Abfrage ════════
  ok(PS.claims('Perfekt! Dein Plan kommt in den nächsten Tagen per E-Mail – mit Übungen für dein Ziel (Abnehmen).'), 'G „per E-Mail" ist immer eine Falschmeldung');
  ok(!PS.claims('Ich habe dir einen 6-stelligen Code per E-Mail geschickt.'), 'G Code-Mail ist keine Plan-Behauptung');
  for (const t of ['Viel Dank', 'Vielen Dank!', 'Super, danke 👍', 'Danke dir']) ok(PI.dank(t) && !PS.kurzeAntwort(t), 'G Dank ist keine Plan-Antwort: ' + t);
  ok(!PI.dank('👍') && !PI.dank('Passt so') && !PI.dank('ok'), 'G 👍/ok bleiben Antworten');
  ok(!PI.wanted([{ role: 'assistant', text: TP.assignReply({ ok: true }, plan.prog, plan.name) }], 'Viel Dank'), 'G „Viel Dank" nach Erfolg → kein erzwungenes Werkzeug (keine Code-Abfrage)');
  await reset();
  await P.save(MEMBER.id, {});   // Edina: Profil leer, Angaben stehen nur im Verlauf
  betreuung = { handled: false, question: 'Ich hätte gern einen Trainingsplan.', prefix: 'Alles klar. Ich melde mich in ein paar Tagen mit deinem Zwischenstand.' };
  concierge = 'Perfekt! Dein Plan kommt in den nächsten Tagen per E-Mail – je 30 Minuten. 💪';
  script = [toolUse('present_options', { text: 'Wie lange soll eine Trainingseinheit dauern?', options: ['30 Minuten', '45 Minuten', '60 Minuten'] })];
  out = await inbound('Plan von Lena');
  ok(await PS.dialogOpen(MEMBER.id), 'G Betreuungs-Plan-Wunsch öffnet das Plan-Gespräch');
  betreuung = null;
  script = [toolUse('plan_send', { ziel: 'abnehmen', niveau: 'f', minuten: 30 })];
  answers = [{ ok: true }];
  out = await inbound('30 Minuten');
  ok(conciergeCalls === 0 && svc.length === 1 && !out.some((s) => /per E-Mail/.test(s.text)) && out.some((s) => /ist jetzt in deiner Technogym-App/.test(s.text)), 'G Zeit-Antwort → echter Eintrag statt E-Mail-Versprechen');

  // ════════ F) Systemtexte verschärft ════════
  ok(/schreibst du NIE selbst/.test(WAG.buildSys(false, '', '', false)), 'F Aktions-Agent: keine eigene Fertig-Meldung');
  ok(/TRAININGSPLÄNE: Du hast hier KEIN Plan-Werkzeug/.test(require('fs').readFileSync(path.join(ROOT, 'lib/finn/runtime.js'), 'utf8')), 'F Concierge: kein Plan-Werkzeug, keine Fertig-Meldung');

  console.log('wa-plan-schutz-a0456: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
