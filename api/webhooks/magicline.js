'use strict';

/**
 * POST /api/webhooks/magicline?key=<secret>
 * Empfänger für Magicline-Webhooks (CONTRACT_CREATED, CUSTOMER_CREATED,
 * CONTRACT_CANCELLED).
 *
 * Aktuell umgesetzt: bei CONTRACT_CREATED bekommt das neue Mitglied automatisch
 * die Zugangs-/Willkommens-Mail (lib/welcome.js, mit Dedup gegen Doppelversand).
 * CUSTOMER_CREATED wird NICHT für die Willkommens-Mail genutzt (dabei kann es sich
 * um bloße Leads/Interessenten ohne Mitgliedschaft handeln) – stattdessen wird der
 * neue Kunde in die Team-Lead-Pipeline übernommen (lib/leadflow, source 'magicline',
 * idempotent per customerId). CONTRACT_CANCELLED/REVERSED lösen einen Rückholungs-
 * Hinweis ans Team aus.
 *
 * Sicherheit: Der Endpunkt löst E-Mail-Versand aus und ist öffentlich erreichbar.
 * Deshalb pflicht: ein Shared Secret (Env MAGICLINE_WEBHOOK_KEY, alt:
 * MAGICLINE_WEBHOOK_SECRET). Magicline sendet es als Header `x-api-key`; wir
 * akzeptieren zusätzlich `x-webhook-secret` sowie `?key=…` (Fallbacks). Ohne
 * gesetztes Secret ist der Endpunkt AUS (503). Falsches/fehlendes Secret -> 401.
 *
 * Antwortet ansonsten immer 200 (auch bei „ignoriert"/Versandfehler), damit
 * Magicline nicht unnötig retryt. Es wird NIE geworfen.
 */

const crypto = require('node:crypto');
const W = require('../../lib/welcome');
const NM = require('../../lib/newMembers');
const MlEvents = require('../../lib/mlEvents');
const WhLog = require('../../lib/mlWebhookLog');
const Doppelt = require('../../lib/mlWebhookDoppelt');   // A-0700 Doppelschutz über den Inhalt (zwei Magicline-Verbindungen)
const TerminSofort = require('../../lib/terminSofort');   // A-0546 Sofort-Bestätigung (Warteschlange)
// Lena Event Bus: Idempotenz (Replay-Schutz je Event) + Automationen – liegt UM die
// bestehende Verarbeitung, ersetzt sie nicht. Ohne KV: kein Dedup, alles wie bisher.
const FinnEvents = require('../../lib/finn/events');
try { require('../../lib/finn/automations').register(); } catch (e) {}

// Mehrere Schluessel, kommagetrennt. Grund: Vercel zeigt einen einmal
// gespeicherten Wert nicht wieder an. Wer ihn nicht notiert hat, kommt sonst
// nicht mehr an die bestehende Konfiguration heran - und ihn einfach zu
// ersetzen wuerde alle bereits eingerichteten Webhooks stillegen
// (Willkommensmail, neue Mitglieder, Check-in-Feed, Leads). Mit mehreren
// Schluesseln laesst sich einer ergaenzen, ohne den anderen zu brechen.
const SECRETS = String(process.env.MAGICLINE_WEBHOOK_KEY || process.env.MAGICLINE_WEBHOOK_SECRET || '')
  .split(',').map(function (s) { return s.trim(); }).filter(Boolean);
const SECRET = SECRETS[0] || '';
// Zeitkonstanter Vergleich: der Schluessel ist das einzige, was diesen Endpunkt
// schuetzt, und er loest E-Mail-Versand aus.
function keyOk(k) {
  k = String(k || '');
  if (!k) return false;
  return SECRETS.some(function (s) {
    try {
      const a = Buffer.from(k), b = Buffer.from(s);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) { return false; }
  });
}
// A-0700: Diese Typen liefert nur die ältere Verbindung. Sie werden erfasst und im 7-Tage-Protokoll
// gezählt, lösen aber NICHTS aus (keine Mail, keine Journey, keine Timeline). Einzelne Typen lassen
// sich über ML_WEBHOOK_AKTIONEN (kommagetrennt) wieder mit ihrer Aktion einschalten.
const NUR_ERFASSEN = new Set([
  'CUSTOMER_PAYMENT_REJECTED', 'CUSTOMER_PAYMENT_CAPTURED', 'CONTRACT_REVERSED', 'CUSTOMER_DELETED',
  'EMPLOYEE_CREATED', 'EMPLOYEE_UPDATED', 'STUDIO_OPENING_HOURS_UPDATED', 'CUSTOMER_CHECKIN_STUDIOS_UPDATED', 'DEVICE_COMMAND_ACKNOWLEDGED',
]);
function nurErfassen(type) {
  return NUR_ERFASSEN.has(type) && String(process.env.ML_WEBHOOK_AKTIONEN || '').split(',').map((s) => s.trim()).indexOf(type) < 0;
}
const MAX_EVENTS = 50;   // Sicherheitskappe

function readBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// Formen (alle werden auf flache Ereignisse { type, entityId, timestamp, content, uuid } gebracht):
//  - offizielles Magicline-Format (Open-API-/Partner-Webhooks, Doku Sport Alliance):
//    { entityId, uuid, payload: [ { type, timestamp, content } ] } – der Typ steht NUR in
//    payload[].type, entityId/uuid im Umschlag (seit 21.12.2026 so live, A-0543)
//  - ältere/eigene Formen: Einzel-Event { type, entityId, content }, { events:[…] },
//    { notifications:[…] }, Array; ein Element darf selbst wieder einen payload-Umschlag haben.
function flattenEnvelope(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || !Array.isArray(x.payload)) return [x || {}];
  const items = x.payload.filter((p) => p && typeof p === 'object' && !Array.isArray(p));
  if (!items.length) return [x];
  const env = Object.assign({}, x); delete env.payload;
  return items.map((p, i) => {
    const e = Object.assign({}, env, p);
    if (p.entityId == null && x.entityId != null) e.entityId = x.entityId;
    // uuid gilt für den Umschlag: bei mehreren Ereignissen je Element eindeutig machen (Replay-Schutz).
    if (p.uuid == null && x.uuid != null) e.uuid = items.length > 1 ? (String(x.uuid) + '#' + i) : x.uuid;
    return e;
  });
}
function eventsFrom(body) {
  let list;
  if (Array.isArray(body)) list = body;
  else if (body && Array.isArray(body.events)) list = body.events;
  else if (body && Array.isArray(body.notifications)) list = body.notifications;
  else list = [body || {}];
  const out = [];
  list.forEach((x) => { flattenEnvelope(x).forEach((e) => out.push(e)); });
  return out;
}
// Typ-Felder: type/eventType/notificationType wie bisher frei; die mehrdeutigen Felder
// (event/name/topic/eventName/webhookType) nur, wenn der Wert wie ein Ereignisname aussieht
// (z. B. CUSTOMER_CHECKIN) – `name` könnte sonst ein Personenname sein.
// Ereignisname: ohne Leerzeichen, mit Trenner, einheitlich GROSS oder klein („CUSTOMER_CHECKIN“,
// „customer.checkin“, „contract-created“) – „Anna-Lena“ oder „Erika Muster“ fallen durch.
function looksLikeEvent(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!/^[A-Za-z][A-Za-z0-9]*([_.\-][A-Za-z0-9]+)+$/.test(s) || s.length > 80) return false;
  return s === s.toUpperCase() || s === s.toLowerCase();
}
function normType(v) { return String(v == null ? '' : v).trim().replace(/[.\- ]+/g, '_').toUpperCase(); }
function typeOf(e, headerType) {
  if (!e || typeof e !== 'object') return '';
  for (const f of ['type', 'eventType', 'notificationType']) {
    if (typeof e[f] === 'string' && e[f].trim()) return normType(e[f]);
  }
  for (const f of ['event', 'eventName', 'topic', 'webhookType', 'name']) {
    if (looksLikeEvent(e[f])) return normType(e[f]);
  }
  return looksLikeEvent(headerType) ? normType(headerType) : '';
}
function headerTypeOf(req) {
  const h = (req && req.headers) || {};
  return h['x-webhook-event'] || h['x-event-type'] || h['x-magicline-event'] || h['x-webhook-type'] || '';
}
// Zeitstempel: Magicline schickt payload[].timestamp in Millisekunden (Zahl); ISO-Texte auch.
function timeMsOf(e, p) {
  const c = [p.checkinDateTime, p.dateTime, p.timestamp, e.timestamp];
  for (const v of c) {
    if (v == null || v === '') continue;
    if (typeof v === 'number' || /^\d{9,}$/.test(String(v))) { const n = Number(v); return n < 1e12 ? n * 1000 : n; }
    const t = Date.parse(v); if (t) return t;
  }
  return Date.now();
}
// Kunden-ID bestimmen. Laut offizieller Magicline-Doku ist bei Kunden-/Vertrags-
// Events die customerId gleich `entityId` (Zusatzdaten stehen unter `content`,
// z. B. content.contractId). Ältere/abweichende Formen als Fallback abgedeckt.
function customerIdOf(e) {
  if (!e) return null;
  const p = e.content || e.payload || e.data || {};
  const cand = e.entityId
    || e.customerId || e.customerID
    || p.customerId || p.customerID
    || (p.customer && p.customer.id)
    || (e.customer && e.customer.id)
    || e.objectId || e.referenceId;
  return cand != null ? String(cand) : null;
}

function payloadOf(e) { return (e && (e.content || e.payload || e.data)) || {}; }

// APPOINTMENT_BOOKING_*: bei diesen Events ist entityId die bookingId (NICHT die
// customerId). Fehlen Start/Titel im Event, laden wir den Termin über die API nach
// (best effort), damit der studioweite Feed vollständig ist.
// Magicline-Kalender (Familien-Hub): zusätzlich GET /appointments/booking/{id} für
// Mitarbeiter (instructorIds), Kategorie und Status; Mitgliedsname nur „Vorname N.".
// Klappt das Detail nicht, bleiben frühere Detailwerte erhalten (upsert führt zusammen).
async function onAppointmentUpsert(e) {
  const p = payloadOf(e);
  const bid = e.entityId || p.bookingId || p.id || e.objectId;
  if (bid == null) return false;
  let start = p.startDateTime || p.start || null;
  let end = p.endDateTime || p.end || null;
  let title = p.title || p.name || null;
  let cid = p.customerId || (p.customer && p.customer.id) || null;
  let extra = {};
  try {
    const B = require('../../lib/mlBooking');
    const d = await B.bookingDetail(bid);
    if (d.ok) {
      const x = d.data;
      start = x.start || start; end = x.end || end; title = x.title || title; cid = x.customerId || cid;
      extra = { instructorIds: x.instructorIds, category: x.category, bookingStatus: x.bookingStatus, appointmentStatus: x.appointmentStatus, detailAt: Date.now() };
    }
    const prev = await MlEvents.getAppointment(bid);
    if (!(prev && prev.memberName) && cid) { const nm = await B.memberShortName(cid); if (nm) extra.memberName = nm; }
  } catch (e1) {}
  if (!start && cid) {
    try {
      const M = require('../../lib/members');
      const r = await M.ml('GET', '/appointments/booking?customerId=' + encodeURIComponent(cid));
      const list = Array.isArray(r.json) ? r.json : [];
      const hit = list.find((a) => String(a.bookingId != null ? a.bookingId : (a.id != null ? a.id : a.appointmentId)) === String(bid));
      if (hit) { start = hit.startDateTime || start; end = hit.endDateTime || end; title = hit.title || hit.name || title; }
    } catch (e2) {}
  }
  if (!start) return false;
  return MlEvents.upsertAppointment(Object.assign({ bookingId: bid, title: title || 'Termin', start: start, end: end, customerId: cid }, extra));
}

// CUSTOMER_PAYMENT_REJECTED: Team benachrichtigen (E-Mail), damit Beitragskonto/
// Rückholung angestoßen werden kann. Best effort; NIE personenbezogen ins Log.
async function onPaymentRejected(cid) {
  try {
    const M = require('../../lib/members');
    const SR = require('../../lib/studioReply');
    let m = null; try { m = await M.getMember(cid); } catch (e) {}
    const name = m ? ((((m.firstName || '') + ' ' + (m.lastName || '')).trim()) || ('Mitglied ' + cid)) : ('Mitglied ' + cid);
    await SR.notifyStudio({
      member: m || { id: cid },
      subject: '⚠️ Zahlung abgelehnt – ' + name,
      text: 'Magicline meldet eine abgelehnte Zahlung (CUSTOMER_PAYMENT_REJECTED).\n\n'
        + 'Mitglied: ' + name + (m && m.customerNumber ? (' · Nr. ' + m.customerNumber) : '') + (m && m.email ? (' · ' + m.email) : '')
        + '\n\nBitte Beitragskonto prüfen und ggf. Rückholung/Mahnung anstoßen.',
    });
    return true;
  } catch (e) { return false; }
}

// Anzeigename für den Live-Check-in-Feed: bevorzugt aus dem Event, sonst einmal per
// getMember auflösen und 7 Tage in KV cachen (datensparsam: Vorname + Initial). Best effort.
function cleanName(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 80); }
async function checkinName(cid, p) {
  p = p || {};
  const fromEvent = cleanName(p.customerName || (p.customer && p.customer.name) || ((p.firstname || p.firstName || '') + ' ' + (p.lastname || p.lastName || '')).trim());
  if (fromEvent) return fromEvent;
  try {
    const { redisPipeline } = require('../../lib/store');
    try { const [c] = await redisPipeline([['GET', 'mlx:name:' + cid]]); if (c) return c; } catch (e) {}
    const M = require('../../lib/members');
    const m = await M.getMember(cid);
    const ln = String((m && m.lastName) || '').trim();
    const nm = cleanName(((m && m.firstName) || '') + (ln ? (' ' + ln.charAt(0).toUpperCase() + '.') : ''));
    if (nm) { try { await redisPipeline([['SET', 'mlx:name:' + cid, nm, 'EX', String(7 * 86400)]]); } catch (e) {} return nm; }
  } catch (e) {}
  return null;
}

// CUSTOMER_CREATED -> neuer Interessent/Kunde in Magicline (Walk-in, Web-Formular,
// Probetraining, Direkteintrag). In die Team-Lead-Pipeline übernehmen (source
// 'magicline'), idempotent per customerId. So tauchen auch NICHT über WhatsApp
// entstandene Leads im Team-Backend auf. Datensparsam: Name, E-Mail, Telefon;
// keine sensiblen Zusatzdaten. Neue Kunden starten in Magicline als Lead – bei
// echtem Abschluss folgt separat CONTRACT_CREATED (Willkommen). Best effort.
async function onCustomerCreated(cid, p) {
  try {
    const M = require('../../lib/members');
    const Leads = require('../../lib/leadflow');
    let m = null; try { m = await M.getMember(cid); } catch (e) {}
    p = p || {};
    const fn = (m && m.firstName) || p.firstName || p.firstname || '';
    const ln = (m && m.lastName) || p.lastName || p.lastname || '';
    const name = String((fn + ' ' + ln)).replace(/\s+/g, ' ').trim() || null;
    const email = String((m && m.email) || p.email || '').trim() || null;
    const phone = String((m && (m.phonePrivateMobile || m.phonePrivate)) || p.phone || '').trim() || null;
    await Leads.recordLead({ customerId: String(cid), name: name, email: email, phone: phone, source: 'magicline' });
    return true;
  } catch (e) { return false; }
}

// CONTRACT_CANCELLED / CONTRACT_REVERSED -> Team-Hinweis für die Rückholung. (Hinweis:
// CANCELLED läuft laut Konfig auf einen anderen Server; REVERSED erreicht diese App. Beide
// Branches sind verdrahtet, falls CANCELLED später hierher geroutet wird.) Best effort.
async function onContractEnd(cid, kind) {
  try {
    const M = require('../../lib/members');
    const SR = require('../../lib/studioReply');
    let m = null; try { m = await M.getMember(cid); } catch (e) {}
    const name = m ? ((((m.firstName || '') + ' ' + (m.lastName || '')).trim()) || ('Mitglied ' + cid)) : ('Mitglied ' + cid);
    const label = kind === 'reversed' ? 'Vertrag widerrufen' : 'Vertrag gekündigt';
    await SR.notifyStudio({
      member: m || { id: cid },
      subject: '🔄 ' + label + ' – Rückholung prüfen: ' + name,
      text: 'Magicline meldet: ' + label + ' (' + (kind === 'reversed' ? 'CONTRACT_REVERSED' : 'CONTRACT_CANCELLED') + ').\n\n'
        + 'Mitglied: ' + name + (m && m.customerNumber ? (' · Nr. ' + m.customerNumber) : '') + (m && m.email ? (' · ' + m.email) : '')
        + '\n\nGuter Zeitpunkt für ein Rückhol-Angebot (Rückholung im Team-Backend / „Vorschlag von Lena").',
    });
    return true;
  } catch (e) { return false; }
}

// Kernlogik. opts.key erlaubt es, den Schlüssel aus dem Pfad zu übergeben
// (für Webhook-Systeme, die keine ?key=-Query erlauben – z. B. Magicline).
async function handleWebhook(req, res, opts) {
  opts = opts || {};
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  // ── Auth ── Schlüssel aus (Reihenfolge): Pfad -> Header x-api-key -> Query ?key=.
  if (!SECRET) { res.statusCode = 503; return res.end(JSON.stringify({ ok: false, error: 'not_configured' })); }
  // Jeder mitgeschickte Schlüssel wird einzeln geprüft (einer muss passen). Magicline sendet
  // seinen eigenen Webhook-Key im Header x-api-key – der darf den richtigen Pfad-Schlüssel
  // (/api/webhooks/ml/<key> → ?key=) nicht mehr überstimmen (27.10.2026).
  let qkey = (req.query && req.query.key) || '';
  if (!qkey) { try { qkey = new URL(req.url, 'http://x').searchParams.get('key') || ''; } catch (e) {} }
  const kandidaten = [opts.key, qkey, req.headers['x-api-key'], req.headers['x-webhook-secret'], req.headers['x-magicline-secret']].filter(Boolean);
  const key = kandidaten.find(keyOk) || '';
  if (!keyOk(key)) {
    // Nicht-personenbezogener Zähler: „Traffic kommt an, wird aber wg. Auth abgelehnt"
    // vs. „gar kein Traffic". Nur bei tatsächlich falschem/fehlendem Key.
    try { await MlEvents.bumpStat('_AUTH_REJECTED'); } catch (e) {}
    res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
  }
  // Secret-gated Diagnose (GET ?health=1): welche Webhooks kommen an? Nicht personenbezogen.
  if (req.method === 'GET') {
    let health = false; try { health = !!new URL(req.url, 'http://x').searchParams.get('health'); } catch (e) {}
    if (health) {
      let stats = {}; try { stats = await MlEvents.readStats(); } catch (e) {}
      let appts = 0; try { const now = new Date(); const from = new Date(now.getTime() - 15 * 86400000).toISOString(); const to = new Date(now.getTime() + 15 * 86400000).toISOString(); appts = (await MlEvents.listAppointments(from, to)).length; } catch (e) {}
      let checkins = 0, present = 0; try { checkins = (await MlEvents.recentCheckins(120)).length; } catch (e) {} try { present = await MlEvents.presentCount(); } catch (e) {}
      // Lena-Block (zusätzlich, bestehende Felder bleiben): Event-Dedup, Fehler, Duplikate, Scopes.
      let finn = null;
      try {
        const Cap = require('../../lib/finn/capabilities'); const ML = require('../../lib/finn/magicline');
        const caps = await Cap.status();
        finn = { events: await FinnEvents.stats(10), capabilities: { ok: caps.filter((c) => c.light === 'green').map((c) => c.scope), forbidden: caps.filter((c) => c.light === 'red').map((c) => c.scope), unknown: caps.filter((c) => c.light === 'yellow').length }, mockRequestedInProd: ML.mockRequestedInProd() };
      } catch (e) { finn = { error: 'unavailable' }; }
      // Protokoll (A-0543): Zähler je Typ der letzten 7 Tage + letzte Zeilen (ohne Personendaten).
      let protokoll = null; try { protokoll = await WhLog.summary7d(10); } catch (e) { protokoll = { error: 'unavailable' }; }
      res.statusCode = 200;
      return res.end(JSON.stringify({ ok: true, health: true, feedReady: !!MlEvents.hasStore, stats: stats, feed: { apptsAround30d: appts, checkinsStored: checkins, presentToday: present }, protokoll: protokoll, finn: finn }));
    }
    res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
  }
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }

  // Lena Journeys: Durchlauf aus dem Webhook-Verkehr anstoßen (wartet nicht, siehe lib/journeys/autotick).
  try { require('../../lib/journeys/autotick').maybe('magicline'); } catch (e) {}
  const body = await readBody(req);
  const events = eventsFrom(body).slice(0, MAX_EVENTS);
  const summary = [];
  const ids = [];   // nur fürs Protokoll – dort ausschließlich als Kurzhash
  const hType = headerTypeOf(req);
  const weg = SECRETS.findIndex((s) => s === key) > 0 ? 'alt' : 'neu';   // welche Verbindung (erster Schlüssel = neue)

  for (const e of events) {
    const type = typeOf(e, hType);
    if (e && e.entityId != null) ids.push(e.entityId);
    let action = 'ignored';
    // Doppelschutz über den Inhalt, VOR allem anderen. Speicher gestört -> nichts verarbeiten und
    // 503 antworten: Magicline stellt erneut zu, schon Erledigtes wird dann als Duplikat erkannt.
    const einmal = await Doppelt.claim(e, type);
    if (!einmal.ok) {
      if (summary.length) { try { await WhLog.record(body, summary, ids, { weg: weg }); } catch (e0) {} }
      res.statusCode = 503; return res.end(JSON.stringify({ ok: false, error: 'store_unavailable' }));
    }
    try { await MlEvents.bumpStat(type || 'UNKNOWN'); } catch (e0) {}
    // Replay-Schutz: dasselbe Event (Id bzw. Typ+Entität+Zeitstempel) läuft nur einmal
    // durch die Verarbeitung – schützt vor doppelten Mails und doppelten Feed-Einträgen.
    let rec = null;
    try { rec = await FinnEvents.ingest(e, type); } catch (e1) { rec = null; }
    if (einmal.dup && rec) rec.dup = true;
    if (einmal.dup || (rec && rec.dup)) {
      action = 'duplicate';
      if (rec) { try { await FinnEvents.finish(rec, action); } catch (e1) {} }
      summary.push({ type: type || null, action: action });
      continue;
    }
    if (nurErfassen(type)) {
      action = 'erfasst';
      if (rec) { try { await FinnEvents.finish(rec, action); } catch (e1) {} }
      summary.push({ type: type, action: action });
      continue;
    }
    try {
      // NUR echter Vertragsabschluss -> Willkommens-/Zugangs-Mail (mit Dedup) + „Neue Mitglieder".
      if (type === 'CONTRACT_CREATED') {
        const cid = customerIdOf(e);
        // A-0547: Bestandsmitglieder (Tarifwechsel/Folgevertrag) bekommen keine Willkommensmail und landen nicht in „Zuletzt beigetreten“.
        if (cid) {
          const r = W.welcomeForContract ? await W.welcomeForContract(cid) : await W.sendAccessInfoOnce(cid);
          action = r.sent ? 'welcome_sent' : ('welcome_' + (r.reason || 'skip'));
          if (r.neu !== false) { try { await NM.recordJoin(cid); } catch (e3) {} }
        }
      }
      // Studioweiter Termin-Feed (Live) aus den Buchungs-Webhooks.
      else if (type === 'APPOINTMENT_BOOKING_CREATED' || type === 'APPOINTMENT_BOOKING_UPDATED') {
        // A-0546: neue Buchung zuerst nur als Nummer für die Sofort-Bestätigung einreihen (Schalter TERMIN_SOFORT,
        // kein Open-API-Aufruf, höchstens 1,5 s). Bestätigt wird auf dem Host nach eigener Prüfung bei Magicline.
        if (type === 'APPOINTMENT_BOOKING_CREATED') { try { const p = payloadOf(e); await TerminSofort.enqueue(e.entityId != null ? e.entityId : (p.bookingId || p.id)); } catch (eq) {} }
        action = (await onAppointmentUpsert(e)) ? 'appt_upsert' : 'appt_skip';
        // A-0700: dieselbe Änderung über beide Verbindungen -> Feed ist aufgefrischt, keine zweite Folgeaktion.
        if (type === 'APPOINTMENT_BOOKING_UPDATED' && action === 'appt_upsert') {
          const bid = e.entityId != null ? e.entityId : (payloadOf(e).bookingId || payloadOf(e).id);
          if (!(await Doppelt.terminGeaendert(bid, await MlEvents.getAppointment(bid)))) { action = 'duplicate'; if (rec) rec.dup = true; }
        }
      }
      else if (type === 'APPOINTMENT_BOOKING_CANCELLED') {
        const p = payloadOf(e); const bid = e.entityId || p.bookingId || p.id || e.objectId;
        if (bid != null) { try { await TerminSofort.dequeue(bid); } catch (eq) {} }   // A-0546: noch nicht abgeholt → raus
        if (bid != null) { await MlEvents.removeAppointment(bid); action = 'appt_removed'; }
      }
      // Live-Check-in-Feed („wer ist gerade da").
      else if (type === 'CUSTOMER_CHECKIN') {
        const cid = customerIdOf(e); const p = payloadOf(e);
        if (cid) { const nm = await checkinName(cid, p); await MlEvents.recordCheckin({ customerId: cid, memberName: nm, atMs: timeMsOf(e, p) }); action = 'checkin'; }
      }
      // Check-out (manuell/automatisch) und Partner-Lebenszyklus: quittiert, damit sie im
      // Protokoll als bekannt zählen (bei AUTOMATIC_CUSTOMER_CHECKOUT ist entityId die Studio-Id).
      else if (type === 'CUSTOMER_CHECKOUT' || type === 'AUTOMATIC_CUSTOMER_CHECKOUT') { action = 'checkout_noted'; }
      else if (type === 'PARTNER_INTEGRATION_ACTIVATED' || type === 'PARTNER_INTEGRATION_DEACTIVATED') { action = 'partner_noted'; }
      // Neuer Kunde/Interessent -> in die Team-Lead-Pipeline übernehmen.
      else if (type === 'CUSTOMER_CREATED') {
        const cid = customerIdOf(e);
        if (cid) { await onCustomerCreated(cid, payloadOf(e)); action = 'lead_ingested'; }
      }
      // Zahlungsablehnung -> Team benachrichtigen (Rückholung/Mahnung).
      else if (type === 'CUSTOMER_PAYMENT_REJECTED') {
        const cid = customerIdOf(e);
        if (cid) { await onPaymentRejected(cid); action = 'payment_alerted'; }
      }
      // Öffnungszeiten/Mitarbeiter/Vertrags-Lebenszyklus: quittiert (Caches sind kurzlebig
      // bzw. clientseitig; Erweiterungspunkte für Churn/Rückholung).
      else if (type === 'STUDIO_OPENING_HOURS_UPDATED') { action = 'hours_noted'; }
      else if (type === 'EMPLOYEE_CREATED' || type === 'EMPLOYEE_UPDATED') { action = 'employee_noted'; }
      // Kündigung/Widerruf -> Team-Hinweis für die Rückholung.
      else if (type === 'CONTRACT_CANCELLED') { const cid = customerIdOf(e); if (cid) { await onContractEnd(cid, 'cancelled'); action = 'cancel_alerted'; } }
      else if (type === 'CONTRACT_REVERSED') { const cid = customerIdOf(e); if (cid) { await onContractEnd(cid, 'reversed'); action = 'reversed_alerted'; } }
    } catch (e2) { action = 'error'; }
    // Protokoll + Automationen (Timeline, Retention-Signale). Fehler dort ändern nichts am Ergebnis.
    if (rec) {
      try { await FinnEvents.finish(rec, action); } catch (e3) {}
      if (!rec.corrupt && !rec.dup && action !== 'error') { try { await FinnEvents.emit(rec, e); } catch (e4) {} }
    }
    summary.push({ type: type || null, action: action });
  }

  // EINE datensparsame Protokollzeile je Meldung (Container-Log + 7 Tage KV), siehe lib/mlWebhookLog.
  try { await WhLog.record(body, summary, ids, { weg: weg }); } catch (e) {}

  res.statusCode = 200;
  return res.end(JSON.stringify({ ok: true, handled: summary.length, summary: summary }));
}

module.exports = function handler(req, res) { return handleWebhook(req, res); };
module.exports.handleWebhook = handleWebhook;
module.exports._intern = { eventsFrom, typeOf, customerIdOf, timeMsOf };
