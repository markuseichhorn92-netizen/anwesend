'use strict';

/**
 * GET  /api/member/rueckblick   (Authorization: Bearer <token>)
 * POST /api/member/rueckblick   { aus: true }  → „Keinen Rückblick mehr“ (löscht den Rückblick, setzt den Merker)
 * A-0482 „Dein Fit-Inn-Jahr“: liefert den von Lena erstellten Jahresrückblick der EIGENEN Sitzung (rueckblick:<id>, verschlüsselt).
 * Über den Link (Aktion rueckblick) ist die Sitzung nur für me + rueckblick freigegeben (lib/linkScope).
 * Keine Werte in Logs, nicht zwischenspeichern, nicht indexieren.
 */

const M = require('../../lib/members');
const Speicher = require('../../lib/rueckblickSpeicher');

function leseBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise(function (resolve) {
    let s = ''; req.on('data', function (c) { s += c; if (s.length > 2000) { req.destroy(); resolve({}); } });
    req.on('end', function () { try { resolve(JSON.parse(s || '{}')); } catch (e) { resolve({}); } });
    req.on('error', function () { resolve({}); });
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const meth = req.method || 'GET';
  if (meth !== 'GET' && meth !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ error: 'method_not_allowed' })); }
  const sess = await M.getSession(M.bearer(req), { ep: 'rueckblick', req });
  if (!sess) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'unauthorized' })); }
  if (meth === 'POST') {
    const b = await leseBody(req);
    if (b && b.aus === true) {
      const ok = await Speicher.abmelden(sess.id);
      try { await require('../../lib/opsStat').bump('wa_rueckblick_abgemeldet'); } catch (e) {}
      res.statusCode = ok ? 200 : 500;
      return res.end(JSON.stringify({ ok: ok }));
    }
    res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad_request' }));
  }
  const rb = await Speicher.lesen(sess.id);
  res.statusCode = 200;
  if (!rb) return res.end(JSON.stringify({ ok: false, error: (await Speicher.istAbgemeldet(sess.id)) ? 'abgemeldet' : 'kein_rueckblick' }));
  return res.end(JSON.stringify({ ok: true, rueckblick: rb }));
};
