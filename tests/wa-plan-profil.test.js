'use strict';
process.env.WA_PLAN_DIREKT = '0';   // A-0445: dieser Test prüft den alten Ablauf (Ja-Knopf/Ersetzen-Frage) = Rückweg-Schalter
// A-0418: Trainingsplan per WhatsApp nutzt gespeicherte Antworten (Fragebogen/Onboarding/frühere Pläne) und fragt nur
// „Stimmt das noch?". Ende-zu-Ende wie im Webhook (Verlauf ohne aktuelle Nachricht), Modell geskriptet, Zuweisung als Stub.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.WA_PLAENE; delete process.env.WA_PLAN_WHO; delete process.env.WA_PLAN_CONFIRM; delete process.env.WA_PLAN_WEIGHT_ASK; delete process.env.WA_PLAN_CUSTOM; delete process.env.WA_PLAN_ASSIGN;
delete process.env.WA_PLAN_PROFIL;
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1212753500, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', {
  rateLimit: async () => true,
  createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER,
});
const bumps = [];
inject('lib/opsStat.js', { bump: async (k) => { bumps.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}) });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true }) });
inject('lib/privacy.js', { recordConsent: async () => ({}), definition: () => ({ text: 'Darf ich dir ein paar Fragen stellen?' }) });

const AI = require('../lib/ai');
const PF = require('../lib/waPlanFlow');
const PP = require('../lib/waPlanProfil');
const P = require('../lib/memberProfile');
const KL = require('../lib/waKennenlernen');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const req = { headers: { host: 'x.test' } };

async function setProfile(raw) { await MR.store.redisPipeline([['SET', P.MKEY(MEMBER.id), JSON.stringify(raw)]]); }
async function clearAll() { await MR.store.redisPipeline([['DEL', P.MKEY(MEMBER.id)], ['DEL', KL.STATE_KEY(MEMBER.id)]]); }

function chat(opts) {
  opts = opts || {};
  const history = []; const calls = []; let script = [];
  AI.hasAI = true;
  AI.messagesRaw = async (o) => { calls.push(o); const r = script.shift(); if (!r) throw new Error('kein Skript mehr'); return r; };
  return {
    calls, history,
    script: (arr) => { script = arr; },
    async say(text) {
      // wie im echten Webhook: die neue Nachricht fehlt im geladenen Verlauf
      const before = calls.length;
      const r = await WAG.tryAction({ req, memberId: MEMBER.id, question: text, history: history.slice(), health: false, verified: opts.verified !== false, vorgangId: 'V1' });
      history.push({ role: 'user', text });
      if (r && r.handled && r.text) history.push({ role: 'assistant', text: r.text });
      r.aiCalls = calls.length - before;
      r.lastCall = calls[calls.length - 1] || null;
      return r;
    },
  };
}
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const titles = (r) => r.buttons.options.map((o) => o.title);

(async () => {
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const svc = []; let svcAnswer = { ok: true };
  global.fetch = async (u, o) => { svc.push(JSON.parse(o.body)); return { status: 200, json: async () => svcAnswer }; };

  // ── Bausteine ──
  [PP.OPT_OK, PP.OPT_CHANGE].concat(PP.CHG.map((c) => c[0])).forEach((t) => ok(t.length <= 24, t + ' passt in einen Knopf'));
  const k = PP.known(P.sanitize({ goal: 'Abnehmen', exp: 'einsteiger', freq: 3, planMin: 45 }));
  ok(k.ziel === 'abnehmen' && k.niveau === 'a' && k.minuten === 45 && k.tage === 3, 'Profil → Ziel/Niveau/Zeit/Tage');
  ok(PP.known(P.sanitize({ goal: 'Definieren' })).ziel === null, 'mehrdeutiges Ziel wird nicht geraten');
  ok(PP.missing(PP.known(P.sanitize({ goal: 'Muskelaufbau' }))).join() === 'niveau,minuten', 'fehlende Felder erkannt');
  ok(!PP.usable(PP.known(P.sanitize({}))), 'leeres Profil → kein Abgleich');
  ok(PP.known(P.sanitize({ goal: 'Abnehmen', health: { consent: false, items: ['Rücken'] } })).achten.length === 0, 'ohne Gesundheits-Einwilligung keine Beschwerden');
  ok(PP.known(P.sanitize({ goal: 'Abnehmen', health: { consent: true, items: ['Rücken'] } })).achten[0] === 'Rücken', 'mit Einwilligung: Rücken');
  const ap = PP.applyPlan({ goal: 'Fit bleiben', exp: 'einsteiger' }, { ziel: 'muskelaufbau', niveau: 'f', minuten: 30 });
  ok(ap.planZiel === 'muskelaufbau' && ap.goal === 'Muskelaufbau' && ap.exp === 'gelegentlich' && ap.planMin === 30, 'Plan schreibt Ziel/Niveau/Zeit zurück');
  ok(PP.applyPlan({ goal: 'Gesundheit & Longevity' }, { ziel: 'fit', niveau: 'a', minuten: 45 }).goal === 'Gesundheit & Longevity', 'gleichbedeutendes Ziel wird nicht überschrieben');
  ok(PP.confirmedWeight({ weightKg: 80, planOk: Date.now() }) === 80 && PP.confirmedWeight({ weightKg: 80 }) === null && PP.confirmedWeight({ weightKg: 80, planOk: Date.now() - 3 * 86400e3 }) === null, 'Profil-Gewicht nur frisch bestätigt');
  ok(PP.route([{ role: 'assistant', text: 'x ' + PP.PROFILE_MARK }], 'Wann habt ihr heute offen?') === null, 'freie Frage im Abgleich → normal beantworten');

  // ── Schalter AUS: alter Ablauf, auch mit vollem Profil ──
  await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 45 });
  let c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  c.script([toolUse('present_options', { text: 'Was ist dein Ziel?', options: ['Muskelaufbau', 'Abnehmen'] })]);
  let r = await c.say('Lena erstellt Plan');
  ok(r.aiCalls === 1 && r.lastCall.system.indexOf(PF.HINT.lena.slice(0, 40)) >= 0, 'Schalter aus → Modell fragt wie bisher');
  const before = JSON.parse((await MR.store.redisPipeline([['GET', P.MKEY(MEMBER.id)]]))[0]);
  ok(!before.planOk, 'Schalter aus → Profil unverändert');

  process.env.WA_PLAN_PROFIL = '1';

  // ── 1) Profil vollständig + „Passt so" → Vorschlag ohne Modell, nur noch „Ja"-Knopf ──
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', freq: 3, planMin: 45, weightKg: 82 });
  c = chat();
  r = await c.say('Erstelle mir einen Trainingsplan');
  ok(titles(r).join('|') === 'Lena erstellt Plan|Termin mit Trainer', 'Wer-Frage bleibt');
  r = await c.say('Lena erstellt Plan');
  ok(r.aiCalls === 0 && titles(r).join('|') === 'Passt so|Hat sich was geändert', '„Stimmt das noch?" mit 2 Knöpfen, ohne Modell');
  ok(/Ziel Abnehmen · Anfänger · 3× pro Woche · 45 Min pro Training · 82 kg/.test(r.text) && /Stimmt das noch\?/.test(r.text), 'Zusammenfassung in einer Zeile');
  r = await c.say('Passt so');
  ok(r.aiCalls === 0 && titles(r).join('|') === 'Ja, in meine App|Anderen Plan|Nein, danke', '„Passt so" → direkt Plan-Vorschlag mit Ja-Knopf');
  ok(/Abnehmen · Anfänger · 45 Min/.test(r.text), 'Vorschlag = gespeicherte Angaben');
  let prof = await P.get(MEMBER.id);
  ok(prof.planOk > 0 && prof.planZiel === 'abnehmen' && prof.planMin === 45, '„Passt so" + Plan im Profil gemerkt');
  r = await c.say('Ja, in Technogym-App');
  ok(svc.length === 1 && svc[0].gewicht === 82, 'Zuweisung nutzt das mit „Passt so" bestätigte Gewicht');
  ok(bumps.indexOf('wa_plan_profil_check') >= 0 && bumps.indexOf('wa_plan_profil_ok') >= 0, 'Zähler ohne Inhalte');

  // ── 2) Profil teilweise (Fragebogen: Ziel + Erfahrung, keine Zeit) → nur Zeit fragen ──
  await clearAll(); await setProfile({ goal: 'Muskelaufbau', exp: 'gelegentlich', freq: 4, kl: { v: 'x', at: 1 } });
  c = chat();
  await c.say('Ich will einen Trainingsplan');
  r = await c.say('Lena erstellt Plan');
  ok(/Ziel Muskelaufbau · Fortgeschritten · 4× pro Woche/.test(r.text) && r.aiCalls === 0, 'teilweise: Zusammenfassung');
  // A-0456: fehlt nur die Zeit, fragt der Code selbst (feste Frage, kein Modell) – die Antwort geht fest an plan_send
  r = await c.say('Passt so');
  ok(r.aiCalls === 0 && r.text.indexOf(PP.MIN_MARK) === 0 && titles(r).join('|') === '30 Minuten|45 Minuten|60 Minuten', 'nur die Zeit wird gefragt (fest, ohne Modell)');
  r = await c.say('60 Minuten');
  ok(r.aiCalls === 0 && titles(r)[0] === 'Ja, in meine App' && /Muskelaufbau · Fortgeschritten · 60 Min/.test(r.text), 'Zeit-Antwort → Vorschlag ohne Modell');
  prof = await P.get(MEMBER.id);
  ok(prof.planMin === 60 && prof.planZiel === 'muskelaufbau' && prof.exp === 'gelegentlich', 'neue Zeit im Profil gespeichert');
  // alter Weg (Schalter WA_PLAN_ZEIT_FEST=0): Modell fragt die Zeit, Bekanntes geht als Hinweis mit
  process.env.WA_PLAN_ZEIT_FEST = '0';
  await clearAll(); await setProfile({ goal: 'Muskelaufbau', exp: 'gelegentlich', freq: 4, kl: { v: 'x', at: 1 } });
  c = chat();
  await c.say('Ich will einen Trainingsplan');
  await c.say('Lena erstellt Plan');
  c.script([toolUse('present_options', { text: 'Wie viel Zeit hast du pro Training?', options: ['30 Min', '45 Min', '60 Min'] })]);
  r = await c.say('Passt so');
  ok(r.aiCalls === 1 && /NUR nach: Zeit pro Training/.test(r.lastCall.system) && !/NUR nach: Ziel/.test(r.lastCall.system), 'Schalter aus: Modell fragt nur die Zeit');
  ok(/ziel=muskelaufbau/.test(r.lastCall.system) && /niveau=f/.test(r.lastCall.system), 'Bekanntes geht als „nicht erneut fragen" mit');
  ok(r.lastCall.tool_choice && r.lastCall.tool_choice.type === 'any', 'Werkzeug erzwungen (kein Rückfall auf Coach)');
  delete process.env.WA_PLAN_ZEIT_FEST;

  // ── 3) Profil leer → wie bisher ──
  await clearAll();
  c = chat();
  await c.say('Trainingsplan bitte');
  c.script([toolUse('present_options', { text: 'Was ist dein Ziel?', options: ['Muskelaufbau', 'Abnehmen'] })]);
  r = await c.say('Lena erstellt Plan');
  ok(r.aiCalls === 1 && r.lastCall.system.indexOf(PF.HINT.lena.slice(0, 40)) >= 0 && !/Stimmt das noch/.test(r.text), 'leeres Profil → Ziel/Niveau/Zeit wie bisher');

  // ── 4) „Hat sich was geändert" → „Was?" → nur Ziel neu ──
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 30 });
  c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  await c.say('Lena erstellt Plan');
  r = await c.say('Hat sich was geändert');
  ok(r.aiCalls === 0 && titles(r).join('|') === 'Ziel|Niveau|Zeit pro Training|Mehreres' && /Was hat sich geändert\?/.test(r.text), 'Änderungs-Frage mit Knöpfen');
  c.script([toolUse('present_options', { text: 'Was ist jetzt dein Ziel?', options: ['Muskelaufbau', 'Abnehmen', 'Fit & gesund'] })]);
  r = await c.say('Ziel');
  ok(/NUR nach: Ziel\./.test(r.lastCall.system) && /niveau=a/.test(r.lastCall.system) && /minuten=30/.test(r.lastCall.system), 'nur Ziel neu, Niveau + Zeit bleiben');
  c.script([toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'a', minuten: 30 })]);
  r = await c.say('Muskelaufbau');
  prof = await P.get(MEMBER.id);
  ok(prof.goal === 'Muskelaufbau' && prof.planZiel === 'muskelaufbau', 'Profil aktualisiert (Ziel)');

  // ── 5) Änderung frei geschrieben ──
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 45 });
  c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  await c.say('Lena erstellt Plan');
  c.script([toolUse('plan_send', { ziel: 'abnehmen', niveau: 'a', minuten: 30 })]);
  r = await c.say('Nur noch 30 Minuten Zeit, sonst alles gleich');
  ok(r.aiCalls === 1 && /beschreibt in seiner Nachricht/.test(r.lastCall.system) && r.lastCall.tool_choice, 'freie Änderung → Modell übernimmt sie, Werkzeug erzwungen');
  ok((await P.get(MEMBER.id)).planMin === 30, 'freie Änderung gespeichert');

  // ── 6) Gesundheit nur mit Einwilligung ──
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 45, health: { consent: false, items: ['Rücken'] } });
  c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  r = await c.say('Lena erstellt Plan');
  ok(!/Rücken/.test(r.text), 'ohne Einwilligung: keine Beschwerden in der Zusammenfassung');
  r = await c.say('Passt so');
  ok(!/Rücken/.test(r.text), 'ohne Einwilligung: kein Hinweis im Vorschlag');
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 45, health: { consent: true, items: ['Rücken'] } });
  c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  r = await c.say('Lena erstellt Plan');
  ok(/Worauf ich achten soll: Rücken/.test(r.text), 'mit Einwilligung: Rücken in der Zusammenfassung');
  r = await c.say('Passt so');
  ok(/auf Rücken achten soll – sprich das beim ersten Training kurz mit einem Trainer an/.test(r.text) && titles(r)[0] === 'Ja, in meine App', 'mit Einwilligung: Trainer-Hinweis beim Vorschlag');

  // ── 7) Gewicht vom Mitglied wird gemerkt ──
  await clearAll(); await setProfile({ goal: 'Abnehmen', exp: 'einsteiger', planMin: 45 });
  svc.length = 0; svcAnswer = { ok: false, error: 'needs_weight' };
  c = chat();
  await c.say('Erstelle mir einen Trainingsplan');
  await c.say('Lena erstellt Plan');
  await c.say('Passt so');
  r = await c.say('Ja, in Technogym-App');
  ok(/fehlt in deinem Technogym-Konto noch dein Gewicht/.test(r.text) && svc[0].gewicht === undefined, 'Gewicht fehlt im Profil → wird einzeln gefragt');
  svcAnswer = { ok: true };
  r = await c.say('78');
  ok(svc[1].gewicht === 78 && (await P.get(MEMBER.id)).weightKg === 78, 'genanntes Gewicht → Zuweisung + Profil');

  // ── 8) Fragebogen „Plan von Lena" → keine Wer-Frage, direkt Abgleich ──
  await clearAll(); await setProfile({ goal: 'Fit bleiben', exp: 'einsteiger', kl: { v: 'x', at: 1 } });
  c = chat();
  r = await c.say(KL.TXT.plan);
  ok(r.aiCalls === 0 && /Ziel Fit & gesund · Anfänger/.test(r.text) && titles(r)[0] === 'Passt so', 'nach dem Fragebogen kein zweites „Wer?"');

  // ── 9) Umgekehrt: Fragebogen fragt nicht, was der Plan-Dialog gespeichert hat ──
  process.env.WA_KENNENLERNEN = '1';
  ok(KL.planSkip(P.sanitize({ planZiel: 'abnehmen', goal: 'Abnehmen', exp: 'einsteiger' })).join() === 'ziel,erf', 'planSkip: Ziel + Erfahrung');
  ok(KL.planSkip(P.sanitize({ planZiel: 'abnehmen', kl: { v: 'x', at: 1 } })).length === 0, 'bewusst wiederholter Fragebogen fragt alles');
  ok(KL.planSkip(P.sanitize({ goal: 'Abnehmen', exp: 'einsteiger' })).length === 0, 'App-Profil ohne Plan-Dialog: nichts übersprungen');
  await clearAll(); await setProfile({ planZiel: 'abnehmen', goal: 'Abnehmen', exp: 'einsteiger', planMin: 45 });
  await KL.turn({ memberId: MEMBER.id, text: 'Fragebogen' });
  r = await KL.turn({ memberId: MEMBER.id, text: 'Ohne Gesundheit' });
  ok(r.handled && /^Frage 1\/7: Wie oft pro Woche/.test(r.reply.body), 'Fragebogen startet bei „Tage" (Ziel übersprungen), zählt richtig');
  r = await KL.turn({ memberId: MEMBER.id, text: '3 Tage' });
  ok(/Wann trainierst du am liebsten/.test(r.reply.body), 'danach Zeit');
  r = await KL.turn({ memberId: MEMBER.id, text: 'Abends' });
  ok(/Was machst du im Studio am liebsten/.test(r.reply.body), 'Erfahrung übersprungen');
  process.env.WA_PLAN_PROFIL = '0';
  ok(KL.planSkip(P.sanitize({ planZiel: 'abnehmen', exp: 'einsteiger' })).length === 0, 'Schalter aus → Fragebogen unverändert');

  console.log('wa-plan-profil: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
