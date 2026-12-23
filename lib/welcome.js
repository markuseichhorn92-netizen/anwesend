'use strict';

/**
 * Zugangs-/Willkommens-Mail ans Mitglied – gemeinsamer Baustein.
 * ------------------------------------------------------------
 * Wird sowohl vom Team-Button (api/team/access-info.js, manuell) als auch vom
 * Magicline-Webhook (api/webhooks/magicline.js, automatisch bei CONTRACT_CREATED)
 * genutzt. Enthält Mitgliedsnummer, Anmelde-Hinweis und den Direkt-Link.
 *
 * Wirft nie. sendAccessInfoMail() sendet immer; sendAccessInfoOnce() sendet mit
 * Dedup (verhindert Doppelversand bei mehreren Events/Retries).
 */

const M = require('./members');
const { sendMailRaw, hasMail } = require('./mail');
const { renderEmail } = require('./emailTemplate');
const { memberLink } = require('./magic');
const { redisPipeline, hasStore } = require('./store');

function maskEmail(e) { return String(e || '').replace(/(.).*(@.*)/, '$1***$2'); }

// Baut + sendet die Zugangs-Mail an ein Mitglied (per Magicline-Kunden-ID).
// -> { ok, sent, email, reason }. Wirft nie.
async function sendAccessInfoMail(id) {
  if (!hasMail) return { ok: false, sent: false, reason: 'no_mail' };
  let m; try { m = await M.getMember(id); } catch (e) { m = null; }
  if (!m) return { ok: false, sent: false, reason: 'not_found' };
  const p = M.publicProfile(m) || {};
  const email = p.email && String(p.email).trim();
  if (!email) return { ok: false, sent: false, reason: 'no_email' };

  const portal = await memberLink(String(id), 'home');
  const first = String(p.firstName || '').trim();
  const panel = [];
  if (p.customerNumber) panel.push({ label: 'Mitgliedsnummer', value: String(p.customerNumber) });
  panel.push({ label: 'Anmeldung', value: 'Mitgliedsnummer + Geburtsdatum' });
  panel.push({ label: 'Studio', value: 'Fit-Inn Trier · Auf Hirtenberg 8' });

  // Lena Journeys: Link „Per WhatsApp verbinden" (wa.me mit START-Code, 14 Tage gültig).
  // Nur wenn die Journeys laufen und eine WhatsApp-Nummer bekannt ist. Wer den Code
  // abschickt, willigt aktiv ein – der Text darunter sagt genau, wozu.
  let wa = null;
  try {
    const J = require('./journeys');
    if (J.config().on()) {
      const code = await J.createCode(String(id), ['service', 'marketing'], 14 * 86400, 'welcome');
      const link = code ? J.waLink(code) : null;
      if (link) wa = link;
    }
  } catch (e) { wa = null; }

  const em = renderEmail({
    preheader: 'So kommst du in deinen Mitgliederbereich.',
    name: first,
    eyebrow: 'Dein Zugang',
    headline: 'Willkommen – dein Mitgliederbereich',
    intro: [
      'Schön, dass du dabei bist! In deinem Mitgliederbereich kannst du Termine buchen, deine Daten verwalten, dein Training verfolgen und uns direkt schreiben.',
      'Melde dich einfach mit deiner Mitgliedsnummer und deinem Geburtsdatum an – fertig. Deine vollständigen Vertragsunterlagen erhältst du gesondert.',
    ],
    panel: panel,
    button: { label: 'Zum Mitgliederbereich', href: portal },
    secondary: wa ? { label: 'Per WhatsApp verbinden', href: wa } : undefined,
    note: wa ? 'Per WhatsApp erinnern wir dich an deine Termine und begleiten dich durch die ersten Wochen – mit Motivation und Tipps passend zu deinen Check-ins, höchstens zwei Nachrichten pro Woche. Freiwillig; Abmeldung jederzeit mit „STOP".' : undefined,
    promo: true,
    footer: 'member',
  });

  let sent = false;
  try { const r = await sendMailRaw({ to: email, subject: 'Dein Zugang zum Fit-Inn Mitgliederbereich', text: em.text, html: em.html }); sent = !!(r && r.ok); } catch (e) {}
  return { ok: sent, sent: sent, email: maskEmail(email), reason: sent ? null : 'send_failed' };
}

// Wie oben, aber nur EINMAL je Mitglied (Dedup-Flag im Store). Verhindert, dass
// z. B. wiederholte Webhook-Zustellungen mehrere Willkommens-Mails auslösen.
// Schlägt der Versand fehl, wird das Flag wieder freigegeben (Retry bleibt möglich).
async function sendAccessInfoOnce(id, ttlSec) {
  const key = 'welcomed:' + String(id);
  const ttl = ttlSec || (90 * 86400);
  if (hasStore) {
    try {
      const [setRes] = await redisPipeline([['SET', key, String(Date.now()), 'NX', 'EX', String(ttl)]]);
      if (setRes == null) return { ok: false, sent: false, reason: 'already_sent' };
    } catch (e) { /* ohne Dedup weitermachen */ }
  }
  const r = await sendAccessInfoMail(id);
  if (!r.sent && hasStore) { try { await redisPipeline([['DEL', key]]); } catch (e) {} }
  return r;
}

// A-0547: Ist das wirklich ein NEUES Mitglied? CONTRACT_CREATED kommt auch bei Bestands-
// mitgliedern (z. B. Tarifwechsel, neuer Folgevertrag). Maßstab wie Lena-Betreuung Tag 0
// (betreuung.py concl_of): FRÜHESTER Abschluss aller Verträge. -> true (neu, ≤ NEU_TAGE),
// false (Bestand), null (unbekannt: API-Fehler/keine Daten -> wie bisher senden). Wirft nie.
const NEU_TAGE = 30;
function fruehesterAbschluss(contracts) {
  const ds = (Array.isArray(contracts) ? contracts : [])
    .map((c) => String((c && (c.conclusionDate || c.createdDate || c.startDate)) || '').slice(0, 10))
    .filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort();
  return ds[0] || null;
}
async function istNeumitglied(id, nowMs) {
  let r; try { r = await M.ml('GET', '/customers/' + encodeURIComponent(String(id)) + '/contracts'); } catch (e) { return null; }
  if (!r || r.status !== 200 || !Array.isArray(r.json)) return null;
  const d = fruehesterAbschluss(r.json); if (!d) return null;
  const alterTage = Math.floor(((nowMs || Date.now()) - Date.parse(d + 'T00:00:00Z')) / 86400000);
  return alterTage <= NEU_TAGE;
}

// Webhook CONTRACT_CREATED: Zugangsmail nur für neue Mitglieder (Schalter WELCOME_NUR_NEUE, Standard an;
// „0“ = altes Verhalten). -> { sent, reason, neu } – neu=false heißt: auch NICHT in „Zuletzt beigetreten“.
async function welcomeForContract(id, nowMs) {
  if (process.env.WELCOME_NUR_NEUE !== '0') {
    const neu = await istNeumitglied(id, nowMs);
    if (neu === false) return { ok: false, sent: false, reason: 'bestand', neu: false };
  }
  const r = await sendAccessInfoOnce(id);
  return Object.assign({}, r, { neu: true });
}

// Team-Knopf (manueller Versand) setzt denselben Merker, damit ein später ankommender
// Webhook nicht noch einmal dieselbe Mail schickt. Wirft nie.
async function markWelcomed(id, ttlSec) {
  if (!hasStore) return false;
  try { await redisPipeline([['SET', 'welcomed:' + String(id), String(Date.now()), 'NX', 'EX', String(ttlSec || (90 * 86400))]]); return true; } catch (e) { return false; }
}

module.exports = { sendAccessInfoMail, sendAccessInfoOnce, maskEmail, istNeumitglied, welcomeForContract, markWelcomed, fruehesterAbschluss, NEU_TAGE };
