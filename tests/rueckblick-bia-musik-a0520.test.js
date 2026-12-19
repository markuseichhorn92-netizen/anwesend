'use strict';
// A-0520 Jahresrückblick: Körperanalyse (Verlauf) + Kraftwerte je Gerät + Musik. Nur erfundene Daten, kein Netz.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const RB = require(path.join(ROOT, 'lib/waRueckblick.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const mk = (name, v) => ({ name, wert: v[v.length - 1][1], datum: v[v.length - 1][0], bewertung: 'Ungenügend', idealbereich: '10 – 20', verlauf: v.map((x) => ({ datum: x[0], wert: x[1] })) });
const W = { koerper: { kategorien: [{ name: 'Körperzusammensetzung', werte: [
  mk('Gewicht', [['2026-02-10', '84,2 kg'], ['2026-06-01', '82,0 kg'], ['2026-11-17', '79,8 kg']]),
  mk('Körperfettanteil', [['2026-02-10', '27,8 %'], ['2026-11-17', '23,9 %']]),
  mk('Skelettmuskelmasse (SMM)', [['10.02.2026', '33,1 kg'], ['17.11.2026', '35,2 kg']]),
  mk('Viszeralfett', [['2025-11-17', '9']]),
  mk('1RM Leg Press', [['2025-05-01', '100 kg'], ['2026-03-04', '112 kg'], ['2026-11-18', '138 kg']]), mk('1RM Chest Press', [['2026-11-18', '52 kg']]) ] }],
  }, tests: { ergebnisse: [{ test: 'Maximalkraft', geraet: 'Biostrength Low Row', ergebnis: '50 kg', datum: '2026-03-04', bewertung: 'Gut' }, { test: 'Maximalkraft', geraet: 'Biostrength Low Row', ergebnis: '58 kg', datum: '2026-11-18', bewertung: 'Gut' }] } };
const g = RB.gesundheitAus(W, 2026, '2026-12-19');
const K = g.koerper, R = (n) => K && K.reihen.find((r) => r.name === n);
ok('1 Körper: Gewicht mit erster/letzter Messung + Datum + Verlauf', R('Gewicht') && R('Gewicht').von.datum === '10.02.2026' && R('Gewicht').bis.datum === '17.11.2026' && R('Gewicht').diff === '−4,4 kg' && R('Gewicht').punkte.length === 3);
ok('1a Körperfett/Muskelmasse (auch Datum TT.MM.JJJJ) im Verlauf; Zahl der Messungen = verschiedene Tage', R('Körperfett').diff === '−3,9 %' && R('Muskelmasse').diff === '+2,1 kg' && K.messungen === 3 && K.vonDatum === '10.02.2026' && K.bisDatum === '17.11.2026');
ok('1b Wert nur aus 2025 (1 Messung im Jahr) → Abschnitt nicht erfunden', !R('Bauchfett (Stufe)'));
const Kr = g.kraft && g.kraft.geraete;
ok('2 Kraft je Gerät: erster/letzter Test IM Jahr (Alt-Wert 2025 zählt nicht), diff + Prozent + Datum', Kr && Kr.find((x) => x.name === 'Beinpresse').von.kg === 112 && Kr.find((x) => x.name === 'Beinpresse').bis.kg === 138 && Kr.find((x) => x.name === 'Beinpresse').diff === '+26 kg' && Kr.find((x) => x.name === 'Beinpresse').prozent === 23);
ok('2a Einzeltest: nur letzter Wert, kein Vergleich; Biostrength aus Tests-Liste wird gelesen', Kr.find((x) => x.name === 'Brustpresse').von === null && Kr.find((x) => x.name === 'Brustpresse').diff === null && Kr.find((x) => x.name === 'Rudern').diff === '+8 kg');
const json = JSON.stringify(g);
ok('3 KEINE Einstufung in den Rückblick-Daten (Bewertung/Ungenügend/Gut/Richtbereich/Ideal)', !/bewertung|ungen[üu]gend|\bgut\b|richt|ideal|ampel|baustelle/i.test(json));
ok('3a Ohne Werte: nichts erfunden (null)', RB.gesundheitAus(null, 2026).koerper === null && RB.gesundheitAus({}, 2026).kraft === null && RB.gesundheitAus({ koerper: { kategorien: [] }, tests: { ergebnisse: [] } }, 2026).kraft === null);
const kz = RB.kennzahlen(['2026-03-03T06:00:00Z', '2026-03-10T06:00:00Z', '2026-03-17T06:00:00Z', '2026-04-07T06:00:00Z', '2026-05-12T06:00:00Z', '2026-06-02T06:00:00Z', '2026-09-08T06:00:00Z'], [], 2026);
const voll = RB.bauen(kz, { jahr: 2026, vorname: 'Anna', rang: 10, mwOk: true, gesundheit: true, g });
ok('4 Erwachsene mit Einwilligung: Körper + Kraft im Rückblick', !!voll.koerper && !!voll.kraft);
ok('4a Ohne Einwilligung / unter 18: weder Körper noch Kraft', RB.bauen(kz, { jahr: 2026, gesundheit: false, g }).koerper === null && RB.bauen(kz, { jahr: 2026, gesundheit: false, g }).kraft === null && RB.bauen(kz, { jahr: 2026, minderj: true, gesundheit: true, g }).kraft === null);
const lw = console.log; let log = ''; console.log = (...a) => { log += a.join(' '); }; console.error = console.log; RB.gesundheitAus(W, 2026, '2026-12-19'); RB.bauen(kz, { jahr: 2026, gesundheit: true, g }); console.log = lw;
ok('5 Keine Messwerte in Logs', log === '');
// Seite + Musik
const H = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
const rb = H.slice(H.indexOf('A-0520: Körperanalyse und Kraftwerte'), H.indexOf('function rbKarten'));
ok('6 Karten ohne Einstufungs-Wörter im Code (nur Werte, Balken, Verlauf)', !/bewertung|ampel|richtbereich|ungen[üu]gend|baustelle|Technogym/i.test(rb.replace(/[Kk]eine Bewertung/g, '')));
ok('6a Hinweis „keine Bewertung, kein ärztlicher Rat“ auf beiden Karten', (rb.match(/ärztlicher Rat/g) || []).length === 2);
const mu = H.slice(H.indexOf('A-0520: leise Hintergrundmusik'), H.indexOf('function rbMount'));
ok('7 Musik: kein autoplay-Attribut, play() nur nach Tipp (Knopf/pointerdown)', !/autoplay/i.test(mu) && /addEventListener\('click'/.test(mu) && /addEventListener\('pointerdown'/.test(mu));
ok('7a Standard aus; Wahl wird gemerkt; bei „Bewegung reduzieren“ kein Auto-Wiederaufnehmen', /Ton aus/.test(mu) && /localStorage/.test(mu) && /rbTonMerk\(\)&&!reduce/.test(mu));
ok('7b Pausiert bei Tab-Wechsel/Wegwischen; Fehler → Knopf weg (ohne Ton weiter)', /visibilitychange/.test(mu) && /pagehide/.test(mu) && /addEventListener\('error'/.test(mu) && /style\.display='none'/.test(mu));
ok('7c Knopf mit aria-pressed + Beschriftung, 44 px', /aria-pressed/.test(mu) && /aria-label="Musik/.test(mu) && /min-width:44px;height:44px/.test(H));
const mp3 = path.join(ROOT, 'assets/rueckblick-musik.mp3'), st = fs.statSync(mp3), b = fs.readFileSync(mp3).subarray(0, 3);
ok('8 Musikdatei: ≤ 1,5 MB, MP3-Kopf', st.size <= 1500000 && st.size > 100000 && (b.toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)));
ok('8a Lizenz-Datei vorhanden (Eigenkomposition, keine Namensnennung)', /Eigenkomposition/.test(fs.readFileSync(path.join(ROOT, 'assets/rueckblick-musik-LIZENZ.md'), 'utf8')) && fs.existsSync(path.join(ROOT, 'assets/rueckblick-musik-komponieren.py')));
console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-bia-musik-a0520: alle grün'); process.exit(fail ? 1 : 0);
