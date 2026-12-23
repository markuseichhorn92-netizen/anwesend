'use strict';
// A-0467 Lena sieht das Große und Ganze (Markus 18.12.2026 ~21:50, Anlass: seine Frage „Was denkst du über meinen Körperfett?
// Was kann ich da machen?“ – Lena nannte nur einen Wert isoliert). Geprüft: Erkennung, Gesamtbild (alle Quellen parallel, mit
// Zeitlimit), Bewertung (Ist gegen Plan, Alter je Wert, Lücken → max. 2 Rückfragen, Ernährung, passende Angebote aus der
// Wissensdatei, nie Kurse), Schutz (erkannt, Einwilligung, Code, Schalter aus = alter Weg) und 5 Beispieldialoge Ende-zu-Ende.
// ALLE Werte sind ausgedacht – keine echten Gesundheitsdaten.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_INDIVIDUELL',
  'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_WARTEN', 'WA_PLAN_SCHUTZ', 'WA_PLAN_ZEIT_FEST', 'FINN_AGENTS',
  'WA_UEBERLENA', 'WA_UEBERLENA_MS', 'WA_UEBERLENA_STICHPROBE', 'WA_KENNENLERNEN', 'WA_PLAN_PROFIL', 'WA_BESCHWERDEN', 'WA_SHOP_EMPFEHLUNG',
  'WA_MD_CODE', 'PUBLIC_BASE_URL', 'MEMBER_API_BASE', 'WA_ANSWER_MS', 'WA_ECHTE_KI', 'WA_GANZHEITLICH', 'WA_GANZHEITLICH_MS'].forEach((k) => { delete process.env[k]; });
process.env.WA_MITGLIEDSDATEN = '1'; process.env.WA_MW_WERTE = '1'; process.env.WA_GANZHEITLICH = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1299000467, firstName: 'Max', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 'test@example.invalid' };
const TEL = '4915100000467';
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: [{ day: 'MONDAY', from: '07:00', to: '22:00' }], closingHours: [] }) });
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
let HEALTH = true;
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: HEALTH }) });
inject('lib/waBetreuung.js', { turn: async () => ({ handled: false }) });
let conciergeCalls = 0;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async () => { conciergeCalls++; return { handled: true, text: 'Concierge-Antwort', agent: 'concierge' }; } });
const AI = require('../lib/ai');
const MD = require('../lib/waMitgliedsdaten');
const GZ = require('../lib/waGanzheitlich');
const WA = require('../lib/waAssistant');
const WAG = require('../lib/waAgent');
const KV = require('../lib/finn/kv');
const MP = require('../lib/memberProfile');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ── Ausgedachte Daten (Fall wie bei Markus nachgestellt: eine frische Gewichtsmessung, Körperfett/Muskelmasse älter, Kraft 18 Monate alt,
//    Plan 3×/Woche, zuletzt etwa 1×/Woche im Studio) ──
const HEUTE = '2026-12-18';
const tage = (liste) => liste.map((d) => ({ in: d + 'T17:00:00Z' }));
const CHECKINS = tage(['2026-12-15', '2026-12-08', '2026-11-30', '2026-11-24', '2026-11-12', '2026-11-05', '2026-11-03', '2026-10-28', '2026-10-21', '2026-10-14', '2026-10-07', '2026-09-30']);
const PLAN = { name: 'Fit-Inn · Abnehmen · Anfänger · 45 Min', zugewiesen: '2026-12-17', gueltigBis: '2027-01-28', ziel: 'Gewichtsreduktion', einheitenProWoche: 3, einheiten: [] };
const WERTE = {
  koerper: { kategorien: [
    { name: 'Körperzusammensetzung', unterkategorie: 'Basis', werte: [
      { name: 'Gewicht', wert: '90 kg', datum: '2026-12-17', bewertung: 'Normal' },
      { name: 'Körperfett', wert: '25 %', datum: '2026-06-01', bewertung: 'Übergewichtig', idealbereich: '10 – 20 %', vorher: { wert: '26 %', datum: '2025-06-24' } },
      { name: 'Muskelmasse', wert: '38 kg', datum: '2026-06-01', bewertung: 'Normal', vorher: { wert: '37 kg', datum: '2025-06-24' } }] },
    { name: 'Herz-Kreislauf', unterkategorie: 'Basis', werte: [{ name: 'Ruhepuls', wert: '64 S/Min.', datum: '2026-06-01' }] }] },
  tests: { ergebnisse: [
    { test: 'Biostrength Test', geraet: 'Leg Press Biostrength', ergebnis: '200 kg', bewertung: 'Mittel', datum: '2025-06-24' },
    { test: 'Aerober Kapazitätstest', geraet: 'Bike', ergebnis: '33 ml/Min./kg', bewertung: 'Unterdurchschnittlich', datum: '2025-08-29' }], offen: [], biostrength: [] },
  ziel: null,
  plan: PLAN,
  einheiten: [{ datum: '2026-12-15', name: 'Einheit 1', minuten: 45, kcal: 300, moves: 500 }],
  rekorde: [],
};
let bridgeCalls = 0; const bridgeCache = new Map(); const laufend = new Map(); let bridgeHang = false;
MD.D.mwWerte = () => ({ on: () => process.env.WA_MW_WERTE === '1', configured: () => true, cached: (ml) => bridgeCache.has(String(ml)),
  werteFor: (p) => { const k = String(p.id); if (bridgeCache.has(k)) return Promise.resolve(bridgeCache.get(k)); if (laufend.has(k)) return laufend.get(k); bridgeCalls++;   // wie lib/mwWerte: laufende Anfrage wird geteilt
    const pr = bridgeHang ? new Promise(() => {}) : new Promise((r) => setTimeout(r, 40)).then(() => { const out = { ok: true, found: true, werte: WERTE }; bridgeCache.set(k, out); laufend.delete(k); return out; });
    laufend.set(k, pr); return pr; }, _reset: () => { bridgeCache.clear(); laufend.clear(); } });
GZ.D.mwWerte = MD.D.mwWerte;
let MODULE = [];
MD.D.ML = () => ({
  customer: { get: async () => ({ ok: true, data: { firstName: MEMBER.firstName, lastName: MEMBER.lastName, dateOfBirth: MEMBER.dateOfBirth, email: MEMBER.email } }) },
  contract: { get: async () => ({ ok: true, data: { rateName: '52 Wochen', startDate: '01.01.2020', endDate: '31.12.2027', contractId: 7, active: true } }) },
  checkins: { recent: async () => ({ ok: true, data: CHECKINS }) },
  appointments: { mine: async () => ({ ok: true, data: [] }) },
  pause: { list: async () => ({ ok: true, data: { current: [], past: [] } }) },
  modules: { list: async () => ({ ok: true, data: { booked: MODULE.map((x) => ({ name: x })) } }) },
  account: { summary: async () => ({ ok: true, data: { available: false } }) },
});
MD.D.mwPlan = () => ({ planFor: async () => ({ ok: true, found: false }) });
MD.D.now = () => new Date(HEUTE + 'T20:00:00Z');
GZ.D.now = MD.D.now;
let PROFIL = {};
GZ.D.profil = () => ({ get: async () => MP.sanitize(PROFIL), toPromptText: MP.toPromptText });

// Modell-Attrappe
let script = []; const aiCalls = [];
AI.hasAI = true;
AI.messagesRaw = async (opts) => {
  aiCalls.push({ tool_choice: opts.tool_choice || null, tools: (opts.tools || []).map((t) => t.name), system: opts.system, messages: opts.messages, maxTokens: opts.maxTokens });
  const r = script.shift(); if (!r) throw new Error('Modell ohne Skript gefragt'); return r;
};
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input: input || {} }] });
let coachCalls = 0;
global.fetch = async (u) => { if (/\/api\/member\/coach$/.test(String(u))) coachCalls++; return { text: async () => JSON.stringify({ ok: true, answer: 'Coach ohne Werkzeuge' }) }; };
const req = { headers: { host: 'lena-zentrale:8080' } };
const V = { id: 'V467', messages: [] };
async function reset(o) {
  o = o || {};
  sent.length = 0; stats.length = 0; aiCalls.length = 0; script = []; conciergeCalls = 0; coachCalls = 0; bridgeCalls = 0; bridgeHang = false;
  if (!o.keepCache) { bridgeCache.clear(); laufend.clear(); MD._reset(); }
  HEALTH = o.health !== false; PROFIL = o.profil || {}; MODULE = o.module || [];
  if (!o.keepFrage) await GZ.vergissFrage(MEMBER.id);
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
// Werkzeugergebnis „gesamtbild“, wie es beim Modell ankommt (letzte Nachricht des zweiten Modellaufrufs)
function bildAusAufruf(i) {
  const c = aiCalls[i]; if (!c) return null;
  const last = c.messages[c.messages.length - 1];
  const tr = last && Array.isArray(last.content) && last.content.find((x) => x.type === 'tool_result');
  try { return JSON.parse(tr.content); } catch (e) { return null; }
}
const namen = (x) => x.angebote.map((a) => a.name).join(' | ');

(async () => {
  // ════════ A) Erkennung ════════
  const ja = [['Was denkst du über meinen Körperfett? Was kann ich da machen?', 'koerper'], ['Wie ist meine Muskelmasse und Kraftwerte', 'koerper'], ['Wie stark bin ich eigentlich?', 'kraft'],
    ['Ich komme seit Wochen nicht weiter, was mache ich falsch?', 'fortschritt'], ['Was soll ich abends essen, wenn ich Muskeln aufbauen will?', 'ernaehrung'], ['Wie kann ich abnehmen?', 'koerper'],
    ['Trainiere ich genug?', 'training'], ['Bin ich auf dem richtigen Weg?', 'fortschritt'], ['Wie ist meine Ausdauer?', 'ausdauer'], ['Hilf mir beim Abnehmen', 'koerper']];
  const nein = ['Wann habt ihr offen?', 'Ich will kündigen', 'Danke!', 'Super, danke 👍', 'Wie hoch ist mein Beitrag?', 'Termin buchen bitte', 'Seit wann bin ich Mitglied?', 'Wie voll ist es gerade?', 'Kraft ist ein Wort'];
  ja.forEach(([t, th]) => ok(GZ.detect(t) === th, 'A erkannt „' + t + '“ → ' + GZ.detect(t) + ' statt ' + th));
  nein.forEach((t) => ok(!GZ.detect(t), 'A nicht erkannt „' + t + '“'));

  // ════════ B) Bewertung (rein) ════════
  const daten = {
    ueberblick: { ok: true, trainingsplan: { vorhanden: true, name: 'P', einheitenProWoche: 3, gueltigBis: '28.01.2027', abgelaufen: false } },
    verlauf: { ok: true, besuche: { letzte4Wochen: 4, vorherige4Wochen: 6, trend: 'weniger als davor', schnittProWoche: 1.6, wochenInFolgeAktuell: 3, letzterBesuch: '15.12.2026' } },
    plan: { ok: true, plan: { name: 'P', einheitenProWoche: 3, gueltigBis: '28.01.2027', abgelaufen: false } },
    tests: { ok: true, letzterTest: '29.08.2025', alterMonate: 16, ergebnisse: [{ test: 'Biostrength Test', geraet: 'Leg Press', ergebnis: '200 kg', datum: '24.06.2025', alterMonate: 18 }, { test: 'Biostrength Test', geraet: 'Leg Press', ergebnis: '180 kg', datum: '24.06.2024', alterMonate: 30 }] },
    einheiten: { ok: true, anzahlEinheiten: 1, letzteEinheit: '15.12.2026', rekorde: [] },
    koerper: { ok: true, kategorien: [{ kategorie: 'Körperzusammensetzung', werte: [{ name: 'Gewicht', wert: '90 kg', datum: '17.12.2026', alterMonate: 0 }, { name: 'Körperfett', wert: '25 %', datum: '01.06.2026', alterMonate: 7, bewertung: 'Übergewichtig' }] }, { kategorie: 'Herz-Kreislauf', werte: [{ name: 'Ruhepuls', wert: '64', datum: '01.06.2026' }] }] },
    vertrag: { ok: true, zusatzmodule: [] },
    profil: MP.sanitize({}),
  };
  let b = GZ.bewerten(daten, 'koerper', HEUTE);
  ok(b.training.istProWoche === 1 && b.training.sollProWoche === 3 && b.training.einordnung === 'deutlich unter dem Plan', 'B Ist 1×/Woche gegen Plan 3× → deutlich unter dem Plan: ' + JSON.stringify(b.training));
  ok(b.koerper.kern.length === 2 && b.koerper.kern.find((v) => v.wert === 'Körperfett').datum === '01.06.2026' && b.koerper.kern.find((v) => v.wert === 'Körperfett').alterMonate === 7, 'B jeder Körperwert mit EIGENEM Datum/Alter');
  ok(b.koerper.weitere.some((v) => v.wert === 'Ruhepuls'), 'B andere Körperwerte stehen auch drin');
  ok(b.tests.tests.length === 1 && b.tests.tests[0].vorher && b.tests.tests[0].vorher.ergebnis === '180 kg', 'B Test mit Vorher-Wert (Verlauf)');
  ok(b.rueckfragen.length === 2 && /wichtigsten/.test(b.rueckfragen[0]) && /Ernährung/.test(b.rueckfragen[1]), 'B Lücken → 2 Rückfragen (Ziel, Ernährung): ' + JSON.stringify(b.rueckfragen));
  ok(/Stoffwechselanalyse/.test(namen(b)) && /Ernährungsplan in der Fit-Inn-App/.test(namen(b)) && b.angebote.length <= 3, 'B Angebote Körperfett: ' + namen(b));
  ok(!/Kurs/i.test(JSON.stringify(b.angebote)) && !/Stoffwechsel-Coaching/.test(namen(b)), 'B keine Kurse, Coaching nicht ohne Anlass');
  ok(b.angebote.every((a) => !a.preis || /^(99 €|199 €|inklusive|kostenlos für Mitglieder|Shakes an der Theke 2,50 €)$/.test(a.preis)), 'B nur Preise aus der Wissensdatei');
  // Ziel + Ernährung bekannt → keine Rückfrage zu beidem; unter dem Plan → Frage nach dem Hindernis
  b = GZ.bewerten(Object.assign({}, daten, { profil: MP.sanitize({ goal: 'Abnehmen', diet: 'alles' }) }), 'koerper', HEUTE);
  ok(b.ziel && b.ziel.quelle === 'Kennenlernen/Profil' && b.rueckfragen.length === 1 && /hält dich/.test(b.rueckfragen[0]), 'B Ziel+Ernährung bekannt → nur Hindernis-Frage: ' + JSON.stringify(b.rueckfragen));
  ok(/Kaloriendefizit/.test(b.ernaehrung.impuls), 'B Ernährungs-Impuls passend zum Ziel Abnehmen');
  ok(/Ziel: Abnehmen/.test(b.profil), 'B Profil aus dem Kennenlernen steht im Gesamtbild');
  // Ernährungsmodul schon gebucht → nicht erneut anbieten
  b = GZ.bewerten(Object.assign({}, daten, { vertrag: { ok: true, zusatzmodule: ['SATISFEAT'] } }), 'ernaehrung', HEUTE);
  ok(b.ernaehrung.ernaehrungsmodulGebucht && !/Ernährungsplan in der Fit-Inn-App/.test(namen(b)), 'B gebuchtes Ernährungsmodul wird nicht nochmal angeboten: ' + namen(b));
  // Kraft-Frage mit altem Test → neuer Test; kein Plan → Plan von Lena
  b = GZ.bewerten(Object.assign({}, daten, { plan: { ok: true, plan: null }, ueberblick: { ok: true, trainingsplan: { vorhanden: false } } }), 'kraft', HEUTE);
  ok(/Neuer Kraft/.test(namen(b)) && /Trainingsplan von Lena/.test(namen(b)), 'B Kraft + alter Test + kein Plan → Test + Plan: ' + namen(b));
  // ohne Einwilligung: Körper nicht geladen, ehrlich markiert
  b = GZ.bewerten(Object.assign({}, daten, { koerper: null }), 'koerper', HEUTE);
  ok(/Einwilligung/.test(b.koerper.status), 'B ohne Einwilligung: Körperwerte nicht geladen');
  // Zeitlimit einer Quelle → nichtAbrufbar
  b = GZ.bewerten(Object.assign({}, daten, { tests: { ok: false, error: 'zeitlimit' } }), 'kraft', HEUTE);
  ok(b.nichtAbrufbar.indexOf('tests (dauerte zu lange)') >= 0 && b.tests.status === 'nicht rechtzeitig geladen', 'B Zeitlimit wird ehrlich gemeldet');
  // Wissensdatei: nie Kurse als Angebot, alle Einträge mit Quelle
  ok(GZ.PORTFOLIO.nichtAngeboten.indexOf('Kurse') >= 0 && !GZ.PORTFOLIO.angebote.some((a) => /kurs/i.test(a.name)) && GZ.PORTFOLIO.angebote.every((a) => a.quelle && a.kurz && a.gruppe), 'B Wissensdatei gepflegt (Quelle je Angebot, keine Kurse)');
  ok(/Kurse, Sauna, Reha-Sport oder Physiotherapie bietest du NIE an/.test(GZ.ANLEITUNG) && /Keine Diagnosen/.test(GZ.ANLEITUNG) && /höchstens 2 dieser Rückfragen/.test(GZ.ANLEITUNG), 'B Anleitung: keine Kurse, keine Diagnosen, max. 2 Rückfragen');

  // ════════ C) Laden: parallel, Zeitlimit, Schutz ════════
  await reset();
  let t0 = Date.now();
  let r = await GZ.run(MEMBER.id, { thema: 'koerper' }, { planOk: true, health: true, phone: TEL, kanal: 'test' });
  ok(r.ok && bridgeCalls === 1 && Date.now() - t0 < 400, 'C alle MyWellness-Quellen teilen EINE Brücken-Anfrage (' + bridgeCalls + '×, ' + (Date.now() - t0) + ' ms)');
  ok(r.training.status === 'ok' && r.plan.vorhanden && r.koerper.status === 'ok' && r.tests.status === 'ok' && r.einheiten && Array.isArray(r.angebote), 'C Gesamtbild vollständig');
  ok(r.koerper.kern.find((v) => v.wert === 'Gewicht').datum === '17.12.2026' && r.koerper.kern.find((v) => v.wert === 'Körperfett').datum === '01.06.2026', 'C Datum je Wert (Gewicht frisch, Körperfett älter)');
  ok(stats.indexOf('wa_gz_bild') >= 0, 'C Zähler');
  await reset(); bridgeHang = true; process.env.WA_GANZHEITLICH_MS = '1000';
  t0 = Date.now();
  r = await GZ.run(MEMBER.id, { thema: 'koerper' }, { planOk: true, health: true, phone: TEL, kanal: 'test' });
  const dauer = Date.now() - t0;
  ok(r.ok && dauer < 1600 && r.training.status === 'ok' && r.nichtAbrufbar.some((x) => /dauerte zu lange/.test(x)), 'C hängende Brücke: Antwort nach Zeitlimit mit Magicline-Daten (' + dauer + ' ms, ' + r.nichtAbrufbar.join(',') + ')');
  delete process.env.WA_GANZHEITLICH_MS; bridgeHang = false;
  await reset({ health: false });
  r = await GZ.run(MEMBER.id, {}, { planOk: true, health: false, phone: TEL, kanal: 'test', frage: 'Wie stark bin ich?' });
  ok(r.ok && /Einwilligung/.test(r.koerper.status) && r.thema === 'kraft', 'C ohne Einwilligung keine Körperwerte, Thema aus der Frage');
  r = await GZ.run(MEMBER.id, {}, { kanal: 'test' });
  ok(r.ok === false && /nicht eindeutig/.test(r.message), 'C nicht erkannt: keine Daten');
  process.env.WA_MD_CODE = '1';
  await reset({ code: false });
  r = await GZ.run(MEMBER.id, {}, { planOk: true, health: true, phone: TEL, kanal: 'whatsapp' });
  ok(r.ok === false && r.codeNoetig && r.fest && r.fest.text, 'C Code fehlt: Code-Schritt zuerst, sonst nichts geladen');
  delete process.env.WA_MD_CODE;
  ok(WAG.activeTools({ planOk: true, health: true }).some((t) => t.name === 'gesamtbild') && !WAG.activeTools({ health: true }).some((t) => t.name === 'gesamtbild'), 'C Werkzeug nur für erkannte Mitglieder');
  ok(/GESAMTBILD/.test(WAG.buildSys(true, '', '', true, false)), 'C Systemtext kennt das Gesamtbild');

  // ════════ D) Fünf Beispieldialoge (Ende-zu-Ende über handleInbound) ════════
  // D1 – Markus' Fall nachgestellt: „Was denkst du über meinen Körperfett? Was kann ich da machen?“
  await reset();
  const ANTWORT1 = 'Dein *Körperfett* lag bei der Messung vom 01.06.2026 bei 25 % – etwas über dem Idealbereich; deine Muskelmasse ist seitdem leicht gestiegen. Dein Plan sieht 3 Einheiten pro Woche vor, zuletzt warst du etwa 1× pro Woche da – da steckt der größte Hebel. Beim Essen hilft ein leichtes Defizit mit Eiweiß zu jeder Mahlzeit. Wenn du magst: Die Stoffwechselanalyse (99 €) zeigt dir genau, wie dein Körper Energie verbrennt. Was ist dir gerade am wichtigsten – eher Fett verlieren oder Muskeln aufbauen?';
  script = [toolUse('gesamtbild', { thema: 'koerper' }), say(ANTWORT1)];
  let out = await inbound('Was denkst du über meinen Körperfett? Was kann ich da machen?');
  ok(out.length === 2 && out[0].text === GZ.ZWISCHEN_TEXT && out[0].author === 'System', 'D1 Zwischenmeldung (Brücke kalt): ' + JSON.stringify(out.map((s) => s.text.slice(0, 50))));
  ok(out[1].text === ANTWORT1 && out[1].author === 'Lena', 'D1 Gesamtbild-Antwort geht raus');
  ok(aiCalls[0].tool_choice && aiCalls[0].tool_choice.name === 'gesamtbild', 'D1 erster Modellschritt MUSS das Gesamtbild laden');
  ok(aiCalls[0].tools.indexOf('plan_send') < 0 && aiCalls[0].tools.indexOf('shop_products') < 0 && aiCalls[0].maxTokens === 900, 'D1 in diesem Zug kein Plan-Anlegen, keine Shop-Produkte');
  let bild = bildAusAufruf(1);
  ok(bild && bild.ok && bild.thema === 'koerper' && bild.training.einordnung === 'deutlich unter dem Plan' && bild.koerper.kern.length >= 3 && bild.tests.tests.length === 2, 'D1 Modell bekommt Körper + Training + Plan + Tests zusammen: ' + JSON.stringify(bild && bild.training));
  ok(/Stoffwechselanalyse/.test(namen(bild)) && bild.rueckfragen.length >= 1 && /Kaloriendefizit|Eiweiß/.test(bild.ernaehrung.impuls), 'D1 Ernährung, Angebote, Rückfragen dabei');
  ok(conciergeCalls === 0 && coachCalls === 0 && bridgeCalls === 1, 'D1 kein Concierge, kein Coach, Brücke 1×');
  ok(await GZ.offeneFrage(MEMBER.id, 'Eher Fett verlieren') === 'koerper', 'D1 Rückfrage gemerkt');

  // D2 – Antwort auf die Rückfrage geht wieder ans Gesamtbild (Stand gemerkt → keine Zwischenmeldung)
  await reset({ keepCache: true, keepFrage: true });
  const ANTWORT2 = 'Alles klar, dann Fokus Fett verlieren 💪 Mit 3 Einheiten pro Woche aus deinem Plan und abends etwas weniger Süßem bist du auf einem guten Weg. Soll ich dir einen Termin für eine neue Körperanalyse vorschlagen?';
  script = [toolUse('gesamtbild', { thema: 'koerper' }), say(ANTWORT2)];
  out = await inbound('Eher Fett verlieren, ich nasche abends oft');
  ok(out.length === 1 && out[0].text === ANTWORT2 && aiCalls[0].tool_choice.name === 'gesamtbild' && bridgeCalls === 0, 'D2 Folgeantwort → Gesamtbild aus dem Speicher, ohne Zwischenmeldung: ' + JSON.stringify(out.map((s) => s.text.slice(0, 40))));
  ok(stats.indexOf('wa_md_failed') < 0, 'D2 kein Fehlschlag');

  // D3 – „Wie stark bin ich eigentlich?“ (Kraft, Test 18 Monate alt, Ziel aus dem Kennenlernen)
  await reset({ keepCache: true, profil: { goal: 'Muskelaufbau', diet: 'alles' } });
  script = [toolUse('gesamtbild', { thema: 'kraft' }), say('Bei deinem letzten Krafttest vom 24.06.2025 hattest du an der Beinpresse 200 kg (Mittel) – das ist 18 Monate her. Magst du einen neuen Test mit Trainer machen?')];
  out = await inbound('Wie stark bin ich eigentlich?');
  bild = bildAusAufruf(1);
  ok(out.length === 1 && bild.thema === 'kraft' && /Neuer Kraft/.test(namen(bild)) && bild.ziel.text === 'Muskelaufbau', 'D3 Kraft: alter Test → neuer Test angeboten, Ziel aus dem Profil: ' + namen(bild));
  ok(/muskelaufbau/.test(bild.lagen.join()) && /Eiweiß über den Tag/.test(bild.ernaehrung.impuls), 'D3 Ernährung zum Ziel Muskelaufbau');

  // D4 – „Ich komme seit Wochen nicht weiter“ ohne Gesundheits-Einwilligung und ohne Plan
  await reset({ health: false });
  WERTE.plan = null;
  script = [toolUse('gesamtbild', { thema: 'fortschritt' }), say('Du warst in den letzten 4 Wochen 4× da … Was hält dich im Moment am ehesten vom Training ab?')];
  out = await inbound('Ich komme seit Wochen nicht weiter, was mache ich falsch?');
  bild = bildAusAufruf(1);
  ok(out.length >= 1 && bild.thema === 'fortschritt' && /Einwilligung/.test(bild.koerper.status) && bild.plan.vorhanden === false && /Trainingsplan von Lena/.test(namen(bild)), 'D4 Fortschritt ohne Einwilligung: keine Körperwerte, Plan angeboten: ' + namen(bild));
  ok(!aiCalls[0].tools.includes('messwerte'), 'D4 ohne Einwilligung kein Körperwerte-Werkzeug');
  WERTE.plan = PLAN;

  // D5 – Ernährung: „Was soll ich abends essen, wenn ich Muskeln aufbauen will?“
  await reset({ keepCache: true });
  script = [toolUse('gesamtbild', { thema: 'ernaehrung' }), say('Abends passt eine eiweißreiche Mahlzeit … Den kostenlosen Ernährungsplan bekommst du in der Fit-Inn-App. Wie isst du denn bisher tagsüber?')];
  out = await inbound('Was soll ich abends essen, wenn ich Muskeln aufbauen will?');
  bild = bildAusAufruf(1);
  ok(out.length === 1 && bild.thema === 'ernaehrung' && /Ernährungsplan in der Fit-Inn-App/.test(namen(bild)), 'D5 Ernährung → Ernährungsmodul angeboten: ' + namen(bild));

  // ════════ E) Abgrenzung: Dank, Produktwunsch, Plan-Wunsch, Schalter aus ════════
  await reset({ keepCache: true });
  await GZ.merkeFrage(MEMBER.id, 'koerper');
  script = [say('Gern geschehen! 😊'), say('Gern geschehen! 😊')];
  out = await inbound('Danke dir!');
  ok(!aiCalls.some((c) => c.tool_choice && c.tool_choice.name === 'gesamtbild') && stats.indexOf('wa_gz_bild') < 0, 'E Dank nach Rückfrage startet kein Gesamtbild');
  await reset({ keepCache: true });
  process.env.WA_SHOP_EMPFEHLUNG = '1';
  script = [toolUse('shop_products', { thema: 'protein' }), say('…')];
  out = await inbound('Welches Protein empfiehlst du mir für den Muskelaufbau?');
  ok(aiCalls[0] && aiCalls[0].tool_choice && aiCalls[0].tool_choice.name === 'shop_products', 'E ausdrücklicher Produktwunsch bleibt bei der Shop-Empfehlung');
  delete process.env.WA_SHOP_EMPFEHLUNG;
  await reset({ keepCache: true });
  script = [toolUse('present_options', { text: 'Welches Ziel?', options: ['Abnehmen', 'Muskelaufbau'] }), say('…')];
  out = await inbound('Erstelle mir einen Trainingsplan zum Abnehmen');
  ok(!aiCalls.some((c) => c.tool_choice && c.tool_choice.name === 'gesamtbild'), 'E Plan-Wunsch bleibt im Plan-Ablauf');
  await reset({ keepCache: true });
  delete process.env.WA_GANZHEITLICH;
  script = [toolUse('messwerte'), say('Dein Körperfett lag zuletzt bei 25 %.')];
  out = await inbound('Was denkst du über meinen Körperfett? Was kann ich da machen?');
  ok(aiCalls[0] && aiCalls[0].tool_choice && aiCalls[0].tool_choice.type === 'any' && aiCalls[0].tools.indexOf('gesamtbild') < 0 && out.length === 1, 'E Schalter aus: alter Werte-Weg unverändert');
  process.env.WA_GANZHEITLICH = '1';

  console.log('wa-ganzheitlich-a0467: ' + n + ' Prüfungen OK');
  process.exit(0);
})().catch((e) => { console.error('FAIL wa-ganzheitlich-a0467:', e && e.message); process.exit(1); });
