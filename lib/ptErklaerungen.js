'use strict';
/**
 * A-0575 Erklärungs-Tabelle für die Ergebnisseite nach dem Probetraining.
 *
 * HIER werden die Texte gepflegt: je Messwert „Was bedeutet das?“ (bedeutung) und „Was kannst du tun?“ (tipp).
 * Die Seite (lib/ptErgebnisSeite.js) übernimmt sie beim Start, sonst muss nichts angepasst werden.
 *
 * Regeln für neue oder geänderte Texte:
 *  - Alltagssprache, Du-Form, höchstens vier kurze Sätze je Feld.
 *  - Keine Diagnose, kein Heilversprechen, kein „gut/schlecht“ über den Menschen. Einordnen macht ein Trainer im Gespräch (Markus, A-0518).
 *  - Gesundheitsaussagen nur mit Quelle: Kürzel in `quellen` eintragen, Fundstelle in QUELLEN. Die Quellen gehen NICHT auf die Seite,
 *    sie stehen hier und in docs/PT-ERGEBNISSE.md.
 *  - tests/pt-erklaerungen-a0575.test.js prüft, dass jeder Wert aus lib/ptErgebnisse.js und jedes Gerät aus lib/waBericht.js einen Text hat.
 */

/** Körperwerte. Schlüssel = `key` aus lib/ptErgebnisse.js (KOERPER). `bild`: 'anteil' = Anteil am Gewicht, 'bmi' = WHO-Skala, sonst kein Bild. */
const KOERPER = {
  gewicht: {
    kurz: 'Alles zusammen am Tag der Messung',
    bedeutung: 'Hier zählt alles mit: Muskeln, Fett, Wasser und Knochen. Woraus sich dein Gewicht zusammensetzt, zeigen erst die anderen Werte.',
    tipp: 'Wieg dich möglichst immer unter gleichen Bedingungen, zum Beispiel morgens vor dem Frühstück. So siehst du, wohin es über mehrere Wochen geht. Ein einzelner Tag sagt wenig.',
    quellen: ['bia'],
  },
  kfa: {
    kurz: 'Anteil von Fettgewebe an deinem Gewicht', bild: 'anteil',
    bedeutung: 'Dein Körper braucht Fett: Es speichert Energie, polstert und hält warm. Männer haben meist einen niedrigeren Anteil als Frauen. Vergleiche dich deshalb lieber mit dir selbst als mit anderen.',
    tipp: 'Wenn du den Anteil senken möchtest, hilft regelmäßige Bewegung zusammen mit einer passenden Ernährung. Das braucht Zeit. Schau auf den Verlauf, nicht auf eine einzelne Messung.',
    quellen: ['fett', 'grundumsatz', 'muskeln'],
  },
  muskel: {
    kurz: 'So viel Muskelmasse steckt in deinem Körper', bild: 'anteil',
    bedeutung: 'Muskeln bewegen dich und verbrauchen auch in Ruhe Energie. Ab etwa 30 Jahren nimmt die Muskelmasse nach und nach ab.',
    tipp: 'Krafttraining baut Muskeln auf, auch noch im hohen Alter. Empfohlen sind mindestens zwei Tage pro Woche mit Übungen für alle großen Muskelgruppen.',
    quellen: ['muskeln', 'alter', 'who'],
  },
  wasser: {
    kurz: 'So viel Wasser steckt in deinem Körper', bild: 'anteil',
    bedeutung: 'Bei Erwachsenen macht Wasser etwa die Hälfte bis zwei Drittel des Gewichts aus. Fettgewebe enthält weniger Wasser als Muskeln. Der Wert hängt also auch davon ab, wie dein Körper aufgebaut ist.',
    tipp: 'Trink über den Tag verteilt mindestens 1,5 Liter, bei Hitze und beim Sport mehr. Hast du ärztlich eine andere Trinkmenge bekommen, gilt die.',
    quellen: ['wasser', 'trinken'],
  },
  visz: {
    kurz: 'Fett in der Bauchhöhle, rund um die Organe',
    bedeutung: 'Eine gewisse Menge davon ist natürlich und schützt deine Organe. Viel Bauchfett wird mit einem höheren Risiko für Herz-Kreislauf-Erkrankungen in Verbindung gebracht. Das Gerät gibt hier eine eigene Kennzahl aus. Was sie bei dir heißt, bespricht ein Trainer mit dir.',
    tipp: 'Nur am Bauch abzunehmen klappt leider nicht. Ausdauer, Krafttraining und viel Bewegung im Alltag senken das Körperfett insgesamt, und meist wird dabei auch das Bauchfett weniger. Machst du dir Sorgen, sprich mit deiner Arztpraxis.',
    quellen: ['bauchfett', 'adipositas'],
  },
  grundumsatz: {
    kurz: 'Energie, die dein Körper am Tag in völliger Ruhe braucht',
    bedeutung: 'Atmung, Herzschlag, Körpertemperatur: Auch wenn du nur liegst, verbraucht dein Körper Energie. Das macht meist rund 60 Prozent des gesamten Tagesverbrauchs aus. Der Wert hängt unter anderem von Alter, Geschlecht, Gewicht und Muskelmasse ab.',
    tipp: 'Das ist keine Kalorienvorgabe: Alles, was du dich am Tag bewegst, kommt noch dazu. Mehr Muskeln heben den Grundumsatz etwas an.',
    quellen: ['grundumsatz', 'umsatznrw', 'muskeln'],
  },
  bmi: {
    kurz: 'Dein Gewicht im Verhältnis zu deiner Größe', bild: 'bmi',
    bedeutung: 'Der BMI ist nur ein grober Anhaltspunkt. Alter, Körperbau und Muskeln berücksichtigt er nicht. Wer viele Muskeln hat, kann einen hohen BMI haben, ohne zu viel Fett zu haben.',
    tipp: 'Schau ihn dir nie allein an, sondern zusammen mit Körperfett und Muskelmasse. Bei Fragen zu deinem Gewicht hilft dir deine Arztpraxis weiter.',
    quellen: ['bmi'],
  },
};

/** Kraftwerte. Schlüssel = deutscher Gerätename aus lib/waBericht.js (geraetName). `kurz` = Muskeln laut Technogym-Katalog. */
const KRAFT = {
  'Beinpresse': {
    kurz: 'Oberschenkel und Gesäß',
    bedeutung: 'So kräftig drücken deine Beine. Diese Kraft brauchst du beim Aufstehen, Treppensteigen und Heben.',
    tipp: 'Nimm Bauch und Rücken dazu. Dann ist auch dein Rumpf dran, der beim Heben mitarbeitet.',
    quellen: ['geraete'],
  },
  'Brustpresse': {
    kurz: 'Brust, Schultern und Rückseite der Oberarme',
    bedeutung: 'So kräftig drückst du etwas von dir weg, zum Beispiel eine schwere Tür.',
    tipp: 'Rudern passt gut dazu: Dort ziehst du, statt zu drücken, und trainierst den Rücken.',
    quellen: ['geraete'],
  },
  'Rudern': {
    kurz: 'Rücken und Vorderseite der Oberarme',
    bedeutung: 'So kräftig ziehst du etwas zu dir heran, zum Beispiel eine volle Kiste aus dem Kofferraum.',
    tipp: 'Die Brustpresse passt gut dazu: Dort drückst du, statt zu ziehen, und trainierst die Brust.',
    quellen: ['geraete'],
  },
  'Latzug': {
    kurz: 'Breiter Rückenmuskel und Vorderseite der Oberarme',
    bedeutung: 'So kräftig ziehst du etwas von oben zu dir herunter, ähnlich wie bei einem Klimmzug.',
    tipp: 'Die Schulterpresse passt gut dazu: Dort drückst du nach oben, statt nach unten zu ziehen.',
    quellen: ['geraete'],
  },
  'Rückenstrecker': {
    kurz: 'Unterer Rücken',
    bedeutung: 'So kräftig richtest du deinen Oberkörper auf. Das brauchst du bei jedem Bücken und Heben.',
    tipp: 'Trainiere den Bauch gleich mit, er ist die Gegenseite. Hast du Rückenschmerzen, sag uns das bitte vor dem Training.',
    quellen: ['geraete'],
  },
  'Beinstrecker': {
    kurz: 'Vorderseite der Oberschenkel',
    bedeutung: 'So kräftig streckst du deine Knie. Das brauchst du auf der Treppe und beim Radfahren.',
    tipp: 'Der Beinbeuger passt gut dazu: Er trainiert die Rückseite der Oberschenkel.',
    quellen: ['geraete'],
  },
  'Beinbeuger': {
    kurz: 'Rückseite der Oberschenkel',
    bedeutung: 'So kräftig beugst du deine Knie. Das brauchst du beim Gehen und Laufen.',
    tipp: 'Der Beinstrecker passt gut dazu: Er trainiert die Vorderseite der Oberschenkel.',
    quellen: ['geraete'],
  },
  'Schulterpresse': {
    kurz: 'Schultern, Nacken und Rückseite der Oberarme',
    bedeutung: 'So kräftig drückst du etwas über den Kopf, zum Beispiel eine Kiste ins obere Regal.',
    tipp: 'Der Latzug passt gut dazu: Dort ziehst du nach unten, statt nach oben zu drücken.',
    quellen: ['geraete'],
  },
  'Butterfly': {
    kurz: 'Brust',
    bedeutung: 'So kräftig führst du deine Arme vor dem Körper zusammen, wie bei einer Umarmung.',
    tipp: 'Nimm eine Übung für den oberen Rücken dazu, zum Beispiel Rudern.',
    quellen: ['geraete'],
  },
  'Bauch': {
    kurz: 'Gerade und schräge Bauchmuskeln, Hüftbeuger',
    bedeutung: 'So kräftig beugst du deinen Oberkörper nach vorn, zum Beispiel wenn du dich aus dem Liegen aufsetzt.',
    tipp: 'Trainiere den unteren Rücken gleich mit, er ist die Gegenseite.',
    quellen: ['geraete'],
  },
  'Abduktoren': {
    kurz: 'Gesäß und Außenseite der Hüfte',
    bedeutung: 'So kräftig drückst du deine Beine nach außen. Diese Muskeln arbeiten auch mit, wenn du auf einem Bein stehst.',
    tipp: 'Die Adduktoren passen gut dazu: Sie sitzen auf der Innenseite der Oberschenkel.',
    quellen: ['geraete'],
  },
  'Adduktoren': {
    kurz: 'Innenseite der Oberschenkel',
    bedeutung: 'So kräftig drückst du deine Beine zusammen. Das brauchst du zum Beispiel beim Brustschwimmen.',
    tipp: 'Die Abduktoren passen gut dazu: Sie sitzen an der Außenseite der Hüfte.',
    quellen: ['geraete'],
  },
  'Reverse Fly': {
    kurz: 'Oberer Rücken und Schultern',
    bedeutung: 'So kräftig führst du deine Arme nach hinten auseinander, als würdest du sie weit öffnen.',
    tipp: 'Nimm eine Übung für die Brust dazu, zum Beispiel die Brustpresse.',
    quellen: ['geraete'],
  },
  'Trizeps': {
    kurz: 'Rückseite der Oberarme',
    bedeutung: 'So kräftig streckst du deine Ellenbogen, zum Beispiel wenn du dich von einem Stuhl hochdrückst.',
    tipp: 'Trainiere den Bizeps gleich mit, er ist die Gegenseite.',
    quellen: ['geraete'],
  },
  'Bizeps': {
    kurz: 'Vorderseite der Oberarme',
    bedeutung: 'So kräftig beugst du deine Ellenbogen, zum Beispiel wenn du eine Kiste anhebst und trägst.',
    tipp: 'Trainiere den Trizeps gleich mit, er ist die Gegenseite.',
    quellen: ['geraete'],
  },
  'Kniebeuge': {
    kurz: 'Beine und Gesäß',
    bedeutung: 'So kräftig drückst du dich aus der Hocke nach oben. Das brauchst du beim Aufstehen und beim Heben.',
    tipp: 'Lass dir die Ausführung zeigen, bevor du schwerer wirst. Ein Trainer schaut gern drüber.',
    quellen: ['ohne'],   // Gerät steht nicht im ausgewerteten Katalog
  },
};

/** Sicherer Text für alles, was (noch) nicht in der Tabelle steht. Verspricht nichts über Muskeln oder Nutzen. */
const UNBEKANNT = {
  kraft: {
    kurz: '',
    bedeutung: 'Das ist deine geschätzte Kraft an diesem Gerät für eine einzelne Wiederholung.',
    tipp: 'Frag im Studio, welche Muskeln du hier trainierst. Ein Trainer zeigt es dir gern direkt am Gerät.',
    quellen: ['1rm'],
  },
  koerper: {
    kurz: '',
    bedeutung: 'Dieser Wert stammt aus deiner Körperanalyse am Tag der Messung.',
    tipp: 'Frag im Studio nach. Ein Trainer erklärt dir gern, was er für dein Ziel heißt.',
    quellen: ['bia'],
  },
};

/** Texte, die für einen ganzen Abschnitt gelten. */
const ALLGEMEIN = {
  kraft: {
    bedeutung: 'Jeder Wert zeigt dein geschätztes Höchstgewicht für eine einzelne Wiederholung. Die Balken zeigen nur, wie deine Geräte zueinander stehen, nicht, ob ein Wert gut oder schlecht ist. Dass die Beine mehr schaffen als die Arme, ist ganz normal.',
    training: 'Empfohlen sind mindestens zwei Krafttage pro Woche für alle großen Muskelgruppen. Fang leicht an und steigere dich langsam. Etwas Bewegung ist immer besser als keine.',
    quellen: ['1rm', 'who'],
  },
  koerper: {
    bedeutung: 'Bei der Messung fließt ein schwacher Strom durch deinen Körper. Daraus berechnet das Gerät, wie viel Fett, Muskeln und Wasser du ungefähr hast. Das sind Messwerte, keine Diagnose. Sie schwanken je nach Tageszeit, Essen und Trinken.',
    anteile: 'Die Anteile ergeben zusammen nicht 100 Prozent, weil Wasser auch in Muskeln und Fett steckt.',
    quellen: ['bia', 'wasser'],
  },
  naechste: {
    titel: 'So wird deine nächste Messung vergleichbar',
    punkte: ['3 Stunden vorher nichts essen, 1 Stunde vorher nichts trinken', '24 Stunden vorher kein Alkohol', 'Am Tag davor nicht in die Sauna', 'In den Stunden davor kein anstrengender Sport', 'Direkt vorher zur Toilette und keine Hautcreme benutzen'],
    quellen: ['bia'],
  },
  bmi: {
    erwachsene: 'Einteilung der WHO für Erwachsene: unter 18,5 Untergewicht, ab 18,5 Normalgewicht, ab 25 Übergewicht, ab 30 starkes Übergewicht. Nur zur Orientierung, kein Ersatz für ärztliche Beratung.',
    jugend: 'Die übliche BMI-Einteilung gilt nur für Erwachsene. Unter 18 gibt es eigene Tabellen, deshalb steht hier keine Skala.',
    quellen: ['bmi'],
  },
};

/** Fundstellen (gelesen am 22.12.2026). Nur für Pflege und Prüfung, nie auf der Seite. */
const QUELLEN = {
  bmi: 'Österreichisches Gesundheitsportal, Body-Mass-Index: https://www.gesundheit.gv.at/leben/ernaehrung/info/bmi.html',
  bia: 'Uniklinikum Salzburg, Sportmedizin, Merkblatt BIA-Messung: https://salk.at/images/Sportmedizin/BIA.pdf',
  bauchfett: 'DAK-Gesundheit, Bauchfett: https://www.dak.de/dak/gesundheit/bewegung-und-sport/sport-ernaehrung/bauchfett-verlieren_25316',
  adipositas: 'Österreichisches Gesundheitsportal, Adipositas: https://www.gesundheit.gv.at/krankheiten/stoffwechsel/adipositas.html',
  grundumsatz: 'Österreichisches Gesundheitsportal, Grundumsatz: https://www.gesundheit.gv.at/leben/ernaehrung/info/grundumsatz.html',
  umsatznrw: 'Verbraucherzentrale NRW, Energiebedarf: https://www.verbraucherzentrale.nrw/wissen/lebensmittel/gesund-ernaehren/ernaehrung-umsatz-kalorien-wie-viel-energie-benoetigt-der-koerper-102519',
  muskeln: 'Österreichisches Gesundheitsportal, Bewegung und Abnehmen: https://www.gesundheit.gv.at/leben/bewegung/sport-ernaehrung/abnehmen.html',
  alter: 'DAK-Gesundheit, Muskelaufbau im Alter: https://www.dak.de/dak/gesundheit/bewegung-und-sport/bewegungstipps/muskelaufbau-im-alter-darum-ist-es-wichtig_14060',
  wasser: 'MSD Manual, About Body Water: https://www.msdmanuals.com/home/hormonal-and-metabolic-disorders/water-balance/about-body-water',
  trinken: 'Verbraucherzentrale, Trinkmenge: https://www.verbraucherzentrale.de/wissen/lebensmittel/gesund-ernaehren/wie-viel-sollte-man-am-tag-trinken-24202',
  fett: 'DocCheck Flexikon, Fettgewebe: https://flexikon.doccheck.com/de/Fettgewebe',
  who: 'WHO-Leitlinie Bewegung 2020: https://pmc.ncbi.nlm.nih.gov/articles/PMC7719906/',
  '1rm': 'Science for Sport, 1RM Testing: https://www.scienceforsport.com/1rm-testing/',
  geraete: 'Technogym-Katalog Biostrength (Muskeln je Gerät). Die Alltagsbeispiele sind eigene Formulierungen ohne Fundstelle.',
  ohne: 'Keine Fundstelle, allgemeines Trainerwissen. Von einem Trainer gegenlesen lassen.',
};

function ohneQuellen(o) { const r = Object.assign({}, o); delete r.quellen; return r; }
function alle(t) { const r = {}; Object.keys(t).forEach(function (k) { r[k] = ohneQuellen(t[k]); }); return r; }
/** Fassung für die Seite: nur Texte, keine Quellen (die Seite bleibt ohne fremde Adressen). */
function fuerSeite() { return { koerper: alle(KOERPER), kraft: alle(KRAFT), unbekannt: alle(UNBEKANNT), allgemein: alle(ALLGEMEIN) }; }

module.exports = { KOERPER, KRAFT, UNBEKANNT, ALLGEMEIN, QUELLEN, fuerSeite };
