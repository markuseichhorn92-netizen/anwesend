'use strict';

/**
 * A-0482 „Dein Fit-Inn-Jahr 2026“ – Speicher (Zentrale schreibt, Mitgliederbereich liest).
 * -----------------------------------------------------------------------------
 * Wie lib/berichtSpeicher (A-0474): verschlüsselt (AES-256-GCM, gleicher Schlüssel, siehe dort),
 * `rueckblick:<mitgliedsId>`, Ablauf 60 Tage. Ohne Schlüssel wird nichts gespeichert (fail closed). Wirft nie nach außen.
 *   rueckblick:aus:<id>   Abmeldung „Keinen Rückblick mehr“ (bleibt, nur der Wert „1“, kein Inhalt)
 *   rueckblick:pop        Verteilung der Trainingstage aller Erwachsenen (nur Zahlen, keine Namen) für „Top X %“
 */

const B = require('./berichtSpeicher');
const S = require('./store');

const TTL_SEC = Math.max(86400, Math.min(120 * 86400, (parseInt(process.env.RUECKBLICK_TTL_TAGE, 10) || 60) * 86400));
const key = (id) => 'rueckblick:' + String(id);
const keyAus = (id) => 'rueckblick:aus:' + String(id);

async function speichern(memberId, rb, ttlSec) {
  const k = B._intern.schluessel();
  if (!k || !S.hasStore || memberId == null || !rb) return false;
  try {
    const ttl = Math.max(60, Math.floor(ttlSec || TTL_SEC));
    await S.redisPipeline([['SET', key(memberId), B._intern.verschluesseln(rb, k), 'EX', String(ttl)]]);
    return true;
  } catch (e) { return false; }
}

/** A-0562: gespeicherten Rückblick ändern, ohne die Ablaufzeit zu verlängern. fn(rb) → neuer rb. Nichts gespeichert = true. */
async function aendern(memberId, fn) {
  const k = B._intern.schluessel();
  if (!S.hasStore || memberId == null) return false;
  try {
    const [v, ttl] = await S.redisPipeline([['GET', key(memberId)], ['TTL', key(memberId)]]);
    if (!v) return true;
    const rb = k ? B._intern.oeffnen(v) : null;
    if (!rb) { await S.redisPipeline([['DEL', key(memberId)]]); return true; }   // nicht lesbar → lieber ganz weg als Werte stehen lassen
    return speichern(memberId, fn(rb), Number(ttl) > 0 ? Number(ttl) : undefined);
  } catch (e) { return false; }
}

async function lesen(memberId) {
  const k = B._intern.schluessel();
  if (!k || !S.hasStore || memberId == null) return null;
  try {
    const [v] = await S.redisPipeline([['GET', key(memberId)]]);
    return v ? B._intern.oeffnen(v) : null;
  } catch (e) { return null; }
}

async function loeschen(memberId) {
  if (!S.hasStore || memberId == null) return;
  try { await S.redisPipeline([['DEL', key(memberId)]]); } catch (e) {}
}

/** Abmelden: Rückblick löschen, Merker setzen. Der Merker bleibt (kein Inhalt), damit nie wieder einer entsteht. */
async function abmelden(memberId) {
  if (!S.hasStore || memberId == null) return false;
  try { await S.redisPipeline([['SET', keyAus(memberId), '1'], ['DEL', key(memberId)]]); return true; } catch (e) { return false; }
}
async function istAbgemeldet(memberId) {
  if (!S.hasStore || memberId == null) return false;
  try { const [v] = await S.redisPipeline([['GET', keyAus(memberId)]]); return v != null; } catch (e) { return false; }
}
/** Rückgängig (nur auf ausdrücklichen Wunsch des Mitglieds). */
async function wiederAn(memberId) {
  if (!S.hasStore || memberId == null) return false;
  try { await S.redisPipeline([['DEL', keyAus(memberId)]]); return true; } catch (e) { return false; }
}

/** Verteilung der Trainingstage (sortierte Zahlenliste, ohne Namen) – Grundlage für „Top X %“. */
async function popSpeichern(zahlen) {
  if (!S.hasStore || !Array.isArray(zahlen)) return false;
  try {
    const z = zahlen.map(Number).filter(function (n) { return isFinite(n) && n >= 0; }).sort(function (a, b) { return a - b; });
    await S.redisPipeline([['SET', 'rueckblick:pop', JSON.stringify({ at: Date.now(), n: z.length, z: z }), 'EX', String(120 * 86400)]]);
    return true;
  } catch (e) { return false; }
}
async function popLesen() {
  if (!S.hasStore) return null;
  try { const [v] = await S.redisPipeline([['GET', 'rueckblick:pop']]); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}

/**
 * Rückweg: alle gespeicherten Rückblicke, die Verteilung, die ID-Liste und die Tageszähler löschen.
 * BLEIBEN: `rueckblick:aus:*` (Abmeldungen gelten weiter) und `rueckblick:gesendet:*` (niemand bekommt es nach einem Wiedereinschalten doppelt).
 */
async function alleLoeschen() {
  if (!S.hasStore) return 0;
  let cursor = '0', n = 0, runden = 0;
  try {
    do {
      const [antwort] = await S.redisPipeline([['SCAN', cursor, 'MATCH', 'rueckblick:*', 'COUNT', '500']]);
      if (!Array.isArray(antwort)) break;
      cursor = String(antwort[0]);
      const weg = (antwort[1] || []).filter(function (k) { return /^rueckblick:(\d+|pop|ids|n:.+)$/.test(k); });
      if (weg.length) { await S.redisPipeline([['DEL'].concat(weg)]); n += weg.length; }
    } while (cursor !== '0' && ++runden < 400);
  } catch (e) {}
  return n;
}

module.exports = { alleLoeschen, speichern, aendern, lesen, loeschen, abmelden, istAbgemeldet, wiederAn, popSpeichern, popLesen, TTL_SEC, key, keyAus };
