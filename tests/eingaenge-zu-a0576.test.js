'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0576: Eingänge ohne Geheimnis sind ZU; Team-WhatsApp achtet auf STOP; Geburtsdatum nicht beliebig oft ratbar; ehrliche Störungstexte.
process.env.NODE_ENV = 'test'; ['WA_APP_SECRET', 'TWILIO_AUTH_TOKEN', 'TWILIO_SKIP_VALIDATION', 'WA_SIGNATUR_AUS', 'VERCEL_ENV', 'WA_MD_CODE'].forEach((k) => delete process.env[k]);
const assert = require('node:assert'); const path = require('path'); const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const WA = require('../lib/whatsapp');
assert.strictEqual(WA.verifySignature('{}', undefined), false, 'Meta ohne Geheimnis'); assert.strictEqual(WA.verifySignature('{}', 'sha256=abc'), false);
assert.strictEqual(WA.verifyTwilioSignature('https://x', {}, 'abc'), false, 'Twilio ohne Geheimnis');
const R = require('./_memredis').create(); inject('lib/store.js', R.store);
const gesendet = []; inject('lib/whatsapp.js', Object.assign({}, WA, { hasWhatsApp: true, hasWaText: true, sendFreeText: async (p) => { gesendet.push(String(p)); return { ok: true, id: 'x' }; } }));
const Real = require('../lib/members');
inject('lib/members.js', Object.assign({}, Real, { getMember: async (id) => ({ id, phonePrivateMobile: id === '1' ? '+4915100000001' : '+4915100000002' }) }));
(async () => {
  const Consent = require('../lib/journeys/consent'); await Consent.suppress('4915100000001');
  const O = require('../lib/outreach');
  await O.sendDirect('1', { title: 'T', body: 'Hallo', channels: { whatsapp: true } }); assert.strictEqual(gesendet.length, 0, 'abgemeldet → keine Team-WhatsApp');
  await O.sendDirect('2', { title: 'T', body: 'Hallo', channels: { whatsapp: true } }); assert.strictEqual(gesendet.length, 1, 'nicht abgemeldet → geht raus');
  // Geburtsdatum raten: nach 6 falschen am Tag ist Schluss, auch mit neuen Rückfragen
  const C = require('../lib/waMdCode'); C.D.ML = () => ({ customer: { get: async () => ({ ok: true, data: { dateOfBirth: '1990-05-05' } }) } });
  let falsch = 0;
  for (let i = 0; i < 12; i++) {
    const s = await C.start({ phone: '4915100000003', memberId: '9', frage: 'Vertrag?' }); if (s.text === C.TXT.zuVielHeute) break;
    const t = await C.turn({ phone: '4915100000003', memberId: '9', text: '0' + (1 + i % 9) + '.01.1980' }); assert(!t.ok); falsch++;
  }
  assert.strictEqual(falsch, C.MAX_FALSCH_TAG, 'Tagesgrenze, war ' + falsch);
  const r = await C.turn({ phone: '4915100000003', memberId: '9', text: '05.05.1990' }); assert(!r.ok, 'auch das richtige Datum hilft danach heute nicht mehr');
  for (const f of ['waShopEmpfehlung', 'waProduktberatung']) { const g = require('../lib/' + f).gesundheit; ['Mein Knie tut weh, was hilft?', 'mir tut der Rücken weh', 'Bandscheibe'].forEach((x) => assert(g(x), f + ': ' + x)); ['Welches Protein empfiehlst du?', 'das tut mir gut', 'Riegel für den Rucksack'].forEach((x) => assert(!g(x), f + ': ' + x)); }
  assert(!/meldet sich/.test(require('fs').readFileSync(path.join(ROOT, 'lib/lenaKern.js'), 'utf8').split('Bei mir hakt es')[1].slice(0, 200)), 'kein leeres Versprechen');
  console.log('eingaenge-zu-a0576: ok'); process.exit(0);
})().catch((e) => { console.error(String(e && e.stack || e).slice(0, 900)); process.exit(1); });
