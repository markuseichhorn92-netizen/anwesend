'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0700: Zwei Magicline-Verbindungen melden dasselbe Ereignis (verschiedene uuid) -> genau EINE Aktion.
// Läuft gegen den Redis-Nachbau; mit A0700_ECHT=1 gegen einen echten (Test-)Speicher aus KV_REST_API_URL.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
process.env.MAGICLINE_WEBHOOK_KEY = 'neuer-schluessel,altes-wort';
process.env.JOURNEYS_TRACK = '1'; delete process.env.JOURNEYS; delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.ML_WEBHOOK_AKTIONEN; delete process.env.FINN_AUTOMATIONS; process.env.TERMIN_SOFORT = '1';

const basis = process.env.A0700_ECHT === '1' ? require(path.join(ROOT, 'lib/store.js')) : require('./_memredis').create().store;
let kaputt = false;
// Jede Speicheranfrage gibt einmal die Kontrolle ab, damit gleichzeitige Zustellungen sich wirklich verschränken.
const pipe = async (c) => { await new Promise((r) => setTimeout(r, Math.random() * 3)); if (kaputt) throw new Error('KV REST 500'); return basis.redisPipeline(c); };
inject('lib/store.js', Object.assign({}, basis, { hasStore: true, redisPipeline: pipe }));
const mails = [], welcome = [], joins = [], leads = [];
let termin = { start: '2027-01-10T10:00:00', end: '2027-01-10T11:00:00', title: 'Trainertermin', customerId: '901' };
inject('lib/welcome.js', { sendAccessInfoOnce: async (id) => { welcome.push(id); return { sent: true }; } });   // absichtlich OHNE eigene Sperre
inject('lib/newMembers.js', { recordJoin: async (id) => { joins.push(id); } });
inject('lib/members.js', { ml: async () => ({ status: 200, json: [] }), getMember: async (id) => ({ id, firstName: 'Max', lastName: 'Muster', customerNumber: '1', email: 'x@y.z' }) });
inject('lib/mlBooking.js', { bookingDetail: async () => ({ ok: true, data: termin }), memberShortName: async () => 'Max M.' });
inject('lib/studioReply.js', { notifyStudio: async (o) => { mails.push(o.subject); } });
inject('lib/leadflow.js', { recordLead: async (o) => { leads.push(o.customerId); return o; }, getLeadByCustomer: async () => null, markWonByCustomer: async () => null });
inject('lib/mail.js', { sendMail: async () => ({ ok: true }), hasMail: false });

const H = require(path.join(ROOT, 'api/webhooks/magicline.js'));
const MlEvents = require(path.join(ROOT, 'lib/mlEvents.js'));
const Timeline = require(path.join(ROOT, 'lib/finn/timeline.js'));
const TS = require(path.join(ROOT, 'lib/terminSofort.js'));

let u = 0;
const uuid = () => '00000000-0000-4000-8000-' + String(++u).padStart(12, '0');
const env = (type, entityId, timestamp, content, id) => ({ entityId, uuid: id || uuid(), payload: [Object.assign({ type, timestamp }, content ? { content } : {})] });
async function send(body, weg) {
  const raw = JSON.stringify(body), alt = weg === 'alt';
  const req = { method: 'POST', url: '/api/webhooks/magicline' + (alt ? '?key=altes-wort' : ''), query: {}, headers: weg === 'falsch' ? { 'x-api-key': 'altes-wor' } : (alt ? { 'x-api-key': 'unbekannter-alter-kopf' } : { 'x-api-key': 'neuer-schluessel' }),
    on(ev, cb) { if (ev === 'data') cb(raw); else if (ev === 'end') Promise.resolve().then(cb); return req; } };
  const res = { statusCode: 0, setHeader() {}, end(x) { this.body = x; } };
  await H(req, res);
  const j = JSON.parse(res.body); return { status: res.statusCode, a: j.summary ? j.summary.map((s) => s.action).join() : j.error };
}
const ci = async (cid) => (await MlEvents.recentCheckins(120)).filter((c) => String(c.customerId) === String(cid)).length;
const tl = async (cid) => (await Timeline.list(String(cid))).length;

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + JSON.stringify(x))); };
  const T = 1798100000000, MIN = 60000;
  let r, r2;

  r = await send(env('CUSTOMER_CHECKIN', 101, T), 'neu'); r2 = await send(env('CUSTOMER_CHECKIN', 101, T), 'alt');
  ok('1. gleicher Check-in, zwei uuid: 1 Aktion, zweite Antwort 200 duplicate', r.a === 'checkin' && r2.a === 'duplicate' && r2.status === 200 && await ci(101) === 1 && await tl(101) === 1, [r, r2]);

  let gut = true;
  for (let i = 0; i < 40; i++) {
    const cid = 2000 + i, a = await Promise.all([send(env('CUSTOMER_CHECKIN', cid, T), 'neu'), send(env('CUSTOMER_CHECKIN', cid, T + (i % 4) * 300), 'alt'), send(env('CUSTOMER_CHECKIN', cid, T), 'alt')]);
    if (a.filter((x) => x.a === 'checkin').length !== 1 || await tl(cid) !== 1) gut = false;
  }
  ok('2. 40 × drei gleichzeitige Zustellungen: je genau 1 Check-in', gut);

  r = await send(env('CUSTOMER_CHECKIN', 103, T), 'neu'); r2 = await send(env('CUSTOMER_CHECKIN', 103, T + 81 * MIN), 'neu');
  ok('3. zwei echte Check-ins (81 Min Abstand): 2 Aktionen', r.a === 'checkin' && r2.a === 'checkin' && await ci(103) === 2, [r, r2]);
  r = await send(env('CUSTOMER_CHECKIN', 104, T), 'alt');
  ok('4. nur über die alte Verbindung: 1 Aktion', r.a === 'checkin' && await ci(104) === 1, r);
  await send(env('CUSTOMER_CHECKIN', 105, T), 'neu'); r = await send(env('CUSTOMER_CHECKIN', 105, T + 15 * MIN), 'alt'); r2 = await send(env('CUSTOMER_CHECKIN', 105, T + 30 * MIN), 'neu');
  ok('5. abweichende Zeit bis 20 Min = doppelt; Fenster wandert nicht mit', r.a === 'duplicate' && r2.a === 'checkin', [r, r2]);

  let a = await Promise.all([send(env('CONTRACT_CREATED', 110, T, { contractId: 7 }), 'neu'), send(env('CONTRACT_CREATED', 110, T + 9 * MIN, { contractId: 7 }), 'alt')]);
  ok('6. neuer Vertrag gleichzeitig: 1 Willkommensmail, 1 Beitritt, 1 Timeline', welcome.length === 1 && joins.length === 1 && await tl(110) === 1, a);
  await send(env('CONTRACT_CANCELLED', 111, T, { contractId: 1 }), 'neu'); await send(env('CONTRACT_CANCELLED', 111, T, { contractId: 1 }), 'alt');
  ok('7. Kündigung: 1 Team-Mail', mails.length === 1, mails);
  await send(env('CONTRACT_CANCELLED', 111, T, { contractId: 2 }), 'neu');
  ok('7a. zweiter Vertrag desselben Kunden zählt eigenständig', mails.length === 2, mails);
  await Promise.all([send(env('CUSTOMER_CREATED', 112, T), 'neu'), send(env('CUSTOMER_CREATED', 112, T + 1000), 'alt')]);
  ok('8. neuer Kunde: 1 Lead', leads.length === 1, leads);

  a = await Promise.all([send(env('APPOINTMENT_BOOKING_CREATED', 900, T), 'neu'), send(env('APPOINTMENT_BOOKING_CREATED', 900, T + 50), 'alt')]);
  const [schlange] = await basis.redisPipeline([['LRANGE', TS.QUEUE, '0', '-1']]);
  ok('9. Termin gebucht: 1 × in der Sofortbestätigung', a.filter((x) => x.a === 'appt_upsert').length === 1 && schlange.filter((x) => x === '900').length === 1, [a, schlange]);
  termin = Object.assign({}, termin, { start: '2027-01-11T10:00:00' });
  a = await Promise.all([send(env('APPOINTMENT_BOOKING_UPDATED', 900, T + MIN), 'neu'), send(env('APPOINTMENT_BOOKING_UPDATED', 900, T + MIN + 9000), 'alt')]);
  ok('10. Termin verschoben, Zeitstempel 9 s verschieden: 1 Folgeaktion', a.filter((x) => x.a === 'appt_upsert').length === 1, a);
  termin = Object.assign({}, termin, { start: '2027-01-10T10:00:00' }); r = await send(env('APPOINTMENT_BOOKING_UPDATED', 900, T + 2 * MIN), 'neu');
  ok('10a. echtes Zurückverschieben wird nicht verschluckt', r.a === 'appt_upsert' && (await MlEvents.getAppointment(900)).start === '2027-01-10T10:00:00', r);
  a = [await send(env('APPOINTMENT_BOOKING_CANCELLED', 900, T + 3 * MIN), 'neu'), await send(env('APPOINTMENT_BOOKING_CANCELLED', 900, T + 3 * MIN), 'alt')];
  ok('11. Storno: 1 Aktion', a[0].a === 'appt_removed' && a[1].a === 'duplicate', a);

  const vorher = mails.length, typen = ['CUSTOMER_PAYMENT_REJECTED', 'CUSTOMER_PAYMENT_CAPTURED', 'CONTRACT_REVERSED', 'CUSTOMER_DELETED', 'EMPLOYEE_CREATED', 'EMPLOYEE_UPDATED', 'STUDIO_OPENING_HOURS_UPDATED', 'CUSTOMER_CHECKIN_STUDIOS_UPDATED', 'DEVICE_COMMAND_ACKNOWLEDGED'];
  a = []; for (const t of typen) { a.push((await send(env(t, 120, T, { paymentToken: 'geheim-tok' }), 'alt')).a); a.push((await send(env(t, 120, T, { paymentToken: 'geheim-tok' }), 'alt')).a); }
  ok('12. neun neue Typen: nur erfasst, zweite Meldung doppelt, keine Mail, keine Timeline', a.join() === typen.map(() => 'erfasst,duplicate').join() && mails.length === vorher && await tl(120) === 0, a);

  r = await send(env('CUSTOMER_CHECKIN', 130, T), 'falsch');
  ok('13. falscher Schlüssel: 401, nichts gespeichert', r.status === 401 && await ci(130) === 0, r);
  kaputt = true; const id = uuid(); r = await send(env('CUSTOMER_CHECKIN', 131, T, null, id), 'neu'); kaputt = false;
  r2 = await send(env('CUSTOMER_CHECKIN', 131, T, null, id), 'neu');
  ok('14. Speicher gestört: 503 ohne Aktion, Wiederholung läuft 1 ×', r.status === 503 && r2.a === 'checkin' && await ci(131) === 1, [r, r2]);

  const p = await require(path.join(ROOT, 'lib/mlWebhookLog.js')).summary7d(2000);
  ok('15. Protokoll zählt Duplikate und Verbindung, ohne Klartext', p.duplikate >= 90 && p.proWeg.alt > 0 && p.proWeg.neu > 0 && !/geheim-tok|altes-wort|Muster/.test(JSON.stringify(p)), [p.duplikate, p.proWeg]);
  console.log(pass ? 'WEBHOOK-DOPPELT PASS' : 'WEBHOOK-DOPPELT FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Ausnahme: ' + (e && e.stack || e)); process.exit(1); });
