'use strict';

/**
 * Messung der Produktberatung (A-0495, Punkt g): wie oft beraten, wie oft Rückfall, wie viele Bestellungen kamen über Lenas Links.
 * -----------------------------------------------------------------------------
 *  - Beratungen/Treffer/Rückfälle: Zähler wa_pb_* aus lib/opsStat (1/7/30 Tage).
 *  - Käufe: Shopify-Bestellungen (nur LESEN, Recht read_orders der Brücken-App) mit utm_campaign=lena_empfehlung, gruppiert nach
 *    utm_content (= pb_<ziel>). Es werden nur Zahlen ausgegeben – keine Namen, keine Adressen, keine Beträge je Person.
 *  - Klicks: Shopify liefert sie nicht in der Admin-API; sie stehen in Shopify Analytics → Marketing (Kampagne lena_empfehlung,
 *    Inhalt pb_<ziel>). Hier bewusst nicht nachgebaut.
 */

const SO = require('./shopOrders');

const API_VERSION = '2025-07';

function tageParam(tage) { const d = new Date(Date.now() - Math.max(1, Math.min(90, Number(tage) || 14)) * 86400000); return d.toISOString().slice(0, 10); }

/** -> { ok, tage, bestellungen, ueberLena, jeZiel:{ziel:n} } | { ok:false, error } */
async function bestellungenUeberLena(tage) {
  if (!SO.configured()) return { ok: false, error: 'not_configured' };
  const tok = await SO.token();
  if (!tok) return { ok: false, error: 'kein_token' };
  const q = '{ orders(first:100, sortKey:CREATED_AT, reverse:true, query:"created_at:>=' + tageParam(tage) + '"){ nodes{ createdAt customerJourneySummary{ lastVisit{ utmParameters{ campaign content } } firstVisit{ utmParameters{ campaign content } } } } } }';
  const r = await SO.timed('https://' + SO.env().shop + '/admin/api/' + API_VERSION + '/graphql.json', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Shopify-Access-Token': tok }, body: JSON.stringify({ query: q }) });
  if (!r.ok) return { ok: false, error: 'http_' + r.status };
  const j = await r.json().catch(function () { return null; });
  if (!j || j.errors || !j.data) return { ok: false, error: 'graphql' };
  const jeZiel = {}; let lena = 0;
  const nodes = (j.data.orders || {}).nodes || [];
  nodes.forEach(function (o) {
    const c = o.customerJourneySummary || {};
    const u = (c.lastVisit && c.lastVisit.utmParameters) || (c.firstVisit && c.firstVisit.utmParameters) || {};
    if (u.campaign === 'lena_empfehlung') { lena++; const z = /^pb_[a-z_]{1,24}$/.test(String(u.content || '')) ? u.content : 'sonstige'; jeZiel[z] = (jeZiel[z] || 0) + 1; }
  });
  return { ok: true, tage: Number(tage) || 14, bestellungen: nodes.length, ueberLena: lena, jeZiel: jeZiel };
}

/** Zähler wa_pb_* und wa_shop_empf_* der letzten 1/7/30 Tage. */
async function zaehler() {
  let all = {};
  try { all = await require('./opsStat').read(); } catch (e) { all = {}; }
  const out = {};
  Object.keys(all).filter(function (k) { return /^wa_pb_|^wa_shop_empf_/.test(k); }).sort().forEach(function (k) { out[k] = all[k]; });
  return out;
}

async function bericht(tage) { return { zaehler: await zaehler(), kaeufe: await bestellungenUeberLena(tage) }; }

module.exports = { bericht, zaehler, bestellungenUeberLena, tageParam };
