'use strict';
// A-0464 (Markus 18.12.2026: „Lerne aus den Conversationen in WhatsApp“): gelerntes Studio-Wissen für Lena.
//
// Zwei Quellen, eine Liste:
//   1. lib/data/lena-wissen.json – belegte Ergänzungen aus der Auswertung (Team-Antworten, Studio-Daten), im Bild.
//   2. KV `lena:wissen` – Ergänzungen, die der tägliche Lernlauf (lib/lernlauf.js) nach Freigabe einspielt
//      (Schalter LENA_LERNEN_AUTO beim Lernlauf, nicht hier). Ohne Neubau wirksam, Cache 5 Minuten.
// Jeder Eintrag: { id, text, quelle, seit, aus?, schalter? } (schalter = Umgebungsvariable, ohne sie gilt der Satz nicht). Nur Sätze in Alltagssprache, keine Namen/Nummern/Gesundheitsdaten.
// Die Zeilen landen in den Prompts von waAgent (Aktions-Agent), finn/runtime (Concierge/Lead) und als Studio-Fakten
// bei Über-Lena. Wirft nie; ohne KV gilt nur die Datei. Schalter LENA_WISSEN=0 schaltet alles ab.

const KEY = 'lena:wissen';
const CACHE_MS = 5 * 60 * 1000;
const MAX = 60;            // mehr Zeilen verwässern den Prompt
const MAX_LEN = 300;

let SEED = [];
try { SEED = require('./data/lena-wissen.json') || []; } catch (e) { SEED = []; }
let cache = { at: 0, kv: [] };
let laden = null;

function on() { return process.env.LENA_WISSEN !== '0'; }
function sauber(e) {
  if (!e || typeof e !== 'object' || e.aus) return null;
  if (e.schalter && (!process.env[e.schalter] || process.env[e.schalter] === '0')) return null;   // A-0518: Eintrag gilt nur, wenn sein Schalter an ist
  const text = String(e.text || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_LEN) return null;
  return { id: String(e.id || '').slice(0, 40), text: text, quelle: String(e.quelle || '').slice(0, 80), seit: String(e.seit || '').slice(0, 10) };
}
function KVmod() { try { return require('./finn/kv'); } catch (e) { return null; } }

async function refresh() {
  const KV = KVmod();
  if (!KV) { cache = { at: Date.now(), kv: [] }; return cache.kv; }
  try {
    const v = await KV.getJSON(KEY);
    cache = { at: Date.now(), kv: Array.isArray(v) ? v.map(sauber).filter(Boolean) : [] };
  } catch (e) { cache.at = Date.now(); }
  return cache.kv;
}
function vereinen(kv) {
  const seen = new Set(); const out = [];
  SEED.map(sauber).filter(Boolean).concat(kv || []).forEach(function (e) {
    const k = e.id || e.text; if (seen.has(k)) return; seen.add(k); out.push(e);
  });
  return out.slice(0, MAX);
}

/** Alle Einträge (Datei + KV), frisch geladen. */
async function eintraege() {
  if (!on()) return [];
  if (Date.now() - cache.at > CACHE_MS) { if (!laden) laden = refresh().finally(function () { laden = null; }); await laden; }
  return vereinen(cache.kv);
}
async function zeilen() { return (await eintraege()).map(function (e) { return e.text; }); }
/** Für synchrone Prompt-Bauer: Stand aus dem Cache (stößt im Hintergrund eine Aktualisierung an). */
function zeilenSync() {
  if (!on()) return [];
  if (Date.now() - cache.at > CACHE_MS && !laden) { laden = refresh().finally(function () { laden = null; }); }
  return vereinen(cache.kv).map(function (e) { return e.text; });
}
/** Prompt-Block oder '' */
function block(z) {
  const list = Array.isArray(z) ? z : [];
  return list.length ? ('GELERNTES STUDIO-WISSEN (belegt, gilt so):\n' + list.map(function (t) { return '• ' + t; }).join('\n')) : '';
}
async function textBlock() { return block(await zeilen()); }

/** Eintrag in KV ergänzen (Lernlauf nach Freigabe / live.sh). Gleiche id ersetzt. → Anzahl */
async function add(e) {
  const KV = KVmod(); const s = sauber(e); if (!KV || !s) return 0;
  const alt = (await refresh()).filter(function (x) { return x.id !== s.id && x.text !== s.text; });
  const neu = alt.concat([s]).slice(-MAX);
  await KV.set(KEY, neu);
  cache = { at: Date.now(), kv: neu };
  return neu.length;
}
async function remove(id) {
  const KV = KVmod(); if (!KV || !id) return 0;
  const neu = (await refresh()).filter(function (x) { return x.id !== String(id); });
  await KV.set(KEY, neu);
  cache = { at: Date.now(), kv: neu };
  return neu.length;
}
function _reset() { cache = { at: 0, kv: [] }; }

module.exports = { on, eintraege, zeilen, zeilenSync, block, textBlock, add, remove, sauber, KEY, MAX, SEED, _reset };
