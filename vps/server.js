'use strict';

/**
 * Umzug A-0383 · Laufzeit-Adapter: führt die Vercel-Funktionen (api/**, Muster
 * module.exports = (req, res)) in einem normalen Node-Server aus.
 *
 * Was er von Vercel nachbildet (und nur das):
 *  - Seiten + assets/ ausliefern, api/** als Funktionen, Umschreibungen/Header aus vercel.json
 *  - req.query (Query-String + Platzhalter aus Umschreibungen), res.status()/res.json()
 *  - Zeitlimit je Funktion (maxDuration aus vercel.json) → 504, falls noch nichts gesendet
 *  - Fehlerfang je Anfrage: ein Fehler in einer Funktion beendet nie den Prozess
 *  - waitUntil (Vercel-Anfragekontext) für Journeys-Anstoß – im Lese-Modus ausgeschaltet
 *  - /api/health (eigene, ehrliche Fassung inkl. Modus), geordnetes Herunterfahren
 *
 * Betrieb: PORT (8080), UMZUG_MODUS=lesen|probe|live (Standard lesen!), UMZUG_ROOT (Standard ..).
 * Geheimnisse nur über die Umgebung (env_file), nie im Code.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const R = require('./router');

// lesen = nur GET, alles Schreiben/Versenden gesperrt · probe = POST wird angenommen (Anmeldung, Webhook-Probe), aber nach außen
// nur GET; Upstash-Schreiben lehnt der Nur-Lese-Token selbst ab · live = Echtbetrieb.
const MODUS_ROH = String(process.env.UMZUG_MODUS || 'lesen').toLowerCase();
const MODUS = MODUS_ROH === 'live' ? 'live' : (MODUS_ROH === 'probe' ? 'probe' : 'lesen');
const ROOT = path.resolve(process.env.UMZUG_ROOT || path.join(__dirname, '..'));
const PORT = parseInt(process.env.PORT || '8080', 10);
const MAX_BODY = 6 * 1024 * 1024;

// Die Funktionen lesen process.env beim Laden – diese Kennungen setzen, bevor sie geladen werden.
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';

let guardStats = null;
if (MODUS !== 'live') guardStats = require('./guard').install({ upstashDurchreichen: MODUS === 'probe' });

const rules = R.load(ROOT);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

const started = Date.now();
const counters = { anfragen: 0, fehler5xx: 0, zeitlimit: 0, abgelehnt_lesen: 0, offen: 0 };
const pending = new Set();           // waitUntil-Aufgaben
const handlerCache = new Map();
let shuttingDown = false;

// Vercels Anfragekontext – so findet lib/journeys/autotick|live ihn (Symbol.for('@vercel/request-context')).
// Im Lese-Modus gibt es keinen Kontext → Journeys stoßen nichts an (nichts wird versendet).
if (MODUS === 'live') {
  globalThis[Symbol.for('@vercel/request-context')] = {
    get() { return { waitUntil(p) { const t = Promise.resolve(p).catch(() => {}).then(() => pending.delete(t)); pending.add(t); } }; },
  };
}

function loadHandler(fn) {
  let h = handlerCache.get(fn.file);
  if (!h) {
    const mod = require(fn.file);
    h = typeof mod === 'function' ? mod : (mod && typeof mod.default === 'function' ? mod.default : null);
    if (!h) throw new Error('Funktion ohne Handler: ' + fn.key);
    handlerCache.set(fn.file, h);
  }
  return h;
}

function parseQuery(search, extra) {
  const q = Object.create(null);
  new URLSearchParams(search).forEach((v, k) => { q[k] = Object.prototype.hasOwnProperty.call(q, k) ? [].concat(q[k], v) : v; });
  return Object.assign(q, extra || {});
}

function applyHeaders(res, pathname) {
  R.headersFor(rules, pathname).forEach(([k, v]) => { try { res.setHeader(k, v); } catch (e) { /* ungültiger Header */ } });
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

function health(res) {
  const sha = String(process.env.UMZUG_COMMIT || '').slice(0, 7) || null;
  sendJson(res, 200, {
    ok: true, version: sha, deployment: process.env.UMZUG_DEPLOY || null, region: 'vps',
    plattform: 'vps', modus: MODUS, laufzeit_s: Math.round((Date.now() - started) / 1000),
    anfragen: counters.anfragen, fehler5xx: counters.fehler5xx, zeitlimit: counters.zeitlimit, offen: counters.offen,
    ausgang_blockiert: guardStats ? guardStats.blockiert : 0,
  });
}

function serveStatic(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  // A-0520: Audio/Video brauchen auf dem iPhone Teilabrufe (Range → 206)
  if (ext === '.mp3' || ext === '.mp4') {
    let size = 0; try { size = fs.statSync(file).size; } catch (e) { return sendJson(res, 404, { error: 'nicht gefunden' }); }
    res.setHeader('Accept-Ranges', 'bytes');
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (m && (m[1] !== '' || m[2] !== '')) {
      const a = m[1] === '' ? Math.max(0, size - parseInt(m[2], 10)) : parseInt(m[1], 10);
      const b = m[1] === '' || m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
      if (!(a <= b) || a >= size) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); return res.end(); }
      res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + a + '-' + b + '/' + size); res.setHeader('Content-Length', String(b - a + 1));
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
    }
    res.setHeader('Content-Length', String(size));
  }
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => { if (!res.headersSent) sendJson(res, 500, { error: 'Lesefehler' }); else res.destroy(); }).pipe(res);
}

async function runFunction(req, res, fn, query, pathname) {
  const limit = rules.limits[fn.key] || 10000;
  let timer = null;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => {
      counters.zeitlimit++;
      if (!res.headersSent) sendJson(res, 504, { error: 'zeitlimit', funktion: fn.key });
      resolve();
    }, limit);
  });
  req.query = query;
  res.status = function (c) { res.statusCode = c; return res; };
  res.json = function (o) { if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };
  res.send = function (b) { res.end(typeof b === 'object' && !Buffer.isBuffer(b) ? JSON.stringify(b) : b); return res; };
  try {
    const handler = loadHandler(fn);
    await Promise.race([Promise.resolve(handler(req, res)), timedOut]);
  } catch (e) {
    counters.fehler5xx++;
    console.error('[funktion-fehler]', fn.key, e && e.message);
    sendJson(res, 500, { error: 'server_error' });
  } finally { clearTimeout(timer); }
}

async function onRequest(req, res) {
  counters.anfragen++;
  counters.offen++;
  res.on('close', () => { counters.offen--; });
  try {
    if (shuttingDown) { res.setHeader('Connection', 'close'); return sendJson(res, 503, { error: 'faehrt_herunter' }); }
    const u = new URL(req.url, 'http://x');
    let pathname = u.pathname;
    if (pathname === '/api/health') return health(res);

    // Lese-Modus: nichts außer Lesen annehmen (Webhooks, Anmeldung, Senden …)
    if (MODUS === 'lesen' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      counters.abgelehnt_lesen++;
      return sendJson(res, 403, { error: 'lese_modus', hinweis: 'Testadresse nimmt nur Lesezugriffe an' });
    }

    let extra = {};
    applyHeaders(res, pathname);
    // 1. Dateisystem (Seite/Funktion), 2. Umschreibungen – wie bei Vercel
    let fn = R.functionFile(ROOT, pathname);
    let file = fn ? null : R.staticFile(ROOT, pathname);
    if (!fn && !file) {
      const rw = R.rewrite(rules, pathname);
      if (rw) {
        pathname = rw.pathname; extra = rw.query;
        fn = R.functionFile(ROOT, pathname);
        file = fn ? null : R.staticFile(ROOT, pathname);
      }
    }
    if (fn) return await runFunction(req, res, fn, parseQuery(u.search, extra), pathname);
    if (file) return serveStatic(req, res, file);
    return sendJson(res, 404, { error: 'nicht_gefunden' });
  } catch (e) {
    counters.fehler5xx++;
    console.error('[adapter-fehler]', e && e.message);
    sendJson(res, 500, { error: 'server_error' });
  }
}

function start(port) {
  const server = http.createServer(onRequest);
  server.requestTimeout = 150000;     // länger als das größte Funktionslimit (120 s)
  server.headersTimeout = 20000;
  server.keepAliveTimeout = 65000;
  process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e && e.message); });
  process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e && e.message); });
  const stop = () => {
    if (shuttingDown) return; shuttingDown = true;
    server.close(() => process.exit(0));
    // laufende Anfragen und waitUntil-Aufgaben bis zu 130 s fertig werden lassen
    setTimeout(() => process.exit(0), 130000).unref();
    Promise.allSettled([...pending]).then(() => { if (!counters.offen) process.exit(0); });
  };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  return new Promise((resolve) => server.listen(port, () => { console.log('[umzug] ' + MODUS + ' auf :' + server.address().port); resolve(server); }));
}

if (require.main === module) start(PORT);
module.exports = { start, onRequest, MODUS, counters };
