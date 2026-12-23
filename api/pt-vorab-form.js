'use strict';
// A-0493: persönliche Probetraining-Vorab-Seite (lena-webchat /v/<id>) → Zentrale. Nur intern (kein Traefik-Weg), nur signiert
// (LENA_KERN_GEHEIMNIS, gleiches Verfahren wie /intern/lena), Schalter PT_VORAB_FORM=1 (sonst 503 „aus“). Kein Kundentext im Log.
//   POST /intern/pt-vorab  { aktion: 'status'|'speichern'|'zeigen'|'loeschen', id, daten? }
//   Wer ist das? Nur über den Link: KV aw:k:<id> (von buchungsbestaetigung beim Erzeugen gesetzt, kind 'vorab', Ablauf = Termin + 2 Tage).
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
const ID_RE = /^[a-zA-Z0-9]{12}$/;
const GRENZE_PRO_STUNDE = 40;

/** Link-Eintrag → { d, hint, rec } | { grund } */
async function zuordnen(id) {
  if (!ID_RE.test(String(id || ''))) return { grund: 'unbekannt' };
  const rec = await KV.getJSON('aw:k:' + id).catch(() => null);
  if (!rec || rec.kind !== 'vorab') return { grund: 'unbekannt' };
  const bis = Number(rec.bis) || (Number(rec.trialAt) ? Number(rec.trialAt) + 2 * 86400000 : 0);
  if (!bis || bis < Date.now()) return { grund: 'abgelaufen' };
  const phone = String(rec.phone || '').replace(/\D/g, '');
  const cid = String(rec.cid || '').replace(/[^A-Za-z0-9]/g, '');
  const d = phone || (cid ? 'c' + cid : '');
  if (!d) return { grund: 'unbekannt' };
  return { d: d, rec: rec, hint: { ml: cid, vorname: rec.vorname || '', nachname: rec.nachname || '', trialAt: Number(rec.trialAt) || null } };
}

module.exports = async function handler(req, res, rawIn) {
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  const raw = typeof rawIn === 'string' ? rawIn : await rawBody(req);
  let K;
  try { K = require('../lib/lenaKern'); } catch (e) { return json(res, 503, { ok: false, grund: 'aus' }); }
  if (!K.signaturOk(req.headers, raw)) return json(res, 403, { ok: false });
  const P = require('../lib/waPtVorab');
  if (!P.formOn()) return json(res, 503, { ok: false, grund: 'aus' });
  let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, grund: 'eingabe' }); }
  try {
    const z = await zuordnen(b.id);
    if (!z.d) return json(res, 200, { ok: false, grund: z.grund });
    const stunde = Math.floor(Date.now() / 3600000);
    const n = await KV.incr('pt:vl:' + b.id + ':' + stunde, 7200).catch(() => 0);
    if (n > GRENZE_PRO_STUNDE) return json(res, 200, { ok: false, grund: 'zu_oft' });
    let r;
    if (b.aktion === 'status') r = await P.formularStatus(z.d);
    else if (b.aktion === 'zeigen') r = await P.formularZeigen(z.d);
    else if (b.aktion === 'loeschen') r = await P.formularLoeschen(z.d, { hint: z.hint });
    else if (b.aktion === 'speichern') r = await P.formularSpeichern(z.d, b.daten, z.hint);
    else return json(res, 400, { ok: false, grund: 'eingabe' });
    console.log('[pt-vorab-form] ' + JSON.stringify({ aktion: b.aktion, ok: !!(r && r.ok), grund: (r && r.grund) || null }));
    return json(res, 200, r || { ok: false, grund: 'fehler' });
  } catch (e) {
    return json(res, 200, { ok: false, grund: 'fehler' });
  }
};
module.exports.zuordnen = zuordnen;
