'use strict';

/**
 * A-0546 Termin-Sofortbestätigung: Magicline-Webhook → Warteschlange des Bestätigungsdienstes.
 *
 * Bei APPOINTMENT_BOOKING_CREATED legt der Webhook (api/webhooks/magicline.js) NUR die bookingId
 * in die Warteschlange bkq:list. Der Bestätigungsdienst auf dem Host (buchungsbestaetigung/pruefen.py
 * --sofort, Timer alle 30 s) holt sie ab, lädt die Buchung per GET /appointments/booking/{id}
 * (ohne ±2-Wochen-Grenze, belegt 21.12.2026) und behandelt sie mit denselben Regeln wie eine selbst
 * gefundene Buchung. Hier gibt es keinen Open-API-Aufruf und keinen Versand.
 *
 * - Schalter: TERMIN_SOFORT=1 (Standard AUS → enqueue/dequeue tun nichts).
 * - Dedup je bookingId: SET bkq:seen:<bid> NX (30 Tage) → Magicline-Wiederholungen reihen nicht doppelt ein.
 * - APPOINTMENT_BOOKING_CANCELLED: dequeue nimmt die Nummer wieder aus der Schlange (falls noch nicht abgeholt).
 *   Der Dienst prüft den Status ohnehin selbst bei Magicline; Stornierte werden nie bestätigt.
 * - Nur Ziffern als bookingId, Schlange gedeckelt (LTRIM 500), keine Personendaten.
 * - Höchstens TIMEOUT_MS Wartezeit, damit der Webhook immer schnell antwortet.
 */

const QUEUE = 'bkq:list';
const SEEN = (bid) => 'bkq:seen:' + bid;
const SEEN_TTL = 30 * 86400;
const QUEUE_MAX = 500;
const TIMEOUT_MS = 1500;

function on(env) { return String((env || process.env).TERMIN_SOFORT || '') === '1'; }

function cleanBid(v) {
  const s = String(v == null ? '' : v).trim();
  return /^[0-9]{1,20}$/.test(s) ? s : null;
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })])
    .finally(() => clearTimeout(t));
}

async function enqueue(bookingId, opts) {
  opts = opts || {};
  if (!on(opts.env)) return { queued: false, reason: 'off' };
  const bid = cleanBid(bookingId);
  if (!bid) return { queued: false, reason: 'bad_id' };
  const pipe = opts.redisPipeline || require('./store').redisPipeline;
  try {
    return await withTimeout((async () => {
      const [first] = await pipe([['SET', SEEN(bid), '1', 'NX', 'EX', String(SEEN_TTL)]]);
      if (first !== 'OK') return { queued: false, reason: 'duplicate' };
      await pipe([['RPUSH', QUEUE, bid], ['LTRIM', QUEUE, String(-QUEUE_MAX), '-1']]);
      return { queued: true };
    })(), opts.timeoutMs || TIMEOUT_MS);
  } catch (e) {
    return { queued: false, reason: 'store' };
  }
}

async function dequeue(bookingId, opts) {
  opts = opts || {};
  if (!on(opts.env)) return { removed: 0, reason: 'off' };
  const bid = cleanBid(bookingId);
  if (!bid) return { removed: 0, reason: 'bad_id' };
  const pipe = opts.redisPipeline || require('./store').redisPipeline;
  try {
    const [n] = await withTimeout(pipe([['LREM', QUEUE, '0', bid]]), opts.timeoutMs || TIMEOUT_MS);
    return { removed: Number(n) || 0 };
  } catch (e) {
    return { removed: 0, reason: 'store' };
  }
}

module.exports = { enqueue, dequeue, cleanBid, on, QUEUE, SEEN, QUEUE_MAX };
