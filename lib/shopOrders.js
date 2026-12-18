'use strict';

/**
 * Shop-Bestellungen eines Mitglieds aus Shopify lesen (A-0337 Paket 2, WhatsApp-Lena).
 * -----------------------------------------------------------------------------
 * Nur LESEN (Admin-GraphQL, Recht read_orders der Brücken-App). Zugang per
 * Client-Credentials der bestehenden Shopify-App – drei Variablen in Vercel:
 *   SHOPIFY_SHOP            z. B. <laden>.myshopify.com
 *   SHOPIFY_CLIENT_ID       Client-ID der Brücken-App
 *   SHOPIFY_CLIENT_SECRET   Client-Secret (nie loggen, nie ausgeben)
 * Ohne diese Variablen ist das Modul aus (configured() = false) und Lena nennt nur
 * das Kundenkonto im Shop. Notschalter ohne Code-Änderung: WA_SHOP_ORDERS=0.
 *
 * Zuordnung NUR über die E-Mail aus Magicline (Aufrufer) und nur bei exakt gleicher
 * Adresse – die Shopify-Suche ist unscharf, deshalb wird nachgefiltert. Zurück gehen
 * Bestellnummer, Datum, Artikel (Titel/Menge), Status und Sendungsverfolgung –
 * keine Adresse, kein Betrag, keine Zahlungsdaten. Nichts wird gespeichert oder geloggt.
 */

const API_VERSION = '2025-07';
const TIMEOUT_MS = 8000;
const DAYS = 180;
const MAX = 3;

function env() {
  return {
    shop: String(process.env.SHOPIFY_SHOP || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    id: String(process.env.SHOPIFY_CLIENT_ID || '').trim(),
    secret: String(process.env.SHOPIFY_CLIENT_SECRET || '').trim(),
  };
}
function configured() {
  if (process.env.WA_SHOP_ORDERS === '0') return false;
  const e = env();
  return !!(e.shop && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(e.shop) && e.id && e.secret);
}

let _tok = null, _tokExp = 0;
function _reset() { _tok = null; _tokExp = 0; }

async function timed(url, opt) {
  const ctrl = new AbortController();
  const t = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, TIMEOUT_MS);
  try { return await fetch(url, Object.assign({}, opt, { signal: ctrl.signal })); } finally { clearTimeout(t); }
}

async function token() {
  if (_tok && Date.now() < _tokExp) return _tok;
  const e = env();
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: e.id, client_secret: e.secret }).toString();
  const r = await timed('https://' + e.shop + '/admin/oauth/access_token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  if (!j || !j.access_token) return null;
  _tok = String(j.access_token);
  _tokExp = Date.now() + Math.max(60, Math.min(23 * 3600, Number(j.expires_in) || 3600) - 60) * 1000;
  return _tok;
}

// Nur einfache Adressen zulassen – der Wert landet in einem Shopify-Suchausdruck.
function cleanEmail(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/.test(s) ? s : '';
}

const QUERY = 'query($q:String!){ orders(first:10, sortKey:CREATED_AT, reverse:true, query:$q){ nodes{ name createdAt email cancelledAt displayFinancialStatus displayFulfillmentStatus '
  + 'lineItems(first:5){ nodes{ title quantity } } fulfillments(first:3){ displayStatus createdAt trackingInfo(first:1){ company url } } } } }';

function ymd(d) { return d.toISOString().slice(0, 10); }

/** -> { ok:true, orders:[…] } | { ok:false, error } */
async function ordersForEmail(email, now) {
  if (!configured()) return { ok: false, error: 'not_configured' };
  const em = cleanEmail(email);
  if (!em) return { ok: false, error: 'bad_email' };
  const since = ymd(new Date((now instanceof Date ? now.getTime() : Date.now()) - DAYS * 86400000));
  try {
    const tok = await token();
    if (!tok) return { ok: false, error: 'auth_failed' };
    const r = await timed('https://' + env().shop + '/admin/api/' + API_VERSION + '/graphql.json', {
      method: 'POST', headers: { 'content-type': 'application/json', 'X-Shopify-Access-Token': tok },
      body: JSON.stringify({ query: QUERY, variables: { q: 'email:"' + em + '" created_at:>=' + since } }),
    });
    if (r.status === 401 || r.status === 403) { _reset(); return { ok: false, error: 'forbidden' }; }
    if (!r.ok) return { ok: false, error: 'http_' + r.status };
    const j = await r.json().catch(() => null);
    if (!j || (j.errors && j.errors.length)) return { ok: false, error: 'graphql' };
    const nodes = (((j.data || {}).orders || {}).nodes) || [];
    const own = nodes.filter((n) => n && String(n.email || '').trim().toLowerCase() === em);
    return { ok: true, orders: own.slice(0, MAX).map(view) };
  } catch (e) {
    return { ok: false, error: 'unavailable' };
  }
}

const FULFILL = { UNFULFILLED: 'wird vorbereitet', PARTIALLY_FULFILLED: 'teilweise verschickt', FULFILLED: 'verschickt', IN_PROGRESS: 'in Bearbeitung',
  ON_HOLD: 'angehalten', SCHEDULED: 'geplant', PENDING_FULFILLMENT: 'wird vorbereitet', OPEN: 'wird vorbereitet', RESTOCKED: 'storniert' };
const SHIP = { DELIVERED: 'zugestellt', IN_TRANSIT: 'unterwegs', OUT_FOR_DELIVERY: 'heute in Zustellung', ATTEMPTED_DELIVERY: 'Zustellversuch, bitte Benachrichtigung prüfen',
  READY_FOR_PICKUP: 'liegt zur Abholung bereit', PICKED_UP: 'abgeholt', LABEL_PRINTED: 'Versandlabel erstellt', LABEL_PURCHASED: 'Versandlabel erstellt',
  CONFIRMED: 'an den Versand übergeben', FAILURE: 'Problem bei der Zustellung', NOT_DELIVERED: 'nicht zugestellt' };
const PAY = { PENDING: 'Zahlung noch offen', REFUNDED: 'erstattet', PARTIALLY_REFUNDED: 'teilweise erstattet', VOIDED: 'storniert', EXPIRED: 'Zahlung abgelaufen' };

function deDate(iso) { const d = new Date(iso); if (isNaN(d)) return ''; try { return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d); } catch (e) { return ''; } }
function safeUrl(u) { const s = String(u || ''); return /^https:\/\/[^\s<>"']{4,300}$/.test(s) ? s : ''; }

function view(n) {
  const f = ((n.fulfillments) || []).slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
  const t = f && f.trackingInfo && f.trackingInfo[0] ? f.trackingInfo[0] : null;
  return {
    nummer: String(n.name || '').slice(0, 20),
    datum: deDate(n.createdAt),
    storniert: !!n.cancelledAt,
    status: n.cancelledAt ? 'storniert' : (FULFILL[n.displayFulfillmentStatus] || 'in Bearbeitung'),
    versand: f && SHIP[f.displayStatus] ? SHIP[f.displayStatus] : null,
    zahlung: PAY[n.displayFinancialStatus] || null,
    artikel: (((n.lineItems || {}).nodes) || []).slice(0, 5).map((l) => (Number(l.quantity) > 1 ? (l.quantity + '× ') : '') + String(l.title || '').slice(0, 60)).filter(Boolean),
    tracking: t ? { firma: String(t.company || '').slice(0, 30) || null, link: safeUrl(t.url) || null } : null,
  };
}

function orderLine(o) {
  const bits = [o.nummer + (o.datum ? (' vom ' + o.datum) : '') + ': ' + o.status + (o.versand && !o.storniert ? (' – ' + o.versand) : '') + '.'];
  if (o.zahlung && !o.storniert) bits.push('Hinweis: ' + o.zahlung + '.');
  if (o.artikel && o.artikel.length) bits.push('Inhalt: ' + o.artikel.join(', ') + '.');
  if (o.tracking && o.tracking.link) bits.push('Sendungsverfolgung' + (o.tracking.firma ? (' (' + o.tracking.firma + ')') : '') + ': ' + o.tracking.link);
  return bits.join('\n');
}

module.exports = { configured, ordersForEmail, view, orderLine, cleanEmail, _reset, DAYS, MAX, env, token, timed };   // env/token/timed: auch für lib/shopKatalog (A-0425)
