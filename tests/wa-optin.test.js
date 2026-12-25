'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0377: Haken im Probetraining-Formular -> Einwilligung (service) + Nummer je E-Mail, Endpunkt geschützt.
const path = require('path'); const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_OPTIN_SECRET = 'geheim-geheim-geheim-1234';
const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Optin = require(path.join(ROOT, 'lib/journeys/optin.js'));
const H = require(path.join(ROOT, 'api/wa-optin.js'));
function res0() { return { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } }; }
async function call(method, headers, body) { const res = res0(); await H({ method, headers: headers || {}, body }, res); return { code: res.statusCode, json: JSON.parse(res.body) }; }
const OK = { 'x-optin-secret': process.env.WA_OPTIN_SECRET };

(async () => {
  let r = await call('GET', OK, {}); assert.strictEqual(r.code, 405);
  r = await call('POST', {}, { email: 'a@b.de', phone: '0151 23456789', checked: true }); assert.strictEqual(r.code, 401);
  r = await call('POST', { 'x-optin-secret': 'falsch' }, { email: 'a@b.de', phone: '0151 23456789', checked: true }); assert.strictEqual(r.code, 401);
  assert.strictEqual((await Consent.get('4915123456789')).service, false, 'ohne Geheimnis nichts gespeichert');
  r = await call('POST', OK, { email: 'a@b.de', phone: '0151 23456789', checked: false }); assert.strictEqual(r.json.error, 'not_checked');
  r = await call('POST', OK, { email: 'a@b.de', phone: '030 123456', checked: true }); assert.strictEqual(r.json.error, 'bad_phone');
  r = await call('POST', OK, { email: 'kaputt', phone: '0151 23456789', checked: true }); assert.strictEqual(r.json.error, 'bad_email');
  assert.strictEqual((await Consent.get('4915123456789')).service, false, 'Fehlversuche speichern nichts');
  r = await call('POST', OK, { email: ' Max@Muster.DE ', phone: '0151 23456789', checked: true, src: 'konfigurator_haken' });
  assert.strictEqual(r.code, 200); assert.ok(r.json.ok && r.json.service); assert.ok(!JSON.stringify(r.json).includes('4915'), 'Antwort ohne Nummer');
  const con = await Consent.get('4915123456789'); assert.ok(con.service && !con.marketing, 'nur service'); assert.strictEqual(con.src, 'konfigurator_haken');
  const o = await Optin.lookup('max@muster.de'); assert.strictEqual(o.phone, '4915123456789'); assert.strictEqual(o.text, Optin.TEXT); assert.ok(o.at > 0 && o.h);
  assert.strictEqual(await Optin.lookup('anders@muster.de'), null);
  await Consent.suppress('4915123456789'); assert.strictEqual((await Consent.get('4915123456789')).service, false, 'STOP sperrt weiterhin');
  delete process.env.WA_OPTIN_SECRET; r = await call('POST', OK, { email: 'a@b.de' }); assert.strictEqual(r.code, 503);
  console.log('wa-optin ok');
})().catch((e) => { console.error(e); process.exit(1); });
