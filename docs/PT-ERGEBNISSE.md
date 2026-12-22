# Ergebnisse nach dem Probetraining: Seite, E-Mail, WhatsApp

Stand 22.12.2026 (A-0575, Einschätzung A-0577, Empfehlung A-0578). Nach dem Probetraining bekommt der Kunde einen persönlichen Link. Dahinter stehen seine
Kraft- und Körperwerte, jeder mit Einschätzung, „Was bedeutet das?“ und „Was kannst du tun?“. Oben steht „Dein Gesamtbild“.

## Wo ändere ich was?

| Was | Datei |
|---|---|
| **Erklärungen und Tipps je Wert, Quellen** | `lib/ptErklaerungen.js` |
| **Noten, Bereiche, Gesamtbild, Quellen dazu** | `lib/ptEinschaetzung.js` (rechnet auf dem Server) |
| **Empfehlung am Ende: Mitglied, Interessent, unklar** | `lib/ptEmpfehlung.js` (rechnet auf dem Server) |
| Aufbau der Karten, Balken, BMI-Skala | `lib/ptErgebnisAnsicht.js` (läuft im Browser des Kunden, ES5) |
| Gestaltung der Seite, Abfrage des Geburtsdatums | `lib/ptErgebnisSeite.js` |
| Logo und Foto der Seite (eingebettet) | `lib/ptErgebnisBilder.js` |
| E-Mail: Betreff, Texte, Knopf | `lib/ptErgebnisMail.js`, Foto `assets/pt-ergebnisse-studio.jpg` |
| WhatsApp-Text im offenen 24-Stunden-Fenster | `textWa` in `lib/ptDirekt.js` |
| Welche Werte es gibt | `KOERPER` in `lib/ptErgebnisse.js`, `GERAET` in `lib/waBericht.js` |

Kommt ein Messwert oder Gerät dazu, schlägt `tests/pt-erklaerungen-a0575.test.js` fehl, bis ein Text da ist. Bis dahin
zeigt die Seite einen neutralen Ersatztext. Die Meta-Vorlage `fi_pt_ergebnis_direkt_v1` gehört nicht hierher: Ein
geänderter Text wäre eine neue Vorlage mit neuer Freigabe.

## Einschätzung (A-0577)

Markus hat am 22.12.2026 zu Version 1 geschrieben, dass er auch eine Einschätzung haben will. Damit gilt die Regel aus
A-0518 („keine Bewertung im Report“) nur noch für die Einstufung von Technogym: Die passt bei Probetrainings nicht und
wird weiter nirgends übernommen. Die Noten kommen aus eigenen Regeln mit Quelle.

| Wert | Bereich | Braucht |
|---|---|---|
| BMI | 18,5 bis unter 25, ab 30 „Ausbaufähig“ | ab 18 Jahren |
| Körperfett | nach Geschlecht und Alter (Gallagher) | Geschlecht, ab 20 Jahren |
| Skelettmuskeln | Durchschnitt 38 % (Männer), 31 % (Frauen), 3 Punkte Spielraum | Geschlecht, Gewicht vom selben Tag |
| Körperwasser | 50 bis 65 % (Männer), 45 bis 60 % (Frauen), sonst 45 bis 65 % | ab 18 Jahren |
| Viszeralfett | unter 10 gut, 10 bis 12 ohne Note, ab 13 „Ausbaufähig“ | ab 18 Jahren |
| Gewicht, Grundumsatz | nie eine Note | |
| Kraft | keine Norm. Nur Brustpresse und Rudern werden miteinander verglichen | beide vom selben Tag |

- Fehlt eine Angabe oder ist ein Wert nicht plausibel, steht dort „Ohne Note“ mit dem Grund.
- Körperfett, Viszeralfett und BMI zählen im Gesamtbild als ein Thema, Körperwasser zählt gar nicht.
- Liegen BMI oder Körperfett unter dem Bereich, rät die Seite zum Aufbauen und nennt die Arztpraxis.
- **Eigene Setzungen ohne Fundstelle** (im Code mit `eigen` markiert, ein Trainer sollte sie prüfen): die 3 Punkte
  Spielraum bei den Muskeln und die Grenze von zwei Dritteln zwischen Brustpresse und Rudern.
- Ohne Einschätzung (Fehler) zeigt die Seite Werte und Erklärungen wie in A-0575.

## Empfehlung am Ende der Seite (A-0578)

Der Status wird bei jedem Öffnen in Magicline abgefragt, nicht beim Versand: Der Link gilt 7 Tage, und in dieser Zeit
kann aus einem Interessenten ein Mitglied werden.

| Fassung | Wann | Inhalt |
|---|---|---|
| Mitglied | Status `MEMBER` und laufender Vertrag | Termin für den Trainingsplan, Trainingsplan mit Lena |
| Interessent | Status `PROSPECT` | Ergebnisse besprechen, Tarife ansehen |
| Unklar | alles andere: Ehemalige, kein lesbarer Vertrag, Fehler, länger als 3 Sekunden | Werte mit einem Trainer besprechen |

- **Der Vertrag allein reicht nicht:** `getContract` meldet auch bei Ehemaligen oft `active`.
- **`waIdentity.isActive` hier nicht benutzen:** Es merkt sich einen Magicline-Fehler 6 Stunden als „kein Vertrag“.
- An den Browser gehen nur die Texte einer Fassung, nie Status oder Kundennummer. Im Protokoll steht nur der Grund für „unklar“.
- Die Knöpfe öffnen WhatsApp mit denselben Sätzen wie Lenas Menü (`lib/lenaMenue.js`). Nie Werte oder Namen anhängen.
- E-Mail und WhatsApp-Text bleiben für alle gleich: Beim Versand ist die Person noch Interessent.

## Link und Datenschutz (nicht lockern)

- Adresse `/e/<48 Hex-Zeichen>`, 7 Tage gültig, höchstens 30 Aufrufe.
- Die Seite fragt jedes Mal das Geburtsdatum ab. Nach 5 Fehlversuchen ist der Link gelöscht.
- Werte liegen verschlüsselt im Speicher. Sie stehen nie in der Adresse, der E-Mail, der WhatsApp-Nachricht mit dem Link
  oder im Protokoll.
- Die Seite lädt nichts von fremden Servern (CSP in `api/pt-ergebnis.js`). Deshalb sind Logo und Foto eingebettet, und
  die Quellen stehen nur hier.
- Das Alter wird bei jedem Öffnen aus dem eingegebenen Datum berechnet und nicht gespeichert.
- Geschlecht und Status fragt der Server bei jedem Öffnen in Magicline ab, erst nach dem richtigen Geburtsdatum.
  Beides wird nicht gespeichert oder protokolliert. Dauert das Geschlecht länger als 2,5 Sekunden, fehlen nur die
  Noten, die es brauchen.
- Die E-Mail kündigt die Einschätzung für alle gleich an. Sie nennt nie eine Note oder einen Wert.

## Quellenlage

Alle Fundstellen stehen mit Adresse in `QUELLEN` (`lib/ptErklaerungen.js`), gelesen am 22.12.2026. Jeder Eintrag nennt
seine Kürzel.

**Nicht belegt, deshalb nicht behauptet:**

- Welche der beiden Hersteller-Skalen für das Viszeralfett unser Gerät nutzt. Deshalb gibt es zwischen 10 und 12 keine Note.
- Kraft-Normen für die Biostrength-Geräte.
- Wie das Gerät die Kraft für eine Wiederholung ausrechnet.

**Eigene Formulierungen ohne Fundstelle:** die Alltagsbeispiele bei den Geräten, die Tipps „passt gut dazu“ und der
Text zur Kniebeuge (nicht im ausgewerteten Technogym-Katalog). Ein Trainer sollte sie einmal gegenlesen.

## Prüfen

`tests/pt-einschaetzung-a0577.test.js` (Noten, Gesamtbild, Schnittstelle), `tests/pt-empfehlung-a0578.test.js` (Mitglied, Interessent, unklar, Fehler), `tests/pt-erklaerungen-a0575.test.js` (Tabelle und Aufbau), `tests/pt-ergebnis-mail-a0575.test.js` (E-Mail),
dazu die älteren `tests/pt-ergebnis-*.test.js`, `tests/pt-direkt-a0517.test.js` und `tests/pt-ohne-einstufung-a0518.test.js`.
