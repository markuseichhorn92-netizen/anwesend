'use strict';

/**
 * Shop-Produktkatalog für WhatsApp-Lena (A-0425 – Produktempfehlungen).
 * -----------------------------------------------------------------------------
 * Nur LESEN aus Shopify (Admin-GraphQL, gleiche Brücken-App wie lib/shopOrders):
 * aktive Produkte mit Preis, Verfügbarkeit, Varianten-IDs (für den Warenkorb-Link)
 * und Bild. Zwischengespeichert für CACHE_MS (30 Min) im Speicher des Prozesses –
 * Preis und Bestand sind damit höchstens 30 Min alt. Bei Fehlern bleibt der letzte
 * gute Stand bis MAX_STALE_MS gültig, danach gibt es keine Empfehlung (nie raten).
 *
 * Kurzbeschreibungen kommen NICHT aus der Shopify-Produktbeschreibung (die enthält
 * Nährwerttabellen und Claims), sondern aus lib/data/shop-wissen.json: erster Satz
 * der geprüften „Wofür"-Texte des Shop-Beraters (A-0303, ohne Wirkversprechen).
 */

const SO = require('./shopOrders');

const API_VERSION = '2025-07';
const CACHE_MS = 30 * 60 * 1000;
const MAX_STALE_MS = 6 * 3600 * 1000;
const SHOP_URL = 'https://shop.fit-inn-trier.de';

let WISSEN = {};
try { WISSEN = (require('./data/shop-wissen.json') || {}).kurz || {}; } catch (e) { WISSEN = {}; }

let _cache = null, _at = 0, _loading = null;
function _reset() { _cache = null; _at = 0; _loading = null; }
function _set(list, at) { _cache = list; _at = at == null ? Date.now() : at; }

function configured() {
  const e = SO.env();
  return !!(e.shop && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(e.shop) && e.id && e.secret);
}

// A-0495: Beschreibung (für Vegan-/Allergen-Hinweise) und Collections (für den Ziel-Index) mitlesen; Seiten à 50, damit die Abfrage-Kosten klein bleiben.
// Varianten bis 50 (Whey hat viele Sorten – früher bei 10 abgeschnitten).
const QUERY = 'query($after:String){ products(first:50, after:$after, query:"status:active"){ pageInfo{ hasNextPage endCursor } nodes{ '
  + 'title handle productType tags description featuredImage{ url } collections(first:12){ nodes{ handle title } } '
  + 'variants(first:50){ nodes{ id title price availableForSale } } } } }';

function numId(gid) { const m = /(\d+)$/.exec(String(gid || '')); return m ? m[1] : ''; }
function safeHandle(h) { const s = String(h || ''); return /^[a-z0-9][a-z0-9-]{0,200}$/.test(s) ? s : ''; }

function view(n) {
  const handle = safeHandle(n && n.handle);
  if (!handle) return null;
  const variants = (((n.variants || {}).nodes) || []).map(function (v) {
    return { id: numId(v.id), name: String(v.title || '').slice(0, 40), preis: Number(v.price), da: v.availableForSale === true };
  }).filter(function (v) { return v.id && isFinite(v.preis) && v.preis > 0; });
  if (!variants.length) return null;
  const tags = (n.tags || []).map(String);
  const bild = String((n.featuredImage || {}).url || '');
  return {
    handle: handle,
    titel: String(n.title || '').replace(/\s+/g, ' ').trim().slice(0, 90),
    typ: String(n.productType || ''),
    tags: tags,
    kurz: WISSEN[handle] || '',
    // A-0495: Klartext der Shop-Beschreibung (ohne HTML/CSS-Kommentare, max. 1200 Zeichen) und Collection-Handles – nur für Index/Filter, nie als Kundentext
    beschr: String(n.description || '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200),
    collections: (((n.collections || {}).nodes) || []).map(function (c) { return String(c.handle || ''); }).filter(Boolean),
    bild: /^https:\/\/cdn\.shopify\.com\//.test(bild) ? bild : null,
    varianten: variants,
    verfuegbar: variants.some(function (v) { return v.da; }),
    ab: Math.min.apply(null, variants.map(function (v) { return v.preis; })),
    // Gutschein/Geschenk-Artikel nie empfehlen
    intern: /gutschein|geschenk|gift/i.test(String(n.title || '') + ' ' + handle) || tags.some(function (t) { return /^(intern|nicht-empfehlen)$/i.test(t); }),
  };
}

async function fetchAll() {
  const tok = await SO.token();
  if (!tok) return null;
  const out = [];
  let after = null;
  for (let page = 0; page < 8; page++) {
    const r = await SO.timed('https://' + SO.env().shop + '/admin/api/' + API_VERSION + '/graphql.json', {
      method: 'POST', headers: { 'content-type': 'application/json', 'X-Shopify-Access-Token': tok },
      body: JSON.stringify({ query: QUERY, variables: { after: after } }),
    });
    if (r.status === 401 || r.status === 403) { SO._reset(); return null; }
    if (!r.ok) return null;
    const j = await r.json().catch(function () { return null; });
    if (!j || (j.errors && j.errors.length) || !j.data) return null;
    const p = j.data.products || {};
    (p.nodes || []).forEach(function (n) { const v = view(n); if (v) out.push(v); });
    if (!(p.pageInfo && p.pageInfo.hasNextPage)) break;
    after = p.pageInfo.endCursor;
  }
  return out;
}

/** -> { ok:true, produkte:[…], stand } | { ok:false, error } */
async function katalog(opts) {
  opts = opts || {};
  const now = Date.now();
  if (_cache && now - _at < CACHE_MS && !opts.frisch) return { ok: true, produkte: _cache, stand: _at };
  const stale = function (err) { return _cache && now - _at < MAX_STALE_MS ? { ok: true, produkte: _cache, stand: _at, alt: true } : { ok: false, error: err }; };
  if (!configured()) return stale('not_configured');
  if (!_loading) {
    _loading = fetchAll().catch(function () { return null; }).then(function (list) { _loading = null; if (list && list.length) _set(list); return list; });
  }
  const list = await _loading;
  if (list && list.length) return { ok: true, produkte: _cache, stand: _at };
  return stale('unavailable');
}

const UTM = 'utm_source=whatsapp&utm_medium=lena&utm_campaign=lena_empfehlung';
function produktLink(p, ziel) { return SHOP_URL + '/products/' + p.handle + '?' + UTM + (ziel ? ('&utm_content=' + encodeURIComponent(String(ziel).replace(/[^a-z0-9_]/g, '').slice(0, 24))) : ''); }
function sammlungLink(handle, ziel) { return /^[a-z0-9][a-z0-9-]{0,80}$/.test(String(handle || '')) ? (SHOP_URL + '/collections/' + handle + '?' + UTM + (ziel ? ('&utm_content=' + encodeURIComponent(String(ziel).replace(/[^a-z0-9_]/g, '').slice(0, 24))) : '')) : null; }
function warenkorbLink(variantId, ziel) { return /^\d{5,20}$/.test(String(variantId)) ? (SHOP_URL + '/cart/' + variantId + ':1?' + UTM + (ziel ? ('&utm_content=' + encodeURIComponent(String(ziel).replace(/[^a-z0-9_]/g, '').slice(0, 24))) : '')) : null; }

module.exports = { configured, katalog, view, produktLink, sammlungLink, warenkorbLink, SHOP_URL, UTM, CACHE_MS, _reset, _set };
