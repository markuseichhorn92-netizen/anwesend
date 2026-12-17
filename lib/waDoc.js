'use strict';

/**
 * Bestätigungen und Dokumente direkt im WhatsApp-Chat (A-0395).
 * -----------------------------------------------------------------------------
 * Markus 17.12.2026: „die meisten Dinge statt per E-Mail per WhatsApp senden – wenn ein Mitglied
 * die Teilnahmebestätigung anfordert, soll das alles in diesem WhatsApp-Chat funktionieren.“
 *
 * Ablauf (eine Anfrage = ein Schritt, keine Rückfragen nötig):
 *   detect(text)  -> { kind, mail, range }   kind: attendance | membership | contract
 *   deliver(o)    -> baut das PDF auf dem SERVER (lib/pdfLite, Daten aus Magicline), legt es 10 Min
 *                    hinter einem Einmal-Link ab (api/wa-doc) und schickt es als WhatsApp-Dokument
 *                    (Twilio MediaUrl / Meta document) an die Nummer, von der die Anfrage kam.
 *
 * Datenschutz:
 *  - Link = 256-Bit-Zufallswert, in KV nur als SHA-256-Hash (kein Rückschluss bei KV-Einblick),
 *    10 Minuten gültig, EINMAL abrufbar, keine personenbezogenen Daten in der URL.
 *  - Empfänger ist immer die Nummer der eingehenden Nachricht (vom Webhook einem Mitglied
 *    zugeordnet) – nie eine Nummer aus Modellausgabe oder Chat-Text.
 *  - Vertragskopie (volle Adress-/Vertragsdaten) nur nach Link-Bestätigung (`verified`); sonst
 *    geht sie – wie bisher – an die in Magicline hinterlegte E-Mail-Adresse.
 *  - Mail bleibt: auf ausdrücklichen Wunsch („per Mail“) und als Rückfall (Fenster zu, kein
 *    Medienversand, PDF zu groß, WhatsApp-Fehler).
 * Schalter: WA_DOC=0 schaltet den WhatsApp-Weg ab (Mail wie früher), WA_DOC_STRICT=1 verlangt
 * für JEDES Dokument die Link-Bestätigung.
 */

const crypto = require('crypto');
const Pdf = require('./pdfLite');

const TTL_SEC = 10 * 60;
const MAX_PDF = 700 * 1024;           // größer -> nicht in KV legen, Mail-Rückfall
// A-0396: Die Zentrale liefert das PDF selbst aus (eigene Adresse), alle anderen Links zeigen weiter auf den Mitgliederbereich.
const PUBLIC_BASE = () => (process.env.WA_DOC_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');
const KEY = (hash) => 'wadoc:' + hash;
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const TZ = 'Europe/Berlin';
const STUDIO = 'Fit-Inn Trier · Auf Hirtenberg 8 · 54296 Trier · info@fit-inn-trier.de';

const KINDS = {
  attendance: { label: 'Teilnahmebestätigung', file: 'teilnahmebestaetigung.pdf', mailSubject: 'Deine Teilnahmebestätigung – Fit-Inn Trier' },
  membership: { label: 'Mitgliedschaftsbestätigung', file: 'mitgliedschaftsbestaetigung.pdf', mailSubject: 'Deine Mitgliedschaftsbestätigung – Fit-Inn Trier' },
  contract: { label: 'Vertragskopie', file: 'vertragskopie.pdf', mailSubject: 'Deine Vertragskopie – Fit-Inn Trier' },
};

function enabled() { return process.env.WA_DOC !== '0'; }

// ── Anfrage erkennen ─────────────────────────────────────────────────────────
// Bewusst eng: nur klare Dokument-Wünsche. Reine Info-Fragen bleiben beim Selbst-Service/Agenten.
const RX = {
  attendance: [/teilnahme-?\s*(best[äa]tigung|bescheinigung|nachweis)/i, /anwesenheits-?\s*(best[äa]tigung|bescheinigung|nachweis)/i,
    /(best[äa]tigung|bescheinigung|nachweis)\s+(\S+\s+){0,4}(training|trainiert|teilgenommen|besuche|check-?ins?|krankenkasse|bonus)/i],
  membership: [/mitglied(s|er)?-?\s*(schafts)?-?\s*(best[äa]tigung|bescheinigung|nachweis)/i, /(best[äa]tigung|bescheinigung|nachweis)\s+(\S+\s+){0,3}(mitglied|mitgliedschaft)/i],
  contract: [/vertrags?-?\s*(kopie|abschrift)/i, /(kopie|abschrift)\s+(\S+\s+){0,3}(meines\s+)?(vertrag|vertrags)/i, /\bvertrag\s+(\S+\s+){0,2}(als\s+pdf|zuschicken|zusenden|schicken|senden)/i],
};
const WANT = /(schick|send|zuschick|zusend|brauch|ben[öo]tig|h[äa]tte|m[öo]chte|will|gib|g[eä]b|stell|erstell|ausstell|bekomm|kann\s+ich|k[öo]nnt|bitte|anfordern|haben)/i;
const MAIL_WORD = /\b(e-?mail|mail)\b/i;
const NOT_MAIL = /(keine?\s+(e-?)?mail|nicht\s+(per\s+)?(e-?)?mail|ohne\s+(e-?)?mail)/i;
const INFO_Q = /^(was|wie\s+funktioniert|wof[üu]r|warum|wozu)\b/i;

function ymd(d) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => (p.find((x) => x.type === t) || {}).value;
  return g('year') + '-' + g('month') + '-' + g('day');
}
function addMonths(date, n) { const d = new Date(date.getTime()); d.setUTCMonth(d.getUTCMonth() + n); return d; }

// Zeitraum aus dem Text: „2025“, „letztes Jahr“, „dieses Jahr“, „letzte 6 Monate“, „von 01.01.2026 bis 30.06.2026“.
// Ohne Angabe: letzte 12 Monate (wie die Vorgabe im Team-Backend). -> { from, to, label }
function parseRange(text, now) {
  const t = String(text || '');
  const today = new Date(now || Date.now());
  const to0 = ymd(today), Y = Number(to0.slice(0, 4));
  const de = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/g;
  const ds = []; let m;
  while ((m = de.exec(t))) ds.push(m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2));
  if (ds.length >= 2) { ds.sort(); return { from: ds[0], to: ds[ds.length - 1], label: 'angegebener Zeitraum' }; }
  if (/(letztes|vergangenes)\s+jahr|vorjahr/i.test(t)) return { from: (Y - 1) + '-01-01', to: (Y - 1) + '-12-31', label: String(Y - 1) };
  if (/(dieses|laufendes)\s+jahr/i.test(t)) return { from: Y + '-01-01', to: to0, label: String(Y) };
  const yr = /\b(20\d{2})\b/.exec(t);
  if (yr) { const y = Number(yr[1]); if (y <= Y) return { from: y + '-01-01', to: y === Y ? to0 : (y + '-12-31'), label: String(y) }; }
  const mo = /(letzten?|vergangenen?)\s+(\d{1,2})\s+monate/i.exec(t);
  if (mo) { const n = Math.min(36, Math.max(1, Number(mo[2]))); return { from: ymd(addMonths(today, -n)), to: to0, label: 'letzte ' + n + ' Monate' }; }
  return { from: ymd(addMonths(today, -12)), to: to0, label: 'letzte 12 Monate' };
}

function detect(text, now) {
  const t = String(text || '').trim();
  if (!t || t.length > 600) return null;
  let kind = null;
  for (const k of ['attendance', 'membership', 'contract']) { if (RX[k].some((re) => re.test(t))) { kind = k; break; } }
  if (!kind) return null;
  if (INFO_Q.test(t) && !WANT.test(t)) return null;                      // „Was ist eine Teilnahmebestätigung?“
  if (!WANT.test(t) && t.split(/\s+/).length > 4) return null;           // lange Sätze ohne Wunsch: dem Agenten überlassen
  return { kind: kind, mail: MAIL_WORD.test(t) && !NOT_MAIL.test(t), range: kind === 'attendance' ? parseRange(t, now) : null };
}

// ── PDF bauen ────────────────────────────────────────────────────────────────
function deDate(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? (m[3] + '.' + m[2] + '.' + m[1]) : String(iso || ''); }
function fullName(m) { return ((m.firstName || '') + ' ' + (m.lastName || '')).trim() || 'Mitglied'; }
function today(now) { return deDate(ymd(new Date(now || Date.now()))); }

function attendancePdf(m, r, now) {
  const n = r.days;
  const blocks = [
    { t: 'h2', text: 'NACHWEIS DER TRAININGSTEILNAHME' },
    { t: 'h1', text: 'Teilnahmebestätigung' },
    { t: 'p', text: fullName(m) + (m.customerNumber ? (' · Mitglied-Nr. ' + m.customerNumber) : '') },
    { t: 'rule' },
    { t: 'p', text: 'Hiermit bestätigt das Fit-Inn Trier, dass ' + fullName(m) + ' im Zeitraum vom ' + deDate(r.from) + ' bis ' + deDate(r.to) + ' an ' + n + ' ' + (n === 1 ? 'Tag' : 'Tagen') + ' am Fitnesstraining im Fit-Inn Trier teilgenommen hat.' },
    { t: 'gap' },
    { t: 'kv', key: 'Zeitraum', value: deDate(r.from) + ' – ' + deDate(r.to) },
    { t: 'kv', key: 'Trainingstage', value: String(n) },
    { t: 'gap' },
    { t: 'p', text: 'Diese Bescheinigung wurde auf Wunsch des Mitglieds ausgestellt und bestätigt die Teilnahme am Fitnesstraining im Fit-Inn Trier auf Grundlage der erfassten Check-ins' + (r.mwOnlyCount > 0 ? ' und der im Studio erfassten Trainingstage' : '') + '. Je Kalendertag wird ein Training gezählt.' },
    { t: 'gap' },
    { t: 'h2', text: 'Trainingstage (' + n + ')' },
  ];
  const dates = r.dates.map(deDate);
  for (let i = 0; i < dates.length; i += 5) blocks.push({ t: 'p', text: dates.slice(i, i + 5).join('   ') });
  blocks.push({ t: 'gap', h: 16 }, { t: 'rule' }, { t: 'p', text: 'Dieses Dokument wurde maschinell erstellt und ist auch ohne Unterschrift gültig. Ausgestellt am ' + today(now) + '.' });
  return Pdf.build({ blocks: blocks, footer: STUDIO });
}

function membershipPdf(m, c, now) {
  const since = c.startDate || '—';
  const ended = c.active === false && c.endDate;
  const intro = ended
    ? ('Hiermit bestätigt das Fit-Inn Trier, dass ' + fullName(m) + ' vom ' + since + ' bis zum ' + c.endDate + ' Mitglied im Fit-Inn Trier war.')
    : ('Hiermit bestätigt das Fit-Inn Trier, dass ' + fullName(m) + ' seit dem ' + since + ' Mitglied im Fit-Inn Trier ist. Die Mitgliedschaft besteht zum Ausstellungsdatum (' + today(now) + ') fort.');
  const blocks = [
    { t: 'h2', text: 'NACHWEIS DER MITGLIEDSCHAFT' },
    { t: 'h1', text: 'Mitgliedschaftsbestätigung' },
    { t: 'p', text: fullName(m) + (m.customerNumber ? (' · Mitglied-Nr. ' + m.customerNumber) : '') },
    { t: 'rule' },
    { t: 'p', text: intro },
    { t: 'gap' },
    { t: 'kv', key: 'Mitglied seit', value: since },
    { t: 'kv', key: 'Status', value: ended ? 'beendet' : 'aktiv' },
  ];
  if (ended) blocks.push({ t: 'kv', key: 'Mitglied bis', value: c.endDate });
  if (c.rateName) blocks.push({ t: 'kv', key: 'Tarif', value: c.rateName });
  blocks.push({ t: 'gap', h: 16 }, { t: 'rule' }, { t: 'p', text: 'Dieses Dokument wurde maschinell erstellt und ist auch ohne Unterschrift gültig. Ausgestellt am ' + today(now) + '.' });
  return Pdf.build({ blocks: blocks, footer: STUDIO });
}

// Baut das Dokument. -> { ok, pdf:Buffer, filename, kind, summary } | { ok:false, error }
//  error: bad_kind | no_member | bad_range | no_attendance | no_contract | no_document | pdf_failed
async function buildDoc(o) {
  o = o || {};
  const M = o.M || require('./members');
  const kind = o.kind;
  if (!KINDS[kind]) return { ok: false, error: 'bad_kind' };
  const m = await M.getMember(o.memberId).catch(() => null);
  if (!m) return { ok: false, error: 'no_member' };
  const now = o.now || Date.now();
  try {
    if (kind === 'attendance') {
      const A = o.A || require('./attendance');
      const rg = A.checkRange(o.range && o.range.from, o.range && o.range.to);
      if (!rg.ok) return { ok: false, error: 'bad_range' };
      const loadMl = () => M.checkinsBetween(o.memberId, rg.from, rg.to);
      const loadMw = async () => require('./mwTrainingDays').fetchTrainingDays({ id: o.memberId, firstName: m.firstName, lastName: m.lastName, dateOfBirth: m.dateOfBirth, email: m.email }, rg.from, rg.to);
      const r = await A.resolveAttendance(rg.from, rg.to, o.loadMagicline || loadMl, o.loadMyWellness || loadMw);
      if (!r.ok) return { ok: false, error: 'no_attendance', from: rg.from, to: rg.to };
      return { ok: true, kind: kind, pdf: attendancePdf(m, r, now), filename: KINDS[kind].file, summary: r.days + (r.days === 1 ? ' Trainingstag' : ' Trainingstage') + ' vom ' + deDate(rg.from) + ' bis ' + deDate(rg.to) };
    }
    if (kind === 'membership') {
      const c = await M.getContract(o.memberId).catch(() => null);
      if (!c) return { ok: false, error: 'no_contract' };
      return { ok: true, kind: kind, pdf: membershipPdf(m, c, now), filename: KINDS[kind].file, summary: 'Mitglied seit ' + (c.startDate || '—') };
    }
    // Vertragskopie: genau das EINE signierte PDF des aktuellen Vertrags (wie api/member/contract-copy)
    const list = await M.ml('GET', '/customers/' + encodeURIComponent(o.memberId) + '/contracts').then((r) => (Array.isArray(r.json) ? r.json : [])).catch(() => []);
    const cur = list.slice().sort((a, b) => new Date(b.startDate || 0) - new Date(a.startDate || 0)).find((x) => !x.reversed && /ACTIVE|RUNNING|LAUF/i.test(String(x.contractStatus || ''))) || list.find((x) => !x.reversed);
    if (!cur) return { ok: false, error: 'no_contract' };
    if (!cur.signedDocumentUrl) return { ok: false, error: 'no_document' };
    const f = await (o.fetch || fetch)(cur.signedDocumentUrl);
    if (!f || !f.ok) return { ok: false, error: 'no_document' };
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length < 100 || !/pdf/i.test(String(f.headers.get('content-type') || '')) || buf.length > 9000000) return { ok: false, error: 'no_document' };
    return { ok: true, kind: kind, pdf: buf, filename: 'Vertrag-' + (m.customerNumber || 'Fit-Inn-Trier') + '.pdf', summary: cur.rateName ? ('Tarif ' + cur.rateName) : 'aktueller Vertrag' };
  } catch (e) { return { ok: false, error: 'pdf_failed' }; }
}

// ── Einmal-Link ──────────────────────────────────────────────────────────────
function kvOf(o) { return (o && o.KV) || require('./finn/kv'); }

// Legt das PDF hinter einen Einmal-Link. -> { ok, url, token, expiresAt } | { ok:false, error }
async function issueLink(o) {
  o = o || {};
  const pdf = o.pdf;
  if (!Buffer.isBuffer(pdf) || !pdf.length) return { ok: false, error: 'no_pdf' };
  if (pdf.length > MAX_PDF) return { ok: false, error: 'too_large' };
  const KV = kvOf(o);
  if (!KV.available()) return { ok: false, error: 'no_store' };
  const token = crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rec = { k: String(o.kind || ''), f: String(o.filename || 'dokument.pdf').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60), pdf: pdf.toString('base64'), at: Date.now() };
  const ok = await KV.set(KEY(hashToken(token)), rec, TTL_SEC);
  if (!ok) return { ok: false, error: 'no_store' };
  return { ok: true, token: token, url: PUBLIC_BASE() + '/api/wa-doc?t=' + token, expiresAt: Date.now() + TTL_SEC * 1000 };
}

// Löst den Link ein: genau einmal. -> { ok, pdf:Buffer, filename } | { ok:false }
async function redeem(token, o) {
  if (!TOKEN_RE.test(String(token || ''))) return { ok: false, error: 'bad_token' };
  const KV = kvOf(o);
  if (!KV.available()) return { ok: false, error: 'no_store' };
  const key = KEY(hashToken(token));
  const rec = await KV.getJSON(key);
  if (!rec || !rec.pdf) return { ok: false, error: 'gone' };
  await KV.del(key);                       // sofort verbrauchen (auch wenn die Ausgabe scheitert)
  return { ok: true, pdf: Buffer.from(rec.pdf, 'base64'), filename: rec.f || 'dokument.pdf', kind: rec.k };
}

// ── Zustellung ───────────────────────────────────────────────────────────────
function policy(kind, verified) {
  if (kind === 'contract') return verified === true;
  if (process.env.WA_DOC_STRICT === '1') return verified === true;
  return true;      // Nummer vom Webhook eindeutig einem Mitglied zugeordnet (wie Vertrag-/Besuchs-Auskunft)
}

function mask(email) { const s = String(email || ''); const i = s.indexOf('@'); return i > 1 ? (s[0] + '***' + s.slice(i)) : '***'; }

async function viaMail(o, built, why) {
  const Mail = o.Mail || require('./mail');
  const M = o.M || require('./members');
  const K = KINDS[built.kind];
  const m = await M.getMember(o.memberId).catch(() => null);
  if (!m || !m.email) return { ok: false, channel: 'none', error: 'no_email', why: why };
  if (!Mail.hasMail) return { ok: false, channel: 'none', error: 'no_mail_key', why: why };
  const T = o.T || require('./emailTemplate');
  const tpl = T.renderEmail({ preheader: 'Deine ' + K.label + ' findest du im Anhang.', name: m.firstName || '', eyebrow: K.label, headline: 'Deine ' + K.label, intro: 'im Anhang findest du deine ' + K.label + ' des Fit-Inn Trier.', promo: false, footer: 'member' });
  const r = await Mail.sendMailRaw({ to: m.email, subject: K.mailSubject, text: tpl.text, html: tpl.html, attachments: [{ filename: built.filename, content: built.pdf.toString('base64') }] });
  return { ok: !!(r && r.ok), channel: 'mail', why: why, email: m.email };
}

const FAIL_TEXT = {
  no_attendance: 'Für den Zeitraum finde ich keine Trainingstage – deshalb kann ich keine Teilnahmebestätigung ausstellen. Nenn mir gern einen anderen Zeitraum, z. B. „letztes Jahr“. Sonst hilft dir das Team.',
  no_contract: 'Zu deiner Nummer finde ich gerade keinen Vertrag. Das Team schaut gern nach – schreib mir einfach „Team“.',
  no_document: 'Für deinen Vertrag liegt kein digitales Dokument vor. Das Team schickt ihn dir gern zu – schreib mir einfach „Team“.',
};
const FAIL_GENERIC = 'Das Dokument kann ich dir gerade nicht schicken. Versuch es gleich nochmal oder schreib „Team“ – dann kümmert sich jemand.';

/**
 * deliver({ memberId, phone, kind, range?, mail?, verified?, now?, … Test-Stubs })
 * -> { ok, channel:'whatsapp'|'mail'|'none', text, why? }
 *    `text` ist die Chat-Antwort an das Mitglied ('' bei WhatsApp: das Dokument trägt die Beschriftung).
 */
async function deliver(o) {
  o = o || {};
  const K = KINDS[o.kind];
  if (!K) return { ok: false, channel: 'none', error: 'bad_kind', text: FAIL_GENERIC };
  const WA = o.WA || require('./whatsapp');
  const Win = o.Win || require('./journeys/window');
  const built = await buildDoc(o);
  if (!built.ok) return { ok: false, channel: 'none', error: built.error, text: FAIL_TEXT[built.error] || FAIL_GENERIC };
  const label = K.label;
  const mailDone = (r, why, extra) => (r.ok
    ? { ok: true, channel: 'mail', why: why, text: (extra || '') + 'Deine ' + label + ' (' + built.summary + ') ist per E-Mail an ' + mask(r.email) + ' unterwegs.' }
    : { ok: false, channel: 'none', why: why, error: r.error, text: FAIL_GENERIC });

  // Wunsch „per Mail“, Vertragskopie ohne Bestätigung oder WA_DOC=0 -> Mail an die hinterlegte Adresse.
  const wantsMail = o.mail === true;
  const allowedChat = policy(o.kind, o.verified);
  if (wantsMail || !allowedChat || !enabled()) {
    const why = wantsMail ? 'wunsch' : (!allowedChat ? 'nicht_bestaetigt' : 'aus');
    const r = await viaMail(o, built, why);
    if (r.ok) return mailDone(r, why, why === 'nicht_bestaetigt' ? 'Den Vertrag schicke ich aus Datenschutzgründen nur an deine hinterlegte Adresse, nicht in den Chat. ' : '');
    return { ok: false, channel: 'none', why: why, error: r.error, text: wantsMail
      ? 'Per Mail klappt es gerade nicht, weil bei dir keine E-Mail-Adresse hinterlegt ist. Soll ich es dir stattdessen hier im Chat schicken?'
      : 'Das schicke ich dir aus Datenschutzgründen nur per E-Mail an die hinterlegte Adresse – bei dir ist aber keine hinterlegt. Das Team hilft dir gern, schreib mir „Team“.' };
  }

  // WhatsApp: nur im offenen 24-h-Fenster (die Anfrage selbst öffnet es), sonst Mail-Rückfall.
  let win = 'unknown';
  try { win = await Win.state(o.phone); } catch (e) {}
  if (win === 'closed') return mailDone(await viaMail(o, built, 'fenster_zu'), 'fenster_zu', '');
  const link = await issueLink({ pdf: built.pdf, kind: built.kind, filename: built.filename, KV: o.KV });
  if (!link.ok) return mailDone(await viaMail(o, built, link.error), link.error, '');
  const caption = 'Hier ist deine ' + label + ' (' + built.summary + '). Der Download-Link läuft nach 10 Minuten ab.';
  const sent = await WA.sendDocument(o.phone, { url: link.url, filename: built.filename, caption: caption });
  if (!sent || !sent.ok) {
    try { await kvOf(o).del(KEY(hashToken(link.token))); } catch (e) {}      // Link nicht liegen lassen
    return mailDone(await viaMail(o, built, 'wa_fehler'), 'wa_fehler', 'Per WhatsApp hat es gerade nicht geklappt. ');
  }
  return { ok: true, channel: 'whatsapp', delivered: true, text: '', summary: built.summary, sid: sent.id || null };
}

module.exports = { detect, parseRange, buildDoc, issueLink, redeem, deliver, policy, enabled, attendancePdf, membershipPdf, hashToken, KINDS, TTL_SEC, MAX_PDF, TOKEN_RE };
