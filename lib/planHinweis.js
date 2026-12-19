/**
 * A-0504: Gewichte-Hinweis bei von Lena erstellten Trainingsplänen (Markus 19.12.2026:
 * „… den Kunden mitgeben, dass sie die Gewichte beim ersten Mal überprüfen sollen – die hinterlegten sind nur Schätzwerte“).
 * Eine Konstante, ein Anhänger: kommt einmal an jede Nachricht, die einen Plan als eingetragen/angelegt bestätigt, nie doppelt.
 * Reiner Textzusatz, kein Schalter; zum Abschalten: Zentrale-Rückweg (rueckweg.sh).
 */
const HINWEIS = 'Wichtig: Die Gewichte im Plan sind nur Schätzwerte. Prüf sie beim ersten Training bitte selbst – starte lieber etwas leichter und steigere dich, saubere Ausführung zählt mehr als schwer. Wenn du unsicher bist, frag gern einen Trainer im Studio.';
const MARKER = 'nur Schätzwerte';

/** Hängt den Hinweis an den Text (Leerzeile davor), außer er steht schon drin. Leere Texte bleiben leer. */
function anhaengen(text) {
  const t = String(text == null ? '' : text);
  if (!t.trim() || t.indexOf(MARKER) >= 0) return t;
  return t.replace(/\s+$/, '') + '\n\n' + HINWEIS;
}

module.exports = { HINWEIS, MARKER, anhaengen };
