'use strict';
// A-0593 Jahresrückblick: Geräte ohne Krafttest im Jahr zeigen den letzten Wert davor (höchstens 24 Monate) mit Monat, ohne Vergleich.
// Gespeicherte Rückblicke nach der alten Auswertung werden auf /jahr neu berechnet. Nur erfundene Daten, kein Netz.
process.env.MAGICLINE_MODE = 'mock';
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
['TRAININGSTAGE_ABGLEICH', 'RUECKBLICK_JAHR', 'RUECKBLICK_GESUNDHEIT', 'RUECKBLICK_EINWILLIGUNG', 'RUECKBLICK_ANFRAGE_MODUS', 'BERICHT_KEY'].forEach((k) => { delete process.env[k]; });
process.env.MAGICLINE_WEBHOOK_KEY = 'test-schluessel-nur-fuer-tests-0593';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const MR = require('./_memredis').create(); const sp = path.join(ROOT, 'lib/store.js'); require.cache[sp] = { id: sp, filename: sp, loaded: true, exports: MR.store };
global.fetch = async () => { throw new Error('kein Netz im Test'); };
const RB = require('../lib/waRueckblick'), SP = require('../lib/rueckblickSpeicher'), CV = require('../lib/rueckblickCodeVorab'), AN = require('../lib/rueckblickAnfrage');
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const HEUTE = '2026-12-22';
const bio = (geraet, ergebnis, datum) => ({ test: 'Maximalkraft', geraet: 'Biostrength ' + geraet, ergebnis, datum });
const rm = (name, v) => ({ name: '1RM ' + name, wert: v[v.length - 1][1], datum: v[v.length - 1][0], verlauf: v.map((x) => ({ datum: x[0], wert: x[1] })) });
const W = (tests, kraft, rekorde) => ({ tests: { ergebnisse: tests || [] }, koerper: { kategorien: [{ name: 'Kraft', werte: kraft || [] }] }, rekorde: rekorde || [] });
const G = (w, heute) => { const k = RB.gesundheitAus(w, 2026, heute === undefined ? HEUTE : heute).kraft; return k ? k.geraete : null; };
const nur = (g, n) => g.find((x) => x.name === n);

// ── 1) Auswertung ──
let g = G(W([bio('Leg Press', '110 kg', '2025-03-04'), bio('Leg Press', '123,4 kg', '2025-06-10'), bio('Chest Press', '41 kg', '2025-08-01')]));
ok('1 nur ältere Werte: letzter Test je Gerät mit Monat, neueste zuerst', g.length === 2 && g[0].name === 'Brustpresse' && g[0].monat === 'August 2025' && g[1].name === 'Beinpresse' && g[1].bis.kg === 123.4 && g[1].bis.datum === '10.06.2025' && g[1].monat === 'Juni 2025');
ok('1a ältere Werte ohne Differenz, Prozent und ersten Test – auch bei zwei alten Tests', g.every((x) => x.alt === true && x.von === null && x.diff === null && x.prozent === null));
const jahr = W([bio('Low Row', '50 kg', '2026-03-04'), bio('Low Row', '58 kg', '2026-11-18'), bio('Low Row', '30 kg', '2025-11-18')], [rm('Leg Press', [['2025-05-01', '100 kg'], ['2026-03-04', '112 kg'], ['2026-11-18', '138 kg']]), rm('Chest Press', [['2026-11-18', '52 kg']])]);
g = G(jahr);
ok('2 Test im Jahr: alles wie bisher, der alte Wert zählt nicht', g.length === 3 && g.every((x) => !('alt' in x) && !('monat' in x)) && nur(g, 'Beinpresse').von.kg === 112 && nur(g, 'Beinpresse').diff === '+26 kg' && nur(g, 'Beinpresse').prozent === 23 && nur(g, 'Rudern').von.kg === 50 && nur(g, 'Brustpresse').von === null);
g = G(W([bio('Low Row', '50 kg', '2026-03-04'), bio('Leg Press', '110 kg', '2025-06-10')], [rm('Chest Press', [['2024-12-30', '40 kg'], ['2025-02-01', '44 kg']])]));
ok('3 gemischt: erst das Gerät aus dem Jahr, dann die älteren mit Kennzeichnung (auch aus dem Verlauf)', g.map((x) => x.name + (x.alt ? '*' : '')).join() === 'Rudern,Beinpresse*,Brustpresse*' && g[2].bis.kg === 44 && g[2].monat === 'Februar 2025');
ok('4 kein Wert: keine Karte', RB.gesundheitAus(W(), 2026, HEUTE).kraft === null && RB.gesundheitAus(W([bio('Leg Press', '', '2025-06-10'), bio('Leg Press', '0 kg', '2025-06-11'), bio('Leg Press', '12 %', '2025-06-12'), bio('Leg Press', '90 kg', '')]), 2026, HEUTE).kraft === null);
ok('5 genau 24 Monate alt zählt noch, ein Tag älter nicht mehr', G(W([bio('Leg Press', '90 kg', '2024-12-22')])).length === 1 && G(W([bio('Leg Press', '90 kg', '2024-12-21')])) === null);
ok('5a zu alter Wert fällt weg, der jüngere bleibt', G(W([bio('Leg Press', '90 kg', '2023-05-01'), bio('Chest Press', '40 kg', '2025-05-01')])).map((x) => x.name).join() === 'Brustpresse');
ok('5b ohne Stichtag zählt der 31.12. des Jahres; Monatswechsel stimmt', G(W([bio('Leg Press', '90 kg', '2024-12-31')]), null).length === 1 && G(W([bio('Leg Press', '90 kg', '2024-12-30')]), null) === null && G(W([bio('Leg Press', '90 kg', '2025-01-31')]), '2027-01-31').length === 1 && G(W([bio('Leg Press', '90 kg', '2025-01-30')]), '2027-01-31') === null);
ok('5c Test nach dem Rückblick-Jahr zählt nicht', G(W([bio('Leg Press', '90 kg', '2027-01-05')]), '2027-01-06') === null);
ok('6 Datum TT.MM.JJJJ, Umlaut-Monat und Jahreswechsel', G(W([bio('Leg Press', '90 kg', '31.03.2025')]))[0].monat === 'März 2025' && G(W([bio('Leg Press', '90 kg', '2025-12-31')]))[0].monat === 'Dezember 2025' && G(W([bio('Leg Press', '90 kg', '2026-01-01')]))[0].alt === undefined);
const NAMEN = ['Leg Press', 'Chest Press', 'Low Row', 'Vertical Traction', 'Lower Back', 'Leg Extension', 'Leg Curl', 'Shoulder Press', 'Abductor', 'Adductor'];
g = G(W(NAMEN.map((n, i) => bio(n, (50 + i) + ' kg', '2025-' + String(i + 1).padStart(2, '0') + '-10')).concat([bio('Squat', '70 kg', '2026-02-02')])));
ok('7 höchstens 8 Geräte: das aus dem Jahr zuerst, dann die neuesten', g.length === 8 && g[0].name === 'Kniebeuge' && !g[0].alt && g[1].name === 'Adduktoren' && !nur(g, 'Beinpresse'));
ok('8 keine Einstufung und keine Hilfsfelder in den Daten', !/bewertung|gut|richt|ideal|"_d"/i.test(JSON.stringify(RB.gesundheitAus(W([Object.assign(bio('Leg Press', '90 kg', '2025-05-01'), { bewertung: 'Gut' })]), 2026, HEUTE))));

// ── 2) Datenschutz ──
const T = []; for (let i = 1; i <= 9; i++) T.push('2026-0' + i + '-03T06:00:00Z');
const kz = RB.kennzahlen(T, [], 2026), alt = RB.gesundheitAus(W([bio('Leg Press', '123,44 kg', '2025-06-10')]), 2026, HEUTE);
ok('9 mit Einwilligung sichtbar; unter 18 und ohne Einwilligung nichts', RB.bauen(kz, { jahr: 2026, gesundheit: true, g: alt }).kraft.geraete.length === 1 && RB.bauen(kz, { jahr: 2026, gesundheit: false, g: alt }).kraft === null && RB.bauen(kz, { jahr: 2026, minderj: true, gesundheit: true, g: alt }).kraft === null);
const lw = console.log; let log = ''; console.log = console.error = console.warn = (...a) => { log += a.join(' '); }; RB.gesundheitAus(jahr, 2026, HEUTE); RB.gesundheitAus(W([bio('Leg Press', '1', '2025-06-10')]), 2026, HEUTE); console.log = lw;
ok('10 keine Messwerte in Logs', log === '');

// ── 3) Karten (echter Code aus mitglieder.html) ──
const H = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
const C = { S: {}, RB_LENA: '', esc: (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';'), encodeURIComponent, sessionStorage: { getItem: () => null } };
vm.createContext(C); vm.runInContext(H.slice(H.indexOf('  function rbMas('), H.indexOf('  function rueckblickPage()')), C);
const karten = (kraft, o) => C.rbKarten(Object.assign(RB.bauen(kz, { jahr: 2026, gesundheit: true, g: { kraft } }), o));
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let K = karten(alt.kraft), k = K.find((x) => x.id === 'kraft'), t = text(k.h);
ok('11 nur ältere Werte: Kennzeichnung, eine Nachkommastelle mit Komma', /Deine letzten Tests vor 2026/.test(t) && /Für 2026 liegt kein Krafttest vor/.test(t) && /Beinpresse 123,4 kg Letzter Test: Juni 2025/.test(t));
ok('11a ohne Balken, Pfeil, Prozent und Strich-Hinweis; Hinweis auf ärztlichen Rat bleibt', !/rbBalk|→| %|weißer Strich/.test(k.h) && /Kein ärztlicher Rat/.test(t));
k = karten(RB.gesundheitAus(W([bio('Low Row', '50 kg', '2026-03-04'), bio('Low Row', '58 kg', '2026-11-18'), bio('Leg Press', '200 kg', '2025-06-10')]), 2026, HEUTE).kraft).find((x) => x.id === 'kraft'); t = text(k.h);
ok('12 gemischt: Verlauf wie bisher, daneben „Letzter Test“; der alte Wert verändert die Balken nicht', /Erster und letzter Test in 2026/.test(t) && /50 → 58 kg/.test(t) && /\+8 kg \(\+16 %\)/.test(t) && /Letzter Test: Juni 2025/.test(t) && (k.h.match(/rbBalk/g) || []).length === 1 && /width:100\.0%/.test(k.h) && !/liegt kein Krafttest vor/.test(t));
const REK = [{ rekord: 'Beinpresse', wann: '2026-03-01' }, { rekord: 'Rudern', wann: '2026-06-01' }];
const ids = (kr, o) => karten(kr, o).map((x) => x.id).filter((x) => x === 'rekorde' || x === 'kraft').join();
const kr = (tests) => RB.gesundheitAus(W(tests, [], REK), 2026, HEUTE).kraft;
ok('13 Rekorde aus dem Jahr bleiben neben älteren Gerätewerten; mit Test im Jahr wie bisher nur die Gerätekarte', ids(kr([bio('Leg Press', '90 kg', '2025-06-10')])) === 'rekorde,kraft' && ids(kr([bio('Leg Press', '90 kg', '2026-06-10')])) === 'kraft' && ids(kr([])) === 'rekorde');
ok('14 unter 18: keine Kraftkarte, selbst wenn Werte im Datensatz stünden', ids(kr([bio('Leg Press', '90 kg', '2025-06-10')]), { minderj: true }) === '' && ids(null) === '');

// ── 4) Gespeicherte Rückblicke ──
(async () => {
  const NOW = new Date('2026-12-22T12:00:00Z'), MID = 1299005930; let abruf = 0, minderj = false, einw = true;
  RB.D.now = AN.D.now = () => NOW;
  RB.D.M = () => ({ getMember: async () => ({ id: MID, firstName: 'Testa', dateOfBirth: minderj ? '2012-01-01' : '1990-05-05', createdDateTime: '2024-03-10T10:00:00Z' }), checkinHistory: async () => T.map((x) => ({ in: x })) });
  RB.D.mwTage = () => ({ configured: () => false });
  RB.D.mwWerte = () => ({ configured: () => true, werteFor: async () => { abruf++; return { ok: true, found: true, werte: W([bio('Leg Press', '123,4 kg', '2025-06-10')], [], REK) }; } });
  RB.D.privacy = () => ({ currentConsents: async () => (einw ? { wa_ai_health: { granted: true } } : {}) });
  const vorher = Object.assign(RB.bauen(kz, { jahr: 2026, gesundheit: true, g: { kraft: { rekorde: 2, top: 'Rudern', zeit: 'in 2026', geraete: [] } }, jetzt: new Date('2026-12-22T11:00:00Z') }), { werteDa: true });
  await SP.speichern(MID, vorher);
  let a = await CV.aktuell(MID); const s = await SP.lesen(MID);
  ok('15 vor einer Stunde nach alter Auswertung gespeichert: beim nächsten Abruf neu, mit älteren Werten', a.ok && abruf === 1 && s.kraft.geraete.length === 1 && s.kraft.geraete[0].monat === 'Juni 2025' && s.werteStand === RB.WERTE_STAND);
  a = await CV.aktuell(MID); ok('15a danach gilt er als frisch und wird nicht noch einmal berechnet', a.ok && abruf === 1);
  await SP.speichern(MID, RB.ohneWerte(vorher)); a = await CV.aktuell(MID); ok('15b gespeichert ohne Werte: kein unnötiger Neulauf', a.ok && abruf === 1 && !RB.hatWerte(a.rb) && !('werteStand' in RB.ohneWerte(s)));
  einw = false; let r = await RB.erzeugen(MID, {}); ok('16 echte Berechnung ohne Einwilligung: Werte werden nicht abgefragt', r.ok && abruf === 1 && r.rb.kraft === null);
  einw = true; minderj = true; r = await RB.erzeugen(MID, {}); ok('16a echte Berechnung unter 18: Werte werden nicht abgefragt', r.ok && abruf === 1 && r.rb.kraft === null);
  console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-kraft-a0593: alle grün'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e); process.exit(1); });
