'use strict';

/**
 * Datensparsames Protokoll ALLER Magicline-Webhooks (A-0543).
 *
 * Je eingehender Meldung genau EINE Zeile `[magicline-webhook] {…}` im Container-Log
 * plus dieselbe Zeile 7 Tage im KV (Tageslisten, laufen nach 8 Tagen ab), weil die
 * Container-Logs bei jedem Neubau des Containers verloren gehen.
 *
 * Inhalt: Zeitstempel, erkannte Typen (sonst UNKNOWN), Aktionen, Anzahl Ereignisse,
 * Schlüsselnamen der obersten Ebene, IDs nur als Kurzhash (HMAC mit Server-Schlüssel,
 * daher nicht durch Durchprobieren von Kundennummern umkehrbar). Bei UNKNOWN
 * zusätzlich die Schlüsselnamen bis Tiefe 2. NIE Werte: keine Namen, E-Mails,
 * Telefonnummern, keine Klartext-Kunden-ID.
 */

const crypto = require('node:crypto');
const { redisPipeline, hasStore } = require('./store');

const DAYS = 7;
const DAY_CAP = 2000;                       // Sicherheitskappe je Tag
const KEY = (d) => 'mlwh:proto:' + d;
const TTL = String((DAYS + 1) * 86400);

function hashKey() {
  return String(process.env.ML_WEBHOOK_LOG_SALT || process.env.MAGICLINE_WEBHOOK_KEY || process.env.MAGICLINE_WEBHOOK_SECRET || 'mlwh');
}
// Kurzhash (8 Zeichen) – nur zum Wiedererkennen derselben ID über mehrere Zeilen.
function shortHash(v) {
  if (v == null || v === '') return null;
  return crypto.createHmac('sha256', hashKey()).update('mlwh|' + String(v)).digest('hex').slice(0, 8);
}

// Schlüsselnamen säubern: nur Zeichen, die in Feldnamen vorkommen; reine Zahlen-/
// ID-artige Schlüssel (Maps nach Kundennummer) werden zu „#“.
function cleanKey(k) {
  const s = String(k);
  if (/^\d+$/.test(s) || /^[0-9a-f-]{8,}$/i.test(s) || /@/.test(s)) return '#';
  return s.replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 40) || '?';
}
function topKeys(body) {
  if (Array.isArray(body)) return ['[]'];
  if (!body || typeof body !== 'object') return [];
  return Array.from(new Set(Object.keys(body).map(cleanKey))).slice(0, 30);
}
// Schlüsselnamen bis Tiefe 2 („payload[].type“, „content.customerId“) – keine Werte.
function keysDepth2(body) {
  const out = new Set();
  const add = (prefix, obj) => {
    if (Array.isArray(obj)) { obj.slice(0, 5).forEach((x) => { if (x && typeof x === 'object' && !Array.isArray(x)) Object.keys(x).forEach((k) => out.add(prefix + '[].' + cleanKey(k))); }); return; }
    if (obj && typeof obj === 'object') Object.keys(obj).forEach((k) => out.add(prefix + '.' + cleanKey(k)));
  };
  if (Array.isArray(body)) { add('', body); }
  else if (body && typeof body === 'object') {
    Object.keys(body).forEach((k) => { const ck = cleanKey(k); out.add(ck); add(ck, body[k]); });
  }
  return Array.from(out).slice(0, 60);
}

function uniq(a) { return Array.from(new Set(a.filter((x) => x != null && x !== ''))); }

// Baut die Protokollzeile. summary: [{type, action}], ids: rohe IDs (werden hier
// gehasht und nie im Klartext ausgegeben).
function buildLine(body, summary, ids, nowMs) {
  const types = uniq(summary.map((s) => s.type || 'UNKNOWN'));
  const unknown = !summary.length || summary.some((s) => !s.type);
  const line = {
    at: new Date(nowMs || Date.now()).toISOString(),
    typ: types.length ? types.join(',') : 'UNKNOWN',
    aktion: uniq(summary.map((s) => s.action)).join(',') || 'none',
    n: summary.length,
    felder: topKeys(body),
    ids: uniq((ids || []).map(shortHash)).slice(0, 10),
  };
  if (unknown) line.struktur = keysDepth2(body);
  return line;
}

function dayOf(ms) { return new Date(ms).toISOString().slice(0, 10); }

async function persist(line) {
  if (!hasStore) return false;
  const k = KEY(String(line.at).slice(0, 10));
  try {
    await redisPipeline([['LPUSH', k, JSON.stringify(line)], ['LTRIM', k, '0', String(DAY_CAP - 1)], ['EXPIRE', k, TTL]]);
    return true;
  } catch (e) { return false; }
}

// Schreibt die Zeile ins Log und (best effort) in den 7-Tage-Speicher. Wirft nie.
// extra.weg: 'neu' | 'alt' – über welche Magicline-Verbindung die Meldung kam (A-0700).
async function record(body, summary, ids, extra) {
  let line = null;
  try {
    line = buildLine(body, summary || [], ids || []);
    if (extra && extra.weg) line.weg = extra.weg;
    console.log('[magicline-webhook]', JSON.stringify(line));
  } catch (e) { return null; }
  await persist(line);
  return line;
}

// Health: Zähler je Typ über 7 Tage + letzte Zeilen (nur das, was ohnehin im Log steht).
async function summary7d(lastN) {
  const out = { tage: DAYS, gesamt: 0, unbekannt: 0, duplikate: 0, proWeg: {}, proTyp: {}, letzte: [] };
  if (!hasStore) return out;
  const now = Date.now();
  const keys = []; for (let i = 0; i < DAYS; i++) keys.push(KEY(dayOf(now - i * 86400000)));
  let res = [];
  try { res = await redisPipeline(keys.map((k) => ['LRANGE', k, '0', String(DAY_CAP - 1)])); } catch (e) { return out; }
  const cutoff = now - DAYS * 86400000;
  for (const arr of res || []) {
    for (const s of Array.isArray(arr) ? arr : []) {
      let l; try { l = JSON.parse(s); } catch (e) { continue; }
      if (!l || Date.parse(l.at) < cutoff) continue;
      out.gesamt++;
      String(l.typ || 'UNKNOWN').split(',').forEach((t) => { out.proTyp[t] = (out.proTyp[t] || 0) + 1; });
      if (String(l.aktion || '').split(',').indexOf('duplicate') >= 0) out.duplikate++;
      if (l.weg) out.proWeg[l.weg] = (out.proWeg[l.weg] || 0) + 1;
      if (l.struktur) out.unbekannt++;
      if (out.letzte.length < (lastN || 10)) out.letzte.push(l);
    }
  }
  return out;
}

module.exports = { record, buildLine, summary7d, shortHash, topKeys, keysDepth2, DAYS };
