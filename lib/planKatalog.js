'use strict';
// A-0433: von Lena erstellte Pläne („Fit-Inn · <Ziel> · <Niveau> · <Besonderheit> · <Min>“) – offizieller Teil des Katalogs.
// Quelle der Wahrheit ist der Dienst auf dem VPS (mw-planzuweisung, Datei katalog-lena.json neben dem Dienst):
//   POST <MW_BAU_URL>        { schluessel, name, ziel, body } → { ok, neu, eintrag:{ schluessel, name, prog, plan, … } }
//   GET  <MW_KATALOG_URL>    → { ok, plaene:[eintrag…] }
//   GET  <MW_PLAN_QR_URL>/<prog>.png  QR-Bild (öffentlich, nur für Katalog-Pläne; Twilio holt es dort ab)
// Ohne eigene Variablen werden die Wege aus MW_ASSIGN_URL abgeleitet (…/intern-api/mw-zuweisen → mw-anlegen/mw-katalog/mw-plan-qr).
// Hier: Zwischenspeicher im Prozess (synchron für Link-Prüfung/QR) + Kopie im KV (falls der Dienst kurz weg ist).

const { redisPipeline, hasStore } = require('./store');
const KV_KEY = 'tp:lena:katalog';
const PROG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let cache = { t: 0, liste: [] };

function basis() { return String(process.env.MW_ASSIGN_URL || '').replace(/mw-zuweisen\/?$/, ''); }
function weg(name, env) { return process.env[env] || (basis() ? basis() + name : ''); }
function bauUrl() { return weg('mw-anlegen', 'MW_BAU_URL'); }
function katalogUrl() { return weg('mw-katalog', 'MW_KATALOG_URL'); }
function qrBasis() { return weg('mw-plan-qr', 'MW_PLAN_QR_URL'); }
function konfiguriert() { return !!(bauUrl() && process.env.MW_ASSIGN_TOKEN); }

function sauber(e) {
  if (!e || !PROG_RE.test(String(e.prog || '')) || !/^[0-9a-f]{24}$/.test(String(e.schluessel || '')) || !/^Fit-Inn · /.test(String(e.name || ''))) return null;
  return { schluessel: e.schluessel, name: String(e.name).slice(0, 120), prog: String(e.prog).toLowerCase(), plan: e.plan || null, ziel: e.ziel || null, niveau: e.niveau || null, min: Number(e.min) || null, at: e.at || null, quelle: 'lena' };
}
function setzen(liste) { const seen = new Set(); cache = { t: Date.now(), liste: (liste || []).map(sauber).filter(function (e) { if (!e || seen.has(e.prog)) return false; seen.add(e.prog); return true; }) }; return cache.liste; }

function liste() { return cache.liste; }
function istProg(prog) { const p = String(prog || '').toLowerCase(); return cache.liste.some(function (e) { return e.prog === p; }); }
function nachProg(prog) { const p = String(prog || '').toLowerCase(); return cache.liste.find(function (e) { return e.prog === p; }) || null; }
function nachSchluessel(k) { return cache.liste.find(function (e) { return e.schluessel === k; }) || null; }
function qrUrl(prog) { return PROG_RE.test(String(prog)) && qrBasis() ? qrBasis() + '/' + String(prog).toLowerCase() + '.png' : null; }

async function holen(url, opt, ms) {
  const ctl = new AbortController(); const t = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, ms);
  try {
    const r = await fetch(url, Object.assign({ signal: ctl.signal }, opt || {}, { headers: Object.assign({ Authorization: 'Bearer ' + process.env.MW_ASSIGN_TOKEN }, (opt && opt.headers) || {}) }));
    let j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, j: j };
  } catch (e) { return { status: 0, j: null, abort: e && e.name === 'AbortError' }; } finally { clearTimeout(t); }
}

// Katalog auffrischen (höchstens 1× je Minute, force = sofort). Dienst weg → KV-Kopie.
async function laden(force) {
  if (!force && Date.now() - cache.t < 60000) return cache.liste;
  if (katalogUrl() && process.env.MW_ASSIGN_TOKEN) {
    const r = await holen(katalogUrl(), { method: 'GET' }, 8000);
    if (r.status === 200 && r.j && Array.isArray(r.j.plaene)) {
      setzen(r.j.plaene);
      if (hasStore) { try { await redisPipeline([['SET', KV_KEY, JSON.stringify(cache.liste)]]); } catch (e) {} }
      return cache.liste;
    }
  }
  if (hasStore) { try { const [v] = await redisPipeline([['GET', KV_KEY]]); if (v) { setzen(JSON.parse(v)); return cache.liste; } } catch (e) {} }
  cache.t = Date.now();
  return cache.liste;
}

// Plan in MyWellness anlegen lassen (bzw. vorhandenen zurückbekommen). Dauert mit Anmeldung ~30–60 s.
async function anlegen(o) {
  if (!konfiguriert()) return { ok: false, error: 'not_configured' };
  const ms = Number(process.env.MW_BAU_TIMEOUT_MS) || (process.env.VERCEL ? 48000 : 110000);
  const r = await holen(bauUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schluessel: o.schluessel, name: o.name, ziel: o.ziel, niveau: o.niveau, min: o.min, body: o.body }) }, ms);
  if (r.abort) return { ok: false, error: 'bridge_timeout' };
  if (!r.j || !r.j.ok) return { ok: false, error: r.j && r.j.error ? String(r.j.error).slice(0, 30) : ('bridge_' + r.status) };
  const e = sauber(r.j.eintrag);
  if (!e) return { ok: false, error: 'bad_answer' };
  if (!istProg(e.prog)) cache.liste = cache.liste.concat([e]);
  if (hasStore) { try { await redisPipeline([['SET', KV_KEY, JSON.stringify(cache.liste)]]); } catch (x) {} }
  return { ok: true, neu: r.j.neu === true, eintrag: e };
}

function _leeren() { cache = { t: 0, liste: [] }; }   // Tests: wie frischer Prozess
module.exports = { liste, laden, istProg, nachProg, nachSchluessel, qrUrl, anlegen, konfiguriert, bauUrl, katalogUrl, qrBasis, _leeren };
