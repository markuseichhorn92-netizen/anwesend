'use strict';

/**
 * Teilnahmebestätigung Fitnesstraining (A-0232, A-0233, A-0234) – reine Zähl-Logik, ohne Netz.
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

// A-0234: Beide Quellen IMMER zusammenzählen (Magicline-Check-ins + MyWellness-Trainingstage),
// je Kalendertag (Europe/Berlin) einmal – auch wenn der Tag in beiden steht.
// loadMagicline() -> { ok, checkins:[{in}] }   loadMyWellness() -> { ok, found, dates:[…] } | { ok:false, error }
// Beide laufen parallel (Promise.allSettled) und dürfen werfen; Fehler gelten als „nichts geliefert“,
// werden aber NIE still verschluckt: bei nur einer erreichbaren Quelle steht ein Hinweis in `hinweis`.
//   ok:true  -> { ok, source:'union', from, to, days:N, count:N, dates:[sortiert], checkins:N (Magicline-Check-ins),
//                 mlCount (Tage aus Magicline), mwCount (Tage aus MyWellness), mwOnlyCount (nur MyWellness),
//                 sources:{ magicline:'ok'|'fehler', mywellness:'ok'|'fehler'|'not_configured' },
//                 magicline, mywellness (Detailstatus), hinweis:'' | '…' }
//   ok:false -> { ok:false, source:'none', from, to, sources, magicline, mywellness, hinweis }  (Feld bleibt leer)
// Detailstatus magicline: 'ok'|'leer'|'fehler';  mywellness: 'ok'|'leer'|'nicht_gefunden'|'fehler'|'nicht_eingerichtet'.
async function resolveAttendance(from, to, loadMagicline, loadMyWellness) {
  const run = (fn) => Promise.resolve().then(() => (fn ? fn() : null));
  const [rml, rmw] = await Promise.allSettled([run(loadMagicline), run(loadMyWellness)]);
  const ml = rml.status === 'fulfilled' ? rml.value : null;
  const mw = rmw.status === 'fulfilled' ? rmw.value : null;

  const mlOk = !!(ml && ml.ok);
  const c = mlOk ? countDays(ml.checkins, from, to) : { checkins: 0, days: 0, dates: [] };
  let mwSource, mwDetail, mwDates = [];
  if (!mw || !mw.ok) {
    const nc = !!(mw && mw.error === 'not_configured');
    mwSource = nc ? 'not_configured' : 'fehler';
    mwDetail = nc ? 'nicht_eingerichtet' : 'fehler';
  } else if (!mw.found) {
    mwSource = 'ok'; mwDetail = 'nicht_gefunden';
  } else {
    mwSource = 'ok'; mwDates = cleanDates(mw.dates, from, to); mwDetail = mwDates.length ? 'ok' : 'leer';
  }
  const mlDetail = !mlOk ? 'fehler' : (c.days > 0 ? 'ok' : 'leer');
  const sources = { magicline: mlOk ? 'ok' : 'fehler', mywellness: mwSource };

  const mlSet = new Set(c.dates);
  const all = new Set(c.dates); mwDates.forEach((d) => all.add(d));
  const dates = Array.from(all).sort();
  const mwOnlyCount = mwDates.filter((d) => !mlSet.has(d)).length;

  let hinweis = '';
  if (!mlOk && mwSource === 'ok') hinweis = 'Magicline nicht erreichbar – nur MyWellness gezählt';
  else if (mlOk && mwSource === 'fehler') hinweis = 'MyWellness nicht erreichbar – nur Magicline gezählt';
  else if (mlOk && mwSource === 'not_configured') hinweis = 'MyWellness noch nicht verbunden – nur Magicline gezählt';
  else if (!mlOk && mwSource !== 'ok') hinweis = 'Magicline und MyWellness nicht erreichbar – bitte eintragen';

  if (!dates.length) return { ok: false, source: 'none', from, to, sources, magicline: mlDetail, mywellness: mwDetail, hinweis };
  return {
    ok: true, source: 'union', from, to, days: dates.length, count: dates.length, dates,
    checkins: c.checkins, mlCount: c.days, mwCount: mwDates.length, mwOnlyCount,
    sources, magicline: mlDetail, mywellness: mwDetail, hinweis,
  };
}

module.exports = { TZ, MAX_DAYS, berlinYmd, validYmd, spanDays, checkRange, countDays, cleanDates, resolveAttendance };
