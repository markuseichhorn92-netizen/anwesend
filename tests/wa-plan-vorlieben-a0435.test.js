'use strict';
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0435 (Markus 18.12.2026): Bei Wunsch nach einem eigenen Plan fragt Lena nach Vorlieben – Erfahrung (falls unbekannt),
// Trainingsart (Freihanteln/Geräte/Gemischt), Cardio-Gerät (nur Studio-Geräte mit MyWellness-Baustein + „Kein Cardio") –
// höchstens drei Schritte mit Knöpfen, freie Texte werden verstanden, Antworten landen im Profil und in der Plan-Identität.
// Schalter WA_PLAN_VORLIEBEN=1 (zusammen mit WA_PLAN_INDIVIDUELL), Standard aus.
process.env.MAGICLINE_MODE = 'mock';
for (const k of ['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'WA_PLAN_WARTEN']) delete process.env[k];
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1219792680, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async (k, max) => { const [n] = await MR.store.redisPipeline([['INCR', 'mrl:' + k]]); return Number(n) <= max; },
  createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true, channel: 'whatsapp' }) });
inject('lib/waAssistant.js', { ownerReply: async () => ({ ok: true }) });

const AI = require('../lib/ai');
const MW = require('../lib/data/mw-uebungen.json');
const PI = require('../lib/planIndividuell');
const PV = require('../lib/planVorlieben');
const PK = require('../lib/planKatalog');
const PF = require('../lib/waPlanFlow');
const P = require('../lib/memberProfile');
const WI = require('../lib/waPlanIntent');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };

let katalog = []; const calls = { anlegen: [] }; let nr = 0;
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-katalog$/.test(u)) return { status: 200, json: async () => ({ ok: true, plaene: katalog }) };
  if (/mw-anlegen$/.test(u)) {
    const b = JSON.parse(o.body); calls.anlegen.push(b);
    const da = katalog.find((e) => e.schluessel === b.schluessel);
    if (da) return { status: 200, json: async () => ({ ok: true, neu: false, eintrag: da }) };
    const e = { schluessel: b.schluessel, name: b.name, prog: '0a0b0c0d-1111-4222-8333-' + String(444455556600 + (++nr)), plan: 'p' + nr, ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-18T17:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  throw new Error('unerwartet ' + u);
};
const reset = async () => {
  katalog = []; calls.anlegen.length = 0; stats.length = 0; PK._leeren();
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planbau:' + MEMBER.id], ['DEL', 'tp:lena:katalog'], ['DEL', P.MKEY(MEMBER.id)], ['DEL', PV.KEY(MEMBER.id)]]);
};
const titles = (c) => c.buttons.options.map((o) => o.title);
const OPTS = { planOk: true, vorgangId: 'V1' };
// Dialog wie im Webhook: Modell ruft plan_custom (execInfoTool), Folgeantworten laufen über tryAction (ohne Modell)
function dialog() {
  const history = [];
  AI.hasAI = true; AI.messagesRaw = async () => { throw new Error('Modell darf für Vorlieben-Antworten nicht gefragt werden'); };
  return {
    history,
    async tool(input) { const out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', input, OPTS); if (out.choice) history.push({ role: 'assistant', text: out.choice.text }); return out; },
    async say(text) {
      const r = await WAG.tryAction({ req, memberId: MEMBER.id, question: text, history: history.concat([{ role: 'user', text }]), health: false, vorgangId: 'V1', planOk: true });
      history.push({ role: 'user', text }); if (r && r.text) history.push({ role: 'assistant', text: r.text });
      return r;
    },
  };
}

(async () => {
  // ── 1. Cardio-Geräte: nur Studio-Geräte mit MyWellness-Baustein ──
  const studio = ['run', 'bike', 'recline', 'vario', 'skillrow', 'climb', 'skillup'];   // Markus 21.11.2026 (fitinn-studio-facts)
  ok(PI.CARDIO.every((k) => studio.indexOf(k) >= 0 && MW['c_' + k] && MW['c_' + k].physicalActivityId), 'jedes angebotene Cardio-Gerät gibt es im Studio und als MyWellness-Baustein');
  ok(studio.every((k) => PI.CARDIO.indexOf(k) >= 0), 'alle 7 Studio-Geräte haben einen Baustein und werden angeboten');
  ok(titles(PV.frage('cardio', {})).join('|') === 'Laufband|Fahrrad|Liegerad|Crosstrainer|Rudergerät|Climb (Stufen)|Skill Up|Kein Cardio', 'Cardio-Knöpfe: 7 Geräte + „Kein Cardio"');
  ok(titles(PV.frage('cardio', {})).every((t) => t.length <= 20), 'Knopf-Titel ≤ 20 Zeichen');

  // ── 2. Freie Texte verstehen ──
  const p = (t, f) => PV.parse(t, f);
  ok(p('Lieber Hanteln').art === 'freihantel' && p('Kurzhanteln').art === 'freihantel' && p('freie Gewichte').art === 'freihantel', 'Freihantel-Varianten');
  ok(p('an den Maschinen').art === 'geraete' && p('Geräte').art === 'geraete', 'Geräte-Varianten');
  ok(p('beides').art === 'standard' && p('Hanteln und Geräte').art === 'standard' && p('egal', 'art').art === 'standard', 'Gemischt-Varianten (auch „egal")');
  ok(p('nur Langhantel').art === 'langhantel', 'nur Langhantel bleibt eigener Wunsch');
  ok(p('Laufband').cardio === 'run' && p('ich laufe gern').cardio === 'run' && p('Liegerad').cardio === 'recline' && p('Fahrrad').cardio === 'bike' && p('Ergometer').cardio === 'bike', 'Cardio: Laufband/Liegerad/Rad');
  ok(p('Crosstrainer').cardio === 'vario' && p('Rudern').cardio === 'skillrow' && p('Treppe').cardio === 'climb' && p('Skill Up').cardio === 'skillup', 'Cardio: Crosstrainer/Ruder/Climb/Skill Up');
  ok(p('kein Cardio').cardio === 'kein' && p('ohne Ausdauer').cardio === 'kein' && p('egal', 'cardio').cardio === 'bike', 'Kein Cardio / egal = Fahrrad');
  ok(p('3', 'cardio').cardio === 'recline' && p('1', 'art').art === 'freihantel' && p('2', 'niveau').niveau === 'f', 'Nummern-Antworten je Frage');
  ok(p('Anfänger').niveau === 'a' && p('bin neu im Studio').niveau === 'a' && p('seit 2 Jahren').niveau === 'f' && p('seit 6 Jahren').niveau === 'p' && p('seit 2 Monaten').niveau === 'a', 'Erfahrung aus Text');
  const viel = p('Am liebsten Hanteln, Cardio aufs Laufband, trainiere seit 3 Jahren');
  ok(viel.art === 'freihantel' && viel.cardio === 'run' && viel.niveau === 'f', 'mehrere Angaben in einer Nachricht');
  ok(PV.route([{ role: 'assistant', text: PV.frage('cardio', {}).text }], 'Was ist Skill Up?') === null, 'Rückfrage mit „?" → normal beantworten');
  ok(PV.route([{ role: 'assistant', text: 'Hallo' }], 'Laufband') === null, 'ohne unsere Frage keine Vorlieben-Antwort');

  // ── 3. Schalter aus: Ablauf wie A-0433 ──
  process.env.WA_PLAN_INDIVIDUELL = 'direkt';
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  await reset();
  ok(!PV.on(), 'ohne WA_PLAN_VORLIEBEN aus');
  let out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'abnehmen', niveau: 'f', minuten: 45, geraete: 'geraete', beschwerden: false }, OPTS);
  ok(out.ok && out.indiv && !out.frage && calls.anlegen.length === 1, 'Schalter aus → sofort gebaut wie bisher, keine Frage');
  ok(WAG.activeTools({}).find((t) => t.name === 'plan_custom').input_schema.required.indexOf('niveau') >= 0, 'Schalter aus → altes Schema (niveau Pflicht)');

  process.env.WA_PLAN_VORLIEBEN = '1';
  ok(PV.on(), 'Schalter an');
  const pc = WAG.activeTools({}).find((t) => t.name === 'plan_custom');
  ok(pc.input_schema.required.indexOf('niveau') < 0 && pc.input_schema.properties.cardio.enum.indexOf('kein') >= 0 && pc.input_schema.properties.geraete.enum.indexOf('freihantel') >= 0, 'Schema: niveau optional, cardio + freihantel');
  ok(/fragt das Werkzeug selbst mit Knöpfen/.test(WAG.buildSys(false, '', null)), 'Systemregel: Vorlieben fragt das Werkzeug');

  // ── 4. Kunde 1 (Fortgeschritten laut Modell, keine Vorlieben bekannt): 2 Fragen → Plan ──
  await reset();
  let d = dialog();
  out = await d.tool({ ziel: 'muskelaufbau', niveau: 'f', minuten: 60, beschwerden: false });
  ok(out.ok && out.frage && out.choice.text.indexOf(PV.ART_MARK) >= 0 && titles(out.choice).join('|') === 'Freihanteln|Geräte|Gemischt', 'Frage 1: Trainingsart (Niveau schon bekannt)');
  ok(calls.anlegen.length === 0, 'vor den Antworten wird nichts angelegt');
  ok(WI.inFlow(d.history, 'Freihanteln') && WI.wanted(d.history, 'Ich mag am liebsten Kurz- und Langhanteln, an Geräten bin ich nicht so gern, wirklich'), 'Antworten (auch lange) gelten als Plan-Gespräch');
  let r = await d.say('Freihanteln');
  ok(r.handled && r.text.indexOf(PV.CARDIO_MARK) >= 0 && r.buttons.options.length === 8, 'Frage 2: Cardio-Gerät (Liste)');
  r = await d.say('Laufband');
  ok(r.handled && r.buttons && r.text.indexOf(PF.CONFIRM_MARK) === 0, 'danach Vorschlag mit Ja-Knopf');
  ok(calls.anlegen.length === 1 && / · Freihantel, Cardio Laufband · 60 Min$/.test(calls.anlegen[0].name), 'Name enthält Vorlieben: ' + calls.anlegen[0].name);
  ok(/Gebaut nach deinen Vorlieben: Freihanteln · Cardio: Laufband/.test(r.text), 'Vorschlag nennt die Vorlieben');
  const ids = calls.anlegen[0].body.workoutSessions[0].physicalActivities.map((x) => x.physicalActivityId);
  ok(ids[0] === MW.c_run.physicalActivityId && ids.indexOf(MW.c_bike.physicalActivityId) < 0, 'Aufwärmen + Cardio auf dem Laufband, kein Fahrrad');
  ok(ids.some((id) => id === MW.l_squat.physicalActivityId) && ids.some((id) => id === MW.k_row.physicalActivityId) && !ids.some((id) => id === MW.b_chest.physicalActivityId), 'Übungen: Lang- + Kurzhantel, keine Biostrength-Geräte');
  let prof = await P.get(MEMBER.id);
  ok(prof.planArt === 'freihantel' && prof.planCardio === 'run', 'Vorlieben im Profil gespeichert');
  ok(!(await PV.ladeOffen(MEMBER.id)), 'offener Wunsch nach dem Bauen gelöscht');

  // gleiche Vorlieben nochmal → aus Profil, keine Frage, gleicher Plan (keine Doppelten)
  d = dialog();
  out = await d.tool({ ziel: 'muskelaufbau', niveau: 'f', minuten: 60, beschwerden: false });
  ok(out.ok && !out.frage && out.indiv && !out.neu && katalog.length === 1, 'Vorlieben aus Profil → keine Frage, gleicher Plan wiederverwendet');
  // anderes Cardio-Gerät → anderer Plan (Vorlieben gehören zur Plan-Identität)
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'muskelaufbau', niveau: 'f', minuten: 60, cardio: 'skillrow', beschwerden: false }, OPTS);
  const letzter = calls.anlegen[calls.anlegen.length - 1];
  ok(out.ok && out.neu && katalog.length === 2 && letzter.schluessel !== calls.anlegen[0].schluessel && /Cardio Rudergerät/.test(letzter.name), 'anderes Cardio-Gerät → eigener Plan mit eigenem Schlüssel');
  prof = await P.get(MEMBER.id);
  ok(prof.planCardio === 'skillrow', 'neue Angabe überschreibt Profil');

  // ── 5. Kunde 2 (Erfahrung unbekannt, Anfänger, will Hanteln): 3 Schritte + Umlenkung ──
  await reset();
  d = dialog();
  out = await d.tool({ ziel: 'abnehmen', minuten: 45, beschwerden: false });
  ok(out.frage && out.choice.text.indexOf(PV.NIV_MARK) >= 0 && titles(out.choice).join('|') === 'Anfänger|Fortgeschritten|Profi', 'Frage 1: Erfahrung (unbekannt)');
  r = await d.say('Anfänger');
  ok(r.text.indexOf(PV.ART_MARK) >= 0 && titles(r).join('|') === 'Geräte|Gemischt' && /Biostrength/.test(r.text), 'Anfänger: nur Geräte/Gemischt angeboten');
  r = await d.say('lieber Hanteln');
  ok(r.text.indexOf(PV.ANFAENGER_TEXT) === 0 && r.text.indexOf(PV.CARDIO_MARK) >= 0, 'Anfänger + Hanteln → Erklärung, umgelenkt auf „Gemischt", weiter mit Cardio (Sicherheitsregel, keine 4. Frage)');
  r = await d.say('Crosstrainer');
  ok(r.text.indexOf(PF.CONFIRM_MARK) === 0 && calls.anlegen.length === 1 && /Abnehmen · Anfänger · Cardio Crosstrainer · 45 Min$/.test(calls.anlegen[0].name), 'Anfänger-Plan gemischt mit Crosstrainer: ' + (calls.anlegen[0] || {}).name);
  const arten = new Set(calls.anlegen[0].body.workoutSessions[0].physicalActivities.map((x) => x.physicalActivityId));
  ok(!Object.keys(MW).some((k) => /^(l_|k_|a_)/.test(k) && arten.has(MW[k].physicalActivityId)), 'Anfänger: keine Lang-/Kurzhantel-, keine Artis-Übung');
  prof = await P.get(MEMBER.id);
  ok(prof.exp === 'einsteiger' && prof.planArt === 'standard' && prof.planCardio === 'vario', 'Erfahrung + Vorlieben im Profil');

  // ── 6. Kunde 3 (Profi, schreibt alles frei in eine Nachricht, will kein Cardio) ──
  await reset();
  d = dialog();
  out = await d.tool({ ziel: 'muskelaufbau', minuten: 60, split: 'ober-unter', tage: 4, beschwerden: false });
  ok(out.frage && out.choice.text.indexOf(PV.NIV_MARK) >= 0, 'Frage 1: Erfahrung');
  r = await d.say('Trainiere seit 8 Jahren, nur freie Gewichte, Cardio brauch ich nicht');
  ok(r.text.indexOf(PF.CONFIRM_MARK) === 0 && calls.anlegen.length === 1, 'eine freie Antwort beantwortet alle drei → sofort Plan');
  ok(/Profi · Freihantel, Ober-\/Unterkörper-Split, Nur Kraft · 60 Min$/.test(calls.anlegen[0].name) && calls.anlegen[0].body.workoutSessions.length === 2, 'Split ohne Cardio: ' + calls.anlegen[0].name);
  ok(/ohne Cardio-Teil/.test(r.text), 'Vorschlag nennt „ohne Cardio-Teil"');
  ok(p('Cardio mach ich draußen – brauch ich hier keins').cardio === 'kein' && p('brauch ich nicht', 'cardio').cardio === 'kein', 'frei formuliertes „kein Cardio"');
  // Modell gibt „Freihantel" für einen Anfänger mit → umgelenkt, Hinweis im Vorschlag
  await reset();
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'fit', niveau: 'a', minuten: 45, geraete: 'freihantel', cardio: 'bike', beschwerden: false }, OPTS);
  ok(out.ok && !out.frage && out.prog && out.choice.text.indexOf(PV.ANFAENGER_TEXT) >= 0, 'Anfänger + Freihantel vom Modell → Gemischt mit Erklärung im Vorschlag');

  // ── 7. Gemischt + Fahrrad = Katalog-Plan, nichts Neues ──
  await reset();
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'fit', niveau: 'p', minuten: 45, geraete: 'gemischt', cardio: 'bike', beschwerden: false }, OPTS);
  ok(out.ok && !out.frage && calls.anlegen.length === 0 && out.prog, 'Gemischt + Fahrrad → vorhandener Katalog-Plan, nichts angelegt');
  // Gemischt + Split zum Abnehmen gibt es im Katalog nicht → wird gebaut statt abgelehnt
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'abnehmen', niveau: 'f', minuten: 45, split: 'ober-unter', tage: 4, geraete: 'gemischt', cardio: 'bike', beschwerden: false }, OPTS);
  ok(out.ok && calls.anlegen.length === 1, 'Kombination ohne Katalog-Gegenstück wird gebaut');

  // ── 8. Nicht verstanden: einmal nachfragen, beim zweiten Mal übernimmt das Modell ──
  await reset();
  d = dialog();
  await d.tool({ ziel: 'fit', niveau: 'f', minuten: 45, geraete: 'geraete', beschwerden: false });
  r = await d.say('hmm weiß nicht so recht');
  ok(/^Das habe ich nicht ganz verstanden/.test(r.text) && r.text.indexOf(PV.CARDIO_MARK) >= 0, 'unverständlich → gleiche Frage nochmal');
  ok(PV.route(d.history, 'blau') && (await PV.answer(MEMBER.id, PV.route(d.history, 'blau'))) === null, 'zweites Mal unverständlich → Modell übernimmt (keine Schleife)');

  // ── 9. Beschwerden: keine Vorlieben-Fragen, Trainer übernimmt ──
  await reset();
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'fit', minuten: 45, beschwerden: true }, OPTS);
  ok(!out.frage && calls.anlegen.length === 0, 'Beschwerden → keine Vorlieben-Frage, kein Plan');

  // ── 10. Höchstens 3 Frage-Schritte in jedem Fall ──
  let maxSchritte = 0;
  for (const niv of [null, 'a', 'f', 'p']) for (const art of [null, 'freihantel', 'geraete']) for (const card of [null, 'run', 'kein']) {
    const w = PV.mitProfil(PV.ausInput({ ziel: 'fit', minuten: 45, niveau: niv, geraete: art, cardio: card }), {});
    maxSchritte = Math.max(maxSchritte, PV.fehlt(w).length);
  }
  ok(maxSchritte === 3, 'höchstens drei Frage-Schritte');
  ok(P.sanitize({ planArt: 'freihantel', planCardio: 'run' }).planCardio === 'run' && P.sanitize({ planArt: 'quatsch', planCardio: 'mond' }).planArt === '' && P.sanitize({ planCardio: 'mond' }).planCardio === '', 'Profil nimmt nur bekannte Werte');
  ok(/Trainingsvorlieben: Freihanteln, Cardio am liebsten Laufband/.test(P.toPromptText(P.sanitize({ planArt: 'freihantel', planCardio: 'run' }))), 'Profil-Kontext nennt Vorlieben');

  // ── 10b. Profil kennt Ziel/Niveau/Zeit („Passt so"), Mitglied wollte aber einen EIGENEN Plan → Vorlieben statt Katalog ──
  process.env.WA_PLAN_PROFIL = '1';
  await reset();
  await MR.store.redisPipeline([['SET', P.MKEY(MEMBER.id), JSON.stringify({ planZiel: 'abnehmen', goal: 'Abnehmen', exp: 'gelegentlich', planMin: 45 })]]);
  d = dialog();
  d.history.push({ role: 'user', text: 'Ich hätte gern einen individuellen Trainingsplan' }, { role: 'assistant', text: 'Das weiß ich schon von dir:\nZiel Abnehmen · Fortgeschritten · 45 Min pro Training\n\nStimmt das noch?' });
  r = await d.say('Passt so');
  ok(r.handled && r.text.indexOf(PV.ART_MARK) >= 0 && calls.anlegen.length === 0, '„Passt so" + Wunsch nach eigenem Plan → Vorlieben-Frage statt fertigem Plan');
  r = await d.say('Was ist der Unterschied?');
  ok(r.handled === false || (r.text && r.text.indexOf('Mein Vorschlag') < 0), 'Rückfrage mitten im Vorlieben-Dialog → kein Plan ohne Antwort');
  r = await d.say('Geräte');
  ok(r.text.indexOf(PV.CARDIO_MARK) >= 0, 'nach der Rückfrage geht es mit Cardio weiter');
  delete process.env.WA_PLAN_PROFIL;

  // ── 11. Alle Kombinationen ab Fortgeschritten bestehen die Plan-Regeln ──
  let alle = 0, gut = 0; const schl = new Set();
  for (const g of ['freihantel', 'geraete', 'standard']) for (const c of PI.CARDIO.concat(['kein'])) for (const z of ['muskelaufbau', 'abnehmen', 'fit', 'ruecken']) for (const nv of ['f', 'p']) for (const m of [30, 45, 60]) {
    const x = PI.erstellen({ ziel: z, niveau: nv, minuten: m, geraete: g, cardio: c, katalogFehlt: true }); alle++; if (x.ok) { gut++; schl.add(x.schluessel); }
  }
  ok(alle === gut, 'alle Vorlieben-Kombinationen (Ganzkörper) bauen sauber: ' + gut + '/' + alle);
  let anf = 0;
  for (const g of ['geraete', 'standard']) for (const c of PI.CARDIO) for (const z of ['muskelaufbau', 'abnehmen', 'fit', 'ruecken']) for (const m of [30, 45, 60]) if (PI.erstellen({ ziel: z, niveau: 'a', minuten: m, geraete: g, cardio: c, katalogFehlt: true }).ok) anf++;
  ok(anf === 2 * PI.CARDIO.length * 4 * 3, 'Anfänger: Geräte/Gemischt mit jedem Cardio-Gerät baubar');

  console.log('wa-plan-vorlieben-a0435: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
