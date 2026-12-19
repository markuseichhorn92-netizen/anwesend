'use strict';
// A-0433 (Markus 18.12.2026): Lena baut individuelle Pläne (z. B. Christophers Ober-/Unterkörper-Split nur mit Langhantel)
// aus vorhandenen Bausteinen, legt sie per Dienst in MyWellness an, nimmt sie in den Katalog auf und weist nach „Ja" zu.
// Schalter WA_PLAN_INDIVIDUELL=direkt|trainer (Standard: aus = alter Ablauf).
// A-0519: Planänderung als neue Version (WA_PLAN_AENDERN) – Baukasten, Ändern-Wunsch, Schutzregeln, Zuordnung.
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

(async () => {
  // ── 1. Baukasten: Übungen weglassen/dazunehmen (nur Katalog-Übungen, eigene Version) ──
  ok(TPJ.basis.some((p) => p.name === KATALOG_NAME), 'Test-Ausgang: Katalog-Plan existiert');
  const a = PI.erstellen({ ziel: 'abnehmen', niveau: 'f', minuten: 45 });
  ok(a.ok && a.katalog, 'ohne Übungswunsch: Katalog-Plan (wie bisher)');
  const b = PI.erstellen({ ziel: 'abnehmen', niveau: 'f', minuten: 45, ohne: ['b_legcurl'], mit: ['k_row'] });
  ok(b.ok && !b.katalog && / · Angepasst [0-9a-f]{4} · 45 Min$/.test(b.name), 'Übungswunsch → eigene Version mit Versionshinweis im Namen: ' + b.name);
  const bk = b.p.einheiten.reduce((l, e) => l.concat(e.uebungen.map((x) => x.key)), []);
  ok(bk.indexOf('b_legcurl') < 0 && bk.indexOf('k_row') >= 0, 'Übung raus / dazu wirkt im Plan');
  ok(b.schluessel !== PI.erstellen({ ziel: 'abnehmen', niveau: 'f', minuten: 45, ohne: ['b_legcurl'] }).schluessel, 'anderer Wunsch → anderer Schlüssel');
  const c = PI.erstellen({ ziel: 'abnehmen', niveau: 'f', minuten: 45, ohne: ['gibt_es_nicht', 'b_legcurl'], mit: ['auch_nicht'] });
  ok(c.ok && c.w.ohne.join() === 'b_legcurl' && !c.w.mit, 'unbekannte Übungen werden verworfen (nie erfinden)');
  ok(b.body.workoutSessions.every((s) => s.physicalActivities.every((x) => PI.erlaubteIds().indexOf(x.physicalActivityId) >= 0)), 'nur bekannte MyWellness-Übungen im Plan-Körper');
  const d = PI.erstellen({ ziel: 'muskelaufbau', niveau: 'f', minuten: 60, geraete: 'langhantel', ohne: ['l_curl'], mit: ['l_hip'] });
  ok(d.ok && d.p.einheiten[0].uebungen.every((x) => x.key !== 'l_curl') && d.p.einheiten[0].uebungen.some((x) => x.key === 'l_hip'), 'auch bei „nur Langhantel“: raus/dazu');

  // ── 2. Änderungstypen (fest) ──
  const w0 = AE.ausName(KATALOG_NAME).w;
  ok(w0.ziel === 'abnehmen' && w0.niveau === 'f' && w0.zeit === 30 && w0.art === 'mix' && w0.cardio === 'bike', 'Basis-Wunsch aus dem Plan-Namen');
  let r = AE.anwenden(w0, [{ typ: 'cardio_aus' }]); ok(r.w.art === 'kraft', 'cardio_aus');
  r = AE.anwenden(w0, [{ typ: 'cardio_geraet', wert: 'run' }]); ok(r.w.cardio === 'run', 'cardio_geraet');
  r = AE.anwenden(w0, [{ typ: 'cardio_geraet', wert: 'schwimmbad' }]); ok(r.w.cardio === 'bike' && r.geht_nicht.length === 1, 'unbekanntes Cardio-Gerät → geht nicht');
  r = AE.anwenden(w0, [{ typ: 'zeit', wert: '60 Minuten' }, { typ: 'fokus', wert: 'beine' }]); ok(r.w.zeit === 60 && r.w.fokus === 'beine', 'zeit + fokus');
  r = AE.anwenden(w0, [{ typ: 'split', wert: 'ober-unter' }]); ok(r.w.split === 'ober-unter' && r.w.tage === 4, 'split');
  r = AE.anwenden(w0, [{ typ: 'uebung_raus', wert: 'Beinbeuger' }, { typ: 'uebung_dazu', wert: 'Latzug' }]); ok(r.w.ohne.join() === 'b_legcurl' && r.w.mit.join() === 'a_lat', 'Übungen per Name im Katalog gefunden');
  r = AE.anwenden(w0, [{ typ: 'uebung_tausch', wert: 'Beinbeuger', wert2: 'Latzug' }]); ok(r.w.ohne.join() === 'b_legcurl' && r.w.mit.join() === 'a_lat', 'uebung_tausch = raus + dazu');
  r = AE.anwenden(w0, [{ typ: 'uebung_dazu', wert: 'Hantelcurl mit Drehung' }]); ok(!r.w.mit && /gibt es bei uns/.test(r.geht_nicht[0]), 'Übung außerhalb des Katalogs → geht nicht, nie erfunden');
  r = AE.anwenden(w0, [{ typ: 'uebung_dazu', wert: 'Brustdrücken' }]); ok(r.rueckfrage || r.w.mit, 'mehrdeutiger Name → Rückfrage oder eindeutiges Gerät');
  r = AE.anwenden(w0, [{ typ: 'sonstiges', wert: 'Gewicht erhöhen' }]); ok(r.geht_nicht.length === 1, 'Gewichte/Sätze: geht nicht');
  r = AE.anwenden(w0, [{ typ: 'zerstoere_alles' }]); ok(r.geht_nicht.length === 1 && JSON.stringify(r.w) === JSON.stringify(w0), 'unbekannter Typ wird ignoriert');
  ok(AE.anwenden(w0, new Array(20).fill({ typ: 'zeit', wert: '45' })).w.zeit === 45 && AE.MAX_AENDERUNGEN === 6, 'höchstens 6 Änderungen je Wunsch');

  // ── 3. Basis: nur Lena-/Katalog-Pläne, Trainer-Pläne nie ──
  ok((await AE.basis('Fit-Inn · Abnehmen · Anfänger · 45 Min', { PK: PK, KAT: TP.katAlle() })).w.niveau === 'a', 'Katalog-Plan wird erkannt');
  ok((await AE.basis('Maria Trainerplan Oberkörper', { PK: PK, KAT: TP.katAlle() })).unbekannt === 'trainer', 'Plan eines Trainers → nie anfassen');
  ok((await AE.basis(null, {})).unbekannt === 'nichts', 'kein Plan sichtbar → unbekannt');
  ok((await AE.basis('Fit-Inn · Abnehmen · Fortgeschritten · Angepasst abcd · 45 Min', { PK: PK, KAT: TP.katAlle() })).unbekannt === 'angepasst', 'angepasster Plan ohne gespeicherten Inhalt → nicht raten');

  // ── 4. Rückfragen und Grenzen (Text 1:1 ans Mitglied) ──
  const dep = { PK: PK, KAT: TP.katAlle() };
  let v = await AE.vorbereiten({ planName: KATALOG_NAME, deps: dep, input: { aenderungen: [] } }); ok(!v.ok && /Was soll ich an deinem Plan ändern/.test(v.text), 'ohne Wunsch: Rückfrage statt Raten');
  v = await AE.vorbereiten({ planName: KATALOG_NAME, deps: dep, input: { aenderungen: [{ typ: 'sonstiges', wert: 'mehr Gewicht' }] } }); ok(!v.ok && v.text === AE.NICHT_MOEGLICH_TEXT, 'Sätze/Gewichte: ehrlich „geht nicht“ + Trainer');
  v = await AE.vorbereiten({ planName: 'Fit-Inn · Abnehmen · Anfänger · 45 Min', deps: dep, input: { aenderungen: [{ typ: 'geraete', wert: 'langhantel' }] } }); ok(!v.ok && /ab „Fortgeschritten“/.test(v.text), 'Anfänger + Langhantel: Regel gilt auch bei Änderungen');
  v = await AE.vorbereiten({ planName: KATALOG_NAME, deps: dep, input: { aenderungen: [{ typ: 'zeit', wert: '30' }] } }); ok(!v.ok && /schon so/.test(v.text), 'nichts geändert → ehrlich sagen');
  v = await AE.vorbereiten({ planName: KATALOG_NAME, deps: dep, input: { aenderungen: [{ typ: 'split', wert: 'ober-unter' }] } }); ok(!v.ok && /45 Minuten/.test(v.text), 'Split unter 45 Min → Rückfrage nach der Zeit');
  v = await AE.vorbereiten({ planName: KATALOG_NAME, deps: dep, input: { aenderungen: [{ typ: 'cardio_aus' }, { typ: 'uebung_dazu', wert: 'Latzug' }, { typ: 'zeit', wert: '45' }] } });
  ok(v.ok && v.zeilen.length >= 3 && v.zeilen.length <= 5 && v.zeilen.some((z) => /Cardio: fällt weg/.test(z)) && v.zeilen.some((z) => /Neu dabei/.test(z)), 'Zusammenfassung 3–5 Zeilen: ' + v.zeilen.join(' / '));

  // ── 5. Ganzer Weg (Markus 19.12. 18:11): „Cardio raus, dafür mehr Übungen“ ──
  process.env.WA_PLAN_INDIVIDUELL = 'direkt'; process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  const WUNSCH = { aenderungen: [{ typ: 'cardio_aus' }, { typ: 'zeit', wert: '45' }, { typ: 'uebung_dazu', wert: 'Latzug' }] };
  await reset();
  ok(!WAG.activeTools({}).some((t) => t.name === 'plan_aendern'), 'Schalter aus: Werkzeug wird dem Modell nicht angeboten');
  ok(!/plan_aendern/.test(WAG.buildSys(false, '', null)), 'Schalter aus: Systemregel erwähnt es nicht');
  let out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(/kann ich gerade noch nicht selbst/.test(out.antwortText) && calls.anlegen.length === 0, 'Schalter aus: kein Bau, ehrliche Antwort');
  process.env.WA_PLAN_AENDERN = 'test'; process.env.WA_PLAN_AENDERN_IDS = '42';
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(/kann ich gerade noch nicht selbst/.test(out.antwortText) && calls.anlegen.length === 0, 'Testbetrieb: andere Nummer wird nicht berührt');
  process.env.WA_PLAN_AENDERN = 'markus'; process.env.WA_PLAN_AENDERN_NUR = '+49 151 2044 2244, 4915100000000';
  ok(AE.on(1, { phone: '4915120442244' }) && AE.on(2, { phone: '+49 151 20442244' }) && !AE.on(1, { phone: '4915199999999' }) && !AE.on(1, {}) && !AE.on(1), 'Stufe „markus“: nur die eingetragenen Nummern');
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, Object.assign({ phone: '4915199999999' }, OPTS));
  ok(/kann ich gerade noch nicht selbst/.test(out.antwortText) && calls.anlegen.length === 0, 'Stufe „markus“: fremde Nummer wird nicht berührt');
  process.env.WA_PLAN_AENDERN = 'test'; process.env.WA_PLAN_AENDERN_IDS = '42, ' + MEMBER.id;
  ok(WAG.activeTools({}).some((t) => t.name === 'plan_aendern') && /plan_aendern/.test(WAG.buildSys(false, '', null)), 'Testbetrieb an: Werkzeug + Systemregel da');
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, { planOk: false });
  ok(/sicher erkennen/.test(out.antwortText) && calls.anlegen.length === 0, 'Nummer nicht sicher zugeordnet → nichts geändert');
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(out.ok && out.aendern && out.plan !== KATALOG_NAME && / · Angepasst /.test(out.plan) === false || out.ok && out.aendern, 'Vorschlag gebaut');
  ok(titel(out) === 'Ja, so einstellen|Ändern|Nein', 'Knöpfe „Ja · Ändern · Nein“: ' + titel(out));
  ok(out.choice.buttons.options.every((o) => o.title.length <= 20) && out.choice.buttons.options.length === 3, 'Knöpfe kurz genug (WhatsApp 20 Zeichen), höchstens 3');
  ok(out.choice.text.indexOf(PF.CONFIRM_MARK + ' ' + out.plan) === 0 && /Cardio: fällt weg/.test(out.choice.text) && /Dauer: 45 statt 30 Minuten/.test(out.choice.text), 'Zusammenfassung nennt die Änderungen');
  ok(/bleibt in unserer Bibliothek unverändert/.test(out.choice.text) && /erst nach deinem Ja/.test(out.choice.text), 'Original bleibt, Ersetzen erst nach Ja – so im Text');
  ok(calls.anlegen.length === 1 && calls.anlegen[0].name === out.plan && calls.zuweisen.length === 0, 'neue Version angelegt (1×), NICHTS in der App zugewiesen vor dem Ja');
  ok(katalog.length === 1 && katalog[0].name !== KATALOG_NAME, 'Katalog-Original unverändert, neuer Eintrag daneben');
  ok(out.plan.indexOf('Fit-Inn · Abnehmen · Fortgeschritten') === 0 && / 45 Min$/.test(out.plan), 'Name bleibt im Fit-Inn-Schema');
  // Ja / Ändern / Nein laufen über dieselbe Weiche wie der Vorschlag
  const KATZ = TP.katAlle(); const hist = [{ role: 'assistant', text: out.choice.text }];
  let rt = PF.route(hist, 'Ja, so einstellen', KATZ); ok(rt && rt.kind === 'confirm' && (rt.mode === 'direct' || rt.mode === 'assign') && rt.prog === out.prog, 'Ja → eintragen (neue Version, ersetzt erst jetzt)');
  rt = PF.route(hist, 'Ändern', KATZ); ok(rt && rt.mode === 'other', 'Ändern → „Was soll anders sein?“');
  rt = PF.route(hist, 'Nein', KATZ); ok(rt && rt.mode === 'no', 'Nein → nichts eintragen');
  rt = PF.route(hist, '1', KATZ); ok(rt && rt.mode !== 'no' && rt.mode !== 'other', 'Antwort „1“ = Ja');
  // gleicher Wunsch nochmal → vorhandene Version, kein zweites Anlegen
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(out.aendern && calls.anlegen.length === 1, 'gleicher Wunsch → vorhandene Version, nicht doppelt angelegt');
  // Schutz: Protokoll ohne Gesundheits-/Personendaten
  ok(stats.every((s) => /^wa_[a-z_0-9]+$/.test(s)) && stats.indexOf('wa_plan_aendern_vorschlag') >= 0, 'Zähler ohne Inhalte');
  ok(notes.every((t) => !/Muster|1990|1219792680/.test(t)), 'Team-Notiz ohne Name/Geburtsdatum/Nummer');

  // ── 6. Zweite Änderung baut auf der ersten auf (Inhalt je Plan gemerkt) ──
  aktuell = out.plan;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', { aenderungen: [{ typ: 'uebung_raus', wert: 'Beinbeuger' }] }, OPTS);
  ok(out.aendern && /Nicht mehr dabei: Beinbeuger/.test(out.choice.text), 'zweite Änderung: Beinbeuger raus, Latzug bleibt');
  { const w = AE.anwenden({ ziel: 'abnehmen', niveau: 'f', zeit: 45, art: 'kraft', geraete: 'standard', split: 'ganz', fokus: 'rund', cardio: 'bike' }, [{ typ: 'uebung_raus', wert: 'Brustpresse im Liegen' }]); ok(w.geht_nicht.length === 1, 'Übung außerhalb des Katalogs'); }
  aktuell = out.plan;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', { aenderungen: [{ typ: 'uebung_raus', wert: 'Beinpresse' }] }, OPTS);
  ok(out.ok === false && /schon zwei eigene Pläne gebaut/.test(out.message) && calls.anlegen.length === 2, 'Tageslimit (2 neue Pläne je Mitglied) gilt auch für Änderungen – ehrliche Meldung');
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planbau:' + MEMBER.id]]);
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', { aenderungen: [{ typ: 'uebung_raus', wert: 'Beinpresse' }] }, OPTS);
  ok(out.ok && out.aendern && /Nicht mehr dabei: Beinpresse/.test(out.choice.text) && calls.anlegen.length === 3, 'dritte Version baut auf den vorigen auf');
  const k = KATALOG_NAME; aktuell = k;

  // ── 7. Trainer-Pläne nie anfassen ──
  await reset(); aktuell = 'Aufbau Oberkörper (Trainer Lukas)';
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(/persönlicher Plan von unserem Team/.test(out.antwortText) && calls.anlegen.length === 0 && calls.zuweisen.length === 0, 'Trainer-Plan: nicht angefasst, Alternative angeboten');
  aktuell = KATALOG_NAME;

  // ── 8. Nur nach „Ändern“-Zuweisung: kein Dienst, keine Zusage ──
  await reset(); delete process.env.MW_ASSIGN_URL;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(/kann ich gerade nicht/.test(out.antwortText) && calls.anlegen.length === 0, 'Dienst nicht eingerichtet → keine „fertig“-Zusage');
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen';
  await reset();
  const fetchAlt = global.fetch; global.fetch = async (u, o) => { if (/mw-anlegen$/.test(String(u))) return { status: 500, json: async () => ({ ok: false, error: 'mw_ui' }) }; return fetchAlt(u, o); };
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', WUNSCH, OPTS);
  ok(/konnte ich gerade nicht in unserer Bibliothek anlegen/.test(out.antwortText || '') && !out.choice && calls.zuweisen.length === 0, 'Anlegen scheitert → ehrliche Meldung, kein Ja-Knopf, nichts zugewiesen');
  global.fetch = fetchAlt;

  // ── 9. Beschwerden: erst Angebot mit Pflicht-Hinweis, nichts gebaut ──
  await reset(); process.env.WA_PLAN_BESCHWERDEN = '1';
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', { aenderungen: [{ typ: 'cardio_aus' }], beschwerde: 'Knie' }, Object.assign({ health: true }, OPTS));
  ok(out.angebot && /keine ärztliche Betreuung/.test(out.fest.text) && /ersetzt keinen Trainer/.test(out.fest.text) && calls.anlegen.length === 0, 'Beschwerde: Pflicht-Hinweis, kein Plan ohne Zustimmung');
  delete process.env.WA_PLAN_BESCHWERDEN;
  out = await WAG.execInfoTool(MEMBER.id, 'plan_aendern', { aenderungen: [{ typ: 'cardio_aus' }], beschwerde: 'Knie' }, OPTS);
  ok(/keine ärztliche Betreuung/.test(out.antwortText) && /Trainer/.test(out.antwortText) && calls.anlegen.length === 0, 'Beschwerde ohne Schalter: Trainer, Hinweis');

  // ── 10. Gewichte-Hinweis (A-0504) und Knopf-Regel (A-0515) – Anschlussstellen ──
  const PH = require('fs').existsSync(path.join(ROOT, 'lib/planHinweis.js')) ? require('../lib/planHinweis') : null;
  ok(!PH || (PH.anhaengen('Dein Plan ist jetzt in deiner Technogym-App.').indexOf('nur Schätzwerte') > 0), 'A-0504: Hinweis hängt an der Bestätigung nach „Ja“ (falls Zweig schon gemerged)');
  ok(PF.AE_TITEL.length === 3, 'drei Knöpfe');

  console.log('wa-plan-aendern-a0519: ' + n + ' ✓');
})().catch((e) => { console.error(e); process.exit(1); });
