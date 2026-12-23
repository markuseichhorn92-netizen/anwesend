'use strict';

/**
 * A-0540 Anamnesebogen – Trainer-Sicht im Teambereich (nur mit Team-Anmeldung, nie mit dem Lena-Schlüssel).
 *   GET /api/team/anamnese?tag=YYYY-MM-DD   → { ok, tag, liste:[{ t, termin, art, ampel, kurz, name, mitglied }] }  (Tagesliste, ohne Antworten)
 *   GET /api/team/anamnese?b=<Token>        → { ok, name, art, termin, ampel, kurz, zeilen:[[Frage, Antwort]], … }  (öffnet + protokolliert)
 *   POST /api/team/anamnese { aktion:'loeschen', b }  → nur Admin (z. B. Widerruf an der Theke)
 * Schalter ANAMNESE=1 (sonst 503). Cache-Control no-store. Kein Gesundheitsinhalt im Log.
 */

const TA = require('../../lib/teamAuth');
const Cap = require('../../lib/capabilities');
const A = require('../../lib/anamnese');
const KV = require('../../lib/finn/kv');

function send(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); }
function berlinTagGrenzen(tag) {
  // Tagesgrenzen Europe/Berlin (Winter/Sommer) ohne Bibliothek: Mittag UTC des Tages, Versatz daraus ableiten
  const [y, m, d] = tag.split('-').map(Number);
  const mittag = Date.UTC(y, m - 1, d, 12);
  const teile = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).format(new Date(mittag));
  const versatz = (Number(teile) - 12) * 3600000;
  const start = Date.UTC(y, m - 1, d) - versatz;
  return [start, start + 86400000 - 1];
}
function heute() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()); }

module.exports = async function handler(req, res) {
  if (!A.on()) return send(res, 503, { ok: false, grund: 'aus' });
  const sess = await TA.requireTeam(req);
  if (!sess) return send(res, 401, { ok: false, grund: 'anmelden' });
  if (sess.role === 'lena') return send(res, 403, { ok: false, grund: 'nur_trainer' });   // Gesundheitsangaben nie an die KI
  if (!Cap.requireCap(sess, req.method === 'POST' ? 'admin.manage' : 'member.read', res)) return;   // Trainer: lesen; Löschen an der Theke: nur Admin
  const wer = String(sess.name || sess.user || 'Team').slice(0, 60);
  const u = new URL(String(req.url || '/'), 'http://x');
  try {
    if (req.method === 'GET' && u.searchParams.get('b')) {
      const r = await A.trainerBogen(u.searchParams.get('b'), wer);
      return send(res, r.ok ? 200 : 404, r);
    }
    if (req.method === 'GET') {
      const tag = /^\d{4}-\d\d-\d\d$/.test(u.searchParams.get('tag') || '') ? u.searchParams.get('tag') : heute();
      const [von, bis] = berlinTagGrenzen(tag);
      return send(res, 200, { ok: true, tag, liste: await A.tagesliste(von, bis) });
    }
    if (req.method === 'POST') {
      let b = {}; try { b = typeof req.body === 'object' && req.body ? req.body : JSON.parse(await new Promise((r) => { let x = ''; req.on('data', (c) => { x += c; }); req.on('end', () => r(x || '{}')); })); } catch (e) {}
      if (b.aktion !== 'loeschen' || !/^[a-zA-Z0-9]{16}$/.test(String(b.b || ''))) return send(res, 400, { ok: false, grund: 'eingabe' });
      const s = await KV.get(A.K.token(b.b)).catch(() => null);
      if (!s) return send(res, 404, { ok: false, grund: 'unbekannt' });
      return send(res, 200, await A.loeschen(String(s), {}, wer + ' (Theke)'));
    }
    return send(res, 405, { ok: false });
  } catch (e) { return send(res, 200, { ok: false, grund: 'fehler' }); }
};
module.exports._intern = { berlinTagGrenzen };
