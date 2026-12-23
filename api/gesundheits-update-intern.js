'use strict';
// A-0588: Der Bestätigungsdienst fragt, ob in dieser Nachricht nach Änderungen gefragt werden darf, und bekommt den persönlichen Link.
// Nur intern (kein öffentlicher Weg), nur signiert (LENA_KERN_GEHEIMNIS wie /intern/lena). Schalter GU_SEITE.
//   POST /intern/gesundheits-update { aktion:'link', bid, cid, start, anlass, trocken? } → { ok, fragen, code?, url?, grund? }
module.exports = async function handler(req, res, rawIn) {
  const json = (code, o) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(o)); };
  if (req.method !== 'POST') return json(405, { ok: false });
  const raw = typeof rawIn === 'string' ? rawIn : await new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 4000) req.destroy(); }); req.on('end', () => ok(b)); req.on('error', () => ok('')); req.on('close', () => ok('')); });
  if (!require('../lib/lenaKern').signaturOk(req.headers, raw)) return json(403, { ok: false });
  let b; try { b = JSON.parse(raw || '{}'); } catch (e) { b = {}; }
  if (b.aktion !== 'link') return json(400, { ok: false, grund: 'eingabe' });
  try { return json(200, await require('../lib/waGesundheitsUpdate').link(b)); } catch (e) { return json(200, { ok: false, grund: 'fehler' }); }
};
