'use strict';

/**
 * A-0560 Trainingstage = Vereinigung aus Magicline-Check-ins und MyWellness-Trainingstagen (ein Kalendertag zählt einmal).
 * -----------------------------------------------------------------------------
 * Gemeinsame Regel für Jahresrückblick (lib/waRueckblick) und WhatsApp-Auskunft (lib/waMitgliedsdaten), damit beide gleich zählen.
 * MyWellness ist führend: ein MyWellness-Tag zählt auch ohne Check-in. Ein Check-in ohne MyWellness-Tag zählt weiter mit.
 * Schalter TRAININGSTAGE_ABGLEICH=1 (Standard AUS → alles wie bisher). Reine Funktionen, kein Netz.
 */

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function on() { return process.env.TRAININGSTAGE_ABGLEICH === '1'; }

function sauber(liste) { return Array.from(new Set((Array.isArray(liste) ? liste : []).filter(function (d) { return YMD.test(String(d)); }))).sort(); }

/** Zwei Tageslisten → { tage (Vereinigung), ml, mw, beide, nurMl, nurMw } – die Zähler ohne Datumsangaben. */
function vergleiche(mlTage, mwTage) {
  const a = sauber(mlTage), b = sauber(mwTage);
  const inB = new Set(b);
  const beide = a.filter(function (d) { return inB.has(d); }).length;
  return { tage: sauber(a.concat(b)), ml: a.length, mw: b.length, beide: beide, nurMl: a.length - beide, nurMw: b.length - beide };
}

module.exports = { on, vergleiche };
