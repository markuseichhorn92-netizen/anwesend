# Ergebnisse nach dem Probetraining: Seite, E-Mail, WhatsApp

Stand 22.12.2026 (A-0575). Nach dem Probetraining bekommt der Kunde einen persönlichen Link. Dahinter stehen seine
Kraft- und Körperwerte, jeder mit „Was bedeutet das?“ und „Was kannst du tun?“.

## Wo ändere ich was?

| Was | Datei |
|---|---|
| **Erklärungen und Tipps je Wert, Quellen** | `lib/ptErklaerungen.js` |
| Aufbau der Karten, Balken, BMI-Skala | `lib/ptErgebnisAnsicht.js` (läuft im Browser des Kunden, ES5) |
| Gestaltung der Seite, Abfrage des Geburtsdatums | `lib/ptErgebnisSeite.js` |
| Logo und Foto der Seite (eingebettet) | `lib/ptErgebnisBilder.js` |
| E-Mail: Betreff, Texte, Knopf | `lib/ptErgebnisMail.js`, Foto `assets/pt-ergebnisse-studio.jpg` |
| WhatsApp-Text im offenen 24-Stunden-Fenster | `textWa` in `lib/ptDirekt.js` |
| Welche Werte es gibt | `KOERPER` in `lib/ptErgebnisse.js`, `GERAET` in `lib/waBericht.js` |

Kommt ein Messwert oder Gerät dazu, schlägt `tests/pt-erklaerungen-a0575.test.js` fehl, bis ein Text da ist. Bis dahin
zeigt die Seite einen neutralen Ersatztext. Die Meta-Vorlage `fi_pt_ergebnis_direkt_v1` gehört nicht hierher: Ein
geänderter Text wäre eine neue Vorlage mit neuer Freigabe.

## Einordnung ohne Einstufung

Markus hat mit A-0518 entschieden: keine Bewertung und kein Richtbereich im Report, das macht ein Trainer im Gespräch.
A-0575 wünscht eine Einordnung je Wert. Beides zusammen heißt:

- **Kraft:** Balken im Verhältnis zum eigenen höchsten Wert. Bei nur einem Gerät kein Balken.
- **Körperfett, Muskelmasse, Körperwasser:** Balken als Anteil am eigenen Gewicht. Aus kg oder Litern nur, wenn das
  Gewicht vom selben Tag ist.
- **BMI:** einfarbige Skala mit den WHO-Marken 18,5 / 25 / 30 und einem Zeiger. Die Karte nennt keine eigene Stufe.
  Unter 18 steht dort ein Hinweis statt der Skala, ohne bekanntes Alter nichts.
- **Viszeralfett, Grundumsatz, Gewicht:** nur Text. Für das Viszeralfett gibt es keine belegte Skala des Geräts.

Keine Ampel: Rot, Gelb und Grün wären eine Bewertung.

## Link und Datenschutz (nicht lockern)

- Adresse `/e/<48 Hex-Zeichen>`, 7 Tage gültig, höchstens 30 Aufrufe.
- Die Seite fragt jedes Mal das Geburtsdatum ab. Nach 5 Fehlversuchen ist der Link gelöscht.
- Werte liegen verschlüsselt im Speicher. Sie stehen nie in der Adresse, der E-Mail, der WhatsApp-Nachricht mit dem Link
  oder im Protokoll.
- Die Seite lädt nichts von fremden Servern (CSP in `api/pt-ergebnis.js`). Deshalb sind Logo und Foto eingebettet, und
  die Quellen stehen nur hier.
- Das Alter für die BMI-Skala rechnet der Browser aus dem eingegebenen Datum aus. Es wird nicht gespeichert.

## Quellenlage

Alle Fundstellen stehen mit Adresse in `QUELLEN` (`lib/ptErklaerungen.js`), gelesen am 22.12.2026. Jeder Eintrag nennt
seine Kürzel.

**Nicht belegt, deshalb nicht behauptet:**

- Was die Viszeralfett-Kennzahl des Geräts genau bedeutet und welcher Bereich üblich ist.
- Normwerte für Körperfett. Die Seite nennt keine.
- Wie das Gerät die Kraft für eine Wiederholung ausrechnet.

**Eigene Formulierungen ohne Fundstelle:** die Alltagsbeispiele bei den Geräten, die Tipps „passt gut dazu“ und der
Text zur Kniebeuge (nicht im ausgewerteten Technogym-Katalog). Ein Trainer sollte sie einmal gegenlesen.

## Prüfen

`tests/pt-erklaerungen-a0575.test.js` (Tabelle und Aufbau), `tests/pt-ergebnis-mail-a0575.test.js` (E-Mail),
dazu die älteren `tests/pt-ergebnis-*.test.js`, `tests/pt-direkt-a0517.test.js` und `tests/pt-ohne-einstufung-a0518.test.js`.
