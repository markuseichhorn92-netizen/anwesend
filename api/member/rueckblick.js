'use strict';

/**
 * GET  /api/member/rueckblick   (Authorization: Bearer <token>)
 * POST /api/member/rueckblick   { aus: true }  → „Keinen Rückblick mehr“ (löscht den Rückblick, setzt den Merker)
 * A-0482 „Dein Fit-Inn-Jahr“: liefert den von Lena erstellten Jahresrückblick der EIGENEN Sitzung (rueckblick:<id>, verschlüsselt).
 * Über den Link (Aktion rueckblick) ist die Sitzung nur für me + rueckblick freigegeben (lib/linkScope).
 * Keine Werte in Logs, nicht zwischenspeichern, nicht indexieren.
 * A-0522: Sitzung von der Seite /jahr im Modus „code“: Körperanalyse/Kraftwerte fehlen, bis der E-Mail-Code stimmt
 * A-0562: Körperanalyse/Kraftwerte nur mit gespeicherter Einwilligung, geprüft bei JEDEM Lesen; POST { einwilligung:false } → Widerruf, Werte werden gelöscht.
 * A-0585: Seite /jahr prüft den Code vor dem Start: POST { codeAnfordern:true, kanal } → POST { code, vorab:true } → POST { erstellen:true } (oder { erstellen:true, ohne:true } = ohne Werte).
 * (POST { codeAnfordern:true } → Code an die hinterlegte Adresse, POST { code } → prüfen); POST { mailAnfordern:true } → Link per E-Mail.
 */

const M = require('../../lib/members');
const Speicher = require('../../lib/rueckblickSpeicher');
const Anfrage = require('../../lib/rueckblickAnfrage');   // A-0522: Code-Schranke + E-Mail-Knopf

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
    if (b && b.codeAnfordern === true) { const r = await Anfrage.codeSenden(sess.id, M.bearer(req), req.headers['host'], b.kanal).catch(function () { return { ok: false, error: 'fehler' }; }); res.statusCode = r.ok ? 200 : 400; return res.end(JSON.stringify(r)); }
    if (b && b.code != null) { const r = await Anfrage.codePruefen(sess.id, M.bearer(req), b.code, { nurPruefen: b.vorab === true }).catch(function () { return { ok: false, error: 'fehler' }; }); res.statusCode = r.ok ? 200 : 400; return res.end(JSON.stringify(r)); }
    if (b && b.erstellen === true) { const r = await require('../../lib/rueckblickCodeVorab').vorbereiten(sess.id, M.bearer(req), { ohne: b.ohne === true }).catch(async function (e) { try { console.log('[rueckblick-fehler] ' + JSON.stringify({ grund: 'handler', name: String((e && (e.code || e.name)) || 'Error').slice(0, 30) })); await require('../../lib/opsStat').bump('rueckblick_fehler_handler'); } catch (x) {} return { ok: false, error: 'fehler' }; }); res.statusCode = r.ok ? 200 : 400; return res.end(JSON.stringify(r)); }
    if (b && b.einwilligung === false) { const r = await Anfrage.widerrufen(sess.id).catch(function () { return { ok: false }; }); res.statusCode = r.ok ? 200 : 500; return res.end(JSON.stringify(r)); }
    if (b && b.mailAnfordern === true) { const r = await Anfrage.mailNachfordern(sess.id).catch(function () { return { ok: false, error: 'fehler' }; }); res.statusCode = r.ok ? 200 : 400; return res.end(JSON.stringify(r)); }
    res.statusCode = 400; return res.end(JSON.stringify({ error: 'bad_request' }));
  }
  const rb = await Speicher.lesen(sess.id);
  res.statusCode = 200;
  if (!rb) return res.end(JSON.stringify({ ok: false, error: (await Speicher.istAbgemeldet(sess.id)) ? 'abgemeldet' : 'kein_rueckblick' }));
  return res.end(JSON.stringify(Object.assign({ ok: true }, await Anfrage.ansicht(sess.id, M.bearer(req), rb))));
};
