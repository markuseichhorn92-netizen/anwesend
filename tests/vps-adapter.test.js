'use strict';
// Umzug A-0383: Laufzeit-Adapter (vps/) – Routing wie vercel.json, Zeitlimit, Fehlerfang,
// Lese-Modus (Anfrage- und Ausgangssperre). Läuft ohne Netzwerk nach außen.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

let n = 0;
function ok(c, m) { assert.ok(c, m); n++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); n++; }

// Mini-Projekt mit eigener vercel.json
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'umzug-'));
fs.mkdirSync(path.join(root, 'api', 'sub'), { recursive: true });
fs.mkdirSync(path.join(root, 'assets'));
fs.mkdirSync(path.join(root, 'lib'));
fs.writeFileSync(path.join(root, 'mitglieder.html'), '<h1>start</h1>');
fs.writeFileSync(path.join(root, 'assets', 'a.png'), 'PNG');
fs.writeFileSync(path.join(root, 'lib', 'geheim.js'), 'x');
fs.writeFileSync(path.join(root, 'package.json'), '{}');
fs.writeFileSync(path.join(root, 'api', 'hook.js'), "module.exports=(req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({q:req.query,m:req.method}));};");
fs.writeFileSync(path.join(root, 'api', 'sub', 'x.js'), "module.exports=async(req,res)=>{res.status(201).json({ok:1});};");
fs.writeFileSync(path.join(root, 'api', 'kaputt.js'), "module.exports=()=>{throw new Error('boom');};");
fs.writeFileSync(path.join(root, 'api', 'async-kaputt.js'), "module.exports=async()=>{await 1;throw new Error('boom2');};");
fs.writeFileSync(path.join(root, 'api', 'langsam.js'), "module.exports=()=>new Promise(()=>{});");
fs.writeFileSync(path.join(root, 'api', 'kv.js'), "module.exports=async(req,res)=>{const r=await fetch('https://kv.example.test/pipeline',{method:'POST',body:JSON.stringify(JSON.parse(req.query.cmd))});res.end(String(r.status));};");
fs.writeFileSync(path.join(root, 'vercel.json'), JSON.stringify({
  functions: { 'api/langsam.js': { maxDuration: 1 } },
  rewrites: [
    { source: '/mlhook/:key', destination: '/api/hook?key=:key' },
    { source: '/', destination: '/mitglieder.html' },
    { source: '/team/(.*)', destination: '/mitglieder.html' },
    { source: '/((?!api/|.well-known/).*)', destination: '/mitglieder.html' },
  ],
  headers: [
    { source: '/api/(.*)', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
    { source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] },
  ],
}));

function get(port, p, method, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ port, path: p, method: method || 'GET', headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ s: res.statusCode, h: res.headers, b }));
    });
    r.on('error', reject); r.end(body || undefined);
  });
}

(async () => {
  // --- Router (rein) ---
  const R = require('../vps/router');
  const rules = R.load(root);
  eq(R.rewrite(rules, '/mlhook/abc').query, { key: 'abc' }, 'Platzhalter');
  eq(R.rewrite(rules, '/mlhook/abc').pathname, '/api/hook');
  eq(R.rewrite(rules, '/').pathname, '/mitglieder.html', 'Startseite');
  eq(R.rewrite(rules, '/irgendwas/tief').pathname, '/mitglieder.html', 'Catch-all');
  eq(R.rewrite(rules, '/api/gibtsnicht'), null, 'api/ nicht vom Catch-all erfasst');
  ok(R.staticFile(root, '/mitglieder.html'), 'html');
  ok(R.staticFile(root, '/assets/a.png'), 'asset');
  eq(R.staticFile(root, '/lib/geheim.js'), null, 'lib nie');
  eq(R.staticFile(root, '/package.json'), null, 'package.json nie');
  eq(R.staticFile(root, '/assets/../package.json'), null, 'Traversal');
  eq(R.staticFile(root, '/assets/%2e%2e/package.json'), null, 'Traversal kodiert');
  eq(R.functionFile(root, '/api/../lib/geheim'), null, 'Traversal api');
  ok(R.functionFile(root, '/api/sub/x'), 'Funktion verschachtelt');
  eq(rules.limits['api/langsam'], 1000, 'Zeitlimit aus vercel.json');

  // --- Lese-Modus: Ausgangssperre ---
  const G = require('../vps/guard');
  eq(G.isReadOnlyCommands([['GET', 'a'], ['HGETALL', 'b']]), true, 'Lese-Pipeline');
  eq(G.isReadOnlyCommands([['GET', 'a'], ['SET', 'b', '1']]), false, 'ein Schreibbefehl sperrt alles');
  eq(G.isReadOnlyCommands([['SET', 'a', 'NX']]), false);
  eq(G.isReadOnlyCommands(['GET', 'a']), true, 'Einzelbefehl');
  eq(G.isReadOnlyCommands([['EVAL', 'x']]), false, 'EVAL gesperrt');
  eq(G.isReadOnlyCommands([]), false);
  eq(G.isReadOnlyCommands(null), false);

  // --- Server im Lese-Modus ---
  process.env.UMZUG_ROOT = root;
  process.env.UMZUG_MODUS = 'lesen';
  process.env.KV_REST_API_URL = 'https://kv.example.test';
  process.env.KV_REST_API_TOKEN = 't';
  const calls = [];
  globalThis.fetch = async (u, i) => { calls.push([String(u), (i && i.method) || 'GET']); return new Response('{}', { status: 200 }); };
  const S = require('../vps/server');
  eq(S.MODUS, 'lesen', 'Standard-Modus lesen');
  const srv = await S.start(0);
  const port = srv.address().port;
  let r = await get(port, '/api/health');
  eq(JSON.parse(r.b).modus, 'lesen'); eq(JSON.parse(r.b).plattform, 'vps');
  r = await get(port, '/'); eq(r.s, 200); ok(r.b.includes('start'), 'Startseite'); eq(r.h['x-content-type-options'], 'nosniff', 'Header');
  r = await get(port, '/team/dienstplan/x'); eq(r.s, 200, 'Team-Rewrite');
  r = await get(port, '/assets/a.png'); eq(r.s, 200); eq(r.h['content-type'], 'image/png');
  r = await get(port, '/lib/geheim.js'); eq(r.s, 200, 'fällt auf Catch-all (Seite), nie die Datei'); ok(!r.b.includes('x') || r.b.includes('start'), 'lib-Inhalt nicht ausgeliefert');
  r = await get(port, '/api/gibtsnicht'); eq(r.s, 404);
  r = await get(port, '/api/hook?a=1&a=2&b=3'); eq(JSON.parse(r.b).q, { a: ['1', '2'], b: '3' }, 'Query'); eq(r.h['cache-control'], 'private, no-store', 'API-Header');
  r = await get(port, '/mlhook/KEY1'); eq(JSON.parse(r.b).q.key, 'KEY1', 'Webhook-Rewrite');
  r = await get(port, '/api/sub/x'); eq(r.s, 201, 'res.status().json()');
  r = await get(port, '/api/kaputt'); eq(r.s, 500, 'Fehler → 500, Prozess lebt');
  r = await get(port, '/api/async-kaputt'); eq(r.s, 500);
  r = await get(port, '/api/hook'); eq(r.s, 200, 'Server lebt nach Fehlern');
  const t0 = Date.now(); r = await get(port, '/api/langsam'); eq(r.s, 504, 'Zeitlimit'); ok(Date.now() - t0 < 4000, 'Limit greift schnell');
  r = await get(port, '/api/hook', 'POST', '{}'); eq(r.s, 403, 'POST im Lese-Modus abgelehnt');
  r = await get(port, '/mlhook/KEY1', 'POST', '{}'); eq(r.s, 403, 'Webhook im Lese-Modus abgelehnt');
  // Ausgangssperre: das echte fetch dieses Tests ist der Mock → Guard liegt davor
  r = await get(port, '/api/kv?cmd=' + encodeURIComponent('[["GET","a"]]')); eq(r.b, '200', 'Lesen an Upstash erlaubt');
  r = await get(port, '/api/kv?cmd=' + encodeURIComponent('[["SET","a","1"]]')); eq(r.b, '403', 'Schreiben an Upstash gesperrt');
  eq(calls.filter((c) => c[1] === 'POST').length, 1, 'nur der Lese-Aufruf erreichte das Netz');
  r = await get(port, '/api/health'); ok(JSON.parse(r.b).ausgang_blockiert >= 1, 'Zähler');
  ok(!globalThis[Symbol.for('@vercel/request-context')], 'Lese-Modus: kein waitUntil-Kontext → Journeys stoßen nichts an');
  srv.close();
  fs.rmSync(root, { recursive: true, force: true });
  console.log('vps-adapter: ' + n + ' Prüfungen ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
