'use strict';
// A-0553: Zeitgeber der Freitext-Warteschlange (nur intern, HMAC-signiert wie /intern/stoffwechsel; Prüfung im Handler).
//   POST /intern/freitext  { art:'aufraeumen' }  → { ok, nummern, verfallen }
// Ein systemd-Timer auf dem VPS ruft das alle 15 Minuten auf: abgelaufene Texte (72 h) verfallen, je Text EINE Team-Meldung.
// Schalter WA_FREITEXT_FENSTER=1; aus = { ok:true, aus:true } ohne Wirkung. Kein Kundentext im Log.

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 5000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve(''));
  });
}
function json(res, code, o) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); }

module.exports = async function handler(req, res, rawIn) {
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  const raw = typeof rawIn === 'string' ? rawIn : await rawBody(req);
  let K;
  try { K = require('../lib/lenaKern'); } catch (e) { return json(res, 503, { ok: false, grund: 'aus' }); }
  if (!K.signaturOk(req.headers, raw)) return json(res, 403, { ok: false });
  let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, grund: 'eingabe' }); }
  const FT = require('../lib/waFreitext');
  if (!FT.on()) return json(res, 200, { ok: true, aus: true });
  if (b.art !== 'aufraeumen') return json(res, 400, { ok: false, grund: 'art' });
  try {
    const r = await FT.aufraeumen();
    console.log('[freitext-intern] ' + JSON.stringify({ nummern: r.nummern, verfallen: r.verfallen }));
    return json(res, 200, Object.assign({ ok: true }, r));
  } catch (e) { return json(res, 200, { ok: false, grund: 'fehler' }); }
};
