'use strict';
process.env.WA_PLAN_WARTESCHLANGE = '0';   // A-0457: dieser Test prüft den Ablauf OHNE Warteschlange (neuer Ablauf: tests/wa-plan-zuverlaessig-a0457)
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0379: Trainingsplan per WhatsApp – Wer-Frage (Lena oder Trainer), Plan-Vorschlag mit „Ja"-Knopf,
// Zuweisen nur nach ausdrücklichem OK, Gewicht nur vom Mitglied (nie erfunden), QR als Rückfall.
// Ende-zu-Ende mit Gesprächsverlauf wie im Webhook (Lena-Nachrichten = gespeicherter Text der Knopf-Frage);
// das Modell ist geskriptet, die Zuweisung ein Stub des MyWellness-Dienstes.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_PLAENE; delete process.env.WA_PLAN_WHO; delete process.env.WA_PLAN_CONFIRM; delete process.env.WA_PLAN_WEIGHT_ASK; delete process.env.WA_PLAN_CUSTOM; delete process.env.WA_PLAN_ASSIGN;
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1212753500, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async (k, max) => { const [n] = await MR.store.redisPipeline([['INCR', 'mrl:' + k]]); return Number(n) <= max; },
  createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
const bumps = [];
inject('lib/opsStat.js', { bump: async (k) => { bumps.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true }) });

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const PI0 = require('../lib/waPlanIntent');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };
const KAT = TP.KAT;
const resetLimit = () => MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);

// Gesprächs-Simulator: wie waAssistant – Verlauf enthält die aktuelle Nachricht als letzten Eintrag,
// Lena-Antworten stehen mit ihrem Text (bei Knöpfen der nummerierte Text) im Verlauf.
function chat(opts) {
  opts = opts || {};
  const history = [];
  const calls = [];
  let script = [];
  AI.hasAI = true;
  AI.messagesRaw = async (o) => { calls.push(o); const r = script.shift(); if (!r) throw new Error('kein Skript mehr'); return r; };
  return {
    calls, history,
    script: (arr) => { script = arr; },
    async say(text) {
      // stale: wie im echten Webhook – der Vorgang ist VOR der neuen Nachricht geladen, sie fehlt im Verlauf (A-0379 Ursache).
      if (!opts.stale) history.push({ role: 'user', text });
      const before = calls.length;
      const r = await WAG.tryAction({ req, memberId: MEMBER.id, question: text, history: history.slice(), health: false, verified: opts.verified !== false, vorgangId: 'V1' });
      if (opts.stale) history.push({ role: 'user', text });
      if (r && r.handled && r.text) history.push({ role: 'assistant', text: r.text });
      r.aiCalls = calls.length - before;
      return r;
    },
  };
}
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const titles = (r) => r.buttons.options.map((o) => o.title);

(async () => {
  // ── Bausteine ──
  ['OPT_LENA', 'OPT_TRAINER', 'OPT_YES', 'OPT_OTHER', 'OPT_NO'].forEach((k) => ok(PF[k].length <= 20, k + ' passt in einen WhatsApp-Knopf (≤ 20 Zeichen)'));
  ok(PF.parseWeight('78') === 78 && PF.parseWeight('78,5 kg') === 78.5 && PF.parseWeight('20') === null && PF.parseWeight('500') === null && PF.parseWeight('ich wiege viel') === null, 'Gewicht nur plausibel (30–250 kg), sonst nichts');

  // ── Weg A: Lena erstellt, mit „Ja" in die App ──
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const svc = []; let svcAnswer = { ok: true };
  global.fetch = async (u, o) => { svc.push({ u: String(u), body: JSON.parse(o.body) }); return { status: 200, json: async () => svcAnswer }; };

  let c = chat();
  let r = await c.say('Erstelle mir bitte einen Trainingsplan');
  ok(r.handled && r.aiCalls === 0, 'Plan-Wunsch → feste Wer-Frage ohne Modell-Aufruf');
  ok(titles(r).join('|') === 'Lena erstellt Plan|Termin mit Trainer', 'Wer-Frage mit genau 2 Knöpfen');
  ok(/Wer soll deinen Trainingsplan erstellen\?/.test(r.text), 'Wer-Frage im Text');

  c.script([toolUse('present_options', { text: 'Was ist dein Ziel?', options: ['Muskelaufbau', 'Abnehmen', 'Fit & gesund'] })]);
  r = await c.say('Lena erstellt Plan');
  ok(r.handled && titles(r).indexOf('Abnehmen') >= 0, 'Wahl „Lena" → Rückfrage Ziel per Knöpfen');
  ok(c.calls[0].tool_choice && c.calls[0].tool_choice.type === 'any', 'Modell muss ein Werkzeug nutzen (kein Rückfall auf Coach)');
  ok(/AKTUELLER SCHRITT: .*DU \(Lena\)/.test(c.calls[0].system), 'Modell bekommt den Schritt-Hinweis „Lena erstellt"');
  ok(c.calls[0].tools.map((t) => t.name).indexOf('plan_assign') < 0, 'Modell kann nie selbst zuweisen (plan_assign nicht angeboten)');

  c.script([toolUse('present_options', { text: 'Welches Niveau hast du?', options: ['Anfänger', 'Fortgeschritten', 'Profi'] })]);
  r = await c.say('Abnehmen');
  c.script([toolUse('present_options', { text: 'Wie viel Zeit hast du pro Training?', options: ['30 Min', '45 Min', '60 Min'] })]);
  r = await c.say('Anfänger');
  c.script([toolUse('plan_send', { ziel: 'abnehmen', niveau: 'a', minuten: 45 })]);
  r = await c.say('45 Min');
  const plan = KAT.basis.find((p) => p.ziel === 'abnehmen' && p.niveau === 'a' && p.min === 45);
  ok(r.handled && r.buttons && r.text.indexOf(plan.name) >= 0, 'Plan-Vorschlag zeigt den Plan');
  ok(titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', 'A-0436: Vorschlag mit „Ja, in meine App" / „Anderen Plan" / „Nein, danke" – kein QR-Knopf');
  ok(!/QR/i.test(r.text), 'A-0436: Vorschlag erwähnt keinen QR-Code');
  ok(svc.length === 0, 'bis hierhin nichts im Technogym-Konto angelegt');

  r = await c.say('Ja, in Technogym-App');
  ok(r.aiCalls === 0 && svc.length === 1 && svc[0].body.prog === plan.prog && svc[0].body.ml === String(MEMBER.id), 'Ja → Zuweisung mit Plan und Mitglied, ohne Modell');
  ok(!('gewicht' in svc[0].body), 'ohne Rückfrage kein Gewicht mitgeschickt (Dienst nutzt das vorhandene)');
  ok(/ist jetzt in deiner Technogym-App unter „Training"/.test(r.text), 'Bestätigung „Plan ist jetzt in deiner App unter Training"');
  ok(r.text.indexOf(TP.ltpUrl(plan.prog)) < 0 && r.text.indexOf(TP.qrUrl(plan.prog)) < 0 && !/QR/i.test(r.text) && /noch nicht auftaucht/.test(r.text), 'A-0436: nach Zuweisung kein Plan-Link/QR mehr, nur „falls er noch nicht auftaucht"');

  // ── Gewicht fehlt: Rückfrage, nur Mitgliedsangabe wird weitergegeben ──
  await resetLimit();
  svc.length = 0; svcAnswer = { ok: false, error: 'needs_weight' };
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name, zielDe: 'Abnehmen', niveauDe: 'Anfänger', min: 45 }).text });
  r = await c.say('Ja');
  ok(svc.length === 1 && /noch dein Gewicht/.test(r.text) && !/QR/.test(r.text) && !r.buttons, '„Ja" auf unsere Frage → Dienst meldet Gewicht fehlt → Lena fragt nach');
  c.script([{ ok: true, content: [{ type: 'text', text: 'Okay' }] }]);
  r = await c.say('ich weiß nicht');
  ok(svc.length === 1, 'ohne Zahl wird nichts zugewiesen');
  svcAnswer = { ok: true }; svc.length = 0;
  r = await c.say('78,5');
  ok(svc.length === 1 && svc[0].body.gewicht === 78.5 && /ist jetzt in deiner Technogym-App/.test(r.text), 'Gewicht vom Mitglied → mit Zuweisung weitergegeben');
  const used = await MR.store.redisPipeline([['GET', 'mrl:wa-planassign:' + MEMBER.id]]);
  ok(Number(used[0]) === 1, 'gescheiterter Versuch (Gewicht fehlt) verbrauchte die Tageszuweisung nicht');

  svc.length = 0; svcAnswer = { ok: false, error: 'needs_weight' };
  await resetLimit();
  c = chat();
  c.history.push({ role: 'assistant', text: PF.weightAsk(plan.name) });
  r = await c.say('QR');
  ok(svc.length === 0 && !/plan-qr/.test(r.text) && r.text.indexOf(PF.NO_QR) >= 0 && titles(r)[0] === 'Ja, in meine App', 'A-0436: „QR" statt Gewicht → kurze Erklärung + Angebot „Ja, in meine App", kein QR, nichts angelegt');
  c = chat();
  c.history.push({ role: 'assistant', text: PF.weightAsk(plan.name) });
  r = await c.say('80');
  ok(svc.length === 1 && svc[0].body.gewicht === 80 && /Trainer hinterlegt/.test(r.text) && !/plan-qr/.test(r.text), 'Dienst lehnt trotz Gewicht ab → Trainer-Hinweis statt QR als Lösung');

  // ── A-0436: alter Knopf „Lieber per QR-Code" / Frage nach QR → Erklärung + Angebot, kein QR ──
  svc.length = 0;
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name, zielDe: 'Abnehmen', niveauDe: 'Anfänger', min: 45 }).text });
  r = await c.say('Lieber per QR-Code');
  ok(svc.length === 0 && r.aiCalls === 0 && !/plan-qr/.test(r.text) && r.text.indexOf(PF.NO_QR) >= 0 && r.text.indexOf(plan.name) >= 0 && titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', 'A-0436: „Lieber per QR-Code" → Erklärung + Angebot mit Knöpfen, nichts im Konto');
  r = await c.say('Ja, in meine App');
  ok(svc.length === 1 && svc[0].body.prog === plan.prog, 'A-0436: danach „Ja, in meine App" → Zuweisung');
  svc.length = 0; await resetLimit();
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name }).text });
  r = await c.say('Kannst du mir den QR-Code schicken?');
  ok(svc.length === 0 && r.aiCalls === 0 && r.text.indexOf(PF.NO_QR) >= 0, 'A-0436: freie Frage nach dem QR-Code → Erklärung + Angebot');
  // „Anderen Plan" / „Nein, danke"
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name }).text });
  r = await c.say('Anderen Plan');
  ok(svc.length === 0 && r.aiCalls === 0 && /Was soll an deinem Plan anders sein\?/.test(r.text), 'A-0436: „Anderen Plan" → Lena fragt, was anders sein soll');
  ok(PI0.inFlow([{ role: 'assistant', text: r.text }], 'lieber 30 Minuten'), 'A-0436: Antwort darauf bleibt im Plan-Gespräch');
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name }).text });
  r = await c.say('Nein, danke');
  ok(svc.length === 0 && r.aiCalls === 0 && /trage ich nichts ein/.test(r.text), 'A-0436: „Nein, danke" → nichts eingetragen');

  // ── Kein OK ohne Frage ──
  c = chat();
  c.script([{ ok: true, content: [{ type: 'text', text: 'Hi' }] }]);
  svc.length = 0;
  r = await c.say('Ja, in Technogym-App');
  ok(svc.length === 0, 'Knopf-Text ohne vorherige Vorschlags-Frage löst nichts aus');
  c = chat();
  c.history.push({ role: 'assistant', text: 'Super, ich habe dir etwas geschickt.' });
  c.script([{ ok: true, content: [{ type: 'text', text: 'Hi' }] }]);
  r = await c.say('ja');
  ok(svc.length === 0, 'ein einfaches „ja" auf etwas anderes weist nichts zu');

  // ── Modell erfindet plan_assign → abgewiesen ──
  c = chat();
  c.history.push({ role: 'assistant', text: 'Welches Niveau hast du für deinen Trainingsplan?' });
  c.script([toolUse('plan_assign', { ziel: 'abnehmen', niveau: 'a', minuten: 45 }), { ok: true, content: [{ type: 'text', text: 'Nicht möglich' }] }]);
  svc.length = 0;
  r = await c.say('Anfänger');
  ok(svc.length === 0, 'plan_assign vom Modell wird nicht ausgeführt');

  // ── Weg B: Termin mit Trainer ──
  c = chat();
  r = await c.say('Ich hätte gern einen Trainingsplan, mach mir einen');
  c.script([toolUse('present_options', { text: 'Wann passt es dir?', options: ['Di 22.12. 10:00', 'Mi 23.12. 16:30', 'Do 24.12. 09:00'] })]);
  r = await c.say('Termin mit Trainer');
  ok(r.handled && titles(r).length === 3, 'Wahl „Trainer" → freie Zeiten als Knöpfe');
  ok(/AKTUELLER SCHRITT: .*Trainingsplanung/.test(c.calls[0].system) && /Kein plan_send/.test(c.calls[0].system), 'Modell bekommt Hinweis: Terminart Trainingsplanung, keine Pläne selbst');
  ok(c.calls[0].tool_choice && c.calls[0].tool_choice.type === 'any', 'Weg B erzwingt ein Werkzeug');
  ok(svc.length === 0, 'Weg B legt nichts im Technogym-Konto an');

  // ── Nicht bestätigte Nummer: kein Direkt-Weg, Trainer-Hinweis + Team-Notiz (A-0436, kein QR) ──
  c = chat({ verified: false });
  await c.say('Trainingsplan bitte');
  c.script([toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 60 }), { ok: true, content: [{ type: 'text', text: 'Hier dein Plan – bitte scannen' }] }]);
  r = await c.say('Lena erstellt Plan');
  ok(!r.buttons && /Plan/.test(r.text), 'unbestätigte Nummer bekommt keinen Zuweisen-Knopf');
  { const pu = await WAG.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 60 }, { verified: false, vorgangId: 'V1' });
    ok(pu.ok && !pu.choice && /Trainer hinterlegt/.test(pu.antwortText) && !/plan-qr|QR|ltp/.test(pu.antwortText), 'A-0436: unbestätigt → Trainer-Hinweis statt QR');
    ok(notes.some((t) => /manuell in MyWellness/.test(t)), 'A-0436: unbestätigt → Team-Notiz'); }

  // ── Schalter ──
  process.env.WA_PLAN_WHO = '0';
  c = chat();
  c.script([toolUse('present_options', { text: 'Was ist dein Ziel?', options: ['Muskelaufbau', 'Abnehmen'] })]);
  r = await c.say('Erstelle mir bitte einen Trainingsplan');
  ok(r.aiCalls === 1 && !/Wer soll/.test(r.text), 'WA_PLAN_WHO=0 → alter Ablauf ohne Wer-Frage');
  delete process.env.WA_PLAN_WHO;
  process.env.WA_PLAN_CONFIRM = '0';
  const ps = await WAG.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'abnehmen', niveau: 'a', minuten: 45 }, { verified: true });
  ok(ps.ok && !ps.choice && /Trainer hinterlegt/.test(ps.antwortText) && !/plan-qr|QR/.test(ps.antwortText), 'A-0436: WA_PLAN_CONFIRM=0 → Plan + Trainer-Hinweis, kein QR');
  delete process.env.WA_PLAN_CONFIRM;
  process.env.WA_PLAENE = '0';
  c = chat();
  c.script([{ ok: true, content: [{ type: 'text', text: 'Hi' }] }]);
  r = await c.say('Erstelle mir bitte einen Trainingsplan');
  ok(r.handled === false, 'WA_PLAENE=0 → alles aus');
  delete process.env.WA_PLAENE;

  // ── Zeitüberschreitung des Dienstes: ehrliche Antwort, kein „schreib QR" (A-0436) ──
  await resetLimit();
  global.fetch = async () => { const e = new Error('abort'); e.name = 'AbortError'; throw e; };
  c = chat();
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name, zielDe: 'Abnehmen', niveauDe: 'Anfänger', min: 45 }).text });
  r = await c.say('Ja, in Technogym-App');
  ok(/dauert länger/.test(r.text) && r.text.indexOf(plan.name) >= 0 && !/QR/.test(r.text) && /Trainer/.test(r.text), 'Zeitüberschreitung: ehrliche Antwort mit Planname, Trainer statt QR');
  r = await c.say('QR');
  ok(!/plan-qr/.test(r.text) && r.text.indexOf(PF.NO_QR) >= 0, 'A-0436: danach „QR" → Erklärung + Angebot statt Code');


  // ── Markus' Verlauf vom 17.12. wie im echten Webhook (neue Nachricht fehlt im geladenen Verlauf) ──
  // Ursache A-0379: tryAction/Router warfen mit slice(0,-1) die Wer-Frage weg → „Lena erstellt Plan" fiel an FINN/Coach.
  await resetLimit();
  svcAnswer = { ok: true }; svc.length = 0; notes.length = 0;
  global.fetch = async (u, o) => { svc.push({ u: String(u), body: JSON.parse(o.body) }); return { status: 200, json: async () => svcAnswer }; };
  const PI = require('../lib/waPlanIntent');
  ok(PI.wanted(PI.prior([{ role: 'assistant', text: PF.whoChoice().text }], 'Lena erstellt Plan'), 'Lena erstellt Plan'), 'Knopf „Lena erstellt Plan" nach der Wer-Frage gilt als Plan-Gespräch (Verlauf ohne neue Nachricht)');
  ok(PI.wanted(PI.prior([{ role: 'assistant', text: PF.whoChoice().text }, { role: 'user', text: 'Lena erstellt Plan' }], 'Lena erstellt Plan'), 'Lena erstellt Plan'), '… auch mit der neuen Nachricht am Ende des Verlaufs');
  c = chat({ stale: true });
  r = await c.say('Erstelle mir einen Trainingsplan');
  ok(r.handled && titles(r).join('|') === 'Lena erstellt Plan|Termin mit Trainer', 'echter Verlauf: Wer-Frage');
  c.script([toolUse('present_options', { text: 'Was ist dein Ziel?', options: ['Muskelaufbau', 'Abnehmen', 'Fit & gesund'] })]);
  r = await c.say('Lena erstellt Plan');
  ok(r.handled && titles(r).indexOf('Abnehmen') >= 0 && /AKTUELLER SCHRITT: .*DU \(Lena\)/.test(c.calls[0].system), 'echter Verlauf: „Lena erstellt Plan" → strukturierte Ziel-Knöpfe (nicht FINN/Coach)');
  c.script([toolUse('present_options', { text: 'Welches Niveau?', options: ['Anfänger', 'Fortgeschritten', 'Profi'] })]);
  r = await c.say('Abnehmen');
  c.script([toolUse('present_options', { text: 'Wie viel Zeit?', options: ['30 Min', '45 Min', '60 Min'] })]);
  r = await c.say('Anfänger');
  c.script([toolUse('plan_send', { ziel: 'abnehmen', niveau: 'a', minuten: 45 })]);
  r = await c.say('45 Min');
  ok(r.buttons && titles(r)[0] === 'Ja, in meine App', 'echter Verlauf: Bibliotheks-Plan mit Knopf „Ja, in meine App"');
  r = await c.say('Ja, in meine App');
  ok(svc.length === 1 && r.aiCalls === 0 && /ist jetzt in deiner Technogym-App/.test(r.text) && r.text.indexOf(TP.qrUrl(plan.prog)) < 0, 'echter Verlauf: Zuweisung ohne Link/QR');
  // Zuweisung scheitert → Trainer-Hinweis + Team-Notiz
  await resetLimit(); svcAnswer = { ok: false, error: 'boom' };
  c = chat({ stale: true });
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name, zielDe: 'Abnehmen', niveauDe: 'Anfänger', min: 45 }).text });
  r = await c.say('Ja, in Technogym-App');
  ok(/Trainer hinterlegt/.test(r.text) && r.text.indexOf(TP.qrUrl(plan.prog)) < 0 && r.text.indexOf(TP.ltpUrl(plan.prog)) < 0, 'Fehler: Trainer-Hinweis, kein Link/QR als Lösung');
  ok(notes.some((t) => t.indexOf(plan.name) >= 0 && /manuell/.test(t)), 'Fehler: Team-Notiz im Postfach');
  // abgelaufener Plan: Hinweis nur mit Angebot
  const hint = require('fs').readFileSync(path.resolve(ROOT, 'lib/waAgent.js'), 'utf8');
  ok(/abgelaufen=true\): das nur zusammen mit dem Angebot/.test(hint), 'abgelaufener Plan: Modell-Hinweis verlangt Angebot + Knöpfe');

  console.log('wa-plan-wahl: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
