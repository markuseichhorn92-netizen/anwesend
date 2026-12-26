'use strict';
/**
 * A-0749 Sonderöffnungszeiten für den Mitgliederbereich.
 * Eine Pflege-Stelle: die Dashboard-Konfiguration (specialDays – dieselbe Liste wie TV, Hilfe-Seite,
 * Termin-Prüfung und Lena-Wahrheitsschutz). Antwortet das Dashboard nicht, gilt der Rückfall
 * FAKTEN.sondertage aus lib/wahrheitsSchutz.js (keine zweite Liste).
 * Wirft nie: im Zweifel kommt eine leere Liste zurück (Karte zeigt dann die normalen Zeiten).
 */
const DASHBOARD_URL = process.env.TERMIN_OEFFNUNG_URL || 'http://dashboard-prod:8080/api/config';
const TTL_MS = 60000, TIMEOUT_MS = 2500;
let cache = { v: null, ts: 0 };

function sauber(liste) {
  const aus = [];
  (Array.isArray(liste) ? liste : []).forEach(function (s) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) return;
    const slots = (Array.isArray(s.slots) ? s.slots : []).filter(function (x) { return x && /^\d{1,2}:\d{2}$/.test(String(x.open)) && /^\d{1,2}:\d{2}$/.test(String(x.close)); })
      .map(function (x) { return { open: String(x.open), close: String(x.close) }; });
    const closed = !!s.closed || !slots.length;
    aus.push({ date: s.date, name: String(s.name || '').slice(0, 60), closed: closed, slots: closed ? [] : slots });
  });
  aus.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  return aus;
}

function rueckfall() { try { return sauber(require('./wahrheitsSchutz').FAKTEN.sondertage); } catch (e) { return []; } }

async function ladeSonderzeiten() {
  if (cache.v && Date.now() - cache.ts < TTL_MS) return cache.v;
  let v = null;
  const ac = new AbortController(); const tm = setTimeout(function () { try { ac.abort(); } catch (e) {} }, TIMEOUT_MS);
  try {
    const r = await fetch(DASHBOARD_URL, { signal: ac.signal });
    if (r.ok) { const d = await r.json(); if (d && Array.isArray(d.specialDays)) v = sauber(d.specialDays); }
  } catch (e) { /* Rückfall unten */ }
  clearTimeout(tm);
  if (!v) v = rueckfall();
  cache = { v: v, ts: Date.now() };
  return v;
}

module.exports = { ladeSonderzeiten, sauber, rueckfall, _reset: function () { cache = { v: null, ts: 0 }; } };
