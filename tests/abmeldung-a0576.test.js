'use strict';
// A-0576: Abmeldung in natürlichen Sätzen erkennen – und Harmloses in Ruhe lassen.
const assert = require('node:assert');
const { erkenne } = require('../lib/abmeldung');
const KLAR = ['Stop', 'STOPP', 'stop.', 'Stop bitte', 'Bitte stoppen', 'stopp danke', 'STOP STOP STOP', 'Abmelden', 'bitte abmelden', 'Hallo, bitte abmelden. Danke', 'Abmeldung', 'abbestellen', 'unsubscribe',
  'keine Nachrichten', 'Keine Nachrichten mehr', 'Bitte keine Nachrichten mehr', 'bitte keine weiteren Nachrichten', 'Bitte keine WhatsApp mehr', 'Bitte keine Werbung mehr!', 'Ich möchte keine Nachrichten mehr bekommen',
  'Ich will keine Nachrichten mehr von euch', 'ich möchte keine WhatsApp Nachrichten mehr erhalten', 'Bitte schickt mir keine Nachrichten mehr', 'Schreibt mir bitte nicht mehr', 'schreib mir nicht mehr', 'Bitte nicht mehr schreiben',
  'nicht mehr anschreiben bitte', 'Kontaktiert mich nicht mehr', 'Schickt mir nichts mehr', 'Hört auf mir zu schreiben', 'Hör bitte auf mir Nachrichten zu schicken', 'Lasst mich in Ruhe', 'lass mich bitte in Ruhe',
  'Nehmt mich aus dem Verteiler', 'Bitte löscht meine Nummer: Nummer bitte aus der WhatsApp Liste, löscht mich aus dem Verteiler', 'Ich möchte mich abmelden', 'Ich möchte mich von den Nachrichten abmelden',
  'Newsletter abbestellen', 'Ich möchte die WhatsApp Nachrichten abbestellen', 'Stoppt bitte die Nachrichten', 'Hallo, ich habe kein Interesse mehr. Bitte schreibt mir nicht mehr. Danke', 'Bitte keine Erinnerungen mehr', 'Meldet mich bitte ab'];
const FRAGE = ['Bitte keine Werbung mehr, aber wann habt ihr morgen offen?', 'Schreibt mir bitte nicht mehr. Wie kann ich kündigen?'];
const HARMLOS = ['Ich bekomme keine Nachrichten mehr', 'Warum bekomme ich keine Nachrichten mehr?', 'Ich habe keine Nachricht bekommen', 'Es kommen keine Erinnerungen mehr an', 'Seit gestern keine Nachrichten mehr bekommen',
  'Stopp, ich meinte Dienstag', 'Stop, doch lieber 18 Uhr', 'Wie stoppe ich das Laufband?', 'Ich möchte mich vom Probetraining abmelden', 'Bitte meinen Termin abmelden', 'Ich möchte mich vom Studio abmelden',
  'Ich will meine Mitgliedschaft abmelden', 'Kann ich meinen Trainingsplan stoppen?', 'Ich kann heute nicht mehr schreiben', 'Ich schreibe dir morgen nicht mehr', 'Ich schaffe es nicht mehr zum Training', 'Nein danke', 'Bitte nicht',
  'Ich möchte keinen Termin mehr', 'Keine Zeit mehr heute', 'Ich habe keine Lust mehr auf Cardio', 'Ich will nicht mehr so viele Übungen', 'Ja', 'Start', 'ok', '', null, 'Ich kann das Gewicht nicht mehr halten',
  'Habt ihr keine Angebote mehr?', 'Ich brauche keine Tipps, sondern einen Termin', 'Keine Nachricht von David bisher', 'Ihr habt mir keine Nachricht geschickt', 'Ich habe keine Infos zu meinem Termin', 'Bitte keine Übungen mehr für den Rücken', 'ja bitte keine Kniebeugen mehr', 'Gibt es keine Tipps mehr zur Ernährung?', 'Kannst du mir nicht mehr Übungen schicken?', 'Meine Nummer hat sich geändert', 'Der Vertrag soll stoppen', 'Bitte nicht so viel Gewicht, schick mir einen leichteren Plan'];
let rot = 0;
const pruefe = (l, soll) => l.forEach((s) => { const i = erkenne(s); if (i !== soll) { rot++; console.log('FALSCH: „' + s + '“ → ' + i + ', erwartet ' + soll); } });
pruefe(KLAR, 'klar'); pruefe(FRAGE, 'mit_frage'); pruefe(HARMLOS, null);
assert.strictEqual(rot, 0, rot + ' Sätze falsch erkannt');
console.log('abmeldung-a0576: ok (' + (KLAR.length + FRAGE.length + HARMLOS.length) + ' Sätze)');
