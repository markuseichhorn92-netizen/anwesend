'use strict';

/**
 * POST /api/wa-optin  (A-0377)  – WhatsApp-Haken im Probetraining-Formular.
 * Nur der Website-Server (Konfigurator, /api/wa-optin) ruft das auf, geschützt mit gemeinsamem Geheimnis
 * (Header x-optin-secret = WA_OPTIN_SECRET). Ohne gesetztes Geheimnis ist der Endpunkt aus (503).
 * Body: { email, phone, checked:true, src? }. Antwort ohne Rufnummer.
 * A-0594: { phone, nachfassen:'A'|'B' } speichert nur die Einwilligung für die Nachfrage nach einem verpassten Probetraining.
 * A-0598: { kontakt:{ id, vorname, kanal, wert, ja, src } | { id, stand } } = „Kontakt zuerst“ (lib/kontaktZuerst.js), eigenes Limit.
 */

const crypto = require('node:crypto');

function readBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e4) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const J = (o, code) => { res.statusCode = code || 200; res.end(JSON.stringify(o)); };
  if (req.method !== 'POST') return J({ ok: false, error: 'method' }, 405);
  const secret = process.env.WA_OPTIN_SECRET || '';
  if (secret.length < 16) return J({ ok: false, error: 'off' }, 503);
  if (!same(req.headers['x-optin-secret'] || '', secret)) return J({ ok: false, error: 'unauthorized' }, 401);
  const M = require('../lib/members');
  const b = await readBody(req);
  if (b.herkunft !== undefined) {   // A-0661: Herkunft des Probetraining-Interessenten (Schalter HERKUNFT_AN, Standard aus)
    const H = require('../lib/herkunft');
    if (!H.on()) return J({ ok: false, error: 'off' });
    if (!(await M.rateLimit('herkunft', 300, 3600))) return J({ ok: false, error: 'rate' }, 429);
    const h = b.herkunft || {};
    const k = await H.annehmen(h);
    if (k.ok && H.mlOn()) { try { const rec = await H.fuerKontakt({ email: h.email, phone: h.phone }); if (rec) await H.mlSchreiben(h.email, rec); } catch (e) { /* Zusatzfeld ist freiwillig */ } }
    return J({ ok: k.ok, error: k.error }, k.ok ? 200 : (k.error === 'store_failed' ? 500 : 400));
  }
  if (b.kontakt !== undefined) {
    if (!(await M.rateLimit('kontakt-zuerst', 300, 3600))) return J({ ok: false, error: 'rate' }, 429);
    const k = await require('../lib/kontaktZuerst').annehmen(b.kontakt);
    return J({ ok: k.ok, error: k.error }, k.ok ? 200 : (k.error === 'store_failed' ? 500 : 400));
  }
  if (!(await M.rateLimit('wa-optin', 120, 3600))) return J({ ok: false, error: 'rate' }, 429);
  if (b.nachfassen !== undefined) {
    const n = await require('../lib/journeys/optin').recordNachfassen({ phone: b.phone, variante: b.nachfassen });
    return J(n, n.ok ? 200 : (n.error === 'store_failed' ? 500 : 400));
  }
  const r = await require('../lib/journeys/optin').record({ email: b.email, phone: b.phone, checked: b.checked === true, src: b.src });
  return J(r, r.ok ? 200 : (r.error === 'store_failed' || r.error === 'consent_failed' ? 500 : 400));
};
