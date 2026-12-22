'use strict';
// A-0557 (Markus 22.12.2026): Lena macht nie zweimal hintereinander denselben Trainingsplan – Verlauf ansehen, Abwechslung einbauen.
// Alles mit Attrappen: kein Dienst, keine Lese-Brücke, kein Mitglied, keine Nachricht.
process.env.WA_PLAN_WARTESCHLANGE = '0';   // A-0457: dieser Test prüft den Ablauf OHNE Warteschlange (neuer Ablauf: tests/wa-plan-zuverlaessig-a0457)
for (const k of ['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_WARTEN', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL']) delete process.env[k];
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
const warten = [];
inject('lib/waAssistant.js', { ownerReply: async (m, v, t) => { warten.push(t); return { ok: true }; } });

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const PK = require('../lib/planKatalog');
const PV = require('../lib/planVorlieben');
const P = require('../lib/memberProfile');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };
const titles = (r) => (r && r.buttons ? r.buttons.options.map((o) => o.title) : []);
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });

// Dienst + Katalog-Dienst (individuelle Pläne) als Ersatz – nichts geht nach außen.
const svc = []; let answers = []; let katalog = []; const anlegen = []; let nr = 0;
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-katalog$/.test(u)) return { status: 200, json: async () => ({ ok: true, plaene: katalog }) };
  if (/mw-anlegen$/.test(u)) {
    const b = JSON.parse(o.body); anlegen.push(b);
    const da = katalog.find((e) => e.schluessel === b.schluessel);
    if (da) return { status: 200, json: async () => ({ ok: true, neu: false, eintrag: da }) };
    const e = { schluessel: b.schluessel, name: b.name, prog: '0a0b0c0d-1111-4222-8333-' + String(444455556600 + (++nr)), plan: 'p' + nr, ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-18T17:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  if (/zuweisen$/.test(u)) { svc.push(JSON.parse(o.body)); const a = answers.shift() || { ok: true }; return { status: 200, json: async () => a }; }
  throw new Error('unerwartet ' + u);
};
const reset = async () => {
  svc.length = 0; notes.length = 0; stats.length = 0; warten.length = 0; answers = []; katalog = []; anlegen.length = 0; PK._leeren();
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', 'mrl:wa-planbau:' + MEMBER.id], ['DEL', 'tp:lena:katalog'], ['DEL', P.MKEY(MEMBER.id)], ['DEL', PV.KEY(MEMBER.id)]]);
};

// Gespräch wie im Webhook; script = Antworten des Modells (Werkzeug-Aufrufe), ohne Skript darf das Modell nicht gefragt werden.
function chat(o, script) {
  const history = [];
  AI.hasAI = true;
  AI.messagesRaw = async () => { const r = (script || []).shift(); if (!r) throw new Error('Modell darf hier nicht gefragt werden'); return r; };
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

// Lese-Brücke als Ersatz: nur der aktuelle Plan, wie in echt
let bruecke = { an: true, r: { ok: true, found: false } }; const gelesen = [];
inject('lib/mwPlan.js', { configured: () => bruecke.an, planFor: async (m) => { gelesen.push(m.id); if (bruecke.r instanceof Error) throw bruecke.r; return bruecke.r; }, planUrl: () => '', TIMEOUT_MS: 1000 });
const VA = require('../lib/planVariation');
const PI = require('../lib/planIndividuell');
const AE = require('../lib/waPlanAendern');
const ID = MEMBER.id;
const zaehler = async () => { await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + ID], ['DEL', 'mrl:wa-planbau:' + ID]]); };
const neuAnfang = async () => { await reset(); await MR.store.redisPipeline([['DEL', VA.KEY(ID)]]); bruecke = { an: true, r: { ok: true, found: false } }; };
const bau = async (input, o) => { await zaehler(); return TP.planIndividuell(Object.assign({ memberId: ID, vorgangId: null, input, verified: true, direkt: true }, o)); };
const uebungen = (w) => VA.inhalt(PI.erstellen(Object.assign(AE.alsEingabe(w), { katalogFehlt: true })).p);
const flach = (x) => x.u.reduce((l, e) => l.concat(e), []);
const rohMerker = async () => (await MR.store.redisPipeline([['GET', VA.KEY(ID)]]))[0];

(async () => {
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.WA_PLAN_VORLIEBEN = '0';
  ok(TP.indivMode() === 'direkt', 'Baukasten an');
  const W = { ziel: 'muskelaufbau', niveau: 'f', minuten: 45, art: 'mix', geraete: 'langhantel' };

  // ── 1. Schalter aus: alles wie vorher ──
  delete process.env.WA_PLAN_VARIATION; await neuAnfang();
  let a = await bau(W); ok(a.ok && await VA.merken(ID, a.prog) === false, 'aus: kein Merker');
  let b = await bau(W); ok(b.prog === a.prog && !/zweimal denselben/.test(String(b.hinweis)), 'aus: gleicher Wunsch = gleicher Plan');
  ok(!(await rohMerker()) && gelesen.length === 0, 'aus: nichts gemerkt, nichts gelesen');

  // ── 2. An: sechsmal derselbe Wunsch → nie zweimal hintereinander derselbe, Vorgaben bleiben ──
  process.env.WA_PLAN_VARIATION = '1'; await neuAnfang();
  let vor = null; const gesehen = new Set();
  for (let i = 0; i < 12; i++) {
    const r = await bau(W); ok(r.ok && r.prog, 'Plan ' + i + ' gebaut');
    const x = Object.assign({ prog: r.prog }, uebungen(r.w));
    ok(!VA.gleich(vor, x), 'Plan ' + i + ' anders als der davor');
    ok(r.w.ziel === 'muskelaufbau' && r.w.niveau === 'f' && r.w.zeit === 45 && r.w.geraete === 'langhantel', 'Ziel, Erfahrung, Zeit, Trainingsart bleiben');
    ok(i === 0 ? !r.hinweis : i > 5 || /nicht zweimal denselben Plan/.test(r.hinweis), 'Hinweis nur bei Abwechslung');
    if (i < 6) { ok(!gesehen.has(JSON.stringify([x.u, x.w])), 'auch keiner der früheren'); gesehen.add(JSON.stringify([x.u, x.w])); }
    ok(await VA.merken(ID, r.prog), 'gemerkt'); vor = x;
  }
  ok(gelesen.length && gelesen.every((id) => id === ID), 'nur das richtige Mitglied gelesen');
  let m = JSON.parse(await rohMerker());
  ok(m.length === VA.MAX && m.every((e) => Object.keys(e).every((k) => ['prog', 'key', 'at', 'u', 'w'].includes(k))), 'Merker: nur Kennungen, höchstens 8');
  ok(m.every((e) => Array.isArray(e.u)), 'Übungen auch der Varianten bekannt');
  const len = m.length; const erst = m[0].prog; await VA.merken(ID, erst); m = JSON.parse(await rohMerker());
  ok(m.length === len && m[0].prog === erst && m[1].prog !== erst, 'selber Auftrag zählt nicht doppelt');

  // ── 3. Alle Vorgaben des Mitglieds über alle Kombinationen: Sicherheit bleibt, immer mindestens eine Abwechslung ──
  let komb = 0;
  for (const ziel of ['abnehmen', 'fit', 'muskelaufbau', 'ruecken']) for (const niveau of ['a', 'f', 'p']) for (const minuten of [30, 45, 60]) for (const geraete of ['standard', 'geraete', 'langhantel'])
    for (const split of ['ganz', 'ober-unter']) for (const cardio of ['bike', 'kein']) for (const schonend of [undefined, 'knie', 'schulter', 'ruecken']) {
      const i = { ziel, niveau, minuten, geraete, split, cardio, schonend, katalogFehlt: true }; const r = PI.erstellen(i); if (!r.ok) continue;
      const liste = [Object.assign({ key: r.schluessel }, VA.inhalt(r.p))];
      const v = VA.variieren(i, r, { liste }); komb++;
      assert(v.ok && v.geaendert, 'Abwechslung für ' + JSON.stringify(i));
      const x = v.r; assert(!VA.gleich(liste[0], Object.assign({ key: x.schluessel }, VA.inhalt(x.p))));
      for (const k of ['ziel', 'niveau', 'zeit', 'geraete', 'split', 'cardio', 'schonend', 'art']) assert.deepStrictEqual(x.w[k], r.w[k], k + ' bleibt');
      assert(!(PI.pruefen(x.p, x.w) || []).length, 'Regelprüfung');
      const keys = flach(VA.inhalt(x.p)); assert(keys.every((k) => PI.UEB[k]), 'nur Katalog-Übungen');
      assert(x.name !== r.name && /Variante/.test(x.name) && x.name.length <= 120, 'eigener Name');
      x.p.einheiten.forEach((e) => e.uebungen.forEach((u) => assert(u.wdh >= 6 && u.wdh <= 15, 'Wdh im Rahmen')));
      if (niveau === 'a' || schonend) assert(keys.every((k) => PI.UEB[k].art !== 'langhantel' && PI.UEB[k].art !== 'freihantel'), 'Anfänger/schonend: keine freien Gewichte');
    }
  ok(komb > 500, komb + ' Kombinationen geprüft');

  // ── 4. Übungswünsche des Mitglieds bleiben (ohne / mit) ──
  const g = PI.erstellen(Object.assign({}, W, { katalogFehlt: true })); const raus = flach(VA.inhalt(g.p))[0];
  const wo = PI.erstellen(Object.assign({}, W, { ohne: [raus], katalogFehlt: true })); const drin = flach(VA.inhalt(wo.p))[1];
  const wm = Object.assign({}, W, { ohne: [raus], mit: [drin], katalogFehlt: true }); const rm = PI.erstellen(wm);
  if (rm.ok) { const v = VA.variieren(wm, rm, { liste: [Object.assign({ key: rm.schluessel }, VA.inhalt(rm.p))] }); const k = flach(VA.inhalt(v.r.p)); ok(v.ok && k.indexOf(raus) < 0 && k.indexOf(drin) >= 0, 'ohne/mit bleiben'); }

  // ── 5. Verlauf aus MyWellness: aktueller Plan zählt als letzter, auch ohne Merker ──
  await neuAnfang();
  const kat = await bau({ ziel: 'fit', niveau: 'f', minuten: 45, art: 'mix', geraete: 'standard', cardio: 'bike' });
  ok(kat.ok && kat.vorhanden && !kat.w, 'erster Plan aus dem Katalog');
  bruecke.r = { ok: true, found: true, plan: { name: kat.plan.slice(0, 80) } };
  const k2 = await bau({ ziel: 'fit', niveau: 'f', minuten: 45, art: 'mix', geraete: 'standard', cardio: 'bike' });
  ok(k2.ok && k2.prog !== kat.prog && /Variante/.test(k2.plan), 'läuft der Katalog-Plan schon, kommt ein anderer: ' + k2.plan);
  bruecke.r = { ok: true, found: true, plan: { name: 'Plan vom Trainer' } };
  ok((await bau(W)).ok && !(await VA.verlauf(ID)).liste.length, 'fremder Plan: nichts behauptet');

  // ── 6. Verlauf nicht lesbar → Plan ja, aber ehrlich ──
  await neuAnfang(); bruecke.r = { ok: false };
  let u = await bau(W); ok(u.ok && u.hinweis === VA.TXT.ungelesen, 'ehrlicher Hinweis');
  bruecke.r = new Error('weg'); u = await bau(W); ok(u.ok && /konnte ich gerade nicht nachsehen/.test(u.hinweis), 'auch bei Fehler');
  await VA.merken(ID, u.prog); const u2 = await bau(W); ok(u2.prog !== u.prog && !/nachsehen/.test(u2.hinweis), 'eigener Merker reicht für Abwechslung');

  // ── 7. Planänderung (A-0519) ist ein eigener Wunsch → keine zusätzliche Abwechslung ──
  const ae = await bau(W, { aendern: true }); ok(ae.prog === u.prog && !ae.hinweis, 'Änderung unangetastet');

  // ── 8. Merker erst, wenn der Plan wirklich in der App ist ──
  await neuAnfang(); const p0 = TP.KAT.basis.find((p) => p.ziel === 'fit' && p.niveau === 'f' && p.min === 45);
  answers = [{ ok: false, error: 'timeout' }]; await TP.planAssign({ memberId: ID, prog: p0.prog, verified: true, ersetzen: true });
  ok(!(await rohMerker()), 'gescheitert → nicht gemerkt, derselbe Plan darf erneut versucht werden');
  await zaehler(); answers = [{ ok: true }]; await TP.planAssign({ memberId: ID, prog: p0.prog, verified: true, ersetzen: true });
  ok(JSON.parse(await rohMerker())[0].prog === p0.prog, 'geklappt → gemerkt');

  // ── 9. Fertiger Plan (plan_send) war schon dran → Lena baut einen anderen und legt den in die App ──
  svc.length = 0; await zaehler(); answers = [{ ok: true }];
  let c = chat({ verified: false, planOk: true }, [toolUse('plan_send', { ziel: 'fit', niveau: 'f', minuten: 45 })]);
  c.history.push({ role: 'user', text: 'Kannst du mir einen Trainingsplan erstellen?' }, { role: 'assistant', text: PF.whoChoice().text });
  let r = await c.say('Lena erstellt Plan');
  ok(svc.length === 1 && svc[0].prog !== p0.prog, 'anderer Plan zugewiesen');
  ok(/nicht zweimal denselben Plan/.test(r.text), 'Mitglied erfährt die Abwechslung: ' + r.text.slice(0, 120));
  ok(JSON.parse(await rohMerker()).length === 2, 'beide im Verlauf');

  // ── 10. Keine Abwechslung möglich (reiner Cardio-Plan) → ehrlich, nichts zugewiesen ──
  await neuAnfang(); const pc = TP.KAT.basis.find((p) => p.ziel === 'cardio' && p.niveau === 'f' && p.min === 45); await VA.merken(ID, pc.prog);
  c = chat({ verified: false, planOk: true }, [toolUse('plan_send', { ziel: 'cardio', niveau: 'f', minuten: 45 })]);
  c.history.push({ role: 'user', text: 'Kannst du mir einen Trainingsplan erstellen?' }, { role: 'assistant', text: PF.whoChoice().text });
  r = await c.say('Lena erstellt Plan');
  ok(svc.length === 0 && r.text.indexOf(VA.TXT.keine) >= 0, 'ehrlicher Text statt Wiederholung: ' + r.text.slice(0, 100));
  ok(notes.length === 0 && !/Trainer meldet sich|Bescheid gegeben/.test(r.text), 'keine Zusage ohne Team-Notiz');

  // ── 11. Warteschlange und App-Konto merken nach Bestätigung (Anker im Code) ──
  const fs = require('fs'); const q = (f) => fs.readFileSync(path.resolve(ROOT, f), 'utf8');
  ok(/schliesse\(a, 'bestaetigt'\);\n\s*await require\('\.\/planVariation'\)\.merken\(a\.memberId, a\.prog\)/.test(q('lib/planWorker.js')), 'Worker merkt nach Bestätigung');
  ok(/planVariation'\)\.merken\(r\.memberId, r\.prog\)/.test(q('lib/planAppKonto.js')), 'App-Konto merkt');

  console.log('wa-plan-variation-a0557: ' + n + ' Prüfungen, ' + komb + ' Kombinationen grün');
})().catch((e) => { console.error(e); process.exit(1); });
