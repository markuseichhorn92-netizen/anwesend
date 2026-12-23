'use strict';

/**
 * „Erledigt ✅“ nur nach echtem Erfolg (A-0576).
 * -----------------------------------------------------------------------------
 * Der Agent (lib/waAgent) führt je Nachricht ein kleines Buch: welches SCHREIBENDE Werkzeug hat
 * Erfolg gemeldet, welches nicht. Fällt danach das Modell aus oder schreibt es keinen Text, kommt
 * der Schluss-Satz aus diesem Buch – nie mehr pauschal „erledigt“. Reine Lese-Werkzeuge zählen nicht.
 */

const SCHREIBT = Object.freeze({
  log_food: 'Ernährungstagebuch', add_water: 'Wasser', cancel_appointment: 'Terminabsage', book_appointment: 'Terminbuchung',
  log_weight_checkin: 'Erfolgskontrolle', log_workout: 'Trainingseintrag', plan_assign: 'Trainingsplan', plan_custom: 'Trainingsplan',
  plan_send: 'Trainingsplan', plan_aendern: 'Planänderung', send_document: 'Dokument',
});
const TXT = Object.freeze({
  ok: 'Ich hab das für dich erledigt. ✅',
  teil: 'Ein Teil hat geklappt, aber nicht alles: {fehlt} ist noch offen. Schreib es mir bitte in ein paar Minuten noch einmal, dann versuche ich es wieder. 🙏',
  nein: 'Das hat gerade leider nicht geklappt – bitte geh nicht davon aus, dass es erledigt ist. Schreib es mir in ein paar Minuten noch einmal, dann versuche ich es wieder. 🙏',
});

function buch() {
  const stand = new Map();   // Werkzeug → letzter Ausgang (ein geglückter zweiter Versuch zählt als Erfolg)
  const namen = (gut) => Array.from(stand.entries()).filter((e) => e[1] === gut).map((e) => SCHREIBT[e[0]]).filter((x, i, a) => a.indexOf(x) === i);
  return {
    merke(name, out) { if (Object.prototype.hasOwnProperty.call(SCHREIBT, name)) stand.set(name, !!(out && out.ok === true)); },
    fehlt() { return namen(false); },
    /** → { text, ok } – ok=false: nichts oder nicht alles gelungen */
    schluss() {
      const gut = namen(true), offen = namen(false);
      if (gut.length && !offen.length) return { text: TXT.ok, ok: true };
      if (gut.length) return { text: TXT.teil.replace('{fehlt}', offen.join(' und ')), ok: false };
      return { text: TXT.nein, ok: false };
    },
  };
}

module.exports = { SCHREIBT, TXT, buch };
