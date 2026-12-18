'use strict';
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0428: Christopher (18.12.) war nur über seine Nummer erkannt (kein alter Bestätigungs-Link) →
// Lena zeigte keinen „Ja"-Knopf, schickte nur QR-Links und erfand später zwei Plan-Links.
// Jetzt: per Nummer erkannte Mitglieder (planOk) bekommen Vorschlag + Zuweisung; erfundene Plan-Links
// fliegen aus jeder WhatsApp-Antwort.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_PLAENE; delete process.env.WA_PLAN_WHO; delete process.env.WA_PLAN_CONFIRM; delete process.env.WA_PLAN_WEIGHT_ASK; delete process.env.WA_PLAN_CUSTOM; delete process.env.WA_PLAN_ASSIGN; delete process.env.WA_PLAN_NUR_BESTAETIGT;
const assert = require('assert');
const fs = require('fs');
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
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true }) });

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const WAG = require('../lib/waAgent');
const WF = require('../lib/waFormat');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const titles = (r) => (r.buttons ? r.buttons.options.map((o) => o.title) : []);

function chat(o) {
  const history = []; let script = [];
  AI.hasAI = true;
  AI.messagesRaw = async () => { const r = script.shift(); if (!r) throw new Error('kein Skript mehr'); return r; };
  return {
    history, script: (a) => { script = a; },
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
  const svc = []; let svcAnswer = { ok: true };
  global.fetch = async (u, o) => { svc.push(JSON.parse(o.body)); return { status: 200, json: async () => svcAnswer }; };
  const plan = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 45);

  // ── Christophers Weg: nur per Nummer erkannt (verified=false, planOk=true) ──
  let c = chat({ verified: false, planOk: true });
  await c.say('Erstelle mir einen neuen Trainingsplan');
  c.script([toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 })]);
  let r = await c.say('Lena erstellt Plan');
  ok(r.handled && titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', 'per Nummer erkannt → Vorschlag mit „Ja, in meine App" (A-0436: kein QR)');
  ok(svc.length === 0, 'vor dem Ja nichts im Technogym-Konto');
  r = await c.say('Ja, in Technogym-App');
  ok(svc.length === 1 && svc[0].prog === plan.prog && svc[0].ml === String(MEMBER.id), 'Ja → Zuweisung an den Dienst');
  ok(/ist jetzt in deiner Technogym-App/.test(r.text), 'Bestätigung „Plan ist jetzt in deiner App"');

  // Fehler-Weg: kein Link als Lösung, Trainer-Hinweis + Team-Notiz
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);
  svc.length = 0; notes.length = 0; svcAnswer = { ok: false, error: 'no_app_account' };
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'assistant', text: PF.confirmChoice({ name: plan.name, zielDe: 'Muskelaufbau', niveauDe: 'Fortgeschritten', min: 45 }).text });
  r = await c.say('Ja, in Technogym-App');
  ok(svc.length === 1 && /Trainer hinterlegt/.test(r.text) && !/plan-qr|\/t\/ltp\//.test(r.text), 'Dienst-Fehler → Trainer-Hinweis, kein Link/QR als Lösung');
  ok(notes.length === 1 && /bitte manuell in MyWellness zuweisen/.test(notes[0]), 'Dienst-Fehler → Team-Notiz im Postfach');

  // ohne planOk und ohne verified bleibt es beim alten Weg (z. B. Website-Chat, unbekannte Nummer)
  svc.length = 0;
  const ps = await WAG.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 }, { verified: false });
  ok(ps.ok && !ps.choice, 'ohne Erkennung kein Zuweisen-Knopf');
  const ps2 = await WAG.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 }, { verified: false, planOk: true });
  ok(ps2.ok && ps2.choice && ps2.choice.buttons, 'execInfoTool mit planOk → Vorschlag mit Knopf');

  // ── waAssistant: planOk nur für erkannte Mitglieder, Schalter für den alten Stand ──
  const src = fs.readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  ok(/const planOk = verified \|\| \(process\.env\.WA_PLAN_NUR_BESTAETIGT !== '1' && !\/\^wa\/i\.test\(String\(memberId\)\)\)/.test(src), 'planOk = bestätigt ODER per Nummer erkanntes Mitglied (Schalter WA_PLAN_NUR_BESTAETIGT=1)');
  ok(/tryAction\(\{[^}]*planOk: planOk/.test(src), 'planOk geht an tryAction');
  ok(!/setVerified\([^)]*planOk/.test(src), 'planOk setzt nie den Bestätigungs-Status (Hotline-Faktor)');

  // ── Erfundene Plan-Links (Christopher 18.12. 10:36) ──
  const fake = 'Perfekt! Hier sind deine zwei Pläne:\n\n*Plan 1: Oberkörper*\nQR-Code: https://mitglieder.fit-inn-trier.de/assets/plan-qr/a7f2c1b3-9e4d-42f8-b9c2-d1e5f8a3c6b9.png\n\n*Plan 2: Unterkörper*\nQR-Code: https://mitglieder.fit-inn-trier.de/assets/plan-qr/b8g3d2c4-0f5e-53g9-c0d3-e2f6g9b4d7c0.png';
  const out = WF.toWhatsApp(fake);
  ok(!/plan-qr/.test(out), 'erfundene QR-Links werden entfernt');
  ok(/Trainer zusammen/.test(out) && /Trainingsplanung/.test(out), 'statt erfundener Links: Hinweis auf Trainer/Termin');
  const real = 'Dein Plan: ' + TP.ltpUrl(plan.prog) + '\nQR-Code: ' + TP.qrUrl(plan.prog);
  ok(WF.toWhatsApp(real) === real, 'echte Katalog-Links bleiben unverändert');
  ok(WF.toWhatsApp(TP.anleitung(plan.name, plan.prog)) === TP.anleitung(plan.name, plan.prog), 'Trainer-Hinweis (A-0436) bleibt unverändert');
  ok(!/\/t\/ltp\//.test(WF.toWhatsApp('Link: http://s.technogym.com/t/ltp/12345678-aaaa-bbbb-cccc-1234567890ab?f=fitinntrier')), 'erfundene Technogym-Links werden entfernt');
  ok(WF.toWhatsApp('Hallo *du*') === 'Hallo *du*', 'Texte ohne Plan-Links unverändert');

  console.log('wa-plan-zuweisung-a0428: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
