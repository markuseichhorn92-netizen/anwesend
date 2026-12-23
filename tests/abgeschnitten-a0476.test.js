'use strict';
// A-0476 Regressionstest: 19.12.2026 08:07 schickte Lena auf „Schick mir meine Ergebnisse“ einen langen Überblick
// (≈1070 Zeichen) mit 3 Antwort-Knöpfen. Der Text über den Knöpfen wurde bei 1000 Zeichen hart gekappt („… vom Traini“),
// und statt des Bericht-Links kam der ganze Bericht als Text (Wort „Ergebnisse“ wurde nicht als Bericht-Wunsch erkannt).
// Erwartet jetzt: (1) nichts wird abgeschnitten – langer Text geht vorab als normale Nachricht, die Knöpfe hängen am Schluss;
// (2) „Schick mir meine Ergebnisse“ → fester Bericht-Ablauf; (3) Bericht-Antwort = kurze Einordnung (2–4 Sätze) + echter Link.
// Nur erfundene Testdaten, kein echtes Netz.
process.env.TWILIO_ACCOUNT_SID = 'ACtest0476'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_WHATSAPP_FROM = '+4900000000';
delete process.env.WHATSAPP_TOKEN; delete process.env.WHATSAPP_PHONE_NUMBER_ID;
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('OK  ' + m); };

const gesendet = [];
global.fetch = async (url, o) => {
  const p = new URLSearchParams(String(o && o.body || ''));
  gesendet.push({ body: p.get('Body'), content: p.get('ContentSid'), vars: p.get('ContentVariables') ? JSON.parse(p.get('ContentVariables')) : null });
  return { ok: true, status: 201, text: async () => JSON.stringify({ sid: 'SM' + gesendet.length }) };
};
const WA = require('../lib/whatsapp');
const WB = require('../lib/waBericht');

// Genau der Text vom 19.12. 08:07 (Zahlen erfunden/gerundet, Aufbau und Länge wie das Original)
const ORIGINAL = 'Gerne – hier dein Überblick:\n\n'
  + '*Gewicht:* 95 kg (17.12.2026) – du bist auf dem Weg zu deinem Ziel von 85 kg, brauchst aber noch etwas Geduld und Regelmäßigkeit. Dein *Körperfett* lag zuletzt bei 23,1 % (01.06.2026) – etwas über dem Idealbereich, aber mit mehr Training und einer ausgewogenen Ernährung machbar.\n\n'
  + '*Training:* In den letzten 4 Wochen warst du 5-mal da, davor 9-mal – das ist etwas weniger als dein Plan von 2×/Woche. Dein letzter Besuch war gestern (18.12.2026) 💪. Dein aktueller Plan „Fit-Inn · Abnehmen · Anfänger · 45 Min" läuft noch bis 29.01.2027.\n\n'
  + '*Kraft & Ausdauer:* Deine letzten Tests sind von Juni/August 2025 – eine neue Messung würde dir zeigen, wie viel du seitdem gewonnen hast. Wenn du magst, können wir das mit einem Trainer besprechen.\n\n'
  + '*Ernährung:* Leichtes Kaloriendefizit statt Crash-Diät, zu jeder Mahlzeit Eiweiß, viel Gemüse und weniger zuckerhaltige Getränke – das passt zu deinem Ziel und deinem stressigen Alltag.\n\n'
  + 'Was hält dich im Moment am ehesten vom Training ab?';
const OPT = [{ id: 'opt_1', title: 'Zeit' }, { id: 'opt_2', title: 'Motivation' }, { id: 'opt_3', title: 'Etwas anderes' }];

(async () => {
  ok(ORIGINAL.length > 1000, 'Fall vom 19.12.: Text länger als 1000 Zeichen (' + ORIGINAL.length + ')');

  // 1) Knöpfe: nichts abgeschnitten
  const r = await WA.sendButtons('+4915100000000', { body: ORIGINAL, options: OPT });
  ok(r && r.ok, 'Versand mit Knöpfen klappt');
  ok(gesendet.length === 2, 'zwei Nachrichten: Text vorab + Schluss mit Knöpfen (' + gesendet.length + ')');
  ok(gesendet[0].body && !gesendet[0].content, 'erste Nachricht = normaler Text');
  ok(gesendet[1].content && gesendet[1].vars && gesendet[1].vars[1], 'zweite Nachricht = Knopf-Vorlage');
  const knopfText = gesendet[1].vars[1];
  ok(knopfText.length <= 1000, 'Text über den Knöpfen ≤ 1000 Zeichen');
  ok(/vom Training ab\?$/.test(knopfText), 'Frage am Schluss steht vollständig über den Knöpfen („… vom Training ab?“)');
  ok(gesendet[0].body + '\n\n' + knopfText === ORIGINAL, 'beide Teile zusammen = Originaltext, kein Zeichen verloren');
  ok(gesendet[1].vars[2] === 'Zeit' && gesendet[1].vars[4] === 'Etwas anderes', 'Knöpfe unverändert');

  // kurzer Text bleibt EINE Nachricht
  gesendet.length = 0;
  await WA.sendButtons('+4915100000000', { body: 'Was passt besser zu dir gerade?', options: OPT });
  ok(gesendet.length === 1 && gesendet[0].content, 'kurzer Text: weiter genau eine Knopf-Nachricht');

  // langer Freitext (> 1600) wird geteilt statt gekappt
  gesendet.length = 0;
  const lang = (ORIGINAL + '\n\n').repeat(2).trim();
  await WA.sendText('+4915100000000', lang);
  ok(gesendet.length === 2 && gesendet.every((g) => g.body.length <= 1600), 'Freitext > 1600 Zeichen: 2 Nachrichten, keine gekappt');
  ok(gesendet.map((g) => g.body).join('\n\n') === lang, 'Freitext vollständig');

  // ein einziger Riesen-Absatz ohne Absatzwechsel: an Satzende teilen
  const block = ('Das ist ein Satz mit etwas Inhalt. ').repeat(40).trim() + ' Was meinst du?';
  const tk = WA.teileFuerKnoepfe(block);
  ok(tk.knopf.length <= 1000 && tk.vorab.length >= 1 && (tk.vorab.join(' ') + ' ' + tk.knopf) === block, 'Block ohne Absätze: an Satzende geteilt, vollständig');

  // 2) „Schick mir meine Ergebnisse“ = Bericht-Wunsch (fester Ablauf mit Link statt Modell-Text)
  ['Schick mir meine Ergebnisse', 'meine Ergebnisse', 'Kannst du mir meine Ergebnisse schicken?', 'Ergebnisse bitte'].forEach((t) => ok(WB.detect(t), 'erkannt: ' + t));
  ['Was ist das Ergebnis vom Gewinnspiel?', 'Ergebnis vom Bluttest beim Arzt', 'Zum Beispiel mein Kursplan'].forEach((t) => ok(!WB.detect(t), 'nicht erkannt: ' + t));
  ok(/Ergebnisse/.test(WB.SYS_LINE) && /nie selbst als langen Text/.test(WB.SYS_LINE), 'Lena-Anweisung: Ergebnisse → mein_bericht, nie langer Text');

  // 3) Antwort = kurze Einordnung + echter Link (Nachtrag Markus 08:09)
  const b = {
    name: 'Max', fazit: { satz: 'Gute Basis – jetzt zählt die Regelmäßigkeit.' },
    staerken: [{ titel: 'Du hast einen aktuellen Plan', text: '„Abnehmen · Anfänger“ gilt bis 29.01.2027.' }],
    baustellen: [{ titel: 'Training unter Plan', text: 'x' }],
    tun: { training: ['Trag dir 2 feste Trainingstage pro Woche in den Kalender – wie Termine, die man nicht absagt.'] },
  };
  const url = 'https://mitglieder.example/a/TESTTOKEN0476';
  const txt = WB._intern.linkText(url, true, b);
  const vorweg = txt.split(url)[0];
  const saetze = vorweg.split(/(?<=[.!?])\s+/).filter((s) => s.trim() && !/^Alles im Detail/.test(s));
  ok(txt.indexOf(url) > 0, 'echter Link steht im Text (vom System, nicht abgetippt)');
  ok(saetze.length >= 2 && saetze.length <= 4, 'kurze Einordnung vor dem Link: ' + saetze.length + ' Sätze');
  ok(/Max, kurz vorweg: gute Basis/.test(txt) && /Dein nächster Hebel: Trag dir 2 feste/.test(txt), 'Einordnung persönlich, mit nächstem Schritt');
  ok(txt.length < 1000, 'ganze Bericht-Antwort < 1000 Zeichen (' + txt.length + ') – kein Teilen nötig');
  ok(!/diagnos|krank|übergewicht|adipos/i.test(txt), 'keine Diagnose-Wörter');
  ok(!/Gewicht:|Körperfett lag/.test(txt), 'kein Bericht als langer Text im Chat');
  ok(/^Hier ist dein persönlicher Fit-Inn-Bericht: /.test(WB._intern.linkText(url, true, null)), 'ohne Bericht-Daten: alter Link-Text bleibt');
  console.log('\nA-0476 abgeschnitten: ' + n + ' Prüfungen OK');
})().catch((e) => { console.error('FEHLER', e && e.message); process.exit(1); });
