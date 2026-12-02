'use strict';
// A-0231: Mitgliedschaftsbestätigung unterscheidet Beitrag pro Woche / pro Monat.
// Backend: Zahlweise-Erkennung (lib/members.js). Frontend: Beitrag-Logik + PDF-Felder aus team-backend.html
// (Funktionen werden per vm herausgeschnitten, jsPDF wird durch einen Recorder ersetzt).

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const M = require(path.resolve(ROOT, 'lib/members.js'));

function grab(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('Funktion fehlt: ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  throw new Error('Klammern: ' + name);
}

function run() {
  let pass = true;
  const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  // ── Backend ──
  const b = M.beitragFromPrice;
  ok('1. MONTH 22 -> 22 / MONTH', JSON.stringify(b(22, 'MONTH')) === '{"amount":22,"interval":"MONTH"}');
  ok('2. WEEK 9,90 -> 9,9 / WEEK', JSON.stringify(b(9.9, 'WEEK')) === '{"amount":9.9,"interval":"WEEK"}');
  ok('3. unbekannte Einheit -> interval null, Betrag bleibt', JSON.stringify(b(22, 'FOO')) === '{"amount":22,"interval":null}');
  ok('4. leere Einheit -> interval null', b(22, null).interval === null);
  ok('5. 0/ungültig -> null', b(0, 'MONTH') === null && b('x', 'WEEK') === null);
  ok('6. YEAR 240 -> 20 / MONTH', JSON.stringify(b(240, 'YEAR')) === '{"amount":20,"interval":"MONTH"}');
  ok('7. QUARTER 60 -> 20 / MONTH', JSON.stringify(b(60, 'QUARTER')) === '{"amount":20,"interval":"MONTH"}');
  ok('8. DAY 2 -> 14 / WEEK', JSON.stringify(b(2, 'DAY')) === '{"amount":14,"interval":"WEEK"}');
  ok('9. normalizeInterval Varianten', M.normalizeInterval('monthly') === 'MONTH' && M.normalizeInterval('Woche') === 'WEEK'
    && M.normalizeInterval('half-year') === 'HALF_YEAR' && M.normalizeInterval('') === null && M.normalizeInterval('x') === null);

  // ── Frontend ──
  const html = fs.readFileSync(path.resolve(ROOT, 'team-backend.html'), 'utf8');
  const code = ['esc', 'parseEuro', 'money', 'ci2', 'ciDate', 'ciToday', 'mbBeitrag', 'membershipBlock', 'buildMembershipPdf']
    .map((n) => grab(html, n)).join('\n');
  function mk(S) {
    const texts = [];
    const doc = new Proxy({}, { get: (_, k) => k === 'text' ? (t) => { texts.push([].concat(t).join(' ')); }
      : k === 'getTextWidth' ? () => 10 : k === 'splitTextToSize' ? (t) => [t] : () => {} });
    const ctx = { S, TEAL: '#0e6072', texts, window: { jspdf: { jsPDF: function () { return doc; } } },
      ciLogoImg() {}, accWrap: (id, t, body) => body };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
  }
  const pdfTexts = (S, p) => { const x = mk(S); x.buildMembershipPdf(p); return x.texts.join(' | '); };
  const P = (beitrag) => ({ id: 1, name: 'Test Person', nr: 'M-1', contract: { startDate: '01.11.2017', active: true, rateName: 'Flex', beitrag } });

  let t = pdfTexts({}, P({ amount: 22, interval: 'MONTH' }));
  ok('10. PDF Monat: Beitrag pro Monat 22,00 + Gesamt 12 Monate 264,00',
    /BEITRAG PRO MONAT/.test(t.toUpperCase()) && /22,00 €/.test(t) && /GESAMT 12 MONATE \(1 JAHR\)/.test(t.toUpperCase()) && /264,00 €/.test(t) && !/pro Woche/i.test(t));
  t = pdfTexts({}, P({ amount: 9.9, interval: 'WEEK' }));
  ok('11. PDF Woche: Beitrag pro Woche 9,90 + Gesamt 52 Wochen 514,80',
    /BEITRAG PRO WOCHE/.test(t.toUpperCase()) && /9,90 €/.test(t) && /GESAMT 52 WOCHEN \(1 JAHR\)/.test(t.toUpperCase()) && /514,80 €/.test(t));
  t = pdfTexts({}, P({ amount: 22, interval: null }));
  ok('12. PDF unbekannte Zahlweise: kein Beitrag (keine stille Annahme)', !/BEITRAG/.test(t.toUpperCase()) && !/GESAMT/.test(t.toUpperCase()));
  t = pdfTexts({ mbAmount: '30', mbInterval: 'MONTH' }, P({ amount: 22, interval: 'WEEK' }));
  ok('13. manuelle Eingabe hat Vorrang (30 pro Monat, Gesamt 360)', /30,00 €/.test(t) && /360,00 €/.test(t) && /BEITRAG PRO MONAT/.test(t.toUpperCase()));
  t = pdfTexts({ mbInterval: 'MONTH' }, P({ amount: 22, interval: null }));
  ok('14. unbekannt + Auswahl Monat -> 22 pro Monat', /BEITRAG PRO MONAT/.test(t.toUpperCase()) && /264,00 €/.test(t));
  t = pdfTexts({ mbAmount: '12,5' }, { id: 1, name: 'X', nr: '1', contract: { startDate: '01.01.2020', active: true } });
  ok('15. ohne Vertragspreis, Betrag manuell aber keine Zahlweise -> kein Beitrag', !/BEITRAG/.test(t.toUpperCase()));

  let h = mk({}).membershipBlock(P({ amount: 22, interval: 'MONTH' }));
  ok('16. Block Monat: Wert 22,00 + Hinweis 12 Monate, kein Warnhinweis', /value="22,00"/.test(h) && /Gesamt 12 Monate/.test(h) && !/nicht erkannt/.test(h));
  h = mk({}).membershipBlock(P({ amount: 22, interval: null }));
  ok('17. Block unbekannt: deutlicher Hinweis "Zahlweise nicht erkannt"', /Zahlweise nicht erkannt/.test(h));
  h = mk({}).membershipBlock(P(null));
  ok('18. Block ohne Vertragspreis: Hinweis Kein Vertragspreis', /Kein Vertragspreis/.test(h) && /nicht erkannt/.test(h));
  ok('19. Umschalter vorhanden (pro Woche | pro Monat)', /data-mbinterval="WEEK"/.test(h) && /data-mbinterval="MONTH"/.test(h));

  // Mitgliedswechsel setzt Betrag + Zahlweise zurück
  ok('20. Wechsel des Mitglieds setzt mbAmount/mbInterval zurück', /S\.mbAmount=null;\s*S\.mbInterval=null;/.test(html) && !/mbWeekly/.test(html));

  console.log(pass ? 'MEMBERSHIP-BEITRAG PASS' : 'MEMBERSHIP-BEITRAG FAIL');
  process.exit(pass ? 0 : 1);
}
run();
