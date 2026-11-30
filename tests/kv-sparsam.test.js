'use strict';
// A-0197: Termin-Feed und rollierende Abfrage dürfen den KV nicht mit Einzelabfragen fluten
// (Upstash zählt jeden Befehl einer Pipeline einzeln; MGET/SUNION zählen als 1).
const path = require('path');
const ROOT = path.join(__dirname, '..');
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };

const KV = new Map(), SETS = new Map(); let cmdCount = 0;
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  hasStore: true,
  redisPipeline: async (cmds) => cmds.map((c) => {
    cmdCount++;
    const op = String(c[0]).toUpperCase(), k = String(c[1]);
    if (op === 'SET') { KV.set(k, String(c[2])); return 'OK'; }
    if (op === 'SADD') { if (!SETS.has(k)) SETS.set(k, new Set()); SETS.get(k).add(String(c[2])); return 1; }
    if (op === 'SUNION') { const u = new Set(); c.slice(1).forEach((x) => { const st = SETS.get(String(x)); if (st) st.forEach((m) => u.add(m)); }); return Array.from(u); }
    if (op === 'MGET') return c.slice(1).map((x) => (KV.has(String(x)) ? KV.get(String(x)) : null));
    return null;
  }),
} };

(async () => {
  const E = require(path.join(ROOT, 'lib/mlEvents.js'));
  const day = '2026-12-01';
  // Termine direkt in die Fake-KV legen (gleiche Schlüsselform wie lib/mlEvents)
  for (let i = 0; i < 40; i++) {
    await E.upsertAppointment({ bookingId: 'b' + i, title: 'T', start: day + 'T10:00:00', end: day + 'T11:00:00' });
  }
  cmdCount = 0;
  const list = await E.listAppointmentsSpan(day, 60);
  ok(list.length === 40, 'Feed liefert alle 40 Termine (' + list.length + ')');
  ok(cmdCount <= 6, 'Feed über 60 Tage: höchstens 6 KV-Befehle statt ~100 (' + cmdCount + ')');
  console.log(fails ? 'KV-SPARSAM FAIL' : 'KV-SPARSAM PASS');
  process.exit(fails ? 1 : 0);
})();
