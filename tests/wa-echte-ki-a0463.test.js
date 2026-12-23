'use strict';
// A-0463 „Echte KI“ (Markus 18.12.2026: „Die KI soll auf Ausweichfragen reagieren können, also wirklich KI sein“).
// Geprüft wird die VERDRAHTUNG mit vorgegebenen Deutungen (die Treffsicherheit des echten Modells misst
// outbox/echte-ki-a0463/eval.js im Zentrale-Container): echte Verläufe von heute (Mariam Schlaf/Schichtdienst, Mariams
// lange freie Antwort, Adrian „ne Stunde reicht“, Edina „Viel Dank“, Markus' Zwischenfrage nach seinen Kraftwerten) und
// je Ablauf 15 typische Ausweichantworten (Kennenlernen, Betreuung, Plan, Termin, Storno, Code-Abfrage).
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_CUSTOM', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT',
  'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_PLAN_PROFIL',
  'WA_ECHTE_KI', 'WA_ECHTE_KI_MS', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF', 'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN'].forEach((k) => { delete process.env[k]; });
process.env.WA_KENNENLERNEN = '1';
process.env.FINN_AGENTS = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217025582, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [] });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [], closingHours: [] }) });
const notes = []; const alerts = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o); return {}; }, alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}), get: async () => null, save: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
// Betreuungs-Dienst (Python) nachgebaut: nur echte Knopf-Titel der Frage „Wie oft pro Woche“ werden verstanden.
let btCalls = [];
inject('lib/waBetreuung.js', { on: () => process.env.WA_BETREUUNG === '1', turn: async (o) => {
  btCalls.push(o.text);
  if (process.env.WA_BETREUUNG !== '1') return { handled: false, texts: [], buttons: [] };
  if (['1–2 Tage', '3 Tage', '4+ Tage'].indexOf(o.text) >= 0) return { handled: true, texts: ['Und wie viel Trainingserfahrung bringst du mit?'], buttons: ['Einsteiger', 'Etwas Erfahrung', 'Erfahren'], aktion: 'onb' };
  return { handled: false, texts: [], buttons: [] };
} });
// Lena-Agenten (Concierge): Antwort vorgegeben, Frage wird mitgeschrieben
let concierge = null; const agentFragen = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentFragen.push(o.text); return concierge ? { handled: true, text: concierge, agent: 'concierge' } : { handled: false }; } });

const AI = require('../lib/ai');
const V = require('../lib/waVerstehen');
const UL = require('../lib/ueberLena');
const WA = require('../lib/waAssistant');
const WAC = require('../lib/waContext');
const KL = require('../lib/waKennenlernen');
const P = require('../lib/memberProfile');
const ST = require('../lib/waStorno');
const KV = require('../lib/finn/kv');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Modell-Attrappe: „deutung“ (Echte KI) und „urteil“ (Über-Lena) bekommen vorgegebene Ergebnisse; sonst Skript.
let deutungen = []; const deutAnfragen = []; let urteile = []; let haengt = false; let modellKaputt = false;
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  const tool = opts.tools && opts.tools[0] && opts.tools[0].name;
  if (tool === 'deutung') {
    deutAnfragen.push(opts.messages[0].content);
    if (haengt) return new Promise(() => {});
    if (modellKaputt) return { ok: false, error: 'ThrottlingException' };
    const d = deutungen.shift();
    if (!d) throw new Error('Echte KI ohne vorgegebene Deutung gefragt: ' + opts.messages[0].content.slice(-120));
    return { ok: true, content: [{ type: 'tool_use', id: 'd1', name: 'deutung', input: d }], usage: { input_tokens: 900, output_tokens: 60 } };
  }
  if (tool === 'urteil') {
    const u = urteile.shift() || { ergebnis: 'OK', punkt: '-', grund: 'passt' };
    return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: u }], usage: { input_tokens: 2000, output_tokens: 100 } };
  }
  return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] };
};
global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true, answer: 'Coach-Antwort' }) });
const req = { headers: { host: 'x.test' } };
const V1 = { id: 'V1', messages: [] };
const PHONE = '4915100000000';
async function reset() {
  sent.length = 0; notes.length = 0; alerts.length = 0; stats.length = 0; deutAnfragen.length = 0; agentFragen.length = 0; btCalls = [];
  deutungen = []; urteile = []; concierge = null; haengt = false; modellKaputt = false; V1.messages = [];
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  process.env.WA_ECHTE_KI = '1'; process.env.WA_UEBERLENA = 'an';
}
async function inbound(text, payload) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text, id: 'm' + Math.random(), payload: payload || '' }, vorgang: { id: V1.id, messages: V1.messages.slice() } });
  V1.messages.push({ from: 'member', text, at: Date.now() });
  sent.slice(before).forEach((s) => V1.messages.push({ from: 'team', text: s.text, at: Date.now() }));
  return sent.slice(before);
}
const klState = async () => JSON.parse((await MR.store.redisPipeline([['GET', KL.STATE_KEY(MEMBER.id)]]))[0] || 'null');
// Fragebogen bis zu einem Schritt vorspulen (Gesundheit = ja)
async function fragebogenBis(stepId) {
  await inbound('Los geht\'s'); await inbound('Ja, alles', 'kl:consent:0');
  const antworten = { ziel: 'Muskelaufbau', tage: '3 Tage', zeit: 'Abends', erf: 'Etwas Erfahrung', mag: 'Kraft an Geräten', magnicht: 'Nichts Besonderes', essen: 'Alles', ern: 'Ja, gern', schlaf: '7–9 Stunden', stress: 'Mittel', alltag: 'Mittel', achten: 'Nein, alles gut', kontakt: 'Lieber seltener' };
  for (const s of KL.STEPS) { if (s.id === stepId) break; await inbound(antworten[s.id]); }
  const st = await klState(); assert(st && st.step === stepId, 'Vorspulen bis ' + stepId + ' (ist ' + (st && st.step) + ')');
}
const letzte = () => sent[sent.length - 1];

(async () => {
  // ════════ A) Bausteine ohne Modell ════════
  ok(!V.on(), 'A Standard = aus');
  process.env.WA_ECHTE_KI = '1'; ok(V.on() && V.zeitMs() === 7000, 'A an, Zeitlimit 7 s');
  const SCHNELL = {
    spaeter: ['Später', 'jetzt nicht', 'Heute nicht', 'keine Zeit gerade', 'hab grad keine Zeit', 'morgen', 'ich melde mich', 'nachher', 'bin gerade unterwegs', 'nicht jetzt', 'ein andermal', 'pause', 'ok später', 'ja später', 'gleich'],
    stopp: ['keine Lust', 'keine lust mehr', 'keine Lust drauf', 'hör auf', 'stopp', 'stop', 'abbrechen', 'kein Interesse', 'kein Interesse mehr', 'nervt', 'kein Bock', 'lass mich in Ruhe', 'ne, keine Lust', 'beenden', 'aufhören'],
    dank: ['Danke', 'Viel Dank', 'Vielen Dank!', 'danke dir', 'Super, danke 👍', 'ok danke', 'Dankeschön', 'thx', 'alles klar, danke', 'Danke Lena', 'merci', 'top danke', 'perfekt, danke dir', 'danke schön 😊', 'Danke sehr'],
    frage: ['Wann habt ihr Silvester offen?', 'Gibt es bei euch Duschen?', 'Was kostet ein Shake?', 'Kann ich einen Termin buchen?', 'Wie komme ich an meinen Plan?', 'Habt ihr auch Parkplätze?', 'Was ist Biocircuit?', 'Wo finde ich die App', 'Darf ich jemanden mitbringen?', 'Ist das Studio heute voll?', 'Wer ist mein Trainer?', 'Kann man bei euch Kaffee trinken?', 'Wie teuer ist ein Shake', 'Warum fragst du das?', 'Wie lange dauert das noch?'],
  };
  Object.keys(SCHNELL).forEach((art) => SCHNELL[art].forEach((t) => ok((V.schnell(t) || {}).art === art, 'A schnell „' + t + '“ = ' + art + ' (ist ' + JSON.stringify(V.schnell(t)) + ')')));
  ['manchmal, 4 schicht dienst', 'ne Stunde reicht mir', 'eher so alle zwei Tage', 'nach der Arbeit meistens', 'Zirkel mag ich nicht, Geräte unten auch nicht', 'hab früher viel gemacht, jetzt 5 jahre pause', 'geht so, prüfungsphase', 'ne lass mal', 'lass das', 'will nicht', 'reicht', 'Habt ihr auch Parkplätze'].forEach((t) => ok(V.schnell(t) === null, 'A braucht Modell: „' + t + '“'));
  ok(V.fest('kennenlernen') && V.fest('betreuung') && V.fest('code') && !V.fest('deinem Trainingsplan') && V.nativ('kennenlernen') && !V.nativ('betreuung'), 'A feste/native Abläufe');

  // deuten() mit Modell-Attrappe
  await reset();
  deutungen = [{ art: 'option', option: 2, notiz: 'Schichtdienst (4 Schichten)', antwort: 'Schichtdienst macht den Schlaf unregelmäßig – verständlich.' }];
  let d = await V.deuten({ ablauf: 'kennenlernen', frage: 'Wie viel schläfst du meistens pro Nacht?', optionen: ['Unter 6 Stunden', '6–7 Stunden', '7–9 Stunden'], text: 'manchmal, 4 schicht dienst' });
  ok(d.art === 'option' && d.option === 1 && d.titel === '6–7 Stunden' && d.notiz === 'Schichtdienst (4 Schichten)' && /verständlich/.test(d.antwort) && d.quelle === 'modell', 'A deuten: Option + Notiz + Satz');
  ok(/FRAGE VON LENA:\nWie viel schläfst du/.test(deutAnfragen[0]) && /1\. Unter 6 Stunden\n2\. 6–7 Stunden/.test(deutAnfragen[0]) && /ANTWORT DES MITGLIEDS:\nmanchmal, 4 schicht dienst/.test(deutAnfragen[0]), 'A Modell sieht Frage, Optionen, Antwort');
  ok(V.bestaetigung(d) === d.antwort, 'A Bestätigung = Lenas Satz');
  deutungen = [{ art: 'option', option: 7, antwort: 'x' }];
  d = await V.deuten({ frage: 'f', optionen: ['a', 'b'], text: 'irgendwas dazwischen' });
  ok(d.art === 'unklar' && !d.antwort, 'A ungültige Optionsnummer → unklar');
  deutungen = [{ art: 'option', option: 1, antwort: 'Willst du das wirklich?' }];
  d = await V.deuten({ frage: 'f', optionen: ['a', 'b'], text: 'irgendwas dazwischen' });
  ok(d.art === 'option' && d.antwort === '' && /ich nehme „a“/.test(V.bestaetigung(d)), 'A Gegenfrage im Satz verworfen → neutraler Satz');
  deutungen = [{ art: 'frei', wert: 'Boxen und Seilspringen' }];
  d = await V.deuten({ frage: 'f', optionen: ['a'], text: 'ich boxe und springe seil', frei: false });
  ok(d.art === 'unklar', 'A frei ohne Erlaubnis → unklar');
  deutungen = [{ art: 'frei', wert: 'Boxen und Seilspringen', antwort: 'Boxen – stark!' }];
  d = await V.deuten({ frage: 'f', optionen: ['a'], text: 'ich boxe und springe seil', frei: true });
  ok(d.art === 'frei' && d.wert === 'Boxen und Seilspringen' && d.antwort === 'Boxen – stark!', 'A frei erlaubt → Wert');
  modellKaputt = true;
  d = await V.deuten({ frage: 'f', optionen: ['a'], text: 'irgendwas dazwischen' });
  ok(d.art === 'frage' && d.quelle === 'ausfall', 'A Modell-Fehler → wie Zwischenfrage (normal beantworten, Frage danach wieder)');
  modellKaputt = false; haengt = true; process.env.WA_ECHTE_KI_MS = '300';
  const t0 = Date.now(); d = await V.deuten({ frage: 'f', optionen: ['a'], text: 'irgendwas dazwischen' });
  ok(d.art === 'frage' && d.quelle === 'ausfall' && d.fehler === 'zeit' && Date.now() - t0 < 1500, 'A Zeitlimit greift');
  haengt = false; delete process.env.WA_ECHTE_KI_MS;

  // ════════ B) Mariam (18.12. 20:31): Schlaf-Frage, „manchmal, 4 schicht dienst“ ════════
  await reset();
  await fragebogenBis('schlaf');
  deutungen = [{ art: 'option', option: 2, notiz: 'Schichtdienst (4 Schichten)', antwort: 'Schichtdienst macht den Schlaf unregelmäßig – verständlich.' }];
  urteile = [{ ergebnis: 'STOPP', punkt: 'e', grund: 'Antwort passt nicht zur Frage.' }];   // Über-Lena wäre früher hart dazwischengegangen
  let out = await inbound('manchmal, 4 schicht dienst');
  ok(out.length === 1 && out[0].buttons && /^Schichtdienst macht den Schlaf unregelmäßig – verständlich\.\n\nFrage 10\/13: Wie stressig/.test(out[0].text), 'B Mariam: Satz + nächste Frage mit Knöpfen (statt „kläre das mit dem Team“): ' + out[0].text.slice(0, 90));
  ok(out[0].text !== UL.STOPP_TEXT && !alerts.length, 'B Über-Lena stoppt den Ablauf-Text nicht');
  let p = await P.get(MEMBER.id);
  ok(p.lifestyle.sleep === 'mittel' && p.lifestyle.consent === true, 'B Schlaf = 6–7 Stunden gespeichert');
  ok(/Schichtdienst/.test(p.health.note) && p.health.consent === true, 'B Notiz „Schichtdienst“ (Gesundheits-Schritt → nur mit Einwilligung in health.note)');
  ok((await klState()).step === 'stress', 'B Fragebogen steht auf der nächsten Frage');
  let L = (await KV.lrange(UL.LOG_KEY(UL.berlinTag()), 0, -1)).map((x) => JSON.parse(x));
  const Ls = L.find((e) => e.ergebnis === 'STOPP');
  ok(Ls && Ls.aktion === 'fest_durch' && Ls.fest === 'kennenlernen' && Ls.gesendet === 'vorher', 'B Über-Lena-Protokoll: fest_durch ' + JSON.stringify(Ls));
  // B2) Mariams lange freie Antwort bei „Was magst du gar nicht?“ (vorher >60 Zeichen → herausgefallen → Modell erfand „Frage 7/13“)
  await reset();
  await fragebogenBis('magnicht');
  deutungen = [{ art: 'frei', wert: 'Zirkel, Geräte unten (außer Cardio), Oberkörper-Maschinen', antwort: 'Alles klar, das merke ich mir für deinen Plan.' }];
  out = await inbound('zirkel, unten die geräte außer cardio, ganzen oberkörper maschinen auch nicht');
  ok(out.length === 1 && /^Alles klar, das merke ich mir für deinen Plan\.\n\nFrage 7\/13: Wie isst du meistens\?/.test(out[0].text), 'B2 lange freie Antwort bleibt im Fragebogen, nächste Frage kommt vom Code');
  p = await P.get(MEMBER.id);
  ok(p.dislikes.some((x) => /^Zirkel, Geräte unten/.test(x)), 'B2 Abneigung gespeichert: ' + JSON.stringify(p.dislikes));
  ok(agentFragen.length === 0, 'B2 kein Modell-Chat, keine erfundenen Fragen');
  // B3) Zwischenfrage mitten im Fragebogen (Markus 20:11: „Schau bitte nochmal nach meinen Kraftwerten“)
  await reset();
  await fragebogenBis('schlaf');
  deutungen = [{ art: 'frage' }];
  concierge = 'Deine Kraftwerte aus dem letzten Test: Beinpresse 140 kg, Brustpresse 60 kg. 💪';
  out = await inbound('Schau bitte nochmal nach meinen Kraftwerten');
  ok(out.length === 1 && out[0].buttons && out[0].text.indexOf('Deine Kraftwerte aus dem letzten Test') === 0 && out[0].text.indexOf(V.TXT.zurueck + '\nFrage 9/13: Wie viel schläfst du') > 0, 'B3 Zwischenfrage beantwortet, dann dieselbe Frage mit Knöpfen wieder: ' + out[0].text.slice(-80));
  ok(out[0].buttons.options.map((o) => o.title).join('|') === 'Unter 6 Stunden|6–7 Stunden|7–9 Stunden', 'B3 Knöpfe der Frage sind wieder da');
  ok((await klState()).step === 'schlaf' && agentFragen[0] === 'Schau bitte nochmal nach meinen Kraftwerten', 'B3 Fragebogen bleibt stehen, Frage ging an Lena');
  const o3 = (await WAC.load(MEMBER.id)).open; ok(o3 && o3.ablauf === 'kennenlernen' && o3.label === 'dem Kennenlern-Fragebogen' && !(await WAC.load(MEMBER.id)).parked, 'B3 offene Frage wieder gemerkt, nichts geparkt');
  out = await inbound('7–9 Stunden');
  ok(/^Frage 10\/13/.test(out[0].text) && (await P.get(MEMBER.id)).lifestyle.sleep === 'gut', 'B3 Antwort danach läuft normal weiter');
  // B4) klare Frage → ohne Modell
  await reset(); await fragebogenBis('zeit');
  concierge = 'An Silvester haben wir 10–13 Uhr geöffnet.';
  out = await inbound('Wann habt ihr Silvester offen?');
  ok(deutAnfragen.length === 0 && out.length === 1 && /Silvester/.test(out[0].text) && /Frage 3\/13: Wann trainierst/.test(out[0].text), 'B4 klare Frage ohne Modellaufruf beantwortet + Frage wiederholt');
  // B5) Später / keine Lust
  await reset(); await fragebogenBis('zeit');
  out = await inbound('hab grad keine Zeit');
  ok(out[0].text === KL.TXT.later && (await klState()).paused === true && deutAnfragen.length === 0, 'B5 „hab grad keine Zeit“ pausiert');
  out = await inbound('okay weiter');
  ok(/Frage 3\/13/.test(out[0].text) && (await klState()).paused === false, 'B5 „okay weiter“ setzt fort (Mariam 20:37)');
  out = await inbound('ne, keine Lust mehr');
  ok(out[0].text === KL.TXT.nein && (await klState()).declined === true, 'B5 „keine Lust mehr“ beendet den Fragebogen');
  // B6) Danke mitten drin
  await reset(); await fragebogenBis('erf');
  out = await inbound('Danke dir!');
  ok(out[0].text.indexOf(V.TXT.dank) === 0 && /Frage 4\/13/.test(out[0].text) && out[0].buttons, 'B6 Dank → kurz freundlich, Frage bleibt');
  // B7) unklar → Nachfrage
  await reset(); await fragebogenBis('tage');
  deutungen = [{ art: 'unklar', antwort: 'Meinst du eher zwei oder drei Tage pro Woche?' }];
  out = await inbound('kommt drauf an wie die woche so läuft');
  ok(/^Meinst du eher zwei oder drei Tage pro Woche\?\n\nFrage 2\/13/.test(out[0].text) && out[0].buttons && (await klState()).step === 'tage', 'B7 unklar → freundliche Nachfrage + Knöpfe, kein Abbruch');
  // B8) Modell-Ausfall → Zwischenfrage-Weg (nie starr)
  await reset(); await fragebogenBis('tage');
  modellKaputt = true; concierge = 'Verstehe – sag mir einfach, wie oft es bei dir passt.';
  out = await inbound('kommt drauf an wie die woche so läuft');
  ok(out.length === 1 && /Frage 2\/13/.test(out[0].text) && out[0].buttons && (await klState()).step === 'tage', 'B8 Modell-Ausfall: Lena antwortet und stellt die Frage wieder');

  // ════════ C) Adrian (18:19): Zeit-Frage mit Knöpfen, „ne Stunde reicht mir locker“ → „60 Minuten“ ════════
  await reset(); process.env.WA_PLAENE = '0';   // Plan-Weg aus → der Text geht sichtbar an die Lena-Agenten
  await WAC.setOpen(MEMBER.id, 'Wie lange soll eine Trainingseinheit dauern?', ['30 Minuten', '45 Minuten', '60 Minuten'], {});
  ok(!!(await WAC.load(MEMBER.id)).open, 'C Plan-Frage gemerkt');
  deutungen = [{ art: 'option', option: 3, antwort: 'Eine Stunde – passt.' }];
  concierge = 'Super, 60 Minuten.';
  out = await inbound('ne Stunde reicht mir locker');
  ok(agentFragen[0] === '60 Minuten', 'C Ablauf bekommt „60 Minuten“ wie einen Knopfdruck (nicht den freien Satz)');
  ok(out.length === 1 && /^Eine Stunde – passt\.\n\nSuper, 60 Minuten\./.test(out[0].text), 'C Lenas Satz steht vor der Antwort des Ablaufs');
  delete process.env.WA_PLAENE;
  // C2) Termin-Auswahl (Modell-geführt): „unklar“ geht normal an Lena – die versteht Freitext selbst
  await reset();
  await WAC.setOpen(MEMBER.id, 'Welcher Termin passt dir?', ['Di 23.12. 10:00', 'Mi 24.12. 11:00', 'Fr 26.12. 15:00'], {});
  deutungen = [{ art: 'unklar', antwort: 'Eher vormittags oder nachmittags?' }];
  concierge = 'Dann schaue ich nach Terminen in der Woche danach.';
  out = await inbound('die woche passt mir gar nicht, lieber danach');
  ok(agentFragen[0] === 'die woche passt mir gar nicht, lieber danach' && out[0].text === 'Dann schaue ich nach Terminen in der Woche danach.', 'C2 Termin: freie Antwort bleibt bei Lena (kein stures Nachfragen)');
  await reset();
  await WAC.setOpen(MEMBER.id, 'Welcher Termin passt dir?', ['Di 23.12. 10:00', 'Mi 24.12. 11:00'], {});
  out = await inbound('jetzt nicht');
  ok(out[0].text === V.TXT.spaeter && (await WAC.load(MEMBER.id)).parked && !(await WAC.load(MEMBER.id)).open, 'C2 „jetzt nicht“ → Pause, Frage geparkt');
  out = await inbound('weiter');
  ok(out[0].buttons && /Welcher Termin passt dir\?/.test(out[0].text), 'C2 „weiter“ stellt die geparkte Frage wieder');
  await reset();
  await WAC.setOpen(MEMBER.id, 'Welcher Termin passt dir?', ['Di 23.12. 10:00', 'Mi 24.12. 11:00'], {});
  deutungen = [{ art: 'stopp' }];   // zwei Floskeln in einem Satz → Modell
  out = await inbound('lass mal, kein Interesse');
  ok(out[0].text === V.TXT.stopp && !(await WAC.load(MEMBER.id)).open, 'C2 Stopp respektiert');

  // ════════ D) Betreuung (Edina-Weg): „so alle zwei drei tage wenn's passt“ → „3 Tage“ ════════
  await reset(); process.env.WA_BETREUUNG = '1';
  await WAC.setOpen(MEMBER.id, 'Danke! Wie oft pro Woche möchtest du trainieren?', ['1–2 Tage', '3 Tage', '4+ Tage'], { label: 'betreuung' });
  deutungen = [{ art: 'option', option: 2, antwort: 'Alle zwei, drei Tage – ein guter Rhythmus.' }];
  urteile = [{ ergebnis: 'STOPP', punkt: 'e', grund: 'passt nicht' }];
  out = await inbound('so alle zwei drei tage wenn\'s passt');
  ok(btCalls.length === 2 && btCalls[0] === 'so alle zwei drei tage wenn\'s passt' && btCalls[1] === '3 Tage', 'D Betreuungs-Dienst sieht erst die freie Antwort (eigene Regeln), dann den Knopftext „3 Tage“');
  ok(out.length === 1 && out[0].buttons && /^Alle zwei, drei Tage – ein guter Rhythmus\.\n\nUnd wie viel Trainingserfahrung/.test(out[0].text) && out[0].text !== UL.STOPP_TEXT, 'D Satz + nächste Betreuungs-Frage, Über-Lena stoppt nicht');
  ok((await WAC.load(MEMBER.id)).open.ablauf === 'betreuung', 'D nächste Frage als Betreuung gemerkt');
  // D2) unklar → Nachfrage + Frage nochmal (fester Ablauf)
  await reset();
  await WAC.setOpen(MEMBER.id, 'Danke! Wie oft pro Woche möchtest du trainieren?', ['1–2 Tage', '3 Tage', '4+ Tage'], { label: 'betreuung' });
  deutungen = [{ art: 'unklar', antwort: 'Eher zwei oder eher vier Tage?' }];
  out = await inbound('mal mehr mal weniger ehrlich gesagt');
  ok(out.length === 1 && /^Eher zwei oder eher vier Tage\?\n\nDanke! Wie oft pro Woche/.test(out[0].text) && out[0].buttons && btCalls.length === 1, 'D2 Betreuung unklar → Nachfrage + Knöpfe, Dienst bekommt keine Option');
  // D3) Zwischenfrage im Betreuungs-Ablauf → Antwort + Frage direkt wieder
  await reset();
  await WAC.setOpen(MEMBER.id, 'Danke! Wie oft pro Woche möchtest du trainieren?', ['1–2 Tage', '3 Tage', '4+ Tage'], { label: 'betreuung' });
  concierge = 'Wir haben Mo–Fr 7–22 Uhr, Sa/So 9–18 Uhr geöffnet.';
  out = await inbound('Wie sind eure Öffnungszeiten?');
  ok(out.length === 1 && out[0].text.indexOf('Wir haben Mo–Fr') === 0 && out[0].text.indexOf(V.TXT.zurueck + '\nDanke! Wie oft pro Woche') > 0 && out[0].buttons, 'D3 Betreuung: Zwischenfrage beantwortet, Frage direkt wieder gestellt');
  ok((await WAC.load(MEMBER.id)).open.ablauf === 'betreuung', 'D3 offene Frage wieder als Betreuung gemerkt');
  // D4) Dank im Betreuungs-Ablauf
  await reset();
  await WAC.setOpen(MEMBER.id, 'Danke! Wie oft pro Woche möchtest du trainieren?', ['1–2 Tage', '3 Tage', '4+ Tage'], { label: 'betreuung' });
  out = await inbound('Viel Dank');
  ok(out.length === 1 && out[0].text.indexOf(V.TXT.dank) === 0 && out[0].buttons && deutAnfragen.length === 0, 'D4 „Viel Dank“ (Edina) → kurz freundlich + Frage bleibt, kein Modell, keine Code-Abfrage');
  delete process.env.WA_BETREUUNG;

  // ════════ E) Edina „Viel Dank“ ohne offene Frage → ganz normal (kein Eingriff) ════════
  await reset(); concierge = 'Gerne! 😊 Viel Erfolg beim Training!';
  out = await inbound('Viel Dank');
  ok(out.length === 1 && out[0].text === 'Gerne! 😊 Viel Erfolg beim Training!' && deutAnfragen.length === 0, 'E ohne offene Frage: Echte KI greift nicht ein');

  // ════════ F) Code-Abfrage: Zwischenfrage / später ════════
  await reset();
  await WAC.setOpen(MEMBER.id, 'Kurz zur Sicherheit, bevor ich dir persönliche Daten zeige: Ich habe dir einen 6-stelligen Code an m…@x….de geschickt (gilt 15 Minuten). Schick ihn mir einfach hier. 🔐', [], { label: 'code' });
  deutungen = [{ art: 'frage' }]; concierge = 'Der Code kommt an die E-Mail-Adresse aus deinem Mitgliedskonto – schau auch im Spam-Ordner.';
  out = await inbound('ich hab aber gar keine mail bekommen');
  ok(out.length === 1 && out[0].text.indexOf('Der Code kommt an die E-Mail') === 0 && out[0].text.indexOf(V.TXT.zurueck + '\nKurz zur Sicherheit') > 0 && !out[0].buttons, 'F Code: Problem beantwortet, Rückfrage ohne Knöpfe wiederholt');
  out = await inbound('899832');
  ok(deutAnfragen.length === 1, 'F Code-Eingabe selbst wird nicht gedeutet (kurze Antwort)');
  await reset();
  await WAC.setOpen(MEMBER.id, 'Kurz zur Sicherheit … Code … 🔐', [], { label: 'code' });
  out = await inbound('mach ich später');
  ok(out[0].text === V.TXT.spaeter, 'F Code: „später“ respektiert');

  // ════════ G) Storno-Nachfassen: freie Kurzantwort kurz nach der Vorlage ════════
  await reset(); process.env.WA_STORNO_NACHFASSEN = '1';
  await KV.set('sn:wa:' + PHONE, { t: 'probe', titel: 'Probetraining', at: Date.now() - 3600000 }, 7 * 86400);
  let sn = await ST.turn({ phone: PHONE, text: 'ja gerne' });
  ok(sn.handled && sn.which === 'ja' && sn.typ === 'probe' && /Probetraining/.test(sn.reply), 'G „ja gerne“ 1 h nach der Vorlage = Knopf „Ja, Termin finden“');
  ok(!(await KV.getJSON('sn:wa:' + PHONE)), 'G Hinweis danach weg (einmalig)');
  sn = await ST.turn({ phone: PHONE, text: 'ja gerne' });
  ok(!sn.handled, 'G ohne Hinweis ist „ja gerne“ eine normale Nachricht');
  await KV.set('sn:wa:' + PHONE, { t: 'termin', titel: 'Trainingsplanung', at: Date.now() - 40 * 3600000 }, 7 * 86400);
  ok(!(await ST.turn({ phone: PHONE, text: 'ja' })).handled, 'G 40 h alter Hinweis zählt nicht mehr');
  await KV.set('sn:wa:' + PHONE, { t: 'termin', titel: 'Trainingsplanung', at: Date.now() - 1000 }, 7 * 86400);
  sn = await ST.turn({ phone: PHONE, text: 'später' });
  ok(sn.handled && sn.which === 'spaeter' && sn.reply === ST.TXT.spaeter, 'G „später“ = Knopf „Später“');
  await KV.set('sn:wa:' + PHONE, { t: 'termin', titel: 'Trainingsplanung', at: Date.now() - 1000 }, 7 * 86400);
  ok(!(await ST.turn({ phone: PHONE, text: 'Wann habt ihr offen?' })).handled, 'G andere Nachricht bleibt bei Lena');
  sn = await ST.turn({ phone: PHONE, payload: 'fi_storno_termin_v1_1' });
  ok(sn.handled && /neuen Termin/.test(sn.question) && /Trainingsplanung/.test(sn.question), 'G Knopf wie bisher');
  delete process.env.WA_ECHTE_KI;
  await KV.set('sn:wa:' + PHONE, { t: 'probe', titel: 'Probetraining', at: Date.now() - 1000 }, 7 * 86400);
  ok(!(await ST.turn({ phone: PHONE, text: 'ja gerne' })).handled, 'G Schalter aus: nur Knöpfe (alter Stand)');
  process.env.WA_ECHTE_KI = '1'; delete process.env.WA_STORNO_NACHFASSEN;

  // ════════ H) Über-Lena-Bausteine ════════
  await reset();
  UL.beginTurn(MEMBER.id, { frage: 'manchmal, 4 schicht dienst' });
  urteile = [{ ergebnis: 'STOPP', punkt: 'e', grund: 'passt nicht zur Frage' }];
  let r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Frage 7/13: Wie isst du meistens?', author: 'Lena', ablauf: 'kennenlernen' });
  ok(r.text === 'Frage 7/13: Wie isst du meistens?' && !r.stopp && r.aktion === 'fest_durch', 'H Ablauf-Text: Modell-STOPP wird nicht umgesetzt (Alias ablauf)');
  urteile = [{ ergebnis: 'STOPP', punkt: 'e', grund: 'passt nicht zur Frage' }];
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Frage 7/13: Wie isst du meistens?', author: 'Lena', fest: 'kennenlernen' });
  ok(r.text === 'Frage 7/13: Wie isst du meistens?' && !r.stopp && r.aktion === 'fest_durch', 'H Ablauf-Text: Modell-STOPP wird nicht umgesetzt (fest, F-1218)');
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'd', grund: 'Ton', fassung: 'Frage 7/13: Wie ernährst du dich? 😊' }];
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Frage 7/13: Wie isst du meistens?', author: 'Lena', ablauf: 'kennenlernen' });
  ok(r.text === 'Frage 7/13: Wie ernährst du dich? 😊' && r.aktion === 'korrigiert', 'H Ablauf-Text darf korrigiert werden');
  process.env.WA_UEBERLENA_MS = '50'; haengt = true;
  AI.messagesRaw = (function (orig) { return async (o) => { if (o.tools && o.tools[0].name === 'urteil' && haengt) return new Promise(() => {}); return orig(o); }; })(AI.messagesRaw);
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Ich schicke dir gleich den Code per E-Mail.', author: 'Lena', ablauf: 'code' });
  ok(r.text === 'Ich schicke dir gleich den Code per E-Mail.' && r.aktion === 'ausfall_durch', 'H Ablauf-Text bei Prüf-Ausfall trotz „Zusage“-Wörtern durch');
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Ich schicke dir gleich den Code per E-Mail.', author: 'Lena' });
  // A-0473: Prüf-Ausfall endet nie mehr in „kläre das mit dem Team“ – unbelegte Zusage ohne Rest → ehrliche Bitte, nochmal zu fragen
  ok(!r.stopp && r.aktion === 'ausfall_nachfrage' && r.text === UL.AUSFALL_TEXT, 'H freier Lena-Text mit Zusage bei Ausfall → Nachfrage-Bitte statt Team (A-0473)');
  haengt = false; delete process.env.WA_UEBERLENA_MS;
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Link', fassung: 'Hier: https://neu.example/x' }];
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Das geht im Mitgliederbereich.', author: 'Lena' });
  ok(r.text === 'Das geht im Mitgliederbereich.' && r.aktion === 'korrektur_verworfen' && !r.stopp, 'H unbrauchbare Korrektur, keine Zusage → Original (kein „kläre das mit dem Team“)');
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Link', fassung: 'Hier: https://neu.example/x' }];
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Dein Termin ist gebucht.', author: 'Lena' });
  ok(r.stopp && r.aktion === 'stopp', 'H unbrauchbare Korrektur bei Zusage → weiter STOPP');
  urteile = [{ ergebnis: 'STOPP', punkt: 'c', grund: 'gefährlich' }];
  r = await UL.pruefe({ memberId: MEMBER.id, vorgangId: 'V1', text: 'Klingt nach Meniskusriss, trainier einfach weiter.', author: 'Lena' });
  ok(r.stopp, 'H echter Modell-STOPP bei freiem Text bleibt');
  UL.endTurn(MEMBER.id);

  // ════════ I) Gesprächszustand: Hinweis fürs Modell bei festen Abläufen; Profil-Notizen ════════
  const txt = WAC.render({ open: { label: 'kennenlernen', body: 'Frage 2/13: Wie oft?', options: ['1–2 Tage'], at: Date.now() }, recent: [] });
  ok(/führt das SYSTEM/.test(txt) && /KEINE eigenen Fragen/.test(txt), 'I Modell-Hinweis: keine eigenen Fragebogen-Fragen erfinden');
  ok(!/führt das SYSTEM/.test(WAC.render({ open: { label: 'deiner Terminbuchung', body: 'x', options: ['a'], at: Date.now() }, recent: [] })), 'I Hinweis nur bei festen Abläufen');
  const ps = P.sanitize({ notes: ['Schichtdienst', 'Schichtdienst', ' wenig Zeit unter der Woche ', '', 1, 2, 3, 4, 5, 6] });
  ok(ps.notes.length === 6 && ps.notes[0] === 'Schichtdienst' && ps.notes[1] === 'wenig Zeit unter der Woche', 'I Profil-Notizen: bereinigt, ohne Doppelte, max. 6');
  ok(/Notizen aus dem Gespräch: Schichtdienst; wenig Zeit/.test(P.toPromptText(ps)) && P.hasAny(ps), 'I Notizen im Lena-Kontext');
  await reset(); await fragebogenBis('zeit');
  deutungen = [{ art: 'option', option: 3, notiz: 'arbeitet im Schichtdienst', antwort: 'Abends nach der Schicht – alles klar.' }];
  await inbound('meistens abends nach der schicht');
  p = await P.get(MEMBER.id);
  ok(p.trainTime === 'abends' && p.notes[0] === 'arbeitet im Schichtdienst' && !p.health.note, 'I Notiz aus Nicht-Gesundheits-Schritt → notes (nicht health)');

  // ════════ J) Schalter aus = alter Stand ════════
  await reset(); delete process.env.WA_ECHTE_KI;
  await fragebogenBis('schlaf');
  concierge = 'Coach-Text';
  out = await inbound('manchmal, 4 schicht dienst');
  ok(deutAnfragen.length === 0 && out[0].text === 'Coach-Text' && (await klState()).step === 'schlaf', 'J aus: freie Antwort fällt wie bisher an Lena (kein Modell-Deuten)');
  await WAC.setOpen(MEMBER.id, 'Welcher Termin passt dir?', ['Di', 'Mi'], {});
  out = await inbound('lass mal, kein Interesse');
  ok(out[0].text === 'Coach-Text', 'J aus: allgemeine Schicht inaktiv');

  // ════════ K) 15 typische Ausweichantworten je Ablauf durch die ganze Kette (Deutung vorgegeben) ════════
  process.env.WA_ECHTE_KI = '1';
  const KETTE = {
    kennenlernen: { step: 'tage', faelle: [
      ['so 2-3 mal die woche', { art: 'option', option: 2 }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['jeden zweiten tag', { art: 'option', option: 2 }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['eigentlich jeden tag wenn ich kann', { art: 'option', option: 3 }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['einmal die woche, mehr schaffe ich nicht', { art: 'option', option: 1, notiz: 'schafft nur 1× pro Woche' }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['kommt auf die arbeit an', { art: 'unklar', antwort: 'Eher 1–2, 3 oder mehr Tage?' }, (o) => /^Eher 1–2, 3 oder mehr Tage\?\n\nFrage 2\/13/.test(o[0].text)],
      ['Was empfiehlst du denn?', null, (o) => /Frage 2\/13/.test(o[0].text) && o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['keine ahnung ehrlich gesagt', { art: 'unklar', antwort: 'Kein Problem – was wäre realistisch für dich?' }, (o) => /Frage 2\/13/.test(o[0].text)],
      ['später', null, (o) => o[0].text === KL.TXT.later],
      ['ok danke', null, (o) => o[0].text.indexOf(V.TXT.dank) === 0],
      ['hab grad keine Zeit', null, (o) => o[0].text === KL.TXT.later],
      ['so oft wie möglich', { art: 'option', option: 3 }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['3', null, (o) => /Frage 3\/13/.test(o[0].text)],
      ['am wochenende und mittwochs', { art: 'option', option: 2, notiz: 'Wochenende + Mittwoch' }, (o) => /Frage 3\/13/.test(o[0].text)],
      ['Gibt es bei euch eigentlich Duschen?', null, (o) => /Frage 2\/13/.test(o[0].text) && o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['keine lust', null, (o) => o[0].text === KL.TXT.nein],
    ] },
    betreuung: { open: ['Danke! Wie oft pro Woche möchtest du trainieren?', ['1–2 Tage', '3 Tage', '4+ Tage'], { label: 'betreuung' }], faelle: [
      ['so alle zwei drei tage', { art: 'option', option: 2 }, (o) => btCalls.pop() === '3 Tage'],
      ['vier mal mindestens', { art: 'option', option: 3 }, (o) => btCalls.pop() === '4+ Tage'],
      ['einmal reicht erstmal', { art: 'option', option: 1 }, (o) => btCalls.pop() === '1–2 Tage'],
      ['mal gucken wie es läuft', { art: 'unklar', antwort: 'Was wäre realistisch – eher 1–2 oder 3 Tage?' }, (o) => /Was wäre realistisch/.test(o[0].text) && o[0].buttons],
      ['Habt ihr auch Sauna?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['Wann habt ihr auf?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['danke dir', null, (o) => o[0].text.indexOf(V.TXT.dank) === 0 && o[0].buttons],
      ['jetzt nicht', null, (o) => o[0].text === V.TXT.spaeter],
      ['lass das', { art: 'stopp' }, (o) => o[0].text === V.TXT.stopp],
      ['täglich wenn es geht', { art: 'option', option: 3 }, (o) => btCalls.pop() === '4+ Tage'],
      ['3 Tage', null, (o) => btCalls.pop() === '3 Tage'],
      ['zwei bis drei', { art: 'option', option: 2 }, (o) => btCalls.pop() === '3 Tage'],
      ['Kann ich auch sonntags kommen?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['ich arbeite schicht, also unterschiedlich', { art: 'option', option: 2, notiz: 'Schichtdienst' }, (o) => btCalls.pop() === '3 Tage'],
      ['Später', null, (o) => o[0].text === V.TXT.spaeter],
    ] },
    plan: { open: ['Wie lange soll eine Trainingseinheit dauern?', ['30 Minuten', '45 Minuten', '60 Minuten'], {}], env: { WA_PLAENE: '0' }, faelle: [
      ['eine stunde reicht mir dicke', { art: 'option', option: 3 }, (o) => agentFragen[0] === '60 Minuten'],
      ['so ne halbe stunde', { art: 'option', option: 1 }, (o) => agentFragen[0] === '30 Minuten'],
      ['dreiviertel stunde ungefähr', null, (o) => agentFragen[0] === 'dreiviertel stunde ungefähr'],   // ≤ 3 Wörter = Antwort → der Plan-Weg (Modell) versteht sie selbst
      ['nicht zu lang, ich hab wenig zeit', { art: 'option', option: 1, notiz: 'wenig Zeit' }, (o) => agentFragen[0] === '30 Minuten'],
      ['länger als eine stunde wäre mir lieber', { art: 'option', option: 3, notiz: 'würde gern länger als 60 Min' }, (o) => agentFragen[0] === '60 Minuten'],
      ['ist mir egal, mach du', { art: 'unklar', antwort: 'Dann nehme ich 45 Minuten?' }, (o) => agentFragen[0] === 'ist mir egal, mach du'],
      ['Was ist denn sinnvoll für Muskelaufbau?', null, (o) => agentFragen[0] === 'Was ist denn sinnvoll für Muskelaufbau?' && o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['später', null, (o) => o[0].text === V.TXT.spaeter],
      ['keine lust mehr', null, (o) => o[0].text === V.TXT.stopp],
      ['danke', null, (o) => agentFragen[0] === 'danke'],
      ['60', null, (o) => agentFragen[0] === '60'],
      ['eine stunde, aber nur zweimal die woche', { art: 'option', option: 3, notiz: '2× pro Woche' }, (o) => agentFragen[0] === '60 Minuten'],
      ['kurz und knackig bitte', { art: 'option', option: 1 }, (o) => agentFragen[0] === '30 Minuten'],
      ['Kannst du mir erst meinen alten Plan zeigen?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['mittel', null, (o) => agentFragen[0] === 'mittel'],
    ] },
    termin: { open: ['Welcher Termin passt dir?', ['Di 23.12. 10:00', 'Mi 24.12. 11:00', 'Fr 26.12. 15:00'], {}], faelle: [
      ['dienstag passt', null, (o) => agentFragen[0] === 'dienstag passt'],   // kurze Antwort → Termin-Agent versteht sie selbst
      ['lieber heiligabend vormittags, wenn das geht', { art: 'option', option: 2 }, (o) => agentFragen[0] === 'Mi 24.12. 11:00'],
      ['freitag nachmittag wäre super', { art: 'option', option: 3 }, (o) => agentFragen[0] === 'Fr 26.12. 15:00'],
      ['keiner davon, lieber nächste woche', { art: 'unklar', antwort: '' }, (o) => agentFragen[0] === 'keiner davon, lieber nächste woche'],
      ['geht auch was am abend?', null, (o) => agentFragen[0] === 'geht auch was am abend?' && o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['Wie lange dauert so ein Termin?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['ich melde mich', null, (o) => o[0].text === V.TXT.spaeter],
      ['lass mal', null, (o) => agentFragen[0] === 'lass mal'],   // kurz, kein klarer Abbruch → der Termin-Agent entscheidet
      ['danke dir', null, (o) => agentFragen[0] === 'danke dir'],
      ['2', null, (o) => agentFragen[0] === '2'],
      ['der erste', null, (o) => agentFragen[0] === 'der erste'],
      ['am 26. um 3', { art: 'option', option: 1 }, (o) => agentFragen[0] === 'Di 23.12. 10:00'],
      ['Muss ich da was mitbringen?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['egal, such du aus', { art: 'unklar' }, (o) => agentFragen[0] === 'egal, such du aus'],
      ['Mittwoch kann ich leider nicht, sonst alles', { art: 'option', option: 1 }, (o) => agentFragen[0] === 'Di 23.12. 10:00'],
    ] },
    code: { open: ['Kurz zur Sicherheit, bevor ich dir persönliche Daten zeige: Code … 🔐', [], { label: 'code' }], faelle: [
      ['ich hab keine mail bekommen', { art: 'frage' }, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['Wozu brauchst du das denn?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['welche e-mail adresse hast du denn von mir', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['kann ich das auch ohne code machen', { art: 'frage' }, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['später', null, (o) => o[0].text === V.TXT.spaeter],
      ['lass das, brauch ich nicht', { art: 'stopp' }, (o) => o[0].text === V.TXT.stopp],   // zwei Floskeln → Modell
      ['danke', null, (o) => o[0].text.indexOf(V.TXT.dank) === 0],
      ['899832', null, (o) => deutAnfragen.length === 0],
      ['24.05.1990', null, (o) => deutAnfragen.length === 0],
      ['der code ist 123 456', { art: 'frage' }, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['moment, ich schau mal nach', { art: 'unklar', antwort: 'Alles klar, ich warte 🙂' }, (o) => /^Alles klar, ich warte 🙂\n\nKurz zur Sicherheit/.test(o[0].text)],
      ['im spam war nichts', { art: 'frage' }, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['Ist das sicher?', null, (o) => o[0].text.indexOf(V.TXT.zurueck) > 0],
      ['jetzt nicht', null, (o) => o[0].text === V.TXT.spaeter],
      ['ok', null, (o) => deutAnfragen.length === 0],
    ] },
  };
  for (const name of Object.keys(KETTE)) {
    const k = KETTE[name];
    for (const [text, deutung, pruef] of k.faelle) {
      await reset();
      Object.keys(k.env || {}).forEach((e) => { process.env[e] = k.env[e]; });
      if (name === 'betreuung') process.env.WA_BETREUUNG = '1';
      if (k.step) await fragebogenBis(k.step); else await WAC.setOpen(MEMBER.id, k.open[0], k.open[1], k.open[2]);
      if (deutung) deutungen = [deutung];
      concierge = 'Lena antwortet frei.';
      let o = null;
      try { o = await inbound(text); } catch (e) { assert.fail('K ' + name + ' „' + text + '“: ' + e.message); }
      ok(o.length >= 1 && pruef(o), 'K ' + name + ' „' + text + '“ → ' + (o[0] ? o[0].text.replace(/\n/g, ' / ').slice(0, 90) : '(nichts)') + (deutung ? '' : ' [ohne Modell]'));
      ok(deutungen.length === 0, 'K ' + name + ' „' + text + '“: vorgegebene Deutung wurde abgerufen');
      Object.keys(k.env || {}).forEach((e) => { delete process.env[e]; });
      delete process.env.WA_BETREUUNG;
    }
  }

  console.log('wa-echte-ki-a0463: ' + n + ' ✓');
})().catch((e) => { console.error('FAIL', e && e.stack || e); process.exit(1); });
