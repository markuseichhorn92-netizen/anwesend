'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0543: offizielles Magicline-Format (payload-Umschlag) + datensparsames Protokoll.
// Termin-Buchungen -> studioweiter Feed, Stornos entfernen, Check-ins -> Präsenz-Feed,
// Zahlungsablehnung -> Team-Benachrichtigung, Auth. In-Memory-KV (Sets/Lists).
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

process.env.MAGICLINE_WEBHOOK_KEY = 'testsecret';
process.env.ML_WEBHOOK_AKTIONEN = 'CUSTOMER_PAYMENT_REJECTED,CONTRACT_REVERSED,STUDIO_OPENING_HOURS_UPDATED,EMPLOYEE_UPDATED';   // A-0700: hier die Aktionen selbst prüfen

// In-Memory-Store: Strings, Sets, Lists.
const KV = new Map(), SETS = new Map(), LISTS = new Map();
inject('lib/store.js', {
  hasStore: true,
  redisPipeline: async (cmds) => cmds.map((c) => {
    const op = String(c[0]).toUpperCase(), k = String(c[1]);
    if (op === 'GET') return KV.has(k) ? KV.get(k) : null;
    if (op === 'SET') { KV.set(k, typeof c[2] === 'string' ? c[2] : String(c[2])); return 'OK'; }
    if (op === 'INCR') { const n = (parseInt(KV.get(k), 10) || 0) + 1; KV.set(k, String(n)); return n; }
    if (op === 'DEL') { KV.delete(k); SETS.delete(k); LISTS.delete(k); return 1; }
    if (op === 'SADD') { if (!SETS.has(k)) SETS.set(k, new Set()); SETS.get(k).add(String(c[2])); return 1; }
    if (op === 'SREM') { if (SETS.has(k)) SETS.get(k).delete(String(c[2])); return 1; }
    if (op === 'SMEMBERS') return SETS.has(k) ? Array.from(SETS.get(k)) : [];
    if (op === 'SUNION') { const u = new Set(); c.slice(1).forEach((x) => { const st = SETS.get(String(x)); if (st) st.forEach((m) => u.add(m)); }); return Array.from(u); }
    if (op === 'MGET') return c.slice(1).map((x) => (KV.has(String(x)) ? KV.get(String(x)) : null));
    if (op === 'SCARD') return SETS.has(k) ? SETS.get(k).size : 0;
    if (op === 'LPUSH') { if (!LISTS.has(k)) LISTS.set(k, []); LISTS.get(k).unshift(typeof c[2] === 'string' ? c[2] : String(c[2])); return LISTS.get(k).length; }
    if (op === 'LTRIM') { if (LISTS.has(k)) { const a = LISTS.get(k), s = parseInt(c[2], 10) || 0, e = parseInt(c[3], 10); LISTS.set(k, a.slice(s, e + 1)); } return 'OK'; }
    if (op === 'LRANGE') { const a = LISTS.get(k) || [], s = parseInt(c[2], 10) || 0, e = parseInt(c[3], 10); return a.slice(s, e < 0 ? undefined : e + 1); }
    if (op === 'EXPIRE') return 1;
    return null;
  }),
});
inject('lib/welcome.js', { sendAccessInfoOnce: async () => ({ sent: false, reason: 'test' }) });
inject('lib/newMembers.js', { recordJoin: async () => {} });
inject('lib/members.js', { ml: async () => ({ status: 200, json: [] }), getMember: async (id) => ({ id: id, firstName: 'Max', lastName: 'Muster', customerNumber: '123', email: 'x@y.z' }) });
const notified = [];
inject('lib/studioReply.js', { notifyStudio: async (o) => { notified.push(o); } });
const leadRecorded = [];
inject('lib/leadflow.js', { recordLead: async (o) => { leadRecorded.push(o); return o; } });

const H = require(path.join(ROOT, 'api/webhooks/magicline.js'));
const MlEvents = require(path.join(ROOT, 'lib/mlEvents.js'));

function mockReq(method, body, headers) {
  const s = JSON.stringify(body || {});
  const req = { method: method, url: '/api/webhooks/magicline', headers: headers || {}, query: {},
    on: function (ev, cb) { if (ev === 'data') cb(s); else if (ev === 'end') Promise.resolve().then(cb); return req; } };
  return req;
}
function res0() { return { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } }; }
async function post(body, headers) { const res = res0(); await H(mockReq('POST', body, Object.assign({ 'x-api-key': 'testsecret' }, headers || {})), res); return { status: res.statusCode, json: JSON.parse(res.body || '{}') }; }
async function getHealth() {
  const res = res0();
  const req = { method: 'GET', url: '/api/webhooks/magicline?health=1', headers: { 'x-api-key': 'testsecret' }, query: {}, on: function () { return req; } };
  await H(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') };
}
const WhLog = require(path.join(ROOT, 'lib/mlWebhookLog.js'));
const { _intern } = H;

// console.log mitschneiden: nur die Protokollzeilen.
const lines = [];
const origLog = console.log;
function capture(fn) { return async function () { console.log = (...a) => { if (a[0] === '[magicline-webhook]') lines.push(String(a[1])); else origLog.apply(console, a); }; try { return await fn.apply(null, arguments); } finally { console.log = origLog; } }; }
const postC = capture(post);

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const PII = ['Erika', 'Musterfrau', 'erika@example.invalid', '0151 2345678', '4711'];

  // ── 1. neue (offizielle) Form: CUSTOMER_CHECKIN im payload-Umschlag ──
  const ts = Date.parse('2026-12-21T09:07:00Z');
  let r = await postC({ entityId: 4711, uuid: '095be615-a8ad-4c33-8e9c-c7612fbf6c9f', payload: [{ timestamp: ts, type: 'CUSTOMER_CHECKIN', content: { firstName: 'Erika', lastName: 'Musterfrau', email: 'erika@example.invalid', phone: '0151 2345678' } }] });
  ok('1. neue Form: Typ erkannt, Aktion checkin', r.status === 200 && r.json.summary.length === 1 && r.json.summary[0].type === 'CUSTOMER_CHECKIN' && r.json.summary[0].action === 'checkin', JSON.stringify(r.json));
  const recent = await MlEvents.recentCheckins(10);
  ok('2. neue Form: Check-in landet im Feed (Kunden-Id = entityId, Zeit aus payload.timestamp)', recent.length === 1 && recent[0].customerId === '4711' && Math.abs((typeof recent[0].at === 'number' ? recent[0].at : Date.parse(recent[0].at)) - ts) < 1000, JSON.stringify(recent.map((x) => Object.keys(x))));
  ok('3. genau EINE Protokollzeile je Meldung', lines.length === 1, String(lines.length));
  const l1 = JSON.parse(lines[0] || '{}');
  ok('4. Zeile: Zeitstempel, Typ, Aktion, Anzahl, Feldnamen', /^\d{4}-\d\d-\d\dT/.test(l1.at) && l1.typ === 'CUSTOMER_CHECKIN' && l1.aktion === 'checkin' && l1.n === 1 && JSON.stringify(l1.felder) === JSON.stringify(['entityId', 'uuid', 'payload']), lines[0]);
  ok('5. Zeile: ID nur als 8-stelliger Kurzhash', Array.isArray(l1.ids) && l1.ids.length === 1 && /^[0-9a-f]{8}$/.test(l1.ids[0]) && l1.ids[0] === WhLog.shortHash(4711), lines[0]);
  ok('6. Zeile: keine Namen/E-Mail/Telefon/Klartext-Kunden-ID, keine Struktur bei bekanntem Typ', PII.every((x) => lines[0].indexOf(x) < 0) && !l1.struktur, lines[0]);

  // ── 2. alte Form weiter erkannt ──
  lines.length = 0;
  r = await postC({ type: 'CUSTOMER_CHECKIN', entityId: 'm7', content: {} });
  ok('7. alte Form: weiter erkannt + Feed', r.json.summary[0].action === 'checkin' && (await MlEvents.recentCheckins(10))[0].customerId === 'm7');
  r = await postC({ events: [{ eventType: 'customer.checkin', customerId: 'm8' }] });
  ok('8. {events:[…]} mit eventType in Punkt-Schreibweise', r.json.summary[0].type === 'CUSTOMER_CHECKIN' && r.json.summary[0].action === 'checkin', JSON.stringify(r.json));

  // ── 3. weitere Formen ──
  r = await postC({ events: [{ entityId: 5, uuid: 'aaaaaaaa-1', payload: [{ type: 'STUDIO_OPENING_HOURS_UPDATED', timestamp: 1 }, { type: 'EMPLOYEE_UPDATED', timestamp: 2 }] }] });
  ok('9. verschachtelt: events[] mit payload-Umschlag, 2 Ereignisse', r.json.summary.length === 2 && r.json.summary[0].action === 'hours_noted' && r.json.summary[1].action === 'employee_noted', JSON.stringify(r.json));
  const ev = _intern.eventsFrom({ entityId: 9, uuid: 'u-1234', payload: [{ type: 'A_B', timestamp: 1 }, { type: 'C_D', timestamp: 1 }] });
  ok('10. mehrere payload-Elemente: eigene uuid je Element (kein falscher Duplikat-Treffer)', ev.length === 2 && ev[0].uuid !== ev[1].uuid && ev[0].entityId === 9);
  ok('11. name = Personenname wird NICHT als Typ genommen', _intern.typeOf({ name: 'Erika Musterfrau' }) === '' && _intern.typeOf({ name: 'Anna-Lena' }) === '' && _intern.typeOf({ name: 'CUSTOMER_CREATED' }) === 'CUSTOMER_CREATED');
  ok('12. topic/eventName/Header x-webhook-event', _intern.typeOf({ topic: 'contract-created' }) === 'CONTRACT_CREATED' && _intern.typeOf({ eventName: 'CUSTOMER_CHECKOUT' }) === 'CUSTOMER_CHECKOUT' && _intern.typeOf({}, 'CUSTOMER_CHECKIN') === 'CUSTOMER_CHECKIN');
  r = await postC({ entityId: 1, uuid: 'p-1', payload: [{ type: 'PARTNER_INTEGRATION_ACTIVATED', timestamp: 3, content: { integrationId: 'INT-1' } }] });
  ok('13. Partner-Ereignis quittiert', r.json.summary[0].action === 'partner_noted');

  // ── 4. UNKNOWN: Schlüsselnamen bis Tiefe 2, keine Werte ──
  lines.length = 0;
  r = await postC({ kunde: { vorname: 'Erika', mail: 'erika@example.invalid', '4711': { x: 1 } }, liste: [{ telefon: '0151 2345678' }] });
  const lu = JSON.parse(lines[0] || '{}');
  ok('14. unbekannt -> UNKNOWN, ignored', lu.typ === 'UNKNOWN' && lu.aktion === 'ignored', lines[0]);
  ok('15. UNKNOWN: Struktur bis Tiefe 2 (nur Schlüssel)', Array.isArray(lu.struktur) && lu.struktur.indexOf('kunde.vorname') >= 0 && lu.struktur.indexOf('liste[].telefon') >= 0 && lu.struktur.indexOf('kunde.#') >= 0, lines[0]);
  ok('16. UNKNOWN-Zeile ohne Personendaten', PII.every((x) => lines[0].indexOf(x) < 0), lines[0]);

  // ── 5. Health: Zähler je Typ (7 Tage) ──
  const h = await getHealth();
  const pr = h.json.protokoll || {};
  ok('17. Health: protokoll.proTyp zählt Typen, UNKNOWN separat', pr.tage === 7 && pr.proTyp.CUSTOMER_CHECKIN >= 3 && pr.proTyp.UNKNOWN === 1 && pr.unbekannt === 1 && pr.letzte.length >= 1, JSON.stringify(pr.proTyp));
  ok('18. Health-Protokoll ohne Personendaten', PII.every((x) => JSON.stringify(pr).indexOf(x) < 0));
  ok('19. Health: Feed zählt Check-ins', h.json.feed && h.json.feed.checkinsStored >= 3, JSON.stringify(h.json.feed));

  console.log(pass ? 'ML-WEBHOOK-PROTOKOLL PASS' : 'ML-WEBHOOK-PROTOKOLL FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
