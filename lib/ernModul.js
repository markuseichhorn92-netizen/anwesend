'use strict';

/**
 * Ernährung bei Fit-Inn: das Ernährungsmodul der Fit-Inn-Trier-App (A-0393).
 * -----------------------------------------------------------------------------
 * Markus 17.12.2026: UpFit wird nicht mehr genutzt und nie mehr empfohlen. Der
 * kostenlose Ernährungsplan steckt als Ernährungsmodul in der Fit-Inn-Trier-App
 * (Anbietername nicht nach außen nennen). Alle Texte für Lena/FINN/WhatsApp
 * kommen von hier, damit jede Stelle dasselbe sagt und denselben Link nennt.
 */

const SEITE = 'https://fit-inn-trier.de/ernaehrungsplan-trier';   // Erklär-Seite zum Ernährungsplan
const APP = 'https://angebot.fit-inn-trier.de/app/fitinn';          // Anleitung + Store-Links der Fit-Inn-App

// Ein Satz für Lena-Prompts: was sie bei Ernährungsfragen sagt und worauf sie verweist.
const PROMPT_SATZ =
  'Für persönliche Ernährungsfragen und einen Ernährungsplan empfiehlst du das Ernährungsmodul der Fit-Inn-Trier-App (Mitglieder-Weg: Fit-Inn-App öffnen → „Ernährungsplan erstellen“ → Hinweis folgen → Zusatzmodul kostenlos hinzubuchen → Einführung). '
  + 'Es ist für Mitglieder kostenlos. Erklärung und Anleitung: ' + SEITE + ' · App laden: ' + APP + '. '
  + 'Nenne nie UpFit oder andere Ernährungs-Anbieter und nie den Namen des Anbieters hinter dem Modul – es heißt für Mitglieder immer „Ernährungsmodul“.';

// Kurzfassung für das Regelwissen (Suchausschnitt ist auf ~900 Zeichen begrenzt).
const KURZ = 'Ernährung: Ernährungsmodul der Fit-Inn-App (kostenlos, Anleitung ' + SEITE + '), kein Tagebuch in der Mitglieder-App.';

module.exports = { SEITE, APP, PROMPT_SATZ, KURZ };
