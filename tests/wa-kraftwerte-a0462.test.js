'use strict';
// A-0462 Kraftwerte-Frage (Folge von A-0459, Markus 18.12. 20:07/20:11): Werte-Fragen laufen IMMER über den Werte-Weg –
// nie in den werkzeuglosen Coach (20:07: 13 s Leerlauf → „kann ich nicht sicher beantworten“), nie zum Concierge, der auf die
// Technogym-App verweist (20:11: „Schau bitte nochmal nach meinen Kraftwerten.“ wurde nicht erkannt). Geprüft werden beide echten
// Verläufe, Normalfälle, Zwischenmeldung, Vorladen beim Code, Concierge-Umleitung, Nachversuch, ehrliche Fehlantwort, Über-Lena-Regel (f).
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL',
  'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_WARTEN', 'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'FINN_AGENTS',
  'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_KENNENLERNEN', 'WA_PLAN_PROFIL', 'WA_BESCHWERDEN', 'WA_SHOP_EMPFEHLUNG',
  'WA_MD_CODE', 'PUBLIC_BASE_URL', 'MEMBER_API_BASE', 'WA_ANSWER_MS'].forEach((k) => { delete process.env[k]; });
process.env.WA_MITGLIEDSDATEN = '1'; process.env.WA_MW_WERTE = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1218707561, firstName: 'Markus', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 'test@example.invalid' };
const TEL = '4915100000000';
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
// Concierge (Lena-Agenten): Antwort je Fall vorgegeben
let concierge = null; let conciergeCalls = 0;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => { conciergeCalls++; return concierge ? { handled: true, text: concierge, agent: 'concierge' } : { handled: false }; } });
const sent_mails = [];
const AI = require('../lib/ai');
const MD = require('../lib/waMitgliedsdaten');
const C = require('../lib/waMdCode');
const UL = require('../lib/ueberLena');
const WA = require('../lib/waAssistant');
const WAG = require('../lib/waAgent');
const KV = require('../lib/finn/kv');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Magicline (Person) + MyWellness-Brücke als Attrappe: zählt Aufrufe, braucht 40 ms („kalt“), merkt sich das Ergebnis
MD.D.ML = () => ({ customer: { get: async (id) => ({ ok: true, data: { firstName: MEMBER.firstName, lastName: MEMBER.lastName, dateOfBirth: MEMBER.dateOfBirth, email: MEMBER.email } }) } });
C.D.ML = MD.D.ML;
C.D.mail = () => ({ hasMail: true, sendMailRaw: async (m) => { sent_mails.push(m); return { ok: true }; } });
C.D.mailTpl = () => ({ renderEmail: () => null });
C.D.code = () => '123456';
let bridgeCalls = 0; const bridgeCache = new Map(); let bridgeOk = true;
const WERTE = { tests: { ergebnisse: [{ name: 'Brustpresse', datum: '2026-11-20', ergebnis: '80 kg', bewertung: 'gut' }, { name: 'Beinpresse', datum: '2026-11-20', ergebnis: '160 kg', bewertung: 'sehr gut' }], biostrength: [], offen: [] }, ziel: null, koerper: { kategorien: [] }, einheiten: [], rekorde: [] };
MD.D.mwWerte = () => ({ on: () => process.env.WA_MW_WERTE === '1', configured: () => true, cached: (ml) => bridgeCache.has(String(ml)),
  werteFor: async (p) => { if (bridgeCache.has(String(p.id))) return bridgeCache.get(String(p.id)); bridgeCalls++; await new Promise((r) => setTimeout(r, 40)); if (!bridgeOk) return { ok: false, error: 'bridge_unreachable' }; const out = { ok: true, found: true, werte: WERTE }; bridgeCache.set(String(p.id), out); return out; }, _reset: () => bridgeCache.clear() });

// Modell-Attrappe: Über-Lena (Werkzeug „urteil") bekommt vorgegebene Urteile, Lena das Skript; tool_choice wird mitgeschrieben
let urteile = []; let script = []; const aiCalls = [];
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  if (opts.tools && opts.tools[0] && opts.tools[0].name === 'urteil') {
    const u = urteile.shift(); if (!u) throw new Error('Über-Lena ohne Urteil gefragt');
    return { ok: true, content: [{ type: 'tool_use', id: 'u1', name: 'urteil', input: u }], usage: { input_tokens: 1000, output_tokens: 50 } };
  }
  aiCalls.push({ tool_choice: opts.tool_choice || null, tools: (opts.tools || []).map((t) => t.name), system: opts.system, messages: opts.messages });
  const r = script.shift(); if (!r) throw new Error('Lena-Modell ohne Skript gefragt'); return r;
};
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input: input || {} }] });
let coachCalls = 0;
global.fetch = async (u) => { if (/\/api\/member\/coach$/.test(String(u))) coachCalls++; return { text: async () => JSON.stringify({ ok: true, answer: 'Coach ohne Werkzeuge' }) }; };
const req = { headers: { host: 'lena-zentrale:8080' } };
const V = { id: 'V1', messages: [] };
async function reset(o) {
  o = o || {};
  sent.length = 0; notes.length = 0; alerts.length = 0; stats.length = 0; aiCalls.length = 0; urteile = []; script = []; concierge = null; conciergeCalls = 0; coachCalls = 0; bridgeCalls = 0; bridgeOk = true; sent_mails.length = 0;
  if (!o.keepCache) { bridgeCache.clear(); MD._reset(); }
  if (o.ueberlena) process.env.WA_UEBERLENA = o.ueberlena; else delete process.env.WA_UEBERLENA;
  await KV.del('md:pend:' + TEL).catch(() => {});
  if (o.code === false) await KV.del('md:ok:' + TEL).catch(() => {}); else await KV.set('md:ok:' + TEL, { memberId: String(MEMBER.id), at: Date.now(), weg: 'mail' }, 7 * 86400);
  V.messages = o.messages ? o.messages.slice() : [];
}
async function inbound(text) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: TEL, text, id: 'm' + Math.random() }, vorgang: { id: V.id, messages: V.messages.slice() } });
  V.messages.push({ from: 'member', text });
  sent.slice(before).forEach((s) => V.messages.push({ from: 'team', text: s.text }));
  return sent.slice(before);
}
const ANTWORT = 'Deine letzten Kraftwerte vom 20.11.2026: Brustpresse 80 kg (gut), Beinpresse 160 kg (sehr gut). 💪';

(async () => {
  // ════════ A) Bausteine ════════
  const ja = ['Wie sind meine kraftwerte', 'Schau bitte nochmal nach meinen Kraftwerten.', 'schau nochmal nach meinen kraftwerten', 'Guck mal in meine Werte', 'Kannst du nochmal in meinem Plan nachsehen?',
    'meine krafwerte?', 'zeig mir meine kraft werte', 'Was sind meine aktuellen Messwerte?', 'Wie sind meine Testergebnisse?', 'Wie stark bin ich?', 'meine letzten Tests bitte', 'Wie viel wiege ich laut MyWellness?', 'Prüf bitte nochmal meine Ausdauerwerte'];
  const nein = ['Wann habt ihr offen?', 'Erstelle mir einen Trainingsplan', 'Habt ihr Kreatin?', 'Welche Übung ist gut für den Rücken?', 'Wie verbessere ich mein Krafttraining?', 'Ich will kündigen', 'Schau mal, ob ihr morgen offen habt', 'Wie voll ist es gerade?'];
  ok(ja.every(MD.detect), 'A erkannt: ' + ja.filter((t) => !MD.detect(t)).join(' | '));
  ok(!nein.some(MD.detect), 'A nicht erkannt: ' + nein.filter(MD.detect).join(' | '));
  const histWerte = [{ role: 'user', text: 'Wie sind meine kraftwerte' }, { role: 'assistant', text: 'Das kann ich dir gerade nicht sicher beantworten – ein Kollege schaut hier drauf und meldet sich. 🙌' }];
  ok(MD.folgeWunsch(histWerte, 'Nochmal bitte') && MD.folgeWunsch(histWerte, 'versuch es bitte nochmal') && MD.folgeWunsch(histWerte, 'und jetzt?'), 'A Folgebitte nach Werte-Frage');
  ok(!MD.folgeWunsch([{ role: 'user', text: 'Wann habt ihr offen?' }, { role: 'assistant', text: 'Montag 7–22 Uhr.' }], 'Nochmal bitte'), 'A Folgebitte ohne Werte-Bezug nicht');
  ok(!MD.folgeWunsch(histWerte, 'Nochmal zu meinem Vertrag: wann kann ich kündigen und was kostet das alles?'), 'A lange Nachricht ist keine Folgebitte');
  ok(MD.appVerweis('Deine Kraftwerte findest du in der Technogym-App unter Ergebnisse.') && MD.appVerweis('Den Plan siehst du in der Fit-Inn App.') && MD.appVerweis('Deine Messwerte stehen in der App.'), 'A App-Verweis für Werte erkannt');
  ok(!MD.appVerweis('Die Technogym-App lädst du im Store herunter.') && !MD.appVerweis('Deine Werte: Brustpresse 80 kg.'), 'A kein App-Verweis');
  ok((await MD.zwischenmeldung(MEMBER.id, 'Wie sind meine kraftwerte')) === MD.ZWISCHEN_TEXT, 'A Zwischenmeldung bei kalter Brücke');
  bridgeCache.set(String(MEMBER.id), {});
  ok((await MD.zwischenmeldung(MEMBER.id, 'Wie sind meine kraftwerte')) === null, 'A keine Zwischenmeldung, wenn der Stand schon da ist');
  bridgeCache.clear();
  ok((await MD.zwischenmeldung(MEMBER.id, 'Seit wann bin ich Mitglied?')) === null, 'A keine Zwischenmeldung bei Magicline-Fragen');
  const src = require('fs').readFileSync(path.resolve(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok(/Math\.min\(45000, Number\(o\.timeoutMs\) \|\| Number\(process\.env\.WA_ANSWER_MS\) \|\| 13000\)/.test(src), 'A Coach-Zeitlimit bis 45 s einstellbar');
  process.env.PUBLIC_BASE_URL = 'https://mitglieder.test/';
  ok(WAG.apiBaseFrom({ headers: { host: 'lena-zentrale:8080' } }) === 'https://mitglieder.test' && WAG.apiBaseFrom({ headers: { host: 'x.test' } }) === 'https://x.test' && WAG.apiBaseFrom({ headers: { 'x-forwarded-host': 'wa.fit-inn-trier.de' } }) === 'https://wa.fit-inn-trier.de', 'A interne Basis → öffentliche Mitglieder-API');
  delete process.env.PUBLIC_BASE_URL;
  ok(WAG.apiBaseFrom({ headers: { host: 'lena-zentrale:8080' } }) === 'https://lena-zentrale:8080', 'A ohne PUBLIC_BASE_URL wie bisher');
  ok(/Werkzeuge unten\) – verweise dafür NICHT auf eine App/.test(WAG.buildSys(false, '', '', true, false)) && /Technogym-App \(Pläne, Übungen, Aufzeichnung\)\. Dorthin verweisen/.test(WAG.buildSys(false, '', '', false, false)), 'A Systemtext: mit Werten kein App-Verweis, ohne wie bisher');
  ok(/rufe IMMER zuerst das passende Werkzeug auf/.test(MD.sysLine(false)), 'A Werte-Zeile: immer Werkzeug zuerst');

  // Alter der Tests wird ausgerechnet (18.12.2026 vs. 24.06.2025 = 18 Monate), nicht dem Modell überlassen
  MD.D.now = () => new Date('2026-12-18T20:00:00Z');
  bridgeCache.set(String(MEMBER.id), { ok: true, found: true, werte: { tests: { ergebnisse: [{ name: 'Leg Press', datum: '2025-06-24', ergebnis: '212,92 kg' }], biostrength: [], offen: [] }, koerper: { kategorien: [{ name: 'Körperzusammensetzung', werte: [{ name: 'Gewicht', wert: '80 kg', datum: '2026-11-01' }] }] } } });
  let rt = await MD.run(MEMBER.id, 'fitnesstests', {}, { planOk: true, mdOk: true, kanal: 'test' });
  ok(rt.ok && rt.letzterTest === '24.06.2025' && rt.alterMonate === 18 && rt.ergebnisse[0].alterMonate === 18 && /vom 24\.06\.2025 und 18 Monate alt \(älter als ein Jahr/.test(rt.hinweis) && /aus alterMonate übernehmen/.test(rt.hinweis) && /Testnamen exakt/.test(rt.hinweis), 'A Test-Alter ausgerechnet: ' + rt.hinweis);
  rt = await MD.run(MEMBER.id, 'messwerte', {}, { planOk: true, mdOk: true, health: true, kanal: 'test' });
  ok(rt.ok && rt.alterMonate === 2 && rt.kategorien[0].werte[0].alterMonate === 2 && /vom 01\.11\.2026 und 2 Monate alt\. Das Alter/.test(rt.hinweis) && !/älter als ein Jahr/.test(rt.hinweis), 'A Mess-Alter ausgerechnet: ' + rt.hinweis);
  // 30 Tests: Hinweis steht VOR den Listen und erreicht das Modell ungekürzt
  const viele = []; for (let i = 0; i < 30; i++) viele.push({ test: 'Biostrength Test', bereich: 'Rücken', geraet: 'Vertical Tr. Biostrength ' + i, ergebnis: '73,93 kg', datum: '2025-06-24', bewertung: 'Mittel', durchfuehrung: '32,9 ml/Min./kg · 2,88 l/Min. · 185 S/Min.' });
  bridgeCache.set(String(MEMBER.id), { ok: true, found: true, werte: { tests: { ergebnisse: viele, biostrength: [], offen: [] } } });
  rt = await MD.run(MEMBER.id, 'fitnesstests', {}, { planOk: true, mdOk: true, kanal: 'test' });
  const js = JSON.stringify(rt);
  ok(js.length > 4000 && js.indexOf('"hinweis"') < 300 && Object.keys(rt).slice(0, 3).join() === 'ok,quelle,hinweis', 'A Hinweis steht vor den Listen (' + js.length + ' Zeichen)');
  bridgeCache.clear(); MD.D.now = () => new Date();

  // ════════ B) Echter Verlauf 1 (18.12. 20:07): „Wie sind meine kraftwerte“ – Code gültig, Brücke kalt ════════
  await reset();
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  let out = await inbound('Wie sind meine kraftwerte');
  ok(out.length === 2 && out[0].text === MD.ZWISCHEN_TEXT && out[0].author === 'System', 'B Zwischenmeldung zuerst: ' + JSON.stringify(out.map((s) => s.text.slice(0, 40))));
  ok(/Brustpresse 80 kg/.test(out[1].text) && out[1].author === 'Lena', 'B Werte-Antwort geht raus');
  ok(aiCalls.length === 2 && aiCalls[0].tool_choice && aiCalls[0].tool_choice.type === 'any' && aiCalls[0].tools.indexOf('fitnesstests') >= 0, 'B erster Modellschritt erzwingt ein Werkzeug');
  ok(bridgeCalls === 1 && coachCalls === 0 && conciergeCalls === 0, 'B Brücke 1×, Coach 0×, Concierge 0×');
  ok(stats.indexOf('wa_md_fitnesstests') >= 0, 'B Zugriff gezählt');
  await reset();
  WERTE.tests.ergebnisse = viele;
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Wie sind meine kraftwerte');
  const tr = aiCalls[1] && aiCalls[1].messages && aiCalls[1].messages[2] && aiCalls[1].messages[2].content[0].content;
  ok(typeof tr === 'string' && tr.length > 4000 && /aus alterMonate übernehmen/.test(tr) && /Vertical Tr\. Biostrength 29/.test(tr), 'B langes Werkzeugergebnis: Hinweis + alle 30 Tests kommen beim Modell an (' + (tr && tr.length) + ' Zeichen)');
  WERTE.tests.ergebnisse = [{ name: 'Brustpresse', datum: '2026-11-20', ergebnis: '80 kg', bewertung: 'gut' }, { name: 'Beinpresse', datum: '2026-11-20', ergebnis: '160 kg', bewertung: 'sehr gut' }];

  // ════════ C) Echter Verlauf 2 (20:11): „Schau bitte nochmal nach meinen Kraftwerten.“ nach der Fehlantwort ════════
  await reset({ keepCache: true, messages: [{ from: 'member', text: 'Wie sind meine kraftwerte' }, { from: 'team', text: 'Das kann ich dir gerade nicht sicher beantworten – ein Kollege schaut hier drauf und meldet sich. 🙌' }] });
  concierge = 'Deine Kraftwerte findest du in der Technogym-App unter „Ergebnisse". 💪';   // so antwortete der Concierge am 18.12.
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Schau bitte nochmal nach meinen Kraftwerten.');
  ok(conciergeCalls === 0, 'C Concierge wird gar nicht gefragt');
  ok(out.length === 1 && /Brustpresse 80 kg/.test(out[0].text), 'C Werte-Antwort ohne Zwischenmeldung (Stand schon da): ' + JSON.stringify(out.map((s) => s.text.slice(0, 40))));
  ok(!out.some((s) => /Technogym-App/.test(s.text)) && coachCalls === 0, 'C kein App-Verweis, kein Coach');
  // kurze Folgebitte danach
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Nochmal bitte');
  ok(conciergeCalls === 0 && out.length === 1 && /80 kg/.test(out[0].text), 'C „Nochmal bitte“ nach Werte-Antwort → Werte-Weg');

  // ════════ D) Concierge-Umleitung: nicht erkannte Formulierung, Concierge verweist auf die App ════════
  await reset();
  concierge = 'Ob du stärker geworden bist, siehst du in der Technogym-App unter Ergebnisse.';
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Bin ich eigentlich stärker geworden seit dem Sommer?');
  ok(conciergeCalls === 1 && out.filter((s) => s.author === 'Lena').length === 1 && /80 kg/.test(out[out.length - 1].text) && !out.some((s) => /Technogym-App/.test(s.text)), 'D App-Verweis des Concierge geht nicht raus – Werte-Weg antwortet: ' + JSON.stringify(out.map((s) => s.text.slice(0, 40))));
  ok(stats.indexOf('wa_md_app_reroute') >= 0, 'D Umleitung gezählt');
  await reset();
  concierge = '[[werte]]';
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Hast du da was von mir?');
  ok(!out.some((s) => /\[\[/.test(s.text)) && /80 kg/.test(out[out.length - 1].text), 'D Marker [[werte]] → Werte-Weg, Marker geht nie raus');
  await reset();
  concierge = 'Wir haben montags von 7 bis 22 Uhr geöffnet. 🙂';
  out = await inbound('Wann habt ihr Montag offen?');
  ok(conciergeCalls === 1 && out.length === 1 && out[0].text === concierge && bridgeCalls === 0 && aiCalls.length === 0, 'D Normalfall Öffnungszeiten unverändert über den Concierge');
  await reset();
  concierge = 'Die Technogym-App lädst du dir im App-Store herunter und meldest dich mit deiner E-Mail an.';
  out = await inbound('Wie installiere ich die Technogym-App?');
  ok(out.length === 1 && out[0].text === concierge, 'D App-Hinweis ohne Werte-Bezug bleibt erlaubt');

  // ════════ E) Modell-Aussetzer: einmal nachfassen; zweimal → ehrliche Antwort, nie der Coach ════════
  await reset();
  script = [{ ok: false, error: 'ThrottlingException' }, toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(/80 kg/.test(out[out.length - 1].text) && aiCalls.length === 3 && coachCalls === 0, 'E Drosselung → Nachversuch → Antwort');
  await reset();
  script = [{ ok: false, error: 'ThrottlingException' }, { ok: false, error: 'ThrottlingException' }];
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(out[out.length - 1].text === 'Ich komme gerade nicht an deine Werte. Bitte frag mich in ein paar Minuten noch einmal. 🙏' && coachCalls === 0, 'E zweimal Aussetzer → ehrliche Antwort statt Coach: ' + out[out.length - 1].text);
  ok(!out.some((s) => /nicht sicher beantworten/.test(s.text)) && alerts.length === 0 && !out.some((s) => /erledigt/.test(s.text)), 'E keine „nicht sicher“-Meldung, kein Team-Alarm, kein „erledigt“');
  await reset();
  script = [toolUse('fitnesstests'), { ok: false, error: 'ThrottlingException' }];   // Werkzeug lief, Modell bricht danach ab (18.12. 21:12)
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(out[out.length - 1].text === WAG.MD_NICHT_JETZT && !out.some((s) => /erledigt/.test(s.text)) && coachCalls === 0, 'E Abbruch nach dem Werkzeug: ehrliche Antwort statt „erledigt ✅“');
  await reset();
  script = [say('Deine Kraftwerte findest du in der Technogym-App.')];   // Modell ignoriert den Werkzeug-Zwang (Attrappe)
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(coachCalls === 0 && out.filter((s) => s.author === 'Lena').length === 1, 'E Textantwort ohne Werkzeug bleibt Lenas Antwort, nie der Coach');
  await reset();
  bridgeOk = false;
  script = [toolUse('fitnesstests'), say('Ich komme gerade nicht an deine Werte in MyWellness. Versuch es gleich noch einmal – sonst sieht sie das Team oder du in der Technogym-App.')];
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(/MyWellness/.test(out[out.length - 1].text) && bridgeCalls === 1, 'E Brücke weg: ehrlicher Werkzeug-Hinweis');

  // ════════ F) Code nötig: Werte werden vorgeladen, während das Mitglied den Code eintippt ════════
  await reset({ code: false });
  script = [toolUse('fitnesstests')];
  out = await inbound('Wie sind meine Kraftwerte?');
  ok(out.length >= 1 && /6-stelligen Code/.test(out[out.length - 1].text) && sent_mails.length === 1, 'F Code-Mail statt Daten: ' + JSON.stringify(out.map((s) => s.text.slice(0, 40))));
  await new Promise((r) => setTimeout(r, 80));
  ok(bridgeCalls === 1 && bridgeCache.has(String(MEMBER.id)), 'F Werte im Hintergrund vorgeladen');
  script = [toolUse('fitnesstests'), say(ANTWORT)];
  out = await inbound('123456');
  ok(out.some((s) => /Danke, passt/.test(s.text)) && /80 kg/.test(out[out.length - 1].text) && !out.some((s) => s.text === MD.ZWISCHEN_TEXT) && bridgeCalls === 1, 'F nach dem Code sofort die Werte (ohne zweite Brücken-Anfrage, ohne Zwischenmeldung)');

  // ════════ G) Über-Lena: Regel (f) + Fakt, Verdrahtung ════════
  ok(/\(f\) Eigene Werte/.test(UL.SYSTEM) && UL.URTEIL_TOOL.input_schema.properties.punkt.enum.indexOf('f') >= 0, 'G Regel (f) im Prüfauftrag');
  ok(UL.werteFakt().length === 1 && /liest die EIGENEN Werte/.test(UL.werteFakt()[0]), 'G Werte-Fakt nur mit Schaltern');
  const t = { frage: 'Wie sind meine Kraftwerte?', kanal: 'whatsapp', verlauf: [], belege: [], vorher: [], n: 0 };
  ok(UL.nachricht(t, 'x', [], '-').indexOf(UL.WERTE_FAKT) >= 0, 'G Fakt steht in der Prüfnachricht');
  await reset({ ueberlena: 'an' });
  UL.beginTurn(MEMBER.id, { frage: 'Wie sind meine Kraftwerte?', kanal: 'whatsapp' });
  const FASSUNG = 'Deine Werte kann ich dir hier direkt nennen – schreib mir kurz z. B. „meine Kraftwerte", dann schaue ich in MyWellness nach. 🙂';
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'f', grund: 'Verweis auf die App statt der Werte.', fassung: FASSUNG }];
  await WA.ownerReply(MEMBER.id, 'V1', 'Deine Kraftwerte findest du in der Technogym-App unter Ergebnisse.', 'Lena');
  ok(sent.length === 1 && sent[0].text === FASSUNG && alerts.length === 0, 'G Über-Lena korrigiert Ausweichen auf die App (Punkt f)');
  UL.endTurn(MEMBER.id);
  // 18.12. 20:56: Über-Lena „korrigierte“ Markus' belegte Kraftwerte zum Ausdauertest → belegte Werte werden nie ersetzt
  await reset({ ueberlena: 'an' }); await KV.del(UL.LOG_KEY(UL.berlinTag())).catch(() => {});
  UL.beginTurn(MEMBER.id, { frage: 'Schau bitte nochmal nach meinen Kraftwerten.', kanal: 'whatsapp' });
  const langesErgebnis = { ok: true, quelle: 'MyWellness', hinweis: 'x'.repeat(200), letzterTest: '29.08.2025', ergebnisse: [{ test: 'Fitnesstest', geraet: 'Bike 9000 Excite Live', ergebnis: '32,9 ml/Min./kg', datum: '29.08.2025' }].concat(Array.from({ length: 30 }, (_, i) => ({ test: 'Biostrength Test', geraet: 'Gerät ' + i, ergebnis: (70 + i) + ' kg', datum: '24.06.2025' }))) };
  UL.beleg(MEMBER.id, 'fitnesstests', {}, langesErgebnis);
  ok(UL.turn(MEMBER.id).belege[0].ergebnis.length > 900 && /Gerät 29/.test(UL.turn(MEMBER.id).belege[0].ergebnis), 'G Werte-Beleg nicht mehr auf 900 Zeichen gekürzt');
  const KRAFT = 'Deine letzten Kraftwerte sind vom 24.06.2025 – 18 Monate her. Gerät 0: 70 kg, Gerät 1: 71 kg. Sollen wir einen neuen Test buchen?';
  urteile = [{ ergebnis: 'OK', punkt: '-', grund: 'Werte stehen im Beleg.' }];
  await WA.ownerReply(MEMBER.id, 'V1', KRAFT, 'Lena');
  ok(sent.length === 1 && sent[0].text === KRAFT, 'G belegte Werte-Antwort geht mit OK unverändert raus');
  urteile = [{ ergebnis: 'KORRIGIEREN', punkt: 'c', grund: 'Diagnose.', fassung: 'Deine letzten Kraftwerte sind vom 24.06.2025 – 18 Monate her. Gerät 0: 70 kg, Gerät 1: 71 kg. Besprich die Einordnung gern mit einem Trainer.' }];
  await WA.ownerReply(MEMBER.id, 'V1', KRAFT + ' Das ist krankhaft schwach.', 'Lena');
  ok(sent.length === 2 && /Besprich die Einordnung/.test(sent[1].text) && !/krankhaft/.test(sent[1].text), 'G echte Korrektur greift weiter');
  ok(/Nennt der Entwurf Werte, die im Werkzeug-Beleg stehen, ist \(f\) erfüllt → OK/.test(UL.SYSTEM) && /Der Beleg kann gekürzt sein/.test(UL.SYSTEM), 'G Prüftext: belegte Werte = OK, Lena wählt die Tests');
  UL.endTurn(MEMBER.id);
  process.env.WA_MW_WERTE = '0';
  ok(UL.werteFakt().length === 0, 'G ohne MyWellness-Schalter kein Werte-Fakt');
  process.env.WA_MW_WERTE = '1';

  console.log('wa-kraftwerte-a0462: ' + n + ' ✓');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e && e.stack); process.exit(1); });
