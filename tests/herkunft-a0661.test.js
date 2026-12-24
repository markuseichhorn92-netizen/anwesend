'use strict';
// A-0661 Herkunft: Schalter aus = nichts, First Touch, Lena-Zeile nur intern, Magicline-Zusatzfeld sicher (lesen, mitsenden, nur Testkunde).
const path = require('path'); const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_OPTIN_SECRET = 'geheim-geheim-geheim-1234';
const R = require('./_memredis').create(); { const p = path.join(ROOT, 'lib/store.js'); require.cache[p] = { id: p, filename: p, loaded: true, exports: R.store }; }
const H = require(path.join(ROOT, 'lib/herkunft.js'));
const API = require(path.join(ROOT, 'api/wa-optin.js'));
const G = { 'x-optin-secret': process.env.WA_OPTIN_SECRET };
async function call(herkunft) { const res = { setHeader() {}, end(x) { this.body = x; } }; await API({ method: 'POST', headers: G, body: { herkunft } }, res); return { code: res.statusCode, json: JSON.parse(res.body) }; }
(async () => {
  delete process.env.HERKUNFT_AN;
  assert.strictEqual((await call({ kennung: 'hauptseite', kanal: 'organisch', email: 'a@b.de' })).json.error, 'off', 'Schalter aus = nichts');
  assert.strictEqual(await H.fuerKontakt({ email: 'a@b.de' }), null);
  process.env.HERKUNFT_AN = '1';
  for (const bad of [{ kennung: 'Haupt Seite', kanal: 'meta', email: 'a@b.de' }, { kennung: 'x', kanal: 'tiktok', email: 'a@b.de' }, { kennung: 'x', kanal: 'meta', kampagne: 'a b<', email: 'a@b.de' }, { kennung: 'x', kanal: 'meta' }])
    assert.strictEqual((await call(bad)).code, 400, JSON.stringify(bad));
  let r = await call({ kennung: 'direkt', kanal: 'direkt', email: 'Anna@Test.de', phone: '0151 23450101' }); assert.strictEqual(r.code, 200);
  // direkt wird durch echte Herkunft ersetzt, danach bleibt First Touch
  r = await call({ kennung: 'angebot-januar', kanal: 'meta', kampagne: 'januar27', email: 'anna@test.de', phone: '0151 23450101' }); assert.strictEqual(r.code, 200);
  await call({ kennung: 'hauptseite', kanal: 'organisch', email: 'anna@test.de' });
  let rec = await H.fuerKontakt({ phone: '+4915123450101' }); assert.ok(rec.k === 'angebot-januar' && rec.c === 'meta' && rec.m === 'januar27', 'First Touch');
  rec = await H.fuerKontakt({ email: 'ANNA@test.de' }); assert.strictEqual(rec.k, 'angebot-januar');
  assert.ok(!JSON.stringify([...Object.values(R.store._dump ? R.store._dump() : {})]).includes('anna@test.de'));
  const z = H.lenaZeile(rec); assert.ok(/nur intern/.test(z) && /NIE/.test(z) && /januar/.test(z));
  assert.strictEqual(H.lenaZeile({ k: 'direkt', c: 'direkt' }), '');
  assert.strictEqual(await H.fuerKontakt({ email: 'fremd@test.de' }), null, 'unbekannt = nichts');
  // Magicline-Zusatzfeld
  const calls = []; const mk = (cust, put) => async (m, p, b) => { calls.push([m, p, b]); if (m === 'POST') return { status: 200, json: [{ id: 1212753500 }] }; if (m === 'GET') return cust; return put || { status: 200 }; };
  assert.strictEqual((await H.mlSchreiben('anna@test.de', rec, mk({ status: 200, json: {} }))).grund, 'aus');
  process.env.HERKUNFT_ML_FELD = '1'; process.env.HERKUNFT_ML_FELD_ID = '77'; process.env.HERKUNFT_ML_NUR = '999';
  assert.strictEqual((await H.mlSchreiben('anna@test.de', rec, mk({ status: 200, json: {} }))).grund, 'nicht_testkunde');
  process.env.HERKUNFT_ML_NUR = '1212753500'; calls.length = 0;
  const alt = { status: 200, json: { additionalInformationFieldAssignments: [{ additionalInformationFieldId: 5, value: 'Allergie X' }] } };
  assert.strictEqual((await H.mlSchreiben('anna@test.de', rec, mk(alt))).ok, true);
  const put = calls.find((c) => c[0] === 'PUT'); assert.deepStrictEqual(put[2].map((x) => x.additionalInformationFieldId), [5, 77]); assert.strictEqual(put[2][0].value, 'Allergie X', 'bestehende Felder bleiben');
  for (const bad of [{ status: 500, json: null }, { status: 200, json: { additionalInformationFieldAssignments: [{ value: 'x' }] } }, { status: 200, json: { additionalInformationFieldAssignments: 'kaputt' } }]) {
    calls.length = 0; const x = await H.mlSchreiben('anna@test.de', rec, mk(bad)); assert.strictEqual(x.ok, false); assert.ok(!calls.some((c) => c[0] === 'PUT'), 'bei Lesefehler nichts schreiben');
  }
  calls.length = 0; assert.strictEqual((await H.mlSchreiben('anna@test.de', rec, mk({ status: 200, json: { additionalInformationFieldAssignments: [{ additionalInformationFieldId: 77, value: 'schon' }] } }))).grund, 'schon_gesetzt'); assert.ok(!calls.some((c) => c[0] === 'PUT'));
  console.log('herkunft-a0661 ✓');
})().catch((e) => { console.error(e); process.exit(1); });
