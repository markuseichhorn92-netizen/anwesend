'use strict';

/**
 * A-0474 „Mein Fit-Inn-Bericht“ – Speicher (Zentrale schreibt, Mitgliederbereich liest).
 * -----------------------------------------------------------------------------
 * Der Bericht entsteht in der Lena-Zentrale (lib/waBericht) und wird hier VERSCHLÜSSELT unter `bericht:<mitgliedsId>`
 * abgelegt (AES-256-GCM, TTL 7 Tage – A-0480: so lange wie der mehrfach nutzbare Bericht-Link). Der Mitgliederbereich (api/member/report) liest ihn nur für die eigene Sitzung.
 * Schlüssel: BERICHT_KEY (falls gesetzt), sonst abgeleitet aus MAGICLINE_WEBHOOK_KEY + Speicher-Token – beide Dienste haben dieselben Werte.
 * Ohne Schlüssel wird nichts gespeichert (fail closed). Wirft nie nach außen.
 */

const crypto = require('node:crypto');
const S = require('./store');

const TTL_SEC = Math.max(3600, Math.min(7 * 86400, (parseInt(process.env.BERICHT_TTL_H, 10) || 168) * 3600));
const key = (id) => 'bericht:' + String(id);

function schluessel() {
  // beide Dienste teilen MAGICLINE_WEBHOOK_KEY und den Speicher-Token → gemeinsamer Schlüssel ohne neue Variable
  const roh = process.env.BERICHT_KEY || [process.env.MAGICLINE_WEBHOOK_KEY, process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN].filter(Boolean).join('|');
  if (!roh || roh.length < 16) return null;
  return crypto.createHash('sha256').update('fitinn-bericht-a0474|' + roh).digest();
}

function verschluesseln(obj, k) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const daten = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1.' + iv.toString('base64') + '.' + c.getAuthTag().toString('base64') + '.' + daten.toString('base64');
}

function entschluesseln(s, k) {
  const t = String(s || '').split('.');
  if (t.length !== 4 || t[0] !== 'v1') return null;
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(t[1], 'base64'));
  d.setAuthTag(Buffer.from(t[2], 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(t[3], 'base64')), d.final()]).toString('utf8'));
}

async function speichern(memberId, bericht, ttlSec) {
  const k = schluessel();
  if (!k || !S.hasStore || memberId == null || !bericht) return false;
  try {
    const ttl = Math.max(60, Math.floor(ttlSec || TTL_SEC));
    await S.redisPipeline([['SET', key(memberId), verschluesseln(bericht, k), 'EX', String(ttl)]]);
    return true;
  } catch (e) { return false; }
}

async function lesen(memberId) {
  const k = schluessel();
  if (!k || !S.hasStore || memberId == null) return null;
  try {
    const [v] = await S.redisPipeline([['GET', key(memberId)]]);
    return v ? entschluesseln(v, k) : null;
  } catch (e) { return null; }
}

async function loeschen(memberId) {
  if (!S.hasStore || memberId == null) return;
  try { await S.redisPipeline([['DEL', key(memberId)]]); } catch (e) {}
}

module.exports = { speichern, lesen, loeschen, TTL_SEC, _intern: { verschluesseln, entschluesseln, schluessel } };
