'use strict';
// Kein Test selbst: stellt die Uhr des Testprozesses auf einen festen Zeitpunkt (sie läuft von dort weiter).
// Für Tests mit festen Kalenderdaten, die sonst nach ein paar Tagen von selbst rot werden (A-0700, 25.12.2026).
module.exports = function stelle(iso) {
  const Echt = Date, ab = Echt.now(), start = Echt.parse(iso);
  const jetzt = () => start + (Echt.now() - ab);
  global.Date = class extends Echt { constructor(...a) { if (a.length) super(...a); else super(jetzt()); } static now() { return jetzt(); } };
};
