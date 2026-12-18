'use strict';
process.env.WA_PLAN_WARTESCHLANGE = '0';   // A-0457: dieser Test prüft den Ablauf OHNE Warteschlange (neuer Ablauf: tests/wa-plan-zuverlaessig-a0457)
// A-0445 (Markus 18.12.2026: „Die Sperre für Christopher mit seinem Trainingsplan ist doof! Hebe die auf generell"):
// Wünscht ein Mitglied SELBST einen Plan (Katalog oder individuell), legt Lena ihn direkt in die Technogym-App –
// ohne „Ja, in meine App"-Knopf und ohne „Soll ich deinen laufenden Plan ersetzen?" (Wunsch = Zustimmung,
// ersetzen:true an den Dienst). Erfolgsmeldung erst nach geprüftem Eintrag (Dienst ok), mit Hinweis auf den
// ersetzten Plan. Fehler → Trainer-Hinweis + Team-Notiz, kein QR/Link. Nur ein Vorschlag von Lena selbst behält
// den Ja-Knopf (das Ja gilt dann auch fürs Ersetzen). Schalter WA_PLAN_DIREKT=0 = alter Ablauf.
process.env.MAGICLINE_MODE = 'mock';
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

(async () => {
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const plan = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 45);
  const alt = TP.KAT.basis.find((p) => p.prog !== plan.prog);
  const wunsch = [{ role: 'user', text: 'Kannst du mir einen Trainingsplan erstellen?' }, { role: 'assistant', text: PF.whoChoice().text }];
  const send = () => toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 });

  // ── 1. Wunsch → Lena erstellt Plan → plan_send: sofort in die App, ohne Ja-Knopf, mit ersetzen:true ──
  ok(PF.directOn(), 'Schalter ohne Variable an');
  ok(PF.whoChoice().text.indexOf('nach deinem OK') < 0 && /lege ich dir direkt in deine Technogym-App/.test(PF.whoChoice().text), 'Wer-Frage verspricht kein OK mehr');
  await reset();
  answers = [{ ok: true }];
  let c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  let r = await c.say('Lena erstellt Plan');
  ok(svc.length === 1 && svc[0].prog === plan.prog && svc[0].ersetzen === true, 'Dienst sofort aufgerufen, ersetzen:true');
  ok(r.handled && !r.buttons, 'keine Knöpfe');
  ok(r.text.indexOf('Dein Plan „' + plan.name + '" ist jetzt in deiner Technogym-App unter „Training" ✅') === 0, 'Erfolgsmeldung: ' + r.text.slice(0, 80));
  ok(r.text.indexOf(PF.CONFIRM_MARK) < 0 && !/Soll ich|Mit „Ja"|ersetzen\?/.test(r.text), 'keine Rückfrage');
  ok(!/QR|https?:\/\//.test(r.text), 'kein QR, kein Link');
  ok(!/Er ersetzt/.test(r.text), 'ohne laufenden Plan kein Ersetzt-Hinweis');
  ok(warten.length === 1 && /Ich lege jetzt „/.test(warten[0]) && !/tausche/.test(warten[0]), 'Zwischenmeldung neutral („lege jetzt")');
  ok(notes.length === 0 && stats.indexOf('wa_plan_direkt') >= 0 && stats.indexOf('wa_plan_replace_ask') < 0, 'keine Team-Notiz, Zähler direkt, keine Ersetzen-Frage');

  // ── 2. Laufender Plan wird ersetzt → kurzer Hinweis, welcher ──
  await reset();
  answers = [{ ok: true, ersetzt: { name: alt.name, abgelaufen: false } }];
  c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(svc.length === 1 && svc[0].ersetzen === true, 'ein Aufruf, ersetzen:true');
  ok(r.text.indexOf('Er ersetzt deinen bisherigen Plan „' + alt.name + '".') > 0, 'nennt den ersetzten Plan');
  ok(!r.buttons && r.text.indexOf(PF.REPLACE_MARK) < 0, 'keine Ersetzen-Frage');
  await reset();   // Tageslimit 1 Zuweisung
  answers = [{ ok: true, ersetzt: { name: alt.name, abgelaufen: true } }];
  ok(/Er ersetzt deinen abgelaufenen Plan „/.test(TP.assignReply(await TP.planAssign({ memberId: MEMBER.id, prog: plan.prog, verified: true, ersetzen: true }), plan.prog, plan.name)), 'abgelaufener Plan wird so benannt');
  await reset();   // Tageslimit 1 Zuweisung
  answers = [{ ok: true, ersetzt: { name: 'x<script>\u0001', abgelaufen: 'ja' } }];
  const san = await TP.planAssign({ memberId: MEMBER.id, prog: plan.prog, verified: true, ersetzen: true });
  ok(san.ersetzt.name === 'xscript' && san.ersetzt.abgelaufen === false, 'Dienst-Name wird bereinigt');

  // ── 3. Genau dieser Plan läuft schon → nichts ändern, freundlich ──
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: plan.name, bis: '2027-02-01', gleich: true } }];
  c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(/schon in deiner Technogym-App ✅/.test(r.text) && /01\.02\.2027/.test(r.text) && !r.buttons, 'gleicher Plan → Hinweis, keine Knöpfe');
  ok(notes.length === 0, 'keine Team-Notiz');

  // ── 4. Dienst scheitert → Trainer-Hinweis + Team-Notiz, kein QR/Link, keine Erfolgsbehauptung ──
  for (const err of ['verify_failed', 'mw_ui', 'no_app_account']) {
    await reset();
    answers = [{ ok: false, error: err }];
    c = chat({ verified: false, planOk: true }, [send()]);
    c.history.push(...wunsch);
    r = await c.say('Lena erstellt Plan');
    ok(/Trainer hinterlegt/.test(r.text) && !/ist jetzt in deiner Technogym-App/.test(r.text) && !/QR|https?:\/\//.test(r.text), err + ': Trainer-Hinweis ohne QR');
    ok(notes.length === 1 && notes[0].indexOf(plan.name) >= 0 && notes[0].indexOf(err) >= 0, err + ': Team-Notiz');
  }
  await reset();
  answers = [{ ok: false, error: 'has_plan', plan: { name: alt.name, bis: '2027-02-01', gleich: false } }];   // alter Dienst ohne A-0445
  c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(!r.buttons && /Trainer/.test(r.text) && notes.length === 1, 'has_plan trotz ersetzen → Trainer + Notiz, keine Schleife');

  // ── 5. Gewicht fehlt → nachfragen (ohne „statt deines bisherigen Plans"), danach direkt mit ersetzen:true ──
  await reset();
  answers = [{ ok: false, error: 'needs_weight' }, { ok: true }];
  c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(r.text.indexOf(PF.WEIGHT_MARK) >= 0 && r.text.indexOf('statt deines bisherigen') < 0, 'Gewichtsfrage neutral');
  r = await c.say('82');
  ok(svc.length === 2 && svc[1].ersetzen === true && svc[1].gewicht === 82 && svc[1].prog === plan.prog, 'nach Gewicht: ersetzen:true + 82 kg');
  ok(/ist jetzt in deiner Technogym-App/.test(r.text), 'Erfolg nach Gewicht');

  // ── 6. Nummer nicht eindeutig erkannt → nichts eintragen, Trainer + Notiz ──
  await reset();
  c = chat({ verified: false, planOk: false }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(svc.length === 0 && notes.length === 1 && !r.buttons, 'nicht erkannt → kein Dienst, Team-Notiz');

  // ── 7. Lena schlägt von sich aus vor (kein Wunsch im Gespräch) → Ja-Knopf bleibt; Ja ersetzt ohne zweite Frage ──
  await reset();
  c = chat({ verified: false, planOk: true }, [send()]);
  r = await c.say('Was meint ihr, was passt zu mir?');
  ok(svc.length === 0 && r.text.indexOf(PF.CONFIRM_MARK) === 0 && titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', 'Vorschlag ohne Wunsch → Ja-Knopf');
  answers = [{ ok: true, ersetzt: { name: alt.name } }];
  r = await c.say('Ja, in meine App');
  ok(svc.length === 1 && svc[0].ersetzen === true, 'Ja → ersetzen:true (keine Ersetzen-Frage)');
  ok(/ist jetzt in deiner Technogym-App/.test(r.text) && /Er ersetzt deinen bisherigen Plan/.test(r.text) && !r.buttons, 'Ja → Erfolg mit Ersetzt-Hinweis');
  ok(PF.route([{ role: 'assistant', text: PF.confirmChoice({ name: plan.name }).text }], 'Nein, danke', { basis: TP.KAT.basis, individuell: [] }).mode === 'no', '„Nein, danke" bleibt Nein');

  // ── 8. Individueller Plan (Vorlieben-Dialog) → letzte Antwort legt ihn direkt an, mit Übungen ──
  await reset();
  process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.WA_PLAN_VORLIEBEN = '1';
  process.env.MW_BAU_URL = 'https://bridge.example.invalid/intern-api/mw-anlegen'; process.env.MW_KATALOG_URL = 'https://bridge.example.invalid/intern-api/mw-katalog';
  const out = await WAG.execInfoTool(MEMBER.id, 'plan_custom', { ziel: 'muskelaufbau', niveau: 'f', minuten: 60, beschwerden: false }, { planOk: true, vorgangId: 'V1', planWunsch: true });
  ok(out.frage && anlegen.length === 0 && svc.length === 0, 'Vorlieben-Fragen bleiben (nichts angelegt)');
  c = chat({ verified: false, planOk: true });
  c.history.push({ role: 'user', text: 'Ich hätte gern einen eigenen Plan mit Freihanteln' }, { role: 'assistant', text: out.choice.text });
  r = await c.say('Freihanteln');
  ok(r.text.indexOf(PV.CARDIO_MARK) >= 0, 'Cardio-Frage');
  answers = [{ ok: true }];
  r = await c.say('Laufband');
  ok(anlegen.length === 1 && svc.length === 1 && svc[0].ersetzen === true && svc[0].prog === katalog[0].prog, 'gebaut + direkt zugewiesen (ersetzen:true)');
  ok(!r.buttons && r.text.indexOf('Dein Plan „' + katalog[0].name + '" ist jetzt in deiner Technogym-App') === 0, 'Erfolgsmeldung zuerst');
  ok(/So sieht er aus:\n/.test(r.text) && /Gebaut nach deinen Vorlieben: Freihanteln · Cardio: Laufband/.test(r.text), 'Übungen + Vorlieben stehen dabei');
  ok(r.text.indexOf(PF.CONFIRM_MARK) < 0 && !/QR|https?:\/\//.test(r.text), 'kein Ja-Knopf, kein QR/Link');
  ok(warten.length === 1 && /baue dir jetzt .* und lege ihn dann in deine Technogym-App/.test(warten[0]), 'eine Zwischenmeldung für Bauen + Eintragen');

  // individueller Plan per Modell (plan_custom, alle Vorlieben genannt) → direkt
  await reset();
  answers = [{ ok: true }];
  c = chat({ verified: false, planOk: true }, [toolUse('plan_custom', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45, geraete: 'geraete', cardio: 'run', beschwerden: false })]);
  r = await c.say('Mach mir bitte einen Trainingsplan nur an Geräten mit Laufband, Muskelaufbau, 45 Minuten');
  ok(r.text.indexOf(PF.WHO_MARK) >= 0, 'neuer Wunsch → erst Wer-Frage (bleibt)');
  r = await c.say('Lena erstellt Plan');
  ok(anlegen.length === 1 && svc.length === 1 && svc[0].ersetzen === true && /ist jetzt in deiner Technogym-App/.test(r.text) && !r.buttons, 'plan_custom per Modell → direkt');
  delete process.env.WA_PLAN_INDIVIDUELL; delete process.env.WA_PLAN_VORLIEBEN; delete process.env.MW_BAU_URL; delete process.env.MW_KATALOG_URL;

  // ── 9. Systemregel + Werkzeug-Beschreibung ohne Ja-Knopf-Pflicht ──
  const sys = WAG.buildSys(false, '', null);
  ok(/legt das Werkzeug ihn sofort in seine Technogym-App/.test(sys) && !/löst NUR der Knopf/.test(sys) && !/Knopf „Ja, in meine App“/.test(sys), 'Systemregel: direkt, kein Ja-Knopf');
  ok(WAG.activeTools({}).find((t) => t.name === 'plan_send').description.indexOf('Ja, in meine App') < 0, 'plan_send-Beschreibung ohne Ja-Knopf');
  ok(WAG.activeTools({}).every((t) => t.name !== 'plan_assign'), 'plan_assign bleibt für das Modell gesperrt');

  // ── 10. Rückweg: WA_PLAN_DIREKT=0 → wieder Vorschlag mit Ja-Knopf + Ersetzen-Frage ──
  process.env.WA_PLAN_DIREKT = '0';
  await reset();
  c = chat({ verified: false, planOk: true }, [send()]);
  c.history.push(...wunsch);
  r = await c.say('Lena erstellt Plan');
  ok(svc.length === 0 && titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', 'Schalter aus → Ja-Knopf');
  answers = [{ ok: false, error: 'has_plan', plan: { name: alt.name, bis: '2027-01-31', gleich: false } }];
  r = await c.say('Ja, in meine App');
  ok(svc.length === 1 && svc[0].ersetzen === undefined && titles(r).join('|') === 'Ja, ersetzen|Nein, behalten', 'Schalter aus → Ersetzen-Frage');
  ok(/nach deinem OK/.test(PF.whoChoice().text) && /löst NUR der Knopf/.test(WAG.buildSys(false, '', null)), 'Schalter aus → alte Texte');
  delete process.env.WA_PLAN_DIREKT;

  console.log('wa-plan-direkt-a0445: ' + n + ' Prüfungen OK');
})().catch((e) => { console.error(e); process.exit(1); });
