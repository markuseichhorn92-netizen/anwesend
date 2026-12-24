'use strict';
// A-0687: Tarifwechsel-Regel steht in Lenas Wissen (Datei) und in den Über-Lena-Fakten; nichts Unbelegtes.
const assert = require('assert');
const W = require('../lib/data/lena-wissen.json');
const U = require('../lib/ueberLena');
const regel = W.find((e) => e.id === 'tarifwechsel-regel');
const offen = W.find((e) => e.id === 'tarifwechsel-offen');
assert(regel && offen, 'beide Einträge vorhanden');
[regel, offen].forEach((e) => assert(e.text.length <= 300, e.id + ' zu lang'));
assert(/jederzeit in eine längere Laufzeit/.test(regel.text) && /keine erneute Gebühr/.test(regel.text) && /geht nie/.test(regel.text));
assert(/nie behaupten, ab wann der neue Preis gilt/.test(offen.text) && /Aktionspreise/.test(offen.text));
assert(!/kündigen und neu abschließen/.test(JSON.stringify(W)), 'Wendung löst den Sicherheitsfilter häufiger aus (Test A-0687)');
const f = U.FAKTEN.filter((x) => /^Tarifwechsel:/.test(x));
assert.strictEqual(f.length, 1);
assert(/nicht möglich/.test(f[0]) && /klärt das Team/.test(f[0]));
// Keine Behauptung zu den offenen Punkten
[regel.text, f[0]].forEach((t) => assert(!/ab sofort|ab dem nächsten|beginnt neu|läuft neu/i.test(t)));
// Selbstbedienung: Tarifwechsel-Frage ist keine Kündigung; echte Kündigungswünsche bleiben Kündigungen.
const S = require('../lib/waSelfService');
['Muss ich kündigen und neu abschließen, damit ich in einen günstigeren Tarif komme?', 'Ich will in einen günstigeren Tarif, muss ich dafür kündigen?', 'kann ich kündigen und einen neuen Vertrag mit anderem Tarif machen']
  .forEach((t) => assert.strictEqual(S.detect(t), null, t));
['Ich möchte kündigen', 'Ich will meinen Vertrag kündigen, bin umgezogen', 'Hiermit kündige ich', 'Schickt mir den Kündigungslink', 'Ich kündige weil der Tarif zu teuer ist, Link bitte', 'Wie kann ich kündigen?']
  .forEach((t) => assert.strictEqual(S.detect(t), 'cancel', t));
console.log('tarifwechsel-a0687: ok');
