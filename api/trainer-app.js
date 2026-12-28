'use strict';
// A-0670 Trainer-App (Web-App/PWA) unter /app/ (Lena-Zentrale, Route in server.js). Logik: lib/trainerApp.js (Anmeldung/Sitzung), lib/trainerAppDaten.js (nur lesen),
// lib/trainerAppUI.js (Oberfläche), lib/trainerAppPush.js (Mitteilungen ohne Inhalt).
//   GET  /app/ · /app/a/<Code>        → Oberfläche (immer dieselbe Hülle, ohne Daten; WhatsApp-Vorschau löst den Link NICHT ein)
//   POST /app/a/<Code>                → Anmelden (Tipp auf „Anmelden“) → Cookie ta_s
//   GET  /app/<Datei>                 → app.js, app.css, manifest, Icons, sw.js (nur Hülle)
//   POST /app/api/<name>              → ich · entsperren · abmelden · abmelden-alle · geraete · heute · suche · kunde · meldungen · push-schluessel · push-an · push-aus
// Schalter WA_TRAINER_APP=1 (aus = 404). Daten-Antworten: no-store, Header X-TA Pflicht (gegen fremde Seiten), Sitzung per Cookie.

const TA = require('../lib/trainerApp');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 4000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve('')); req.on('close', () => resolve(b));
  });
}
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
function kopf(res, type, cache) {
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cache || 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', CSP);
}
const DATEN = new Set(['heute', 'suche', 'kunde', 'meldungen']);
const OHNE_DATEN = new Set(['ich', 'entsperren', 'abmelden', 'abmelden-alle', 'geraete', 'push-schluessel', 'push-an', 'push-aus']);

module.exports = async function handler(req, res, rawIn) {
  const json = (code, o, extra) => { kopf(res, 'application/json; charset=utf-8'); if (extra) Object.keys(extra).forEach((k) => res.setHeader(k, extra[k])); res.statusCode = code; return res.end(JSON.stringify(o)); };
  try {
    if (!TA.an()) return json(404, { ok: false, grund: 'aus' });
    const u = new URL(req.url || '/', 'http://x');
    const p = u.pathname.replace(/\/+$/, '') || '/';
    const UI = require('../lib/trainerAppUI');
    const get = req.method === 'GET' || req.method === 'HEAD';
    const ende = (s) => res.end(req.method === 'HEAD' ? '' : s);

    // Oberfläche
    if (get && (p === '/app' || /^\/app\/a\/[a-f0-9]{48}$/.test(p))) { kopf(res, 'text/html; charset=utf-8'); res.statusCode = 200; return ende(UI.datei('index.html').body); }
    const m0 = /^\/app\/([a-z0-9.-]+)$/.exec(p);
    if (get && m0 && UI.datei(m0[1])) {
      const f = UI.datei(m0[1]);
      kopf(res, f.type, 'no-cache'); if (m0[1] === 'sw.js') res.setHeader('Service-Worker-Allowed', '/app/');
      res.statusCode = 200; return ende(f.body);
    }
    // Vorschau-Zugang mit erfundenen Daten (nur Demo, nur ohne echten Speicher)
    if (get && p === '/app/demo' && TA.demo()) {
      const d = await TA.demoAnmelden(req.headers['user-agent']);
      if (!d.ok) return json(404, { ok: false });
      kopf(res, 'text/plain'); res.setHeader('Set-Cookie', TA.cookieSetzen(d.cookie, d.maxAge)); res.setHeader('Location', '/app/'); res.statusCode = 302; return res.end('');
    }
    // Anmelden
    const ml = /^\/app\/a\/([a-f0-9]{48})$/.exec(p);
    if (ml && req.method === 'POST') {
      if (req.headers['x-ta'] !== '1') return json(403, { ok: false, grund: 'kopf' });
      const r = await TA.loginEinloesen(ml[1], req.headers['user-agent']);
      if (!r.ok) return json(r.grund === 'aus' ? 404 : 403, { ok: false, grund: r.grund });
      return json(200, { ok: true, trainer: r.trainer }, { 'Set-Cookie': TA.cookieSetzen(r.cookie, r.maxAge) });
    }
    // Daten-Schnittstelle
    const ma = /^\/app\/api\/([a-z-]{2,20})$/.exec(p);
    if (!ma) return json(404, { ok: false });
    if (req.method !== 'POST') return json(405, { ok: false });
    const name = ma[1];
    if (req.headers['x-ta'] !== '1') return json(403, { ok: false, grund: 'kopf' });
    if (!DATEN.has(name) && !OHNE_DATEN.has(name)) return json(404, { ok: false });
    let b = {}; try { const t = typeof rawIn === 'string' ? rawIn : await rawBody(req); b = t ? JSON.parse(t) : {}; } catch (e) { return json(400, { ok: false, grund: 'eingabe' }); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) b = {};
    const cookie = req.headers.cookie;
    const jetzt = Date.now();
    const loeschen = { 'Set-Cookie': TA.cookieSetzen('', 0) };

    if (name === 'entsperren') {
      const s = await TA.entsperren(cookie, jetzt);
      return s.ok ? json(200, { ok: true }) : json(401, { ok: false, grund: s.grund });
    }
    const s = await TA.sitzung(cookie, jetzt, { aktiv: DATEN.has(name) });
    if (!s.ok) return json(401, { ok: false, grund: s.grund }, s.grund === 'keine' ? null : loeschen);
    if (name === 'ich') {
      const Daten = require('../lib/trainerAppDaten'), Push = require('../lib/trainerAppPush');
      return json(200, { ok: true, trainer: s.trainer.name, gesperrt: !!s.gesperrt, gesundheit: Daten.gesundheit(), demo: TA.demo(), push: Push.status() });
    }
    if (name === 'abmelden') { await TA.abmelden(s.id, s.trainer.name); return json(200, { ok: true }, loeschen); }
    if (name === 'abmelden-alle') { await TA.sperren(s.trainer.name, jetzt); return json(200, { ok: true }, loeschen); }
    if (name === 'geraete') return json(200, { ok: true, geraete: await TA.geraete(s.trainer.name, s.id, jetzt) });
    if (name.startsWith('push-')) {
      const Push = require('../lib/trainerAppPush');
      const r = await Push.api(name, b, s, jetzt);
      return json(r.ok ? 200 : (r.status || 400), r);
    }
    if (s.gesperrt) return json(423, { ok: false, grund: 'gesperrt' });
    const D = require('../lib/trainerAppDaten');
    let r;
    if (name === 'heute') r = await D.heute(s.trainer, jetzt);
    else if (name === 'meldungen') r = await D.meldungen(s.trainer, jetzt);
    else if (name === 'suche') r = await D.suche(s.trainer, b.q, jetzt);
    else r = await D.kunde(s.trainer, b.id, jetzt);
    return json(r.ok ? 200 : (r.grund === 'limit' ? 429 : r.grund === 'eingabe' ? 400 : 502), r);
  } catch (e) {
    try { console.log('[trainer-app] fehler ' + String(e && e.name)); } catch (x) {}
    return json(500, { ok: false, grund: 'fehler' });
  }
};
