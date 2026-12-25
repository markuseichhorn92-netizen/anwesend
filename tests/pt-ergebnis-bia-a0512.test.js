'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
require('./_uhr')('2026-12-24T05:00:00Z');   // feste Kalenderdaten im Test (A-0700)
// A-0512: Ergebnisse = Kraft UND/ODER Körperanalyse nach dem Probetraining + schöne Ergebnis-Seite.
// Erfundene Platzhalterwerte/Nummern; Ersatz-Speicher; MyWellness/WhatsApp/Twilio ersetzt – nichts geht nach außen.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.LENA_KERN_GEHEIMNIS = 'geheim-fuer-den-test-0123456789abcdef';
process.env.BERICHT_KEY = 'test-schluessel-fuer-bericht-0123456789';
process.env.WA_PT_ERGEBNISSE = '1'; process.env.PT_ERGEBNIS_FRAGE_SID = 'HX' + 'a'.repeat(32); delete process.env.PT_ERGEBNIS_BASE;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const SENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to, t) => { SENT.push({ k: 'text', text: t }); return { ok: true, id: 'SMt' + SENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { SENT.push({ k: 'tpl', sid, vars }); return { ok: true, id: 'SMv' + SENT.length }; } }));
const MW = { antwort: null };
inject('lib/mwWerte.js', { werteFor: async () => MW.antwort, on: () => true, configured: () => true });
const LOGS = [];
const origLog = console.log; console.log = function () { LOGS.push(Array.prototype.slice.call(arguments).join(' ')); };

const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js'));
const DI = require(path.join(ROOT, 'lib/ptErgebnisDienst.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const seite = require(path.join(ROOT, 'api/pt-ergebnis.js'));

const H = 3600e3;
const START = Date.parse('2026-12-19T13:30:00Z'), END = START + H, JETZT = END + 3 * H;
const GEB = '1990-05-17';
const w = (name, wert, ib, datum) => ({ name, wert, datum: datum || '19.12.2026', idealbereich: ib || null, bewertung: 'Streng geheim' });
const KRAFT = (d) => [{ test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '117 kg', datum: d || '19.12.2026', bewertung: 'Gut' }, { test: '1RM Low Row Biostrength', geraet: 'Low Row', ergebnis: '52 kg', datum: d || '19.12.2026' }];
const KOERPER = (d) => ({ anzahl: 7, kategorien: [{ name: 'Körperzusammensetzung', unterkategorie: '', werte: [
  w('Gewicht', '71,3 kg', null, d), w('Körperfettanteil', '26,4 %', '21 – 31', d), w('Skelettmuskelmasse', '25,2 kg', '22 – 26,8', d), w('Körperwasser', '48 %', '45 – 60', d),
  w('Viszeralfett', '12', '1 – 9', d), w('Grundumsatz', '1432 kcal', null, d), w('Muskelmasse rechter Arm', '2,9 kg', '2 – 3', d)] }] });
function mw(o) { return { ok: true, found: true, werte: { tests: { ergebnisse: o.kraft || [] }, koerper: o.koerper || { anzahl: 0, kategorien: [] } } }; }
let n = 0;
const O = (x) => Object.assign({ phone: '49151111101' + (10 + n), vorname: 'Anna', geburt: GEB, customerId: '90' + n, bid: 'BIA' + n, start: START, end: END, jetzt: JETZT }, x || {});
function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
const post = async (tok, geb) => { const r = res0(); await seite({ method: 'POST', url: '/e/' + tok, headers: {} }, r, JSON.stringify({ geburt: geb })); return r; };

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const T = (k) => PE.TEXT[k];

  ok('0. Frage-Vorlage: genauer Wortlaut', T('frageVorlageBody') === 'Hallo {{1}}, schön, dass du beim Probetraining dabei warst! 💪 Deine Messungen sind ausgewertet. Soll ich dir deine Ergebnisse hier schicken?');

  // Körperanalyse-Lesen
  const k1 = PE.koerperFuerTermin(mw({ koerper: KOERPER() }).werte, '2026-12-19');
  ok('1. Körperanalyse vom Termintag: Kernwerte da, Arm-Segment nicht', k1 && ['gewicht', 'kfa', 'muskel', 'wasser', 'visz', 'grundumsatz'].every((x) => k1.werte.some((v) => v.key === x)) && !k1.werte.some((v) => /Arm/.test(v.name)) && k1.datum === '19.12.2026');
  ok('1a. A-0518: keine Einstufung (kein Richtbereich/Lage), Einheit aus dem Wert, nichts umgerechnet', k1.werte.every((v) => !('lage' in v) && !('richt' in v)) && k1.werte.find((v) => v.key === 'kfa').einheit === '%' && k1.werte.find((v) => v.key === 'gewicht').wert === 71.3);
  ok('1b. alte Messung (vor dem Termintag) zählt nicht', PE.koerperFuerTermin(mw({ koerper: KOERPER('01.06.2026') }).werte, '2026-12-19') === null);
  ok('1c. nur Gewicht/BMI (keine BIA) zählt nicht', PE.koerperFuerTermin({ koerper: { kategorien: [{ werte: [w('Gewicht', '70 kg'), w('BMI', '23,1')] }] } }, '2026-12-19') === null);
  ok('1d. Muskelmasse ohne erkennbare Einheit wird nicht gezeigt (nie geraten)', !(PE.koerperFuerTermin({ koerper: { kategorien: [{ werte: [w('Körperfettanteil', '26 %'), w('Skelettmuskelmasse', '25')] }] } }, '2026-12-19').werte.some((v) => v.key === 'muskel')));
  ok('1e. kaputte Eingaben → null', PE.koerperFuerTermin(null, '2026-12-19') === null && PE.koerperFuerTermin({ koerper: { kategorien: 'x' } }, '2026-12-19') === null);

  // Entscheidung
  const kand = { ok: true };
  const dk = PE.entscheide({ schalter: true, kand, kraft: [], koerper: k1, einwilligung: null, stop: false, schon: {} });
  ok('2. nur Körperanalyse → Frage', dk.aktion === 'frage');
  ok('2a. nur Kraft (ohne koerper-Angabe) → Frage (wie bisher)', PE.entscheide({ schalter: true, kand, kraft: [{}], einwilligung: null, schon: {} }).aktion === 'frage');
  ok('2b. nichts da → warten, nichts senden', PE.entscheide({ schalter: true, kand, kraft: [], koerper: null, einwilligung: null, schon: {} }).aktion === 'warten');
  ok('2c. Ja + nur Körper → werte', PE.entscheide({ schalter: true, kand, kraft: [], koerper: k1, einwilligung: 'ja', schon: {} }).aktion === 'werte');

  // Ablauf je Szenario
  async function lauf(label, antwort, erwarte) {
    n++; SENT.length = 0; MW.antwort = antwort; const o = O();
    await Consent.grant(o.phone, ['service'], { src: 'test' });
    let r = await DI.pruefen(o);
    if (!erwarte) { ok(label + ': nichts da → keine Frage, nichts gesendet', SENT.length === 0 && r.status === 'warten', JSON.stringify(r)); return null; }
    ok(label + ': Frage geht raus (ohne Werte)', SENT.length === 1 && SENT[0].k === 'tpl' && !/\d{2}/.test(JSON.stringify(SENT[0].vars)), JSON.stringify(SENT));
    await DI.turn({ phone: o.phone, payload: 'fi_pt_ergebnis_frage_v1_1', text: 'Ja, schick sie mir' });
    const t = SENT[SENT.length - 1].text || '';
    const tok = (/\/e\/([a-f0-9]{48})/.exec(t) || [])[1];
    ok(label + ': Nachricht + Link', !!tok, t.slice(0, 80));
    return { t, tok };
  }
  let x = await lauf('3. nur Kraft', mw({ kraft: KRAFT() }), true);
  ok('3a. Text: Kraft ja, Körperanalyse nein', /Deine Kraft/.test(x.t) && !/Körperanalyse/.test(x.t) && /117 kg/.test(x.t) && !/\(Gut\)/.test(x.t) && /nicht als Trainingsgewichte|keine Trainingsgewichte/.test(x.t));
  x = await lauf('4. nur Körperanalyse', mw({ koerper: KOERPER() }), true);
  ok('4a. Text: Körper ja, Kraft nein, Datum, keine Diagnose, kein Gewichts-Hinweis für Kraft', /Deine Körperanalyse\*? \(gemessen am 19.12.2026\)/.test(x.t) && !/Deine Kraft/.test(x.t) && /71,3 kg/.test(x.t) && /26,4 %/.test(x.t) && /keine Diagnose/.test(x.t) && !/Maximalwerte/.test(x.t));
  ok('4b. Text nennt keine Hersteller-Bewertung und keine Arm-Werte', !/Streng geheim/.test(x.t) && !/2,9/.test(x.t));
  const t4 = x.tok;
  const xb = await lauf('5. beides', mw({ kraft: KRAFT(), koerper: KOERPER() }), true);
  ok('5a. Text: beides, Link, Hinweis', /Deine Kraft/.test(xb.t) && /Deine Körperanalyse/.test(xb.t) && /keine ärztliche Beratung/.test(xb.t) && /Geburtsdatum/.test(xb.t));
  await lauf('6. nichts (nur alte Werte)', mw({ kraft: KRAFT('01.01.2025'), koerper: KOERPER('01.06.2026') }), false);

  // Seite
  const g = res0(); await seite({ method: 'GET', url: '/e/' + xb.tok, headers: {} }, g);
  const rest = g.body.replace(/base64,[A-Za-z0-9+/=]+/g, '');
  ok('7. GET: Seite ohne Werte, no-store, noindex, Bild nur data:', g.statusCode === 200 && /no-store/.test(g.headers['Cache-Control']) && /noindex/.test(g.headers['X-Robots-Tag']) && /img-src data:/.test(g.headers['Content-Security-Policy']) && !/117 ?kg|71,3|26,4/.test(rest));
  ok('7a. Seite barrierefrei: lang, viewport, Label, Fokus, reduced-motion', /lang="de"/.test(g.body) && /name="viewport"/.test(g.body) && /<label for="g">/.test(g.body) && /focus-visible/.test(g.body) && /prefers-reduced-motion/.test(g.body));
  ok('7b. Seite klein genug fürs Handy (< 120 KB), keine Fremd-Anfragen', g.body.length < 120000 && !/https?:\/\/(?!www\.w3\.org)/.test(rest.replace(/xmlns="[^"]*"/g, '')));
  const bad = await post(xb.tok, '1999-01-01');
  ok('8. falsches Geburtsdatum → 401, keine Werte', bad.statusCode === 401 && !/117|71,3/.test(bad.body));
  const gut = await post(xb.tok, '17.05.1990'); const j = JSON.parse(gut.body);
  ok('8a. richtig: Kraft + Körper strukturiert', gut.statusCode === 200 && j.ok && j.daten.kraft.length === 2 && j.daten.koerper.werte.length === 6 && j.daten.koerper.datum === '19.12.2026' && /ärztliche/.test(j.daten.hinweis) && /Maximalwerte/.test(j.daten.gewichtHinweis), gut.body.slice(0, 200));
  ok('8b. Körper-Seite: kein Gewichts-Hinweis, keine Kraft', await (async () => { const jj = JSON.parse((await post(t4, GEB)).body); return jj.ok && jj.daten.kraft.length === 0 && jj.daten.gewichtHinweis === '' && jj.daten.koerper; })());
  for (let i = 0; i < 5; i++) await post(t4, '2000-01-01');
  const gesperrt = await post(t4, GEB);
  ok('9. nach 5 Fehlversuchen gesperrt (auch mit richtigem Datum)', gesperrt.statusCode === 410 && !JSON.parse(gesperrt.body).ok);
  // A-0589: Der Link-Code ist zufälliges Hex und enthält in rund 1 % der Fälle von selbst „117“. Deshalb nicht im Code nach Ziffern suchen,
  // sondern mit festem Zufall beweisen, dass er NUR aus Zufall besteht, und dass die Adresse sonst nichts enthält.
  const krypto = require('crypto'), echt = krypto.randomBytes; let fest;
  krypto.randomBytes = (len) => Buffer.alloc(len, 0xab);
  try { fest = await PE.linkErzeugen({ nr: '900', geburt: GEB, daten: { kraft: KRAFT(), koerper: k1 } }, '', { store: R.store }); } finally { krypto.randomBytes = echt; }
  ok('9a. Adresse enthält nie Werte: nur fester Teil + Zufallscode', fest === 'https://wa.fit-inn-trier.de/e/' + 'ab'.repeat(24) && (xb.t.match(/https?:\/\/\S+/g) || []).every((u) => /^https:\/\/wa\.fit-inn-trier\.de\/e\/[a-f0-9]{48}$/.test(u)) && t4 !== xb.tok, 'Adresse hat ein unerwartetes Format');
  const roh = [].concat(Array.from(R.S.values()), R.keys(), [R.SETS, R.LISTS, R.Z, R.H].map((m) => JSON.stringify(Array.from(m.entries(), ([k, v]) => [k, Array.from(v)])))).join('\n').replace(/"d":"v1\.[A-Za-z0-9+/=.]+"/g, '"d":"<verschlüsselt>"');   // Schlüsseltext kann zufällig „71.3“ enthalten
  ok('9b. Speicher nie im Klartext (Eintrag ist da und verschlüsselt)', !!(R.json('ptergebnis:' + xb.tok) || {}).d && !/71[.,]3|26[.,]4|117 ?kg|Leg Press/.test(roh), 'Klartext im Speicher oder Eintrag fehlt');

  // Protokoll
  const logs = LOGS.join('\n');
  ok('10. Protokoll ohne Werte/Nummern/Namen/Link-Codes', !/71,3|117|26,4|Anna|49151111101|[a-f0-9]{48}/.test(logs) && /werte_gesendet/.test(logs), logs.slice(0, 300));
  origLog(pass ? '\nA-0512: alle Prüfungen grün' : '\nA-0512: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { origLog(e); process.exit(1); });
