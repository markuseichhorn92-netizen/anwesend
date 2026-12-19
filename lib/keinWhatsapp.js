'use strict';

/**
 * „Kein WhatsApp"-Vermerk je Nummer (A-0505, Freigabe „Nicht-WhatsApp-Nummern merken", Markus 19.12.2026).
 * -----------------------------------------------------------------------------
 * Meldet Twilio für eine Vorlagen-/Journey-Nachricht den Fehler 63024 („Invalid message recipient": Nummer hat kein
 * WhatsApp), wird die Nummer vermerkt. Journey-/Vorlagen-Versand schreibt sie danach nicht mehr per WhatsApp an
 * (auch die Begrüßungswelle nicht) – lib/journeys/sender.js nimmt dann den vorhandenen Ausweichweg E-Mail (A-0477, nur mit
 * Adresse + Einwilligung, sonst nichts senden). Schreibt die Person später selbst per WhatsApp, fällt der Vermerk weg;
 * nach 90 Tagen verfällt er von selbst. Freie Antworten auf eingehende Nachrichten sind nie betroffen.
 *
 * Speicher: KV `nw:<Hash>` – nur ein Hash der Nummer (kein Klartext), Wert { at, c } (Datum, Fehlercode).
 * Schalter (lena-zentrale.env): WA_KEIN_WHATSAPP_MERKEN=1 an, 0/fehlend aus (Rollback). Aus = wie vorher.
 * Keine Nummern in Logs.
 */

const crypto = require('crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');

const TAG = 86400;
const TTL_TAGE = 90;
const CODES = { 63024: 1 };   // nur „kein WhatsApp"; 63003/21211/131026 behandelt weiter der bisherige Weg (journeys/status.js)

function an() { return process.env.WA_KEIN_WHATSAPP_MERKEN === '1'; }
function log(o) { try { console.log('[kein-whatsapp]', JSON.stringify(o)); } catch (e) {} }
function schluessel(phone) {
  const p = Phone.canon(phone); if (!p) return '';
  return 'nw:' + crypto.createHash('sha256').update('nw.' + p).digest('hex').slice(0, 32);
}

// Vermerk setzen (bei 63024). Rückgabe true = neu vermerkt.
async function merke(phone, code, now) {
  if (!an() || !CODES[Number(code) || 0]) return false;
  const k = schluessel(phone); if (!k) return false;
  const neu = (await KV.get(k)) == null;
  await KV.set(k, { at: now || Date.now(), c: Number(code) }, TTL_TAGE * TAG);
  log({ ereignis: neu ? 'vermerkt' : 'erneuert', code: Number(code) });
  return neu;
}

// Ist die Nummer vermerkt (und der Vermerk jünger als 90 Tage)? Schalter aus → immer false.
async function istVermerkt(phone, now) {
  if (!an()) return false;
  const k = schluessel(phone); if (!k) return false;
  const r = await KV.getJSON(k).catch(() => null);
  if (!r || !r.at) return false;
  if ((now || Date.now()) - r.at > TTL_TAGE * TAG * 1000) { await KV.del(k).catch(() => {}); return false; }
  return true;
}

// Person schreibt selbst per WhatsApp → sie hat WhatsApp → Vermerk löschen. Wirkt auch bei ausgeschaltetem Schalter
// (ein Löschen schadet nie), kostet nur einen KV-Zugriff.
async function loesche(phone) {
  const k = schluessel(phone); if (!k) return false;
  const da = (await KV.get(k).catch(() => null)) != null;
  if (da) { await KV.del(k).catch(() => {}); log({ ereignis: 'geloescht_eingang' }); }
  return da;
}

module.exports = { an, merke, istVermerkt, loesche, schluessel, CODES, TTL_TAGE };
