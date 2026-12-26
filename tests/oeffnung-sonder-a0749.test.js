'use strict';
// A-0749 (Markus 26.12.2026): Mitgliederbereich zeigte nur die normalen Zeiten und „Geschlossen“, obwohl am 26.12. 9–15 Uhr offen war.
// Geprüft: (A) Rechenlogik (Berlin-Zeit, Vorrang Sondertag, Randzeiten, Rückkehr zu Normalzeiten), (B) Quelle (Dashboard, Rückfall, Müll),
// (C) /api/hours liefert specialDays auch ohne Magicline, (D) Karte in mitglieder.html ist verdrahtet.
const assert = require('assert'); const path = require('path'); const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const OS = require('../assets/oeffnung-sonder.js');
const SD = [
  { date: '2026-12-24', name: 'Heiligabend', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
  { date: '2026-12-26', name: '2. Weihnachtstag', closed: false, slots: [{ open: '09:00', close: '15:00' }] },
  { date: '2026-12-31', name: 'Silvester', closed: false, slots: [{ open: '10:00', close: '13:00' }] },
  { date: '2027-01-01', name: 'Neujahr', closed: true, slots: [] },
];
const at = (iso) => OS.berlin(new Date(iso));
// (A) Berlin-Zeit unabhängig von der Gerätezeitzone, Winterzeit +1
const j = at('2026-12-26T08:51:00Z');   // 09:51 Berlin, Samstag
ok(j.datum === '2026-12-26' && j.min === 9 * 60 + 51 && j.tag === 6, 'Berlin-Zeit Sa 26.12. 09:51');
ok(OS.offenHeute(SD, j) === true, 'Sa 26.12. 09:51 → geöffnet (Screenshot-Fall)');
ok(OS.offenHeute(SD, at('2026-12-26T07:59:00Z')) === false, '08:59 noch zu');
ok(OS.offenHeute(SD, at('2026-12-26T08:00:00Z')) === true, '09:00 offen (Rand)');
ok(OS.offenHeute(SD, at('2026-12-26T13:59:00Z')) === true, '14:59 offen');
ok(OS.offenHeute(SD, at('2026-12-26T14:00:00Z')) === false, '15:00 zu (Rand)');
ok(OS.offenHeute(SD, at('2026-12-27T10:00:00Z')) === null, '27.12. kein Sondertag → normale Zeiten (null)');
ok(OS.offenHeute(SD, at('2027-01-01T10:00:00Z')) === false, 'Neujahr geschlossen');
ok(OS.offenHeute(SD, at('2026-12-31T22:30:00Z')) === false && OS.berlin(new Date('2026-12-31T23:30:00Z')).datum === '2027-01-01', 'Mitternacht Berlin: 00:30 am 01.01. gilt schon Neujahr');
const k = OS.kommende(SD, j, 6, 21).map((s) => OS.zeile(s, j));
ok(k.length === 3 && k[0].heute && k[0].label === 'Heute Sa 26.12. · 2. Weihnachtstag' && k[0].zeit === '09:00 – 15:00', 'Zeile „Heute Sa 26.12.“');
ok(k[1].label === 'Do 31.12. · Silvester' && k[1].zeit === '10:00 – 13:00', 'Do 31.12. 10–13');
ok(k[2].label === 'Fr 01.01. · Neujahr' && k[2].zeit === 'Geschlossen', 'Fr 01.01. geschlossen');
ok(OS.kommende(SD, at('2026-12-25T10:00:00Z'), 6, 21).length === 3, 'am 25.12. (24.12. vorbei): 26., 31., 01.');
ok(OS.kommende(SD, at('2027-01-02T10:00:00Z'), 6, 21).length === 0, 'nach dem letzten Sondertag: leer → Normalzeiten, ohne Eingriff');
ok(OS.kommende(SD, at('2026-12-01T10:00:00Z'), 6, 21).length === 0, 'weit vorher: nichts (nur 21 Tage voraus)');
ok(OS.kommende(null, j).length === 0 && OS.offenHeute(undefined, j) === null, 'Müll → leer/null');
// (B) Quelle
const SZ = require('../lib/sonderzeiten');
const s = SZ.sauber([{ date: '2026-12-31', name: 'S', slots: [{ open: '10:00', close: '13:00' }] }, { date: 'kaputt' }, null, { date: '2027-01-01', closed: true }, { date: '2026-12-30', slots: [] }]);
ok(s.length === 3 && s[0].date === '2026-12-30' && s[0].closed === true && s[1].date === '2026-12-31' && !s[1].closed && s[2].closed, 'sauber(): sortiert, ohne Müll, leere Zeiten = geschlossen');
ok(SZ.rueckfall().length >= 5 && SZ.rueckfall().some((x) => x.date === '2026-12-26' && x.slots[0].close === '15:00'), 'Rückfall = FAKTEN.sondertage (keine zweite Liste)');
const echtFetch = global.fetch;
(async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ specialDays: [{ date: '2026-12-28', name: 'Test', closed: true, slots: [] }] }) });
  SZ._reset(); let v = await SZ.ladeSonderzeiten();
  ok(v.length === 1 && v[0].date === '2026-12-28', 'Dashboard-Liste hat Vorrang vor dem Rückfall');
  global.fetch = async () => { throw new Error('netz'); };
  SZ._reset(); v = await SZ.ladeSonderzeiten();
  ok(v.length >= 5, 'Dashboard weg → Rückfall');
  // (C) /api/hours: specialDays auch wenn Magicline nicht antwortet
  const hp = path.resolve(ROOT, 'lib/studioHours.js');
  require.cache[hp] = { id: hp, filename: hp, loaded: true, exports: { TTL_MS: 30000, fetchHours: async () => ({ available: false, error: 'x' }) } };
  SZ._reset(); const handler = require('../api/hours.js');
  const res = { h: {}, setHeader(k, x) { this.h[k] = x; }, end(b) { this.body = b; } };
  await handler({ method: 'GET', url: '/api/hours' }, res);
  const out = JSON.parse(res.body);
  ok(out.available === false && Array.isArray(out.specialDays) && out.specialDays.length >= 5, '/api/hours: specialDays auch ohne Magicline');
  global.fetch = echtFetch;
  // (D) Karte verdrahtet
  const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  ok(/<script src="\/assets\/oeffnung-sonder\.js/.test(html), 'Skript eingebunden');
  ok(/DATA\.special=/.test(html) && /OS\.kommende\(DATA\.special/.test(html) && /sonderHeute!==null\) open=sonderHeute/.test(html), 'Karte nutzt Sonderzeiten + Status');
  ok(/sonderHtml\+rowsHtml/.test(html), 'Sonderzeilen vor den Normalzeiten');
  console.log('oeffnung-sonder-a0749: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
