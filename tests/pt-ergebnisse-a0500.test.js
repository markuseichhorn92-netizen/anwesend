'use strict';
// A-0500 Kraftwerte nach dem Probetraining (lib/ptErgebnisse): Kandidat (Magicline-Status), nur neue Biostrength-Werte,
// Entscheidung (Schalter/Einwilligung/keine Werte → nichts), Text ohne erfundene Werte, 7-Tage-Link mit Geburtsdatum.
// Nur erfundene Platzhalterwerte, kein Netz, kein Versand.
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('OK  ' + m); };
const PT = require('../lib/ptErgebnisse');
const mem = require('./_memredis');

const jetzt = Date.parse('2026-12-20T12:00:00Z');
const B = (o) => Object.assign({ category: 'trial', bookingStatus: 'BOOKED', appointmentStatus: 'COMPLETED', startDateTime: '2026-12-19T15:00:00+01:00', endDateTime: '2026-12-19T16:00:00+01:00' }, o);

// (1) Kandidat
ok(PT.kandidat(B(), 'PROSPECT', jetzt).ok, 'abgeschlossenes Probetraining eines Interessenten ist Kandidat');
ok(PT.kandidat(B(), 'PROSPECT', jetzt).terminTag === '2026-12-19', 'Termintag stimmt');
ok(PT.kandidat(B(), 'MEMBER', jetzt).grund === 'kein_interessent', 'Mitglied: kein Kandidat');
ok(PT.kandidat(B({ bookingStatus: 'CANCELED', appointmentStatus: 'CANCELED' }), 'PROSPECT', jetzt).grund === 'abgesagt', 'abgesagt: kein Kandidat');
ok(PT.kandidat(B({ appointmentStatus: 'PLANNED' }), 'PROSPECT', jetzt).grund === 'noch_nicht_vorbei', 'geplant: noch nicht');
ok(PT.kandidat(B({ category: 'analysis' }), 'PROSPECT', jetzt).grund === 'kein_probetraining', 'andere Terminart: nein');
ok(PT.kandidat(B(), 'PROSPECT', Date.parse('2026-12-19T15:30:00Z')).grund === 'zu_frisch', 'weniger als 2 h nach Ende: zu frisch');
ok(PT.kandidat(B(), 'PROSPECT', Date.parse('2026-12-30T12:00:00Z')).grund === 'zu_alt', 'mehr als 4 Tage: zu alt');

// (2) Werte: nur Messungen ab Termintag (Platzhalterwerte)
const werte = { tests: { ergebnisse: [
  { test: '1RM Leg Press Biostrength', geraet: 'Leg Press', ergebnis: '100 kg', datum: '19.12.2026', bewertung: 'Gut' },
  { test: '1RM Chest Press Biostrength', geraet: 'Chest Press', ergebnis: '40,5 kg', datum: '19.12.2026' },
  { test: '1RM Low Row Biostrength', geraet: 'Low Row', ergebnis: '55 kg', datum: '24.06.2025' },
  { test: 'Fitnesstest', geraet: 'Ergometer', ergebnis: '120 W', datum: '19.12.2026' },
] } };
const kraft = PT.kraftFuerTermin(werte, '2026-12-19');
ok(kraft.length === 2, 'nur die 2 neuen Biostrength-Werte (alte Messung und Ausdauertest zählen nicht)');
ok(PT.kraftFuerTermin({ tests: { ergebnisse: [] } }, '2026-12-19').length === 0 && PT.kraftFuerTermin(null, '2026-12-19').length === 0, 'keine Werte → leer');

// (3) Entscheidung
const kand = PT.kandidat(B(), 'PROSPECT', jetzt);
const E = (o) => PT.entscheide(Object.assign({ schalter: true, kand, kraft, einwilligung: null, stop: false, schon: {} }, o));
ok(E({ schalter: false }).grund === 'schalter_aus', 'Schalter aus → nichts');
ok(E({ stop: true }).grund === 'stop', 'STOP → nichts');
ok(E({ kraft: [] }).aktion === 'warten' && E({ kraft: [] }).grund === 'keine_werte', 'keine Werte → warten, nie Ersatztext');
ok(E({}).aktion === 'frage', 'Werte da, keine Einwilligung → nur die Frage');
ok(E({ schon: { frage: true } }).aktion === 'warten', 'Frage schon gestellt → warten (keine Wiederholung)');
ok(E({ einwilligung: 'ja' }).aktion === 'werte', 'Einwilligung Ja → Werte');
ok(E({ einwilligung: 'nein' }).aktion === 'nichts', 'Nein → nichts');
ok(E({ einwilligung: 'ja', schon: { werte: true } }).grund === 'schon_gesendet', 'nur einmal je Termin');
ok(E({ kand: { ok: false, grund: 'abgesagt' }, einwilligung: 'ja' }).aktion === 'nichts', 'kein Kandidat → nichts, auch mit Ja');

// (4) Text
const url = 'https://mitglieder.example/e/' + 'a'.repeat(48);
const t = PT.nachricht({ vorname: 'Test', kraft, url });
ok(/Leg Press|Beinpresse/.test(t) && /100 kg/.test(t) && /40,5 kg/.test(t), 'Werte stehen unverändert im Text');
ok(!/55|120/.test(t.replace(/\d{2}\.\d{2}\.\d{4}/g, '')), 'keine alten/fremden Werte im Text');
ok(t.indexOf(url) > 0 && /7 Tage/.test(t) && /keine ärztliche Beratung/.test(t) && /19\.12\.2026/.test(t), 'Link, 7 Tage, Hinweis, Messdatum');
ok(PT.nachricht({ vorname: 'Test', kraft: [], url }) === '' && PT.nachricht({ kraft, url: '' }) === '', 'ohne Werte oder Link: leerer Text');
ok(PT.TEXT.frageVorlageBody.indexOf('kg') < 0 && !/\d/.test(PT.TEXT.frageVorlageBody.replace(/\{\{1\}\}/, '')), 'Frage-Vorlage enthält keine Werte');

// (5) Link
(async () => {
  const store = mem.create().store;
  const link = await PT.linkErzeugen({ nr: '4711', geburt: '1990-05-17' }, 'https://x.example/e', { store });
  const token = link.split('/').pop();
  ok(/^https:\/\/x\.example\/e\/[a-f0-9]{48}$/.test(link), 'Link-Form');
  ok((await PT.linkPruefen(token, '1990-05-17', { store })).ok, 'richtiges Geburtsdatum öffnet');
  ok((await PT.linkPruefen(token, '1990-05-17', { store })).ok, 'mehrfach nutzbar');
  ok((await PT.linkPruefen(token, '1991-01-01', { store })).grund === 'geburtsdatum', 'falsches Geburtsdatum abgelehnt');
  ok((await PT.linkPruefen('zzz', '1990-05-17', { store })).grund === 'ungueltig', 'Fantasie-Token ungültig');
  for (let i = 0; i < 5; i++) await PT.linkPruefen(token, '2000-01-01', { store });
  ok((await PT.linkPruefen(token, '1990-05-17', { store })).grund === 'abgelaufen', 'nach 5 Fehlversuchen gesperrt');
  ok((await PT.linkErzeugen({ nr: '1', geburt: '' }, null, { store })) === null, 'ohne Geburtsdatum kein Link');
  console.log('\n' + n + ' Prüfungen grün');
})().catch((e) => { console.error(e); process.exit(1); });
