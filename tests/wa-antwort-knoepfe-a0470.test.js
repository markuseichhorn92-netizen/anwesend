'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0470 Antwort-Knöpfe (Markus 18.12.2026: „wenn Lena passende Antwortvorschläge mitliefert, ist es dem Kunden einfacher … und
// kann sich Lena schon mal auf die Antwortmöglichkeiten vorbereiten … wenn der Kunde trotzdem mit einer eigenen Nachricht antwortet,
// dann geht es halt den normalen Lauf“). Geprüft: Erkennung (Rückfrage/Info/Eingabe), Ergänzen ohne Marker (Standard + Modell),
// Vorbereitung je Option, Knopf gedrückt / Titel getippt / Nummer / Freitext / Fenster zu / alte Optionen, Runtime-Absicherung. Kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_CUSTOM', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT',
  'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_PLAN_PROFIL',
  'WA_ECHTE_KI', 'WA_ECHTE_KI_MS', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF', 'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG',
  'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_KNOEPFE_MS'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217025582, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
const PHONE = '4915100000000';
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [] });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [], closingHours: [] }) });
const alerts = [];
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}),
  get: async () => ({ id: 'V1', phone: PHONE }), save: async () => ({}) });
let fenster = 'open';
inject('lib/journeys/window.js', { state: async () => fenster, isOpen: async () => fenster === 'open', touch: async () => {} });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
let vorladeAufrufe = 0;
inject('api/member/coach.js', { memberDetails: async () => { vorladeAufrufe++; return { text: 'Vertrag: aktiv · Nächster Termin: keiner' }; } });
// Concierge (Lena-Agenten): Antwort vorgegeben, Aufrufe werden mitgeschrieben
let concierge = null; const agentAufrufe = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentAufrufe.push(o); return concierge ? { handled: true, text: concierge, agent: 'concierge' } : { handled: false }; } });

const AI = require('../lib/ai');
const K = require('../lib/waKnoepfe');
const WA = require('../lib/waAssistant');
const WAC = require('../lib/waContext');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Modell-Attrappe: „knoepfe“ (Nachgenerieren), „deutung“ (Echte KI – darf bei Knopf NICHT kommen), „urteil“ (Über-Lena)
let knopfAntworten = []; let knopfAnfragen = 0; let haengt = false; let deutAnfragen = 0;
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  const tool = opts.tools && opts.tools[0] && opts.tools[0].name;
  if (tool === 'knoepfe') { knopfAnfragen++; if (haengt) return new Promise(() => {}); const o = knopfAntworten.shift() || []; return { ok: true, content: [{ type: 'tool_use', id: 'k1', name: 'knoepfe', input: { optionen: o } }] }; }
  if (tool === 'deutung') { deutAnfragen++; return { ok: true, content: [{ type: 'tool_use', id: 'd1', name: 'deutung', input: { art: 'frei' } }] }; }
  if (tool === 'urteil') return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: { ergebnis: 'OK', punkt: '-', grund: 'passt' } }] };
  return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] };
};
global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true, answer: 'Coach-Antwort' }) });
const req = { headers: { host: 'x.test' } };
const V1 = { id: 'V1', messages: [] };
async function reset() {
  sent.length = 0; alerts.length = 0; stats.length = 0; agentAufrufe.length = 0;
  knopfAntworten = []; knopfAnfragen = 0; haengt = false; deutAnfragen = 0; concierge = null; V1.messages = []; fenster = 'open'; vorladeAufrufe = 0;
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  process.env.WA_ANTWORT_KNOEPFE = '1'; process.env.WA_ECHTE_KI = '1'; delete process.env.WA_KNOEPFE_MS; K._vorratLeeren();
}
async function inbound(text, payload) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text, id: 'm' + Math.random(), payload: payload || '' }, vorgang: { id: V1.id, messages: V1.messages.slice() } });
  V1.messages.push({ from: 'member', text, at: Date.now() });
  sent.slice(before).forEach((s) => V1.messages.push({ from: 'team', text: s.text, at: Date.now() }));
  return sent.slice(before);
}
const titel = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.title) : []);

(async function () {
  // ── A) Erkennung (rein) ──
  await reset();
  const faelle = [
    ['Möchtest du einen Termin für ein Probetraining buchen? 🙂', 'angebot', ['Ja, gerne', 'Nein, danke']],
    ['Lieber vormittags oder abends?', 'oder', ['Vormittags', 'Abends']],
    ['Welche Art Termin möchtest du – Einführung oder Trainingsplanung?', 'oder', ['Einführung', 'Trainingsplanung']],
    ['Wie oft pro Woche möchtest du trainieren?', 'thema', ['1–2× pro Woche', '3× pro Woche', '4× oder öfter']],
    ['Was ist dein Ziel?', 'thema', ['Abnehmen', 'Muskelaufbau', 'Fitter werden', 'Rücken stärken']],
    ['Hast du Beschwerden oder Verletzungen?', 'janein', ['Ja', 'Nein']],
    ['Wie ist deine E-Mail-Adresse?', 'eingabe', []],
    ['Wie lautet dein Geburtsdatum?', 'eingabe', []],
    ['Dein Vertrag läuft bis 31.03.2027. Kündigen kannst du über den Link.', null, []],
    ['Wie fühlst du dich nach dem Training?', 'offen', []],
    // Trockenlauf 18.12. (echtes Modell): diese Fragen kamen ohne Knöpfe
    ['Interessiert dich ein Probetraining bei uns? 💪', 'angebot', ['Ja, gerne', 'Nein, danke']],
    ['Wie kann ich dir heute helfen – interessierst du dich für ein kostenloses Probetraining bei uns?', 'angebot', ['Ja, gerne', 'Nein, danke']],
    ['Wann trainierst du denn gerne?', 'thema', ['Vormittags', 'Nachmittags', 'Abends']],
    ['Heute haben wir zwei Blöcke:\n• 09:30 – 13:00 Uhr\n• 15:00 – 21:30 Uhr\n\nWann passt dir am besten? 💪', 'thema', ['Vormittags', 'Nachmittags', 'Abends']],
    ['Sag mir kurz: Was ist dein Trainingsziel – möchtest du abnehmen, Muskeln aufbauen, fitter werden oder etwas anderes?', 'thema', ['Abnehmen', 'Muskelaufbau', 'Fitter werden', 'Rücken stärken']],
    ['Wie kann ich dir helfen?', 'eingabe', []],
  ];
  for (const [t, a, opt] of faelle) {
    ok(K.art(t) === a, 'A art: ' + t + ' → ' + K.art(t));
    ok(JSON.stringify(K.standardOptionen(t)) === JSON.stringify(opt), 'A Standard: ' + t + ' → ' + JSON.stringify(K.standardOptionen(t)));
  }
  ok(K.art('Super, dann bis morgen!\n\nMagst du mir noch sagen, wann du kommst?') === 'thema', 'A Frage im letzten Absatz zählt');
  ok(K.art('Was möchtest du wissen? Hier die Öffnungszeiten: Mo–Fr 7–22 Uhr.') === null, 'A Frage nicht am Ende = Info');
  // Schritte
  ok(K.schrittFuer('Nein, danke', 'Soll ich dir den Plan schicken?').art === 'antwort', 'A Nein auf Angebot = feste Antwort');
  ok(K.schrittFuer('Nein', 'Hast du Beschwerden?').art === 'nachricht', 'A Nein auf Sachfrage = normal weiter');
  ok(K.schrittFuer('Ja, gerne', 'Möchtest du einen Termin buchen?').werkzeug === 'find_appointment_slots', 'A Termin-Ja = Slots vorbereitet');
  ok(K.schrittFuer('Ans Team', 'Wie soll es weitergehen?').art === 'team', 'A Team-Knopf = Übergabe');
  ok(K.schrittFuer('Ja', 'Soll ich dir deinen Vertrag zeigen?').werkzeug === 'get_contract', 'A Vertrag = get_contract');
  // Schalter aus → nichts
  delete process.env.WA_ANTWORT_KNOEPFE;
  ok((await K.ergaenzen('Möchtest du einen Termin?')).optionen.length === 0, 'A Schalter aus → keine Knöpfe');
  ok((await K.merken(MEMBER.id, 'Frage?', [{ id: 'opt_1', title: 'A' }, { id: 'opt_2', title: 'B' }])) === null, 'A Schalter aus → nichts gemerkt');
  process.env.WA_ANTWORT_KNOEPFE = '1';

  // ── B) Ergänzen ohne Marker (ownerReply) ──
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich kann dir gern ein Probetraining eintragen. Möchtest du einen Termin buchen?', 'Lena');
  ok(sent.length === 1 && JSON.stringify(titel(sent[0])) === '["Ja, gerne","Nein, danke"]', 'B Rückfrage ohne Marker → Standard-Knöpfe ' + JSON.stringify(sent));
  ok(/1\. Ja, gerne\n2\. Nein, danke/.test(sent[0].text), 'B nummerierter Text als Ersatz/Postfach');
  ok(knopfAnfragen === 0, 'B Standard ohne Modellaufruf');
  ok(stats.indexOf('wa_knoepfe_standard') >= 0, 'B Zähler standard');
  const gem = await K.laden(MEMBER.id);
  ok(gem && gem.optionen.length === 2 && gem.optionen[0].schritt.werkzeug === 'find_appointment_slots' && gem.optionen[1].schritt.art === 'antwort', 'B Vorbereitung gemerkt ' + JSON.stringify(gem));
  // Info → keine Knöpfe
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Dein Vertrag läuft bis 31.03.2027. Kündigen kannst du über den Link in der App.', 'Lena');
  ok(sent.length === 1 && !sent[0].buttons && knopfAnfragen === 0, 'B reine Info → keine Knöpfe, kein Modell');
  // Eingabe → keine Knöpfe
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Damit ich dich zuordnen kann: Wie lautet deine Mitgliedsnummer?', 'Lena');
  ok(sent.length === 1 && !sent[0].buttons && knopfAnfragen === 0, 'B Eingabe-Frage → keine Knöpfe');
  // Offene Frage → Nachgenerieren per Modell
  await reset();
  knopfAntworten = [['Gut', 'Etwas müde', 'Muskelkater']];
  await WA.ownerReply(MEMBER.id, 'V1', 'Schön, dass du da warst! Wie fühlst du dich nach dem Training?', 'Lena');
  ok(knopfAnfragen === 1 && JSON.stringify(titel(sent[0])) === '["Gut","Etwas müde","Muskelkater"]', 'B offene Frage → Modell-Knöpfe ' + JSON.stringify(sent));
  // Modell zu langsam → Text ohne Knöpfe
  await reset();
  haengt = true; process.env.WA_KNOEPFE_MS = '300';
  const t0 = Date.now();
  await WA.ownerReply(MEMBER.id, 'V1', 'Wie fühlst du dich nach dem Training?', 'Lena');
  ok(sent.length === 1 && !sent[0].buttons && Date.now() - t0 < 3000, 'B Modell hängt → nach Zeitlimit Text ohne Knöpfe');
  // Modell liefert Unbrauchbares (zu lang, nur eins) → keine Knöpfe
  await reset();
  knopfAntworten = [['Das ist eine viel zu lange Antwortmöglichkeit']];
  await WA.ownerReply(MEMBER.id, 'V1', 'Wie fühlst du dich nach dem Training?', 'Lena');
  ok(sent.length === 1 && !sent[0].buttons, 'B unbrauchbare Modell-Knöpfe verworfen');
  // Fester Ablauf → nie ergänzen
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Möchtest du einen Termin buchen?', 'Lena', { fest: 'kennenlernen' });
  ok(sent.length === 1 && !sent[0].buttons, 'B fester Ablauf → keine fremden Knöpfe');
  // System-Text → nie ergänzen
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Möchtest du einen Termin buchen?', 'System');
  ok(sent.length === 1 && !sent[0].buttons, 'B System-Text → keine Knöpfe');
  // Marker vorhanden → Modell-Knöpfe bleiben, nichts ergänzt
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Welche Terminart?\n[[antworten: Einführung | Planung | Probetraining]]', 'Lena');
  ok(JSON.stringify(titel(sent[0])) === '["Einführung","Planung","Probetraining"]' && knopfAnfragen === 0, 'B Marker hat Vorrang');
  ok((await K.laden(MEMBER.id)).optionen.length === 3, 'B auch Marker-Knöpfe werden vorbereitet');

  // ── C) Fenster zu → Text, nichts nachgeneriert ──
  await reset();
  fenster = 'closed';
  await WA.ownerReply(MEMBER.id, 'V1', 'Möchtest du einen Termin buchen?', 'Lena');
  ok(sent.length === 1 && !sent[0].buttons && knopfAnfragen === 0, 'C Fenster zu → Text ohne Knöpfe');
  await WA.ownerReply(MEMBER.id, 'V1', 'Wie fühlst du dich nach dem Training?', 'Lena');
  ok(knopfAnfragen === 0, 'C Fenster zu → kein Modellaufruf');

  // ── D) Inbound: Knopf gedrückt / Titel / Nummer / Freitext / alt ──
  const frage = async (t) => { concierge = t; await inbound('Hallo, ich hätte gern einen Termin'); concierge = null; };
  // D1 Knopf gedrückt (ID) „Nein, danke“ auf Angebot → feste Antwort ohne Modell
  await reset();
  await frage('Ich kann dir ein Einführungstraining eintragen. Möchtest du einen Termin buchen?');
  ok(JSON.stringify(titel(sent[sent.length - 1])) === '["Ja, gerne","Nein, danke"]', 'D1 Angebot hat Knöpfe');
  agentAufrufe.length = 0;
  let r = await inbound('', 'opt_2');
  ok(r.length === 1 && r[0].text === K.TXT.ablehnen && agentAufrufe.length === 0 && deutAnfragen === 0, 'D1 Knopf „Nein, danke“ (ID) → feste Antwort ohne Modell ' + JSON.stringify(r));
  ok(stats.indexOf('wa_knopf_antwort') >= 0, 'D1 Zähler');
  ok(!(await K.laden(MEMBER.id)), 'D1 Vorbereitung verbraucht');
  // D2 Titel getippt „Ja, gerne“ → direkt an Lena mit Hinweis + vorgeladenen Daten, ohne Deutung
  await reset();
  await frage('Möchtest du einen Termin buchen?');
  await new Promise((res) => setTimeout(res, 20));   // Vorladen läuft im Hintergrund
  ok(vorladeAufrufe === 1, 'D2 Mitgliedsdaten beim Anbieten vorgeladen');
  agentAufrufe.length = 0; concierge = 'Super! Morgen um 10 Uhr ist frei. Passt das?';
  r = await inbound('Ja, gerne');
  const a2 = agentAufrufe[0] || {};
  ok(a2.text === 'Ja, gerne' && /KNOPF GEDRÜCKT/.test(a2.convContext || '') && /find_appointment_slots/.test(a2.convContext || '') && /Vertrag: aktiv/.test(a2.live || ''), 'D2 Titel → vorbereiteter Schritt ' + JSON.stringify(a2).slice(0, 400));
  ok(deutAnfragen === 0, 'D2 keine Deutung bei Knopf');
  ok(JSON.stringify(titel(r[0])) === '["Ja, passt","Nein, noch nicht"]', 'D2 Folgefrage bekommt wieder Knöpfe ' + JSON.stringify(r));
  // D3 Nummer „1“
  await reset();
  await frage('Lieber vormittags oder abends?');
  agentAufrufe.length = 0; concierge = 'Alles klar.';
  await inbound('1');
  ok(agentAufrufe[0] && agentAufrufe[0].text === 'Vormittags' && /KNOPF GEDRÜCKT/.test(agentAufrufe[0].convContext), 'D3 Nummer → Option „Vormittags“ ' + JSON.stringify(agentAufrufe[0] && agentAufrufe[0].text));
  // D4 Freitext → normaler Weg, Vorbereitung verworfen
  await reset();
  await frage('Möchtest du einen Termin buchen?');
  agentAufrufe.length = 0; concierge = 'Klar, nächste Woche geht auch.';
  await inbound('eher nächste Woche, geht das?');
  ok(agentAufrufe[0] && agentAufrufe[0].text === 'eher nächste Woche, geht das?' && !/KNOPF GEDRÜCKT/.test(agentAufrufe[0].convContext || '') && !agentAufrufe[0].live, 'D4 Freitext → normaler Weg');
  const e4 = await K.laden(MEMBER.id);
  ok(e4 && /zurück zu unserer Frage/.test(e4.frage), 'D4 alte Vorbereitung verbraucht, nur die erneut gestellte Frage ist frisch vorbereitet ' + JSON.stringify(e4));
  // D5 Alte Optionen (> 2 h) → verworfen, normaler Weg
  await reset();
  await frage('Möchtest du einen Termin buchen?');
  const e5 = await K.laden(MEMBER.id); e5.at = Date.now() - 2 * 3600 * 1000 - 1000;
  await require('../lib/finn/kv').set('waknopf:m:' + MEMBER.id, e5, 7200);
  agentAufrufe.length = 0; concierge = 'Okay.';
  r = await inbound('Nein, danke');
  ok(agentAufrufe.length === 1 && !/KNOPF GEDRÜCKT/.test(agentAufrufe[0].convContext || '') && r[0].text !== K.TXT.ablehnen, 'D5 alte Optionen verworfen → normaler Weg');
  // D6 Team-Knopf → Übergabe sofort
  await reset();
  concierge = 'Wie sollen wir weitermachen?\n[[antworten: Selbst buchen | Ans Team]]';
  await inbound('Ich komme mit der Buchung nicht klar');
  concierge = null; agentAufrufe.length = 0;
  r = await inbound('Ans Team');
  ok(alerts.length === 1 && agentAufrufe.length === 0 && /Kollegen aus dem Team/.test(r[0].text), 'D6 Team-Knopf → Übergabe ohne Modell');
  // D7 Bestätigungs-Knöpfe (finn:ok) und feste Abläufe werden nicht vorbereitet
  await reset();
  await K.merken(MEMBER.id, 'Soll ich buchen?', [{ id: 'finn:ok:abcdefgh12', title: 'Ja, bestätigen' }, { id: 'finn:no:abcdefgh12', title: 'Abbrechen' }]);
  ok(!(await K.laden(MEMBER.id)), 'D7 Bestätigen/Abbrechen nicht vorbereitet');
  await K.merken(MEMBER.id, 'Wie oft?', [{ id: 'opt_1', title: '1–2 Tage' }, { id: 'opt_2', title: '3 Tage' }], { fest: 'kennenlernen' });
  ok(!(await K.laden(MEMBER.id)), 'D7 feste Abläufe nicht vorbereitet');
  // D8 Schalter aus → Knopf-Titel läuft normal (wie vorher)
  await reset();
  await frage('Möchtest du einen Termin buchen?');
  delete process.env.WA_ANTWORT_KNOEPFE; agentAufrufe.length = 0; concierge = 'Okay.';
  await inbound('Nein, danke');
  ok(agentAufrufe.length === 1 && !/KNOPF GEDRÜCKT/.test(agentAufrufe[0].convContext || ''), 'D8 Schalter aus → alter Weg');
  process.env.WA_ANTWORT_KNOEPFE = '1';
  // D9 offene Frage im Gesprächszustand bleibt stimmig (WAC.open wird durch den Knopf beantwortet)
  await reset();
  await frage('Möchtest du einen Termin buchen?');
  ok((await WAC.load(MEMBER.id)).open, 'D9 offene Frage gemerkt');
  concierge = 'Prima.'; await inbound('Ja, gerne');
  const op9 = (await WAC.load(MEMBER.id)).open;
  ok(!op9 || op9.body !== 'Möchtest du einen Termin buchen?', 'D9 offene Frage nach Knopf erledigt');

  // ── E) Runtime-Absicherung (Website/App/WhatsApp über die Lena-Agenten) ──
  await reset();
  const Runtime = require('../lib/finn/runtime');
  const Models = require('../lib/finn/models');
  const origChat = Models.chat;
  let antwort = '';
  Models.chat = async () => ({ ok: true, content: [{ type: 'text', text: antwort }] });
  const ctx = () => ({ actor: { kind: 'lead', id: 'pub1' }, channel: 'public', securityScope: 'member' });
  antwort = 'Gern! Möchtest du ein Probetraining vereinbaren?';
  let rr = await Runtime.run({ ctx: ctx(), agent: 'concierge', message: 'Hallo', history: [] });
  ok(rr.choicesExplicit && rr.choices.map((c) => c.label).join('|') === 'Ja, gerne|Nein, danke', 'E Runtime ergänzt Knöpfe ' + JSON.stringify(rr.choices));
  antwort = 'Welche Terminart? [[antworten: Probetraining | Beratung]]';
  rr = await Runtime.run({ ctx: ctx(), agent: 'concierge', message: 'Hallo', history: [] });
  ok(rr.choicesExplicit && rr.choices.map((c) => c.label).join('|') === 'Probetraining|Beratung', 'E Marker bleibt');
  antwort = 'Wir haben Mo–Fr 7–22 Uhr geöffnet.';
  rr = await Runtime.run({ ctx: ctx(), agent: 'concierge', message: 'Öffnungszeiten', history: [] });
  ok(!rr.choicesExplicit, 'E Info → keine erzwungenen Knöpfe');
  const sys = await Runtime.buildSystem(ctx(), require('../lib/finn/agents').get('concierge'), 'x');
  ok(sys.indexOf('ANTWORT-KNÖPFE (immer)') >= 0, 'E Prompt-Regel mit Schalter');
  delete process.env.WA_ANTWORT_KNOEPFE;
  const sys2 = await Runtime.buildSystem(ctx(), require('../lib/finn/agents').get('concierge'), 'x');
  ok(sys2.indexOf('ANTWORT-KNÖPFE (immer)') < 0, 'E Prompt-Regel ohne Schalter weg');
  antwort = 'Gern! Möchtest du ein Probetraining vereinbaren?';
  rr = await Runtime.run({ ctx: ctx(), agent: 'concierge', message: 'Hallo', history: [] });
  ok(!rr.choicesExplicit, 'E Schalter aus → wie vorher');
  Models.chat = origChat;

  console.log('wa-antwort-knoepfe-a0470: ' + n + ' Prüfungen ✓');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e && e.stack || e); process.exit(1); });
