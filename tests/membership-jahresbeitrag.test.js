'use strict';
// A-0395: Mitgliedschaftsbestätigung mit Kasten „Beitrag“ – Vertragsbeitrag im Vertragsrhythmus,
// gezahlte Beiträge je Kalenderjahr (Magicline /account/transactions), sonst Hochrechnung.
const B = require('../lib/beitrag');
const V = require('../lib/pdfVorlage');
let pass = true;
const ok = (n, c) => { console.log((c ? 'OK   ' : 'FAIL ') + n); if (!c) pass = false; };
const text = (buf) => (buf.toString('latin1').match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map((x) => x.slice(1, -4).replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ').replace(/\x96/g, '–').replace(/\x80/g, '€').replace(/\s+/g, ' ');
const pages = (b) => (b.toString('latin1').match(/\/Type \/Page /g) || []).length;
const raw = (amount, unit, value, extra) => Object.assign({ rateName: 'Premium', price: amount, priceDetails: { currentPrice: { amount: amount }, paymentFrequency: { type: amount === 0 ? 'RECURRING' : 'RECURRING', term: unit ? { value: value || 1, unit: unit } : null, price: { amount: amount }, termsToPrices: [] } } }, extra || {});
const f = (d) => d.toISOString().slice(0, 10);
function weekly(fromISO, n, amt, skip) {           // n Wochenbeiträge ab fromISO; skip(i) -> Betrag 0 (Ruhezeit)
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.parse(fromISO + 'T00:00:00Z') + i * 7 * 864e5), e = new Date(d.getTime() + 6 * 864e5);
    out.push({ dueDate: f(d), chargeType: 'MEMBERSHIP_CHARGE', description: 'Premium ' + f(d) + ' - ' + f(e), amount: { amount: skip && skip(i) ? 0 : amt }, openAmount: { amount: 0 }, paidPeriodFrom: f(d), paidPeriodTo: f(e) });
  }
  return out;
}

// 1–4 Rhythmus
const w = B.feeOf(raw(12, 'WEEK', 1)), m = B.feeOf(raw(49.9, 'MONTH', 1)), z = B.feeOf(raw(24, 'WEEK', 2)), free = B.feeOf(raw(0, 'WEEK', 1));
ok('1. wöchentlich: 12 € / Woche, 52 je Jahr', w.amount === 12 && w.label === 'wöchentlich' && w.perYear === 52);
ok('2. monatlich: 49,90 € / Monat, 12 je Jahr', m.amount === 49.9 && m.label === 'monatlich' && m.perYear === 12);
ok('3. 14-tägig: Begriff + 26 je Jahr', z.label === '14-tägig' && z.perYear === 26);
ok('4. 0 € -> beitragsfrei', free.free === true && free.amount === 0 && free.label === 'beitragsfrei');
ok('4b. FREE-Typ -> beitragsfrei', B.feeOf({ priceDetails: { paymentFrequency: { type: 'FREE', term: null } } }).free === true);
ok('4c. kein Preis -> null', B.feeOf({ priceDetails: {} }) === null);

// 5–6 Hochrechnung ganzes Jahr / Start mitten im Jahr
const pw = B.projectYear(w, { startDate: '01.02.2021', active: true }, 2026);
ok('5. ganzes Jahr wöchentlich = 12 × 52 = 624 €', pw.full && pw.total === 624 && pw.periods === 52);
ok('5b. ganzes Jahr monatlich = 598,80 €', B.projectYear(m, { startDate: '2020-01-01', active: true }, 2026).total === 598.8);
const pmid = B.projectYear(w, { startDate: '02.03.2026', active: true }, 2026);
ok('6. Start 02.03.: Zeitraum 02.03.–31.12., angefangene Wochen (44 × 12 = 528 €)', !pmid.full && pmid.from === '2026-03-02' && pmid.to === '2026-12-31' && pmid.total === 528);
const pend = B.projectYear(m, { startDate: '01.01.2025', endDate: '30.06.2026', cancelled: true, active: true }, 2026);
ok('6b. gekündigt zum 30.06.: nur bis 30.06., monatlich anteilig', pend.to === '2026-06-30' && pend.total > 290 && pend.total < 300);
ok('6c. ungekündigt: Vertragsende begrenzt nicht (Verlängerung)', B.projectYear(w, { startDate: '01.01.2025', endDate: '30.06.2026', active: true }, 2026).full === true);
ok('6d. Vertrag erst 2027 -> keine Hochrechnung für 2026', B.projectYear(w, { startDate: '01.01.2027' }, 2026) === null);

// 7–9 gezahlte Beiträge
const tx = weekly('2026-03-02', 41, 12).concat([
  { dueDate: '2026-03-02', chargeType: 'STARTER_PACKAGE', description: 'Aktivierungsgebühr', amount: { amount: 39 }, openAmount: { amount: 0 } },
  { dueDate: '2026-05-01', chargeType: 'ADDITIONAL_CHARGE', description: 'Getränk', amount: { amount: 2.5 }, openAmount: { amount: 0 } },
  { dueDate: '2026-06-01', chargeType: 'DUNNING_FEE', description: 'Mahngebühr', amount: { amount: 5 }, openAmount: { amount: 0 } },
]);
const p = B.paidInYear(tx, 2026);
ok('7. nur Beiträge: 41 × 12 = 492 € (ohne Aktivierung, Getränk, Mahngebühr)', p.total === 492 && p.count === 41 && p.from === '2026-03-02');
const tx2 = weekly('2026-01-05', 10, 12);
tx2.push({ dueDate: '2026-01-20', chargeType: 'DEBT_CLAIM_REVERSAL', description: 'Storno für ' + tx2[1].description, amount: { amount: -12 }, openAmount: { amount: 0 } });
tx2[9].openAmount.amount = 12;
const p2 = B.paidInYear(tx2, 2026);
ok('8. Storno und offener Beitrag werden abgezogen (10 × 12 − 12 − 12 = 96 €)', p2.total === 96 && p2.open === 12);
const p3 = B.paidInYear(weekly('2026-01-05', 20, 12, (i) => i >= 4 && i < 8), 2026);
ok('9. Ruhezeit (4 Wochen 0 €) steckt in den Zahlungen: 16 × 12 = 192 €', p3.total === 192 && p3.count === 16);
ok('9b. Jahr ohne Buchungen -> hasCharges false', B.paidInYear(tx, 2025).hasCharges === false && B.paidInYear(null, 2026).ok === false);

// 10–14 Kasten-Daten
const s1 = B.summary({ fee: w, contract: { startDate: '02.03.2026', active: true }, transactions: tx, today: '2026-12-17' });
ok('10. laufendes Jahr: Vertragsbeitrag + gezahlt (bisher) + Hochrechnung anteilig', s1.rows.length === 3 && /12,00 € wöchentlich/.test(s1.rows[0].value) && /Gezahlte Beiträge 2026 \(bisher\)/.test(s1.rows[1].label) && s1.rows[1].value === '492,00 €' && /anteilig/.test(s1.rows[2].label) && /02\.03\.–31\.12\.2026/.test(s1.rows[2].sub));
const s2 = B.summary({ fee: w, contract: { startDate: '01.01.2020', active: true }, transactions: null, today: '2026-12-17' });
ok('11. ohne Zahlungsdaten: „Jahresbeitrag laut Vertrag (12 Monate)“ 624 € + Hinweis Ruhezeiten', s2.rows[1].label === 'Jahresbeitrag laut Vertrag (12 Monate)' && s2.rows[1].value === '624,00 €' && s2.notes.some((n) => /Ruhezeiten/.test(n)));
const s3 = B.summary({ fee: free, contract: { startDate: '12.11.2026', active: true }, transactions: [], today: '2026-12-17' });
ok('12. 0 €: „0,00 € (beitragsfrei)“ und gezahlt 0,00 €, keine Hochrechnung', s3.rows[0].value === '0,00 € (beitragsfrei)' && s3.rows[1].value === '0,00 €' && s3.rows.length === 2);
const tx25 = weekly('2025-01-06', 52, 12);
const s4 = B.summary({ fee: w, contract: { startDate: '01.01.2024', active: true }, transactions: tx25.concat(tx), year: 2025, today: '2026-12-17' });
ok('13. Jahr 2025 gewählt: gezahlte Beiträge 2025 ohne „bisher“, keine Hochrechnung', s4.year === 2025 && s4.rows.length === 2 && s4.rows[1].label === 'Gezahlte Beiträge 2025' && s4.rows[1].value === '624,00 €');
const s5 = B.summary({ fee: w, contract: { startDate: '02.03.2026', active: true }, transactions: tx, year: 2024, today: '2026-12-17' });
ok('14. Jahr ohne Mitgliedschaft: „keine Beitragszahlungen“', /keine Beitragszahlungen/.test(s5.rows[1].sub));
ok('14b. Jahr in der Zukunft -> laufendes Jahr', B.summary({ fee: w, contract: {}, transactions: [], year: 2030, today: '2026-12-17' }).year === 2026);

// 15–16 Jahr aus dem Chat-Text
const now = Date.parse('2026-12-17T12:00:00Z');
ok('15. „Mitgliedschaftsbestätigung für 2025“ -> 2025; „letztes Jahr“ -> 2025; ohne -> null', B.yearFromText('Mitgliedschaftsbestätigung für 2025', now) === 2025 && B.yearFromText('bitte fürs letzte Jahr', now) === 2025 && B.yearFromText('Mitgliedschaftsbestätigung bitte', now) === null);
ok('15b. Jahr außerhalb (2031, 1999) -> null', B.yearFromText('für 2031', now) === null && B.yearFromText('seit 1999', now) === null);
const WD = require('../lib/waDoc');
const dt = WD.detect('Kannst du mir eine Mitgliedschaftsbestätigung für 2025 schicken?', now);
ok('16. waDoc.detect liefert year bei membership', dt && dt.kind === 'membership' && dt.year === 2025);

// 17–18 PDF
const pdf = V.membership({ member: { firstName: 'Max', lastName: 'Mustermann', customerNumber: '1042317' }, contract: { startDate: '02.03.2026', active: true, rateName: 'Premium' }, issued: '2026-12-17', fee: s1 });
const t = text(pdf);
ok('17. PDF: Kasten BEITRAG mit Betrag, Rhythmus, Jahresbetrag, Hinweis – 1 Seite', /BEITRAG/.test(t) && /12,00 . wöchentlich/.test(t) && /492,00/.test(t) && /Ohne Aktivierungsgebühr/.test(t) && pages(pdf) === 1 && /maschinell erstellt/.test(t));
const old = V.membership({ member: { firstName: 'Max', lastName: 'Mustermann' }, contract: { startDate: '02.03.2026', active: true, rateName: 'Premium' }, issued: '2026-12-17' });
ok('18. ohne fee bleibt die alte Bestätigung (Tarif im Feld, kein Kasten)', !/BEITRAG/.test(text(old)) && /TARIF/.test(text(old)) && pages(old) === 1);

// 19 buildDoc holt Zahlungen und legt den Kasten an; Lesefehler blockiert nicht
(async () => {
  const Mstub = { getMember: async () => ({ firstName: 'Max', lastName: 'M', customerNumber: '1' }), getContract: async () => ({ startDate: '01.01.2020', active: true, rateName: 'Premium', fee: w }), accountTransactions: async () => tx25 };
  const r = await WD.buildDoc({ kind: 'membership', memberId: '1', M: Mstub, year: 2025, now: now });
  ok('19. buildDoc: Kasten mit gezahlten Beiträgen 2025, Summary nennt das Jahr', r.ok && /624,00/.test(text(r.pdf)) && /Beiträge 2025/.test(r.summary));
  const r2 = await WD.buildDoc({ kind: 'membership', memberId: '1', M: Object.assign({}, Mstub, { accountTransactions: async () => { throw new Error('x'); } }), now: now });
  ok('19b. Zahlungen nicht lesbar -> Hochrechnung, PDF kommt trotzdem', r2.ok && /Jahresbeitrag laut Vertrag/.test(text(r2.pdf)));
  // 20: Magicline liefert offset als Text – Seiten 50/100/150 müssen alle geholt werden (Live-Fund A-0395)
  const Mem = require('../lib/members'), realFetch = global.fetch, seen = [];
  global.fetch = async (url) => { const off = Number((/offset=(\d+)/.exec(url) || [0, 0])[1]); seen.push(off); const body = { result: weekly('2026-01-05', off < 150 ? 50 : 3, 1), hasNext: off < 150, offset: String(off + 50) }; return { status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } }; };
  try { const all = await Mem.accountTransactions('1'); ok('20. accountTransactions: offset als Text, 4 Seiten = 153 Buchungen', all && all.length === 153 && seen.join(',') === '0,50,100,150'); }
  finally { global.fetch = realFetch; }
  if (!pass) process.exit(1);
  console.log('\nAlle Tests grün.');
})();
