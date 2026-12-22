'use strict';

/**
 * Studio-Antworten ins Postfach (Inhaber → Kunde).
 * ------------------------------------------------
 * Zwei Wege, gemeinsamer Kern:
 *   - Weg A (Inbound): Studio-Benachrichtigungen tragen ein getoktes Reply-To
 *     (pf.<token>@INBOUND_EMAIL_DOMAIN). Antwortet der Inhaber im Mailprogramm,
 *     empfängt api/inbound-email.js die Mail und ruft applyOwnerReply().
 *   - Weg B (Link): notifyStudio() hängt einen signierten „Im Postfach
 *     antworten"-Link an; api/studio-reply.js verifiziert ihn und ruft
 *     applyOwnerReply().
 * applyOwnerReply() schreibt die Antwort als „Team"-Nachricht ins Postfach UND
 * schickt sie dem Kunden per E-Mail.
 *
 * Token = memberId.vorgangId.HMAC(secret), konstantzeit-geprüft. Secret nur als
 * Env-Var (STUDIO_REPLY_SECRET, Fallback RECORD_SECRET).
 */

const crypto = require('node:crypto');
const M = require('./members');
const Inbox = require('./inbox');
const { sendMailRaw, hasMail } = require('./mail');
const { renderEmail, BASE } = require('./emailTemplate');
const { memberLink } = require('./magic');
const WA = require('./whatsapp');
const Push = require('./push');
const Receipts = require('./receipts');

// Signatur-Secret NUR aus der Umgebung. KEIN fest verdrahteter Fallback:
// Das Repo ist öffentlich – ein Literal hier ließe jeden gültige Antwort-Tokens
// fälschen (Postfach-Injektion / Vorgangs-Einsicht). Ohne Secret werden keine
// Tokens erzeugt und Verifizierung schlägt fehl (fail-closed).
const SECRET = process.env.STUDIO_REPLY_SECRET || process.env.RECORD_SECRET || '';
const hasSecret = !!SECRET;
const INBOUND_DOMAIN = (process.env.INBOUND_EMAIL_DOMAIN || '').trim().replace(/^@/, '');
const TO = process.env.MAIL_TO || 'info@fit-inn-trier.de';
const RESEND_KEY = process.env.RESEND_API_KEY;

// ── Token ──
// Signatur als Kleinbuchstaben-Hex: E-Mail-Systeme schreiben den lokalen Teil einer
// Adresse häufig komplett klein. Hex ([0-9a-f]) übersteht das unverändert –
// Base64url (case-sensitive) ging dabei kaputt. 32 Hex = 128 Bit.
function sign(mid, vid) {
  return crypto.createHmac('sha256', SECRET).update(String(mid) + ':' + String(vid)).digest('hex').slice(0, 32);
}
function replyToken(memberId, vorgangId) {
  if (!hasSecret) return null;
  const mid = String(memberId), vid = String(vorgangId);
  return mid + '.' + vid + '.' + sign(mid, vid);
}
function verifyReplyToken(token) {
  if (!hasSecret) return null;   // fail-closed: ohne Secret keine gültigen Tokens
  if (!token || typeof token !== 'string') return null;
  const p = token.split('.');
  if (p.length !== 3 || !p[0] || !p[1]) return null;
  let ok = false;
  // p[2] case-insensitiv vergleichen (Adresse kann unterwegs kleingeschrieben werden).
  try { const a = Buffer.from(String(p[2]).toLowerCase()), b = Buffer.from(sign(p[0], p[1])); ok = a.length === b.length && crypto.timingSafeEqual(a, b); }
  catch (e) { ok = false; }
  return ok ? { memberId: p[0], vorgangId: p[1] } : null;
}

function inboundAddress(memberId, vorgangId) {
  if (!INBOUND_DOMAIN) return null;
  const tok = replyToken(memberId, vorgangId);
  return tok ? ('pf.' + tok + '@' + INBOUND_DOMAIN) : null;
}
function studioReplyUrl(memberId, vorgangId) {
  const tok = replyToken(memberId, vorgangId);
  return tok ? (BASE + '/api/studio-reply?t=' + encodeURIComponent(tok)) : null;
}

// Token aus einer Inbound-Empfänger-Adresse "pf.<token>@domain" (auch in
// "Name <pf.x@d>" oder kommaseparierten Listen) extrahieren.
function tokenFromAddress(addr) {
  if (!addr) return null;
  const m = String(addr).match(/pf\.([A-Za-z0-9._=-]+)@/);
  return m ? m[1] : null;
}

// Zitierte Historie / Signatur aus einer E-Mail-Antwort entfernen (best effort).
function extractLatestReply(raw) {
  const s = String(raw || '').replace(/\r\n/g, '\n');
  const lines = s.split('\n');
  const markers = [
    /^\s*>/,                                       // zitierte Zeile
    /^\s*Am\s.+\sschrieb(\s.*)?:/i,                // "Am … schrieb …:"
    /^\s*On\s.+\swrote:/i,                         // "On … wrote:"
    /^-{2,}\s*Original(\s|-).*/i,                  // "----- Original Message"
    /^\s*(Von|From|Gesendet|Sent|Betreff|Subject):\s/i, // Header-Block der zitierten Mail
    /^\s*_{5,}\s*$/, /^\s*-{5,}\s*$/,              // lange Trennlinien
  ];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^--\s?$/.test(ln)) break;                 // Signatur-Trenner "-- "
    let hit = false;
    for (let j = 0; j < markers.length; j++) { if (markers[j].test(ln)) { hit = true; break; } }
    if (hit) break;
    out.push(ln);
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text || s.trim();   // Fallback: ganzer Text, falls Heuristik alles entfernt
}

// Body einer empfangenen Resend-Mail nachladen (der email.received-Webhook liefert
// nur Metadaten). GET /emails/receiving/{id}; bevorzugt Klartext, sonst HTML entkernt.
async function fetchReceivedBody(emailId) {
  if (!RESEND_KEY || !emailId) return '';
  try {
    const r = await fetch('https://api.resend.com/emails/receiving/' + encodeURIComponent(emailId), {
      headers: { Authorization: 'Bearer ' + RESEND_KEY },
    });
    if (!r.ok) return '';
    const j = await r.json().catch(function () { return null; });
    if (!j) return '';
    if (j.text) return String(j.text);
    if (j.html) return String(j.html)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<\/(p|div|br|li|tr|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return '';
  } catch (e) { return ''; }
}

// Studio-Benachrichtigung über eine Mitglieder-Nachricht: an MAIL_TO, mit
// Inbound-Reply-To (Weg A, falls konfiguriert) + Antworten-Link (Weg B).
async function notifyStudio(o) {
  if (!hasMail) return { ok: false, error: 'no_mail' };
  o = o || {};
  const v = o.vorgang || {};
  const m = o.member || {};
  const mid = m.id != null ? m.id : m.customerId;
  const haveCtx = mid != null && v.id != null;
  const replyTo = haveCtx ? inboundAddress(mid, v.id) : null;
  const link = haveCtx ? studioReplyUrl(mid, v.id) : null;
  const text = String(o.text || '') + (link
    ? ('\n\n— So antwortest du dem Mitglied —\n'
        + (replyTo ? 'Antworte einfach direkt auf diese E-Mail – deine Antwort erscheint automatisch im Postfach des Mitglieds und geht ihm zusätzlich per E-Mail zu.\n\n' : '')
        + 'Oder direkt im Postfach antworten:\n' + link)
    : '');
  return sendMailRaw({ to: TO, subject: o.subject, text: text, replyTo: replyTo || undefined, attachments: o.attachments });
}

// Zustellstatus an der eben gesendeten Team-Nachricht vermerken. Der Versand dauert mehrere Sekunden; schreibt der Kunde in der
// Zeit, steht seine Nachricht schon im Speicher. Deshalb frisch laden und nur diese eine Nachricht ändern (A-0570) – vorher
// überschrieb der alte Stand die Kundennachricht. → { v: aktueller Vorgang, at: Zeitstempel für die Status-Meldungen | null }
async function versandVermerken(memberId, v, setzen) {
  const alt = (v.messages || []).slice().reverse().find((x) => x && x.from === 'team');
  if (!alt) return { v: v, at: null };
  const frisch = await Inbox.get(memberId, v.id);
  const mm = frisch && (frisch.messages || []).slice().reverse().find((x) => x && x.from === 'team' && x.at === alt.at && x.text === alt.text);
  if (!mm) { setzen(alt); return { v: v, at: alt.at }; }   // Speicher gerade nicht lesbar: lieber kein Status als alten Stand schreiben
  setzen(mm);
  await Inbox.save(memberId, frisch);
  return { v: frisch, at: mm.at };
}

// Strikter WhatsApp-Weg (A-0365, Lena-App): nur WhatsApp-Freitext, nie E-Mail/Vorlage-Ausweichen.
// Fenster nicht offen (auch „unbekannt") -> { ok:false, error:'window_closed' }, NICHTS gespeichert.
async function strictWhatsAppReply(memberId, vorgangId, text, opts) {
  const v0 = await Inbox.get(memberId, vorgangId);
  if (!v0) return { ok: false, error: 'not_found' };
  const phone = v0.phone || (v0.member && v0.member.phone) || null;
  if (!(WA.hasWhatsApp && phone)) return { ok: false, error: 'no_whatsapp' };
  let win = 'unknown';
  try { win = await require('./journeys/window').state(phone); } catch (e) { win = 'unknown'; }
  if (win !== 'open') {
    // A-0553 (Schalter WA_FREITEXT_FENSTER=1): Türöffner-Vorlage senden, Freitext zurückhalten und bei der Antwort des Kunden
    // ausliefern. Nicht möglich (kein Ok von Meta, STOP, …) → wie bisher window_closed, nichts gespeichert.
    let grund = null;   // A-0556: warum auch der Türöffner nicht ging (stop, kein_whatsapp, zu_viele, …) – nur Zusatzfeld, error bleibt window_closed
    try {
      const FT = require('./waFreitext');
      if (FT.on()) {
        const r = await FT.einreihen({ memberId: memberId, vorgangId: vorgangId, phone: phone, text: text, author: opts.author, name: (v0.member && v0.member.name) || null });
        if (r && r.ok) return r;
        grund = (r && r.error) || null;
      }
    } catch (e) { /* Rückfall unten */ }
    return grund ? { ok: false, error: 'window_closed', grund: grund } : { ok: false, error: 'window_closed' };
  }
  let v = await Inbox.teamReply(memberId, vorgangId, text, { author: opts.author });
  if (!v) return { ok: false, error: 'not_found' };
  let r = null; try { r = await WA.sendText(phone, text); } catch (e) { r = null; }
  const good = !!(r && r.ok !== false);
  const verm = await versandVermerken(memberId, v, (mm) => { mm.ch = 'whatsapp'; mm.st = good ? 'sent' : 'failed'; });
  v = verm.v;
  if (verm.at && good && r.id) { try { await Receipts.track(r.id, { m: memberId, v: vorgangId, at: verm.at }); } catch (e) {} }
  if (!good) return { ok: false, error: 'send_failed', vorgang: v };
  return { ok: true, vorgang: v, channel: 'whatsapp' };
}

// Freigegebene Vorlage (feste Liste) per Twilio senden; nur WhatsApp.
async function sendTeamTemplate(memberId, vorgangId, tpl, opts) {
  opts = opts || {};
  const v0 = await Inbox.get(memberId, vorgangId);
  if (!v0) return { ok: false, error: 'not_found' };
  const phone = v0.phone || (v0.member && v0.member.phone) || null;
  if (!(WA.hasTwilio && phone)) return { ok: false, error: 'no_whatsapp' };
  let v = await Inbox.teamReply(memberId, vorgangId, '[Vorlage] ' + tpl.title, { author: opts.author });
  if (!v) return { ok: false, error: 'not_found' };
  let r = null; try { r = await WA.sendContentTemplate(phone, tpl.sid, opts.vars || undefined); } catch (e) { r = null; }
  const good = !!(r && r.ok !== false);
  const verm = await versandVermerken(memberId, v, (mm) => { mm.ch = 'whatsapp'; mm.st = good ? 'sent' : 'failed'; });
  v = verm.v;
  if (verm.at && good && r.id) { try { await Receipts.track(r.id, { m: memberId, v: vorgangId, at: verm.at }); } catch (e) {} }
  return good ? { ok: true, vorgang: v, channel: 'whatsapp' } : { ok: false, error: 'send_failed', vorgang: v };
}

// Beide Wege münden hier: Team-Antwort ins Postfach + Zustellung an den Kunden.
// opts.channel ('whatsapp' | 'email') erzwingt den Kanal; sonst wird der Herkunfts-
// kanal des Vorgangs genutzt. Ist der gewünschte Kanal nicht möglich (keine Nummer/
// keine Mail/24h-Fenster zu), wird automatisch auf den anderen ausgewichen.
// Knöpfe mitgegeben? 2–10 Optionen, oder (A-0475) genau der Menü-Knopf „☰ Menü“ allein.
function knopfOk(b) {
  const o = b && Array.isArray(b.options) ? b.options : null;
  return !!o && (o.length >= 2 || (o.length === 1 && !!o[0] && o[0].id === 'menu:open'));
}

// Liefert { ok, vorgang, channel } – channel = tatsächlich genutzter Kanal (oder null).
async function applyOwnerReply(memberId, vorgangId, rawText, opts) {
  opts = opts || {};
  // A-0556: strict = in der Lena-App getippte WhatsApp-Antwort, keine Mail – der Zitatfilter würde Zeilen wie „Von: …“ oder „> …“ verschlucken.
  const text = opts.strict ? String(rawText == null ? '' : rawText).trim() : extractLatestReply(rawText);
  if (!text) return { ok: false, error: 'empty' };
  if (opts.strict) return strictWhatsAppReply(memberId, vorgangId, text, opts);
  let v = await Inbox.teamReply(memberId, vorgangId, text, { author: opts.author });
  if (!v) return { ok: false, error: 'not_found' };

  // A-0446 Ein Lena für alle Chats: im Website-/Portal-Chat steht Lenas Antwort im Postfach (wie oben) und geht
  // als Chat-Antwort zurück – kein WhatsApp, keine Mail, kein Push.
  const Kanal = require('./kanal');
  if (Kanal.web()) {
    const b = knopfOk(opts.buttons) ? opts.buttons : null;
    Kanal.sammle(b ? { text: b.body || text, optionen: b.options } : { text: text });
    try {
      const mm = (v.messages || []).slice().reverse().find((x) => x && x.from === 'team');
      if (mm) { mm.ch = Kanal.name(); mm.st = 'sent'; await Inbox.save(memberId, v); }
    } catch (e) {}
    return { ok: true, vorgang: v, channel: Kanal.name() };
  }

  let m = null; try { m = await M.getMember(memberId); } catch (e) {}
  const email = (m && m.email) || (v.member && v.member.email) || null;
  const phone = v.phone || (v.member && v.member.phone) || (m && (m.phonePrivate || m.phoneMobile || m.phoneBusiness)) || null;

  let want = opts.channel;
  if (want !== 'email' && want !== 'whatsapp') want = (v.channel === 'whatsapp') ? 'whatsapp' : 'email';

  // Liefern die Provider-Nachrichten-ID (für Zustell-/Lesestatus) oder null bei Fehlschlag.
  async function viaWhatsApp() {
    if (!(WA.hasWhatsApp && phone)) return null;
    // Außerhalb des 24h-Fensters nimmt der Anbieter Freitext zwar an, stellt ihn aber nie zu
    // (131047/63016 kommt erst später per Status). Deshalb vorher wissen, ob das Fenster offen
    // ist (lib/journeys/window: letzte eingehende Nachricht), und bei „zu" gleich die Vorlage
    // nehmen – bzw. die Mail, wenn es keine Vorlage gibt.
    //   open     -> wie bisher (Knöpfe, Freitext)
    //   closed   -> Vorlage; ohne Vorlage lieber die Mail als ein Freitext, der nie ankommt
    //   unknown  -> (keine Nachricht in den letzten 7 Tagen / vor Einführung der Merkliste)
    //               Vorlage, wenn es eine gibt – die kommt immer an; sonst wie bisher
    let win = 'unknown';
    try { win = await require('./journeys/window').state(phone); } catch (e) { win = 'unknown'; }
    if (win !== 'open' && WA.hasWaText) {
      try { const r = await WA.sendFreeText(phone, text); if (r && r.ok !== false) return { id: r.id || null }; } catch (e) {}
      if (win === 'closed') return null;
    }
    if (win === 'closed' && hasMail && email) return null;
    // 0) Anklickbare Auswahl (Quick-Reply-Buttons) – nur wenn der Aufrufer Optionen
    //    mitgibt und der Anbieter das kann (Meta immer, Twilio nur mit Vorlage). Der
    //    `text` enthält dieselben Optionen bereits nummeriert, daher ist der Fallback
    //    unten (sendText) inhaltlich vollständig, falls der Button-Versand nicht geht.
    if (knopfOk(opts.buttons) && typeof WA.sendButtons === 'function') {
      try { const r = await WA.sendButtons(phone, { body: opts.buttons.body || text, options: opts.buttons.options, content: opts.buttons.content }); if (r && r.ok !== false) return { id: r.id || null }; } catch (e) {}
    }
    // 1) Session-Freitext (nur INNERHALB des 24h-Fensters zustellbar).
    try { const r = await WA.sendText(phone, text); if (r && r.ok !== false) return { id: r.id || null }; } catch (e) {}
    // 2) Fallback: genehmigte Freitext-Vorlage (auch AUSSERHALB des 24h-Fensters zustellbar).
    try { if (WA.hasWaText) { const r = await WA.sendFreeText(phone, text); if (r && r.ok !== false) return { id: r.id || null }; } } catch (e) {}
    return null;
  }
  async function viaEmail() {
    if (!(hasMail && email)) return null;
    try {
      const portal = await memberLink(memberId, 'postfach');
      const em = renderEmail({
        preheader: 'Neue Antwort von Fit-Inn Trier zu „' + (v.subject || 'deinem Anliegen') + '".',
        name: (m && m.firstName) || (v.member && String(v.member.name || '').split(' ')[0]) || '',
        eyebrow: 'Antwort vom Team',
        headline: 'Wir haben dir geantwortet',
        intro: text.split(/\n{2,}/).map(function (s) { return s.trim(); }).filter(Boolean),
        panel: v.ref ? [{ label: 'Vorgang', value: ((v.subject || '') + ' · ' + v.ref).trim() }] : null,
        button: { label: 'Im Postfach ansehen', href: portal },
        footer: 'member',
      });
      // Reply-To = getokte Inbound-Adresse: antwortet der Kunde auf diese Mail,
      // landet seine Antwort wieder im selben Vorgang im Postfach.
      const mail = await sendMailRaw({ to: email, subject: 'Antwort von Fit-Inn Trier' + (v.ref ? (' · ' + v.ref) : ''), text: em.text, html: em.html, replyTo: inboundAddress(memberId, vorgangId) || undefined });
      return (mail && mail.ok !== false) ? { id: mail.id || null } : null;
    } catch (e) { return null; }
  }

  let used = null, sentId = null;
  if (want === 'whatsapp') { let r = await viaWhatsApp(); if (r) { used = 'whatsapp'; sentId = r.id; } else { r = await viaEmail(); if (r) { used = 'email'; sentId = r.id; } } }
  else { let r = await viaEmail(); if (r) { used = 'email'; sentId = r.id; } else { r = await viaWhatsApp(); if (r) { used = 'whatsapp'; sentId = r.id; } } }

  // Kanal + Anfangsstatus ('sent') an der gerade gesendeten Nachricht markieren und
  // – falls der Provider eine ID lieferte – für die Status-Webhooks tracken.
  if (used) {
    try {
      const verm = await versandVermerken(memberId, v, (mm) => { mm.ch = used; if (!mm.st) mm.st = 'sent'; });
      v = verm.v;
      if (verm.at && sentId) { try { await Receipts.track(sentId, { m: memberId, v: vorgangId, at: verm.at }); } catch (e) {} }
    } catch (e) {}
  } else if (phone || email) {
    // Es gäbe einen Kanal, aber der Versand ging nicht (z. B. WhatsApp ohne Vorlage/Fenster,
    // Mail-Fehler) -> Nachricht als „nicht zugestellt" markieren statt still ohne Status zu lassen.
    try {
      v = (await versandVermerken(memberId, v, (mm) => { if (!mm.st) { mm.ch = (want === 'whatsapp' ? 'whatsapp' : 'email'); mm.st = 'failed'; } })).v;
    } catch (e) {}
  }

  // Zusätzlich Push an die eigene App (best effort; schläft, bis FCM konfiguriert ist).
  try {
    if (Push.hasPush) await Push.sendToMember(memberId, {
      title: 'Antwort vom Team',
      body: (v.subject ? ('„' + v.subject + '": ') : '') + String(text).replace(/\s+/g, ' ').slice(0, 120),
      url: '/mitglieder?go=postfach',
      data: { vorgang: String(vorgangId) },
    });
  } catch (e) { /* Push ist optional */ }

  return { ok: true, vorgang: v, channel: used };
}

function who(m) {
  m = m || {};
  return ((((m.firstName || '') + ' ' + (m.lastName || '')).trim()) || 'Mitglied')
    + (m.customerNumber ? ' (' + m.customerNumber + ')' : '');
}

// Antwort des KUNDEN per E-Mail: als Mitglieder-Nachricht in den Vorgang hängen
// (Inbox.reply) und das Studio benachrichtigen (mit Inbound-Reply-To + Link, sodass
// der Inhaber direkt weiter antworten kann). So sind E-Mail- UND Portal-Nachrichten
// vollständig im Postfach des Kunden.
async function applyMemberReply(memberId, vorgangId, rawText, opts) {
  const text = extractLatestReply(rawText);
  if (!text) return { ok: false, error: 'empty' };
  const v = await Inbox.reply(memberId, vorgangId, text, null, opts && (opts.voice || opts.media) ? { voice: !!opts.voice, media: opts.media } : undefined);
  if (!v) return { ok: false, error: 'not_found' };
  try {
    let m = null; try { m = await M.getMember(memberId); } catch (e) {}
    const via = v.channel === 'whatsapp' ? 'WhatsApp' : 'E-Mail';
    await notifyStudio({ member: m || { id: memberId }, vorgang: v,
      subject: '💬 Antwort per ' + via + ' – ' + who(m) + ' · ' + (v.ref || ''),
      text: 'Das Mitglied hat per ' + via + ' auf einen Vorgang geantwortet.\n\n'
        + 'Mitglied: ' + who(m) + (m && m.email ? (' · ' + m.email) : '')
        + '\nVorgang: ' + (v.subject || '—') + ' (' + (v.ref || '') + ')'
        + '\n\nNachricht des Mitglieds:\n' + text });
  } catch (e) { /* Studio-Benachrichtigung ist best effort */ }
  return { ok: true, vorgang: v };
}

module.exports = {
  replyToken, verifyReplyToken, inboundAddress, studioReplyUrl,
  tokenFromAddress, extractLatestReply, fetchReceivedBody, notifyStudio,
  applyOwnerReply, applyMemberReply, sendTeamTemplate,
};
