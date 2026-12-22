'use strict';
// A-0575: Erklärungs-Tabelle (lib/ptErklaerungen) und Aufbau der Ergebnisseite (lib/ptErgebnisAnsicht). Nur erfundene Werte.
process.env.NODE_ENV = 'test';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const E = require(path.join(ROOT, 'lib/ptErklaerungen.js'));
const { bauen, alterAus } = require(path.join(ROOT, 'lib/ptErgebnisAnsicht.js'));

let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; console.log('FAIL', n, x || ''); } else console.log('ok  ', n); };
const quelltext = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const namen = (text, rx) => { const r = []; let m; while ((m = rx.exec(text))) r.push(m[1]); return r; };

// 1. Jeder Wert, den die Auswertung liefern kann, hat einen Text (Listen direkt aus dem Code, damit ein neuer Wert hier auffällt)
const abschnitt = (rel, start) => { const s = quelltext(rel); const a = s.indexOf(start); return a < 0 ? '' : s.slice(a, s.indexOf('];', a) + 1); };
const keys = namen(abschnitt('lib/ptErgebnisse.js', 'const KOERPER = ['), /key: '([^']+)'/g);
const geraete = namen(abschnitt('lib/waBericht.js', 'const GERAET'), /\/i, '([^']+)'/g).filter((n, i, a) => a.indexOf(n) === i);
ok('1. Listen aus dem Code gelesen', keys.length >= 7 && geraete.length >= 16, keys.length + '/' + geraete.length);
ok('1a. jeder Körperwert hat einen Text', keys.every((k) => E.KOERPER[k]), keys.filter((k) => !E.KOERPER[k]).join());
ok('1b. jedes Gerät hat einen Text', geraete.every((g) => E.KRAFT[g]), geraete.filter((g) => !E.KRAFT[g]).join());
ok('1c. keine Texte ohne Wert', Object.keys(E.KOERPER).every((k) => keys.includes(k)) && Object.keys(E.KRAFT).every((g) => geraete.includes(g)));

// 2. Jeder Eintrag ist vollständig, kurz und belegt
const eintraege = [];
[['koerper', E.KOERPER], ['kraft', E.KRAFT], ['unbekannt', E.UNBEKANNT]].forEach(([art, t]) => Object.keys(t).forEach((k) => eintraege.push([art + '.' + k, t[k]])));
const saetze = (s) => s.split(/[.!?](?:\s|$)/).filter((x) => x.trim()).length;
eintraege.forEach(([n, t]) => {
  ok('2. ' + n + ': Bedeutung und Tipp', typeof t.bedeutung === 'string' && t.bedeutung.length > 30 && typeof t.tipp === 'string' && t.tipp.length > 30);
  ok('2a. ' + n + ': höchstens vier Sätze', saetze(t.bedeutung) <= 4 && saetze(t.tipp) <= 4, saetze(t.bedeutung) + '/' + saetze(t.tipp));
  ok('2b. ' + n + ': Quelle vorhanden', Array.isArray(t.quellen) && t.quellen.length > 0 && t.quellen.every((q) => E.QUELLEN[q]), String(t.quellen));
});
ok('2c. Abschnittstexte: Quellen vorhanden', Object.keys(E.ALLGEMEIN).every((k) => E.ALLGEMEIN[k].quellen.length && E.ALLGEMEIN[k].quellen.every((q) => E.QUELLEN[q])));
const benutzt = eintraege.map((e) => e[1]).concat(Object.values(E.ALLGEMEIN)).reduce((a, t) => a.concat(t.quellen), []);
ok('2d. keine unbenutzte Quelle', Object.keys(E.QUELLEN).every((q) => benutzt.includes(q)), Object.keys(E.QUELLEN).filter((q) => !benutzt.includes(q)).join());

// 3. Keine Bewertung des Menschen, keine Diagnose, kein Heilversprechen
const VERBOTEN = /(du bist (zu|krank|dick|schwach|über|unter)|dein wert ist|zu hoch|zu niedrig|ungenügend|mangelhaft|gefährlich|krankhaft|heilt|heilung|garantiert|verhindert|schützt dich vor|studien zeigen|wissenschaftlich bewiesen)/i;
eintraege.forEach(([n, t]) => { const s = [t.kurz, t.bedeutung, t.tipp].join(' '); ok('3. ' + n + ': sachlich', !VERBOTEN.test(s), (VERBOTEN.exec(s) || [])[0]); });
ok('3a. BMI-Skala: Orientierung, keine ärztliche Beratung', /Orientierung/.test(E.ALLGEMEIN.bmi.erwachsene) && /ärztliche/.test(E.ALLGEMEIN.bmi.erwachsene), E.ALLGEMEIN.bmi.erwachsene);
ok('3b. Körperanalyse: Messwerte, keine Diagnose', /Das sind Messwerte, keine Diagnose/.test(E.ALLGEMEIN.koerper.bedeutung));

// 4. Fassung für die Seite: nur Texte
const S = JSON.stringify(E.fuerSeite());
ok('4. ohne Quellen und Adressen', !/quellen|https?:/.test(S));
ok('4a. Tabelle selbst unverändert', Array.isArray(E.KOERPER.kfa.quellen));
ok('4b. Seite enthält die Texte', require(path.join(ROOT, 'lib/ptErgebnisSeite.js')).includes(E.KOERPER.kfa.bedeutung));

// 5. Aufbau der Seite
const seite = bauen(Object.assign(E.fuerSeite(), { empfehlung: require(path.join(ROOT, 'lib/ptEmpfehlung.js')).TEXTE.unklar }));
const D = '19.12.2026';
const kraft = [{ name: 'Beinpresse', wert: 120, einheit: 'kg', datum: D }, { name: 'Brustpresse', wert: 45.5, einheit: 'kg', datum: D }];
const kw = (key, name, wert, einheit, datum) => ({ key, name, wert, einheit, datum: datum || D });
const koerper = { datum: D, werte: [kw('gewicht', 'Gewicht', 80, 'kg'), kw('kfa', 'Körperfett', 27, '%'), kw('muskel', 'Muskelmasse', 32, 'kg'), kw('visz', 'Viszeralfett', 11, ''), kw('bmi', 'BMI', 23.5, '')] };
const daten = (x) => Object.assign({ v: 2, vorname: 'Anna', hinweis: 'Hinweis', gewichtHinweis: 'Gewichte nur Schätzwerte', kraft, koerper }, x || {});
const balken = (h) => namen(h, /data-b="([^"]+)"/g);

let h = seite(daten(), 36);
ok('5. je Wert eine Karte mit beiden Fragen', (h.match(/<article/g) || []).length === 7 && (h.match(/Was bedeutet das\?/g) || []).length === 7 && (h.match(/Was kannst du tun\?/g) || []).length === 7);
const sprung = namen(h, /href="#([ka]-\d+)"/g);
ok('5a. Übersicht verlinkt jede Karte', sprung.length === 7 && sprung.every((id) => h.includes('<article class="w" id="' + id + '"')));
ok('5b. Zahlen deutsch', h.includes('45,5') && !h.includes('45.5'));
ok('5c. Balken: Kraft zum eigenen Höchstwert, Körper zum eigenen Gewicht', balken(h).join() === '100,37.9,27,40', balken(h).join());
ok('5d. Viszeralfett ohne Skala und Balken', !/class="(sp|sk)"/.test(h.slice(h.indexOf('id="a-3"'), h.indexOf('id="a-4"'))));
ok('5e. keine eigene BMI-Stufe auf der Karte', /class="sk"/.test(h) && !/(dein BMI (ist|liegt)|du hast (Unter|Normal|Über)gewicht)/i.test(h));
ok('5f. Bilder haben einen Vorlesetext', (h.match(/role="img" aria-label="[^"]{10,}"/g) || []).length === 5);

h = seite(daten({ koerper: null }), 36);
ok('6. nur Kraft: kein Körper-Abschnitt', h.includes('Deine Kraft') && !h.includes('Deine Körperanalyse') && !h.includes('Bioimpedanz'));
h = seite(daten({ kraft: [] }), 36);
ok('6a. nur Körper: kein Kraft-Abschnitt', !h.includes('Deine Kraft') && h.includes('Deine Körperanalyse'));
h = seite(daten({ kraft: [kraft[0]], koerper: null }), 36);
ok('6b. ein Gerät: kein Balken, weil der Vergleich fehlt', balken(h).length === 0);
h = seite(daten({ kraft: [], koerper: null }), 36);
ok('6c. ohne Werte: keine leere Übersicht', !h.includes('Auf einen Blick') && h.includes('Wie geht es weiter?'));

h = seite(daten({ kraft: kraft.concat({ name: 'Hip Thrust', wert: 80, einheit: 'kg', datum: D }) }), 36);
ok('7. unbekanntes Gerät: sicherer Text', h.includes('Hip Thrust') && h.includes(E.UNBEKANNT.kraft.bedeutung));
h = seite(daten({ kraft: [{ name: 'constructor', wert: 1, einheit: 'kg', datum: D }], koerper: { datum: D, werte: [kw('toString', 'Neu', 1, '')] } }), 36);
ok('7a. Namen aus JavaScript greifen nicht in die Tabelle', h.includes(E.UNBEKANNT.kraft.bedeutung) && h.includes(E.UNBEKANNT.koerper.bedeutung) && !h.includes('undefined'));
h = seite(daten({ hinweis: '<img src=x>', kraft: [{ name: '<script>x</script>', wert: '<b>1</b>', einheit: '"><i>', datum: '<u>' }] }), 36);
ok('7b. fremder Text wird entschärft', !/<script>|<b>1<|<img|<u>|"><i>/.test(h) && h.includes('&lt;script&gt;'));

const bmi = (alter) => seite(daten({ kraft: [] }), alter);
ok('8. unter 18: keine Skala, nur der Hinweis', !/class="sk"/.test(bmi(17)) && bmi(17).includes(E.ALLGEMEIN.bmi.jugend));
ok('8a. ab 18: Skala', /class="sk"/.test(bmi(18)) && !bmi(18).includes(E.ALLGEMEIN.bmi.jugend));
ok('8b. Alter unbekannt: nichts', !/class="sk"/.test(bmi(null)) && !bmi(null).includes(E.ALLGEMEIN.bmi.jugend));
const alt = { datum: D, werte: [kw('gewicht', 'Gewicht', 80, 'kg', '01.06.2026'), kw('muskel', 'Muskelmasse', 32, 'kg')] };
ok('8c. Gewicht von einem anderen Tag: kein Anteil ausgerechnet', balken(seite(daten({ kraft: [], koerper: alt }), 36)).length === 0);
ok('8d. abweichender Messtag steht dabei', seite(daten({ kraft: [], koerper: alt }), 36).includes('Gemessen am 01.06.2026'));

// 9. Alter
const heute = new Date(2026, 11, 22);
ok('9. Geburtstag heute zählt', alterAus('2008-12-22', heute) === 18 && alterAus('2008-12-23', heute) === 17);
ok('9a. deutsche Schreibweise', alterAus('1.1.1990', heute) === 36);
ok('9b. unklar oder unmöglich → null', [null, '', '1990', '32-1', '2030-01-01', '1850-01-01'].every((x) => alterAus(x, heute) === null));

if (fehler) { console.log(fehler + ' Fehler'); process.exit(1); }
console.log('alle ok');
