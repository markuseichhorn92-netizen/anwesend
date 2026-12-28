'use strict';
// A-0671 Termin-Auskunft für Trainer (lib/terminAuskunft.js): Datum/Uhrzeit lesen, nur Trainer, Schalter AUS, Abgrenzung zum Fragebogen-Link, Wiederholung bei Kalender-Aussetzer. Nur Testdaten, kein Netz.
const path = require('path'); const fs = require('fs'); const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: false, redisPipeline: async () => [] } };
process.env.LENA_KERN_GEHEIMNIS = 'test-geheimnis-a0671';
const TL = require(path.join(ROOT, 'lib/trainerLink.js'));
const TA = require(path.join(ROOT, 'lib/terminAuskunft.js'));
let pass = true; const ok = (l, c) => { if (!c) pass = false; (c ? console.log : console.error)((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const NR = '+49 151 1000001', KUNDE = 'whatsapp:+4915110000999';
const tmp = path.join(os.tmpdir(), 'ta-test-' + process.pid + '.json');
fs.writeFileSync(tmp, JSON.stringify({ trainer: [{ name: 'Peter', hash: TL.hashNr(TL.kanon(NR)), employeeId: '77' }] })); process.env.TRAINER_DATEI = tmp; TL.listeNeuLaden();
const JETZT = Date.UTC(2026, 11, 24, 9, 0);   // 24.12.2026 10:00 Berlin
const at = (d, h, m) => Date.UTC(2026, 11, d, h - 1, m || 0);
const T = (bid, d, h, titel, name, ids) => ({ bid, titel, start: at(d, h), end: at(d, h + 1), name, instructorIds: ids || ['77'] });
const TAG = [T('1', 30, 10, 'Besprechung Stoffwechselanalyse, Training & Ernährungsplanung', 'A. B.'), T('2', 30, 11, 'Probetraining mit Trainer', 'C. D.'), T('3', 30, 15, 'Probetraining', 'E. F.', []), T('4', 30, 15, 'Trainingsplanung', 'G. H.')];
async function frag(text, o) {
  o = o || {}; const out = []; let n = 0;
  const r = await TA.turn({ from: o.von || NR, text }, { jetzt: JETZT, wartenMs: 1, senden: async (to, t) => { out.push(t); }, termine: async (tag) => { n++; if (o.fehler && n <= o.fehler) throw new Error('x'); return tag === '2026-12-30' ? TAG : []; } });
  return { r, t: out.join('\n'), n };
}
(async () => {
  process.env.WA_TRAINER_TERMINE = '0';
  ok('Schalter AUS: nichts', (await frag('Wer hat am 30.12. um 15 Uhr einen Termin?')).r.handled === false);
  process.env.WA_TRAINER_TERMINE = '1';
  // Datum lesen
  const L = (t) => TA.lesen(t, JETZT);
  ok('30.12 + 15 Uhr', L('Termin 30.12 15 Uhr').tag === '2026-12-30' && L('Termin 30.12 15 Uhr').zeiten[0][0] === 15);
  ok('30.12.2026', L('am 30.12.2026').tag === '2026-12-30');
  ok('30. Dezember', L('wer hat am 30. Dezember').tag === '2026-12-30');
  ok('03.01. = nächstes Jahr', L('termin 3.1.').tag === '2027-01-03');
  ok('übermorgen', L('termine übermorgen').tag === '2026-12-26');
  ok('Montag', L('wer kommt am Montag').tag === '2026-12-28');
  ok('15.30 Uhr ist Uhrzeit, kein Datum', L('termin morgen 15.30 Uhr').tag === '2026-12-25' && L('termin morgen 15.30 Uhr').ausdruecklich === false);
  ok('ungültiges Datum 31.02.', L('termin 31.2.').tag === null);
  // Antworten
  let a = await frag('Termin 30.12 15 Uhr'); ok('Auskunft 15 Uhr: 2 Termine', a.r.grund === 'auskunft' && a.r.n === 2 && /Mi 30\.12\.2026/.test(a.t) && /Probetraining · E\. F\./.test(a.t) && /Trainingsplanung/.test(a.t) && !/Stoffwechsel/.test(a.t));
  ok('Trainername bei Zuordnung', /Trainingsplanung · G\. H\. · bei Peter/.test(a.t));
  a = await frag('Wer hat am 30.12. um 15 Uhr einen Termin?'); ok('Frage-Form', a.r.n === 2);
  a = await frag('Wer hat am 30.12. um 12 Uhr einen Termin?'); ok('kein Treffer: Tagesübersicht', /kein Termin/.test(a.t) && /10:00/.test(a.t) && /Stoffwechsel/.test(a.t));
  a = await frag('termine am 30.12.'); ok('ganzer Tag + Gruppen', a.r.n === 4 && /2 Probetrainings/.test(a.t) && /1 Stoffwechsel/.test(a.t));
  a = await frag('termine am 29.12.'); ok('leerer Tag', /keine Termine/.test(a.t));
  a = await frag('termine am 30.12.2030'); ok('zu weit voraus', a.r.grund === 'datum');
  ok('keine Telefon/Mail im Text', !/@|\+49|\d{6,}/.test((await frag('termine am 30.12.')).t));
  // Abgrenzung
  ok('Kunde: nie', (await frag('Wer hat am 30.12. um 15 Uhr einen Termin?', { von: KUNDE })).r.handled === false);
  ok('Fragebogen-Wort → Link-Weg', (await frag('Fragebogen 30.12. 15 Uhr')).r.handled === false);
  ok('Termin heute 14 Uhr → Link-Weg', (await frag('Termin heute 14 Uhr')).r.handled === false);
  ok('Smalltalk ohne Datum', (await frag('Danke dir')).r.handled === false);
  ok('STOP', (await frag('STOP')).r.handled === false);
  // Kalender-Aussetzer
  a = await frag('Termin 30.12 15 Uhr', { fehler: 1 }); ok('1 Aussetzer: Wiederholung klappt', a.r.grund === 'auskunft' && a.n === 2);
  a = await frag('Termin 30.12 15 Uhr', { fehler: 5 }); ok('dauerhaft: ehrliche Meldung', a.r.grund === 'kalender' && /Terminkalender/.test(a.t));
  // Link-Weg: Wiederholung beim Aussetzer
  let n = 0; const out = [];
  const lr = await TL.turn({ from: NR, text: 'Fragebogen heute 14 Uhr' }, { jetzt: JETZT, wartenMs: 1, senden: async (to, t) => { out.push(t); }, termine: async () => { n++; if (n === 1) throw new Error('x'); return []; } });
  process.env.WA_TRAINER_LINK = '1';
  const lr2 = await TL.turn({ from: NR, text: 'Fragebogen heute 14 Uhr' }, { jetzt: JETZT, wartenMs: 1, senden: async (to, t) => { out.push(t); }, termine: async () => { n++; if (n === 2) throw new Error('x'); return []; } });
  ok('Link-Weg: Aussetzer wiederholt → „kein Termin“ statt Kalender-Fehler', lr2.grund === 'kein_treffer' && !out.some((t) => /Terminkalender/.test(t)));
  try { fs.unlinkSync(tmp); } catch (e) {}
  process.exit(pass ? 0 : 1);
})();
