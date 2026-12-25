'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0546 Termin-Sofortbestätigung: Webhook reiht bei APPOINTMENT_BOOKING_CREATED nur die Buchungsnummer ein
// (bkq:list), Storno nimmt sie wieder heraus. Kein Open-API-Aufruf aus dem Einreihen, Schalter TERMIN_SOFORT.
// In-Memory-KV (_memredis + LREM), Magicline-Wrapper zählt Aufrufe. Nichts geht nach außen.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

process.env.MAGICLINE_WEBHOOK_KEY = 'testsecret';
process.env.TERMIN_SOFORT = '1';

const mem = require('./_memredis').create();
const LISTS = new Map();   // eigene Listen für bkq:list (LREM kennt _memredis nicht)
let storeKaputt = false, storeLangsam = false;
async function pipe(cmds) {
  if (storeKaputt && cmds.some((c) => String(c[1]).startsWith('bkq:'))) throw new Error('kv weg');
  if (storeLangsam && cmds.some((c) => String(c[1]).startsWith('bkq:'))) await new Promise((r) => setTimeout(r, 3000));
  const out = [];
  for (const c of cmds) {
    const op = String(c[0]).toUpperCase(), k = String(c[1]);
    if (k === 'bkq:list') {
      const a = LISTS.get(k) || [];
      if (op === 'RPUSH') { a.push(String(c[2])); LISTS.set(k, a); out.push(a.length); continue; }
      if (op === 'LTRIM') { const s = parseInt(c[2], 10); LISTS.set(k, a.slice(s < 0 ? Math.max(0, a.length + s) : s)); out.push('OK'); continue; }
      if (op === 'LREM') { const v = String(c[3]); const b = a.filter((x) => x !== v); LISTS.set(k, b); out.push(a.length - b.length); continue; }
      if (op === 'LRANGE') { out.push(a.slice()); continue; }
    }
    out.push((await mem.store.redisPipeline([c]))[0]);
  }
  return out;
}
inject('lib/store.js', Object.assign({}, mem.store, { redisPipeline: pipe }));
inject('lib/welcome.js', { sendAccessInfoOnce: async () => ({ sent: false, reason: 'test' }) });
inject('lib/newMembers.js', { recordJoin: async () => {} });
const mlCalls = [];
inject('lib/members.js', { ml: async (m, p) => { mlCalls.push(p); return { status: 200, json: [] }; }, getMember: async (id) => ({ id: id, firstName: 'Max', lastName: 'Muster' }) });
inject('lib/mlBooking.js', { bookingDetail: async (id) => { mlCalls.push('/appointments/booking/' + id); return { ok: true, data: { start: '2027-01-11T09:30:00+01:00', end: '2027-01-11T10:30:00+01:00', title: 'Trainingsplanung', customerId: '77', category: 'trainingschedule', bookingStatus: 'BOOKED', appointmentStatus: 'PLANNED' } }; }, memberShortName: async () => 'Max M.' });
inject('lib/studioReply.js', { notifyStudio: async () => {} });
inject('lib/leadflow.js', { recordLead: async (o) => o });

const H = require(path.join(ROOT, 'api/webhooks/magicline.js'));
const T = require(path.join(ROOT, 'lib/terminSofort.js'));

function mockReq(body) {
  const s = JSON.stringify(body || {});
  const req = { method: 'POST', url: '/api/webhooks/magicline', headers: { 'x-api-key': 'testsecret' }, query: {},
    on: function (ev, cb) { if (ev === 'data') cb(s); else if (ev === 'end') Promise.resolve().then(cb); return req; } };
  return req;
}
async function post(body) {
  const res = { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } };
  const t0 = Date.now(); await H(mockReq(body), res);
  return { status: res.statusCode, json: JSON.parse(res.body || '{}'), ms: Date.now() - t0 };
}
const ev = (type, bid, uuid, ts) => ({ entityId: bid, uuid: uuid, payload: [{ type: type, timestamp: ts || Date.now(), content: {} }] });
const queue = () => (LISTS.get('bkq:list') || []).slice();

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const origLog = console.log; const quiet = async (fn) => { console.log = (...a) => { if (a[0] !== '[magicline-webhook]') origLog.apply(console, a); }; try { return await fn(); } finally { console.log = origLog; } };

  // 1. CREATED → genau eine Nummer in der Schlange, Antwort 200
  let r = await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 1219857400, 'u-1', 1)));
  ok('1. CREATED: 200, Nummer eingereiht', r.status === 200 && JSON.stringify(queue()) === '["1219857400"]', JSON.stringify([r.json, queue()]));
  ok('2. Einreihen ohne Open-API-Aufruf (nur der bestehende Detail-Abruf des Feeds)', mlCalls.filter((p) => !String(p).startsWith('/appointments/booking/')).length === 0, JSON.stringify(mlCalls));

  // 2. Magicline-Wiederholung (3× im Abstand von 10 Min): gleiche uuid und neue uuid → nie doppelt
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 1219857400, 'u-1', 1)));
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 1219857400, 'u-1b', 1 + 600000)));
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 1219857400, 'u-1c', 1 + 1200000)));
  ok('3. Wiederholungen (gleiche + neue uuid, 3×) → Nummer nur einmal in der Schlange', JSON.stringify(queue()) === '["1219857400"]', JSON.stringify(queue()));

  // 3. Reihenfolge CREATED → CANCELLED: Nummer verschwindet, späteres CREATED derselben Nummer reiht nicht neu ein
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 555, 'u-2', 5)));
  ok('4. zweite Buchung eingereiht', JSON.stringify(queue()) === '["1219857400","555"]', JSON.stringify(queue()));
  r = await quiet(() => post(ev('APPOINTMENT_BOOKING_CANCELLED', 555, 'u-3', 6)));
  ok('5. CANCELLED nimmt die Nummer aus der Schlange (Feed: appt_removed)', r.json.summary[0].action === 'appt_removed' && JSON.stringify(queue()) === '["1219857400"]', JSON.stringify([r.json, queue()]));
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 555, 'u-4', 7)));
  ok('6. verspätetes CREATED nach Storno → nicht erneut eingereiht (Dedup 30 Tage)', JSON.stringify(queue()) === '["1219857400"]', JSON.stringify(queue()));

  // 4. UPDATED reiht nicht ein
  await quiet(() => post(ev('APPOINTMENT_BOOKING_UPDATED', 777, 'u-5', 8)));
  ok('7. UPDATED reiht nicht ein', queue().indexOf('777') < 0, JSON.stringify(queue()));

  // 5. Schalter aus → nichts
  process.env.TERMIN_SOFORT = '0';
  await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 888, 'u-6', 9)));
  ok('8. TERMIN_SOFORT=0 → nichts eingereiht, Feed läuft weiter', queue().indexOf('888') < 0);
  ok('9. TERMIN_SOFORT=0 → dequeue tut nichts', (await T.dequeue('1219857400')).reason === 'off' && queue().length === 1);
  process.env.TERMIN_SOFORT = '1';

  // 6. ungültige Nummern
  for (const bad of ['TEST-1', '', null, '1;DEL x', '../x', '1'.repeat(21)]) {
    const x = await T.enqueue(bad);
    if (x.reason !== 'bad_id') ok('10. ungültige Nummer ' + bad, false, JSON.stringify(x));
  }
  ok('10. ungültige Nummern abgewiesen', queue().length === 1);

  // 7. Speicher kaputt / langsam → Webhook antwortet trotzdem 200 und schnell
  storeKaputt = true;
  r = await quiet(() => post(ev('APPOINTMENT_BOOKING_CREATED', 999, 'u-7', 10)));
  ok('11. Speicher weg → trotzdem 200 + Feed (appt_upsert)', r.status === 200 && r.json.summary[0].action === 'appt_upsert', JSON.stringify(r.json));
  storeKaputt = false; storeLangsam = true;
  const t0 = Date.now(); const x = await T.enqueue('1000', { timeoutMs: 200 });
  ok('12. Speicher hängt → Einreihen bricht nach Zeitgrenze ab (reason store)', x.reason === 'store' && Date.now() - t0 < 1500, JSON.stringify(x) + ' ' + (Date.now() - t0));
  storeLangsam = false;

  // 8. Deckel 500
  LISTS.set('bkq:list', []);
  for (let i = 0; i < T.QUEUE_MAX + 15; i++) await T.enqueue(String(200000 + i));
  ok('13. Schlange gedeckelt auf 500 (älteste fallen raus)', queue().length === T.QUEUE_MAX && queue()[0] === String(200015), String(queue().length));

  console.log(pass ? 'TERMIN-SOFORT PASS' : 'TERMIN-SOFORT FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
