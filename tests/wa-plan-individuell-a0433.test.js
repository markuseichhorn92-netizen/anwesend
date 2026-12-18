'use strict';
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0433 (Markus 18.12.2026): Lena baut individuelle Pläne (z. B. Christophers Ober-/Unterkörper-Split nur mit Langhantel)
// aus vorhandenen Bausteinen, legt sie per Dienst in MyWellness an, nimmt sie in den Katalog auf und weist nach „Ja" zu.
// Schalter WA_PLAN_INDIVIDUELL=direkt|trainer (Standard: aus = alter Ablauf).
process.env.MAGICLINE_MODE = 'mock';
for (const k of ['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'WA_PLAN_WARTEN']) delete process.env[k];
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
const notes = []; const mails = []; const sent = []; const waits = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async (o) => { mails.push(o); return { ok: true }; }, applyOwnerReply: async (m, v, text) => { sent.push(text); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAssistant.js', { ownerReply: async (m, v, text) => { waits.push(text); return { ok: true }; } });

const AI = require('../lib/ai');
const PI = require('../lib/planIndividuell');
const PK = require('../lib/planKatalog');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };

// Dienst-Attrappe: /mw-katalog, /mw-anlegen, /mw-zuweisen
const PROG = '0a0b0c0d-1111-4222-8333-444455556666';
let katalog = []; const calls = { anlegen: [], zuweisen: [], katalog: 0 }; let zuweisAntworten = [];
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-katalog$/.test(u)) { calls.katalog++; return { status: 200, json: async () => ({ ok: true, plaene: katalog }) }; }
  if (/mw-anlegen$/.test(u)) {
    const b = JSON.parse(o.body); calls.anlegen.push(b);
    const da = katalog.find((e) => e.schluessel === b.schluessel);
    if (da) return { status: 200, json: async () => ({ ok: true, neu: false, eintrag: da }) };
    const e = { schluessel: b.schluessel, name: b.name, prog: PROG, plan: 'plan-1', ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-18T16:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  if (/mw-zuweisen$/.test(u)) { calls.zuweisen.push(JSON.parse(o.body)); const a = zuweisAntworten.shift() || { ok: true }; return { status: 200, json: async () => a }; }
  throw new Error('unerwartet ' + u);
};
const reset = async () => { katalog = []; calls.anlegen.length = 0; calls.zuweisen.length = 0; calls.katalog = 0; notes.length = 0; mails.length = 0; sent.length = 0; waits.length = 0; stats.length = 0; PK._leeren(); await MR.store.redisPipeline([['DEL', 'mrl:wa-planbau:' + MEMBER.id], ['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', 'tp:lena:katalog']]); };
const CHRIS = { ziel: 'muskelaufbau', niveau: 'f', minuten: 60, tage: 4, geraete: 'langhantel', split: 'ober-unter', art: 'kraft', beschwerden: false };

(async () => {
  // ── 1. Planbau (rein lokal) ──
  const r = PI.erstellen(CHRIS);
  ok(r.ok && !r.katalog, 'Christophers Wunsch ist baubar');
  ok(r.name === 'Fit-Inn · Muskelaufbau · Fortgeschritten · Nur Langhantel, Ober-/Unterkörper-Split, Nur Kraft · 60 Min', 'Namensschema „Fit-Inn · Ziel · Niveau · Besonderheit · Min“: ' + r.name);
  ok(r.p.einheiten.length === 2 && r.body.workoutSessions.map((s) => s.name).join('|') === 'Tag A · Oberkörper|Tag B · Unterkörper', 'zwei Einheiten Ober/Unter');
  const A = r.p.einheiten[0].uebungen.map((x) => x.key), B = r.p.einheiten[1].uebungen.map((x) => x.key);
  ok(A.every((k) => /^l_/.test(k)) && A.indexOf('l_bench') >= 0 && A.indexOf('l_row') >= 0, 'Oberkörper nur Langhantel, mit Drücken + Ziehen');
  ok(B.filter((k) => !/^l_/.test(k)).every((k) => k === 'f_crunch') && B.indexOf('l_squat') >= 0 && B.indexOf('l_rdl') >= 0, 'Unterkörper Langhantel (+ Bauch ohne Gerät)');
  ok(B.indexOf('l_deadlift') < 0, 'nicht zweimal Kreuzheben am Beintag');
  ok(r.body.targetWorkoutPerWeek === 'FourWeekOrMore' && r.body.expertiseLevelType === 'Intermediate', 'Einheiten/Woche + Niveau in MyWellness-Form');
  const ids = new Set(PI.erlaubteIds());
  ok(r.body.workoutSessions.every((s) => s.physicalActivities.every((x) => ids.has(x.physicalActivityId))), 'nur bekannte MyWellness-Übungen');
  ok(r.body.workoutSessions.every((s) => s.physicalActivities[0].notes === 'locker, Aufwärmen'), 'jede Einheit beginnt mit 5 Min Aufwärmen');
  ok(PI.erstellen(CHRIS).schluessel === r.schluessel && /^[0-9a-f]{24}$/.test(r.schluessel), 'gleicher Wunsch → gleicher Schlüssel (Doppelte erkennbar)');
  ok(PI.erstellen(Object.assign({}, CHRIS, { art: 'mix' })).schluessel !== r.schluessel, 'anderer Inhalt → anderer Schlüssel');
  let x = PI.erstellen(Object.assign({}, CHRIS, { niveau: 'a' }));
  ok(!x.ok && x.grund === 'anfaenger_freigewicht' && /ab „Fortgeschritten“/.test(x.text), 'Anfänger: keine Langhantel');
  x = PI.erstellen(Object.assign({}, CHRIS, { minuten: 30 }));
  ok(!x.ok && x.grund === 'split_zeit', 'Split unter 45 Min → Rückfrage');
  x = PI.erstellen({ ziel: 'abnehmen', niveau: 'f', minuten: 60, geraete: 'langhantel', split: 'ober-unter', art: 'kraft' });
  ok(x.ok && x.w.zeit === 45 && x.hinweis && / 45 Min$/.test(x.name), '60 Min nicht füllbar → ehrlich 45 Min mit Hinweis');
  x = PI.erstellen({ ziel: 'fit', niveau: 'p', minuten: 45 });
  ok(x.ok && x.katalog, 'ohne Sonderwunsch → vorhandener Katalog-Plan');
  let alle = 0, gut = 0;
  for (const g of ['langhantel', 'geraete']) for (const s of ['ganz', 'ober-unter']) for (const z of ['muskelaufbau', 'abnehmen', 'fit', 'ruecken']) for (const nv of ['f', 'p']) for (const m of [45, 60]) for (const art of ['mix', 'kraft']) { alle++; if (PI.erstellen({ ziel: z, niveau: nv, minuten: m, geraete: g, split: s, art }).ok) gut++; }
  ok(alle === gut, 'alle Sonderwünsche ab Fortgeschritten (45/60 Min) bestehen die Plan-Regeln: ' + gut + '/' + alle);

  // ── 2. Schalter aus: alter Ablauf ──
  ok(!TP.indivMode() && WAG.activeTools({}).every((t) => t.name !== 'plan_custom'), 'ohne Schalter kein individueller Weg');
  process.env.WA_PLAN_INDIVIDUELL = 'direkt';
  const pc = WAG.activeTools({}).find((t) => t.name === 'plan_custom');
  ok(pc && pc.input_schema.properties.geraete && pc.input_schema.properties.split, 'mit Schalter: plan_custom mit geraete/split');
  ok(/baust DU ihm den Plan mit plan_custom/.test(WAG.buildSys(false, '', null)), 'Systemregel nennt individuelle Pläne');

  // ── 3. Variante A „direkt": anlegen → Katalog → Vorschlag mit Knopf, Trainer-Hinweis ──
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  await reset();
  let out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  ok(out.ok && out.indiv && out.neu && out.prog === PROG, 'neuer Plan angelegt');
  ok(calls.anlegen.length === 1 && calls.anlegen[0].name === r.name && calls.anlegen[0].schluessel === r.schluessel && calls.anlegen[0].body.workoutSessions.length === 2, 'Dienst bekommt Name, Schlüssel, Plan');
  ok(out.choice && out.choice.buttons.options.map((o) => o.title).join('|') === PF.OPT_YES + '|' + PF.OPT_OTHER + '|' + PF.OPT_NO, 'Vorschlag mit „Ja, in meine App“ (A-0436: kein QR-Knopf)');
  ok(out.choice.text.indexOf(PF.CONFIRM_MARK + ' ' + r.name) === 0 && /Tag A · Oberkörper: Bankdrücken/.test(out.choice.text), 'Vorschlag zeigt Name + Übungen');
  ok(waits.length === 1 && /etwa eine Minute/.test(waits[0]), 'Zwischenmeldung vor dem Anlegen');
  ok(notes.some((t) => /Lena hat einen individuellen Plan erstellt/.test(t) && /Bankdrücken/.test(t)) && mails.length === 1, 'Trainer-Hinweis zum Nachsehen (Notiz + Mail)');
  ok(TP.bekannt(PROG) && TP.katAlle().individuell.some((p) => p.prog === PROG), 'Plan ist jetzt im Katalog');
  ok(TP.qrUrl(PROG) === 'https://bridge.example.invalid/intern-api/mw-plan-qr/' + PROG + '.png', 'QR-Bild vom Dienst');
  const qi = TP.qrImageFromText('Code: ' + TP.qrUrl(PROG));   // A-0436: QR-Weg nur noch hinter WA_PLAN_QR_BILD=1
  ok(qi && qi.prog === PROG && qi.caption.indexOf(r.name) >= 0, 'QR-Bild wird auch für Lena-Pläne erkannt');
  ok(TP.planLinkGuard('Scan: ' + TP.qrUrl(PROG), new Set([PROG])).blocked, 'A-0436: Link-Schutz blockt auch Lena-Plan-Links aus Werkzeug-Ergebnis');
  process.env.WA_PLAN_QR_BILD = '1';
  ok(!TP.planLinkGuard('Scan: ' + TP.qrUrl(PROG), new Set([PROG])).blocked, 'WA_PLAN_QR_BILD=1: Link aus Werkzeug-Ergebnis geht durch (alter Stand)');
  delete process.env.WA_PLAN_QR_BILD;
  ok(TP.planLinkGuard('Scan: https://x/intern-api/mw-plan-qr/0a0b0c0d-1111-4222-8333-999999999999.png', new Set()).blocked, 'erfundener Lena-Plan-Link wird blockiert');

  // gleicher Wunsch nochmal → kein zweites Anlegen (Doppelte vermeiden)
  PK._leeren(); katalog = katalog.slice(); calls.anlegen.length = 0; notes.length = 0;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  ok(out.ok && out.prog === PROG && !out.neu && calls.anlegen.length === 0 && calls.katalog >= 1, 'gleicher Plan schon im Katalog → vorhandenen nehmen, nichts angelegt');
  ok(!notes.length, 'kein zweiter Trainer-Hinweis');

  // Anfänger + Langhantel → Erklärung, nichts angelegt
  calls.anlegen.length = 0;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', Object.assign({}, CHRIS, { niveau: 'a' }), { planOk: true, vorgangId: 'V1' });
  ok(!out.ok && /freien Gewichten \(Lang- oder Kurzhantel\) plane ich erst ab/.test(out.message) && calls.anlegen.length === 0, 'Anfänger-Langhantel: Erklärung, kein Anlegen');
  // Beschwerden → Trainer, keine Inhalte
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', Object.assign({}, CHRIS, { beschwerden: true }), { planOk: true, vorgangId: 'V1' });
  ok(out.ok && out.uebergabe && calls.anlegen.length === 0, 'Beschwerden → Übergabe an Trainer');
  // Tagesgrenze
  await reset();
  await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  await WAG.execInfoTool(MEMBER.id, 'plan_custom', Object.assign({}, CHRIS, { art: 'mix' }), { planOk: true, vorgangId: 'V1' });
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', Object.assign({}, CHRIS, { geraete: 'geraete' }), { planOk: true, vorgangId: 'V1' });
  ok(!out.ok && /zwei eigene Pläne/.test(out.message) && calls.anlegen.length === 2, 'höchstens 2 neue Pläne je Mitglied/Tag ' + JSON.stringify(out).slice(0, 200) + ' ' + calls.anlegen.length);
  // Dienst-Fehler → ehrlicher Text + Team-Notiz
  await reset();
  const f0 = global.fetch; global.fetch = async (u, o) => (/mw-anlegen$/.test(String(u)) ? { status: 200, json: async () => ({ ok: false, error: 'mw_ui' }) } : f0(u, o));
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  ok(out.ok && /Ein Trainer stellt ihn dir zeitnah zusammen/.test(out.antwortText) && notes.some((t) => /mw_ui/.test(t)), 'Anlegen gescheitert → Trainer übernimmt, Mitglied informiert');
  global.fetch = f0;
  // ohne erkannte Nummer → Trainer-Hinweis + Team-Notiz statt Knopf (A-0436: kein QR)
  await reset();
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: false, vorgangId: 'V1' });
  ok(out.ok && !out.choice && out.antwortText.indexOf('mw-plan-qr/') < 0 && /Trainer hinterlegt/.test(out.antwortText), 'ohne Zuordnung: Trainer-Hinweis, kein QR');
  ok(notes.some((t) => t.indexOf(r.name) >= 0 && /manuell in MyWellness/.test(t)), 'ohne Zuordnung: Team-Notiz');

  // ── 4. Ganzer Chat: Vorschlag → „Ja" → Dienst meldet laufenden Plan → Rückfrage → „Ja, ersetzen" ──
  await reset();
  AI.hasAI = true; let step = 0;
  AI.messagesRaw = async () => { step++; if (step === 1) return { ok: true, content: [{ type: 'tool_use', id: 't1', name: 'plan_custom', input: CHRIS }] }; throw new Error('Modell nur einmal'); };
  process.env.WA_PLAN_WHO = '0';
  const history = [{ role: 'user', text: 'Ich hätte gern einen Ober-/Unterkörper-Split nur mit Langhantel' }, { role: 'assistant', text: 'Wie viel Zeit hast du pro Training?' }];
  const say = async (text) => { const o = await WAG.tryAction({ req, memberId: MEMBER.id, question: text, history: history.slice(), health: false, vorgangId: 'V1', planOk: true }); history.push({ role: 'user', text }); if (o && o.handled && o.text) history.push({ role: 'assistant', text: o.text }); return o; };
  let c = await say('60 Minuten, 4x die Woche, fortgeschritten, nur Kraft');
  ok(c.handled && c.buttons && c.text.indexOf(r.name) >= 0, 'Chat: Vorschlag mit Knopf');
  PK._leeren();   // neuer Prozess: Katalog muss nachgeladen werden
  zuweisAntworten = [{ ok: false, error: 'has_plan', plan: { name: 'Fit-Inn · Muskelaufbau · Anfänger · 60 Min', bis: '2027-01-28', gleich: false } }, { ok: true }];
  c = await say(PF.OPT_YES);
  ok(calls.zuweisen.length === 1 && calls.zuweisen[0].prog === PROG && !calls.zuweisen[0].ersetzen, 'Ja → Zuweisung des neuen Lena-Plans (ohne Ersetzen)');
  ok(c.buttons && c.text.indexOf(PF.REPLACE_MARK) === 0 && c.text.indexOf(r.name) >= 0, 'laufender Plan → Rückfrage wie A-0429');
  c = await say(PF.OPT_REPLACE);
  ok(calls.zuweisen.length === 2 && calls.zuweisen[1].prog === PROG && calls.zuweisen[1].ersetzen === true, '„Ja, ersetzen" → ersetzen:true');
  ok(/jetzt in deiner Technogym-App/.test(c.text) && c.text.indexOf('mw-plan-qr/') < 0, 'Bestätigung ohne Link/QR (A-0436)');
  delete process.env.WA_PLAN_WHO;

  // ── 5. Variante B „trainer": erst Freigabe, dann anlegen + Mitglied fragen ──
  process.env.WA_PLAN_INDIVIDUELL = 'trainer';
  await reset();
  out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  ok(out.ok && /Ein Trainer schaut ihn sich kurz an/.test(out.antwortText) && calls.anlegen.length === 0, 'B: nichts angelegt vor Trainer-Ok');
  const link = (notes.join('\n').match(/team-plan\.html\?id=([A-Za-z0-9_-]+)/) || [])[1];
  ok(link && mails.length === 1, 'B: Trainer bekommt Freigabe-Link');
  const gp = await TP.getProposal(link);
  ok(gp && gp.vorschau && gp.vorschau.einheiten.length === 2 && /Nur Langhantel/.test(gp.vorschau.fokus), 'B: Freigabeseite zeigt Plan');
  const d = await TP.decide({ id: link, entscheidung: 'frei', by: 'Harald' });
  ok(d.ok && d.angelegt && calls.anlegen.length === 1, 'B: nach Freigabe angelegt');
  ok(sent.length === 1 && /freigegeben/.test(sent[0]) && sent[0].indexOf(PF.CONFIRM_MARK + ' ' + r.name) >= 0 && /1\. Ja, in meine App/.test(sent[0]) && !/QR/.test(sent[0]), 'B: Mitglied bekommt Vorschlag zum Eintragen');
  ok(PF.route([{ role: 'assistant', text: sent[0] }], '1', TP.katAlle()).prog === PROG, 'B: „1" auf den Vorschlag → Zuweisung dieses Plans');
  ok((await TP.decide({ id: link, entscheidung: 'frei', by: 'Harald' })).error === 'already_freigegeben', 'B: nicht doppelt freigeben');
  // Ablehnen
  await reset();
  await WAG.execInfoTool(MEMBER.id, 'plan_custom', CHRIS, { planOk: true, vorgangId: 'V1' });
  const id2 = (notes.join('\n').match(/team-plan\.html\?id=([A-Za-z0-9_-]+)/) || [])[1];
  ok((await TP.decide({ id: id2, entscheidung: 'ab', by: 'Harald' })).status === 'abgelehnt' && calls.anlegen.length === 0, 'B: abgelehnt → nichts angelegt');
  delete process.env.WA_PLAN_INDIVIDUELL;

  console.log('wa-plan-individuell-a0433: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
