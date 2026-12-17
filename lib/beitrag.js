'use strict';
/**
 * Beitrag + Jahresbetrag für die Mitgliedschaftsbestätigung (A-0395, Markus 17.12.2026:
 * „Da fehlt noch der wöchentliche bzw. monatliche Betrag … und der jährliche Gesamtbetrag
 * für die Krankenkasse“). Reine Funktionen, keine Magicline-Aufrufe – die Daten kommen aus
 * lib/members (Vertrag roh + /account/transactions).
 *
 *   feeOf(rawContract)                 -> { amount, unit, every, label, free, perYear, rateName, staffel }
 *   paidInYear(transactions, year)     -> { ok, total, from, to, count, open, hasCharges }
 *   projectYear(fee, contract, year)   -> { total, from, to, full, periods } | null
 *   summary({ fee, contract, transactions, year, today }) -> Daten für den Kasten im PDF
 *
 * Grundsätze: nur Mitgliedsbeiträge (MEMBERSHIP_CHARGE) zählen – Aktivierungsgebühr, Getränke,
 * Shop, Mahn- und sonstige Gebühren nicht (so wollen es Krankenkassen-Bonusprogramme).
 * Stornos/Ausbuchungen und noch offene Beträge werden abgezogen. Ruhezeiten/beitragsfreie
 * Wochen stecken in den echten Zahlungen schon drin; die Hochrechnung kennt sie nicht und sagt das.
 */

const UNIT_DAYS = { DAY: 1, WEEK: 7, MONTH: 365 / 12, YEAR: 365 };

function r2(x) { return Math.round(x * 100) / 100; }
function num(v) { if (v == null || v === '') return null; const n = Number(v); return isFinite(n) ? n : null; }
function pick(o, path) { try { return path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); } catch (e) { return undefined; } }
function isoDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[0] : null; }
function deISO(s) { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s || '')); return m ? (m[3] + '-' + m[2] + '-' + m[1]) : isoDay(s); }
function dayNum(iso) { return Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000); }
function de(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : ''; }

function normUnit(u) {
  const s = String(u || '').toUpperCase();
  if (/^(WEEK|WEEKS|WEEKLY|WOCHE)/.test(s)) return 'WEEK';
  if (/^(MONTH|MONTHS|MONTHLY|MONAT)/.test(s)) return 'MONTH';
  if (/^(YEAR|YEARS|YEARLY|ANNUAL|JAHR)/.test(s)) return 'YEAR';
  if (/^(DAY|DAYS|DAILY|TAG)/.test(s)) return 'DAY';
  return null;
}

function rhythmLabel(unit, every) {
  const n = every || 1;
  if (unit === 'WEEK') return n === 1 ? 'wöchentlich' : n === 2 ? '14-tägig' : ('alle ' + n + ' Wochen');
  if (unit === 'MONTH') return n === 1 ? 'monatlich' : n === 3 ? 'vierteljährlich' : n === 6 ? 'halbjährlich' : n === 12 ? 'jährlich' : ('alle ' + n + ' Monate');
  if (unit === 'YEAR') return n === 1 ? 'jährlich' : ('alle ' + n + ' Jahre');
  if (unit === 'DAY') return n === 1 ? 'täglich' : ('alle ' + n + ' Tage');
  return '';
}

// Beitrag genau im Rhythmus des Vertrags (Magicline priceDetails.paymentFrequency.term).
function feeOf(c) {
  if (!c) return null;
  const pf = pick(c, 'priceDetails.paymentFrequency') || {};
  const type = String(pf.type || '').toUpperCase();
  let amount = num(pick(c, 'priceDetails.currentPrice.amount'));
  if (amount == null) amount = num(pick(pf, 'price.amount'));
  if (amount == null) amount = num(c.price);
  const unit = normUnit(pick(pf, 'term.unit') || c.paymentFrequencyUnit);
  const every = Math.max(1, Math.round(num(pick(pf, 'term.value')) || 1));
  const free = type === 'FREE' || amount === 0;
  if (amount == null && !free) return null;
  const perYear = unit ? (unit === 'WEEK' ? 52 : unit === 'MONTH' ? 12 : unit === 'YEAR' ? 1 : 365) / every : null;
  return {
    amount: free ? 0 : r2(amount),
    unit: unit,
    every: every,
    label: free ? 'beitragsfrei' : rhythmLabel(unit, every),
    free: free,
    perYear: perYear,
    rateName: c.rateName || null,
    staffel: Array.isArray(pf.termsToPrices) && pf.termsToPrices.length > 0,
  };
}

// Storno-/Ausbuchungs-Texte von Magicline tragen die Original-Beschreibung hinten dran.
const CORR_PREFIX = /^(Storno für|Ausbuchung einer Forderung|Gutschrift für|Erstattung für)\s+/i;

// Tatsächlich gezahlte Mitgliedsbeiträge eines Kalenderjahres (nach Fälligkeit).
function paidInYear(tx, year) {
  if (!Array.isArray(tx)) return { ok: false };
  const y = String(year);
  const amt = (t) => num(pick(t, 'amount.amount')) || 0;
  const isCharge = (t) => String(t.chargeType || '').toUpperCase() === 'MEMBERSHIP_CHARGE';
  const descs = new Set(tx.filter(isCharge).map((t) => String(t.description || '').trim()));
  const corr = new Map();               // Original-Beschreibung -> Summe der (negativen) Korrekturen
  for (const t of tx) {
    if (isCharge(t)) continue;
    const d = String(t.description || '').trim();
    if (!CORR_PREFIX.test(d) || amt(t) >= 0) continue;
    const k = d.replace(CORR_PREFIX, '').trim();
    if (descs.has(k)) corr.set(k, (corr.get(k) || 0) + amt(t));
  }
  let total = 0, count = 0, open = 0, from = null, to = null;
  const inYear = tx.filter((t) => isCharge(t) && String(t.dueDate || '').slice(0, 4) === y);
  const usedCorr = new Set();
  for (const t of inYear) {
    const k = String(t.description || '').trim();
    const op = Math.max(0, num(pick(t, 'openAmount.amount')) || 0);
    let net = amt(t) - op;
    open += op;
    if (corr.has(k) && !usedCorr.has(k)) { net += corr.get(k); usedCorr.add(k); }
    if (net < 0) net = 0;
    total += net;
    if (net > 0) {
      count++;
      const f = isoDay(t.paidPeriodFrom) || isoDay(t.dueDate), e = isoDay(t.paidPeriodTo) || isoDay(t.dueDate);
      if (f && (!from || f < from)) from = f;
      if (e && (!to || e > to)) to = e;
    }
  }
  if (from && from < y + '-01-01') from = y + '-01-01';
  if (to && to > y + '-12-31') to = y + '-12-31';
  return { ok: true, total: r2(total), count: count, open: r2(open), from: from, to: to, hasCharges: inYear.length > 0 };
}

// Hochrechnung aus dem Vertragsbeitrag für ein Kalenderjahr, auf die Vertragslaufzeit begrenzt.
// contract: { startDate, endDate } (deutsch TT.MM.JJJJ oder ISO), cancelled, active, reversed.
function projectYear(fee, contract, year) {
  if (!fee || !fee.unit || fee.perYear == null) return null;
  const c = contract || {};
  if (c.reversed) return null;
  const y0 = year + '-01-01', y1 = year + '-12-31';
  const start = deISO(c.startDateISO || c.startDate);
  // Ungekündigte Verträge verlängern sich – das Vertragsende begrenzt dann nicht.
  const end = (c.cancelled || c.active === false) ? deISO(c.endDateISO || c.endDate) : null;
  const from = start && start > y0 ? start : y0;
  const to = end && end < y1 ? end : y1;
  if (from > to) return null;
  const full = from === y0 && to === y1;
  const days = dayNum(to) - dayNum(from) + 1, yearDays = dayNum(y1) - dayNum(y0) + 1;
  const periods = full ? fee.perYear : Math.min(fee.perYear, Math.ceil(days / (UNIT_DAYS[fee.unit] * fee.every) - 1e-9));
  // Wochen-/Tagesrhythmus: angefangene Abrechnungszeiträume zählen; Monat/Jahr: anteilig nach Tagen.
  const total = fee.free ? 0 : r2(full ? fee.amount * fee.perYear
    : (fee.unit === 'WEEK' || fee.unit === 'DAY') ? fee.amount * periods : fee.amount * fee.perYear * days / yearDays);
  return { total: total, from: from, to: to, full: full, periods: periods };
}

function euro(x) {
  const v = r2(Number(x) || 0).toFixed(2).split('.');
  return v[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + v[1] + ' €';
}
function span(from, to) {
  if (!from || !to) return '';
  return from.slice(0, 4) === to.slice(0, 4) ? (de(from).slice(0, 6) + '–' + de(to)) : (de(from) + '–' + de(to));
}
function periodWord(unit, n) {
  const k = Math.round(n * 100) / 100;
  if (unit === 'WEEK') return k + (k === 1 ? ' Woche' : ' Wochen');
  if (unit === 'MONTH') return k + (k === 1 ? ' Monat' : ' Monate');
  if (unit === 'YEAR') return k + (k === 1 ? ' Jahr' : ' Jahre');
  return k + ' Tage';
}

// Jahr aus dem Chat-Text („für 2025“, „letztes Jahr“). Ohne Angabe -> null (= laufendes Jahr).
function yearFromText(text, now) {
  const t = String(text || '').toLowerCase();
  const cur = new Date(now || Date.now()).getUTCFullYear();
  if (/(letzte[snm]?|vorige[snm]?|vergangene[snm]?)\s+jahr|vorjahr/.test(t)) return cur - 1;
  const m = /\b(20\d{2})\b/.exec(t);
  if (m) { const y = +m[1]; if (y <= cur && y >= cur - 6) return y; }
  return null;
}

function projRow(fee, proj, year) {
  return proj.full
    ? { label: 'Jahresbeitrag laut Vertrag (12 Monate)', value: euro(proj.total), sub: 'hochgerechnet: ' + euro(fee.amount) + ' × ' + periodWord(fee.unit, proj.periods) }
    : { label: 'Beitrag laut Vertrag ' + year + ' (anteilig)', value: euro(proj.total), sub: 'Zeitraum ' + span(proj.from, proj.to) + ', hochgerechnet' };
}

/**
 * Daten für den Kasten „Beitrag“. -> { year, rows:[{label, value, sub}], notes:[] } | null
 *  fee: feeOf(...), contract: getContract-Ergebnis, transactions: Array|null (null = nicht lesbar)
 */
function summary(o) {
  o = o || {};
  const fee = o.fee;
  const today = isoDay(o.today) || new Date().toISOString().slice(0, 10);
  const curYear = +today.slice(0, 4);
  const year = o.year && o.year <= curYear ? +o.year : curYear;
  const isCur = year === curYear;
  const running = !(o.contract && (o.contract.active === false || o.contract.reversed));
  const rows = [], notes = [];
  if (fee) {
    rows.push({
      label: 'Beitrag laut Vertrag',
      value: fee.free ? '0,00 € (beitragsfrei)' : (euro(fee.amount) + (fee.label ? ' ' + fee.label : '')),
      sub: fee.rateName ? ('Tarif ' + fee.rateName) : '',
    });
  }
  const paid = paidInYear(o.transactions, year);
  const proj = projectYear(fee, o.contract, year);
  if (paid.ok && (paid.hasCharges || (fee && fee.free && isCur))) {
    rows.push({
      label: 'Gezahlte Beiträge ' + year + (isCur && running ? ' (bisher)' : ''),
      value: euro(paid.total),
      sub: (paid.from && paid.to ? 'Zeitraum ' + span(paid.from, paid.to) + ' · ' : '') + 'nur Mitgliedsbeiträge',
    });
    if (paid.open > 0) notes.push('Noch offene Beiträge (' + euro(paid.open) + ') sind nicht enthalten.');
    if (isCur && proj && !fee.free) rows.push(projRow(fee, proj, year));
  } else if (proj && isCur) {
    rows.push(projRow(fee, proj, year));
    if (!fee.free) notes.push('Hochgerechnet aus dem Vertrag; Ruhezeiten, beitragsfreie Wochen und Rabatte sind darin nicht berücksichtigt.');
  } else if (proj && !paid.ok) {
    rows.push(projRow(fee, proj, year));
    if (!fee.free) notes.push('Hochgerechnet aus dem aktuellen Vertrag; Ruhezeiten, beitragsfreie Wochen und Rabatte sind darin nicht berücksichtigt.');
  } else if (!isCur) {
    rows.push({ label: 'Beiträge ' + year, value: '—', sub: 'Für ' + year + ' liegen keine Beitragszahlungen vor.' });
  }
  if (!rows.length) return null;
  if (fee && fee.staffel) notes.push('Der Vertrag hat eine Preisstaffel; angegeben ist der aktuelle Beitrag.');
  notes.push('Ohne Aktivierungsgebühr, Getränke, Shop-Einkäufe sowie Mahn- und sonstige Gebühren.');
  return { year: year, rows: rows, notes: notes };
}

module.exports = { feeOf, paidInYear, projectYear, summary, yearFromText, rhythmLabel, euro, span };
