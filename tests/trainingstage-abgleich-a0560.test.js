'use strict';
// A-0560 Trainingstage = Check-ins + MyWellness (ein Tag zählt einmal), Schalter TRAININGSTAGE_ABGLEICH: Rückblick, Seite /jahr und WhatsApp
// zählen gleich; lückenhafte Abrufe überschreiben keinen besseren Rückblick; Einwilligung/unter 18 bleiben streng; alter Speicher-Schlüssel
// bleibt lesbar; Abgleich-Lauf protokolliert nur IDs + Zähler. Nur erfundene Daten, kein Netz.
process.env.MAGICLINE_MODE = 'mock';
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
['TRAININGSTAGE_ABGLEICH', 'RUECKBLICK_JAHR', 'RUECKBLICK_MIN_TAGE', 'RUECKBLICK_GESUNDHEIT', 'BERICHT_KEY', 'MW_BRIDGE_URL', 'MW_BRIDGE_TOKEN', 'RUECKBLICK_ANFRAGE_MODUS'].forEach((k) => { delete process.env[k]; });
process.env.MAGICLINE_WEBHOOK_KEY = 'test-schluessel-nur-fuer-tests-0560';
process.env.WA_MITGLIEDSDATEN = '1'; process.env.WA_MD_CODE = '0';
process.env.RUECKBLICK_ANFRAGE = '1'; process.env.RUECKBLICK_ANFRAGE_FAIL_MS = '0';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
global.fetch = async () => { throw new Error('kein Netz im Test'); };

const TT = require('../lib/trainingstage');
const TA = require('../lib/trainingstageAbgleich');
const RB = require('../lib/waRueckblick');
const SP = require('../lib/rueckblickSpeicher');
const MD = require('../lib/waMitgliedsdaten');
const AG = require('../lib/waAgent');
const AN = require('../lib/rueckblickAnfrage');

let n = 0; const ok = (c, m, extra) => { assert(c, m + (extra === undefined ? '' : ' -- ' + JSON.stringify(extra))); n++; console.log('OK  ' + m); };
const an = (x) => { if (x) process.env.TRAININGSTAGE_ABGLEICH = '1'; else delete process.env.TRAININGSTAGE_ABGLEICH; };
const MID = 1299005600, NOW = new Date('2026-12-19T10:00:00Z');
const CI_TAGE = ['2026-12-01', '2026-12-08', '2026-12-10', '2026-12-15', '2026-11-24'];
const MW_TAGE = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-15', '2026-11-25', '2026-11-26'];
const UNION = 9;
let CHECKINS = CI_TAGE.map((d) => ({ in: d + 'T16:00:00Z' }));
let mw = 'ok', werte = 'ok', einw = true;
const WERTE = { koerper: { kategorien: [{ name: 'Körperzusammensetzung', werte: [
  { name: 'Skelettmuskelmasse', wert: '35,1 kg', datum: '2026-02-10' }, { name: 'Skelettmuskelmasse', wert: '37,2 kg', datum: '2026-11-05' }] }] },
  rekorde: [{ rekord: 'Beinpresse', wert: '160 kg', wann: '2026-03-01' }, { rekord: 'Brustpresse', wert: '80 kg', wann: '2026-06-01' }] };
const member = { id: MID, firstName: 'Testa', lastName: 'Muster', dateOfBirth: '1990-05-05', email: 'a@example.invalid', createdDateTime: '2025-03-10T10:00:00Z' };
const mwDienst = { configured: () => true, fetchTrainingDays: async () => (mw === 'ok' ? { ok: true, found: true, dates: MW_TAGE } : mw === 'fremd' ? { ok: true, found: false } : { ok: false, error: 'bridge_unreachable' }) };
RB.D.now = () => NOW;
RB.D.M = () => ({ getMember: async () => member, checkinHistory: async () => CHECKINS });
RB.D.mwTage = () => mwDienst;
RB.D.mwWerte = () => ({ configured: () => true, werteFor: async () => (werte === 'ok' ? { ok: true, found: true, werte: WERTE } : werte === 'teil' ? { ok: true, found: true, teil: true, werte: {} } : { ok: false }) });
RB.D.privacy = () => ({ currentConsents: async () => (einw ? { wa_ai_health: { granted: true } } : {}) });
MD.D.now = () => NOW;
MD.D.ML = () => ({
  contract: { get: async () => null }, appointments: { mine: async () => null },
  checkins: { recent: async () => (CHECKINS ? { ok: true, data: CHECKINS } : { ok: false }) },
  customer: { get: async () => ({ ok: true, data: member }) },
});
MD.D.mwPlan = () => ({ planFor: async () => ({ ok: true, found: false }) });
MD.D.mwTage = () => mwDienst;
const ERK = { planOk: true, health: false, kanal: 'whatsapp' };
const summe = (r) => r.besuche.jeMonat.reduce((a, m) => a + m.trainingstage, 0);
const verlauf = (o) => { MD._reset(); return MD.run(MID, 'trainingsverlauf', Object.assign({ monate: 12 }, o), ERK); };
const weg = () => MR.store.redisPipeline([['DEL', 'rueckblick:' + MID]]);

(async () => {
  // 1) Regel
  an(false); ok(!TT.on(), 'Schalter Standard AUS');
  const v = TT.vergleiche(CI_TAGE.concat(['2026-12-01', 'kaputt', null]), MW_TAGE);
  ok(v.tage.length === UNION && v.ml === 5 && v.mw === 6 && v.beide === 2 && v.nurMl === 3 && v.nurMw === 4, 'Vereinigung: ein Tag zählt einmal, Zähler stimmen', v);
  ok(TT.vergleiche(null, undefined).tage.length === 0, 'leere Quellen → 0 Tage');

  // 2) Schalter aus = bisheriges Verhalten
  let r = await verlauf();
  ok(r.ok && summe(r) === 5 && r.quelle === 'Magicline-Check-ins (Studio-Besuche)' && !r.unvollstaendig, 'aus: Verlauf zählt nur Check-ins', r);
  r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && r.rb.tage === UNION && !('abgleich' in r.rb), 'aus: Rückblick unverändert, kein Merker');
  mw = 'aus'; r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && r.rb.tage === 5 && (await SP.lesen(MID)).tage === 5, 'aus: Ausfall überschreibt wie bisher');

  // 3) Schalter an: Rückblick, Verlauf, Überblick und Besuche nennen dieselbe Zahl
  an(true); mw = 'ok';
  r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && r.rb.tage === UNION && r.rb.abgleich === true && !r.rb.unvollstaendig && r.rb.kraft && r.rb.koerper, 'an: Rückblick vollständig, mit Körper/Kraft bei Einwilligung');
  r = await verlauf();
  ok(summe(r) === UNION && /MyWellness/.test(r.quelle) && !r.unvollstaendig, 'an: trainingsverlauf = gleiche Zahl wie der Rückblick', r);
  r = await verlauf({ geraete: true });
  ok(summe(r) === UNION && !r.mitTechnogym, 'an: geraete=true ergibt keine zweite, abweichende Zahl');
  const dez = r.besuche.jeMonat.filter((m) => m.monat === 'Dezember 2026')[0].trainingstage;
  MD._reset(); const u = await MD.run(MID, 'mitglied_ueberblick', {}, ERK);
  ok(dez === 6 && u.ok && JSON.stringify(u.besuche || {}).indexOf('6') >= 0 && /MyWellness-Trainingstage/.test(u.quelle), 'an: Überblick rechnet mit denselben Tagen', u.besuche);
  MD._reset(); const vs = await AG.execInfoTool(MID, 'visits_summary', {}, {});
  ok(vs.ok && /MyWellness/.test(vs.quelle), 'an: visits_summary nutzt dieselbe Quelle', vs);

  // 4) Ausfall MyWellness: guter Rückblick bleibt
  mw = 'aus'; r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && r.behalten === true && r.tage === UNION && r.mwFehler === true && (await SP.lesen(MID)).tage === UNION, 'an: Ausfall ersetzt den vollständigen Rückblick nicht');
  r = await RB.erzeugen(MID, { pop: null, mwSkip: true });
  ok(r.behalten === true && r.tage === UNION && !r.mwFehler, 'an: lässt der Lauf MyWellness aus (mwSkip), bleibt der vollständige Rückblick ebenfalls');
  einw = false; r = await RB.erzeugen(MID, { pop: null });
  let s = await SP.lesen(MID);
  ok(r.behalten && !s.kraft && !s.koerper && !s.letzteMessung && s.tage === UNION, 'behalten ohne Einwilligung: Körper-/Kraftkarten werden entfernt');
  einw = true; mw = 'ok'; await RB.erzeugen(MID, { pop: null });
  mw = 'aus'; member.dateOfBirth = '2012-02-02'; r = await RB.erzeugen(MID, { pop: null }); s = await SP.lesen(MID);
  ok(r.behalten && r.rb.minderj === true && !r.rb.kraft && !s.kraft && !s.koerper, 'behalten unter 18: keine Körper-/Kraftkarten');
  member.dateOfBirth = '1990-05-05';
  await weg(); r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && r.rb.tage === 5 && r.rb.unvollstaendig === true, 'an: ohne Vorgänger Check-ins + Merker „unvollständig“');
  r = await verlauf();
  ok(r.ok && summe(r) === 5 && r.unvollstaendig, 'an: Verlauf sagt, dass eine Quelle fehlt');
  mw = 'fremd'; r = await verlauf();
  ok(r.ok && summe(r) === 5 && !r.unvollstaendig, 'kein MyWellness-Konto: Check-ins gelten als vollständig');
  r = await RB.erzeugen(MID, { pop: null }); ok(r.ok && !r.rb.unvollstaendig, 'kein MyWellness-Konto: Rückblick nicht als lückenhaft markiert');
  mw = 'ok'; const merk = CHECKINS; CHECKINS = null; r = await verlauf();
  ok(r.ok && summe(r) === 6 && r.unvollstaendig && !/Magicline/.test(r.quelle), 'Magicline-Ausfall: MyWellness-Tage statt keiner Antwort', r);
  mw = 'aus'; r = await verlauf(); ok(r.ok === false, 'beide Quellen weg: ehrliche Absage'); CHECKINS = merk;
  mw = 'haengt'; const altD = mwDienst.fetchTrainingDays; mwDienst.fetchTrainingDays = () => new Promise((res) => { setTimeout(() => res({ ok: true, found: true, dates: MW_TAGE }), 120); });
  MD.D.mwWarteMs = 20; r = await verlauf(); ok(r.ok && summe(r) === 5 && r.unvollstaendig, 'langsamer MyWellness-Dienst: Antwort kommt trotzdem');
  await new Promise((res) => setTimeout(res, 160)); mwDienst.fetchTrainingDays = altD; mw = 'aus';
  r = await MD.run(MID, 'trainingsverlauf', { monate: 12 }, ERK); ok(summe(r) === UNION && !r.unvollstaendig, 'die späte Antwort wird für die nächste Frage gemerkt');
  MD.D.mwWarteMs = 25000; mw = 'ok';

  // 5) Körper/Kraft nicht abrufbar
  await weg(); await RB.erzeugen(MID, { pop: null });
  for (const art of ['aus', 'teil']) {
    werte = art; r = await RB.erzeugen(MID, { pop: null });
    ok(r.ok && r.rb.kraft && r.rb.koerper && r.rb.unvollstaendig === true, 'Werte ' + art + ': vorhandene Karten bleiben, Merker gesetzt');
  }
  einw = false; r = await RB.erzeugen(MID, { pop: null });
  ok(r.ok && !r.rb.kraft && !r.rb.koerper && !r.rb.unvollstaendig, 'ohne Einwilligung: keine Karten, auch nicht aus dem alten Rückblick');
  einw = true; werte = 'ok';

  // 6) Seite /jahr: nur vollständige Rückblicke gelten als frisch
  let neu = 0, sp = null;
  AN.D.store = () => MR.store; AN.D.warte = async () => {};
  AN.D.M = () => ({ resolveLogin: async () => ({ member: member }), createSession: async () => 'tok' + 'x'.repeat(20), getMember: async () => member });
  AN.D.SP = () => ({ istAbgemeldet: async () => false, lesen: async () => sp });
  AN.D.RB = () => ({ erzeugen: async () => { neu++; return { ok: true }; } });
  let ip = 0; const frage = async (x) => { sp = x; const vorher = neu; MR.reset(); const a = await AN.anfragen({ email: 'a@example.invalid', dob: '05.05.1990', ip: '8.8.8.' + (++ip), dauerMs: 9000 }); assert(a.body.ok, 'Anfrage ok'); return neu - vorher; };
  const jetzt = new Date().toISOString();
  ok(await frage({ erzeugt: jetzt, abgleich: true }) === 0, '/jahr: frisch + vollständig → nicht neu berechnet');
  ok(await frage({ erzeugt: jetzt, abgleich: true, unvollstaendig: true }) === 1, '/jahr: lückenhaft → neu berechnet');
  ok(await frage({ erzeugt: jetzt }) === 1, '/jahr: aus der Zeit vor dem Abgleich → neu berechnet');
  an(false); ok(await frage({ erzeugt: jetzt }) === 0, '/jahr mit Schalter aus: wie bisher'); an(true);

  // 7) Gemeinsamer Schlüssel: alte Einträge bleiben lesbar
  await SP.speichern(MID, { jahr: 2026, tage: 7 });
  process.env.BERICHT_KEY = 'gemeinsamer-test-schluessel-0560';
  ok((await SP.lesen(MID)).tage === 7, 'Eintrag von vor BERICHT_KEY bleibt lesbar');
  await SP.speichern(MID, { jahr: 2026, tage: 8 });
  const hook = process.env.MAGICLINE_WEBHOOK_KEY; process.env.MAGICLINE_WEBHOOK_KEY = 'anderer-dienst-anderer-schluessel';
  ok((await SP.lesen(MID)).tage === 8, 'mit gemeinsamem Schlüssel liest auch der andere Dienst');
  delete process.env.BERICHT_KEY; ok((await SP.lesen(MID)) === null, 'ohne gemeinsamen Schlüssel nicht lesbar (Ursache Link aus der Zentrale)');
  process.env.MAGICLINE_WEBHOOK_KEY = hook;

  // 8) Abgleich-Lauf
  const P = { 11: { mw: MW_TAGE }, 12: { mw: CI_TAGE }, 13: { fremd: 1 }, 14: { aus: 1 }, 15: { mlAus: 1 }, 16: { fremd: 1, ohneMail: 1 } };
  TA.D.now = () => NOW; TA.D.ids = async () => Object.keys(P);
  TA.D.M = () => ({ getMember: async (id) => ({ firstName: 'Geheim', lastName: 'Name', dateOfBirth: '1990-01-01', email: P[id].ohneMail ? '' : 'x@example.invalid' }), checkinHistory: async (id) => (P[id].mlAus ? null : CHECKINS.concat([{ in: '2025-12-31T10:00:00Z' }])) });
  TA.D.mwTage = () => ({ configured: () => true, fetchTrainingDays: async (p) => (P[p.id].aus ? { ok: false } : P[p.id].fremd ? { ok: true, found: false } : { ok: true, found: true, dates: P[p.id].mw }) });
  const log = []; let b = await TA.lauf({ alle: true, log: (t) => log.push(t) });
  ok(b.geprueft === 6 && b.mitKonto === 2 && b.abweichend === 1 && b.mehrDurchMyWellness === 1 && b.mywellnessFehler === 1 && b.magiclineFehler === 1, 'Lauf zählt Konten, Abweichungen, Fehler', b);
  ok(b.ml === 10 && b.mw === 11 && b.nurMw === 4 && b.nurMl === 3 && b.quoteMyWellnessOhneCheckin === 36.4 && b.quoteCheckinOhneMyWellness === 30, 'Quoten in beide Richtungen', b);
  ok(b.ohneKonto.length === 2 && b.ohneKonto[0].grund === 'kein_treffer' && b.ohneKonto[1].grund === 'kein_treffer_ohne_email', 'ohne Konto: ID + Grund');
  ok(log.length === 1 && !/Geheim|Name|example|2026-/.test(log.join() + JSON.stringify(b.ohneKonto)), 'Protokoll ohne Namen, Adressen, Datumsangaben');
  TA.D.ids = async () => Array(9).fill('14'); b = await TA.lauf({ alle: true });
  ok(b.abgebrochen && b.geprueft === 5, '5 Fehler in Folge → Abbruch');
  const a = TA.argsLesen(['--stichprobe', '60', '--pause', '100', '--von', 'kaputt']);
  ok(a.alle && a.stichprobe === 60 && a.pause === 100 && a.von === undefined && TA.argsLesen(['--nur', '1,x,22']).ids.join() === '1,22', 'Aufruf-Optionen');
  console.log('\ntrainingstage-abgleich-a0560: ' + n + ' Prüfungen grün');
})().catch((e) => { console.error('FAIL ' + (e && e.stack || e)); process.exit(1); });
