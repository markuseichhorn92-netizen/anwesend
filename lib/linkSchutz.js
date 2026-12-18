'use strict';

/**
 * Link-Schutz (A-0471): Lena schickt nur echte Links.
 * -----------------------------------------------------------------------------
 * 18.12.2026 22:03 bekam Markus per WhatsApp einen Ruhezeit-Link mit einem Token, den es nie gab
 * (alt=4874970c…) → „Link nicht gültig“. Das Modell hatte den System-Link aus dem Werkzeug-Ergebnis
 * abgetippt; um 22:36 schickte es denselben kaputten Link noch einmal aus dem Verlauf.
 *
 * Zwei Sicherungen:
 *  1. Platzhalter: Links in Werkzeug-Ergebnissen sieht das Modell nur als {{LINK_n}}; der Code setzt
 *     danach den echten Link ein (platzhalter / einsetzen). Selbstbedienungs-Links gehen zusätzlich
 *     als fester Text raus (lib/waAgent, lib/finn/runtime), das Modell schreibt sie gar nicht mehr.
 *  2. Prüfung vor JEDEM Versand (lib/waAssistant ownerReply/ownerChoice/sendeDirekt – WhatsApp,
 *     Website-Chat und Portal über den Kern): jeder Link wird gegen die Quelle geprüft (sichern).
 *       – ?alt=   (lib/actionlink, alink:<token>): Token muss existieren, zum Mitglied gehören, nicht abgelaufen
 *       – ?mlt=   (lib/magic, mlink:<token>): Token muss existieren und zum Mitglied gehören
 *       – /api/wa-doc?t= (lib/waDoc, wadoc:<sha256>): Dokument-Link muss existieren
 *       – shop …/products/<handle>, …/cart/<variante>:n: Produkt/Variante muss im Shop-Katalog sein
 *       – sonstige Seiten unserer Domains: bekannte Seite oder die Seite antwortet (HEAD, kurz,
 *         zwischengespeichert); 404/410 → Startseite der Domain
 *     Kaputt → echter Link aus diesem Zug, sonst automatisch ein neuer (alt, gleiches Thema),
 *     sonst der normale Einstieg ohne Token. Ein kaputter Link geht nie raus.
 *
 * Grundsatz wie im Bestand: wirft nie nach außen; ohne Speicher (Tests, lokal) wird nichts verändert.
 * Schalter: LINK_SCHUTZ=0 schaltet die Prüfung ab (Platzhalter werden trotzdem eingesetzt).
 */

const crypto = require('node:crypto');

const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');
const MITGLIEDER_HOSTS = ['mitglieder.fit-inn-trier.de'];
try { const h = new URL(PUBLIC_BASE).host.toLowerCase(); if (MITGLIEDER_HOSTS.indexOf(h) < 0) MITGLIEDER_HOSTS.push(h); } catch (e) {}
const DOC_HOSTS = ['wa.fit-inn-trier.de'].concat(MITGLIEDER_HOSTS);
try { const h = new URL(process.env.WA_DOC_BASE_URL || '').host.toLowerCase(); if (h && DOC_HOSTS.indexOf(h) < 0) DOC_HOSTS.push(h); } catch (e) {}
const SHOP_HOST = 'shop.fit-inn-trier.de';
const EIGENE = /(^|\.)fit-inn-trier\.de$/i;
// Öffentlicher Einstieg in den Mitgliederbereich (immer gültig, Anmeldung wie gewohnt)
const EINSTIEG = 'https://mitglieder.fit-inn-trier.de/';

// Bekannte Seiten (stehen so im Code/Wissen) – ohne Prüfung erlaubt.
const BEKANNT = [
  'https://mitglieder.fit-inn-trier.de/', 'https://mitglieder.fit-inn-trier.de/mitglieder', 'https://www.fit-inn-trier.de/', 'https://fit-inn-trier.de/',
  'https://fit-inn-trier.de/ernaehrungsplan-trier', 'https://shop.fit-inn-trier.de/', 'https://shop.fit-inn-trier.de/account',
  'https://angebot.fit-inn-trier.de/', 'https://angebot.fit-inn-trier.de/rezepte', 'https://angebot.fit-inn-trier.de/konfigurator',
  'https://angebot.fit-inn-trier.de/app/technogym', 'https://angebot.fit-inn-trier.de/app/fitinn', 'https://angebot.fit-inn-trier.de/app',
  'https://wa.fit-inn-trier.de/',
];
function normSeite(u) {
  try { const x = new URL(u); return (x.protocol + '//' + x.host.toLowerCase() + x.pathname).replace(/\/+$/, ''); } catch (e) { return ''; }
}
const BEKANNT_SET = new Set(BEKANNT.map(normSeite));

function an() { return process.env.LINK_SCHUTZ !== '0'; }

// ── Abhängigkeiten (für Tests austauschbar) ──
function standardDeps() {
  return {
    hasStore: function () { try { return !!require('./store').hasStore; } catch (e) { return false; } },
    // Ohne Lesefunktion (Attrappen in Tests) ist ein Token nicht prüfbar → Link bleibt.
    pruefbar: function (artName) { if (artName === 'alt') return typeof require('./actionlink').get === 'function'; if (artName === 'mlt') return typeof require('./members').mlinkGet === 'function'; return true; },
    alinkGet: function (t) { return require('./actionlink').get(t); },
    alinkCreate: function (o) { return require('./actionlink').create(o); },
    mlinkGet: function (t) { return require('./members').mlinkGet(t); },
    rateLimit: function (k, n, s) { const M = require('./members'); return typeof M.rateLimit === 'function' ? M.rateLimit(k, n, s) : true; },
    docExists: async function (token) {
      const S = require('./store');
      if (!S.hasStore) return null;
      const h = crypto.createHash('sha256').update(String(token)).digest('hex');
      const [n] = await S.redisPipeline([['EXISTS', 'wadoc:' + h]]);
      return Number(n) > 0;
    },
    katalog: async function () { const SK = require('./shopKatalog'); if (!SK.configured()) return null; const r = await SK.katalog(); return r && r.ok ? r.produkte : null; },
    letzteAktion: function (mid) { return require('./waSelfService').letzte(mid); },
    merkeAktion: function (mid, a) { return require('./waSelfService').merkeLetzte(mid, a); },
    erkenne: function (text) { return require('./waSelfService').detect(text); },
    beleg: function (mid, url, thema) { try { require('./ueberLena').beleg(mid, 'selbstservice_link', { thema: thema }, { ok: true, url: url }); } catch (e) {} },
    seiteOk: seiteOkHead,
    log: function (o) { try { console.log('[link-schutz]', JSON.stringify(o)); } catch (e) {} },
    bump: function (k) { try { return require('./opsStat').bump(k); } catch (e) { return null; } },
  };
}
let D = null;
function deps() { return D || standardDeps(); }
function _setDeps(d) { D = d ? Object.assign(standardDeps(), d) : null; }

// ── Zug: echte Links aus Werkzeugen dieses Durchlaufs (je Mitglied, im Speicher) ──
const turns = new Map();
const tk = (mid) => (mid == null ? '_' : String(mid));
function beginTurn(mid) { turns.set(tk(mid), { echt: [], start: Date.now() }); }
function endTurn(mid) { turns.delete(tk(mid)); }
// Jeder im System erzeugte Link (lib/actionlink.create, Werkzeug-Ergebnisse) – nur innerhalb eines Zugs gemerkt.
function merke(mid, url) {
  const t = turns.get(tk(mid));
  if (!t || !url) return;
  const u = String(url);
  if (t.echt.indexOf(u) < 0) t.echt.push(u);
}
function echte(mid) { const t = turns.get(tk(mid)); return t ? t.echt.slice() : []; }

// ── URLs finden ──
const URL_RE = /https?:\/\/[^\s<>"'`)\]}]+/gi;
const ENDE_RE = /[.,;:!?*_~'"]$/;   // Satzzeichen/WhatsApp-Formatierung am Ende gehören nicht zum Link
function urlsIn(text) {
  const out = [];
  String(text || '').replace(URL_RE, function (m) {
    let u = m;
    while (ENDE_RE.test(u)) u = u.slice(0, -1);
    if (u) out.push(u);
    return m;
  });
  return out;
}

// ── Platzhalter für Werkzeug-Ergebnisse ──
// karte: { '{{LINK_1}}': url, … } (vom Aufrufer gehalten, ein Zug). Liefert eine Kopie mit Platzhaltern.
function platzhalter(obj, karte, mid) {
  karte = karte || {};
  const rueck = {};
  Object.keys(karte).forEach(function (k) { rueck[karte[k]] = k; });
  function str(s) {
    return String(s).replace(URL_RE, function (m) {
      let u = m, rest = '';
      while (ENDE_RE.test(u)) { rest = u.slice(-1) + rest; u = u.slice(0, -1); }
      if (!u) return m;
      let ph = rueck[u];
      if (!ph) { ph = '{{LINK_' + (Object.keys(karte).length + 1) + '}}'; karte[ph] = u; rueck[u] = ph; merke(mid, u); }
      return ph + rest;
    });
  }
  function walk(v, tiefe) {
    if (tiefe > 8) return v;
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return v.map(function (x) { return walk(x, tiefe + 1); });
    if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(function (k) { o[k] = walk(v[k], tiefe + 1); }); return o; }
    return v;
  }
  return walk(obj, 0);
}
const HINWEIS = 'Links stehen in Werkzeug-Ergebnissen als Platzhalter wie {{LINK_1}}: übernimm den Platzhalter genau so in deine Antwort (nie eine Adresse selbst schreiben, abtippen oder aus dem Verlauf wiederholen) – das System setzt den echten Link ein.';
// Platzhalter → echte Links. Unbekannte Platzhalter (vom Modell erfunden) fliegen raus.
const PH_RE = /\{\{?\s*LINK[_ ]?(\d{1,3})\s*\}?\}/gi;
function hatPlatzhalter(text) { PH_RE.lastIndex = 0; const r = PH_RE.test(String(text || '')); PH_RE.lastIndex = 0; return r; }
function einsetzen(text, karte) {
  if (text == null) return text;
  karte = karte || {};
  return String(text).replace(PH_RE, function (m, n) { return karte['{{LINK_' + Number(n) + '}}'] || ''; }).replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ');
}

// ── Prüfungen ──
function art(u) {
  let x; try { x = new URL(u); } catch (e) { return { art: 'kaputt' }; }
  const host = x.host.toLowerCase();
  if (MITGLIEDER_HOSTS.indexOf(host) >= 0 && x.searchParams.has('alt')) return { art: 'alt', token: x.searchParams.get('alt') || '', host: host };
  if (MITGLIEDER_HOSTS.indexOf(host) >= 0 && x.searchParams.has('mlt')) return { art: 'mlt', token: x.searchParams.get('mlt') || '', host: host };
  if (DOC_HOSTS.indexOf(host) >= 0 && /\/api\/wa-doc\/?$/.test(x.pathname)) return { art: 'doc', token: x.searchParams.get('t') || '', host: host };
  if (host === SHOP_HOST && /^\/products\/[^/]+/.test(x.pathname)) return { art: 'produkt', handle: decodeURIComponent(x.pathname.split('/')[2] || ''), host: host };
  if (host === SHOP_HOST && /^\/cart\/\d+/.test(x.pathname)) return { art: 'warenkorb', varianten: x.pathname.slice(6).split(',').map(function (p) { return p.split(':')[0]; }), host: host };
  if (EIGENE.test(host)) return { art: 'seite', host: host };
  return { art: 'fremd', host: host };
}

const seitenCache = new Map();
const DATEI_RE = /\.(png|jpe?g|gif|webp|svg|pdf|ics|zip)$/i;
async function seiteOkHead(u) {
  const k = normSeite(u);
  const c = seitenCache.get(k);
  if (c && Date.now() - c.at < 3600 * 1000) return c.ok;
  let ok = null;
  try {
    const ctl = new AbortController(); const t = setTimeout(function () { ctl.abort(); }, 1500);
    const r = await fetch(u, { method: 'HEAD', redirect: 'manual', signal: ctl.signal });
    clearTimeout(t);
    ok = !(r.status === 404 || r.status === 410);
    // Unbekannte Pfade liefert der Mitgliederbereich als App-Seite (200, text/html) – eine Bild-/PDF-Adresse ist dann erfunden
    // (18.12. 11:36: zwei erfundene Plan-QR-Bilder an ein Mitglied, „das sind keine qr codes“).
    if (ok && DATEI_RE.test(new URL(u).pathname) && /^text\/html/i.test(String((r.headers && r.headers.get && r.headers.get('content-type')) || ''))) ok = false;
  } catch (e) { ok = null; }   // Netzfehler: unbekannt → Link bleibt
  if (ok !== null) seitenCache.set(k, { ok: ok, at: Date.now() });
  return ok;
}

async function pruefe(u, mid, d) {
  d = d || deps();
  const a = art(u);
  if (a.art === 'fremd') return { ok: true, a: a };
  if (a.art === 'kaputt') return { ok: false, a: a };
  if (a.art === 'alt' || a.art === 'mlt') {
    if (!d.pruefbar(a.art)) return { ok: true, a: a, ungeprueft: true };
    if (!/^[0-9a-f]{48}$/.test(a.token)) return { ok: false, a: a };
    const rec = a.art === 'alt' ? await d.alinkGet(a.token) : await d.mlinkGet(a.token);
    if (!rec) return { ok: false, a: a };
    if (rec.exp && Date.now() > rec.exp) return { ok: false, a: a, thema: rec.action };
    if (mid != null && String(rec.id) !== String(mid)) return { ok: false, a: a, fremd: true };
    return { ok: true, a: a };
  }
  if (a.art === 'doc') {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(a.token)) return { ok: false, a: a };
    const da = await d.docExists(a.token);
    return { ok: da !== false, a: a };   // null = nicht prüfbar → bleibt
  }
  if (a.art === 'produkt' || a.art === 'warenkorb') {
    let kat = null; try { kat = await d.katalog(); } catch (e) { kat = null; }
    if (!Array.isArray(kat) || !kat.length) return { ok: true, a: a, ungeprueft: true };   // Shop nicht erreichbar → nicht raten
    if (a.art === 'produkt') return { ok: kat.some(function (p) { return p && p.handle === a.handle; }), a: a };
    const ids = new Set();
    kat.forEach(function (p) { ((p && p.varianten) || []).forEach(function (v) { if (v && v.id) ids.add(String(v.id)); }); });
    return { ok: a.varianten.every(function (id) { return ids.has(id); }), a: a };
  }
  // Seite auf eigener Domain
  if (BEKANNT_SET.has(normSeite(u))) return { ok: true, a: a };
  const sk = await d.seiteOk(u);
  return { ok: sk !== false, a: a };
}

const NEU_PRO_TAG = 4;   // wie lib/waSelfService LINKS_PER_DAY (gemeinsamer Zähler)
const THEMEN = ['payment', 'address', 'contract', 'pause', 'cancel', 'documents', 'attendance', 'referral'];
const LINK_ACTION = { membership: 'contract' };

// Gleicher kaputter Link in derselben Antwort (Text + Knopf-Fassung, ownerReply → sendeDirekt) → derselbe Ersatz, nicht zwei neue Links.
const memo = new Map();
const MEMO_MS = 2 * 60 * 1000;
function memoGet(mid, u) { const e = memo.get(tk(mid) + '|' + u); return e && Date.now() - e.at < MEMO_MS ? e : null; }
function memoSet(mid, u, neu, wie) { if (memo.size > 300) memo.clear(); memo.set(tk(mid) + '|' + u, { url: neu, wie: wie, at: Date.now() }); }

async function ersatzAlt(text, mid, info, d, belegt) {
  // 1) echter Link aus diesem Zug (Werkzeug), der noch nicht im Text steht
  const kandidaten = echte(mid).filter(function (u) { return art(u).art === 'alt' && belegt.indexOf(u) < 0; });
  if (kandidaten.length) return { url: kandidaten[kandidaten.length - 1], wie: 'echt' };
  // 2) neuer Link zum selben Thema (nie für einen fremden Token – dann nur der Einstieg)
  if (mid != null && !info.fremd) {
    let thema = info.thema || null;
    if (!thema) { try { thema = d.erkenne(text); } catch (e) { thema = null; } }
    if (!thema || thema === 'shop') { try { thema = await d.letzteAktion(mid); } catch (e) { thema = null; } }
    thema = LINK_ACTION[thema] || thema;
    if (THEMEN.indexOf(thema) < 0) thema = 'contract';
    let darf = true; try { darf = await d.rateLimit('wa-sslink:' + mid, NEU_PRO_TAG, 86400); } catch (e) { darf = true; }
    if (darf) {
      let l = null; try { l = await d.alinkCreate({ memberId: mid, action: thema, createdBy: 'Lena (Link-Schutz)' }); } catch (e) { l = null; }
      if (l && l.ok && l.url) { try { await d.merkeAktion(mid, thema); } catch (e) {} d.beleg(mid, l.url, thema); merke(mid, l.url); return { url: l.url, wie: 'neu', thema: thema }; }
    }
  }
  // 3) normaler Einstieg (Anmeldung wie gewohnt)
  return { url: EINSTIEG, wie: 'einstieg' };
}

/**
 * Prüft alle Links einer ausgehenden Nachricht. o: { memberId, karte? (Platzhalter), wo? }
 * -> { text, geaendert, funde: [{ art, wie }] }  (wirft nie)
 */
async function sichern(text, o) {
  o = o || {};
  const ein = text == null ? '' : String(text);
  let out = (o.karte || hatPlatzhalter(ein)) ? einsetzen(ein, o.karte || {}) : ein;
  const res = { text: out, geaendert: out !== ein, funde: [] };
  try {
    if (!an()) return res;
    const d = deps();
    if (!d.hasStore()) return res;
    const urls = urlsIn(out);
    if (!urls.length) return res;
    const mid = o.memberId == null ? null : o.memberId;
    const ersetzt = {};
    const behalten = [];
    for (const u of urls) {
      if (ersetzt[u] !== undefined || behalten.indexOf(u) >= 0) continue;
      let p; try { p = await pruefe(u, mid, d); } catch (e) { p = { ok: true, a: { art: 'fehler' } }; }
      if (p.ok) { behalten.push(u); continue; }
      let neu = '', wie = 'entfernt';
      const m = memoGet(mid, u);
      if (m) { neu = m.url; wie = m.wie; }
      else if (p.a.art === 'alt') { const e = await ersatzAlt(out, mid, p, d, behalten.concat(Object.keys(ersetzt).map(function (k) { return ersetzt[k]; }))); neu = e.url; wie = e.wie; }
      else if (p.a.art === 'mlt') { neu = EINSTIEG; wie = 'einstieg'; }
      else if (p.a.art === 'produkt' || p.a.art === 'warenkorb') { neu = 'https://' + SHOP_HOST + '/'; wie = 'shop'; }
      else if (p.a.art === 'seite' && DATEI_RE.test((function () { try { return new URL(u).pathname; } catch (e) { return ''; } })())) { neu = ''; wie = 'entfernt'; }   // erfundene Datei: weglassen
      else if (p.a.art === 'seite') { neu = 'https://' + p.a.host + '/'; wie = 'startseite'; }
      if (!m) memoSet(mid, u, neu, wie);
      ersetzt[u] = neu;
      res.funde.push({ art: p.a.art, wie: wie });
    }
    const keys = Object.keys(ersetzt);
    if (!keys.length) return res;
    keys.sort(function (a, b) { return b.length - a.length; });   // längere zuerst (ein Link kann Präfix eines anderen sein)
    keys.forEach(function (u) { out = out.split(u).join(ersetzt[u]); });
    if (res.funde.some(function (f) { return f.art === 'doc'; })) out = out.replace(/\s*$/, '') + '\n\nDas Dokument schicke ich dir gern nochmal – schreib mir einfach „nochmal schicken“.';
    out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    res.text = out; res.geaendert = true;
    d.log({ wo: o.wo || '', n: res.funde.length, funde: res.funde });
    try { await d.bump('link_schutz_' + res.funde[0].art + '_' + res.funde[0].wie); } catch (e) {}
  } catch (e) { /* wirft nie */ }
  return res;
}

module.exports = { sichern, platzhalter, einsetzen, hatPlatzhalter, beginTurn, endTurn, merke, echte, urlsIn, art, pruefe, an, HINWEIS, EINSTIEG, BEKANNT, _setDeps };
