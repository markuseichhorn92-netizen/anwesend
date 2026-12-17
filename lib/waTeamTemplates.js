'use strict';
// Feste Liste freigegebener WhatsApp-Vorlagen fürs Team (A-0365).
// Env WA_TEAM_TEMPLATES = JSON-Array [{ "id":"kurz", "title":"Anzeige-Name", "sid":"HX…" }, …].
// Leer/ungültig = keine Vorlagen. Die Content-SID geht nie an Clients (nur id + title).
function load() {
  let a = [];
  try { a = JSON.parse(process.env.WA_TEAM_TEMPLATES || '[]'); } catch (e) { a = []; }
  if (!Array.isArray(a)) return [];
  return a.filter((t) => t && /^[A-Za-z0-9_-]{1,40}$/.test(String(t.id || '')) && /^HX[0-9a-fA-F]{32}$/.test(String(t.sid || '')))
    .map((t) => ({ id: String(t.id), title: String(t.title || t.id).slice(0, 60), sid: String(t.sid) }));
}
function publicList() { return load().map((t) => ({ id: t.id, title: t.title })); }
function find(id) { return load().find((t) => t.id === String(id || '')) || null; }
module.exports = { load, publicList, find };
