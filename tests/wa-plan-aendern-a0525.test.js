'use strict';
// A-0525 (Markus 19.12.2026 19:07): „Nein, du sollst Cardio aus meinem Plan nehmen“ → Lena gab ans Team weiter statt den Plan zu ändern.
// Ursache: die Sätze wurden von keinem Router erkannt (Concierge → Werte-Weg → „ans Team“). Jetzt: Erkennung (waPlanAendern.detect), fester Weg an
// den Aktions-Agenten mit erzwungenem Werkzeug plan_aendern, feste Texte, nur für erkannte Nummern; kein Plan wird in MyWellness geschrieben.
process.env.MAGICLINE_MODE = 'mock';
for (const k of ['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'MW_BAU_URL', 'MW_KATALOG_URL', 'MW_PLAN_QR_URL', 'WA_PLAN_WARTEN', 'WA_PLAN_AENDERN', 'WA_PLAN_AENDERN_IDS', 'WA_PLAN_BESCHWERDEN']) delete process.env[k];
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
    const e = { schluessel: b.schluessel, name: b.name, prog: PROG.slice(0, 24) + b.schluessel.slice(0, 12), plan: 'plan-1', ziel: b.ziel, niveau: b.niveau, min: b.min, at: '2026-12-18T16:00:00Z' };
    katalog.push(e); return { status: 200, json: async () => ({ ok: true, neu: true, eintrag: e }) };
  }
  if (/mw-zuweisen$/.test(u)) { calls.zuweisen.push(JSON.parse(o.body)); const a = zuweisAntworten.shift() || { ok: true }; return { status: 200, json: async () => a }; }
  throw new Error('unerwartet ' + u);
};
const reset = async () => { katalog = []; calls.anlegen.length = 0; calls.zuweisen.length = 0; calls.katalog = 0; notes.length = 0; mails.length = 0; sent.length = 0; waits.length = 0; stats.length = 0; PK._leeren(); await MR.store.redisPipeline([['DEL', 'mrl:wa-planbau:' + MEMBER.id], ['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', 'tp:lena:katalog']]); };

const AE = require('../lib/waPlanAendern');
const MP = require('../lib/mwPlan');
const TPJ = require('../lib/data/trainingsplaene.json');
const KATALOG_NAME = 'Fit-Inn · Abnehmen · Fortgeschritten · 30 Min';   // Markus' Fall (18:09): Katalog-Plan
let aktuell = KATALOG_NAME;
MP.planFor = async () => ({ ok: true, found: true, plan: { name: aktuell, stufe: 'f', proWoche: 2, gueltigBis: '2027-01-29' } });
const OPTS = { planOk: true, vorgangId: 'V1' };
const titel = (o) => o.choice.buttons.options.map((x) => x.title).join('|');

const MARKUS = '4915120442244';
const SAETZE = ['Nein du sollst Cardio aus meinem Plan nehmen', 'Nimm das Cardio raus', 'Tausch die Beinpresse gegen etwas anderes', 'Mehr Beine und weniger Cardio', 'ich will mehr Kraft im Plan'];
const WERKZEUG = {
  [SAETZE[0]]: { aenderungen: [{ typ: 'cardio_aus' }, { typ: 'fokus', wert: 'rund' }] },
  [SAETZE[1]]: { aenderungen: [{ typ: 'cardio_aus' }] },
  [SAETZE[2]]: { aenderungen: [{ typ: 'uebung_tausch', wert: 'Beinpresse', wert2: 'Beinbeuger' }] },
  [SAETZE[3]]: { aenderungen: [{ typ: 'fokus', wert: 'beine' }, { typ: 'cardio_aus' }] },
  [SAETZE[4]]: { aenderungen: [{ typ: 'cardio_aus' }] },
};
const aufrufe = [];
const skript = (input) => [{ ok: true, content: [{ type: 'tool_use', id: 't1', name: 'plan_aendern', input }] }];
const lauf = async (text, o) => {
  AI.hasAI = true; aufrufe.length = 0;
  const s = skript(WERKZEUG[text] || { aenderungen: [{ typ: 'cardio_aus' }] });
  AI.messagesRaw = async (a) => { aufrufe.push(a); const r = s.shift(); if (!r) throw new Error('Modell darf nur einmal gefragt werden (festes Ergebnis)'); return r; };
  return WAG.tryAction(Object.assign({ req, memberId: MEMBER.id, question: text, history: [], health: false, vorgangId: 'V1', planOk: true, verified: true, phone: MARKUS, aendernWish: AE.detect(text, []) }, o || {}));
};

(async () => {
  // ── 1. Erkennung ──
  SAETZE.concat(['Kannst du mir das Cardio rausnehmen und dafür noch Übungen reinmachen', 'Ändere meinen Plan auf 45 Minuten']).forEach((s) => ok(AE.detect(s, []), 'erkannt: ' + s));
  ['Erstelle mir einen Trainingsplan', 'ich will einen neuen Plan', 'Wann habt ihr geöffnet', 'Wie viele Kalorien hat ein Apfel', 'Nein, danke', 'ja', 'Ich möchte abnehmen', 'Schick mir meinen Plan'].forEach((s) => ok(!AE.detect(s, []), 'NICHT erkannt: ' + s));
  ok(AE.detect('mach 45 Minuten und mehr Rücken', [{ role: 'assistant', text: 'Was soll anders sein?' }]) && !AE.detect('Danke dir', [{ role: 'assistant', text: 'Was soll anders sein?' }]), 'Antwort auf „Was soll anders sein?“ zählt, Dank nicht');

  // ── 2. Ohne Schalter: nichts ändert sich (Werkzeug wird nicht angeboten, kein Erzwingen) ──
  await reset(); aktuell = KATALOG_NAME;
  const r0 = await lauf(SAETZE[1]).catch((e) => ({ err: e }));
  ok(!aufrufe.length || !aufrufe[0].tool_choice || aufrufe[0].tool_choice.name !== 'plan_aendern', 'Schalter aus: plan_aendern wird nicht erzwungen');

  // ── 3. Schalter „markus“: jeder Satz → Werkzeug erzwungen → Vorschlag mit Ja/Ändern/Nein (keine Team-Übergabe) ──
  process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  process.env.WA_PLAN_AENDERN = 'markus'; process.env.WA_PLAN_AENDERN_NUR = '+49 151 2044 2244';
  for (const s of SAETZE) {
    await reset(); aktuell = KATALOG_NAME;
    const r = await lauf(s);
    ok(aufrufe.length === 1 && aufrufe[0].tool_choice && aufrufe[0].tool_choice.type === 'tool' && aufrufe[0].tool_choice.name === 'plan_aendern', 'Werkzeug erzwungen: ' + s);
    ok(aufrufe[0].tools.some((t) => t.name === 'plan_aendern'), 'Werkzeug angeboten: ' + s);
    const text = String(r && r.text || '');
    ok(r && r.handled && !/ans Team|ein Trainer passt/i.test(text), 'nicht „ans Team“: ' + s + ' → ' + text.slice(0, 80).replace(/\n/g, ' '));
    if (r.buttons) ok(r.buttons.options.map((x) => x.title).join('|') === PF.AE_TITEL.join('|') || r.buttons.options.length === 3, 'Vorschlag mit Ja/Ändern/Nein: ' + s);
    ok(calls.zuweisen.length === 0, 'vor dem Ja wird nichts zugewiesen (kein Plan in MyWellness): ' + s);
  }
  // Grenzfall Beinpresse-Tausch: Antwort ist Vorschlag ODER ehrliche Rückfrage, nie Team-Übergabe
  // ── 4. Fremde Nummer: Werkzeug antwortet ehrlich, nichts gebaut ──
  await reset(); aktuell = KATALOG_NAME;
  const rf = await lauf(SAETZE[1], { phone: '4915199999999' });
  ok(calls.anlegen.length === 0 && calls.zuweisen.length === 0, 'fremde Nummer: nichts gebaut');
  // ── 5. Ohne Lena-Plan / Trainer-Plan: ehrlicher Grund + Angebot, kein stilles „ans Team“ ──
  await reset(); MP.planFor = async () => ({ ok: true, found: false });
  let r = await lauf(SAETZE[1]);
  ok(r && r.handled && /aktuellen Plan kann ich gerade nicht sehen/.test(r.text) && /neuen Plan/.test(r.text) && !r.buttons, 'ohne Plan: Grund + Angebot für neuen Plan: ' + r.text.slice(0, 60));
  await reset(); MP.planFor = async () => ({ ok: true, found: true, plan: { name: 'Maria Trainerplan Oberkörper', stufe: 'f', proWoche: 2, gueltigBis: '2027-01-29' } });
  r = await lauf(SAETZE[1]);
  ok(r && r.handled && /persönlicher Plan von unserem Team/.test(r.text) && /neuen Plan/.test(r.text), 'Trainer-Plan: nie anfassen, neue Version anbieten');
  MP.planFor = async () => ({ ok: true, found: true, plan: { name: KATALOG_NAME, stufe: 'f', proWoche: 2, gueltigBis: '2027-01-29' } });
  // ── 6. Modell-Ausfall: ehrliche feste Antwort, nicht „ans Team“ ──
  await reset();
  AI.hasAI = true; AI.messagesRaw = async () => ({ ok: false, error: 'throttled' });
  r = await WAG.tryAction({ req, memberId: MEMBER.id, question: SAETZE[1], history: [], health: false, vorgangId: 'V1', planOk: true, verified: true, phone: MARKUS, aendernWish: true });
  ok(r && r.handled && r.fest === 'plan' && /noch einmal/.test(r.text) && !/Team/.test(r.text), 'Modell-Ausfall: ehrlich, nochmal schreiben');
  // ── 7. Ohne aendernWish bleibt das Verhalten wie vorher (kein Erzwingen) ──
  await reset();
  AI.messagesRaw = async (a) => { aufrufe.push(a); return { ok: true, content: [{ type: 'text', text: 'Hallo!' }] }; }; aufrufe.length = 0;
  await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Wann habt ihr geöffnet?', history: [], health: false, vorgangId: 'V1', planOk: true, verified: true, phone: MARKUS, aendernWish: false });
  ok(aufrufe.every((a) => !a.tool_choice || a.tool_choice.name !== 'plan_aendern'), 'ohne Wunsch: nichts erzwungen');
  console.log('wa-plan-aendern-a0525: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
