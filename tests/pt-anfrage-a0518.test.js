'use strict';
// A-0518 Teil B: Report auf Anfrage (lib/ptAnfrage). Nur erfundene Werte und Nummern, Ersatz-Speicher; WhatsApp/Magicline/MyWellness sind ersetzt.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.BERICHT_KEY = 'test-schluessel-fuer-bericht-0123456789';
delete process.env.WA_PT_ERGEBNIS_ANFRAGE; delete process.env.WA_PT_ERGEBNIS_ANFRAGE_NUR; delete process.env.WA_MENUE;
const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const LOGS = []; const origLog = console.log; console.log = function () { LOGS.push(Array.prototype.slice.call(arguments).join(' ')); };
const A = require('../lib/ptAnfrage');
const PE = require('../lib/ptErgebnisse');
const LM = require('../lib/lenaMenue');
let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; origLog('FAIL', n, x || ''); } else origLog('ok  ', n); };

const NR = '4915100000001';
const heute = '2026-12-19'; const JETZT = Date.parse('2026-12-19T15:00:00Z');
const tagVor = (n) => new Date(Date.parse(heute + 'T12:00:00Z') - n * 86400e3).toISOString().slice(0, 10);
const SENT = []; const senden = async (p, t) => { SENT.push({ p, t }); return true; };
const PERSON = { art: 'ok', person: { ml: '4711', vn: 'Anna', nn: 'Test', em: 'a@test.invalid', geb: '1990-05-17' } };
const KRAFT = (tag) => [{ name: '1RM Leg Press', einheit: 'kg', bewertung: 'Ungenügend', bis: { wert: 117, datum: tag } }, { name: '1RM Low Row', einheit: 'kg', bis: { wert: 40, datum: tag } }];
let PERS = PERSON, WERTE = { ok: true, kraft: KRAFT(heute), koerper: null, neuesteTag: heute }; let MWcalls = 0, Pcalls = 0;
const deps = () => ({ senden, store: R.store, person: async () => { Pcalls++; return PERS; }, holeWerte: async () => { MWcalls++; return WERTE; } });
const anfrage = (text, o) => A.turn(Object.assign({ phone: NR, text: text, jetzt: JETZT }, o || {}), deps());
const WERTUNG = /Ungen[üu]gend|\(Gut\)|Technogym:|Richtbereich/i;

(async () => {
  // 1. Schalter / Menü
  ok('1a. Standard aus: nichts wird angefasst', (await anfrage('Meine Ergebnisse')).handled === false && SENT.length === 0 && Pcalls === 0);
  process.env.WA_PT_ERGEBNIS_ANFRAGE = 'markus'; process.env.WA_PT_ERGEBNIS_ANFRAGE_NUR = '+4915100000009';
  ok('1b. Stufe „markus“: fremde Nummer → nichts', (await anfrage('Meine Ergebnisse')).handled === false && Pcalls === 0);
  process.env.WA_PT_ERGEBNIS_ANFRAGE = '1';

  // 2. Anfrage-Erkennung Freitext + Menü
  const ja = ['Kannst du mir meinen Report schicken?', 'Ich habe meine Ergebnisse nicht bekommen', 'Meine Werte vom Probetraining?', 'Wo sind meine Ergebnisse?', 'Meine Ergebnisse', 'Ich habe nach dem Probetraining nichts bekommen, wo sind meine Messwerte', 'Kannst du mir meine Kraftwerte nochmal schicken', '📊 Meine Ergebnisse'];
  const nein = ['Wie sind eure Öffnungszeiten?', 'Mein Fit-Inn-Bericht', 'Ich möchte meinen Trainingsplan', 'Was kostet der Vertrag', 'Hallo', 'Gibt es Werte bei euch zum Probetraining buchen', 'Danke für den Report!'.replace('Danke für den Report!', 'Wie läuft das Probetraining ab?')];
  ok('2a. Freitext erkannt: ' + ja.length + ' Beispiele', ja.every((t) => A.erkenne({ text: t })), ja.filter((t) => !A.erkenne({ text: t })).join('|'));
  ok('2b. Menü-Knopf erkannt', A.erkenne({ payload: 'menu:ergebnisse' }) && A.erkenne({ payload: 'menu:ergebnisse' }).wie === 'menue');
  ok('2c. Andere Fragen NICHT erkannt', nein.every((t) => !A.erkenne({ text: t })), nein.filter((t) => A.erkenne({ text: t })).join('|'));

  // 3. Interessent mit Werten von heute → Link, Nachricht ohne Werte, Datum + Alter
  let r = await anfrage('Meine Ergebnisse');
  const t = SENT.length ? SENT[SENT.length - 1].t : '';
  const tok = (/\/e\/([a-f0-9]{48})/.exec(t) || [])[1];
  ok('3a. Link gesendet (WhatsApp-Text an die Absender-Nummer)', r.handled && r.status === 'link_gesendet' && !!tok && SENT[0].p === NR, JSON.stringify(r));
  ok('3b. Nachricht ohne Messwerte und ohne Einstufung, mit Datum + Alter', !/\b117\b|\b40 kg/.test(t) && !WERTUNG.test(t) && /Gemessen am 19\.12\.2026 \(heute\)/.test(t) && /7 Tage/.test(t) && /Geburtsdatum/.test(t) && /Nein danke/.test(t), t);
  const gelesen = await PE.linkLesen(tok, '1990-05-17', { store: R.store });
  ok('3c. Link: Geburtsdatum nötig, Seite ohne Einstufung (bewertung nie in den Daten)', gelesen.ok && gelesen.daten.kraft.length === 2 && gelesen.daten.kraft.every((k) => !('bewertung' in k)) && (await PE.linkLesen(tok, '2000-01-01', { store: R.store })).ok === false);
  ok('3d. Logs ohne Nummer/Name/Werte/Link', !LOGS.some((l) => /4915100000001|Anna|117|\/e\/[a-f0-9]{48}/.test(l)), LOGS.filter((l) => /pt-anfrage/.test(l)).join(' ').slice(0, 200));

  // 4. Zweite Anfrage: derselbe Link wieder, zählt nicht als neuer
  r = await anfrage('Kannst du mir meinen Report schicken?');
  const t2 = SENT[SENT.length - 1].t;
  ok('4. gleiche Messung, Link noch gültig → derselbe Link, kein neuer', r.status === 'link_gesendet' && t2.indexOf(tok) > 0 && /derselbe wie zuvor/.test(t2) && Number(await require('../lib/finn/kv').get(A.K.n(NR))) === 1);

  // 5. Abgelaufen → neuer Link
  await R.store.redisPipeline([['DEL', 'ptergebnis:' + tok]]);
  r = await anfrage('Meine Ergebnisse');
  const t3 = SENT[SENT.length - 1].t; const tok3 = (/\/e\/([a-f0-9]{48})/.exec(t3) || [])[1];
  ok('5. Link abgelaufen/weg → neuer Link (zählt als neu)', r.status === 'link_gesendet' && tok3 && tok3 !== tok && Number(await require('../lib/finn/kv').get(A.K.n(NR))) === 2);

  // 6. Limit: höchstens 3 neue Links je 24 h
  await anfrage('Meine Ergebnisse'); // gleicher Link (nichts neu)
  WERTE = { ok: true, kraft: KRAFT(tagVor(1)), koerper: null, neuesteTag: tagVor(1) };   // neue Messung → neuer Link nötig (3.)
  r = await anfrage('Meine Ergebnisse'); ok('6a. neue Messung → 3. neuer Link', r.status === 'link_gesendet' && /gestern/.test(SENT[SENT.length - 1].t));
  WERTE = { ok: true, kraft: KRAFT(tagVor(2)), koerper: null, neuesteTag: tagVor(2) };
  const vor = SENT.length; r = await anfrage('Meine Ergebnisse');
  ok('6b. 4. neuer Link innerhalb 24 h → Limit, keine Gesundheitswerte, kein Link', r.status === 'limit' && /\/e\/[a-f0-9]{48}/.test(SENT[vor].t) === false && SENT.length === vor + 1);
  WERTE = { ok: true, kraft: KRAFT(heute), koerper: null, neuesteTag: heute };

  // 7. Keine Auskunft an Unbekannte / geteilte Nummern / Ehemalige; Mitglied → anderer Weg
  const probe = async (z, text) => { PERS = z; const s0 = SENT.length; const w0 = MWcalls; const x = await A.turn({ phone: '4915100000002', text: 'Meine Ergebnisse', jetzt: JETZT }, deps()); return { x, antwort: SENT.length > s0 ? SENT[SENT.length - 1].t : '', mw: MWcalls - w0 }; };
  let p = await probe({ art: 'keine' });
  ok('7a. Nummer nicht zugeordnet → ehrliche Antwort, MyWellness nicht gefragt, kein Link', p.x.status === 'nicht_zugeordnet' && /kein Probetraining/.test(p.antwort) && p.mw === 0 && !/\/e\//.test(p.antwort));
  p = await probe({ art: 'mehrere' }); ok('7b. geteilte Nummer → keine Auskunft', p.x.status === 'geteilte_nummer' && p.mw === 0 && !/\/e\//.test(p.antwort));
  p = await probe({ art: 'ehemalig' }); ok('7c. kein Interessent → keine Auskunft', p.x.status === 'kein_interessent' && p.mw === 0);
  p = await probe({ art: 'mitglied' }); ok('7d. Mitglied → handled:false (bisheriger Bericht-Weg), nichts gesendet', p.x.handled === false && p.x.status === 'mitglied' && p.antwort === '' && p.mw === 0);
  p = await probe({ art: 'ok', person: Object.assign({}, PERSON.person, { geb: '' }) }); ok('7e. ohne Geburtsdatum kein Link', p.x.status === 'ohne_geburtsdatum' && p.mw === 0 && !/\/e\//.test(p.antwort));
  p = await probe({ art: 'fehler' }); ok('7f. Magicline nicht erreichbar → ehrliche Antwort', p.x.status === 'person_fehler' && p.mw === 0);

  // 8. Keine Werte / zu alt / nicht lesbar – nichts erfunden
  PERS = PERSON;
  const mit = async (w, nr) => { WERTE = w; const s0 = SENT.length; const x = await A.turn({ phone: nr, text: 'Meine Ergebnisse', jetzt: JETZT }, deps()); return { x, antwort: SENT.length > s0 ? SENT[SENT.length - 1].t : '' }; };
  let m = await mit({ ok: true, kraft: [], koerper: null, neuesteTag: '' }, '4915100000003');
  ok('8a. noch keine Werte → ehrlich, kein Link, keine Zahlen', m.x.status === 'keine_werte' && /noch keine ausgewerteten Werte/.test(m.antwort) && !/\/e\/|\d+ kg/.test(m.antwort));
  m = await mit({ ok: true, kraft: [], koerper: null, neuesteTag: tagVor(45) }, '4915100000004');
  ok('8b. Messung älter als 30 Tage → Datum genannt, kein Link', m.x.status === 'zu_alt' && m.antwort.indexOf(PE._intern.isoAusDe(tagVor(45)) ? tagVor(45).split('-').reverse().join('.') : 'x') > 0 && /länger als 30 Tage/.test(m.antwort) && !/\/e\//.test(m.antwort), m.antwort);
  m = await mit({ ok: false }, '4915100000005');
  ok('8c. MyWellness nicht lesbar → ehrlich, kein Link', m.x.status === 'werte_nicht_lesbar' && !/\/e\//.test(m.antwort));

  // 9. Körperanalyse allein genügt; Ablehnen danach löscht den Link
  m = await mit({ ok: true, kraft: [], koerper: { datum: heute, werte: [{ key: 'kfa', name: 'Körperfett', wert: 22.5, einheit: '%', datum: heute }] }, neuesteTag: heute }, '4915100000006');
  ok('9a. nur Körperanalyse → Link', m.x.status === 'link_gesendet' && /\/e\/[a-f0-9]{48}/.test(m.antwort) && !/22,5/.test(m.antwort));
  const PD = require('../lib/ptDirekt'); process.env.WA_PT_ERGEBNISSE = '1'; process.env.WA_PT_ERGEBNISSE_DIREKT = '1';
  const gesendet = []; const tokB = (/\/e\/([a-f0-9]{48})/.exec(m.antwort) || [])[1];
  const abl = await PD.turn({ phone: '4915100000006', text: 'Nein danke' }, { senden: async (to, tx) => { gesendet.push(tx); return { ok: true }; } });
  ok('9b. „Nein danke“ nach Anfrage-Link → Link gelöscht, bestätigt', abl.handled === true && (await PE.linkPruefen(tokB, '1990-05-17', { store: R.store })).ok === false && gesendet.length === 1);
  // wer abgelehnt hat, bekommt den Link wieder nur auf neue ausdrückliche Anfrage
  m = await mit({ ok: true, kraft: [], koerper: { datum: heute, werte: [{ key: 'kfa', name: 'Körperfett', wert: 22.5, einheit: '%', datum: heute }] }, neuesteTag: heute }, '4915100000006');
  ok('9c. neue ausdrückliche Anfrage nach Ablehnung → neuer Link', m.x.status === 'link_gesendet');

  // 10. Schutz vor Dauerabfragen
  let last = null; for (let i = 0; i < A.MAX_ANFRAGEN + 2; i++) last = await A.turn({ phone: '4915100000007', text: 'Meine Ergebnisse', jetzt: JETZT }, deps());
  ok('10. mehr als ' + A.MAX_ANFRAGEN + ' Anfragen/24 h → kurze Antwort ohne Abfrage', last.status === 'zuviele');

  // 11. Menü: Eintrag nur mit Schalter + WhatsApp; Wissen nur mit Schalter
  process.env.WA_MENUE = '1';
  const ids = (typ, ph) => LM.punkte(typ, ph).map((x) => x.id);
  ok('11a. Menü lead + gast enthalten „📊 Meine Ergebnisse“', ids('lead', NR).indexOf('menu:ergebnisse') >= 0 && ids('gast', NR).indexOf('menu:ergebnisse') >= 0 && LM.P.ergebnisse.title === '📊 Meine Ergebnisse');
  ok('11b. Mitglieder-Menü ohne den Eintrag (keine Doppelwege)', ids('mitglied', NR).indexOf('menu:ergebnisse') < 0 && ids('pause', NR).indexOf('menu:ergebnisse') < 0);
  ok('11c. Listen bleiben ≤ 10 Einträge (WhatsApp-Grenze)', LM.TYPEN.every((typ) => LM.punkte(typ, NR).length <= 10));
  ok('11d. ohne Nummer (Web) kein Eintrag; Twilio-Vorlage unverändert', ids('lead', '').indexOf('menu:ergebnisse') < 0 && LM.vorlagenInhalt('lead').types['twilio/list-picker'].items.every((i) => i.id !== 'menu:ergebnisse'));
  const e = await LM.erkenne({ payload: 'menu:ergebnisse', phone: NR }, 'lead', 'k'); ok('11e. Menü-Kennung wird erkannt', e && e.punkt === 'ergebnisse');
  const ausf = await LM.ausfuehren('ergebnisse', { typ: 'lead', phone: NR }); ok('11f. fester Weg: weiter mit „Meine Ergebnisse“', ausf.art === 'weiter' && ausf.text === 'Meine Ergebnisse');
  delete process.env.WA_PT_ERGEBNIS_ANFRAGE;
  ok('11g. Schalter aus → Eintrag weg', ids('lead', NR).indexOf('menu:ergebnisse') < 0);
  const W = require('../lib/lenaWissen'); let z = W.zeilenSync().join(' ');
  ok('11h. Wissens-Satz nur mit Schalter', !/Report vom Probetraining/.test(z));
  process.env.WA_PT_ERGEBNIS_ANFRAGE = '1'; z = W.zeilenSync().join(' ');
  ok('11i. Wissens-Satz mit Schalter da („Interessenten können ihren Report … anfordern“)', /Interessenten können ihren Report vom Probetraining/.test(z));

  console.log = origLog;
  if (fehler) { origLog(fehler + ' Fehler'); process.exit(1); }
  origLog('A-0518 Anfrage: alle Prüfungen grün'); process.exit(0);
})().catch((e) => { console.log = origLog; console.error(e); process.exit(1); });
