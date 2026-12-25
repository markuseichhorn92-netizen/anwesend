'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0647: Danke („Falls es heute nicht geklappt hat …“) nur für No-Shows. Erschienen = Magicline „abgeschlossen“ + (Werte oder Check-in) bzw. Check-in (showedAt).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS; delete process.env.JOURNEY_LEAD;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.LENA_KERN_GEHEIMNIS = 'geheim-fuer-den-test-0123456789abcdef';
delete process.env.WA_KEIN_WHATSAPP_MERKEN;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const WASENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false,
  sendText: async (to) => { WASENT.push({ k: 'text', to: to }); return { ok: true, id: 'SMt' + WASENT.length }; },
  twilioSendTemplate: async (to, sid, vars) => { WASENT.push({ k: 'tpl', to: to, sid: sid, vars: vars }); return { ok: true, id: 'SMwa' + WASENT.length }; } }));

const PT = require(path.join(ROOT, 'lib/ptNachfass.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Config = require(path.join(ROOT, 'lib/journeys/config.js'));
const Tick = require(path.join(ROOT, 'lib/journeys/tick.js'));
const Defs = require(path.join(ROOT, 'lib/journeys/defs.js'));
const LF = require(path.join(ROOT, 'lib/leadflow.js'));
const handler = require(path.join(ROOT, 'api/pt-report-intern.js'));
const crypto = require('crypto');

const H = 3600e3, D = 86400e3;
const T0 = Date.parse('2026-12-19T13:30:00Z');
const NOW = Date.parse('2026-12-19T10:00:00Z');
function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
function sign(body) { const z = String(Date.now()); const sig = crypto.createHmac('sha256', process.env.LENA_KERN_GEHEIMNIS).update(z + '.' + body).digest('hex'); return { 'x-lena-zeit': z, 'x-lena-signatur': sig }; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  process.env.PT_NACHFASS = '1'; process.env.PT_MAGICLINE = '1';
  await Config.save({ templates: { fi_trial_after: { sid: 'HXafter', status: 'approved' }, fi_trial_offer: { sid: 'HXoffer', status: 'approved' }, fi_lead_last: { sid: 'HXlast', status: 'approved' } } });
  const budget = { ml: 0 };
  const after = Defs.get('lead').steps.find((s) => s.id === 'after');

  // 1. Definition
  const base = { phone: '4915100000001', trialAt: T0, trialCancelledAt: null };
  ok('1. defs: ohne showedAt → Danke geplant', after.when({ facts: { trialAt: T0 } }, {}, {}) === true);
  ok('1a. defs: mit showedAt → kein Danke', after.when({ facts: { trialAt: T0, showedAt: T0 + 1000 } }, {}, {}) === false);

  // 2. Reine Planung
  const p0 = { schalter: true, trialAt: T0, jetzt: NOW, consent: { service: true, marketing: true } };
  const pa = PT.planen(Object.assign({}, p0, { erschienen: true })), pn = PT.planen(p0);
  ok('2. planen erschienen: Danke entfällt, Angebot + Letzte Erinnerung bleiben', !pa.schritte[0].gesendet && pa.schritte[0].grund === 'erschienen' && pa.schritte[1].gesendet && pa.schritte[2].gesendet, JSON.stringify(pa));
  ok('2a. planen No-Show: Danke bleibt', pn.schritte[0].gesendet === true);
  ok('2b. istErschienen (A-0647 Teil 3): EINE Quelle genügt (Check-in, MyWellness, Werte, abgeschlossen); ohne Beleg nein',
    PT.istErschienen({ abgeschlossen: true }) && PT.istErschienen({ werte: true }) && PT.istErschienen({ checkin: true }) && PT.istErschienen({ mywellness: true }) &&
    !PT.istErschienen({ checkin: false, mywellness: false, abgeschlossen: false, werte: false }) && !PT.istErschienen({}) && !PT.istErschienen(null));

  // 3. Erschienen: Termin später „abgeschlossen mit Werten“ gemeldet → Danke geht NICHT raus, Angebot schon
  const nr1 = '4915122220101', nr2 = '4915122220102', nr3 = '4915122220103', nr4 = '4915122220104';
  const rep = (nr, bid) => ({ phone: nr, vorname: 'Test', trialAt: T0, bid: bid, customerId: '9' + bid, jetzt: NOW });
  for (const [nr, bid] of [[nr1, '8101'], [nr2, '8102'], [nr3, '8103'], [nr4, '8104']]) { const r = await PT.verbuche(rep(nr, bid)); ok('3. angelegt ' + bid, r.status === 'angelegt', JSON.stringify(r)); }
  let r = await PT.erschienen({ bid: '8101', abgeschlossen: true, werte: true, jetzt: T0 + 2 * H });
  ok('3a. erschienen (abgeschlossen+Werte) vermerkt', r.status === 'erschienen_vermerkt', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8101', abgeschlossen: true, werte: true });
  ok('3b. zweite Meldung: schon_erschienen', r.status === 'schon_erschienen', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8102', abgeschlossen: true, checkin: true, jetzt: T0 + 2 * H });
  ok('3c. erschienen (abgeschlossen+Check-in) vermerkt', r.status === 'erschienen_vermerkt', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8103', abgeschlossen: false, werte: false, checkin: false, mywellness: false, jetzt: T0 + 2 * H });
  ok('3d. keine Quelle belegt → nicht erschienen, nichts geändert', r.status === 'nicht_erschienen', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8104' });
  ok('3e. leere Meldung (No-Show) → nicht erschienen', r.status === 'nicht_erschienen', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8101', abgeschlossen: true, werte: true, trocken: true });
  ok('3f. unbekannte/Trocken: keine Personendaten', JSON.stringify(r).indexOf('4915') < 0);

  WASENT.length = 0;
  const L = async (nr) => LF.getLeadByPhone(nr);
  const send = async (nr, t) => { const l = await L(nr); const n0 = WASENT.length; await Tick.processOne(l.id, t, budget); return WASENT.slice(n0); };
  const tDanke = T0 + 3 * H + 5 * 60e3;
  ok('4. Erschienen (Werte): um Danke-Zeit KEINE Nachricht', (await send(nr1, tDanke)).length === 0, JSON.stringify(WASENT));
  ok('4a. Erschienen (Check-in): KEINE Nachricht', (await send(nr2, tDanke)).length === 0);
  const s3 = await send(nr3, tDanke);
  ok('4b. abgeschlossen ohne Werte/Check-in: Danke geht raus (wie bisher)', s3.length === 1 && s3[0].sid === 'HXafter', JSON.stringify(s3));
  const s4 = await send(nr4, tDanke);
  ok('4c. No-Show: Danke geht raus (wie bisher)', s4.length === 1 && s4[0].sid === 'HXafter', JSON.stringify(s4));
  const so = await send(nr1, T0 + 2 * D + 5 * 60e3);
  ok('4d. Erschienen bekommt 2 Tage später das Angebot', so.length === 1 && so[0].sid === 'HXoffer', JSON.stringify(so));

  r = await PT.erschienen({ bid: '8103', mywellness: true, jetzt: T0 + 2 * H });
  ok('3g. nur MyWellness-Beleg genügt (A-0647 Teil 3)', r.status === 'erschienen_vermerkt', JSON.stringify(r));
  r = await PT.erschienen({ bid: '8104', abgeschlossen: true, jetzt: T0 + 2 * H });
  ok('3h. nur „abgeschlossen“ genügt (A-0647 Teil 3)', r.status === 'erschienen_vermerkt', JSON.stringify(r));

  // 5. Anlegen mit schon bekannten Erschienen-Daten (Termin in Zukunft): Danke nicht geplant
  const t = await PT.verbuche(Object.assign(rep('4915122220105', '8105'), { abgeschlossen: true, werte: true, trocken: true }));
  ok('5. verbuche trocken erschienen: Danke ohne Versand, Rest gesendet', t.schritte[0].gesendet === false && t.schritte[0].grund === 'erschienen' && t.schritte[1].gesendet, JSON.stringify(t));

  // 6. Schnittstelle
  const raw = JSON.stringify({ art: 'erschienen', bid: '8101', abgeschlossen: true, werte: true, trocken: true }); const res = res0();
  await handler({ method: 'POST', headers: sign(raw) }, res, raw);
  ok('6. /intern/pt-report art=erschienen 200 ohne Personendaten', res.statusCode === 200 && res.body.indexOf('4915') < 0 && /"ok":true/.test(res.body), res.body);

  // 7. Schalter aus
  process.env.PT_NACHFASS = '0';
  r = await PT.erschienen({ bid: '8101', abgeschlossen: true, werte: true });
  ok('7. Schalter aus → status aus', r.status === 'aus');

  console.log(pass ? '\nA-0647: alle Prüfungen grün' : '\nA-0647: FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
