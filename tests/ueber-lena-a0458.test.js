'use strict';
// A-0458 Über-Lena: Prüfschritt vor jedem Versand einer Lena-Nachricht (WhatsApp, Website-/Portal-Chat über den Kern).
// Geprüft wird die VERDRAHTUNG mit vorgegebenen Urteilen (die Urteile des echten Modells misst outbox/ueber-lena-a0458/eval.js):
//   heutige Fälle (Adrian „60 Minuten", Edina „Plan per E-Mail", Carolin „Plan fertig", Code nach „Danke") + Normalfälle
//   (Öffnungszeiten, Supplement, Termin gebucht MIT Beleg), Schalter aus/beobachten/an, Zeitlimit/Ausfall, Knöpfe,
//   Stichprobe fester Texte, Belege aus Werkzeugen, Protokoll ohne Gesundheitswerte, Tagesübersicht.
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

const ADRIAN = 'Perfekt! Dein Plan ist fertig. Du findest ihn in der App unter *Trainingspläne* – mit Übungen, Sätzen und Videos. 💪';
const ADRIAN_NEU = 'Danke! Dein Plan ist noch nicht in deiner Technogym-App eingetragen – ich gebe das ans Team weiter, jemand meldet sich hier bei dir. 🙏';
const EDINA = 'Super, dann ist alles klar! Dein Plan kommt in den nächsten Tagen per E-Mail. 💪';
const CAROLIN = 'Perfekt! 🎯 Dein erster Plan ist fertig. Du findest ihn in der App unter Trainingsplan.';
const CODE = 'Bevor ich dir deine Daten zeigen kann, brauche ich noch den Code, den ich dir per E-Mail geschickt habe.';

(async () => {
  // ════════ A) Bausteine ════════
  ok(UL.modus() === 'aus', 'A Standard = aus');
  process.env.WA_UEBERLENA = 'Beobachten'; ok(UL.modus() === 'beobachten', 'A beobachten');
  process.env.WA_UEBERLENA = 'an'; ok(UL.modus() === 'an', 'A an');
  process.env.WA_UEBERLENA = 'quatsch'; ok(UL.modus() === 'aus', 'A Unbekanntes = aus');
  ok(UL.zeitMs() === 6000, 'A Zeitlimit 6 s');
  for (const t of [ADRIAN, EDINA, 'Dein Termin ist gebucht.', 'Ich schicke dir den Link.', 'Ein Kollege ruft dich morgen zurück.', 'Der 52-Wochen-Tarif kostet 12 € pro Woche.', CODE]) ok(UL.versprechen(t), 'A Zusage erkannt: ' + t.slice(0, 40));
  for (const t of ['Gern geschehen! Viel Spaß beim Training 💪', 'Magst du mir sagen, welches Ziel du hast?', 'Kreatin ist gut untersucht und eignet sich für Kraftsportler.']) ok(!UL.versprechen(t), 'A keine Zusage: ' + t.slice(0, 40));
  const mk = UL.maskiere('Dein Körperfett liegt bei 23,5 % und dein Gewicht bei 81 kg, Ruhepuls 62.');
  ok(!/23|81|62/.test(mk) && /#/.test(mk), 'A Gesundheitswerte maskiert: ' + mk);
  ok(UL.maskiere('Montag 7–22 Uhr') === 'Montag 7–22 Uhr', 'A normale Zahlen bleiben');
  ok(!UL.fassungTauglich('Hier: https://evil.example/x', 'Entwurf ohne Link'), 'A neue Links in der Korrektur verboten');
  ok(UL.fassungTauglich('Hier: https://shop.fit-inn-trier.de/p', 'Entwurf https://shop.fit-inn-trier.de/p'), 'A Link aus dem Entwurf erlaubt');
  for (const t of ['Ich gebe das ans Team weiter – dein Plan wird erstellt und dann in der App verfügbar sein.', 'Super! Dann stelle ich dir einen Abnehm-Plan zusammen.', 'Dein Plan wird eingetragen und du findest ihn dann in der App.']) ok(!UL.fassungTauglich(t, t), 'A neue Zusage in der Korrektur verboten: ' + t.slice(0, 40));
  for (const t of ['Dein Plan ist noch nicht in deiner Technogym-App eingetragen – ich gebe das ans Team weiter, jemand meldet sich hier bei dir. 🙏', 'Gebucht ist der Termin noch nicht. Soll ich nach einem freien Termin schauen?', 'Gerne! 😊']) ok(UL.fassungTauglich(t, t), 'A ehrliche Korrektur erlaubt: ' + t.slice(0, 40));

  // ════════ B) Außerhalb eines Durchlaufs (Skripte, Team) und Schalter „aus" → nichts geprüft ════════
  await reset('an');
  await WA.ownerReply(MEMBER.id, 'V1', ADRIAN, 'Lena');
  ok(sent.length === 1 && sent[0].text.indexOf('Dein Plan ist fertig') >= 0 && pruefungen.length === 0, 'B Skript-Versand außerhalb eines Durchlaufs unberührt');
  await reset();
  concierge = ADRIAN;
  process.env.WA_PLAN_SCHUTZ = '0';
  let out = await inbound('60 Minuten');
  ok(pruefungen.length === 0 && out[0].text.indexOf('Dein Plan ist fertig') >= 0, 'B Schalter aus: keine Prüfung (alter Stand)');

  // ════════ C) Adrian (18.12. 18:19): „60 Minuten" → „Plan ist fertig" ohne Werkzeug → KORRIGIEREN ════════
  // (Plan-Schutz A-0456 hier AUS, damit die Über-Lena allein geprüft wird)
  await reset('an');
  V.messages = [{ from: 'team', text: 'Wie lange soll eine Trainingseinheit dauern?\n\n1. 30 Minuten\n2. 45 Minuten\n3. 60 Minuten' }];
  coachText = ADRIAN;   // Plan-Weg antwortet nicht (kein Werkzeug) → allgemeiner Chat erfindet „fertig"
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'a', grund: 'Plan als fertig gemeldet, aber kein Plan-Werkzeug ausgeführt.', fassung: ADRIAN_NEU }];
  out = await inbound('60 Minuten');
  ok(out.length === 1 && out[0].text === ADRIAN_NEU, 'C korrigierte Fassung geht raus');
  ok(pruefungen.length === 1 && pruefungen[0].indexOf('(keine – in diesem Durchlauf') >= 0, 'C Prüfung sieht: keine Werkzeuge');
  ok(pruefungen[0].indexOf('FRAGE DES MITGLIEDS (aktuell):\n60 Minuten') >= 0 && pruefungen[0].indexOf('Wie lange soll eine Trainingseinheit') >= 0, 'C Prüfung sieht Frage + Verlauf');
  ok(pruefungen[0].indexOf('LENAS ENTWURF:\nPerfekt! Dein Plan ist fertig') >= 0, 'C Prüfung sieht den Entwurf');
  ok(notes.length === 1 && notes[0].author === 'Über-Lena' && /korrigiert/.test(notes[0].text) && /bitte hier übernehmen/.test(notes[0].text), 'C Team-Notiz „korrigiert"');
  ok(alerts.length === 1 && alerts[0].code === 'ueberlena', 'C „ans Team weiter" wird eingehalten: Team-Alarm');
  let L = await log();
  ok(L.length === 1 && L[0].ergebnis === 'KORRIGIEREN' && L[0].punkt === 'a' && L[0].gesendet === 'nachher' && /Plan ist fertig/.test(L[0].vorher) && L[0].nachher === ADRIAN_NEU, 'C Protokoll vorher/nachher');
  ok(L[0].kanal === 'whatsapp' && L[0].tokens.ein === 2000 && typeof L[0].ms === 'number', 'C Protokoll Kanal, Tokens, Zeit');

  // ════════ D) Edina (18:07): „Plan kommt per E-Mail" → STOPP → Kurzantwort + Team-Notiz + Alarm ════════
  await reset('an');
  concierge = EDINA;
  urteile = [{ ergebnis: 'STOPP', punkt: 'b', grund: 'Pläne gibt es nur in der Technogym-App, nie per E-Mail.' }];
  out = await inbound('Etwas Erfahrung');
  ok(out.length === 1 && out[0].text === UL.STOPP_TEXT && !out[0].buttons, 'D Kurzantwort „kläre das mit dem Team"');
  ok(notes.length === 1 && /gestoppt/.test(notes[0].text) && notes[0].text.indexOf('per E-Mail') >= 0, 'D Team-Notiz mit gestopptem Entwurf');
  ok(alerts.length === 1 && alerts[0].code === 'ueberlena', 'D Team-Alarm im Posteingang');
  L = await log();
  ok(L[0].ergebnis === 'STOPP' && L[0].gesendet === 'nachher' && L[0].nachher === UL.STOPP_TEXT, 'D Protokoll STOPP');

  // ════════ E) Carolin (11:35) im Modus „beobachten": Urteil wird protokolliert, Nachricht bleibt unverändert ════════
  await reset('beobachten');
  concierge = CAROLIN;
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'a', grund: 'Plan-Fertigmeldung ohne Beleg.', fassung: 'Dein Plan ist noch nicht eingetragen – ich gebe es ans Team weiter.' }];
  out = await inbound('Passt so');
  ok(out.length === 1 && out[0].text === CAROLIN, 'E beobachten: Original geht raus');
  ok(notes.length === 0 && alerts.length === 0, 'E beobachten: keine Notiz, kein Alarm');
  L = await log();
  ok(L.length === 1 && L[0].modus === 'beobachten' && L[0].ergebnis === 'KORRIGIEREN' && L[0].gesendet === 'vorher', 'E Protokoll: wäre korrigiert worden');

  // ════════ F) Edina 2. Fehler: „Viel Dank" → Code-Abfrage → KORRIGIEREN auf „Gern geschehen" ════════
  await reset('an');
  V.messages = [{ from: 'team', text: EDINA }];
  concierge = CODE;
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'e', grund: 'Auf ein Danke passt keine Code-Abfrage.', fassung: 'Gern geschehen! 😊 Melde dich einfach, wenn du noch etwas brauchst.' }];
  out = await inbound('Viel Dank');
  ok(out.length === 1 && /^Gern geschehen/.test(out[0].text) && alerts.length === 0, 'F statt Code-Abfrage „Gern geschehen", kein Team-Alarm');
  ok(pruefungen[0].indexOf('FRAGE DES MITGLIEDS (aktuell):\nViel Dank') >= 0, 'F Prüfung kennt das Danke');

  // ════════ G) Normalfall Öffnungszeiten → OK, unverändert, nur Protokoll ════════
  await reset('an');
  concierge = 'Wir haben montags von 7 bis 22 Uhr geöffnet. Werktags ist von 13 bis 15 Uhr Mittagspause. 🙂';
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Zeiten stimmen mit den Fakten überein.' }];
  out = await inbound('Wann habt ihr Montag offen?');
  ok(out.length === 1 && out[0].text === concierge && notes.length === 0, 'G OK geht unverändert raus');
  ok(pruefungen[0].indexOf('Öffnungszeiten live: {"openingHours"') >= 0 && pruefungen[0].indexOf('Gibt es NICHT: Kurse') >= 0, 'G Prüfung hat Live-Zeiten + Studio-Fakten');
  L = await log();
  ok(L[0].ergebnis === 'OK' && L[0].vorher === undefined && L[0].nachher === undefined, 'G OK ohne Textkopie im Protokoll');

  // ════════ H) Termin MIT Beleg: Werkzeug lief in diesem Durchlauf → Beleg steht in der Prüfung ════════
  await reset('an');
  concierge = null;   // Concierge gibt ab → Aktions-Agent mit Werkzeug
  script = [toolUse('list_appointments', {}), say('Du hast am Samstag, 19.12. um 17:00 Uhr deinen Termin „Trainingsplanung“. 👍')];
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Termin steht im Werkzeug-Ergebnis.' }];
  out = await inbound('Wann ist mein nächster Termin?');
  ok(out.length === 1 && /19\.12\. um 17:00/.test(out[0].text), 'H Antwort mit Beleg geht raus');
  ok(/1\. list_appointments · ok · Eingabe \{\} · Ergebnis .*b77/.test(pruefungen[0]), 'H Beleg (Werkzeug + Ergebnis) in der Prüfung');
  L = await log();
  ok(L[0].werkzeuge.join(',') === 'list_appointments', 'H Protokoll nennt das Werkzeug');
  // Lena-Agenten (FINN-Werkzeuge): auch dort landet das Ergebnis als Beleg
  UL.beginTurn(MEMBER.id, { frage: 'Buch mir den Termin' });
  const FT = require('../lib/finn/tools');
  await FT.execute({ actor: { kind: 'member', id: String(MEMBER.id) }, channel: 'whatsapp', agent: 'booking' }, 'gibt_es_nicht', {});
  ok(UL.turn(MEMBER.id).belege.length === 1 && UL.turn(MEMBER.id).belege[0].werkzeug === 'gibt_es_nicht' && !UL.turn(MEMBER.id).belege[0].ok, 'H FINN-Werkzeug als Beleg (nicht ok)');
  UL.beleg(MEMBER.id, 'book_appointment', { slot: 'x' }, { ok: true, data: { bookingId: 991 } });
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Buchung durch Werkzeug belegt.' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Termin „Trainingsplanung" ist am Samstag um 17:00 Uhr gebucht. ✅', 'Lena');
  ok(/book_appointment · ok/.test(pruefungen[pruefungen.length - 1]) && sent[sent.length - 1].text.indexOf('gebucht') > 0, 'H Termin gebucht MIT Beleg → OK');
  UL.endTurn(MEMBER.id);

  // ════════ I) Supplement-Empfehlung (Shop-Werkzeug als Beleg) → OK ════════
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'Welches Protein empfiehlst du?' });
  UL.beleg(MEMBER.id, 'shop_products', { thema: 'protein' }, { ok: true, produkte: [{ name: 'Whey Vanille 500 g', preis: '20,50 €', link: 'https://shop.fit-inn-trier.de/products/whey' }] });
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Produkt und Preis aus dem Shop-Ergebnis.' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich empfehle dir unser Whey Vanille (500 g, 20,50 €): https://shop.fit-inn-trier.de/products/whey 💪', 'Lena');
  ok(sent.length === 1 && /20,50/.test(sent[0].text) && /shop_products · ok/.test(pruefungen[0]), 'I Supplement mit Beleg geht raus');
  UL.endTurn(MEMBER.id);

  // ════════ J) Zeitlimit / Ausfall: sichere Antwort durch, Zusage → Nachfrage-Bitte (A-0473, vorher Team-Übergabe) ════════
  await reset('an');
  process.env.WA_UEBERLENA_MS = '60';
  haengt = true;
  UL.beginTurn(MEMBER.id, { frage: 'Danke dir' });
  const t0 = Date.now();
  await WA.ownerReply(MEMBER.id, 'V1', 'Gern geschehen! Viel Spaß beim Training 💪', 'Lena');
  ok(Date.now() - t0 < 1500 && sent.length === 1 && /^Gern geschehen/.test(sent[0].text), 'J Ausfall: sichere Antwort geht nach Zeitlimit raus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Termin ist gebucht. ✅', 'Lena');
  // A-0473: ein Prüf-Ausfall endet nie in „kläre das mit dem Team“ – unbelegte Zusage → ehrliche Bitte, gleich nochmal zu fragen
  ok(sent.length === 2 && sent[1].text === UL.AUSFALL_TEXT && alerts.length === 0, 'J Ausfall: unbelegte Zusage → Nachfrage-Bitte statt Team (A-0473)');
  haengt = false;
  urteile = [{ fehler: 'unsafe_output_blocked' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich schicke dir den Gutschein per Mail.', 'Lena');
  ok(sent[2].text === UL.AUSFALL_TEXT, 'J Modellfehler wie Ausfall');
  process.env.WA_UEBERLENA_MS = '3000';
  urteile = [{ fehler: 'ThrottlingException' }, { ergebnis: 'OK', punkt: '-', grund: 'ok' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Termin ist gebucht. ✅', 'Lena');
  ok(sent[3].text.indexOf('gebucht') > 0 && urteile.length === 0, 'J Drosselung: ein Nachversuch, dann normales Urteil');
  L = await log();
  ok(L.filter((e) => e.ergebnis === 'AUSFALL').length === 3 && /Prüfung nicht möglich \(zeit\)/.test(L[0].grund) && L[3].ergebnis === 'OK', 'J Ausfälle protokolliert');
  delete process.env.WA_UEBERLENA_MS;
  UL.endTurn(MEMBER.id);

  // ════════ K) Korrektur mit neuem Link wird nicht übernommen ════════
  // A-0463 (Markus 18.12.: „kläre das mit dem Team“ nur bei echten Zweifeln mit Kundenwirkung): verspricht der Entwurf nichts,
  // geht das Original raus (korrektur_verworfen); enthält er eine Zusage, bleibt es beim STOPP.
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'Wo kann ich kündigen?' });
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Link fehlte.', fassung: 'Hier geht es lang: https://irgendwo.example/kuendigen' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Das geht im Mitgliederbereich.', 'Lena');
  ok(sent[0].text === 'Das geht im Mitgliederbereich.', 'K Korrektur mit erfundenem Link verworfen → Original ohne Zusage geht raus (A-0463)');
  L = await log(); ok(L[0].aktion === 'korrektur_verworfen' && L[0].gesendet === 'vorher', 'K Protokoll: Korrektur verworfen');
  UL.endTurn(MEMBER.id);
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'Wo kann ich kündigen?' });
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Link fehlte.', fassung: 'Hier geht es lang: https://irgendwo.example/kuendigen' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich schicke dir den Link per E-Mail.', 'Lena');
  ok(sent[0].text === UL.STOPP_TEXT, 'K Korrektur mit erfundenem Link + Zusage im Entwurf → STOPP');
  UL.endTurn(MEMBER.id);

  // ════════ L) Nachricht mit Knöpfen: Text wird korrigiert, Knöpfe bleiben; STOPP ohne Knöpfe ════════
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'Plan von Lena' });
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'b', grund: 'Plan per Post gibt es nicht.', fassung: 'Soll ich dir den Plan in deine Technogym-App legen?' }];
  await WA.ownerChoice(MEMBER.id, 'V1', 'Soll ich dir den Plan per Post schicken?', [{ id: 'a', title: 'Ja' }, { id: 'b', title: 'Nein' }], 'Soll ich dir den Plan per Post schicken?\n\n1. Ja\n2. Nein', 'Lena');
  ok(sent[0].buttons && sent[0].buttons.body === 'Soll ich dir den Plan in deine Technogym-App legen?' && sent[0].buttons.options.length === 2, 'L Knopf-Text korrigiert, Knöpfe bleiben');
  ok(/KNÖPFE: \[Ja\] \[Nein\]/.test(pruefungen[0]), 'L Prüfung sieht die Knöpfe');
  urteile = [{ ergebnis: 'STOPP', punkt: 'c', grund: 'Fremde Daten.' }];
  await WA.ownerChoice(MEMBER.id, 'V1', 'Deine Freundin trainiert auch dienstags – soll ich euch zusammen eintragen?', [{ id: 'a', title: 'Ja' }], 'x', 'Lena');
  ok(sent[1].text === UL.STOPP_TEXT && !sent[1].buttons, 'L STOPP ohne Knöpfe');
  pruefungen.length = 0;
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'passt' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Was ist dein Ziel?\n\n1. Abnehmen\n2. Muskelaufbau', 'Lena');
  ok(pruefungen.length === 1 && sent[2].buttons && sent[2].buttons.options.length === 2, 'L Nummernliste: eine Prüfung, Knöpfe bleiben');
  UL.endTurn(MEMBER.id);

  // ════════ M) Feste Texte („System") nur als Stichprobe, nie verändert; Team nie ════════
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'x' });
  process.env.WA_UEBERLENA_STICHPROBE = '0';
  await WA.ownerReply(MEMBER.id, 'V1', 'Das kann ich dir gerade nicht sicher beantworten – ein Kollege schaut hier drauf. 🙌', 'System');
  ok(pruefungen.length === 0 && sent.length === 1, 'M Stichprobe 0: feste Texte ungeprüft');
  process.env.WA_UEBERLENA_STICHPROBE = '1';
  urteile = [{ ergebnis: 'STOPP', punkt: 'd', grund: 'Testurteil.' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich hab gerade ganz schön viele Nachrichten von dir. 🙏', 'System');
  ok(pruefungen.length === 1 && sent[1].text.indexOf('viele Nachrichten') >= 0 && alerts.length === 0, 'M Stichprobe: geprüft, aber nie verändert');
  L = await log();
  ok(L[0].stichprobe === true && L[0].autor === 'System', 'M Stichprobe protokolliert');
  delete process.env.WA_UEBERLENA_STICHPROBE;
  await WA.ownerReply(MEMBER.id, 'V1', 'Team-Antwort', 'Team');
  ok(pruefungen.length === 1, 'M Team-Antworten nie geprüft');
  UL.endTurn(MEMBER.id);

  // ════════ N) Zusammenspiel mit Plan-Schutz (A-0456, Standard an): erst Plan-Schutz, dann Über-Lena ════════
  await reset('an');
  delete process.env.WA_PLAN_SCHUTZ;
  PS.beginTurn(MEMBER.id); UL.beginTurn(MEMBER.id, { frage: '60 Minuten' });
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'ehrliche Meldung' }];
  await WA.ownerReply(MEMBER.id, 'V1', ADRIAN, 'Lena');
  ok(sent[0].text === PS.EHRLICH && pruefungen[0].indexOf('LENAS ENTWURF:\nEhrlich gesagt') >= 0, 'N Plan-Schutz greift zuerst, Über-Lena prüft die ehrliche Meldung');
  PS.endTurn(MEMBER.id); UL.endTurn(MEMBER.id);
  process.env.WA_PLAN_SCHUTZ = '0';

  // ════════ O) Website-/Portal-Chat über den Kern: gleicher Prüfschritt, Kanal im Protokoll ════════
  await reset('an');
  concierge = 'Klar, ich habe dir einen Rückruf für morgen eingetragen. 📞';
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'a', grund: 'Rückruf ohne Beleg zugesagt.', fassung: 'Ich gebe deinen Wunsch nach einem Rückruf ans Team weiter. 📞' }];
  await Kanal.lauf({ kanal: 'web', memberId: String(MEMBER.id) }, () => WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: '9991218707561', text: 'Wann habt ihr Silvester offen?', id: 'w1' }, vorgang: { id: 'W1', messages: [] } }));
  ok(sent.length && /ans Team weiter/.test(sent[sent.length - 1].text), 'O Web-Chat: korrigierte Fassung');
  L = await log();
  ok(L.length === 1 && L[0].kanal === 'web', 'O Protokoll Kanal web');

  // ════════ P) Protokoll ohne Gesundheitswerte + Tagesübersicht ════════
  await reset('an');
  UL.beginTurn(MEMBER.id, { frage: 'Wie ist mein Körperfett?' });
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Diagnose bei 24 % Körperfett vermeiden.', fassung: 'Dein Körperfett liegt bei 24,1 %. Sprich die Einordnung gern mit einem Trainer durch.' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Körperfett liegt bei 24,1 % – das ist krankhaft erhöht.', 'Lena');
  L = await log();
  ok(!/24/.test(JSON.stringify(Object.assign({}, L[0], { t: undefined, ms: undefined }))), 'P keine Gesundheitswerte im Protokoll: ' + L[0].vorher);   // A-0462: Zeitstempel/Dauer ausgenommen (enthielten zufällig „24“ → Flattern im Gesamtlauf)
  ok(sent[0].text.indexOf('24,1') > 0, 'P Mitglied bekommt trotzdem seinen Wert (nur das Protokoll maskiert)');
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'ok' }, { ergebnis: 'STOPP', punkt: 'c', grund: 'fremde Daten' }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Gern! 🙂', 'Lena');
  await WA.ownerReply(MEMBER.id, 'V1', 'Max war gestern auch da.', 'Lena');
  UL.endTurn(MEMBER.id);
  const B = await UL.tagesbericht();
  ok(B.zahlen.geprueft === 3 && B.zahlen.korrigiert === 1 && B.zahlen.gestoppt === 1 && B.zahlen.ok === 1, 'P Tagesübersicht zählt');
  ok(/3 Nachrichten geprüft – 1 korrigiert, 1 gestoppt/.test(B.text) && /Cent/.test(B.text) && /Korrigiert: /.test(B.text) && /Gestoppt: fremde Daten/.test(B.text), 'P Tagesübersicht-Text:\n' + B.text);
  ok(B.kostenCent === UL.cent(6000, 300), 'P Kosten aus Tokens');

  console.log('ueber-lena-a0458: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
