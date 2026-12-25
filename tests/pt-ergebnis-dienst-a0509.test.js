'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
require('./_uhr')('2026-12-24T05:00:00Z');   // feste Kalenderdaten im Test (A-0700)
// A-0509 Teil 2: Kraftwerte nach dem Probetraining (lib/ptErgebnisDienst, lib/ptErgebnisse, api/pt-ergebnis).
// Nur erfundene Platzhalterwerte und Nummern; Ersatz-Speicher; MyWellness, WhatsApp und Twilio sind ersetzt – es geht nichts nach außen.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.LENA_KERN_GEHEIMNIS = 'geheim-fuer-den-test-0123456789abcdef';
process.env.BERICHT_KEY = 'test-schluessel-fuer-bericht-0123456789';
delete process.env.WA_PT_ERGEBNISSE; delete process.env.PT_ERGEBNIS_FRAGE_SID; delete process.env.WA_KEIN_WHATSAPP_MERKEN; delete process.env.PT_ERGEBNIS_BASE;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const SENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to, t) => { SENT.push({ k: 'text', to: to, text: t }); return { ok: true, id: 'SMt' + SENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { SENT.push({ k: 'tpl', to: to, sid: sid, vars: vars }); return { ok: true, id: 'SMv' + SENT.length }; } }));
const MW = { calls: 0, antwort: null };
inject('lib/mwWerte.js', { werteFor: async (p) => { MW.calls++; MW.last = p; return MW.antwort; }, on: () => true, configured: () => true });
const LOGS = [];
const origLog = console.log; console.log = function () { LOGS.push(Array.prototype.slice.call(arguments).join(' ')); };

const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js'));
const DI = require(path.join(ROOT, 'lib/ptErgebnisDienst.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const KW = require(path.join(ROOT, 'lib/keinWhatsapp.js'));
const Privacy = require(path.join(ROOT, 'lib/privacy.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const handler = require(path.join(ROOT, 'api/pt-report-intern.js'));
const seite = require(path.join(ROOT, 'api/pt-ergebnis.js'));
const crypto = require('crypto');

const H = 3600e3, D = 86400e3;
const START = Date.parse('2026-12-19T13:30:00Z'), END = START + 3600e3;   // 14:30–15:30 Berlin
const JETZT = END + 3 * H;                                                // 18:30 Berlin
const NR = '4915111110088', GEB = '1990-05-17';
const SID = 'HX' + 'a'.repeat(32);
function werte(datum) { return { ok: true, found: true, werte: { tests: { ergebnisse: [
  { test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '117 kg', datum: datum, bewertung: 'Gut' },
  { test: '1RM Chest Press Biostrength', geraet: 'Chest Press', ergebnis: '43,5 kg', datum: datum },
  { test: '1RM Low Row Biostrength', geraet: 'Low Row', ergebnis: '52 kg', datum: '24.06.2025' } ] } } }; }
const O = (x) => Object.assign({ phone: NR, vorname: 'Anna', geburt: GEB, customerId: '900001', bid: 'B9001', start: START, end: END, jetzt: JETZT }, x || {});
function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
function sign(body) { const z = String(Date.now()); return { 'x-lena-zeit': z, 'x-lena-signatur': crypto.createHmac('sha256', process.env.LENA_KERN_GEHEIMNIS).update(z + '.' + body).digest('hex') }; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; origLog((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  MW.antwort = werte('19.12.2026');

  // 1. Schalter aus
  let r = await DI.pruefen(O());
  ok('1. Schalter aus: nichts, MyWellness wird nicht gefragt', r.status === 'aus' && MW.calls === 0 && SENT.length === 0);
  ok('1a. Schalter aus: Antwort-Haken tut nichts', (await DI.turn({ phone: NR, text: 'Ja' })).handled === false);
  process.env.WA_PT_ERGEBNISSE = '1';

  // 2. Zeitfenster
  r = await DI.pruefen(O({ jetzt: END + 1 * H }));
  ok('2. weniger als 2 Std. nach Terminende: warten', r.status === 'warten' && r.grund === 'zu_frisch' && r.ab === END + 2 * H && SENT.length === 0);
  r = await DI.pruefen(O({ jetzt: END + 5 * D }));
  ok('2a. mehr als 4 Tage: aufgegeben', r.status === 'aufgegeben' && SENT.length === 0);

  // 3. Einwilligung / STOP / kein WhatsApp / ohne Vorlage
  r = await DI.pruefen(O());
  ok('3. keine Einwilligung: nichts', r.grund === 'keine_einwilligung' && SENT.length === 0 && MW.calls === 0, JSON.stringify(r));
  await Consent.grant(NR, ['service'], { src: 'probetraining_haken' });
  r = await DI.pruefen(O());
  ok('3a. Termin-Haken genügt für die Frage, aber ohne genehmigte Vorlage: nichts (und MyWellness nicht gefragt)', r.status === 'ohne_vorlage' && MW.calls === 0 && SENT.length === 0, JSON.stringify(r));
  process.env.PT_ERGEBNIS_FRAGE_SID = SID;
  await Consent.suppress(NR);
  r = await DI.pruefen(O());
  ok('3b. STOP: nichts', r.grund === 'stop' && SENT.length === 0);
  await Consent.unsuppress(NR); process.env.WA_KEIN_WHATSAPP_MERKEN = '1'; await KW.merke(NR, 63024);
  r = await DI.pruefen(O());
  ok('3c. Vermerk „kein WhatsApp“: nichts', r.grund === 'kein_whatsapp' && SENT.length === 0);
  await KW.loesche(NR);

  // 4. Werte fehlen / sind alt / nicht lesbar → nichts, nie Ersatztext
  MW.antwort = { ok: true, found: true, werte: { tests: { ergebnisse: [{ test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '100 kg', datum: '01.03.2025' }] } } };
  r = await DI.pruefen(O());
  ok('4. nur alte Werte: warten, nichts gesendet', r.status === 'warten' && r.grund === 'keine_werte' && SENT.length === 0, JSON.stringify(r));
  MW.antwort = { ok: true, found: false };
  r = await DI.pruefen(O());
  ok('4a. kein MyWellness-Profil: warten', r.grund === 'keine_werte' && SENT.length === 0);
  MW.antwort = { ok: false, error: 'bridge_unreachable' };
  r = await DI.pruefen(O());
  ok('4b. Lese-Dienst nicht erreichbar: warten', r.grund === 'werte_nicht_lesbar' && SENT.length === 0);
  ok('4c. nichts gespeichert, solange keine Werte da sind', (await KV.getJSON(DI.K.st('B9001'))) == null);

  // 5. Werte da → Trockenlauf, dann Frage (Vorlage, ohne Werte)
  MW.antwort = werte('19.12.2026');
  r = await DI.pruefen(O({ trocken: true }));
  ok('5. Trockenlauf: würde fragen, nichts gesendet, nichts gespeichert', r.status === 'wuerde_fragen' && SENT.length === 0 && (await KV.getJSON(DI.K.st('B9001'))) == null, JSON.stringify(r));
  r = await DI.pruefen(O());
  ok('5a. Frage geht als Vorlage raus (nur Vorname, keine Werte)', r.status === 'frage_gesendet' && SENT.length === 1 && SENT[0].k === 'tpl' && SENT[0].sid === SID && JSON.stringify(SENT[0].vars) === '{"1":"Anna"}', JSON.stringify(SENT));
  ok('5b. Frage-Text hat keine Werte und keine Gesundheitsangaben', !/\d/.test(DI.VORLAGE.body.replace('{{1}}', '')) && /Soll ich dir deine Ergebnisse/.test(DI.VORLAGE.body) && DI.VORLAGE.knoepfe.length === 2);
  r = await DI.pruefen(O({ jetzt: JETZT + 600e3 }));
  ok('5c. nächste Meldung: nur warten, keine zweite Frage', r.status === 'wartet_auf_antwort' && SENT.length === 1);

  // 6. Antwort ohne Bezug → unbehandelt; „Ja“ → Einwilligung + Werte
  ok('6. fremde Nachricht („Danke“) wird nicht verschluckt', (await DI.turn({ phone: NR, text: 'Danke dir' })).handled === false && SENT.length === 1);
  ok('6a. andere Nummer: unbehandelt', (await DI.turn({ phone: '4915199999999', text: 'Ja' })).handled === false);
  const vorher = SENT.length;
  const t = await DI.turn({ phone: NR, payload: 'fi_pt_ergebnis_frage_v1_1', text: 'Ja, schick sie mir' });
  const w = SENT[vorher];
  ok('6b. Knopf „Ja“: Werte-Nachricht als Text', t.handled === true && SENT.length === vorher + 1 && w.k === 'text' && /117 kg/.test(w.text) && /43,5 kg/.test(w.text), JSON.stringify(w));
  ok('6c. nur Werte vom Termintag (alte Messung fehlt), Messdatum, Hinweise, Gewichts-Hinweis', !/52 kg/.test(w.text) && /19\.12\.2026/.test(w.text) && /keine ärztliche Beratung/.test(w.text) && /deutlich leichter/.test(w.text));
  const m = /https:\/\/wa\.fit-inn-trier\.de\/e\/([a-f0-9]{48})/.exec(w.text);
  ok('6d. persönlicher Link auf wa.fit-inn-trier.de/e/<Code>, Adresse ohne Werte', !!m && m[0].indexOf('117') < 0 && m[0].indexOf(NR) < 0);
  const ein = await Privacy.currentConsents('wa' + NR);
  ok('6e. Einwilligung mit Zeitstempel gespeichert (Antwort = Einwilligung)', JSON.stringify(ein).indexOf('wa_pt_ergebnisse') >= 0 && /"at":\d{10,}|"grantedAt"|"timestamp"|"at"/.test(JSON.stringify(ein)), JSON.stringify(ein).slice(0, 300));
  const stNach = await KV.getJSON(DI.K.st('B9001'));
  ok('6f. Zustand „werte“, Geburtsdatum/Magicline-Nr. wieder gelöscht', stNach.stage === 'werte' && !stNach.geb && !stNach.ml && !(await KV.get(DI.K.ph(NR))));
  r = await DI.pruefen(O({ jetzt: JETZT + 3600e3 }));
  ok('6g. nur einmal je Termin', r.status === 'werte' && SENT.length === vorher + 1);

  // 7. Ergebnis-Seite: GET, Geburtsdatum, Sperre, Inhalt
  const token = m[1];
  const rec = await R.store.redisPipeline([['GET', 'ptergebnis:' + token]]);
  ok('7. im Speicher liegen die Werte nur verschlüsselt', rec[0] && rec[0].indexOf('117') < 0 && rec[0].indexOf('Leg Press') < 0 && rec[0].indexOf('"d":"v1.') > 0);
  async function seiteCall(method, tok, body) {
    const res = res0(); const raw = body ? JSON.stringify(body) : '';
    await seite({ method: method, url: '/e/' + tok, headers: {} }, res, raw); return res;
  }
  let g = await seiteCall('GET', token);
  ok('7a. GET liefert die Seite (nicht zwischenspeicherbar, nicht indexierbar, ohne Werte im HTML)', g.statusCode === 200 && /Geburtsdatum/.test(g.body) && !/117 ?kg|"wert":117/.test(g.body) && /no-store/.test(g.headers['Cache-Control']) && /noindex/.test(g.headers['X-Robots-Tag']));
  g = await seiteCall('GET', 'zzz'); ok('7b. unbekannte Adresse: 404', g.statusCode === 404);
  g = await seiteCall('POST', token, { geburt: '1991-01-01' });
  ok('7c. falsches Geburtsdatum: abgelehnt, keine Werte', g.statusCode === 401 && g.body.indexOf('117') < 0);
  g = await seiteCall('POST', token, { geburt: '17.05.1990' });
  const j = JSON.parse(g.body);
  ok('7d. richtiges Geburtsdatum (auch TT.MM.JJJJ): Werte und Hinweise', g.statusCode === 200 && j.ok && j.daten.kraft.length === 2 && j.daten.kraft.some((k) => k.wert === 117 && k.einheit === 'kg') && /deutlich leichter/.test(j.daten.gewichtHinweis) && /keine ärztliche Beratung/.test(j.daten.hinweis) && j.daten.termin === '19.12.2026', g.body);
  g = await seiteCall('POST', token, { geburt: GEB }); ok('7e. mehrfach öffenbar', g.statusCode === 200);
  for (let i = 0; i < 5; i++) await seiteCall('POST', token, { geburt: '2000-01-01' });
  g = await seiteCall('POST', token, { geburt: GEB });
  ok('7f. nach 5 Fehlversuchen gesperrt (auch mit richtigem Datum)', g.statusCode === 410 && g.body.indexOf('117') < 0);

  // 8. „Nein“ – nichts, nie wieder
  SENT.length = 0;
  const NR2 = '4915111110077'; await Consent.grant(NR2, ['service', 'marketing'], { src: 'test' });
  await DI.pruefen(O({ phone: NR2, bid: 'B9002' }));
  const n0 = SENT.length;
  const tn = await DI.turn({ phone: NR2, text: 'Nein danke' });
  ok('8. „Nein danke“: nur die kurze Bestätigung, keine Werte', tn.handled && SENT.length === n0 + 1 && SENT[n0].k === 'text' && !/kg/.test(SENT[n0].text) && /schicke dir nichts/.test(SENT[n0].text), JSON.stringify(SENT[n0]));
  r = await DI.pruefen(O({ phone: NR2, bid: 'B9002', jetzt: JETZT + 2 * H }));
  ok('8a. danach nie wieder (auch bei neuer Meldung)', r.status === 'nein' && SENT.length === n0 + 1);

  // 9. Freier Text „ja gerne“ zählt, Werte fehlen inzwischen → „Ja“ gemerkt, Werte später
  const NR3 = '4915111110066'; await Consent.grant(NR3, ['marketing'], { src: 'test' });
  SENT.length = 0; MW.antwort = werte('19.12.2026');
  await DI.pruefen(O({ phone: NR3, bid: 'B9003' }));
  MW.antwort = { ok: true, found: true, werte: { tests: { ergebnisse: [] } } };
  const tj = await DI.turn({ phone: NR3, text: 'Ja gerne!' });
  ok('9. „Ja gerne!“ (Freitext) zählt, aber Werte sind gerade weg: nur „folgen“-Hinweis, keine Werte', tj.handled && SENT.length === 2 && /schicke ich sie dir/.test(SENT[1].text) && !/kg/.test(SENT[1].text), JSON.stringify(SENT.map((x) => x.text || x.k)));
  MW.antwort = werte('19.12.2026');
  r = await DI.pruefen(O({ phone: NR3, bid: 'B9003', jetzt: JETZT + 30 * 60e3 }));
  ok('9a. später sind die Werte da: gehen jetzt raus (Einwilligung liegt vor)', r.status === 'werte_gesendet' && SENT.length === 3 && /117 kg/.test(SENT[2].text), JSON.stringify(r));

  // 10. keine Antwort: nach 5 Tagen erledigt, nichts mehr
  const NR4 = '4915111110055'; await Consent.grant(NR4, ['service'], { src: 'test' });
  SENT.length = 0; await DI.pruefen(O({ phone: NR4, bid: 'B9004' }));
  const sti = await KV.getJSON(DI.K.st('B9004')); sti.frageAt = JETZT - 6 * D; await KV.set(DI.K.st('B9004'), sti, 100000);
  r = await DI.pruefen(O({ phone: NR4, bid: 'B9004', jetzt: JETZT }));
  ok('10. nach 5 Tagen ohne Antwort: erledigt, kein Versand der Werte', r.status === 'keine_antwort' && SENT.length === 1 && (await DI.turn({ phone: NR4, text: 'Ja' })).handled === false);

  // 10b. ohne ausdrücklichen Haken: nur mit eigener Freigabe (PT_ERGEBNIS_OHNE_HAKEN), STOP gilt immer
  const NR6 = '4915111110033'; SENT.length = 0;
  r = await DI.pruefen(O({ phone: NR6, bid: 'B9006' }));
  ok('10b. ohne Einwilligung und ohne Freigabe: nichts', r.grund === 'keine_einwilligung' && SENT.length === 0);
  process.env.PT_ERGEBNIS_OHNE_HAKEN = '1';
  r = await DI.pruefen(O({ phone: NR6, bid: 'B9006' }));
  ok('10c. mit Freigabe PT_ERGEBNIS_OHNE_HAKEN: die Frage (nur Vorlage, keine Werte) geht raus', r.status === 'frage_gesendet' && SENT.length === 1 && SENT[0].k === 'tpl');
  await Consent.suppress('4915111110022');
  r = await DI.pruefen(O({ phone: '4915111110022', bid: 'B9007' }));
  ok('10d. auch mit Freigabe: STOP bleibt STOP', r.grund === 'stop' && SENT.length === 1);
  delete process.env.PT_ERGEBNIS_OHNE_HAKEN;

  // 11. Schnittstelle
  async function call(obj, signed) { const raw = JSON.stringify(obj); const res = res0(); await handler({ method: 'POST', headers: signed === false ? {} : sign(raw) }, res, raw); return res; }
  let c = await call({ art: 'ergebnis', phone: NR }, false);
  ok('11. ohne Signatur: 403', c.statusCode === 403);
  const NR5 = '4915111110044'; await Consent.grant(NR5, ['service'], { src: 'test' });
  c = await call({ art: 'ergebnis', phone: NR5, vorname: 'Mia', geburt: GEB, customerId: '900005', bid: 'B9005', start: START, end: END, trocken: true });
  const cj = JSON.parse(c.body);
  ok('11a. signiert + Trockenlauf: Antwort ohne Nummer/Name/Werte', c.statusCode === 200 && /^(wuerde_fragen|warten|aufgegeben)$/.test(cj.status) && c.body.indexOf(NR5) < 0 && c.body.indexOf('Mia') < 0 && c.body.indexOf('117') < 0, c.body);

  // 12. Protokoll: keine Namen, Nummern, Werte
  console.log = origLog;
  const alle = LOGS.join('\n');
  ok('12. Protokoll ohne Nummern, Vornamen, Messwerte, Geburtsdatum, Codes', !/4915111|Anna|Mia|117|43,5|1990-05-17|\b[a-f0-9]{48}\b/.test(alle) && /\[pt-ergebnis\]/.test(alle), alle.slice(0, 300));

  origLog(pass ? '\nA-0509 Teil 2: alle Prüfungen grün' : '\nA-0509 Teil 2: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.log = console.error; console.error(e); process.exit(1); });
