'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0384: Testsuite „Gespräche" – Kontext je Chat, Rückfragen, Ablauf-Unterbrechung, WhatsApp-Format, Fit-Inn-Ton.
// Modell-unabhängig: Das Modell ist geskriptet; geprüft wird, WAS ins Modell geht (Gesprächs-Zustand, Verlauf, Stilregeln)
// und WAS beim Mitglied ankommt (Format, Knöpfe, Weitermachen-Angebot). Muster stammen aus den echten Chats vom 17.12.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'MW_ASSIGN_URL', 'MW_ASSIGN_TOKEN', 'FINN_AGENTS'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1212753500, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}), reply: async () => ({}) });
const sent = [];   // was beim Mitglied ankommt: { text, buttons }
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });

const AI = require('../lib/ai');
const Fmt = require('../lib/waFormat');
const WAC = require('../lib/waContext');
const WA = require('../lib/waAssistant');
const Runtime = require('../lib/finn/runtime');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const eq = (a, b, m) => { assert.strictEqual(a, b, m + ' (ist: ' + JSON.stringify(a) + ')'); n++; };

// ── Modell-Skript + Aufrufprotokoll ──
let script = [];
const calls = [];
AI.hasAI = true;
const scripted = async (o) => { calls.push(o); const r = script.shift(); if (!r) return { ok: true, content: [{ type: 'text', text: 'Keine Aktion' }] }; return r; };
AI.messagesRaw = scripted;
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
let coachBodies = [];
let coachAnswer = 'Das ist die Coach-Antwort.';
const origFetch = global.fetch = async (url, opt) => { coachBodies.push(JSON.parse(opt.body)); return { text: async () => JSON.stringify({ ok: true, answer: coachAnswer }) }; };
const req = { headers: { host: 'x.test' } };
const V = { id: 'V1', messages: [] };
const sysOf = (c) => String((c && c.system) || '');

async function reset() {
  sent.length = 0; calls.length = 0; script = []; coachBodies = []; notes.length = 0; V.messages = [];
  global.fetch = origFetch;
  await WAC.save(MEMBER.id, { open: null, parked: null, recent: [] });
}
// Eingehende Nachricht wie im Webhook: der Vorgang ist VOR der neuen Nachricht geladen (sie fehlt im Verlauf).
async function inbound(text, extra) {
  const v = { id: V.id, messages: V.messages.slice() };
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: Object.assign({ from: '4915100000000', text, id: 'm' + Math.random() }, extra || {}), vorgang: v });
  V.messages.push({ from: 'member', text });
  sent.slice(before).forEach((s) => V.messages.push({ from: 'team', text: s.text }));
}
const last = () => sent[sent.length - 1];

(async () => {
  // ════════ A) WhatsApp-Format (Muster: **Fett** und Nummernlisten statt Knöpfen) ════════
  eq(Fmt.toWhatsApp('Das ist **wichtig** und __so__.'), 'Das ist *wichtig* und _so_.', 'A1 **fett** → *fett*');
  eq(Fmt.toWhatsApp('## Dein Plan\nText'), '*Dein Plan*\nText', 'A2 Überschrift → *fett*');
  eq(Fmt.toWhatsApp('Schau hier: [Technogym-App](https://angebot.fit-inn-trier.de/app/technogym)'), 'Schau hier: Technogym-App: https://angebot.fit-inn-trier.de/app/technogym', 'A3 Markdown-Link');
  eq(Fmt.toWhatsApp('- Montag\n* Mittwoch\n- Freitag'), '• Montag\n• Mittwoch\n• Freitag', 'A4 Strichliste → •');
  eq(Fmt.toWhatsApp('| Tag | Zeit |\n|---|---|\n| Mo | 9 Uhr |'), 'Tag · Zeit\nMo · 9 Uhr', 'A5 Tabelle');
  const mixed = '### Plan\n**Montag:** Beine\n\n\n\n- Rücken\n```x```';
  eq(Fmt.toWhatsApp(Fmt.toWhatsApp(mixed)), Fmt.toWhatsApp(mixed), 'A6 idempotent');
  eq(Fmt.violations(Fmt.toWhatsApp(mixed)).length, 0, 'A7 nach Bereinigung keine Verstöße');
  ok(Fmt.violations('**x**').length === 1 && Fmt.violations('# T').length === 1, 'A8 Verstöße werden erkannt');
  eq(Fmt.toWhatsApp('1. Anfänger\n2. Fortgeschritten'), '1. Anfänger\n2. Fortgeschritten', 'A9 Nummernliste bleibt als Rückfall');
  const tc = Fmt.trailingChoices('Welches Niveau hast du?\n\n1. Anfänger\n2. Fortgeschritten\n3. Profi');
  ok(tc && tc.options.length === 3 && tc.body === 'Welches Niveau hast du?', 'A10 Nummernliste nach Frage → Knöpfe');
  eq(Fmt.trailingChoices('Das war es.\n1. eins\n2. zwei'), null, 'A11 ohne Frage keine Knöpfe');
  eq(Fmt.trailingChoices('Was möchtest du?\n1. Ein sehr langer Auswahltext der nicht auf einen Knopf passt\n2. B'), null, 'A12 zu lange Option → keine Knöpfe');
  eq(Fmt.trailingChoices('Was?\n1. A\n3. C'), null, 'A13 Lücke in Nummern → keine Knöpfe');

  const mk = Fmt.takeMarkers('Zurück zu deinem Plan: Soll Lena ihn erstellen?\n\n[[antworten: Lena erstellt Plan | Termin mit Trainer]] [[screen:appt]]');
  ok(mk.choices.length === 2 && mk.text === 'Zurück zu deinem Plan: Soll Lena ihn erstellen?', 'A14 [[antworten]]-Marker → Knopf-Optionen, übrige Marker weg');
  ok(!/\[\[/.test(Fmt.takeMarkers('Hallo [[merke: x]] du').text), 'A15 fremde Marker werden entfernt');

  // ════════ B) Gesprächs-Zustand: Antwort oder Unterbrechung? (Muster aus den Chats) ════════
  const open = { label: 'deinem Trainingsplan', body: 'Wer soll deinen Trainingsplan erstellen?', options: ['Lena erstellt Plan', 'Termin mit Trainer'], free: false, at: Date.now() };
  const stO = { open, parked: null, recent: [] };
  ok(WAC.answersOpen('Lena erstellt Plan', open), 'B1 Knopf-Titel ist Antwort');
  ok(WAC.answersOpen('2', open), 'B2 Nummer ist Antwort');
  ok(WAC.answersOpen('ja', open) && WAC.answersOpen('Ja bitte', open), 'B3 Ja ist Antwort');
  ok(WAC.answersOpen('Anfänger', open) && WAC.answersOpen('45 Minuten', open), 'B4 Kurzantwort ohne Fragezeichen ist Antwort');
  ok(WAC.isInterruption(stO, 'Wie lange dauert so ein Termin mit dem Trainer?'), 'B5 freie Frage unterbricht');
  ok(WAC.isInterruption(stO, 'Ist der Plan dann auch in der App?'), 'B6 Plan-Rückfrage unterbricht');
  ok(!WAC.isInterruption(stO, 'Lena erstellt Plan'), 'B7 Antwort unterbricht nicht');
  ok(!WAC.isInterruption(stO, 'Danke'), 'B8 „Danke“ unterbricht nicht');
  ok(!WAC.isInterruption({ open: Object.assign({}, open, { at: Date.now() - 4 * 3600 * 1000 }), parked: null, recent: [] }, 'Wie lange dauert das denn so?'), 'B9 abgelaufene Frage (3 h) unterbricht nicht');
  ok(!WAC.isInterruption({ open: null, parked: null, recent: [] }, 'Wie lange dauert das denn so?'), 'B10 ohne offene Frage nichts zu unterbrechen');
  ok(WAC.looksLikeQuestion('Kann ich den Termin auch verschieben') && !WAC.looksLikeQuestion('Okay danke'), 'B11 Fragen erkennen');
  const wfree = Object.assign({}, open, { free: true, options: [] });
  ok(WAC.answersOpen('78', wfree), 'B12 Gewicht als freie Kurzantwort');
  ok(!WAC.isInterruption({ open: wfree, parked: null, recent: [] }, '78 kg'), 'B13 Gewichtsantwort kein Abbruch');

  // ════════ C) Zustand → Modell-Prompt ════════
  await reset();
  await WAC.note(MEMBER.id, 'plan', 'Trainingsplan „Abnehmen · Anfänger · 45 Min“ wurde direkt in die Technogym-App gelegt (zu finden unter Training)');
  await WAC.setOpen(MEMBER.id, 'Soll ich das so machen?', [{ title: 'Ja, bestätigen' }, { title: 'Abbrechen' }]);
  const rend = WAC.render(await WAC.load(MEMBER.id), {});
  ok(/GESPRÄCHSZUSTAND/.test(rend) && /Abnehmen · Anfänger/.test(rend) && /OFFENE FRAGE/.test(rend) && /Ja, bestätigen \| Abbrechen/.test(rend), 'C1 Zustand nennt Plan + offene Frage');
  ok(/SPRACHNACHRICHT/.test(WAC.render({ open: null, parked: null, recent: [] }, { voice: true })), 'C2 Sprachnachricht wird im Zustand genannt');
  eq(WAC.render({ open: null, parked: null, recent: [] }, {}), '', 'C3 leerer Zustand = kein Block');
  for (let i = 0; i < 12; i++) await WAC.note(MEMBER.id, 'k' + i, 'Eintrag ' + i);
  eq((await WAC.load(MEMBER.id)).recent.length, 8, 'C4 höchstens 8 Einträge');

  // Muster „Ist der Plan in der App?" nach erstelltem Plan (Rückfrage ohne Bezug beantwortet)
  await reset();
  await WAC.note(MEMBER.id, 'plan', 'Trainingsplan „Abnehmen · Anfänger · 45 Min“ wurde direkt in die Technogym-App gelegt (zu finden unter Training)');
  V.messages = [{ from: 'team', text: 'Dein Plan ist jetzt in deiner Technogym-App unter „Training“ ✅' }];
  script = [say('Ja, dein Plan *Abnehmen · Anfänger · 45 Min* liegt in der Technogym-App unter „Training“. Starte die App einmal neu, falls er fehlt.')];
  await inbound('Ist der Plan jetzt in der App?');
  ok(/Abnehmen · Anfänger · 45 Min/.test(sysOf(calls[0])) && /GESPRÄCHSZUSTAND/.test(sysOf(calls[0])), 'C5 Aktions-Agent bekommt den Plan im Prompt');
  ok(/KONTEXT: Beziehe dich/.test(sysOf(calls[0])) && /\*fett\* nur mit EINEM Stern/.test(sysOf(calls[0])), 'C6 Aktions-Agent bekommt Stil-/Kontextregeln');
  ok(/Ist der Plan jetzt in der App\?/.test(String(calls[0].messages[0].content)), 'C7 aktuelle Frage steht im Modell-Aufruf');
  eq(String(calls[0].messages[0].content).split('Ist der Plan jetzt in der App?').length, 2, 'C8 aktuelle Nachricht nicht doppelt im Verlauf');
  eq(sent.length, 1, 'C9 genau eine Antwort');

  // Muster „**Fett** und Nummernliste statt Knöpfen" aus dem Modell → beim Mitglied *fett* + Knöpfe
  await reset();
  coachAnswer = 'Gern! **Welche Terminart** möchtest du?\n\n1. Einführungstraining\n2. Trainingsplanung\n3. Stoffwechselanalyse';   // Text ohne Werkzeug → Coach-Weg
  await inbound('Ich würde gern einen Termin buchen, welche Arten gibt es?');
  ok(last().buttons && last().buttons.options.length === 3 && !/\*\*/.test(last().buttons.body), 'D1 Nummernliste → Knöpfe, ** weg');
  eq(Fmt.violations(last().text).length, 0, 'D2 Postfachtext ohne Format-Verstöße');
  ok((await WAC.load(MEMBER.id)).open && (await WAC.load(MEMBER.id)).open.options.length === 3, 'D3 Auswahl ist als offene Frage gemerkt');

  // Muster „Plan-Wunsch → Wer-Frage → freie Rückfrage → Weitermachen → Frage erneut"
  await reset();
  await inbound('Erstelle mir einen Trainingsplan für Muskelaufbau');
  ok(last().buttons && /Wer soll deinen Trainingsplan erstellen/.test(last().buttons.body), 'E1 Wer-Frage mit Knöpfen');
  ok((await WAC.load(MEMBER.id)).open && /Trainingsplan/.test((await WAC.load(MEMBER.id)).open.label), 'E2 Wer-Frage ist offen im Zustand');
  coachAnswer = 'Ein Termin mit dem Trainer dauert etwa 30 Minuten – das steht im Termin selbst.';
  await inbound('Wie lange dauert so ein Termin mit dem Trainer eigentlich?');
  ok(/Termin mit dem Trainer/.test(last().text) && last().buttons && last().buttons.options.map((o) => o.title).join('|') === 'Ja, weiter|Später', 'E3 Frage beantwortet + Weitermachen-Angebot');
  ok(/Sollen wir bei deinem Trainingsplan weitermachen\?/.test(last().buttons.body), 'E4 Angebot nennt den Ablauf');
  const parkedNow = (await WAC.load(MEMBER.id)).parked;
  ok(parkedNow && /Wer soll deinen Trainingsplan erstellen/.test(parkedNow.body), 'E5 unterbrochene Frage gemerkt');
  const callsBefore = calls.length;
  await inbound('Ja, weiter');
  ok(last().buttons && /Wer soll deinen Trainingsplan erstellen/.test(last().buttons.body) && last().buttons.options.length === 2, 'E6 „Ja, weiter“ stellt die Frage erneut mit Knöpfen');
  eq((await WAC.load(MEMBER.id)).parked, null, 'E7 danach nichts mehr geparkt');
  eq(calls.length, callsBefore, 'E8 Weitermachen braucht kein Modell');

  // Muster „Später"
  await reset();
  await WAC.setOpen(MEMBER.id, 'Wer soll deinen Trainingsplan erstellen?', [{ title: 'Lena erstellt Plan' }, { title: 'Termin mit Trainer' }]);
  coachAnswer = 'Etwa 45 Minuten.';
  await inbound('Wie lange sollte ein Training denn dauern?');
  await inbound('Später');
  ok(/sag einfach Bescheid/i.test(last().text), 'E9 „Später“ wird freundlich quittiert');
  eq((await WAC.load(MEMBER.id)).parked, null, 'E10 nach „Später“ nichts geparkt');

  // Muster „Antwort INNERHALB des Ablaufs" → kein Weitermachen-Angebot
  await reset();
  await inbound('Erstelle mir einen Trainingsplan');
  script = [toolUse('present_options', { text: 'Was ist dein Ziel?', options: [{ title: 'Abnehmen' }, { title: 'Muskelaufbau' }] })];
  await inbound('Lena erstellt Plan');
  ok(last().buttons && !/weitermachen/.test(last().buttons.body), 'F1 Antwort im Ablauf: nächste Frage ohne Weitermachen-Angebot');
  eq((await WAC.load(MEMBER.id)).parked, null, 'F2 nichts geparkt');
  ok(require('../lib/waPlanIntent').detect('Kannst du mir bitte einen Trainingsplan erstellen?'), 'F3 Plan-Wunsch wird als Wunsch erkannt (nie als Unterbrechung gewertet)');

  // Muster „Storno": Zustand merkt das Erledigte, Rückfrage dazu sieht es
  await reset();
  script = [toolUse('cancel_appointment', { bookingId: 'B1' }), say('Erledigt: dein Termin ist abgesagt.')];
  global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true, message: 'Termin Einführungstraining am Do 18.12. 10:00 abgesagt' }) });
  await inbound('Bitte sag meinen Termin morgen ab');
  global.fetch = origFetch;
  ok((await WAC.load(MEMBER.id)).recent.some((r) => r.kind === 'termin' && /abgesagt/.test(r.text)), 'G1 Storno steht im Zustand');
  script = [say('Dein Termin *Einführungstraining* ist abgesagt. Magst du einen neuen buchen?')];
  await inbound('Ist der Termin wirklich storniert?');
  ok(/Termin abgesagt/.test(sysOf(calls[calls.length - 1])), 'G2 Rückfrage zum Storno sieht den Zustand');

  // Muster „Termin gebucht"
  await reset();
  script = [toolUse('book_appointment', { bookableAppointmentId: 1, startDateTime: '2026-12-18T10:00:00+01:00', endDateTime: '2026-12-18T10:30:00+01:00' }), say('Gebucht ✅')];
  global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true, message: 'Gebucht' }) });
  await inbound('Ja, den Termin um 10 Uhr bitte buchen');
  global.fetch = origFetch;
  ok((await WAC.load(MEMBER.id)).recent.some((r) => r.kind === 'termin' && /Termin gebucht/.test(r.text) && /Uhr/.test(r.text)), 'G3 Buchung steht im Zustand mit Zeit');

  // Muster „Sprachnachricht-Abschrift"
  await reset();
  script = [say('Klar, ich schaue nach.')];
  await inbound('Hallo Lena wann habe ich meinen nächsten Termin', { voice: true });
  ok(/SPRACHNACHRICHT/.test(sysOf(calls[0])), 'H1 Sprachnachricht: Hinweis im Prompt');
  await reset();
  script = [say('Kurz und knapp.')];
  await inbound('Hallo Lena wann habe ich meinen nächsten Termin');
  ok(!/SPRACHNACHRICHT/.test(sysOf(calls[0])), 'H2 Text: kein Sprach-Hinweis');

  // Muster „Verlauf: 20 statt 8 + keine Doppelung" (Wechsel der Wege verlor den Faden)
  const many = []; for (let i = 0; i < 30; i++) many.push({ from: i % 2 ? 'team' : 'member', text: 'm' + i });
  const hh = WA.buildHistory({ messages: many });
  eq(hh.length, 20, 'I1 letzte 20 Nachrichten');
  eq(WA.buildHistory({ messages: many.concat([{ from: 'member', text: 'Neu?' }]) }, 'Neu?').slice(-1)[0].text, 'm29', 'I2 aktuelle Nachricht am Ende wird entfernt');
  eq(WA.buildHistory({ messages: many }, 'Neu?').slice(-1)[0].text, 'm29', 'I3 fehlt sie (Webhook), bleibt der Verlauf unverändert');
  eq(WA.buildHistory({ messages: [{ from: 'member', text: 'x'.repeat(2000) }] })[0].text.length, 700, 'I4 lange Nachrichten gekürzt');
  ok(Runtime.historyMessages(hh).length >= 10, 'I5 Lena-Agenten sehen bis zu 20 Nachrichten');
  ok(require('../lib/journeys/leadchat').historyOf({ messages: many.concat([{ from: 'member', text: 'jetzt' }]) }).length === 20, 'I6 Lead-Chat (Probetraining/Begleitung): 20 statt 8');

  // Muster „Alle Wege: Lena-Agenten + Coach bekommen Zustand + Stil"
  const agents = require('../lib/finn/agents');
  const sysW = await Runtime.buildSystem({ channel: 'whatsapp', actor: { kind: 'member', id: '1' }, member: { firstName: 'Test' }, convContext: 'GESPRÄCHSZUSTAND (Test)\n• Plan gesendet', live: 'x' }, agents.get('concierge'), 'Hallo');
  ok(/GESPRÄCHSZUSTAND \(Test\)/.test(sysW) && /\*fett\* nur mit EINEM Stern/.test(sysW), 'J1 Lena-Agenten (WhatsApp): Zustand + Stil im Prompt');
  const sysWeb = await Runtime.buildSystem({ channel: 'web', actor: { kind: 'member', id: '1' }, member: { firstName: 'Test' }, live: 'x' }, agents.get('concierge'), 'Hallo');
  ok(!/\*fett\* nur mit EINEM Stern/.test(sysWeb), 'J2 Web-Chat bekommt die WhatsApp-Regeln nicht');
  ok(!/nummerierte Liste/.test(Runtime.BRAND), 'J3 Grundregel verlangt keine Nummernlisten mehr');
  await reset();
  await WAC.note(MEMBER.id, 'plan', 'Plan „Kraft“ geschickt');
  coachAnswer = 'Der Plan liegt in der App.';
  await inbound('Wo finde ich den Plan, den du mir geschickt hast?');   // Aktions-Agent: keine Aktion → Coach
  ok(coachBodies.length === 1 && /Plan „Kraft“ geschickt/.test(coachBodies[0].convContext) && coachBodies[0].channel === 'whatsapp', 'J4 Coach-Weg erhält Gesprächs-Zustand + Kanal');
  eq(last().text, 'Der Plan liegt in der App.', 'J5 Coach-Antwort kommt an');

  // Muster „Modell schreibt [[antworten: …]] obwohl der Aktions-Agent es nicht kennt“ → Knöpfe statt Marker im Chat
  await reset();
  coachAnswer = 'Wie möchtest du weitermachen?\n\n[[antworten: Termin buchen | Später]]';
  await inbound('Wie komme ich jetzt zu meinem Termin dann?');
  ok(last().buttons && last().buttons.options.length === 2 && !/\[\[/.test(last().text) && !/\[\[/.test(last().buttons.body), 'K0 Marker erscheint nie im Chat, sondern als Knöpfe');

  // Muster „Format auch bei Coach-Antworten" + Weitermachen nach Coach-Antwort
  await reset();
  await WAC.setOpen(MEMBER.id, 'Welches Niveau hast du?', [{ title: 'Anfänger' }, { title: 'Fortgeschritten' }]);
  coachAnswer = '## Tipp\n**Eiweiß** hilft beim Muskelaufbau.\n- Quark\n- Eier';
  await inbound('Wie viel Eiweiß sollte ich denn am Tag essen?');
  ok(Fmt.violations(last().text).length === 0 && /\*Tipp\*/.test(last().text) && /• Quark/.test(last().text), 'K1 Coach-Antwort wird WhatsApp-gerecht');
  ok(last().buttons && /Sollen wir bei .* weitermachen\?/.test(last().buttons.body), 'K2 nach Coach-Antwort: Weitermachen-Angebot');

  // Muster „Heikles bleibt beim Team" (Kündigung) – Kontext ändert das nicht
  await reset();
  await WAC.setOpen(MEMBER.id, 'Welches Niveau hast du?', [{ title: 'Anfänger' }, { title: 'Fortgeschritten' }]);
  const nBefore = calls.length;
  await inbound('Ich möchte meinen Vertrag kündigen');
  eq(calls.length, nBefore, 'L1 Kündigung geht nicht an das Modell');
  ok(/Kollegen|Team/.test(last().text), 'L2 Übergabe ans Team');

  // Muster „Begleitperson / Probetraining": Ton und bekannte Fakten gelten auch für den Lead-Weg
  ok(/Knöpfe/.test(Fmt.STYLE_RULES) && /nie raten/.test(Fmt.STYLE_RULES) && /per „du/.test(Fmt.STYLE_RULES), 'N1 Stilregeln: Du, Knöpfe, keine Fantasie-Fakten');
  const lead = await Runtime.buildSystem({ channel: 'whatsapp', actor: { kind: 'lead', id: 'wa4915' }, leadInfo: 'Probetraining ist bereits gebucht' }, agents.get('concierge'), 'Kann ich jemanden mitbringen?');
  ok(/per „du/.test(lead) && /BEREITS BEKANNT: Probetraining/.test(lead), 'N2 Lead-Prompt: Ton + bekannte Fakten');
  eq(Fmt.toWhatsApp('Dein Probetraining: **Do 18.12., 10:00 Uhr**\n1. Ja\n2. Nein'), 'Dein Probetraining: *Do 18.12., 10:00 Uhr*\n1. Ja\n2. Nein', 'N3 Probetraining-Text bereinigt');

  console.log('wa-gespraeche: ' + n + ' ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
