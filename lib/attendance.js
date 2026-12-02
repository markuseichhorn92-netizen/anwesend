'use strict';

/**
 * Teilnahmebestätigung Fitnesstraining (A-0232) – reine Zähl-Logik, ohne Netz.
 * Aus den Magicline-Check-ins eines Mitglieds werden Trainingstage gezählt:
 * je Kalendertag (Europe/Berlin) höchstens ein Besuch, nur innerhalb des
 * Zeitraums von–bis (beide Tage eingeschlossen). Liefert nur Datumsangaben,
 * keine Uhrzeiten – die braucht die Bestätigung nicht.
 */

const TZ = 'Europe/Berlin';
const MAX_DAYS = 3700;   // ~10 Jahre: Kappe für die Magicline-Abfrage

let _fmt = null;
function fmt() {
  if (!_fmt) _fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  return _fmt;
}

// ISO-Zeitstempel -> 'YYYY-MM-DD' im Kalender von Europe/Berlin ('' wenn ungültig).
function berlinYmd(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const parts = fmt().formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}

// Gültiges Kalenderdatum 'YYYY-MM-DD'?
function validYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// Tage zwischen zwei Daten, beide eingeschlossen (1 = gleicher Tag).
function spanDays(fromYmd, toYmd) {
  return Math.round((Date.parse(toYmd + 'T00:00:00Z') - Date.parse(fromYmd + 'T00:00:00Z')) / 86400000) + 1;
}

// Zeitraum prüfen -> { ok, from, to } oder { ok:false, error }.
function checkRange(from, to) {
  if (!validYmd(from) || !validYmd(to)) return { ok: false, error: 'bad_date' };
  if (from > to) return { ok: false, error: 'bad_range' };
  if (spanDays(from, to) > MAX_DAYS) return { ok: false, error: 'range_too_long' };
  return { ok: true, from, to };
}

// Check-ins im Zeitraum zählen. checkins: [{ in: ISO }, …]
// -> { checkins: Anzahl Check-ins im Zeitraum, days: Anzahl Trainingstage, dates: ['YYYY-MM-DD', …] aufsteigend }
function countDays(checkins, from, to) {
  const seen = new Set();
  let n = 0;
  (Array.isArray(checkins) ? checkins : []).forEach((c) => {
    const day = berlinYmd(c && c.in);
    if (!day || day < from || day > to) return;
    n++;
    seen.add(day);
  });
  const dates = Array.from(seen).sort();
  return { checkins: n, days: dates.length, dates };
}

module.exports = { TZ, MAX_DAYS, berlinYmd, validYmd, spanDays, checkRange, countDays };
