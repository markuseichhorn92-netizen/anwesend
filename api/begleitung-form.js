'use strict';
// A-0596: Begleitperson zum Probetraining per persönlichem Link (lena-webchat /b/<id>) → Zentrale. Nur intern (kein Traefik-Weg), nur signiert
// (LENA_KERN_GEHEIMNIS, gleiches Verfahren wie /intern/lena und /intern/pt-vorab). Schalter WA_BEGLEITUNG_LINK (sonst 503 „aus“). Kein Kundentext im Log.
//   POST /intern/begleitung
//     { aktion:'status', id }                       Ist der Link noch offen?
//     { aktion:'speichern', id, daten }             Begleitung eintragen (Prüfung + Anmeldung in lib/journeys/companionLink)
//     { aktion:'anfordern', phone?, cid?, email?, vorname, trialAt, test? }   Buchungsformular meldet „jemand kommt mit“ → EINE Nachricht mit Link
//     { aktion:'erinnern', trocken? }               Zeitgeber: höchstens eine Erinnerung je Link
//   → { ok, … } | { ok:false, grund, felder? }   (nie Nummer, Mail oder Link der Person in der Antwort)

const KV = require('../lib/finn/kv');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 10000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve(''));
  });
}
function json(res, code, o) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); }
const GRENZE_PRO_STUNDE = 30;

module.exports = async function handler(req, res, rawIn) {
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  const raw = typeof rawIn === 'string' ? rawIn : await rawBody(req);
  let K;
  try { K = require('../lib/lenaKern'); } catch (e) { return json(res, 503, { ok: false, grund: 'aus' }); }
  if (!K.signaturOk(req.headers, raw)) return json(res, 403, { ok: false });
  const L = require('../lib/journeys/companionLink');
  if (!L.on()) return json(res, 503, { ok: false, grund: 'aus' });
  let b = {}; try { b = JSON.parse(raw || '{}') || {}; } catch (e) { return json(res, 400, { ok: false, grund: 'eingabe' }); }
  try {
    let r;
    if (b.aktion === 'status' || b.aktion === 'speichern') {
      const id = String(b.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
      const n = await KV.incr('begl:vl:' + id + ':' + Math.floor(Date.now() / 3600000), 7200).catch(() => 0);
      if (n > GRENZE_PRO_STUNDE) return json(res, 200, { ok: false, grund: 'zu_oft' });
      r = b.aktion === 'status' ? await L.status(b.id) : await L.speichern(b.id, b.daten);
    } else if (b.aktion === 'anfordern') {
      const a = await L.anfordern({ phone: b.phone, cid: b.cid, email: b.email, vorname: b.vorname, trialAt: b.trialAt, quelle: 'formular', test: b.test === true });
      r = { ok: a.ok, status: a.status, weg: a.weg || null, grund: a.grund || null };
    } else if (b.aktion === 'erinnern') r = Object.assign({ ok: true }, await L.erinnern({ trocken: b.trocken === true }));
    else return json(res, 400, { ok: false, grund: 'eingabe' });
    console.log('[begleitung-form] ' + JSON.stringify({ aktion: b.aktion, ok: !!(r && r.ok), grund: (r && (r.grund || r.status)) || null }));
    return json(res, 200, r || { ok: false, grund: 'fehler' });
  } catch (e) {
    return json(res, 200, { ok: false, grund: 'fehler' });
  }
};
