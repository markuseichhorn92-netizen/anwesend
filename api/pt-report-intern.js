'use strict';
// A-0509: Meldung des Buchungs-Prüfers (buchungsbestaetigung/pruefen.py + pt_report_hook.py) an die Lena-Zentrale – nur intern
// (kein Traefik-Weg), nur signiert (LENA_KERN_GEHEIMNIS, gleiches Verfahren wie /intern/lena und /intern/stoffwechsel). Kein Kundentext im Log.
//   POST /intern/pt-report
//     { art:'nachfass',  phone, vorname, email?, customerId, at (ms, Termin), bid, trocken? }   Teil 1: Lead mit Termin (PT_NACHFASS)
//     { art:'absage',    bid, trocken? }                                                         Teil 1: Termin abgesagt → Nachbetreuung stoppen
//     { art:'erschienen', bid, abgeschlossen?, werte?, checkin?, mywellness?, trocken? }                              A-0647: Termin „abgeschlossen“ mit Werten/Check-in → kein Danke („Falls es nicht geklappt hat“)
//     { art:'ergebnis', phone, vorname, nachname, geburt, email?, customerId, bid, start, end, trocken? }   Teil 2: Frage/Werte (WA_PT_ERGEBNISSE)
//   → { ok, status | grund, … }   (nie Name, Nummer, Mail oder Messwerte)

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
  try {
    let r = null;
    if (b.art === 'nachfass') r = await require('../lib/ptNachfass').verbuche({ phone: b.phone, vorname: b.vorname, email: b.email, customerId: b.customerId, trialAt: Number(b.at), bid: b.bid, abgeschlossen: b.abgeschlossen === true, werte: b.werte === true, checkin: b.checkin === true, mywellness: b.mywellness === true, trocken: b.trocken === true });
    else if (b.art === 'absage') r = await require('../lib/ptNachfass').absage({ bid: b.bid, trocken: b.trocken === true });
    else if (b.art === 'erschienen') r = await require('../lib/ptNachfass').erschienen({ bid: b.bid, abgeschlossen: b.abgeschlossen === true, werte: b.werte === true, checkin: b.checkin === true, mywellness: b.mywellness === true, trocken: b.trocken === true });
    else if (b.art === 'verpasst') r = await require('../lib/ptNachfass').verpasst({ bid: b.bid, trocken: b.trocken === true });
    else if (b.art === 'ergebnis' && (r = await require('../lib/ptDirekt').pruefen({ phone: b.phone, vorname: b.vorname, nachname: b.nachname, geburt: b.geburt, email: b.email, customerId: b.customerId, bid: b.bid, start: Number(b.start), end: Number(b.end), trocken: b.trocken === true }))) { /* A-0517 Direktversand (WA_PT_ERGEBNISSE_DIREKT) */ }
    else if (b.art === 'ergebnis') r = await require('../lib/ptErgebnisDienst').pruefen({ phone: b.phone, vorname: b.vorname, nachname: b.nachname, geburt: b.geburt, email: b.email, customerId: b.customerId, bid: b.bid, start: Number(b.start), end: Number(b.end), trocken: b.trocken === true });
    else return json(res, 400, { ok: false, grund: 'art' });
    console.log('[pt-report-intern] ' + JSON.stringify({ art: b.art, ok: !!(r && r.ok), status: (r && (r.status || r.grund)) || null }));
    return json(res, 200, r || { ok: false, grund: 'leer' });
  } catch (e) {
    return json(res, 200, { ok: false, grund: 'fehler' });
  }
};
