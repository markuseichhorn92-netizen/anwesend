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
assert(/nie behaupten, ab wann der neue Preis gilt/.test(offen.text) && /Aktionspreise/.test(offen.text) && /kündigen und neu abschließen/.test(offen.text));
const f = U.FAKTEN.filter((x) => /^Tarifwechsel:/.test(x));
assert.strictEqual(f.length, 1);
assert(/nicht möglich/.test(f[0]) && /klärt das Team/.test(f[0]));
// Keine Behauptung zu den offenen Punkten
[regel.text, f[0]].forEach((t) => assert(!/ab sofort|ab dem nächsten|beginnt neu|läuft neu/i.test(t)));
console.log('tarifwechsel-a0687: ok');
