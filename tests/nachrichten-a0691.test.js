'use strict';
// A-0691: Knöpfe behalten Uhrzeiten/Zahlen, Abmelde-Sätze, „nächsten <Wochentag>“, Menü-Datum lesbar
const assert = require('node:assert');
const F = require('../lib/waFormat'); const R = require('../lib/finn/runtime'); const A = require('../lib/abmeldung'); const T = require('../lib/terminAuskunft');
const wahl = (s) => F.takeMarkers('Text [[antworten: ' + s + ']]').choices;
assert.deepStrictEqual(wahl('10:00 Uhr am 28.12. | 11:00 Uhr am 28.12. | 15:00 Uhr am 28.12.'), ['10:00 Uhr am 28.12.', '11:00 Uhr am 28.12.', '15:00 Uhr am 28.12.']);
assert.deepStrictEqual(wahl('30 Minuten | 45 Minuten | 60 Minuten'), ['30 Minuten', '45 Minuten', '60 Minuten']);
assert.deepStrictEqual(wahl('28.12. | 29.12.'), ['28.12.', '29.12.']);
assert.deepStrictEqual(wahl('1. Ja gern | 2. Nein danke'), ['Ja gern', 'Nein danke']);
assert.deepStrictEqual(wahl('1) Mit Trainer | 2) Ohne Trainer'), ['Mit Trainer', 'Ohne Trainer']);
assert.deepStrictEqual(wahl('- Ja | • Nein'), ['Ja', 'Nein']);
assert.deepStrictEqual(wahl('104 Wochen | 52 Wochen'), ['104 Wochen', '52 Wochen']);
if (R.extractChoices) assert.deepStrictEqual(R.extractChoices('x [[antworten: 9:30 Uhr | 15:00 Uhr]]').choices.map((c) => c.label), ['9:30 Uhr', '15:00 Uhr']);
['s t o p', 'Bitte löschen Sie meine Nummer', 'please stop messaging me', 'aufhören', 'Nervt mich nicht mehr', 'Bitte entfernt mich', 'Hört auf!'].forEach((t) => assert.ok(A.erkenne(t), 'Abmeldung nicht erkannt: ' + t));
['Stopp, ich meinte Dienstag', 'Kann ich den Termin abmelden?', 'Ich will mein Training stoppen wegen Knie', 'Ich will nicht aufhören zu trainieren', 'hör auf mit dem Plan', 'Könnt ihr meine Nummer löschen und die neue eintragen?', 'Ich bekomme keine Nachrichten mehr von euch'].forEach((t) => assert.strictEqual(A.erkenne(t), null, 'fälschlich Abmeldung: ' + t));
const do24 = Date.parse('2026-12-24T20:00:00Z');   // Donnerstag
assert.strictEqual(T.lesen('Wer hat nächsten Donnerstag Termin?', do24).tag, '2026-12-31');
assert.strictEqual(T.lesen('wer hat am Donnerstag termin', do24).tag, '2026-12-24');
assert.strictEqual(T.lesen('Wer hat kommenden Montag um 10?', do24).tag, '2026-12-28');
const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../lib/lenaMenue.js'), 'utf8');
assert.ok(!/kündbar zum ' \+ c\.nextCancellationDate/.test(src) && !/läuft bis zum ' \+ bis \+/.test(src), 'Menü zeigt Datum roh');
console.log('nachrichten-a0691: ok');
// Foto eines Kündigungsschreibens → feste Antwort, nie „ist gekündigt“
{
  const B = require('../lib/waBild');
  const bt = (art, b, cap) => ({ text: B.gespraechsText({ bilder: [{ art: art, beschreibung: b }] }, cap || '', false), arten: [art] });
  assert.ok(B.kuendigungsFoto(bt('vertrag', 'Brief an Fit-Inn Trier: Kündigung der Mitgliedschaft zum 31.01.2027')));
  assert.ok(B.kuendigungsFoto(bt('sonstiges', 'Handschriftlicher Zettel: Hiermit kündige ich meinen Vertrag')));
  assert.ok(!B.kuendigungsFoto(bt('vertrag', 'Schreiben von Fit-Inn Trier: Kündigungsbestätigung, Vertragsende 30.06.2027.')));
  assert.ok(!B.kuendigungsFoto(bt('geraet', 'Beinpresse', 'Ich will nicht kündigen, wie stelle ich das ein?')));
  assert.ok(!B.kuendigungsFoto(bt('screenshot', 'App-Bildschirm Trainingsplan', 'Kündigung der App?')));
  assert.ok(/weder eintragen noch bestätigen/.test(B.TXT.kuendigungsFoto) && !/ist gekündigt/.test(B.TXT.kuendigungsFoto));
  const wa = require('node:fs').readFileSync(require('node:path').join(__dirname, '../lib/waAssistant.js'), 'utf8');
  assert.ok(/bild_kuendigung/.test(wa) && /!aendernWish && !msg\.image\)/.test(wa));
  console.log('nachrichten-a0691 (Foto): ok');
}
{
  const B = require('../lib/waBild');
  const t = B.gespraechsText({ bilder: [{ art: 'vertrag', beschreibung: 'Kündigungsschreiben an Fit-Inn Trier, Kündigung zum 31.01.2027, Bitte um schriftliche Bestätigung' }] }, '', false);
  assert.ok(B.kuendigungsFoto({ text: t, arten: ['vertrag'] }), 'Schreiben mit Bitte um Bestätigung');
}
