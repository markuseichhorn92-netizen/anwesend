'use strict';
// A-0576: Gesundheits-Einwilligungen (Lena-Werte, Vorab-Fragen) nur bei eindeutigem Ja; „ok“ → einmal nachfragen.
const assert = require('node:assert'); const path = require('path');
process.env.NODE_ENV = 'test'; process.env.WA_PT_VORAB = '1'; delete process.env.WA_ECHTE_KI; delete process.env.VERCEL_ENV;
const R = require('./_memredis').create();
const p = path.resolve(__dirname, '../lib/store.js'); require.cache[p] = { id: p, filename: p, loaded: true, exports: R.store };
const KV = require('../lib/finn/kv'); const H = require('../lib/waHealth'); const V = require('../lib/waPtVorab');
(async () => {
  const fall = async (text) => { const ph = '49151' + Math.floor(1e7 + Math.random() * 8e7); await H.turn({ phone: ph, memberId: '7', text: 'Wie ist mein Ruhepuls?' }); return { ph, r: await H.turn({ phone: ph, memberId: '7', text }) }; };
  for (const t of ['Ja', 'ja gerne', '1']) { const x = await fall(t); assert.strictEqual(x.r.health, true, t); assert(await H.has(x.ph, '7')); }
  for (const t of ['Nein', 'lieber nicht', 'ok, lieber nicht', '2']) { const x = await fall(t); assert.strictEqual(x.r.health, false, t); assert(!(await H.has(x.ph, '7'))); assert(/ohne deine/.test(x.r.reply), t); }
  for (const t of ['ok', 'klar', 'ja, aber nicht alles']) {
    const x = await fall(t); assert(x.r.stop && /Ja.*Nein/.test(x.r.reply) && !(await H.has(x.ph, '7')), t);
    const y = await H.turn({ phone: x.ph, memberId: '7', text: 'ok' }); assert(!y.health && !y.stop, 'nur einmal nachfragen');
    const z = await H.turn({ phone: x.ph, memberId: '7', text: 'Ja' }); assert.strictEqual(z.health, true, 'danach zählt das Ja');
  }
  const vor = async (text) => { const ph = '49152' + Math.floor(1e7 + Math.random() * 8e7); await KV.set('wa:ptv:' + ph, { step: 'einwilligung', ziele: ['Abnehmen'], erfahrung: 'neu', at: Date.now() }, 1000); const r = await V.turn({ phone: ph, text }); return { r, st: await KV.getJSON('wa:ptv:' + ph) }; };
  for (const t of ['ok', 'klar', 'ja, aber nicht alles']) { const x = await vor(t); assert(x.r.handled && x.st.step === 'einwilligung' && x.st.einwilligung !== 'ja', t); assert(x.r.reply.options.length === 2); }
  assert.strictEqual((await vor('Ja')).st.einwilligung, 'ja');
  for (const t of ['bitte nicht', 'Nein danke']) assert.notStrictEqual((await vor(t)).st.einwilligung, 'ja', t);
  console.log('einwilligung-streng-a0576: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
