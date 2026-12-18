'use strict';
process.env.WA_PLAN_WARTESCHLANGE = '0';   // A-0457: dieser Test prüft den Ablauf OHNE Warteschlange (neuer Ablauf: tests/wa-plan-zuverlaessig-a0457)
// A-0432 (Markus 18.12., WhatsApp Christopher):
//  1) Lena erfand „zwei Pläne“ samt QR-Links (b8g3d2c4-0f5e-53g9-…) → Plan-Links nur aus Werkzeug-Ergebnissen, sonst wird die Nachricht blockiert.
//  2) „Ja, ersetzen“ → Zentrale brach nach 48 s ab („dauert länger“), die echte Dienst-Antwort kam 1 s später → 110 s außerhalb von Vercel + Zwischenmeldung.
//  3) Auf „QR“ kam nur ein Link → QR-Code zusätzlich als Bild (WhatsApp-Medium).
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_NUR_BESTAETIGT', 'WA_PLAN_ERSETZEN',
  'WA_PLAN_LINK_GUARD', 'WA_PLAN_QR_BILD', 'WA_PLAN_WARTEN', 'MW_ASSIGN_TIMEOUT_MS', 'VERCEL', 'WA_PLAN_PROFIL'].forEach((k) => { delete process.env[k]; });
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
const sent = [];   // was beim Mitglied ankommt (Reihenfolge!)
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text) => { sent.push({ t: 'text', text }); return { ok: true }; } });
const WA = require('../lib/whatsapp');
WA.sendImage = async (phone, img) => { sent.push({ t: 'bild', phone, url: img.url, caption: img.caption }); return { ok: true }; };

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PF = require('../lib/waPlanFlow');
const WAG = require('../lib/waAgent');
const WAA = require('../lib/waAssistant');
const Fmt = require('../lib/waFormat');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };

// Christophers Nachricht vom 18.12. 11:36 (wörtlich, Links ausgedacht)
const FAKE = 'Perfekt! Hier sind deine zwei Pläne:\n\n*Plan 1: Fit-Inn · Muskelaufbau · Fortgeschritten · Oberkörper · 45 Min*\nQR-Code: https://mitglieder.fit-inn-trier.de/assets/plan-qr/a7f2c1b3-9e4d-42f8-b9c2-d1e5f8a3c6b9.png\n\n' +
  '*Plan 2: Fit-Inn · Muskelaufbau · Fortgeschritten · Unterkörper · 45 Min*\nQR-Code: https://mitglieder.fit-inn-trier.de/assets/plan-qr/b8g3d2c4-0f5e-53g9-c0d3-e2f6g9b4d7c0.png\n\nSo laden sie in die Technogym-App: …';

(async () => {
  const plan = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 45);
  const echt = TP.qrUrl(plan.prog);

  // ── 1. Prüfung der Plan-Links ──
  let g = TP.planLinkGuard(FAKE, new Set());
  ok(g.blocked && g.text === TP.BLOCK_TEXT && g.bad === 2, 'erfundene QR-Links (Christopher 18.12.) → ganze Nachricht blockiert');
  ok(!/Plan 1|Plan 2|plan-qr/.test(g.text), 'nichts vom erfundenen Inhalt bleibt stehen');
  ok(/Trainingsplanung/.test(g.text) && /Technogym-App/.test(g.text), 'Ersatztext: fertige Pläne + Termin Trainingsplanung');
  ok(TP.planLinkGuard('Plan: ' + echt, TP.progsIn({ prog: plan.prog })).blocked === true, 'A-0436: auch ein echter Link aus dem Werkzeug-Ergebnis wird blockiert (kein QR mehr)');
  process.env.WA_PLAN_QR_BILD = '1';
  ok(TP.planLinkGuard('Plan: ' + echt, TP.progsIn({ prog: plan.prog })).blocked === false, 'WA_PLAN_QR_BILD=1: echter Link aus dem Werkzeug-Ergebnis geht durch (Stand A-0432)');
  delete process.env.WA_PLAN_QR_BILD;
  ok(TP.planLinkGuard('Plan: ' + echt, new Set()).blocked === true, 'echter Katalog-Link, aber NICHT aus einem Werkzeug → blockiert');
  ok(TP.planLinkGuard('QR: /assets/plan-qr/' + plan.prog + '.png', new Set()).blocked, 'relativer Pfad wird erkannt');
  ok(TP.planLinkGuard('https://s.technogym.com/t/ltp/1234abcd', new Set([plan.prog])).blocked, 'ausgedachter Technogym-Link wird erkannt');
  ok(TP.planLinkGuard('https://andere-seite.de/plan-qr/' + plan.prog + '.png', new Set()).blocked, 'anderer Host wird erkannt');
  ok(TP.planLinkGuard('Gern! Wie viel Zeit hast du pro Training?', new Set()).blocked === false, 'Text ohne Plan-Link bleibt unverändert');
  const fremd = '11111111-2222-4333-8444-555555555555';
  ok(TP.planLinkGuard('https://mitglieder.fit-inn-trier.de/assets/plan-qr/' + fremd + '.png', new Set([fremd])).blocked, 'gültige UUID aus Werkzeug, aber nicht im Katalog → blockiert');
  process.env.WA_PLAN_LINK_GUARD = '0';
  ok(TP.planLinkGuard(FAKE, new Set()).blocked === false, 'Schalter WA_PLAN_LINK_GUARD=0 = alter Stand');
  delete process.env.WA_PLAN_LINK_GUARD;
  ok(TP.progsIn({ a: [{ prog: plan.prog.toUpperCase() }], t: 'x ' + fremd }).size === 2, 'progsIn findet IDs im Werkzeug-Ergebnis (auch groß geschrieben)');

  // ── 2. tryAction: Modell schreibt selbst Plan-Links ──
  AI.hasAI = true;
  stats.length = 0;
  AI.messagesRaw = async () => ({ ok: true, content: [{ type: 'text', text: FAKE }] });
  const hist = [{ role: 'assistant', text: PF.whoChoice().text }, { role: 'user', text: 'Lena erstellt Plan' }, { role: 'assistant', text: 'Soll ich dir zwei separate Pläne machen?' }];
  process.env.WA_PLAN_WHO = '0';   // Wer-Frage überspringen – hier geht es um den Modelltext
  let r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Erstelle mir einen Trainingsplan als Split, nur Langhantel', history: hist, health: false, vorgangId: 'V1' });
  ok(r && r.handled && r.text === TP.BLOCK_TEXT, 'Modell-Freitext mit erfundenen Plänen wird ersetzt');
  ok(stats.indexOf('wa_plan_link_blocked') >= 0, 'Zähler wa_plan_link_blocked');
  delete process.env.WA_PLAN_WHO;

  // Modell ruft plan_send und gibt den Werkzeug-Text weiter → seit A-0436 ohne Link/QR (Trainer-Hinweis)
  process.env.WA_PLAN_CONFIRM = '0';
  let step = 0, toolText = '';
  AI.messagesRaw = async (o) => {
    step++;
    if (step === 1) return { ok: true, content: [{ type: 'tool_use', id: 't1', name: 'plan_send', input: { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 } }] };
    const last = o.messages[o.messages.length - 1];
    toolText = JSON.parse(last.content[0].content).antwortText || '';
    return { ok: true, content: [{ type: 'text', text: toolText }] };
  };
  r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Muskelaufbau, Fortgeschritten, 45 Minuten', history: hist, health: false, vorgangId: 'V1' });
  ok(r && r.handled && toolText && r.text === toolText && r.text.indexOf(echt) < 0 && /Trainer hinterlegt/.test(r.text), 'A-0436: plan_send-Text (ohne Link/QR) geht unverändert durch');
  delete process.env.WA_PLAN_CONFIRM;

  // Coach (ohne Werkzeuge): Antwort mit Plan-Link → blockiert
  ok((await WAG.guardModelText('Scan den hier: ' + echt, new Set(), MEMBER.id)) === TP.BLOCK_TEXT, 'Coach-Antwort mit Plan-Link (keine Werkzeuge) → blockiert');

  // Prompt-Regel
  const src = require('fs').readFileSync(path.join(ROOT, 'lib/waAgent.js'), 'utf8');
  ok(/Plan-Links, QR-Codes und Plan-Nummern schreibst du NIE selbst/.test(src) && /QR-Codes und Plan-Links bietest du NIE an/.test(src) && !/Behaupte nie, du könntest keine QR-Codes schicken/.test(src), 'Systemregel gegen erfundene Pläne; A-0436: kein QR-Angebot');

  // toWhatsApp-Filter (A-0428) bleibt als letzte Sicherung
  ok(Fmt.toWhatsApp(FAKE).indexOf('b8g3d2c4') < 0, 'toWhatsApp filtert weiterhin unbekannte IDs');

  // ── 3. QR als Bild – seit A-0436 nur noch hinter WA_PLAN_QR_BILD=1 ──
  const anl = TP.anleitung(plan.name, plan.prog);
  ok(!/QR|plan-qr|Scanner/.test(anl) && /Trainer hinterlegt/.test(anl), 'A-0436: „Anleitung" ist jetzt der Trainer-Hinweis ohne QR');
  const mitQr = 'Code: ' + echt;
  const img = TP.qrImageFromText(mitQr);
  ok(img && img.url === echt && img.caption.indexOf(plan.name) >= 0, 'QR-Bild-Erkennung (für den Rückweg) unverändert');
  ok(TP.qrImageFromText(FAKE) === null, 'erfundene IDs → kein Bild');
  sent.length = 0;
  await WAA.sendPlanQr('491700000000', mitQr);
  ok(sent.length === 0, 'A-0436: standardmäßig kein QR-Bild mehr');
  process.env.WA_PLAN_QR_BILD = '1';
  await WAA.sendPlanQr('491700000000', mitQr);
  ok(sent.length === 1 && sent[0].t === 'bild' && sent[0].url === echt, 'WA_PLAN_QR_BILD=1: sendPlanQr schickt das QR-Bild (Rückweg)');
  sent.length = 0;
  await WAA.sendPlanQr('491700000000', 'Gern, wie viel Zeit hast du?');
  ok(sent.length === 0, 'ohne QR-Link kein Bild');
  delete process.env.WA_PLAN_QR_BILD;

  // „QR“ nach der Zeitüberschreitungs-Meldung → Erklärung + Angebot, kein Code (A-0436)
  const vorschlag = PF.confirmChoice({ name: plan.name, zielDe: 'Muskelaufbau', niveauDe: 'Fortgeschritten', min: 45 }).text;
  const nachTimeout = TP.assignReply({ ok: false, error: 'bridge_timeout' }, plan.prog, plan.name);
  ok(!/QR/.test(nachTimeout) && /Trainer/.test(nachTimeout), 'A-0436: Zeitüberschreitung nennt keinen QR-Code');
  AI.messagesRaw = async () => { throw new Error('Modell darf hier nicht gefragt werden'); };
  r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'QR', history: [{ role: 'assistant', text: vorschlag }, { role: 'user', text: 'Ja, in meine App' }, { role: 'assistant', text: nachTimeout }], health: false, vorgangId: 'V1', planOk: true });
  ok(r && r.handled && !TP.qrImageFromText(r.text) && r.text.indexOf(PF.NO_QR) >= 0 && r.buttons && r.buttons.options[0].title === PF.OPT_YES, '„QR“ → kurze Erklärung + „Ja, in meine App“');

  // ── 4. Zeitlimit + Zwischenmeldung beim Ersetzen ──
  ok(TP.assignTimeoutDefault() === 110000, 'Zentrale (kein Vercel): 110 s');
  process.env.VERCEL = '1'; ok(TP.assignTimeoutDefault() === 48000, 'Vercel: weiter 48 s'); delete process.env.VERCEL;

  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const svc = []; let answers = [];
  global.fetch = async (u, o) => { sent.push({ t: 'dienst' }); svc.push(JSON.parse(o.body)); const a = answers.shift() || { ok: true }; return { status: 200, json: async () => a }; };
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);
  const frage = PF.replaceChoice({ name: 'Fit-Inn · Muskelaufbau · Anfänger · 60 Min · Laufband - Niveau 1', bis: '2027-01-28' }, plan.name).text;
  const verlauf = [{ role: 'assistant', text: vorschlag }, { role: 'user', text: 'Ja, in Technogym-App' }, { role: 'assistant', text: frage }];
  answers = [{ ok: false, error: 'verify_failed' }];
  sent.length = 0; notes.length = 0;
  r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Ja, ersetzen', history: verlauf, health: false, vorgangId: 'V1', planOk: true });
  ok(svc.length === 1 && svc[0].ersetzen === true, '„Ja, ersetzen“ → Dienst mit ersetzen:true');
  ok(sent[0] && sent[0].t === 'text' && /dauert etwa eine Minute/.test(sent[0].text) && sent[1] && sent[1].t === 'dienst', 'Zwischenmeldung VOR dem Dienst-Aufruf');
  ok(/tausche deinen Plan jetzt gegen „/.test(sent[0].text), 'Zwischenmeldung sagt „tauschen“');
  ok(!/dauert länger/.test(r.text) && /Trainer hinterlegt/.test(r.text), 'verify_failed → ehrlicher Trainer-Hinweis, nicht „dauert länger“');
  ok(notes.length === 1 && /verify_failed/.test(notes[0]), 'Team-Notiz mit Fehlercode');
  process.env.WA_PLAN_WARTEN = '0';
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);
  answers = [{ ok: true }]; sent.length = 0;
  r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Ja, ersetzen', history: verlauf, health: false, vorgangId: 'V1', planOk: true });
  ok(sent[0] && sent[0].t === 'dienst' && /ist jetzt in deiner Technogym-App/.test(r.text), 'Schalter WA_PLAN_WARTEN=0 → keine Zwischenmeldung');
  delete process.env.WA_PLAN_WARTEN;

  console.log('wa-plan-fix-a0432: ' + n + ' Prüfungen OK');
})().catch((e) => { console.error('FEHLER', e && e.message); process.exit(1); });
