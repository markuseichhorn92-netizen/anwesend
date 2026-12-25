'use strict';

/**
 * Preisentwicklung eines Tarifs mit Beitragsanpassung (A-0731), z. B. „4 Wochen halber Preis, danach regulär“.
 *
 * Quelle sind ausschließlich die Tarifdaten aus Magicline (priceAdjustmentRules der Connect-API). Magicline liefert
 * die Regel nur als Text („Nach 4 Wochen“, „Neuer Beitrag: 9,00 €“). Was sich nicht sicher lesen lässt, wird nicht
 * ausgerechnet, sondern als Magicline-Satz weitergereicht (hints).
 *
 * Umstellungstag: Magicline stellt bei Wochentarifen am ersten Montag nach Ablauf der Startwochen um (am 25.12.2026
 * mit 20 Vorschauen gemessen). Dokumentiert ist das nicht. Datum und Teilbeträge gibt es deshalb nur, wenn ihre Summe
 * zum Gesamtbetrag aus Magicline passt.
 */

const DAY = 864e5;
const UNITS = { woche: 'WEEK', wochen: 'WEEK', monat: 'MONTH', monaten: 'MONTH' };
const cent = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

function parseRule(r) {
  const when = String((r && r.recurrenceFrequency) || '').trim().match(/^Nach (\d+) (Wochen?|Monat(?:en)?)$/i);
  const to = String((r && r.value) || '').trim().match(/^Neuer Beitrag: ([\d.]+,\d{2})\s*€$/i);
  if (!when || !to || r.type !== 'NEW_BASIC_AMOUNT' || r.chargeAdjustmentType !== 'BASIC_AMOUNT') return null;
  return { afterValue: Number(when[1]), afterUnit: UNITS[when[2].toLowerCase()], price: Number(to[1].replace(/\./g, '').replace(',', '.')) };
}

/** Regeln eines Tarifs: steps nur, wenn ALLE Regeln sicher lesbar sind; hints = Magicline-Sätze dazu. */
function readRules(term) {
  const rules = (term && term.priceAdjustmentRules) || [];
  const steps = rules.map(parseRule);
  return {
    steps: steps.every(Boolean) ? steps.sort((a, b) => a.afterValue - b.afterValue) : [],
    hints: rules.map((r) => String((r && r.defaultDescription) || '').trim()).filter(Boolean),
  };
}

/** Phasen mit Datum und Teilbetrag, oder null, wenn sie nicht zum Gesamtbetrag aus Magicline passen. */
function development(term, opts) {
  const { steps } = readRules(term);
  const start = Date.parse(String(opts.startDate || '') + 'T00:00:00Z');
  const total = opts.total;
  if (!steps.length || !Number.isFinite(start) || typeof total !== 'number') return null;
  if (term.termUnit !== 'WEEK' || term.paymentFrequencyUnit !== 'WEEK' || (term.paymentFrequencyValue || 1) !== 1) return null;
  if (!steps.every((s) => s.afterUnit === 'WEEK')) return null;

  const end = start + term.termValue * 7 * DAY;
  const phases = [{ price: term.price, from: start }];
  for (const s of steps) {
    let from = start + s.afterValue * 7 * DAY;
    while (new Date(from).getUTCDay() !== 1) from += DAY;
    if (from <= phases[phases.length - 1].from || from >= end) return null;
    phases.push({ price: s.price, from });
  }
  const out = phases.map((p, i) => {
    const until = i + 1 < phases.length ? phases[i + 1].from : end;
    const days = Math.round((until - p.from) / DAY);
    return { price: p.price, from: iso(p.from), to: iso(until - DAY), days, sum: cent(days * p.price / 7) };
  });
  const fees = (opts.flatFees || []).reduce((n, f) => n + (f.discountedPrice != null ? f.discountedPrice : f.price), 0);
  // Auf den Cent: die angezeigten Teilbeträge müssen zusammen genau den Gesamtbetrag ergeben.
  return cent(out.reduce((n, p) => n + p.sum, 0) + fees) === cent(total) ? out : null;
}

module.exports = { readRules, development };
