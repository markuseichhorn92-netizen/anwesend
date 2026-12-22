'use strict';
// A-0576: Ein höfliches Nein ist nie ein Ja – gemeinsame Deutung lib/jaNein.js.
const assert = require('node:assert');
const J = require('../lib/jaNein');

const JA = ['Ja', 'ja bitte', 'Ja, gerne!', 'Ja gerne 😊', 'jo', 'Jep', 'jaa', 'Gerne', 'sehr gerne', 'Ja, schick sie mir', 'ja mach das', 'Ok', 'okay 👍', '👍', 'klar', 'na klar', 'Passt', 'Bitte', 'genau',
  'Ok mach das bitte', 'Auf jeden Fall', 'einverstanden', 'Aber gerne!', 'Ja, kein Problem', 'ok, warum nicht', 'mach ruhig', 'Alles klar, danke', 'Ja, hab nichts dagegen', 'trag ein', 'Ja mach rein für mein Knie'];
const NEIN = ['Nein', 'nein danke', 'Nee', 'nö', 'NÖÖ', 'ne danke', 'Bitte nicht', 'bitte nicht!', 'Ok, lieber nicht', 'okay, dann lieber nicht'.replace('dann ', ''), 'lieber nicht', 'doch nicht', 'ok doch nicht',
  'Möchte ich nicht', 'Das möchte ich bitte nicht', 'ich will das nicht', 'brauche ich nicht', 'kein Interesse', 'Danke, kein Bedarf', 'lass mal', 'ne lass mal', 'Ok lass gut sein', 'auf keinen Fall', 'net', 'bitte net',
  '👎', 'Nein, das passt so', 'nicht nötig', 'schick mir das nicht', 'mach das bitte nicht', 'klar, lieber nicht', 'Nein ich will meine Werte nicht bekommen'];
const NIE_JA = ['ok, aber nicht so', 'ja, aber nicht heute', 'ja lieber nicht', 'ja nein', 'ja, aber später', 'ok aber erst morgen', 'Ja, aber ohne Gewichte', 'gerne, aber einen anderen', 'ok wann habt ihr offen?', 'bitte ruf mich an',
  'bitte später', 'klar ist das nicht', 'passt nicht', 'passt mir nicht', 'stimmt nicht', 'genau das will ich nicht', 'ja, wenn es nichts kostet', 'vielleicht', 'eher nicht', 'eigentlich nicht', 'weiß nicht', 'ich weiß nicht',
  'jein', 'okay und was kostet das?', 'ja?', 'gern nicht', 'ok nein', 'mach das nicht', 'bitte keine Werte schicken', 'ja ne, eher nicht', 'Okay, dann bitte nicht mehr', 'ich habe morgen Rückentraining', '', null, undefined, '???'];

JA.forEach((s) => assert.strictEqual(J.deute(s), 'ja', 'Ja erwartet: ' + s));
NEIN.forEach((s) => assert.strictEqual(J.deute(s), 'nein', 'Nein erwartet: ' + s + ' → ' + J.deute(s)));
NIE_JA.forEach((s) => assert.notStrictEqual(J.deute(s), 'ja', 'darf nie Ja sein: ' + s));

// Einwilligung: strenger – nur eindeutiges Ja
['Ja', 'ja gerne', 'Ja, einverstanden', 'Gerne', 'Ja, schick sie mir', 'ich bin einverstanden', 'Ja klar'].forEach((s) => assert.strictEqual(J.einwilligung(s), 'ja', s));
['ok', 'Okay', 'klar', 'passt', '👍', 'bitte', 'genau', 'alles klar', 'Ja hallo wollte wegen dem Vertrag fragen', 'ja, aber nur Kraft'].forEach((s) => assert.strictEqual(J.einwilligung(s), 'unklar', s));
NEIN.forEach((s) => assert.strictEqual(J.einwilligung(s), 'nein', s));
NIE_JA.forEach((s) => assert.notStrictEqual(J.einwilligung(s), 'ja', s));
// lange Nachrichten sind keine Ja/Nein-Antwort
assert.strictEqual(J.deute('Ja also ich wollte eigentlich mal nachfragen, ob ihr am Samstag auch bis abends geöffnet habt und ob David da ist'), null);
console.log('ja-nein-a0576: ok (' + (JA.length + NEIN.length + NIE_JA.length) + ' Sätze)');

// ── Abläufe: höfliches Nein führt nirgends zur Aktion ──
const PF = require('../lib/waPlanFlow');
const PBe = require('../lib/waPlanBeschwerden');
const PP = require('../lib/waPlanProfil');
const BS = require('../lib/waBeschwerden');
const KAT = require('../lib/waTrainingsplan').KAT;
['ok, lieber nicht', 'bitte nicht', 'ok, aber nicht so', 'ja, aber nicht heute', 'passt nicht'].forEach((s) => {
  assert.notStrictEqual(PBe.schnell(s), 'ja', 'Plan trotz Beschwerden: ' + s);
  ['setzen', 'entfernen'].forEach((a) => assert.notStrictEqual(BS.antwortAuf(s, { aktion: a }), 'ja', 'Beschwerde ' + a + ': ' + s));
  const [alt, neu] = KAT.basis;
  const ersetzen = PF.route([{ role: 'assistant', text: PF.replaceChoice({ name: alt.name, bis: '2027-01-31' }, neu.name).text }], s, KAT);
  assert(!ersetzen || ersetzen.mode === 'keep', 'Plan ersetzen: ' + s + ' → ' + JSON.stringify(ersetzen));
  const zusage = PF.route([{ role: 'assistant', text: PF.CONFIRM_MARK + ' ' + neu.name }], s, KAT);
  assert(!zusage || zusage.mode === 'no', 'Plan zusagen: ' + s + ' → ' + JSON.stringify(zusage));
  const profil = PP.route([{ role: 'assistant', text: PP.PROFILE_MARK }], s);
  assert(!profil || profil.kind !== 'ok', 'Profil bestätigen: ' + s);
});
assert.strictEqual(BS.antwortAuf('Bitte nicht', { aktion: 'setzen' }), 'nein');
assert.strictEqual(BS.antwortAuf('ja mach das bitte', { aktion: 'setzen' }), 'ja');
assert.strictEqual(PBe.schnell('ja mach das'), 'ja');
// „ja, aber einen anderen“ = anderer Plan, nicht Zusage
assert.strictEqual(PF.route([{ role: 'assistant', text: PF.CONFIRM_MARK + ' ' + KAT.basis[1].name }], 'ja, aber einen anderen', KAT).mode, 'other');
console.log('ja-nein-a0576 Abläufe: ok');
