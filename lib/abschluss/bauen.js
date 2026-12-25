'use strict';
/** A-0734 · Setzt die neue Abschluss-Seite aus ihren Teilen zusammen. Besucher-Messung und Lena-Chat kommen wortgleich aus der bisherigen Seite. */
const fs = require('fs');
const path = require('path');

const altLesen = () => fs.readFileSync(path.join(__dirname, '..', '..', 'mitglied-werden.html'), 'utf8');
function neuBauen(test) {
  const alt = altLesen();
  const messung = (alt.match(/<script defer src="\/_m\/m\.js"[^>]*><\/script>/) || [''])[0];
  const chat = (alt.match(/<script>\/\* A-0592 [\s\S]*?<\/script>/) || [''])[0];
  const teile = {
    STIL: fs.readFileSync(path.join(__dirname, 'stil.css'), 'utf8'),
    KERN: fs.readFileSync(path.join(__dirname, 'kern.js'), 'utf8'),
    SEITE: fs.readFileSync(path.join(__dirname, 'seite.js'), 'utf8'),
    MESSUNG: messung, CHAT: chat,
    TEST: test ? '<div class="test"><b>Testansicht.</b> Ein Abschluss hier ist ein echter Vertrag. <a href="/mitglied-werden?look=alt">Zur bisherigen Seite</a></div>' : '',
  };
  return fs.readFileSync(path.join(__dirname, 'seite.html'), 'utf8').replace(/\{\{([A-Z]+)\}\}/g, (m, k) => (k in teile ? teile[k] : m));
}
const cache = {};
module.exports = {
  alt: () => cache.alt || (cache.alt = altLesen()),
  neu: (test) => { const k = test ? 'test' : 'neu'; return cache[k] || (cache[k] = neuBauen(test)); },
};
