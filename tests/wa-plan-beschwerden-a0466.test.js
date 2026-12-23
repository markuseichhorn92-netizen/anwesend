'use strict';
process.env.WA_PLAN_DIREKT = '0';   // alter Ablauf (Ja-Knopf) – der fertige Plan kommt als Vorschlag mit Knöpfen
// A-0466 (Markus 18.12.2026): Bei Beschwerden bietet Lena den Plan mit Hinweis an (keine ärztliche Betreuung, ersetzt keinen
// Trainer, keine Garantie), baut ihn erst nach ausdrücklichem Ja – schonend (nur geführte Geräte, Stelle entlastet) – und
// wiederholt beim fertigen Plan den Hinweis kurz mit Trainer-Termin als Zusatz. Schalter WA_PLAN_BESCHWERDEN=1, Standard AUS.
process.env.MAGICLINE_MODE = 'mock';
for (const k of ['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'WA_PLAN_WARTEN', 'WA_PLAN_BESCHWERDEN', 'WA_ECHTE_KI', 'WA_BESCHWERDEN']) delete process.env[k];
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217000466, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async (k, max) => { const [n] = await MR.store.redisPipeline([['INCR', 'mrl:' + k]]); return Number(n) <= max; },
  createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notizen = [];
inject('lib/inbox.js', { addNote: async (m, v, n) => { notizen.push(n.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true, channel: 'whatsapp' }) });
inject('lib/waAssistant.js', { ownerReply: async () => ({ ok: true }) });

const AI = require('../lib/ai');
const PI = require('../lib/planIndividuell');
const PK = require('../lib/planKatalog');
const P = require('../lib/memberProfile');
const PV = require('../lib/planVorlieben');
const PB = require('../lib/waPlanBeschwerden');
const V = require('../lib/waVerstehen');
const UL = require('../lib/ueberLena');
const KL = require('../lib/waKennenlernen');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };

let katalog = []; const anlegen = []; let nr = 0;
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-katalog$/.test(u)) return { status: 200, json: async () => ({ ok: true, plaene: katalog }) };
  if (/mw-anlegen$/.test(u)) {
    const b = JSON.parse(o.body); anlegen.push(b);
    const e = { schluessel: b.schluessel, name: b.name, prog: '0a0b0c0d-1111-4222-8333-' + String(444455556600 + (++nr)), plan: 'p' + nr, ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-18T21:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  throw new Error('unerwartet ' + u);
};
const reset = async () => {
  katalog = []; anlegen.length = 0; stats.length = 0; notizen.length = 0; PK._leeren();
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planbau:' + MEMBER.id], ['DEL', 'tp:lena:katalog'], ['DEL', P.MKEY(MEMBER.id)], ['DEL', PV.KEY(MEMBER.id)], ['DEL', PB.KEY(MEMBER.id)], ['DEL', 'tph:' + MEMBER.id]]);
};
const OPTS = { planOk: true, vorgangId: 'V1', health: true };
function dialog(health) {
  const history = [];
  AI.hasAI = true; AI.messagesRaw = async () => { throw new Error('Modell darf hier nicht gefragt werden'); };
  return {
    history,
    async tool(input) {
      const out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', input, Object.assign({}, OPTS, { health: health !== false }));
      const t = (out.fest && out.fest.text) || (out.choice && out.choice.text) || out.antwortText; if (t) history.push({ role: 'assistant', text: t });
      return out;
    },
    async say(text) {
      const r = await WAG.tryAction({ req, memberId: MEMBER.id, question: text, history: history.concat([{ role: 'user', text }]), health: health !== false, vorgangId: 'V1', planOk: true });
      history.push({ role: 'user', text }); if (r && r.text) history.push({ role: 'assistant', text: r.text });
      return r;
    },
  };
}
// Mariams Angaben vom 18.12. (Muskelaufbau, etwas Erfahrung, 1–2 h, Split, freie Gewichte + Geräte oben, Bandscheibe LWS)
const MARIAM = { ziel: 'muskelaufbau', niveau: 'f', minuten: 60, tage: 4, split: 'ober-unter', geraete: 'freihantel', cardio: 'bike', beschwerden: true, bereich: 'ruecken' };

(async () => {
  process.env.WA_PLAN_INDIVIDUELL = 'direkt';
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  process.env.MW_BAU_URL = 'https://bridge.example.invalid/intern-api/mw-anlegen'; process.env.MW_KATALOG_URL = 'https://bridge.example.invalid/intern-api/mw-katalog';
  process.env.WA_PLAN_VORLIEBEN = '1';

  // ── 1. Schalter AUS: altes Verhalten (Übergabe an Trainer) ──
  await reset();
  { const d = dialog(); const out = await d.tool(MARIAM);
    ok(out.uebergabe === true && /baue ich keinen Plan automatisch/.test(out.antwortText), 'Schalter aus: Übergabe wie bisher');
    ok(anlegen.length === 0, 'Schalter aus: kein Plan gebaut'); }

  process.env.WA_PLAN_BESCHWERDEN = '1';
  ok(PB.on(), 'Schalter an');

  // ── 2. Angebot mit Hinweis statt Ablehnung ──
  await reset();
  const d = dialog();
  const a = await d.tool(MARIAM);
  ok(a.ok && a.frage && a.angebot && a.fest, 'Beschwerden → Angebot (fester Text)');
  const t = a.fest.text;
  ok(/trotzdem gern einen Trainingsplan erstellen/.test(t) && /deinen Rücken/.test(t), 'bietet den Plan an und nennt die Stelle grob');
  ok(/keine ärztliche Betreuung/.test(t) && /ersetzt keinen Trainer/.test(t) && /Garantie/.test(t), 'Hinweis: keine ärztliche Betreuung, ersetzt keinen Trainer, keine Garantie');
  ok(!/baue ich keinen Plan|Ich gebe es ans Team/.test(t), 'keine Ablehnung, kein „ans Team“');
  ok(a.fest.buttons.options.map((o) => o.title).join('|') === 'Ja, Plan erstellen|Lieber mit Trainer|Nein, danke', 'drei Knöpfe');
  ok(a.fest.buttons.options.every((o) => o.title.length <= 20), 'Knopf-Titel ≤ 20 Zeichen');
  ok(anlegen.length === 0, 'vor dem Ja wird nichts gebaut');
  const st = await PB.lade(MEMBER.id);
  ok(st && st.stufe === 'angebot' && st.bereich === 'ruecken' && st.input.beschwerden === undefined && st.input.bereich === undefined, 'gemerkt nur grober Bereich + Plan-Angaben, keine Beschwerde-Details');
  ok(!notizen.some((x) => /kein Automatik-Plan/.test(x)), 'keine Übergabe-Notiz ans Team');

  // ── 3. Ja → schonender Plan, Hinweis kurz, Trainer als Zusatz ──
  const r = await d.say('Ja, Plan erstellen');
  ok(r && r.handled && r.fest === 'plan', 'Ja → fester Plan-Schritt (Über-Lena stoppt feste Texte nicht)');
  ok(anlegen.length === 1, 'genau ein Plan gebaut');
  const b = anlegen[0];
  ok(/Rückenschonend/.test(b.name) && /Nur Geräte/.test(b.name), 'Planname: Nur Geräte, Rückenschonend (' + b.name + ')');
  const ids = new Set(b.body.workoutSessions.flatMap((s) => s.physicalActivities.map((x) => x.physicalActivityId)));
  const MW = require('../lib/data/mw-uebungen.json');
  for (const k of PB.MEIDEN.ruecken) ok(!ids.has(MW[k].physicalActivityId), 'Rücken: ' + k + ' nicht im Plan');
  ok(!Object.keys(PI.LANGHANTEL).some((k) => MW[k] && ids.has(MW[k].physicalActivityId)), 'keine Langhantel trotz Freihantel-Wunsch');
  ok(b.body.workoutSessions.every((s) => s.physicalActivities.filter((x) => x.notes && /schmerzfrei/.test(x.notes)).length >= 3), 'Übungen mit Hinweis „nur schmerzfrei“');
  ok(/keine ärztliche Betreuung/.test(r.text) && /ersetzt keinen Trainer/.test(r.text) && /Garantie/.test(r.text), 'fertiger Plan: Hinweis wiederholt');
  ok(/Termin Trainingsplanung/.test(r.text), 'fertiger Plan: Trainer-Termin als Zusatz');
  ok(/geführte Geräte/.test(r.text), 'erklärt kurz, warum nur geführte Geräte');
  ok(r.buttons && r.buttons.options.length >= 1, 'Plan-Vorschlag mit Knöpfen (Eintragen)');
  ok(!(await PB.lade(MEMBER.id)), 'danach nichts mehr gemerkt');
  ok(stats.indexOf('wa_plan_bs_ja') >= 0 && stats.indexOf('wa_plan_bs_fertig') >= 0, 'Zähler ja/fertig');

  // ── 4. Nein → freundlich, nichts gebaut ──
  await reset();
  { const d2 = dialog(); await d2.tool(MARIAM); const r2 = await d2.say('nö');
    ok(r2.text === PB.TXT.nein && anlegen.length === 0 && !(await PB.lade(MEMBER.id)), 'Nein → nichts gebaut, nichts gemerkt'); }

  // ── 5. Lieber mit Trainer → Team-Notiz, Termin-Hinweis ──
  await reset();
  { const d3 = dialog(); await d3.tool(MARIAM); const r3 = await d3.say('lieber persönlich mit einem Trainer');
    ok(r3.text === PB.TXT.trainer && anlegen.length === 0, 'Trainer-Wunsch → Termin-Hinweis');
    ok(notizen.some((x) => /persönlich melden/.test(x)), 'Team bekommt Notiz'); }

  // ── 6. Unklar → einmal nachfragen ──
  await reset();
  { const d4 = dialog(); await d4.tool(MARIAM); const r4 = await d4.say('hmm');
    ok(r4.buttons && /Kurz zur Sicherheit/.test(r4.text) && r4.text.indexOf(PB.FRAGE) >= 0, 'unklar → freundlich nochmal mit Knöpfen'); }

  // ── 7. Freie Antwort über waVerstehen (Echte KI) ──
  await reset();
  { const alt = { on: V.on, deuten: V.deuten }; let gefragt = null;
    V.on = () => true; V.deuten = async (o) => { gefragt = o; return { art: 'option', option: 0, antwort: '' }; };
    const d5 = dialog(); await d5.tool(MARIAM); const r5 = await d5.say('wenn du meinst dass das geht, probier ich das gern aus');
    ok(gefragt && gefragt.ablauf === 'plan_beschwerden' && gefragt.optionen.length === 3, 'freie Antwort → waVerstehen mit den drei Optionen');
    ok(anlegen.length === 1 && /Rückenschonend/.test(anlegen[0].name) && /Garantie/.test(r5.text), 'gedeutetes Ja → schonender Plan');
    V.on = alt.on; V.deuten = alt.deuten; }

  // ── 8. Schnelle Deutung ──
  const S = { 'Ja, Plan erstellen': 'ja', 'pb:ja': 'ja', '1': 'ja', 'ja gerne': 'ja', 'Jo mach': 'ja', 'okay 👍': 'ja', '2': 'trainer', 'Lieber mit Trainer': 'trainer', 'termin mit trainer bitte': 'trainer', '3': 'nein', 'Nein, danke': 'nein', 'nö': 'nein', 'lieber nicht': 'nein', 'was heißt schonend?': null };
  for (const k of Object.keys(S)) ok(PB.schnell(k) === S[k], 'schnell „' + k + '“ → ' + S[k]);

  // ── 9. Ohne Gesundheits-Einwilligung: nur „allgemein“ ──
  await reset();
  { const d6 = dialog(false); const a6 = await d6.tool(MARIAM); const s6 = await PB.lade(MEMBER.id);
    ok(s6.bereich === 'allgemein' && /deine Beschwerden/.test(a6.fest.text), 'ohne Einwilligung kein Bereich gemerkt'); }

  // ── 10. Fragebogen-Beschwerden (Profil) → erst Angebot, dann Plan ──
  await reset();
  process.env.WA_PLAN_PROFIL = '1';
  await P.save(MEMBER.id, { goal: 'muskelaufbau', exp: 'etwas', planMin: 45, health: { consent: true, items: ['Rücken'] } });
  { const d7 = dialog(); const r7 = await d7.say(KL.TXT.plan);
    ok(r7 && r7.text.indexOf(PB.FRAGE) >= 0 && /keine ärztliche Betreuung/.test(r7.text), '„Plan von Lena“ mit Rücken im Profil → Angebot mit Hinweis');
    let r8 = await d7.say('Ja, Plan erstellen');
    ok(r8.fest === 'plan' && !/Trainingsart|Freihantel/.test(r8.text), 'nach Ja: nur fehlende Angaben, Trainingsart wird nicht gefragt (geführte Geräte)');
    if (/Trainingserfahrung/.test(r8.text)) r8 = await d7.say('Fortgeschritten');
    if (/Cardio-Gerät/.test(r8.text)) r8 = await d7.say('Fahrrad');
    ok(anlegen.length >= 1 && /schonend/.test(anlegen[anlegen.length - 1].name), 'nach Ja: schonender Plan aus Profil-Angaben (' + (anlegen[0] && anlegen[0].name) + ')');
    ok(/Garantie/.test(r8.text) && !/Du hattest angegeben/.test(r8.text), 'Hinweis einmal, kein doppelter Profil-Satz'); }
  delete process.env.WA_PLAN_PROFIL;

  // ── 11. Prompt, Werkzeug, Über-Lena ──
  const sys = WAG.buildSys(true, '', '', false, false);
  ok(sys.indexOf(PB.PROMPT) >= 0 && !/Trainer übernimmt/.test(sys), 'Prompt: nie verweigern, Werkzeug bietet an');
  const tool = WAG.activeTools({ health: true, verified: true, planOk: true }).find((x) => x.name === 'plan_custom');
  ok(tool && tool.description.indexOf(PB.TOOL_SATZ) >= 0 && !/Übergabe an einen Trainer/.test(tool.description) && tool.input_schema.properties.bereich, 'plan_custom: neue Beschreibung + bereich');
  ok(UL.nachricht({ kanal: 'whatsapp', verlauf: [], belege: [], frage: '' }, 'x', [], '-').indexOf(PB.UEBER_FAKT) >= 0, 'Über-Lena kennt die Regel (kein gefährlicher Gesundheitsrat)');
  process.env.WA_PLAN_BESCHWERDEN = '0';
  ok(UL.nachricht({ kanal: 'whatsapp', verlauf: [], belege: [], frage: '' }, 'x', [], '-').indexOf(PB.UEBER_FAKT) < 0, 'Schalter aus: Fakt fehlt');
  ok(/Trainer übernimmt/.test(WAG.buildSys(true, '', '', false, false)), 'Schalter aus: alter Prompt');
  process.env.WA_PLAN_BESCHWERDEN = '1';

  // ── 12. Schonender Bau: alle Kombinationen regelkonform ──
  let fehler = 0;
  for (const be of PB.BEREICHE) for (const z of ['muskelaufbau', 'abnehmen', 'fit', 'ruecken']) for (const nv of ['a', 'f', 'p']) for (const sp of ['ganz', 'ober-unter']) for (const m of [30, 45, 60]) {
    const x = PI.erstellen({ ziel: z, niveau: nv, minuten: m, split: sp, tage: 4, schonend: be });
    if (!x.ok && x.grund === 'regeln') fehler++;
    if (x.ok) { const keys = x.p.einheiten.flatMap((e) => e.uebungen.map((u) => u.key)); if (keys.some((k) => PB.MEIDEN[be].indexOf(k) >= 0 || !/^b_/.test(k))) fehler++; }
  }
  ok(fehler === 0, 'alle schonenden Kombinationen: regelkonform, nur geführte Geräte, gemiedene Übungen fehlen');
  ok(PI.erstellen({ ziel: 'muskelaufbau', niveau: 'f', minuten: 45 }).katalog === true, 'ohne schonend unverändert (Katalog-Plan)');
  ok(PB.bereichAus('z.n. bandscheibenvorfall kreuz') === 'ruecken' && PB.bereichAus(['Knie/Hüfte']) === 'knie' && PB.bereichAus('Asthma') === 'allgemein', 'grober Bereich aus Stichworten');

  console.log('wa-plan-beschwerden-a0466: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
