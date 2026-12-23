'use strict';
// A-0497: Tageszusammenfassung der Team-Übergaben ohne Sofort-Alarm (Mail + 1 Push).
// Aufruf im Container: node scripts/alarm-sammel.js [YYYY-MM-DD] [--trocken]; täglich 17:30 (Berlin) per Host-Timer.
const AS = require('../lib/alarmSparen');
(async () => {
  const a = process.argv.slice(2);
  const tag = a.find((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) || AS.berlinTag();
  const r = await AS.senden(tag, { trocken: a.includes('--trocken') });
  console.log(JSON.stringify({ tag: tag, n: r.n, gesendet: r.gesendet }));
  if (r.text && a.includes('--trocken')) console.log(r.text);
  process.exit(0);
})().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
