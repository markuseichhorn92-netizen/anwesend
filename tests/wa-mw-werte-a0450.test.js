'use strict';
// A-0450: Lena liest alle Mess-/Testwerte, Gesundheitsangaben, Plan mit Gewichten, Einheiten und Rekorde aus MyWellness
// (Lese-Dienst, nur lesen). Nur erkanntes Mitglied, Körper-/Gesundheitswerte nur mit Einwilligung, Protokoll ohne Werte,
// nie Verweis auf die Fit-Inn-App. Keine Netzaufrufe (fetch und Dienst sind ersetzt).
process.env.MAGICLINE_MODE = 'mock';
process.env.WA_MD_CODE = '0';
delete process.env.WA_MW_WERTE;
process.env.WA_MITGLIEDSDATEN = '1';
process.env.MW_BRIDGE_URL = 'http://127.0.0.1:47233/trainingstage';
process.env.MW_BRIDGE_TOKEN = 'x'.repeat(40);

const MD = require('../lib/waMitgliedsdaten');
const MWW = require('../lib/mwWerte');
const H = require('../lib/waHealth');

const LOG = []; const calls = [];
const WERTE = {
  koerper: { anzahl: 4, kategorien: [
    { name: 'Körperzusammensetzung', unterkategorie: 'Basis', werte: [{ name: 'Gewicht', wert: '80 kg', datum: '2026-11-02', bewertung: 'Normal', idealbereich: '60 – 85', vorher: { wert: '83 kg', datum: '2026-06-01' } }] },
    { name: 'Körperzusammensetzung', unterkategorie: 'Segmentäre', werte: [{ name: 'Muskelmasse rechter Arm', wert: '3,9 kg', datum: '2026-11-02' }] },
    { name: 'Geist (kognitiv)', unterkategorie: 'Basis', werte: [{ name: 'Reaktionszeit', wert: '0,4 s', datum: '2026-11-02' }] },
    { name: 'Beweglichkeit', unterkategorie: 'Basis', werte: [{ name: 'Sit and Reach', wert: '12 cm', datum: '2024-01-10' }] }] },
  tests: { ergebnisse: [{ test: 'Maximalkraft Beine', bereich: 'Beine', geraet: 'Leg Press', ergebnis: '120 kg', datum: '2026-10-01', bewertung: 'Gut', durchfuehrung: '8 wdh · 100 kg' }], offen: [{ art: 'Aerober Kapazitätstest', geraete: ['Bike'], verordnetAm: '2026-10-01' }], biostrength: [] },
  ziel: { ziel: 'mehr Kraft', einheitenProWoche: 3, dauer: '45–60 Min', stand: '2026-10-01' },
  gesundheit: { hinweisVorhanden: true, anamnese: [{ bereich: 'Knochen- und Gelenkprobleme', angaben: ['Knie links'] }], weitereAngaben: [], frageboegen: 1 },
  plan: { name: 'Kraft Trainer-Plan', erstelltVon: 'Trainer A', zugewiesen: '2026-10-01', gueltigBis: '2027-01-31', ziel: 'mehr Kraft', einheitenProWoche: 2, beschreibung: null,
    einheiten: [{ name: 'Einheit 1', uebungen: [{ uebung: 'Brustpresse', geraet: 'Chest Press', saetze: ['12 wdh · 40 kg · 60 Sek'], vorgabe: null }] }] },
  einheiten: [{ datum: '2026-12-10', name: 'Einheit 1', minuten: 45, kcal: 300, moves: 500, uebungenErledigt: 8 }],
  rekorde: [{ rekord: 'Längste Cardio-Trainingsdauer', wert: '54:18 Min', wann: '2026-11-20' }],
};
let ANTWORT = { ok: true, found: true, werte: WERTE };
MD.D.now = () => new Date('2026-12-18T10:00:00Z');
MD.D.ML = () => ({ customer: { get: async () => ({ ok: true, data: { firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 't@example.invalid' } }) } });
MD.D.mwWerte = () => ({ on: () => MWW.on(), werteFor: async (p) => { calls.push('werte:' + p.id); return ANTWORT; }, _reset: () => {} });
MD.D.mwPlan = () => ({ planFor: async () => { calls.push('mwplan'); return { ok: true, found: false }; } });
MD.D.inbody = () => ({ list: async () => [], hasAny: () => true, trend: () => null });
MD.D.store = () => ({ hasStore: true, redisPipeline: async (cmds) => { cmds.forEach((c) => { if (c[0] === 'RPUSH') LOG.push(JSON.parse(c[2])); }); return []; } });

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const ERK = { planOk: true, kanal: 'whatsapp' }, EIN = { planOk: true, health: true, kanal: 'whatsapp' };

  // 1) Schalter WA_MW_WERTE aus → Stand A-0448 unverändert
  ok('1. Schalter aus: keine neuen Werkzeuge', MD.tools(EIN).length === 5 && !MD.tools(EIN).some((t) => MD.MW_TOOLS.indexOf(t.name) >= 0));
  let r = await MD.run(1001, 'fitnesstests', {}, EIN);
  ok('1a. Schalter aus: run → not_enabled, kein Dienst-Aufruf', r.ok === false && r.error === 'not_enabled' && calls.length === 0);
  ok('1b. Schalter aus: Systemtext ohne MyWellness-Zusatz', !/fitnesstests/.test(MD.sysLine(true)));
  ok('1c. Schalter aus: Gesundheits-Rückfrage wie bisher (Anamnese löst nichts aus)', !H.HEALTH_RE.test('zeig mir meine anamnese'));

  process.env.WA_MW_WERTE = '1';
  // 2) Sichtbarkeit
  const n = (o) => MD.tools(o).map((t) => t.name);
  ok('2. Nicht erkannt: keine Werkzeuge', MD.tools({ health: true }).length === 0);
  ok('2a. Erkannt ohne Einwilligung: fitnesstests + trainingsergebnisse, KEINE messwerte/gesundheitsangaben', n(ERK).includes('fitnesstests') && n(ERK).includes('trainingsergebnisse') && !n(ERK).includes('messwerte') && !n(ERK).includes('gesundheitsangaben') && n(ERK).length === 6, n(ERK).join(','));
  ok('2b. Erkannt mit Einwilligung: alle 9', n(EIN).length === 9, n(EIN).join(','));
  r = await MD.run(1001, 'messwerte', {}, ERK);
  ok('2c. messwerte ohne Einwilligung: Hinweis, kein Abruf', r.ok === false && /Zustimmung/.test(r.message) && calls.length === 0, JSON.stringify(r));
  r = await MD.run(1001, 'gesundheitsangaben', {}, ERK);
  ok('2d. gesundheitsangaben ohne Einwilligung: kein Abruf', r.ok === false && calls.length === 0);
  r = await MD.run(1001, 'fitnesstests', {}, {});
  ok('2e. Nicht erkannt: keine Daten', r.ok === false && /nicht eindeutig/.test(r.message) && calls.length === 0);

  // 3) Werte
  r = await MD.run(1001, 'messwerte', {}, EIN);
  const kat = (r.kategorien || []).map((k) => k.kategorie);
  ok('3. messwerte: Kategorien inkl. kognitiv/Beweglichkeit, ohne Segmente', r.ok && kat.includes('Körperzusammensetzung') && kat.includes('Geist (kognitiv)') && kat.includes('Beweglichkeit') && !kat.some((k) => /Segment/.test(k)), kat.join('|'));
  ok('3a. messwerte: deutsches Datum, Vorher-Wert, letzte Messung', r.kategorien[0].werte[0].datum === '02.11.2026' && r.kategorien[0].werte[0].vorher.wert === '83 kg' && r.letzteMessung === '02.11.2026');
  r = await MD.run(1001, 'messwerte', { bereich: 'kognitiv' }, EIN);
  ok('3b. messwerte bereich=kognitiv filtert', r.kategorien.length === 1 && r.kategorien[0].kategorie === 'Geist (kognitiv)');
  r = await MD.run(1001, 'messwerte', { segmente: true }, EIN);
  ok('3c. segmente=true zeigt Segmente', r.kategorien.some((k) => /Segment/.test(k.kategorie)));
  r = await MD.run(1001, 'messwerte', { bereich: 'beweglichkeit' }, EIN);
  ok('3d. alter Wert (> 1 Jahr) → Hinweis auf neue Messung', /älter als ein Jahr/.test(r.hinweis));
  r = await MD.run(1001, 'fitnesstests', {}, ERK);
  ok('3e. fitnesstests: Ergebnis, offener Test, Ziel', r.ok && r.ergebnisse[0].ergebnis === '120 kg' && r.ergebnisse[0].datum === '01.10.2026' && r.offeneTests[0].art === 'Aerober Kapazitätstest' && r.trainingsziel.ziel === 'mehr Kraft');
  r = await MD.run(1001, 'gesundheitsangaben', {}, EIN);
  ok('3f. gesundheitsangaben: wörtlich, mit Hinweis ohne Diagnose', r.ok && r.angaben[0].angaben[0] === 'Knie links' && /keine Diagnose/.test(r.hinweis) && r.hinweisFuerTraining === true);
  r = await MD.run(1001, 'trainingsergebnisse', {}, ERK);
  ok('3g. trainingsergebnisse: Einheiten + Rekorde', r.ok && r.anzahlEinheiten === 1 && r.letzteEinheit === '10.12.2026' && r.rekorde[0].wert === '54:18 Min');
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  ok('3h. trainingsplan_details: Trainer-Plan aus MyWellness mit Gewichten (kein Katalog nötig)', r.ok && r.plan.name === 'Kraft Trainer-Plan' && r.einheiten[0].uebungen[0].saetze[0] === '12 wdh · 40 kg · 60 Sek' && r.plan.erstelltVon === 'Trainer:in' && !calls.includes('mwplan'), JSON.stringify(r).slice(0, 300));

  r = await MD.run(1001, 'koerperanalyse_verlauf', {}, EIN);
  ok('3i. Körperanalyse ohne InBody-Bogen → Werte aus MyWellness, kein Fit-Inn-App-Verweis', r.ok && r.kategorien && r.kategorien.length > 0 && !/fotografier|in der App/.test(JSON.stringify(r)));
  // 4) Fehler / leer
  ANTWORT = { ok: false, error: 'mw_login' };
  r = await MD.run(1001, 'fitnesstests', {}, ERK);
  ok('4. Dienst nicht erreichbar: ehrlicher Hinweis, nicht Fit-Inn-App', r.ok === false && /MyWellness/.test(r.message) && !/Fit-Inn-App/.test(r.message));
  r = await MD.run(1001, 'trainingsplan_details', {}, ERK);
  ok('4a. Plan: Dienst weg → Rückfall auf alten Weg (Kurzinfo)', calls.includes('mwplan'));
  ANTWORT = { ok: true, found: true, werte: Object.assign({}, WERTE, { gesundheit: { hinweisVorhanden: false, anamnese: [], weitereAngaben: [], frageboegen: 0 }, tests: { ergebnisse: [], offen: [], biostrength: [] }, koerper: { anzahl: 0, kategorien: [] } }) };
  r = await MD.run(1001, 'gesundheitsangaben', {}, EIN);
  ok('4b. keine Anamnese → ehrlich „nichts hinterlegt“', r.ok && r.angaben.length === 0 && /keine Gesundheitsangaben/.test(r.hinweis));
  r = await MD.run(1001, 'messwerte', {}, EIN);
  ok('4c. keine Messwerte → Messung anbieten', r.ok && r.kategorien.length === 0 && /Messung/.test(r.hinweis));
  r = await MD.run(1001, 'fitnesstests', {}, ERK);
  ok('4d. keine Tests → Test anbieten', r.ok && /Noch keine Testergebnisse/.test(r.hinweis));

  // 5) Systemtext + Protokoll
  const sys = MD.sysLine(true);
  ok('5. Systemtext: nie auf Fit-Inn-App verweisen, Technogym-App nur als Zusatz', /NIE auf die Fit-Inn-App/.test(sys) && /auch in der Technogym-App/.test(sys) && /messwerte/.test(sys) && /gesundheitsangaben/.test(sys));
  ok('5a. Systemtext ohne Einwilligung: keine Gesundheitswerkzeuge genannt', !/\(messwerte\)/.test(MD.sysLine(false)) && /fitnesstests/.test(MD.sysLine(false)));
  const alle = JSON.stringify(LOG);
  ok('5b. Protokoll ohne Werte (nur Werkzeug/ok)', LOG.length > 5 && !/120 kg|Knie|80 kg|Brustpresse/.test(alle) && LOG.some((e) => e.w === 'gesundheitsangaben'));
  ok('5c. Gesundheits-Rückfrage greift bei Anamnese/kognitiv (nur mit Schalter)', H.MW_HEALTH_RE.test('was steht in meiner anamnese') && H.MW_HEALTH_RE.test('meine kognitiven werte') && !H.MW_HEALTH_RE.test('wann habt ihr offen'));
  ok('5d. Fragen werden als Daten-Frage erkannt', MD.detect('Wie sind meine Kraftwerte?') && MD.detect('zeig mir meine Rekorde') && MD.detect('wie schwer wiege ich') && !MD.detect('Wann habt ihr Silvester offen?'));
  ok('5e. Kein Werkzeugtext verweist auf die Fit-Inn-App', !MD.TOOLS.filter((t) => MD.MW_TOOLS.indexOf(t.name) >= 0).some((t) => /Fit-Inn-App/.test(t.description)));

  // 6) Client lib/mwWerte: Adresse, Token, Zwischenspeicher, eine Anfrage für zwei Werkzeuge
  ok('6. werteUrl aus MW_BRIDGE_URL', MWW.werteUrl() === 'http://127.0.0.1:47233/werte');
  let fetches = 0; const altFetch = global.fetch;
  global.fetch = async (url, o) => { fetches++; ok('6a. Bearer-Token + Body ohne Gesundheitsangaben', /^Bearer x+$/.test(o.headers.Authorization) && JSON.parse(o.body).ml === '77'); await new Promise((res) => setTimeout(res, 20)); return { status: 200, json: async () => ({ ok: true, found: true, werte: { plan: null } }) }; };
  MWW._reset();
  const [a, b] = await Promise.all([MWW.werteFor({ id: 77, lastName: 'M' }), MWW.werteFor({ id: 77, lastName: 'M' })]);
  await MWW.werteFor({ id: 77, lastName: 'M' });
  ok('6b. gleichzeitige + spätere Anfrage → nur EIN Abruf (30 Min gemerkt)', fetches === 1 && a.ok && b.found === true, String(fetches));
  global.fetch = async () => ({ status: 503, json: async () => ({}) }); MWW._reset();
  r = await MWW.werteFor({ id: 78, lastName: 'M' });
  ok('6c. Dienst-Fehler wird nicht gemerkt', r.ok === false && r.error === 'bridge_503');
  delete process.env.WA_MW_WERTE;
  ok('6d. Schalter aus → not_configured', (await MWW.werteFor({ id: 79 })).error === 'not_configured');
  global.fetch = altFetch;

  console.log(pass ? 'ALLE OK' : 'FEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
