'use strict';

/**
 * Doppelschutz für Magicline-Webhooks, unabhängig von der uuid (A-0700).
 *
 * Zwei Magicline-Verbindungen (JARVIS und die ältere) melden dasselbe Ereignis mit
 * möglicherweise verschiedenen uuid. Der Replay-Schutz in lib/finn/events (uuid) reicht
 * dafür nicht. Hier zählt der Inhalt: Typ + entityId + Inhalts-Kennungen + Ereigniszeit.
 *
 * Atomar ohne Sperre: jede Zustellung hängt sich per LPUSH an die Liste ihres Ereignisses
 * (Typ + entityId, 48 h). Redis vergibt damit eine eindeutige Reihenfolge; wer hinter einer
 * gleichen Meldung steht, ist das Duplikat – auch bei gleichzeitiger Zustellung.
 *
 * Was „gleich“ heißt:
 *  - EINMALIG (Vertrag, Kunde, Termin angelegt/storniert): dieselben Kennungen in 48 h,
 *    die Zeit spielt keine Rolle.
 *  - Check-in/-out: höchstens 20 Minuten Abstand (Magicline wiederholt 3 × nach 5 Minuten).
 *    Ohne Ereigniszeit wird nicht verglichen, zwei echte Check-ins bleiben zwei.
 *  - alles andere: höchstens 5 Sekunden Abstand.
 *
 * claim() -> { ok:true, dup } oder { ok:false } bei Speicherfehler. Dann darf NICHT
 * verarbeitet werden (Aufrufer antwortet 503, Magicline stellt erneut zu).
 * Gespeichert werden nur Zeit und Kennungen, keine Personendaten.
 */

const crypto = require('node:crypto');
const { redisPipeline, hasStore } = require('./store');

const TTL = 48 * 3600;
const EINMALIG = new Set([
  'CONTRACT_CREATED', 'CONTRACT_CANCELLED', 'CONTRACT_REVERSED', 'CUSTOMER_CREATED', 'CUSTOMER_DELETED',
  'APPOINTMENT_BOOKING_CREATED', 'APPOINTMENT_BOOKING_CANCELLED', 'EMPLOYEE_CREATED', 'DEVICE_COMMAND_ACKNOWLEDGED',
]);
const FENSTER_MS = { CUSTOMER_CHECKIN: 20 * 60000, CUSTOMER_CHECKOUT: 20 * 60000 };
const FENSTER_SONST_MS = 5000;
const KENNUNGEN = ['contractId', 'moduleContractId', 'flatFeeContractId', 'idlePeriodId', 'documentId', 'paymentToken', 'deviceId'];

const kurz = (v) => crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 16);

function inhalt(e) { const p = e && (e.content || e.payload || e.data); return p && typeof p === 'object' ? p : {}; }

// Ereigniszeit in ms (Zahl oder ISO-Text), sonst null.
function zeitMs(e) {
  const p = inhalt(e);
  for (const v of [e.timestamp, p.timestamp, p.checkinDateTime, p.dateTime]) {
    if (v == null || v === '') continue;
    if (typeof v === 'number' || /^\d{9,}$/.test(String(v))) { const n = Number(v); return n < 1e12 ? n * 1000 : n; }
    const t = Date.parse(v); if (t) return t;
  }
  return null;
}

// Kennungen aus dem Inhalt, z. B. { contractId:'77' }; Werte nur als Kurzhash.
function kennungen(e, type) {
  const p = inhalt(e), out = {};
  KENNUNGEN.forEach((k) => { if (p[k] != null && p[k] !== '') out[k] = kurz(p[k]); });
  if (type === 'AUTOMATIC_CUSTOMER_CHECKOUT') out.liste = kurz(JSON.stringify(p.checkouts || p));
  return out;
}

// a, b: { t, k }. Fehlt eine Kennung auf einer Seite, gilt sie nicht als Unterschied.
function gleich(type, a, b) {
  for (const k of Object.keys(a.k)) { if (b.k[k] != null && b.k[k] !== a.k[k]) return false; }
  if (EINMALIG.has(type)) return true;
  if (a.t == null || b.t == null) return false;
  return Math.abs(a.t - b.t) <= (FENSTER_MS[type] || FENSTER_SONST_MS);
}

async function claim(e, type) {
  if (!hasStore || !e || typeof e !== 'object' || !type) return { ok: true, dup: false };
  const p = inhalt(e);
  const id = e.entityId != null ? e.entityId : (p.bookingId || p.customerId || e.customerId || p.id);
  const ich = { t: zeitMs(e), k: kennungen(e, type) };
  if (id == null && ich.t == null) return { ok: true, dup: false };   // nichts, woran man es erkennen könnte
  const key = 'mlwh:einmal:' + type + ':' + kurz(id == null ? '' : id);
  let n, liste;
  try { [n, , liste] = await redisPipeline([['LPUSH', key, JSON.stringify(ich)], ['EXPIRE', key, String(TTL)], ['LRANGE', key, '0', '-1']]); } catch (err) { return { ok: false }; }
  if (!Number(n) || !Array.isArray(liste)) return { ok: false };
  // Älteste zuerst; nur was VOR mir stand. Verglichen wird mit den jeweils ersten Meldungen,
  // damit eine Kette naher Meldungen das Fenster nicht verlängert.
  const vorher = liste.reverse().slice(0, Number(n) - 1).map((s) => { try { return JSON.parse(s); } catch (err) { return null; } }).filter(Boolean);
  const erste = [];
  vorher.forEach((x) => { if (!erste.some((y) => gleich(type, x, y))) erste.push(x); });
  return { ok: true, dup: erste.some((x) => gleich(type, ich, x)) };
}

// Termin geändert: hat sich seit der letzten Meldung wirklich etwas geändert? Atomar per GETSET,
// Hin- und Zurückverschieben zählt als zwei Änderungen. Speicherfehler -> wie geändert behandeln.
async function terminGeaendert(bookingId, stand) {
  if (!hasStore || bookingId == null) return true;
  const s = stand || {};
  const neu = kurz(JSON.stringify([s.start, s.end, s.title, s.customerId, s.instructorIds, s.category, s.bookingStatus, s.appointmentStatus]));
  const key = 'mlwh:termin:' + kurz(bookingId);
  try { const [alt] = await redisPipeline([['GETSET', key, neu], ['EXPIRE', key, String(TTL)]]); return alt !== neu; } catch (err) { return true; }
}

module.exports = { claim, terminGeaendert, gleich, zeitMs, kennungen, EINMALIG, TTL };
