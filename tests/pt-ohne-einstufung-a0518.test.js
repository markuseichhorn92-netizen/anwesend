'use strict';
// A-0518 Teil A: der Report zeigt NIE eine Technogym-Einstufung („Gut“, „Ungenügend“ …) und keine Richtbereich-Wertung – weder in der Seite noch in WhatsApp/E-Mail-Text noch in den Seiten-Daten.
process.env.NODE_ENV = 'test';
const PT = require('../lib/ptErgebnisse');
const SEITE = require('../lib/ptErgebnisSeite');
let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; console.log('FAIL', n, x || ''); } else console.log('ok  ', n); };

const kraft = [
  { name: '1RM Leg Press', einheit: 'kg', bewertung: 'Ungenügend', bis: { wert: 117, datum: '19.12.2026' } },
  { name: '1RM Low Row', einheit: 'kg', bewertung: 'Gut', bis: { wert: 40, datum: '19.12.2026' } },
];
const koerper = { datum: '19.12.2026', werte: [{ key: 'kfa', name: 'Körperfett', wert: 22.5, einheit: '%', datum: '19.12.2026', richt: [10, 20], lage: 'ueber' }] };
const WERTUNG = /Ungen[üu]gend|\(Gut\)|Technogym:|Richtbereich|unter dem|über dem/i;

const t = PT.nachricht({ vorname: 'Test', kraft, koerper, url: 'https://x.test/e/abc' });
ok('1 Nachricht: Werte da, keine Einstufung', /117 kg/.test(t) && /40 kg/.test(t) && !WERTUNG.test(t), t);
const d = PT.seitenDaten({ vorname: 'Test', kraft, koerper, termin: '2026-12-19' });
ok('2 Seiten-Daten: kein Feld „bewertung“, Kraftwerte erhalten', d.kraft.length === 2 && d.kraft.every((k) => !('bewertung' in k)) && d.kraft[0].wert === 117, JSON.stringify(d.kraft));
ok('3 Seite: Technogym-Einstufung, Richtbereich-Skala und Schild-Stil entfernt', !/bewertung|Technogym:|Richtbereich|gauge|LAGE/.test(SEITE));
ok('4 Seite: Balken-Text stimmt (zeigt nur Verhältnis) und Balken bleiben', /nur, wie deine Geräte zueinander stehen/.test(SEITE) && /data-b=/.test(SEITE) && /class="sp"/.test(SEITE));
ok('5 Körperanalyse: nur Werte + „keine Diagnose“', /Das sind Messwerte, keine Diagnose/.test(SEITE));

// Seite im „Browser“-Skript auswerten: alte Links (mit bewertung/lage in den Daten) zeigen trotzdem nichts davon an
const script = SEITE.match(/<script>([\s\S]*?)<\/script>/)[1];
ok('6 Seiten-Skript ist gültig', (() => { try { new Function(script); return true; } catch (e) { return false; } })());
const koer = PT.koerperFuerTermin({ koerper: { kategorien: [{ werte: [{ name: '% Fettmasse', wert: '22,5 %', datum: '19.12.2026', idealbereich: '10 - 20', bewertung: 'Zu hoch' }] }] } }, '2026-12-19');
ok('7 Körperanalyse aus MyWellness: Wert da, aber ohne Richtbereich/Lage/Bewertung', koer && koer.werte[0].wert === 22.5 && !('richt' in koer.werte[0]) && !('lage' in koer.werte[0]) && !('bewertung' in koer.werte[0]), JSON.stringify(koer));
const kr = PT.kraftFuerTermin({ tests: { ergebnisse: [{ test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '117 kg', datum: '19.12.2026', bewertung: 'Ungenügend' }] } }, '2026-12-19');
const t2 = PT.nachricht({ vorname: 'T', kraft: kr, url: 'https://x.test/e/abc' });
ok('8 End-zu-Ende aus MyWellness-Rohdaten: Nachricht ohne Einstufung', kr.length === 1 && /117 kg/.test(t2) && !WERTUNG.test(t2), t2);
const iso = PT.seitenDaten({ vorname: 'T', kraft: [{ name: 'x', einheit: 'kg', bis: { wert: 50, datum: '2026-12-19' } }] });
const iso2 = PT.nachricht({ vorname: 'T', kraft: [{ name: 'x', einheit: 'kg', bis: { wert: 50, datum: '2026-12-19' } }], url: 'https://x.test/e/abc' });
ok('9 Messdatum aus MyWellness (JJJJ-MM-TT) erscheint als 19.12.2026 auf Seite und in der Nachricht', iso.kraft[0].datum === '19.12.2026' && /am 19\.12\.2026/.test(iso2) && !/2026-12-19/.test(iso2), iso2);
if (fehler) { console.log(fehler + ' Fehler'); process.exit(1); }
console.log('alle ok');
