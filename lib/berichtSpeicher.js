'use strict';

/**
 * A-0474 „Mein Fit-Inn-Bericht“ – Speicher (Zentrale schreibt, Mitgliederbereich liest).
 * -----------------------------------------------------------------------------
 * Der Bericht entsteht in der Lena-Zentrale (lib/waBericht) und wird hier VERSCHLÜSSELT unter `bericht:<mitgliedsId>`
 * abgelegt (AES-256-GCM, TTL 7 Tage – A-0480: so lange wie der mehrfach nutzbare Bericht-Link). Der Mitgliederbereich (api/member/report) liest ihn nur für die eigene Sitzung.
 * Schlüssel: BERICHT_KEY (falls gesetzt), sonst abgeleitet aus MAGICLINE_WEBHOOK_KEY + Speicher-Token.
 * A-0560: der Webhook-Schlüssel ist in Zentrale und Mitgliederbereich NICHT gleich – ohne gemeinsamen BERICHT_KEY kann der eine nicht lesen,
 * was der andere schreibt. Mit BERICHT_KEY wird neu geschrieben; Lesen probiert danach noch den alten, abgeleiteten Schlüssel.
 * Ohne Schlüssel wird nichts gespeichert (fail closed). Wirft nie nach außen.
 */

const crypto = require('node:crypto');
const S = require('./store');

const TTL_SEC = Math.max(3600, Math.min(7 * 86400, (parseInt(process.env.BERICHT_TTL_H, 10) || 168) * 3600));
const key = (id) => 'bericht:' + String(id);

function schluessel() {
  return ausText(process.env.BERICHT_KEY || abgeleitet());
}
function abgeleitet() { return [process.env.MAGICLINE_WEBHOOK_KEY, process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN].filter(Boolean).join('|'); }
function ausText(roh) {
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

/** Entschlüsseln mit dem aktuellen, sonst mit dem alten abgeleiteten Schlüssel (Einträge von vor BERICHT_KEY). Wirft, wenn keiner passt. */
function oeffnen(s) {
  const k = schluessel(), alt = process.env.BERICHT_KEY ? ausText(abgeleitet()) : null;
  if (!k) return null;
  try { return entschluesseln(s, k); } catch (e) { if (!alt) throw e; return entschluesseln(s, alt); }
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
    return v ? oeffnen(v) : null;
  } catch (e) { return null; }
}

async function loeschen(memberId) {
  if (!S.hasStore || memberId == null) return;
  try { await S.redisPipeline([['DEL', key(memberId)]]); } catch (e) {}
}

module.exports = { speichern, lesen, loeschen, TTL_SEC, _intern: { verschluesseln, entschluesseln, schluessel, oeffnen } };
