'use strict';
// A-0577: Einschätzung der Ergebnisse (lib/ptEinschaetzung), ihre Anzeige und der Weg über die Schnittstelle. Nur erfundene Werte, kein Netz.
process.env.NODE_ENV = 'test'; process.env.WA_PT_ERGEBNISSE = '1'; process.env.BERICHT_KEY = 'test-schluessel-0123456789abcdef'; process.env.ML_API_KEY = 'nicht-echt';
delete process.env.VERCEL_ENV;
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const R = require('./_memredis').create();
inject('lib/store.js', R.store);
let MAGICLINE = async () => ({ gender: 'FEMALE' }); let ABFRAGEN = 0;
inject('lib/members.js', { getMember: (id) => { ABFRAGEN++; return MAGICLINE(id); } });

const E = require(path.join(ROOT, 'lib/ptEinschaetzung.js'));
const T = require(path.join(ROOT, 'lib/ptErklaerungen.js'));
const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js'));
const { bauen } = require(path.join(ROOT, 'lib/ptErgebnisAnsicht.js'));
const TEXTE = Object.assign(T.fuerSeite(), { empfehlung: require(path.join(ROOT, 'lib/ptEmpfehlung.js')).TEXTE.unklar });
const { ergebnisMail } = require(path.join(ROOT, 'lib/ptErgebnisMail.js'));

let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; console.log('FAIL', n, x === undefined ? '' : x); } else console.log('ok  ', n); };
const D = '19.12.2026';
const NAME = { gewicht: 'Gewicht', kfa: 'Körperfett', muskel: 'Muskelmasse', wasser: 'Körperwasser', visz: 'Viszeralfett', grundumsatz: 'Grundumsatz', bmi: 'BMI' };
const w = (key, wert, einheit, mehr) => Object.assign({ key, name: NAME[key], wert, einheit: einheit || '', datum: D }, mehr || {});
const k = (name, wert, mehr) => Object.assign({ name, wert, einheit: 'kg', datum: D }, mehr || {});
const lauf = (kraft, werte, alter, geschlecht, vorname) => E.einschaetzen({ vorname: vorname === undefined ? 'Anna' : vorname, kraft, koerper: werte.length ? { datum: D, werte } : null }, { alter, geschlecht });
const eins = (wert, alter, g, dazu) => lauf([], [wert].concat(dazu || []), alter, g).koerper[0];
const stufe = (...a) => eins(...a).stufe;
const reihe = (n, faelle, f) => faelle.forEach(([x, soll]) => { const ist = f(x); ok(n + ' ' + x + ' → ' + soll, ist === soll, ist); });

// 1. Grenzwerte: genau auf der Grenze, knapp darunter, Rundung wie auf der Seite (zwei Nachkommastellen)
reihe('1. BMI', [[18.49, 'darunter'], [18.5, 'gut'], [24.99, 'gut'], [24.994, 'gut'], [24.996, 'darueber'], [25, 'darueber'], [29.99, 'darueber'], [30, 'feld'], ['23.5', 'gut']], (x) => stufe(w('bmi', x), 36, 'w'));
reihe('1a. Körperfett Frau 20–39', [[20.99, 'darunter'], [21, 'gut'], [32.99, 'gut'], [33, 'darueber'], [38.99, 'darueber'], [39, 'feld']], (x) => stufe(w('kfa', x, '%'), 20, 'w'));
reihe('1b. Körperfett Mann ab 60', [[12.9, 'darunter'], [13, 'gut'], [25, 'darueber'], [30, 'feld']], (x) => stufe(w('kfa', x, '%'), 88, 'm'));
reihe('1c. Altersgruppe wechselt mit dem Geburtstag (Mann, 21 %)', [[39, 'darueber'], [40, 'gut'], [59, 'gut'], [60, 'gut']], (a) => stufe(w('kfa', 21, '%'), a, 'm'));
reihe('1d. Viszeralfett', [[1, 'gut'], [9.99, 'gut'], [10, 'ohne'], [12.99, 'ohne'], [13, 'feld'], [59, 'feld']], (x) => stufe(w('visz', x), 36, null));
reihe('1e. Viszeralfett als Fläche', [[99.9, 'gut'], [100, 'feld']], (x) => stufe(w('visz', x, 'cm²'), 36, null));
reihe('1f. Körperwasser Frau', [[44.9, 'darunter'], [45, 'gut'], [60, 'gut'], [60.1, 'darueber']], (x) => stufe(w('wasser', x, '%'), 36, 'w'));
reihe('1g. Körperwasser Mann', [[49.9, 'darunter'], [50, 'gut'], [65, 'gut'], [65.1, 'darueber']], (x) => stufe(w('wasser', x, '%'), 36, 'm'));
reihe('1h. Körperwasser ohne Geschlecht: allgemeiner Bereich', [[45, 'gut'], [65, 'gut'], [44, 'darunter'], [66, 'darueber']], (x) => stufe(w('wasser', x, '%'), 36, null));
const smm = (kg, g) => stufe(w('muskel', kg, 'kg', { art: 'skelett' }), 36, g, [w('gewicht', 100, 'kg')]);
reihe('1i. Skelettmuskeln Mann (Gewicht 100 kg, ganze Prozent)', [[34.4, 'feld'], [34.5, 'gut'], [41.4, 'gut'], [41.5, 'sehrgut']], (x) => smm(x, 'm'));
reihe('1j. Skelettmuskeln Frau', [[27.4, 'feld'], [27.5, 'gut'], [34.4, 'gut'], [34.5, 'sehrgut']], (x) => smm(x, 'w'));

// 2. Fehlt etwas oder ist es nicht plausibel: keine Note, nie raten
[null, undefined, '', 'abc', NaN, Infinity, true, 0, -5, 95, 1e9].forEach((x) => ['bmi', 'kfa', 'visz', 'wasser', 'muskel'].forEach((key) => {
  const n = eins(w(key, x, { bmi: '', visz: '' }[key] === undefined ? '%' : '', { art: 'skelett' }), 36, 'w');
  ok('2. ' + key + ' = ' + String(x) + ': ohne Note, ohne Skala', n.stufe === 'ohne' && !n.skala && n.satz.length > 20, JSON.stringify(n));
}));
ok('2a. ohne Geschlecht keine Note für Körperfett und Muskeln', stufe(w('kfa', 25, '%'), 36, null) === 'ohne' && smm(35, null) === 'ohne');
ok('2b. unbekanntes Geschlecht wird nicht geraten', ['UNISEX', '', null, undefined, 'x', {}].every((g) => E.geschlechtAus(g) === null) && E.geschlechtAus('MALE') === 'm' && E.geschlechtAus('female') === 'w');
ok('2c. ohne Alter keine Körpernote', ['bmi', 'visz', 'wasser'].every((key) => stufe(w(key, key === 'bmi' ? 22 : key === 'visz' ? 5 : 55, key === 'wasser' ? '%' : ''), null, 'w') === 'ohne'));
ok('2d. unter 18 keine Körpernote, mit 18 schon', stufe(w('bmi', 22), 17, 'w') === 'ohne' && /Unter 18/.test(eins(w('bmi', 22), 17, 'w').satz) && stufe(w('bmi', 22), 18, 'w') === 'gut');
ok('2e. Körperfett mit 18 und 19: Quelle nennt keinen Bereich', [18, 19].every((a) => stufe(w('kfa', 25, '%'), a, 'w') === 'ohne' && /dein Alter/.test(eins(w('kfa', 25, '%'), a, 'w').satz)));
ok('2f. „Muskelmasse“ ohne Skelett-Zusatz: keine Note', stufe(w('muskel', 35, 'kg'), 36, 'w', [w('gewicht', 100, 'kg')]) === 'ohne');
ok('2g. kg ohne Gewicht oder mit Gewicht von einem anderen Tag: keine Note', stufe(w('muskel', 25, 'kg', { art: 'skelett' }), 36, 'w') === 'ohne' && stufe(w('muskel', 25, 'kg', { art: 'skelett' }), 36, 'w', [w('gewicht', 70, 'kg', { datum: '01.06.2026' })]) === 'ohne' && stufe(w('wasser', 35, 'l'), 36, 'w') === 'ohne');
ok('2h. unplausibles Gewicht zählt nicht', stufe(w('muskel', 25, 'kg', { art: 'skelett' }), 36, 'w', [w('gewicht', 7, 'kg')]) === 'ohne');
ok('2i. Gewicht und Grundumsatz bekommen nie eine Note', [50, 90, 250].every((x) => stufe(w('gewicht', x, 'kg'), 36, 'w') === 'ohne' && stufe(w('grundumsatz', x * 20, 'kcal'), 36, 'w') === 'ohne'));
ok('2j. unbekannter Wert: keine Einschätzung', eins({ key: 'toString', name: 'Neu', wert: 1, einheit: '', datum: D }, 36, 'w') === null);
ok('2k. ohne Werte gar nichts', E.einschaetzen({ kraft: [], koerper: null }, {}) === null && E.einschaetzen(null, null) === null);

// 3. Zusammenhang: hoher BMI bei Körperfett im Bereich ist kein Entwicklungsfeld
let r = lauf([], [w('kfa', 15, '%'), w('bmi', 31)], 30, 'm');
ok('3. BMI 31 mit Körperfett im Bereich: Hinweis auf Muskeln, kein Feld', /Muskeln/.test(r.koerper[1].satz) && r.koerper[1].stufe !== 'feld' && !/Luft nach oben/.test(r.gesamt.saetze.join(' ')), JSON.stringify(r.gesamt));

// 4. Kraft: nur eigene Werte im Vergleich, keine Norm
r = lauf([k('Beinpresse', 120), k('Brustpresse', 45), k('Rudern', 30), k('Latzug', 40)], [w('gewicht', 100, 'kg')], 36, 'w');
ok('4. genau zwei Drittel gilt als ausgeglichen', r.kraft.map((n) => n.stufe).join() === 'spitze,ausgeglichen,ausgeglichen,start', r.kraft.map((n) => n.stufe).join());
ok('4a. über dem Körpergewicht nur, wo es stimmt', /Körpergewicht/.test(r.kraft[0].satz) && !/Körpergewicht/.test(r.kraft[1].satz));
r = lauf([k('Beinpresse', 100), k('Brustpresse', 45), k('Rudern', 29.9)], [w('gewicht', 100, 'kg')], 36, 'w');
ok('4b. darunter ist der kleinere Wert ausbaufähig', r.kraft.map((n) => n.stufe).join() === 'spitze,start,feld' && /an der Brustpresse/.test(r.kraft[2].satz) && /Rudergerät/.test(r.gesamt.saetze.join(' ')));
ok('4c. gleich viel wie das Körpergewicht ist nicht mehr', !/mehr als dein eigenes/.test(r.kraft[0].satz + r.gesamt.saetze.join(' ')));
r = lauf([k('Rudern', 60), k('Brustpresse', 30)], [], 36, 'w');
ok('4d. andersherum auch', r.kraft[1].stufe === 'feld' && /beim Rudern/.test(r.kraft[1].satz) && /Brustpresse/.test(r.gesamt.schritt));
ok('4e. nur ein Gerät: Startwert', lauf([k('Beinpresse', 80)], [], 36, 'w').kraft[0].stufe === 'start');
ok('4f. unplausible Kraft: keine Note, kein Vergleich', lauf([k('Brustpresse', 0), k('Rudern', 40), k('Beinpresse', 9000)], [], 36, 'w').kraft.map((n) => n.stufe).join() === 'ohne,start,ohne');
ok('4g. verschiedene Messtage: kein Vergleich', !/ausgeglichen|feld/.test(lauf([k('Brustpresse', 50), k('Rudern', 20, { datum: '01.06.2026' })], [], 36, 'w').kraft.map((n) => n.stufe).join()));
ok('4h. Geräte des Vergleichs gibt es wirklich', E.BEREICHE.kraft.paar.every((n) => T.KRAFT[n] && E.GESAMT.felder[n] && E.GESAMT.schritt[n]));

// 5. Gesamtbild
const K = [k('Beinpresse', 120), k('Brustpresse', 45), k('Rudern', 50)];
const FAELLE = {
  sehrgut: lauf(K, [w('gewicht', 62, 'kg'), w('kfa', 24, '%'), w('muskel', 22.4, 'kg', { art: 'skelett' }), w('visz', 4), w('bmi', 21.9)], 36, 'w'),
  gemischt: lauf([k('Beinpresse', 140), k('Brustpresse', 70), k('Rudern', 40)], [w('gewicht', 88, 'kg'), w('kfa', 22.5, '%'), w('muskel', 35, 'kg', { art: 'skelett' }), w('bmi', 26.6)], 34, 'm'),
  viel: lauf([k('Beinpresse', 70), k('Brustpresse', 30), k('Rudern', 18)], [w('gewicht', 94, 'kg'), w('kfa', 43, '%'), w('muskel', 25, 'kg', { art: 'skelett' }), w('visz', 14), w('bmi', 33.4)], 52, 'w'),
  start: lauf([k('Beinpresse', 70)], [], 36, 'w'),
};
Object.keys(FAELLE).forEach((f) => { const g = FAELLE[f].gesamt;
  ok('5. ' + f + ': richtige Überschrift', g.art === f && g.titel === E.GESAMT.titel[f], g.art);
  const saetze = (g.saetze.join(' ') + ' ' + g.schritt).split(/[.!?](?:\s|$)/).filter(Boolean).length;
  ok('5a. ' + f + ': kurz, mit Vorname, Schritt und Trainer', g.saetze.length <= 3 && g.saetze[0].startsWith('Anna, ') && saetze <= 6 && g.schritt.length > 30 && /Trainer/.test(g.trainer), saetze); });
ok('5b. Stärken stehen vor den Entwicklungsfeldern', /bringst du schon mit/.test(FAELLE.gemischt.gesamt.saetze[0]) && /Luft nach oben/.test(FAELLE.gemischt.gesamt.saetze[1]));
ok('5c. höchstens zwei Entwicklungsfelder, Fett nur einmal', FAELLE.viel.gesamt.saetze[1] === 'Am meisten Luft nach oben hast du beim Körperfett und beim Muskelaufbau.', FAELLE.viel.gesamt.saetze[1]);
ok('5d. ohne Vorname kein leeres Komma', /^Das bringst du/.test(lauf(K, [], 36, 'w', '').gesamt.saetze[0]) && /^Du hast den ersten/.test(lauf([k('Beinpresse', 70)], [], 36, 'w', '').gesamt.saetze[0]));
r = lauf(K, [w('gewicht', 48, 'kg'), w('kfa', 18, '%'), w('muskel', 12, 'kg', { art: 'skelett' }), w('bmi', 17.2)], 28, 'w');
const duenn = JSON.stringify([r.gesamt, r.koerper.map((n) => n.satz)]);
ok('5e. Untergewicht: aufbauen, Arztpraxis, nie Abnehmen oder Fett senken empfehlen', /Aufbauen als um Abnehmen/.test(duenn) && /Arztpraxis/.test(r.gesamt.schritt) && !/Ausdauer|Ernährungs-Coaching|beim Körperfett|sehr gut/.test(duenn), duenn);
const dSeite = bauen(TEXTE)({ vorname: 'Lea', kraft: [], koerper: { datum: D, werte: [w('kfa', 18, '%')] }, einschaetzung: lauf([], [w('kfa', 18, '%')], 28, 'w') }, 28);
ok('5g. Körperfett unter dem Bereich: kein Tipp zum Senken auf der Karte', !/senken möchtest/.test(dSeite) && /Iss genug/.test(dSeite));
ok('5f. unter 18: Gesamtbild nur aus der Kraft', !/Körperfett|BMI|Viszeral/.test(lauf(K, [w('kfa', 45, '%'), w('bmi', 35)], 16, 'w').gesamt.saetze.join(' ')));

// 6. Wortwahl, Quellen, Platzhalter
const VERBOTEN = /(du bist (zu|krank|dick|schwach|über|unter)|zu (hoch|niedrig|dick|viel Fett)|ungenügend|mangelhaft|schlecht aus|gefährlich|krankhaft|übergewichtig|fettleibig|adipös|heilt|heilung|garantiert|verhindert|schützt dich|bewiesen)/i;
const texte = []; (function sammle(o, p) { if (typeof o === 'string') texte.push([p, o]); else if (o && typeof o === 'object') Object.keys(o).forEach((x) => { if (x !== 'quellen') sammle(o[x], p + '.' + x); }); })({ s: E.SAETZE, g: E.GESAMT, w: E.STUFEN }, '');
texte.forEach(([p, s]) => ok('6. ' + p + ': respektvoll', !VERBOTEN.test(s), (VERBOTEN.exec(s) || [])[0]));
const benutzt = Object.values(E.BEREICHE).concat(E.GESAMT).reduce((a, b) => a.concat(b.quellen || []), []);
ok('6a. jeder Bereich hat eine Quelle, keine Quelle ist übrig', Object.values(E.BEREICHE).every((b) => b.quellen.length) && benutzt.every((q) => E.QUELLEN[q]) && Object.keys(E.QUELLEN).every((q) => benutzt.includes(q)));
const alles = JSON.stringify(Object.values(FAELLE));
ok('6b. keine offenen Platzhalter, keine Lücken', !/[{]\w+[}]|undefined|null,|NaN|  /.test(alles.replace(/"\w+":/g, '')));
ok('6c. „keine Diagnose“ und Schwangerschaft stehen dabei', /keine Diagnose/.test(E.GESAMT.hinweis) && /Schwangerschaft/.test(E.GESAMT.hinweis));
ok('6d. jede Note hat Wort und bekannte Farbe', Object.values(E.STUFEN).every((s) => s.wort && ['gut', 'neben', 'start', 'ohne'].includes(s.farbe)));

// 7. Seite: Gesamtbild oben, je Wert Wort + Satz + Skala; ohne Einschätzung wie vorher
const seite = bauen(TEXTE);
const daten = { vorname: 'Anna', kraft: K, koerper: { datum: D, werte: [w('gewicht', 62, 'kg'), w('kfa', 24, '%'), w('bmi', 21.9)] } };
const mit = Object.assign({}, daten, { einschaetzung: E.einschaetzen(daten, { alter: 36, geschlecht: 'w' }) });
let h = seite(mit, 36);
ok('7. Gesamtbild steht vor der Übersicht', h.indexOf('Dein Gesamtbild') >= 0 && h.indexOf('Dein Gesamtbild') < h.indexOf('Auf einen Blick') && h.includes('Dein nächster Schritt') && h.includes('keine Diagnose'));
ok('7a. jede Karte hat Note und Einschätzung', (h.match(/<p class="no g-/g) || []).length === 6 && (h.match(/Deine Einschätzung<\/h4>/g) || []).length === 6);
ok('7b. Skalen nur bei bewerteten Werten, mit Vorlesetext', (h.match(/class="sk zs" role="img" aria-label="[^"]{20,}"/g) || []).length === 2);
ok('7c. ohne Einschätzung: Seite wie vorher', !/Dein Gesamtbild|class="no |zs/.test(seite(daten, 36)) && seite(daten, 36).includes('Was bedeutet das?'));
const orte = (h.match(/left:(-?[\d.]+)%/g) || []).map((x) => Number(x.slice(5, -1)));
ok('7d. Zeiger und Marken bleiben in der Skala', orte.length > 6 && orte.every((x) => x >= 0 && x <= 100));
const rand = Object.assign({}, daten, { kraft: [], koerper: { datum: D, werte: [w('bmi', 60), w('visz', 59), w('kfa', 3, '%')] } });
h = seite(Object.assign(rand, { einschaetzung: E.einschaetzen(rand, { alter: 36, geschlecht: 'w' }) }), 36);
ok('7e. extreme Werte: Zeiger am Rand', (h.match(/<b style="left:(2|98)%"/g) || []).length === 3, h.match(/<b style="[^"]+"/g));
const boese = JSON.parse(JSON.stringify(mit)); boese.einschaetzung.gesamt.titel = '<script>1</script>'; boese.einschaetzung.koerper[1].satz = '<img src=x>'; boese.einschaetzung.koerper[1].farbe = '"><i>'; boese.einschaetzung.koerper[1].skala.wert = '<b>';
ok('7f. fremder Text wird entschärft', !/<script>|<img|"><i>|<b>\./.test(seite(boese, 36)));

// 8. Mail: Vorschau nur allgemein, für alle gleich
const m = ergebnisMail({ vorname: 'Anna', url: 'https://wa.fit-inn-trier.de/e/' + '0'.repeat(48), hinweis: 'x' });
ok('8. Vorschau in beiden Fassungen, Knopf bleibt', [m.html, m.text].every((s) => s.includes('Deine persönliche Einschätzung') && s.includes('Gesamtbild') && s.includes('Meine Ergebnisse ansehen')));
const NOTEN = Object.values(E.STUFEN).map((s) => s.wort).concat(Object.values(E.GESAMT.titel), 'Körperfett', 'Viszeral', 'BMI', 'Gewicht', 'Muskel');
ok('8a. keine Note, kein Messwert, kein Wertname in der Mail', NOTEN.every((s) => !m.text.includes(s) && !m.html.includes('>' + s)), NOTEN.filter((s) => m.text.includes(s)).join());

// 9. Schnittstelle: Einschätzung erst nach dem richtigen Geburtsdatum, nichts gespeichert, Ausfall von Magicline schadet nicht
(async () => {
  const api = require(path.join(ROOT, 'api/pt-ergebnis.js'));
  const link = async (d) => (await PE.linkErzeugen({ nr: '900001', geburt: '1990-01-01', daten: d }, 'https://x.test/e')).split('/').pop();
  const ruf = async (tok, geburt) => { let aus = ''; const res = { statusCode: 0, setHeader() {}, end(x) { aus = x; } }; await api({ method: 'POST', url: '/e/' + tok, headers: {} }, res, JSON.stringify({ geburt })); return { status: res.statusCode, roh: aus, j: JSON.parse(aus) }; };
  const protokoll = []; const log = console.log; const still = async (f) => { console.log = (...a) => protokoll.push(a.join(' ')); try { return await f(); } finally { console.log = log; } };
  const tok = await link(daten);
  let a = await still(() => ruf(tok, '1991-01-01'));
  ok('9. falsches Datum: keine Einschätzung und keine Abfrage', a.status === 401 && !/einschaetzung/.test(a.roh) && ABFRAGEN === 0, a.roh);
  a = await still(() => ruf(tok, '01.01.1990'));
  ok('9a. richtiges Datum: Werte und Einschätzung', a.status === 200 && a.j.daten.koerper.werte.length === 3 && a.j.daten.einschaetzung.koerper[1].stufe === 'gut' && ABFRAGEN === 1, a.roh.slice(0, 200));
  ok('9b. Kundennummer, Geschlecht und Alter stehen nicht als Feld in der Antwort', !/900001|FEMALE|"geschlecht"|"alter"|"gender"/.test(a.roh));
  const roh = JSON.stringify(await R.store.redisPipeline([['GET', 'ptergebnis:' + tok]]));
  ok('9c. im Speicher liegt nichts davon', !/FEMALE|geschlecht|einschaetzung|Gesamtbild/.test(roh) && JSON.stringify((await PE.linkLesen(tok, '1990-01-01')).daten) === JSON.stringify(daten));
  MAGICLINE = async () => { throw new Error('aus'); };
  a = await still(() => ruf(tok, '1990-01-01'));
  ok('9d. Magicline fällt aus: Seite kommt, Körperfett ohne Note, BMI mit', a.status === 200 && a.j.daten.einschaetzung.koerper[1].stufe === 'ohne' && a.j.daten.einschaetzung.koerper[2].stufe === 'gut');
  MAGICLINE = () => new Promise(() => {});
  const t0 = Date.now(); a = await still(() => ruf(tok, '1990-01-01'));
  ok('9e. Magicline hängt: Antwort nach höchstens 4 Sekunden', a.status === 200 && Date.now() - t0 < 4000, Date.now() - t0);
  const vorher = ABFRAGEN; a = await still(async () => ruf(await link({ vorname: 'Anna', kraft: K, koerper: null }), '1990-01-01'));
  ok('9f. nur Kraftwerte: Einschätzung kommt, eine Abfrage für die Empfehlung (A-0578)', a.j.daten.einschaetzung.gesamt.titel.length > 5 && ABFRAGEN === vorher + 1);
  const echt = E.einschaetzen; E.einschaetzen = () => { throw new Error('kaputt 24 %'); };
  a = await still(() => ruf(tok, '1990-01-01')); E.einschaetzen = echt;
  ok('9g. Fehler in der Einschätzung: Werte kommen trotzdem', a.status === 200 && !a.j.daten.einschaetzung && a.j.daten.kraft.length === 3);
  ok('9h. Protokoll ohne Person und Werte', !/Anna|900001|24|kaputt/.test(protokoll.join(' ')), protokoll.join(' | '));

  // 10. Kennzeichen „Skelettmuskel“ kommt aus dem MyWellness-Namen
  const mw = (name) => PE.koerperFuerTermin({ koerper: { kategorien: [{ werte: [{ name, wert: '25 kg', datum: D }] }] } }, '2026-12-19').werte[0];
  ok('10. nur Skelettmuskelmasse trägt das Kennzeichen', mw('Skelettmuskelmasse').art === 'skelett' && mw('Skelettmuskelmasse (SMM)').art === 'skelett' && !mw('Muskelmasse').art);

  if (fehler) { console.log(fehler + ' Fehler'); process.exit(1); }
  console.log('alle ok');
  process.exit(0);
})().catch((e) => { console.log('FAIL', e && e.stack); process.exit(1); });
