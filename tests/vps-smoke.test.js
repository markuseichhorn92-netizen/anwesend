'use strict';
// Umzug A-0383: Adapter gegen den ECHTEN Code (alle api/**-Funktionen laden, Kernrouten abrufen).
// Ohne Geheimnisse, ohne Netz nach außen (Lese-Modus sperrt ohnehin Schreibendes).
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const ROOT = path.resolve(__dirname, '..');
let n = 0;
function ok(c, m) { assert.ok(c, m); n++; }

function walk(d, out) { fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p); }); return out; }
function get(port, p) {
  return new Promise((resolve, reject) => http.get({ port, path: p }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ s: res.statusCode, h: res.headers, b })); }).on('error', reject));
}

(async () => {
  process.env.UMZUG_MODUS = 'lesen';
  ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'].forEach((k) => { delete process.env[k]; });
  // 1. jede Funktion lässt sich laden und exportiert einen Handler
  const files = walk(path.join(ROOT, 'api'), []);
  const bad = [];
  files.forEach((f) => { try { const m = require(f); if (typeof m !== 'function') bad.push(path.relative(ROOT, f) + ' (kein Handler)'); } catch (e) { bad.push(path.relative(ROOT, f) + ': ' + e.message); } });
  assert.deepStrictEqual(bad, [], 'Ladefehler: ' + bad.join(' | ')); n++;
  ok(files.length >= 150, 'Funktionen gefunden: ' + files.length);
  // 2. Kernrouten über den Adapter
  const S = require('../vps/server');
  const srv = await S.start(0); const port = srv.address().port;
  let r = await get(port, '/'); ok(r.s === 200 && /<html/i.test(r.b), 'Startseite');
  r = await get(port, '/team'); ok(r.s === 200 && /<html/i.test(r.b), '/team');
  r = await get(port, '/mitglieder'); ok(r.s === 200, '/mitglieder');
  r = await get(port, '/widget'); ok(r.s === 200, '/widget');
  r = await get(port, '/assets/qrcode.min.js'); ok(r.s === 200 && /javascript/.test(r.h['content-type']), 'Asset');
  r = await get(port, '/.well-known/apple-app-site-association'); ok(r.h['content-type'].indexOf('application/json') === 0 && (r.s === 200 || r.b === '{}'), 'AASA kommt aus der Funktion (ohne APPLE_APP_ID: 404 + {}): ' + r.s);
  r = await get(port, '/.well-known/assetlinks.json'); ok(/json/.test(r.h['content-type']), 'assetlinks aus der Funktion: ' + r.s);
  r = await get(port, '/api/app-info'); ok(r.s === 200, 'app-info ' + r.s);
  r = await get(port, '/api/health'); ok(r.s === 200 && JSON.parse(r.b).ok === true, 'health');
  r = await get(port, '/lib/store.js'); ok(r.s === 200 && /<html/i.test(r.b), 'lib/ nie als Quelltext');
  r = await get(port, '/package.json'); ok(/<html/i.test(r.b), 'package.json nie');
  r = await get(port, '/api/member/checkins'); ok(r.s < 500 || r.s === 503, 'Funktion ohne Geheimnisse antwortet kontrolliert: ' + r.s);
  r = await get(port, '/api/health'); ok(JSON.parse(r.b).ok, 'Prozess lebt');
  srv.close();
  console.log('vps-smoke: ' + n + ' Prüfungen ✓ (' + files.length + ' Funktionen geladen)');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
