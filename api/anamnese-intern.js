'use strict';
// A-0540: Anamnesebogen-Seite (lena-webchat /b/<id>) → Zentrale. Nur intern (kein öffentlicher Weg), nur signiert
// (LENA_KERN_GEHEIMNIS, gleiches Verfahren wie /intern/pt-vorab), Schalter ANAMNESE=1 (sonst 503 „aus“). Kein Kundentext im Log.
//   POST /intern/anamnese  { aktion: 'laden'|'speichern'|'zeigen'|'loeschen', id, daten? }
//   Wer ist das? Nur über den Link: KV aw:k:<id> (kind 'anamnese', von buchungsbestaetigung/anamnese_hook.py), gültig bis Termin + 2 Tage.
//   → { ok, … } | { ok:false, grund: 'aus'|'unbekannt'|'abgelaufen'|'zu_oft'|'leer'|'fehler' }

const KV = require('../lib/finn/kv');

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 40000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve(''));
  });
}
function json(res, code, o) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); }
const GRENZE_PRO_STUNDE = 40;

module.exports = async function handler(req, res, rawIn) {
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  const raw = typeof rawIn === 'string' ? rawIn : await rawBody(req);
  let Kern;
  try { Kern = require('../lib/lenaKern'); } catch (e) { return json(res, 503, { ok: false, grund: 'aus' }); }
  if (!Kern.signaturOk(req.headers, raw)) return json(res, 403, { ok: false });
  const A = require('../lib/anamnese');
  if (!A.on()) return json(res, 503, { ok: false, grund: 'aus' });
  let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, grund: 'eingabe' }); }
  try {
    const z = await A.zuordnen(b.id);
    if (!z.s) return json(res, 200, { ok: false, grund: z.grund });
    const n = await KV.incr('an:vl:' + b.id + ':' + Math.floor(Date.now() / 3600000), 7200).catch(() => 0);
    if (n > GRENZE_PRO_STUNDE) return json(res, 200, { ok: false, grund: 'zu_oft' });
    let r;
    if (b.aktion === 'laden') r = await A.laden(z);
    else if (b.aktion === 'zeigen') r = await A.zeigen(z);
    else if (b.aktion === 'loeschen') r = await A.loeschen(z.s, {}, 'Kunde');
    else if (b.aktion === 'speichern') r = await A.speichern(z, b.daten);
    else return json(res, 400, { ok: false, grund: 'eingabe' });
    console.log('[anamnese-intern] ' + JSON.stringify({ aktion: b.aktion, ok: !!(r && r.ok), grund: (r && r.grund) || null }));
    return json(res, 200, r || { ok: false, grund: 'fehler' });
  } catch (e) {
    return json(res, 200, { ok: false, grund: 'fehler' });
  }
};
