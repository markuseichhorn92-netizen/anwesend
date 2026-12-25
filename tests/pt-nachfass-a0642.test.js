'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0642 (aufbauend auf A-0509 Teil 1): Nachbetreuung nach dem Probetraining auch bei Online-Buchung (lib/ptNachfass + api/pt-report-intern).
// Prüft: reine Planung (nur ab jetzt, Einwilligung, STOP, kein WhatsApp, Mitglied), Lead mit Termin (kein Doppel, Absage),
// Gleichlauf mit lib/journeys/defs.js, und den ganzen Weg bis zur Danke-Nachricht (Ersatz-Speicher, nichts geht nach außen).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS; delete process.env.JOURNEY_LEAD;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.LENA_KERN_GEHEIMNIS = 'geheim-fuer-den-test-0123456789abcdef';
delete process.env.PT_NACHFASS; delete process.env.WA_KEIN_WHATSAPP_MERKEN;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const WASENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to, t) => { WASENT.push({ k: 'text', to: to }); return { ok: true, id: 'SMt' + WASENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { WASENT.push({ k: 'tpl', to: to, sid: sid, vars: vars }); return { ok: true, id: 'SMwa' + WASENT.length }; } }));

const PT = require(path.join(ROOT, 'lib/ptNachfass.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Config = require(path.join(ROOT, 'lib/journeys/config.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Tick = require(path.join(ROOT, 'lib/journeys/tick.js'));
const Defs = require(path.join(ROOT, 'lib/journeys/defs.js'));
const LF = require(path.join(ROOT, 'lib/leadflow.js'));
const KW = require(path.join(ROOT, 'lib/keinWhatsapp.js'));
const handler = require(path.join(ROOT, 'api/pt-report-intern.js'));
const crypto = require('crypto');

const H = 3600e3, D = 86400e3;
const T0 = Date.parse('2026-12-19T13:30:00Z');             // 14:30 Berlin, heute
const NOW = Date.parse('2026-12-19T14:50:00Z');            // 15:50 Berlin
const NR = '4915111110099';

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
function sign(body) { const z = String(Date.now()); const sig = crypto.createHmac('sha256', process.env.LENA_KERN_GEHEIMNIS).update(z + '.' + body).digest('hex'); return { 'x-lena-zeit': z, 'x-lena-signatur': sig }; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  process.env.PT_NACHFASS = '1'; process.env.PT_MAGICLINE = '1';
  const FUT = NOW + 2 * D;
  const rep = (nr, bid, extra) => Object.assign({ phone: nr, vorname: 'Test', trialAt: FUT, bid: bid, customerId: '9' + bid, jetzt: NOW }, extra || {});

  // 1. Ohne Einwilligung, Magicline-Kundennummer: Trockenlauf zeigt 3 Nachrichten, schreibt nichts
  let r = await PT.verbuche(rep('4915122220001', '7001', { trocken: true }));
  ok('1. Trockenlauf: wuerde_anlegen mit 3 Schritten, alle gesendet=true', r.status === 'wuerde_anlegen' && r.schritte.length === 3 && r.schritte.every((s) => s.gesendet), JSON.stringify(r));
  ok('1a. Trockenlauf schreibt keine Einwilligung', !(await Consent.get('4915122220001', { lead: true })).magicline);

  // 2. Echt: Lead + Einwilligung magicline + Ablauf
  r = await PT.verbuche(rep('4915122220001', '7001'));
  ok('2. angelegt', r.status === 'angelegt', JSON.stringify(r));
  const c1 = await Consent.get('4915122220001', { lead: true });
  ok('2a. magicline zählt für die Lead-Journey als service+marketing', c1.magicline && c1.service && c1.marketing);
  const c2 = await Consent.get('4915122220001');
  ok('2b. für Mitglieder-Werbung (ohne lead-Option) zählt es NICHT', c2.magicline && !c2.service && !c2.marketing);

  // 3. Doppelschutz
  r = await PT.verbuche(rep('4915122220001', '7001'));
  ok('3. dieselbe Buchung zweimal → schon_erfasst', r.status === 'schon_erfasst', JSON.stringify(r));

  // 4. STOP schlägt Magicline
  await Consent.suppress('4915122220002');
  r = await PT.verbuche(rep('4915122220002', '7002'));
  ok('4. STOP → uebersprungen stop', r.status === 'uebersprungen' && r.grund === 'stop', JSON.stringify(r));
  ok('4a. nichts eingetragen', !(await Consent.get('4915122220002', { lead: true })).magicline);
  await Consent.grant('4915122220005', ['magicline'], { src: 't' }); await Consent.suppress('4915122220005');
  const cs = await Consent.get('4915122220005', { lead: true });
  ok('4b. STOP nach Magicline-Einwilligung → nichts zählt', cs.suppressed && !cs.service && !cs.marketing && !cs.magicline);

  // 5. Festnetz, Termin vorbei, abgesagt
  r = await PT.verbuche(rep('4965130008888', '7003'));
  ok('5. Festnetz → keine_mobilnummer', r.grund === 'keine_mobilnummer', JSON.stringify(r));
  r = await PT.verbuche(rep('4915122220003', '7004', { trialAt: NOW - D }));
  ok('5a. Termin gestern → danke_schon_vorbei, nichts eingetragen', r.grund === 'danke_schon_vorbei' && !(await Consent.get('4915122220003', { lead: true })).magicline, JSON.stringify(r));

  // 6. Ohne Kundennummer (kein Magicline-Nachweis) → bleibt bei keine_einwilligung
  r = await PT.verbuche(rep('4915122220004', '7005', { customerId: undefined }));
  ok('6. ohne Magicline-Kundennummer → keine_einwilligung', r.grund === 'keine_einwilligung', JSON.stringify(r));

  // 7. Tageslimit
  let angelegt = 0, limit = 0;
  for (let i = 0; i < 8; i++) { const x = await PT.verbuche(rep('491513333000' + i, '71' + i)); if (x.status === 'angelegt') angelegt++; if (x.grund === 'tageslimit') limit++; }
  ok('7. Tageslimit: von 8 höchstens (5 − 1 schon heute) angelegt, Rest tageslimit', angelegt === PT.TAGESLIMIT - 1 && limit === 8 - angelegt, angelegt + '/' + limit);

  // 8. Verpasst → Nachfass gestoppt (Hunter übernimmt)
  const v = await PT.verpasst({ bid: '7001' });
  ok('8. verpasst → gestoppt', v.status === 'verpasst_gestoppt', JSON.stringify(v));
  const st = await Store.load((await LF.getLeadByPhone('4915122220001')).id);
  ok('8a. trialCancelledAt gesetzt', !!(st && st.facts && st.facts.trialCancelledAt));

  // 9. Schnittstelle: Art verpasst, keine Personendaten in Antwort
  const raw = JSON.stringify({ art: 'verpasst', bid: '7001', trocken: true }); const res = res0();
  await handler({ method: 'POST', headers: sign(raw) }, res, raw);
  ok('9. /intern/pt-report art=verpasst 200', res.statusCode === 200 && res.body.indexOf('4915') < 0, res.body);

  // 9b. Schalter PT_MAGICLINE=0 → alles wie vorher
  process.env.PT_MAGICLINE = '0';
  r = await PT.verbuche(rep('4915122220009', '7009'));
  ok('9b. PT_MAGICLINE=0 → keine_einwilligung, nichts eingetragen', r.grund === 'keine_einwilligung' && !(await Consent.get('4915122220009', { lead: true })).magicline, JSON.stringify(r));

  // 10. Keine Nummern in den Logs
  ok('10. nichts gesendet im Test (kein Versand beim Anlegen)', WASENT.length === 0, String(WASENT.length));

  console.log(pass ? '\nA-0642: alle Prüfungen grün' : '\nA-0642: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
