'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0731: Preisentwicklung im Online-Abschluss. Gesamtbeträge = Antworten der Magicline-Vorschau vom 25.12.2026.
const path = require('path');
const { readRules, development } = require('../lib/preisstaffel');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + name + (extra ? ' – ' + extra : '')); } };

const rule = (price, when) => ({ defaultDescription: 'Der Beitrag wird nach 4 Wochen auf ' + price + ' € angepasst.', value: 'Neuer Beitrag: ' + price + ' €', recurrenceFrequency: when || 'Nach 4 Wochen', type: 'NEW_BASIC_AMOUNT', chargeAdjustmentType: 'BASIC_AMOUNT' });
const term = (price, weeks, rules) => ({ id: 1, price, termValue: weeks, termUnit: 'WEEK', paymentFrequencyValue: 1, paymentFrequencyUnit: 'WEEK', priceAdjustmentRules: rules });
const T104 = term(4.5, 104, [rule('9,00')]), T52 = term(6, 52, [rule('12,00')]);
const fee = [{ price: 19.5, discountedPrice: null }];
const dev = (t, startDate, total, flatFees) => development(t, { startDate, total, flatFees: flatFees || fee });

// Regeln lesen
ok('Regel gelesen', JSON.stringify(readRules(T104).steps) === '[{"afterValue":4,"afterUnit":"WEEK","price":9}]');
ok('Tausenderpunkt', readRules(term(1, 4, [rule('1.234,50')])).steps[0].price === 1234.5);
ok('ohne Regel leer', readRules(term(9, 104, [])).steps.length === 0 && readRules({}).hints.length === 0);
const fremd = readRules(term(9, 104, [rule('9,00'), rule('10,00', 'Alle 52 Wochen')]));
ok('unlesbare Regel: nichts ausrechnen, Sätze behalten', fremd.steps.length === 0 && fremd.hints.length === 2);

// Alle Wochentage gegen Magicline
[[T104, [['2026-12-28', 937.5], ['2026-12-29', 933.65], ['2026-12-30', 934.28], ['2026-12-31', 934.93], ['2026-12-25', 935.57], ['2027-01-02', 936.22], ['2027-01-03', 936.85]]],
  [T52, [['2026-12-28', 619.5], ['2026-12-29', 614.35], ['2026-12-30', 615.22], ['2026-12-31', 616.07], ['2026-12-25', 616.93], ['2027-01-02', 617.78], ['2027-01-03', 618.65]]]]
  .forEach(([t, list]) => list.forEach(([s, total]) => {
    const d = dev(t, s, total);
    ok(t.termValue + ' Wochen ab ' + s, d && d.length === 2 && d[0].from === s && d[0].days + d[1].days === t.termValue * 7
      && new Date(d[1].from + 'T00:00:00Z').getUTCDay() === 1 && Math.abs(d[0].sum + d[1].sum + 19.5 - total) < 0.001, JSON.stringify(d));
  }));
const m = dev(T104, '2026-12-24', 934.93);
ok('Fall aus dem Screenshot', m && m[0].to === '2027-01-24' && m[1].from === '2027-01-25' && m[0].days === 32 && m[0].sum === 20.57 && m[1].sum === 894.86);

// Lieber keine Aufschlüsselung als eine falsche
ok('Summe passt nicht', dev(T104, '2026-12-24', 937.5) === null);
ok('kein Startdatum', dev(T104, '', 934.93) === null);
ok('kein Gesamtbetrag', dev(T104, '2026-12-24', null) === null);
ok('ohne Staffel', dev(term(9, 104, []), '2026-12-24', 975) === null);
ok('Gutschein erlässt Startpaket', !!dev(T104, '2026-12-24', 915.43, [{ price: 19.5, discountedPrice: 0 }]));

// Endpunkte (Magicline nachgestellt, kein Netz)
const p = path.resolve(__dirname, '../lib/connect.js');
let answer;
require.cache[p] = { id: p, filename: p, loaded: true, exports: {
  getRateBundles: async () => [{ id: 7, name: 'Start', terms: [Object.assign({}, T104, { id: 11 })] }, { id: 8, name: 'Premium', terms: [Object.assign(term(9, 104, []), { id: 12 })] }],
  previewContract: async () => ({ status: 200, json: answer }),
} };
const call = (rel, body) => new Promise((done) => {
  const h = {}; const req = { method: body ? 'POST' : 'GET', headers: {}, on: (e, f) => { if (e === 'data') f(JSON.stringify(body || {})); if (e === 'end') f(); } };
  require(rel)(req, { setHeader: (k, v) => { h[k] = v; }, end: (t) => done(JSON.parse(t)) });
});
(async () => {
  const r = await call('../api/contract/rates.js');
  ok('rates liefert Regel', r.rates[0].terms[0].priceRules.steps[0].price === 9 && r.rates[1].terms[0].priceRules.steps.length === 0);
  answer = { basePrice: 4.5, discountedBasePrice: null, flatFeePreviews: [{ name: 'Startpaket', price: 19.5, discountedPrice: null }], contractVolumeInformation: { totalContractVolume: 934.93 } };
  ok('preview liefert Phasen', (await call('../api/contract/preview.js', { rateBundleTermId: 11, startDate: '2026-12-24' })).development.length === 2);
  answer = Object.assign({}, answer, { discountedBasePrice: 3 });
  const g = await call('../api/contract/preview.js', { rateBundleTermId: 11, startDate: '2026-12-24' });
  ok('Beitrags-Gutschein: keine Phasen, Vorschau bleibt', g.ok === true && g.development === null);
  answer = { basePrice: 9, discountedBasePrice: null, flatFeePreviews: [], contractVolumeInformation: { totalContractVolume: 936 } };
  const o = await call('../api/contract/preview.js', { rateBundleTermId: 12, startDate: '2026-12-24' });
  ok('Tarif ohne Staffel unverändert', o.ok === true && o.development === null);
  console.log('Tests: ' + pass + ' bestanden, ' + fail + ' fehlgeschlagen');
  process.exit(fail ? 1 : 0);
})();
