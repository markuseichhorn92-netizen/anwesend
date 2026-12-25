'use strict';
/** GET /mitglied-werden · A-0734: bisherige oder neue Abschluss-Seite, je nach Schalter (lib/abschluss/schalter.js). */
const { entscheide } = require('../lib/abschluss/schalter');
const Seite = require('../lib/abschluss/bauen');

module.exports = async function handler(req, res) {
  let html;
  try {
    // req.url trägt auf dem VPS und bei Vercel die aufgerufene Adresse samt Abfrage
    const e = entscheide(req);
    if (e.cookie) res.setHeader('Set-Cookie', e.cookie);
    if (e.weiter) { res.statusCode = 302; res.setHeader('Location', e.weiter); res.setHeader('Cache-Control', 'no-store'); return res.end(); }
    if (e.seite === 'neu') { try { html = Seite.neu(e.test); } catch (x) { console.error('[abschluss] neue Seite nicht lesbar, zeige die bisherige:', x && x.message); } }
    if (!html) html = Seite.alt();
  } catch (x) {   // die Datei selbst liegt weiter im Wurzelordner und wird ohne Funktion ausgeliefert
    res.statusCode = 302; res.setHeader('Location', '/mitglied-werden.html'); return res.end();
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('Vary', 'Cookie');
  res.end(req.method === 'HEAD' ? undefined : html);
};
