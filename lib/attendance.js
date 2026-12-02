'use strict';

/**
 * Teilnahmebestätigung Fitnesstraining (A-0232, A-0233) – reine Zähl-Logik, ohne Netz.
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

// Datumsliste säubern: nur gültige 'YYYY-MM-DD' im Zeitraum, je Tag einmal, aufsteigend.
function cleanDates(list, from, to) {
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach((d) => { const s = String(d || ''); if (validYmd(s) && s >= from && s <= to) seen.add(s); });
  return Array.from(seen).sort();
}

// A-0233: Quelle wählen – nur Ersatz, nie mischen.
//   1) Magicline-Check-ins im Zeitraum (> 0 Tage)  -> source 'magicline'
//   2) sonst (0 Tage oder Magicline-Fehler) MyWellness-Trainingskalender (> 0 Tage) -> source 'mywellness'
//   3) sonst nichts -> ok:false (Feld bleibt leer, Team trägt von Hand ein)
// loadMagicline() -> { ok, checkins:[{in}] }   loadMyWellness() -> { ok, found, dates:[…] } | { ok:false, error }
// Beide dürfen werfen; Fehler gelten als „nichts geliefert“.
async function resolveAttendance(from, to, loadMagicline, loadMyWellness) {
  let ml = null;
  try { ml = await loadMagicline(); } catch (e) { ml = null; }
  const mlOk = !!(ml && ml.ok);
  const c = mlOk ? countDays(ml.checkins, from, to) : null;
  if (c && c.days > 0) return { ok: true, source: 'magicline', from, to, checkins: c.checkins, days: c.days, dates: c.dates };
  const magicline = mlOk ? 'leer' : 'fehler';
  let mw = null;
  try { mw = loadMyWellness ? await loadMyWellness() : null; } catch (e) { mw = null; }
  let mywellness;
  if (!mw || !mw.ok) mywellness = (mw && mw.error === 'not_configured') ? 'nicht_eingerichtet' : 'fehler';
  else if (!mw.found) mywellness = 'nicht_gefunden';
  else {
    const dates = cleanDates(mw.dates, from, to);
    if (dates.length) return { ok: true, source: 'mywellness', from, to, checkins: 0, days: dates.length, dates, magicline };
    mywellness = 'leer';
  }
  return { ok: false, source: 'none', from, to, magicline, mywellness };
}

module.exports = { TZ, MAX_DAYS, berlinYmd, validYmd, spanDays, checkRange, countDays, cleanDates, resolveAttendance };
