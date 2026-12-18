'use strict';
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0429 (Markus 18.12.): Hat das Mitglied schon einen laufenden (nicht abgelaufenen) Plan, meldet der
// Zuweisungs-Dienst has_plan + laufenden Plan. Lena fragt dann „Soll ich ihn durch … ersetzen?" mit
// [Ja, ersetzen] [Nein, behalten]. Nur nach „Ja" geht ersetzen:true an den Dienst. Nie ohne Ja ersetzen.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_PLAENE; delete process.env.WA_PLAN_WHO; delete process.env.WA_PLAN_CONFIRM; delete process.env.WA_PLAN_WEIGHT_ASK; delete process.env.WA_PLAN_CUSTOM; delete process.env.WA_PLAN_ASSIGN; delete process.env.WA_PLAN_NUR_BESTAETIGT; delete process.env.WA_PLAN_ERSETZEN;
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
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true }) });

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const PI = require('../lib/waPlanIntent');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };
const titles = (r) => (r && r.buttons ? r.buttons.options.map((o) => o.title) : []);

function chat(o) {
  const history = [];
  AI.hasAI = true;
  AI.messagesRaw = async () => { throw new Error('Modell darf hier nicht gefragt werden'); };
  return {
    history,
    async say(text) {
      const r = await WAG.tryAction(Object.assign({ req, memberId: MEMBER.id, question: text, history: history.slice(), health: false, vorgangId: 'V1' }, o));
      history.push({ role: 'user', text });
      if (r && r.handled && r.text) history.push({ role: 'assistant', text: r.text });
      return r;
    },
  };
}

(async () => {
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const svc = []; let answers = [];
  global.fetch = async (u, o) => { svc.push(JSON.parse(o.body)); const a = answers.shift() || { ok: true }; return { status: 200, json: async () => a }; };
  const reset = async () => { svc.length = 0; notes.length = 0; stats.length = 0; await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]); };
  const plan = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 45);
  const alt = TP.KAT.basis.find((p) => p.prog !== plan.prog);
  const vorschlag = PF.confirmChoice({ name: plan.name, zielDe: 'Muskelaufbau', niveauDe: 'Fortgeschritten', min: 45 }).text;

  // ── 1. Ja auf den Vorschlag, Dienst meldet laufenden Plan → Rückfrage statt Ablehnung ──
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: alt.name, bis: '2027-01-31', gleich: false } }];
  let c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: vorschlag });
  let r = await c.say('Ja, in Technogym-App');
  ok(svc.length === 1 && svc[0].ersetzen === undefined, 'erste Zuweisung ohne ersetzen');
  ok(titles(r).join('|') === 'Ja, ersetzen|Nein, behalten', 'Rückfrage mit Knöpfen „Ja, ersetzen" / „Nein, behalten"');
  ok(r.text.indexOf('„' + alt.name + '“') >= 0 && /läuft bis 31\.01\.2027/.test(r.text), 'nennt laufenden Plan + Ablaufdatum');
  ok(r.text.indexOf('durch „' + plan.name + '“ ersetzen?') >= 0, 'nennt den neuen Plan');
  ok(!/Trainer hinterlegt/.test(r.text), 'kein Trainer-Hinweis mehr bei laufendem Plan');
  ok(stats.indexOf('wa_plan_replace_ask') >= 0, 'Zähler Rückfrage');
  ok(notes.length === 0, 'keine Team-Notiz für die Rückfrage');
  ok(PI.inFlow(c.history, 'Ja, ersetzen') && PI.inFlow(c.history, 'Nein, behalten'), 'Antworten gelten als Plan-Gespräch (nicht an Concierge)');

  // Ja → ersetzen:true, Bestätigung
  answers = [{ ok: true }];
  r = await c.say('Ja, ersetzen');
  ok(svc.length === 2 && svc[1].ersetzen === true && svc[1].prog === plan.prog, '„Ja, ersetzen" → Dienst mit ersetzen:true und dem NEUEN Plan');
  ok(/ist jetzt in deiner Technogym-App/.test(r.text) && !/QR/.test(r.text), 'Bestätigung nach dem Ersetzen (ohne QR)');
  ok(stats.indexOf('wa_plan_replace_yes') >= 0, 'Zähler Ja');

  // ── 2. Nein → nichts ändern ──
  await reset();
  const frage = [{ role: 'assistant', text: PF.replaceChoice({ name: alt.name, bis: '2027-01-31' }, plan.name).text }];
  for (const t of ['Nein, behalten', '2', 'nein danke', 'Lieber nicht', 'bitte nicht ersetzen', 'Nö']) {
    const ro = PF.route(frage, t, TP.KAT);
    ok(ro && ro.mode === 'keep' && ro.prog === plan.prog, '„' + t + '" = behalten');
  }
  for (const t of ['Ja, ersetzen', '1', 'ja', 'Ja bitte', 'ok', 'ersetzen']) {
    const ro = PF.route(frage, t, TP.KAT);
    ok(ro && ro.mode === 'replace' && ro.prog === plan.prog, '„' + t + '" = ersetzen');
  }
  ok(PF.route(frage, 'Was ist der Unterschied?', TP.KAT) === null, 'Rückfrage ohne Ja/Nein → kein fester Schritt');
  c = chat({ verified: false, planOk: true });
  c.history.push(frage[0]);
  r = await c.say('Nein, behalten');
  ok(svc.length === 0, 'Nein → kein Aufruf des Dienstes');
  ok(/bleibt in deiner Technogym-App/.test(r.text), 'freundliche Bestätigung „bleibt"');
  ok(stats.indexOf('wa_plan_replace_no') >= 0, 'Zähler Nein');

  // alter Plan steht im Katalog und hat einen längeren Namen: neuer Plan wird hinter „durch" gelesen
  const lang = TP.KAT.basis.concat(TP.KAT.individuell).slice().sort((a, b) => b.name.length - a.name.length)[0];
  const h2 = [{ role: 'assistant', text: PF.replaceChoice({ name: lang.name, bis: null }, plan.name).text }];
  ok(PF.route(h2, 'Ja, ersetzen', TP.KAT).prog === plan.prog, 'alter Plan im Text verwechselt den neuen nicht');

  // ── 3. ohne Name/Datum, persönlicher Plan ──
  ok(/^Du hast schon einen laufenden Trainingsplan in deiner Technogym-App\.\n/.test(PF.replaceChoice({ name: null, bis: null }, plan.name).text), 'ohne Name/Datum: Frage ohne Datum');
  ok(/deinen persönlichen Plan/.test(PF.replaceChoice({ name: 'persönlich', bis: null }, plan.name).text), 'persönlicher Plan ohne Namen');
  ok(PF.replaceChoice({ name: 'X', bis: 'Unsinn' }, plan.name).text.indexOf('läuft bis') < 0, 'kaputtes Datum wird nicht gezeigt');

  // ── 4. gleicher Plan → nichts ändern, nicht fragen ──
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: plan.name, bis: '2027-02-28', gleich: true } }];
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: vorschlag });
  r = await c.say('Ja, in Technogym-App');
  ok(!r.buttons && /genau diesen Plan/.test(r.text) && /28\.02\.2027/.test(r.text), 'gleicher Plan → Hinweis, keine Rückfrage');

  // ── 5. Dienst ohne Ersetzen-Fähigkeit (meldet nach Ja wieder has_plan) → keine Schleife ──
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: alt.name, bis: null } }];
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: PF.replaceChoice({ name: alt.name }, plan.name).text });
  r = await c.say('Ja, ersetzen');
  ok(!r.buttons && /Trainer/.test(r.text), 'erneut has_plan nach Ja → Trainer-Hinweis statt neuer Frage');
  ok(notes.length === 1, 'dann Team-Notiz');

  // ── 6. Gewicht fehlt beim Ersetzen → Gewicht fragen, Ja gilt weiter ──
  await reset();
  answers = [{ ok: false, error: 'needs_weight' }, { ok: true }];
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: PF.replaceChoice({ name: alt.name }, plan.name).text });
  r = await c.say('Ja, ersetzen');
  ok(/statt deines bisherigen Plans/.test(r.text) && /Gewicht/.test(r.text), 'Gewichtsfrage merkt sich das Ersetzen');
  r = await c.say('82');
  ok(svc.length === 2 && svc[1].ersetzen === true && svc[1].gewicht === 82, 'Gewicht nach Ja → ersetzen:true + Gewicht');
  ok(/ist jetzt in deiner Technogym-App/.test(r.text), 'danach Bestätigung');
  const ro = PF.route([{ role: 'assistant', text: PF.weightAsk(plan.name) }], '80', TP.KAT);
  ok(ro && ro.mode === 'assign', 'normale Gewichtsfrage → kein Ersetzen');

  // ── 7. Schalter WA_PLAN_ERSETZEN=0 → alter Text ──
  await reset();
  process.env.WA_PLAN_ERSETZEN = '0';
  answers = [{ ok: false, error: 'has_plan', plan: { name: alt.name, bis: null } }];
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: vorschlag });
  r = await c.say('Ja, in Technogym-App');
  ok(!r.buttons && /ersetze ich nicht einfach/.test(r.text), 'Schalter aus → alter Trainer-Hinweis');
  delete process.env.WA_PLAN_ERSETZEN;

  // ── 8. Dienst-Antwort wird bereinigt; ohne Ja nie ersetzen:true ──
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: '<b>X</b>\u0007' + 'y'.repeat(200), bis: '31.01.2027', gleich: 'ja' } }];
  const res = await TP.planAssign({ memberId: MEMBER.id, prog: plan.prog, verified: true });
  ok(res.plan && res.plan.name.length <= 80 && !/[<>\u0007]/.test(res.plan.name) && res.plan.bis === null && res.plan.gleich === false, 'Plan-Angaben aus dem Dienst bereinigt');
  ok(svc[0].ersetzen === undefined, 'ohne Ja nie ersetzen:true');
  answers = [{ ok: true }];
  await TP.planAssign({ memberId: MEMBER.id, prog: plan.prog, verified: true, ersetzen: 'true' });
  ok(svc[1].ersetzen === undefined, 'ersetzen nur bei exakt true');

  console.log('wa-plan-ersetzen-a0429: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
