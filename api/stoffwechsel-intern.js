'use strict';
// A-0481: Meldung des Buchungs-Prüfers (buchungsbestaetigung/pruefen.py) an die Lena-Zentrale – nur intern (kein Traefik-Weg),
// nur signiert (LENA_KERN_GEHEIMNIS, gleiches Verfahren wie /intern/lena). Kein Kundentext im Log.
//   POST /intern/stoffwechsel  { art: 'buchung'|'erinnert', phone, vorname, at (ms), bid, titel, trocken? }
//   → { ok, status | grund }   (trocken: nichts senden, Wortlaut zurück – nur für den Probelauf)

const SW = require('../lib/waStoffwechsel');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 20000) req.destroy(); });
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
  const h = { phone: b.phone, vorname: b.vorname, at: Number(b.at) || null, bid: b.bid, titel: b.titel, quelle: 'magicline', trocken: b.trocken === true, fensterOffen: false };
  try {
    // 24-h-Fenster offen (Kunde hat kürzlich geschrieben)? Dann kommt das Paket gleich hinterher, sonst bei der ersten Antwort.
    try { h.fensterOffen = !!(await require('../lib/journeys/window').isOpen(b.phone)); } catch (e) { h.fensterOffen = false; }
    const r = b.art === 'erinnert' ? await SW.erinnert(h) : await SW.buchung(h);
    console.log('[stoffwechsel-intern] ' + JSON.stringify({ art: b.art || 'buchung', ok: !!r.ok, status: r.status || r.grund, fenster: h.fensterOffen }));
    return json(res, 200, r);
  } catch (e) {
    return json(res, 200, { ok: false, grund: 'fehler' });
  }
};
