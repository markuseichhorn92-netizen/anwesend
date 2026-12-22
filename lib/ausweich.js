'use strict';

/**
 * Ausweichweg WhatsApp → SMS → E-Mail (A-0477, Variante B, Markus 19.12.2026).
 * -----------------------------------------------------------------------------
 * Wer per WhatsApp nicht erreichbar ist (kein WhatsApp, Festnetz, keine Nummer), bekommt Service-Nachrichten
 * (Bestätigung, Erinnerung, Code) per SMS mit Absender „FitInn", sonst per E-Mail von lena@fit-inn-trier.de.
 * Betreuung/Journeys nie per SMS – per E-Mail nur für Mitglieder (Bestandskunden-Ausnahme § 7 Abs. 3 UWG) bzw. mit
 * Werbe-Einwilligung, immer mit Abmeldelink. Jede SMS/E-Mail trägt einen persönlichen Antwort-Link in den Lena-Website-Chat
 * (lena-webchat /intern/antwortlink); E-Mail-Antworten des Kunden gehen an Lena (Kennung [FI-…] im Betreff, Nachtrag 2/3).
 *
 * Schalter (lena-zentrale.env), fehlend = AUS:
 *   WA_AUSWEICH=1            Hauptschalter
 *   KANAL_SMS=0|1            SMS erlaubt (Standard 1, wenn Hauptschalter an)
 *   KANAL_MAIL=0|1           E-Mail erlaubt (Standard 1)
 *   SMS_MONAT_MAX=300        Monatsdeckel SMS-Teile (darüber nur noch E-Mail)
 *   AUSWEICH_SMS_ABSENDER    Standard „FitInn" (alphanumerisch, keine SMS-Antwort möglich → Antwort-Link)
 *   AUSWEICH_MAIL_FROM       Standard „Lena von Fit-Inn <lena@fit-inn-trier.de>", Antwort-an dieselbe Adresse
 *   AUSWEICH_MAIL_REPLY      Antwort-an abweichend (Übergang: info@fit-inn-trier.de, solange lena@ noch nicht bei Lena ankommt)
 *   RESEND_INBOUND_KEY       Lese-Schlüssel für eingehende Mails (Resend Receiving), nur für abholen()
 * Je Person wird der Weg gemerkt, der funktioniert (KV aw:kanal:<nummer>), damit nicht jede Nachricht erst scheitert.
 * Keine Nachrichteninhalte/Nummern/Adressen in Logs – nur Anlass, Weg, Ergebnis.
 */

const crypto = require('crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');

const TAG = 86400;
const WA_FEHLT = { 63003: 1, 63024: 1, 21211: 1, 131026: 1 };                    // WhatsApp nicht möglich → SMS
const SMS_FEHLT = { 21614: 1, 21408: 1, 21610: 1, 30003: 1, 30005: 1, 30006: 1 };  // Festnetz/unzustellbar/abgemeldet → E-Mail
const STUDIO_TEL = '0651 308524';

function an() { return process.env.WA_AUSWEICH === '1'; }
function smsAn() { return an() && process.env.KANAL_SMS !== '0'; }
function mailAn() { return an() && process.env.KANAL_MAIL !== '0'; }
function log(o) { try { console.log('[ausweich]', JSON.stringify(o)); } catch (e) {} }
function monat(now) { return new Date(now || Date.now()).toISOString().slice(0, 7); }
function tag(now) { return new Date(now || Date.now()).toISOString().slice(0, 10); }
async function zaehle(kanal, now) { try { await KV.incr('aw:z:' + tag(now) + ':' + kanal, 40 * TAG); } catch (e) {} }

// ---------- Kanal-Merker ----------
async function merke(phone, kanal, grund) {
  const p = Phone.canon(phone); if (!p || ['wa', 'sms', 'mail'].indexOf(kanal) < 0) return false;
  await KV.set('aw:kanal:' + p, { k: kanal, g: String(grund || '').slice(0, 40), at: Date.now() }, 180 * TAG);
  return true;
}
async function kanalFuer(phone) {
  const p = Phone.canon(phone); if (!p) return 'mail';
  const r = await KV.getJSON('aw:kanal:' + p).catch(() => null);
  return (r && r.k) || 'wa';
}
// Fehlercode → nächster Weg (null = kein Ausweichen, z. B. Fenster zu oder Deckel)
function nachWaFehler(code) { return WA_FEHLT[Number(code) || 0] ? 'sms' : null; }
function nachSmsFehler(code) { return SMS_FEHLT[Number(code) || 0] ? 'mail' : null; }

// ---------- SMS ----------
// GSM-7: Umlaute gehen, Emojis/Gedankenstriche/typografische Anführungszeichen nicht (sonst 70 statt 160 Zeichen je Teil).
const NICHT_GSM = /[^\n\r\x20-\x7EÄÖÜäöüßéèàùìòÇØøÅåÆæÉÑñ€£¥§¿¡]/;
function gsm7(t) {
  return String(t || '').replace(/[–—]/g, '-').replace(/[„“”]/g, '"').replace(/[‚‘’]/g, "'").replace(/…/g, '...')
    .replace(new RegExp(NICHT_GSM.source, 'g'), '').replace(/[ \t]+/g, ' ').trim();
}
function smsTeile(t) {
  const s = String(t || '');
  const ext = (s.match(/[€^{}\\[~\]|]/g) || []).length;   // zählen in GSM-7 doppelt
  const n = s.length + ext;
  return NICHT_GSM.test(s) ? (s.length <= 70 ? 1 : Math.ceil(s.length / 67)) : (n <= 160 ? 1 : Math.ceil(n / 153));
}

// Kurztexte (Ziel: 1 SMS-Teil inkl. Link). link = fertiger Link aus antwortLink() – nie vom Modell erzeugt.
function smsText(anlass, v) {
  v = v || {};
  const hallo = v.vorname && v.vorname !== 'du' ? 'Hi ' + v.vorname : 'Hi';
  const l = v.link ? ' Antworten: ' + v.link : (' Fragen? ' + STUDIO_TEL);
  let t;
  if (anlass === 'bestaetigung') t = hallo + ', dein ' + (v.art || 'Termin') + ' bei Fit-Inn: ' + v.datum + ' um ' + v.uhrzeit + ' Uhr.' + l;
  else if (anlass === 'erinnerung') t = hallo + ', Erinnerung: ' + v.datum + ' um ' + v.uhrzeit + ' Uhr ' + (v.art || 'Termin') + ' bei Fit-Inn.' + l;
  else if (anlass === 'code') t = 'Dein Fit-Inn-Code: ' + v.code + ' (10 Min. gültig). Nicht weitergeben.';
  else t = hallo + ', ' + String(v.text || '') + l;
  return gsm7(t);
}

async function sendSms(phone, text, opts) {
  opts = opts || {};
  if (!smsAn()) return { ok: false, error: 'aus' };
  const p = Phone.canon(phone); if (!p) return { ok: false, error: 'nummer' };
  const max = Number(process.env.SMS_MONAT_MAX || 300);
  const mk = 'aw:sms:' + monat(opts.now);
  const teile = smsTeile(text);
  const bisher = Number(await KV.get(mk).catch(() => 0)) || 0;
  if (bisher + teile > max) { log({ ev: 'sms_deckel', anlass: opts.anlass || null }); return { ok: false, error: 'deckel' }; }
  const sid = process.env.TWILIO_ACCOUNT_SID || '', tok = process.env.TWILIO_AUTH_TOKEN || '';
  if (!sid || !tok) return { ok: false, error: 'kein_zugang' };
  const f = opts.fetch || fetch;
  const body = new URLSearchParams({ From: process.env.AUSWEICH_SMS_ABSENDER || 'FitInn', To: '+' + p, Body: text });
  let r, j = {};
  try {
    r = await f('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json', {
      method: 'POST', body: body.toString(),
      headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + tok).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    j = await r.json().catch(() => ({}));
  } catch (e) { return { ok: false, error: 'netz' }; }
  if (!r.ok) {
    const code = Number(j && j.code) || 0;
    if (nachSmsFehler(code)) await merke(p, 'mail', 'sms_' + code);
    log({ ev: 'sms_fehler', anlass: opts.anlass || null, status: r.status, code: code });
    return { ok: false, error: 'twilio', status: r.status, code: code, weiter: nachSmsFehler(code) };
  }
  for (let i = 0; i < teile; i++) await KV.incr(mk, 40 * TAG).catch(() => null);
  await zaehle('sms', opts.now);
  log({ ev: 'sms', anlass: opts.anlass || null, teile: teile });
  return { ok: true, id: j.sid || null, teile: teile };
}

// ---------- Antwort-Link (lena-webchat) ----------
function refFuer(x) { return crypto.createHash('sha256').update('aw.' + String(x || '').trim().toLowerCase()).digest('hex').slice(0, 32); }
function signiert(raw, now) {
  const zeit = String(now || Date.now());
  return { 'x-lena-zeit': zeit, 'x-lena-signatur': crypto.createHmac('sha256', process.env.WEBCHAT_SECRET || '').update(zeit + '.' + raw).digest('hex') };
}
function chatBasis() { return String(process.env.WEBCHAT_URL || '').replace(/\/$/, ''); }

// o: { anlass, vorname, text, kanal:'sms'|'mail', ref, gueltigBis?, cid?, email?, phone? } → { ok, id, url, abmelden }
async function antwortLink(o, opts) {
  opts = opts || {};
  if (!chatBasis() || !process.env.WEBCHAT_SECRET) return { ok: false, grund: 'kein_chat' };
  const raw = JSON.stringify({ anlass: o.anlass, vorname: o.vorname || '', text: o.text, kanal: o.kanal, ref: o.ref || '', gueltigBis: o.gueltigBis || 0 });
  const f = opts.fetch || fetch;
  try {
    const r = await f(chatBasis() + '/intern/antwortlink', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, signiert(raw)), body: raw, signal: AbortSignal.timeout(6000) });
    const j = await r.json().catch(() => null);
    if (r.status !== 200 || !j || !j.ok) return { ok: false, grund: 'http_' + r.status };
    // Zuordnung für E-Mail-Antworten (nur hier, nicht im Chat-Dienst) – der Absender muss später genau passen.
    await KV.set('aw:k:' + j.id, { cid: o.cid || null, email: o.email ? String(o.email).trim().toLowerCase() : null, phone: o.phone ? Phone.canon(o.phone) : null, anlass: o.anlass, vorname: o.vorname || '', at: Date.now() }, 60 * TAG).catch(() => null);
    return { ok: true, id: j.id, url: j.url, abmelden: j.abmelden };
  } catch (e) { return { ok: false, grund: 'nicht_erreichbar' }; }
}

// true = abgemeldet, false = nicht, null = unklar (→ nicht senden)
async function abgemeldet(ref, opts) {
  opts = opts || {};
  if (!ref || !chatBasis()) return null;
  const f = opts.fetch || fetch;
  try {
    const r = await f(chatBasis() + '/intern/abgemeldet?ref=' + encodeURIComponent(ref), { headers: signiert(ref), signal: AbortSignal.timeout(5000) });
    const j = await r.json().catch(() => null);
    return j && j.ok ? !!j.abgemeldet : null;
  } catch (e) { return null; }
}

// ---------- E-Mail ----------
const KENNUNG_RE = /\[FI-([a-zA-Z0-9]{12})\]/;
function mailFrom() { return process.env.AUSWEICH_MAIL_FROM || 'Lena von Fit-Inn <lena@fit-inn-trier.de>'; }
// Antwort-an: Standard = Absender (lena@…); bis „Lena-Mail einrichten“ erledigt ist, setzt live.sh AUSWEICH_MAIL_REPLY=info@… (Team-Postfach)
function mailAdresse() { if (process.env.AUSWEICH_MAIL_REPLY) return process.env.AUSWEICH_MAIL_REPLY; const m = /<([^>]+)>/.exec(mailFrom()); return m ? m[1] : mailFrom(); }

// o: { vorname, betreff, absaetze[], panel?, link?: { id, url, abmelden }, werbung? }
function mailInhalt(o) {
  const { renderEmail } = require('./emailTemplate');
  const intro = (o.absaetze || []).filter(Boolean).slice();
  if (o.link && o.link.url) intro.push('Fragen oder passt etwas nicht? Antworte einfach auf diese E-Mail oder schreib Lena direkt im Chat.');
  const ab = o.werbung && o.link && o.link.abmelden;
  const m = renderEmail({
    preheader: String(intro[0] || '').slice(0, 90),
    name: o.vorname && o.vorname !== 'du' ? o.vorname : '',
    eyebrow: o.eyebrow || 'Nachricht von Lena',
    headline: o.nurText ? null : o.betreff,   // A-0537: Entwurfs-Antwort = Markus' freigegebener Text ohne Zusatz-Überschrift
    intro: intro,
    panel: o.panel || null,
    button: o.link && o.link.url ? { label: 'Lena im Chat antworten', href: o.link.url, full: true } : null,
    note: ab ? ('Du möchtest solche Nachrichten nicht mehr bekommen? Hier abmelden: ' + o.link.abmelden) : ('Fragen? Ruf uns an: ' + STUDIO_TEL + '.'),
    footer: 'member',
  });
  let text = m.text;
  if (ab && text.indexOf(o.link.abmelden) < 0) text += '\n\nAbmelden: ' + o.link.abmelden;
  return { html: m.html, text: text };
}

async function sendMail(o, opts) {
  opts = opts || {};
  if (!mailAn()) return { ok: false, error: 'aus' };
  if (!o.to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.to)) return { ok: false, error: 'adresse' };
  const inhalt = o.fertig && o.fertig.html && o.fertig.text ? o.fertig : mailInhalt(o);   // A-0575: fertig = eigene Gestaltung (lib/ptErgebnisMail.js)
  const kennung = o.link && o.link.id ? ' [FI-' + o.link.id + ']' : '';
  const h = {};
  if (o.link && o.link.id) h['X-Lena-Kennung'] = 'FI-' + o.link.id;
  if (o.inReplyTo) { h['In-Reply-To'] = o.inReplyTo; h.References = o.inReplyTo; }
  const M = opts.mail || require('./mail');
  const betreff = String(o.betreff || 'Nachricht von Fit-Inn');
  const r = await M.sendMailRaw({ to: o.to, subject: betreff + (betreff.indexOf('[FI-') >= 0 ? '' : kennung), text: inhalt.text, html: inhalt.html, from: mailFrom(), replyTo: mailAdresse(), headers: Object.keys(h).length ? h : undefined });
  if (r && r.ok) { await zaehle('mail', opts.now); log({ ev: 'mail', anlass: o.anlass || null }); }
  else log({ ev: 'mail_fehler', anlass: o.anlass || null, status: (r && r.status) || null });
  return r || { ok: false };
}

// ---------- Journeys/Betreuung: E-Mail statt WhatsApp (nie SMS) ----------
// Rückgabe wie sender.send oder null (Ausweichweg aus → alte Sperre „invalid_phone").
// service = ok; marketing nur Mitglieder (§ 7 Abs. 3 UWG) oder mit Werbe-Einwilligung, immer mit Abmeldelink;
// invite (Einladung zur WhatsApp-Einwilligung) nie per Mail; abgemeldet/unklar → nicht senden.
async function journeyMail(st, o, text, cat, deps) {
  deps = deps || {};
  if (!mailAn()) return null;
  if (cat === 'invite') return { status: 'skipped', reason: 'invalid_phone' };
  const email = await (deps.emailFuer || emailFuer)(st);
  if (!email) return { status: 'skipped', reason: 'invalid_phone_ohne_mail' };
  const werbung = cat !== 'service';
  if (werbung && !(st.kind === 'member' || (deps.werbeOk && await deps.werbeOk(st)))) return { status: 'skipped', reason: 'mail_ohne_einwilligung' };
  const ref = refFuer(email);
  const ab = await (deps.abgemeldet || abgemeldet)(ref);
  if (ab !== false) return { status: 'skipped', reason: ab ? 'mail_abgemeldet' : 'mail_abmeldung_unklar' };
  const vorname = st.firstName || '';
  const link = await (deps.antwortLink || antwortLink)({ anlass: werbung ? 'betreuung' : 'info', vorname: vorname, text: text, kanal: 'mail', ref: ref, cid: st.cid, email: email, phone: st.phone });
  if (werbung && !(link && link.ok)) return { status: 'deferred', reason: 'kein_abmeldelink', retryAt: Date.now() + 3600000 };
  const r = await sendMail({ to: email, vorname: vorname, betreff: 'Nachricht von Lena', absaetze: String(text).split(/\n{2,}/), link: link && link.ok ? link : null, werbung: werbung, anlass: 'journey:' + (o.journey || '') }, deps);
  if (!r || !r.ok) return { status: 'deferred', reason: 'mail_fehler', retryAt: Date.now() + 1800000 };
  return { status: 'sent', via: 'mail', id: r.id || null };
}

// E-Mail eines Mitglieds aus Magicline (nur mit Kundennummer; Leads haben in der Strecke keine Adresse).
async function emailFuer(st) {
  if (!st || !st.cid || !/^[0-9]{1,12}$/.test(String(st.cid))) return null;
  try {
    const c = await require('./members').getMember(st.cid);
    return c && c.email ? String(c.email).trim().toLowerCase() : null;
  } catch (e) { return null; }
}

// ---------- Eingehende E-Mails (Nachtrag 2/3) ----------
function kennungAus(mail) {
  const m = KENNUNG_RE.exec(String(mail.subject || '')) || /FI-([a-zA-Z0-9]{12})/.exec(String(mail.kennung || '') + ' ' + String(mail.inReplyTo || '') + ' ' + String(mail.references || ''));
  return m ? m[1] : null;
}
function absender(from) { const m = /<([^>]+)>/.exec(String(from || '')); return String(m ? m[1] : from || '').trim().toLowerCase(); }
// Zitierten Verlauf („Am … schrieb …", „> …", Signatur-Trenner) abschneiden – Lena liest nur die neue Antwort.
function nurNeu(text) {
  const out = [];
  for (const l of String(text || '').replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(l) || /^(Am|On) .{4,160}(schrieb|wrote).{0,80}:\s*$/i.test(l) || /^-{2,}\s*(Original|Ursprüngliche)/i.test(l) || /^(Von|From):\s/.test(l) || /^--\s*$/.test(l)) break;
    out.push(l);
  }
  return out.join('\n').trim().slice(0, 1000);
}

// mail: { from, subject, text, inReplyTo, references, messageId } → Lena antwortet per Mail im selben Verlauf + Posteingang
async function mailEingang(mail, deps) {
  deps = deps || {};
  if (!mailAn()) return { ok: false, grund: 'aus' };
  const ME = deps.mailEntwurf || require('./mailEntwurf');
  const id = kennungAus(mail);
  // A-0537: neue Mail an lena@ ohne Kennung → Entwurf + Karte für Markus statt verwerfen (Schalter LENA_MAIL_ENTWURF, sonst wie bisher)
  if (!id) return ME.an() ? Object.assign({ entwurf: true }, await ME.neu(mail, {}, deps)) : { ok: false, grund: 'ohne_kennung' };
  const k = await KV.getJSON('aw:k:' + id).catch(() => null);
  const von = absender(mail.from);
  if (!k || !k.email || k.email !== von) { log({ ev: 'mail_ein_abgelehnt', grund: k ? 'absender' : 'kennung' }); return { ok: false, grund: k ? 'absender' : 'kennung' }; }
  // A-0537: Antwort auf eine per Knopf gesendete Entwurfs-Mail → wieder Entwurf + Karte, nie Auto-Antwort
  if (k.entwurf) return ME.an() ? Object.assign({ entwurf: true }, await ME.neu(mail, { kennung: id }, deps)) : { ok: false, grund: 'entwurf_aus' };
  const text = nurNeu(mail.text);
  if (!text) return { ok: false, grund: 'leer' };
  const raw = JSON.stringify({ id: id, text: text });
  const f = deps.fetch || fetch;
  let j = null;
  try {
    const r = await f(chatBasis() + '/intern/antwortlink/mail', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, signiert(raw)), body: raw, signal: AbortSignal.timeout(60000) });
    j = await r.json().catch(() => null);
  } catch (e) { j = null; }
  if (!j || !j.ok) return { ok: false, grund: 'chat' };
  const antwort = j.text + (j.team ? '\n\nIch habe dein Anliegen ans Team weitergegeben – wir melden uns bei dir.' : '');
  const betreff = /^re:/i.test(String(mail.subject || '')) ? String(mail.subject).slice(0, 200) : 'Re: ' + String(mail.subject || 'Nachricht von Lena').slice(0, 200);
  const r = await sendMail({ to: von, vorname: k.vorname, betreff: betreff, absaetze: antwort.split(/\n{2,}/), link: { id: id, url: j.chat }, inReplyTo: mail.messageId || undefined, anlass: 'antwort' }, deps);
  await (deps.posteingang || posteingang)(k, von, text, antwort, !!j.team);
  return { ok: !!(r && r.ok), team: !!j.team };
}

// Posteingang der App (Kanal E-Mail): Kundentext + Lena-Antwort; Team nur bei Übergabe (wie WhatsApp).
async function posteingang(k, email, kunde, lena, team) {
  try {
    const Inbox = require('./inbox');
    const m = k.cid || ('mail' + refFuer(email).slice(0, 12));
    const list = await Inbox.list(m).catch(() => []);
    let v = (list || []).find((x) => x.channel === 'email' && x.status !== 'abgeschlossen') || null;
    if (!v) v = await Inbox.addVorgang(m, { type: 'whatsapp', channel: 'email', member: { name: k.vorname || email, nr: k.cid || null, initials: (k.vorname || 'E')[0].toUpperCase(), email: email }, subject: 'E-Mail' + (k.vorname ? ' · ' + k.vorname : ''), systemText: 'E-Mail-Verlauf mit Lena (Ausweichweg).', notifyTeam: false, teamUnread: false, teamStatus: 'wartet', status: 'beantwortet' });
    if (!v) return;
    const at = Date.now();
    v.messages = (v.messages || []).concat([{ from: 'member', text: kunde, at: at, ch: 'email' }, { from: 'team', text: lena, at: at + 1, author: 'Lena', ch: 'email', st: 'sent' }]);
    v.updatedAt = at;
    if (team) { v.teamUnread = true; v.teamStatus = 'neu'; }
    await Inbox.save(m, v);
    if (team) { try { await Inbox.alertTeam(m, v.id, 'E-Mail-Antwort braucht das Team'); } catch (e) {} }
  } catch (e) {}
}

// Eingang abholen (Resend Receiving, Lese-Schlüssel RESEND_INBOUND_KEY). Läuft per Zeitgeber auf dem Host (docker exec).
async function abholen(deps) {
  deps = deps || {};
  const key = process.env.RESEND_INBOUND_KEY || '';
  if (!mailAn() || !key) return { ok: false, grund: key ? 'aus' : 'kein_schluessel' };
  const f = deps.fetch || fetch;
  const H = { Authorization: 'Bearer ' + key };
  const l = await f('https://api.resend.com/emails/receiving?limit=20', { headers: H }).then((r) => r.json()).catch(() => null);
  const liste = (l && (l.data || l.emails)) || [];
  let n = 0, ent = 0;
  for (const e of liste) {
    if (ent >= 4) break;   // A-0537: KI-Entwürfe brauchen Zeit – Rest im nächsten Lauf (Zeitgeber-Limit 170 s)
    if (!e || !e.id || (await KV.get('aw:in:' + e.id).catch(() => null)) != null) continue;
    await KV.set('aw:in:' + e.id, '1', 30 * TAG);
    const d = await f('https://api.resend.com/emails/receiving/' + encodeURIComponent(e.id), { headers: H }).then((r) => r.json()).catch(() => null);
    if (!d) continue;
    const hdr = d.headers || {};
    const hv = (n1) => hdr[n1] || hdr[n1.toLowerCase()] || '';
    const r = await mailEingang({ from: d.from || e.from, subject: d.subject || e.subject, text: d.text || '', inReplyTo: hv('In-Reply-To'), references: hv('References'), kennung: hv('X-Lena-Kennung'), messageId: hv('Message-ID'), resendId: e.id }, deps);
    log({ ev: 'mail_ein', ok: !!r.ok, grund: r.grund || null, entwurf: !!r.entwurf }); n++; if (r.entwurf) ent++;
  }
  return { ok: true, neu: n };
}

async function tageszahlen(t) {
  const d = t || tag(); const o = {};
  for (const k of ['sms', 'mail']) o[k] = Number(await KV.get('aw:z:' + d + ':' + k).catch(() => 0)) || 0;
  o.smsMonat = Number(await KV.get('aw:sms:' + d.slice(0, 7)).catch(() => 0)) || 0;
  return o;
}

module.exports = {
  an, smsAn, mailAn, merke, kanalFuer, nachWaFehler, nachSmsFehler, gsm7, smsTeile, smsText, sendSms,
  refFuer, mailAdresse, antwortLink, abgemeldet, mailInhalt, sendMail, journeyMail, emailFuer, kennungAus, absender, nurNeu, mailEingang, abholen, tageszahlen,
  WA_FEHLT, SMS_FEHLT, KENNUNG_RE, STUDIO_TEL,
};
