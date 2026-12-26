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

  if (vollFuer(email)) return sendVollMail(id);   // A-0745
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

// ───────── A-0745: Willkommens-Mail mit allen Infos der Magicline-Mail „Neues Mitglied online/offline“ ─────────
// Schalter WELCOME_VOLL: 0 = bisherige kurze „Dein Zugang“-Mail (Standard) · markus = volle Mail nur an Adressen aus
// WELCOME_VOLL_NUR (Komma-Liste), alle anderen bekommen die kurze · 1 = volle Mail für alle Neumitglieder.
// Online- und Offline-Abschluss haben in Magicline denselben Text → eine Mail. Einmal je Person (Merker welcomed:<id>).
const WELCOME_TEL = '0651 308524';
const WELCOME_WA = '+1 775 618 4723';
const WELCOME_WA_LINK = 'https://wa.me/17756184723';

function vollModus() { const v = String(process.env.WELCOME_VOLL || '0').trim().toLowerCase(); return v === '1' || v === 'alle' ? 'alle' : (v === 'markus' || v === 'nur' ? 'nur' : 'aus'); }
function vollFuer(email) {
  const m = vollModus(); if (m === 'alle') return true; if (m !== 'nur') return false;
  const e = String(email || '').trim().toLowerCase();
  return !!e && String(process.env.WELCOME_VOLL_NUR || '').toLowerCase().split(/[,;\s]+/).filter(Boolean).indexOf(e) >= 0;
}
function unter18(dob) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || '')); if (!m) return true;   // unbekannt = vorsichtig
  const t = new Date(); let a = t.getUTCFullYear() - Number(m[1]);
  if (t.getUTCMonth() + 1 < Number(m[2]) || (t.getUTCMonth() + 1 === Number(m[2]) && t.getUTCDate() < Number(m[3]))) a--;
  return a < 18;
}
function euro(x) { return Number(x).toFixed(2).replace('.', ',') + '\u00a0€'; }
function beitragText(fee) {
  if (!fee || fee.amount == null) return 'siehe Vertragskopie';
  if (fee.free) return 'beitragsfrei';
  return euro(fee.amount) + ' ' + (fee.label || '');
}

/** Reine Funktion: baut die Optionen für renderEmail. d = { first, customerNumber, tarif, start, fee, ibanMasked, referralCode, mitPdf, links:{portal, iban, wa}, waText } */
function vollMailOpts(d) {
  const panel = [];
  if (d.customerNumber) panel.push({ label: 'Mitgliedsnummer', value: String(d.customerNumber) });
  panel.push({ label: 'Vertragsart', value: d.tarif || 'siehe Vertragskopie' });
  panel.push({ label: 'Vertragsbeginn', value: d.start || 'siehe Vertragskopie' });
  panel.push({ label: 'Mitgliedsbeitrag', value: beitragText(d.fee) });
  const L = d.links || {};
  const zahlen = ['Die Lastschrifteinzüge erfolgen in unserem Namen über die Finion Capital GmbH' + (d.ibanMasked ? ' von folgendem Konto: ' + d.ibanMasked : '.')];
  const sections = [
    {
      title: 'Deine Fit-Inn App – jetzt herunterladen',
      paragraphs: ['Mit unserer kostenlosen App hast du dein Studio immer dabei:'],
      items: [
        { label: 'Punkte sammeln:', text: 'Für jeden Check-in bekommst du 1 Punkt (einmal pro Tag) und tauschst deine Punkte gegen Prämien – z. B. einen Polar-Brustgurt, einen Gratismonat oder ein Stoffwechselcoaching. Bei unseren Partnern Smilodox und Neosupps gibt es außerdem Wertgutscheine.' },
        { label: 'Willkommensgutschein:', text: 'Löse ihn in der App ein und sichere dir 5 Extra-Punkte zum Start.' },
        { label: 'Ernährungspläne:', text: 'für dich als Mitglied kostenlos in der App.' },
        { label: 'Mitgliedschaft selbst verwalten:', text: 'pausieren, Adresse oder Bankverbindung ändern, ein- und auschecken, Termine buchen und sehen, wie voll es gerade im Studio ist.' },
      ],
      steps: [
        'App laden: https://angebot.fit-inn-trier.de/app/fitinn',
        'Registriere dich mit genau dieser E-Mail-Adresse, die du bei deinem Vertragsabschluss angegeben hast.',
        'Willkommensgutschein einlösen – fertig!',
      ],
      note: 'Klappt die Registrierung nicht? Schreib uns kurz an info@fit-inn-trier.de, wir kümmern uns darum.',
      link: { label: 'Fit-Inn App laden', href: 'https://angebot.fit-inn-trier.de/app/fitinn' },
    },
    {
      title: 'Für dein Training',
      paragraphs: ['Trainingsplan, Training und die Anmeldung an den Geräten laufen über die Technogym App.'],
      link: { label: 'Technogym App laden', href: 'https://angebot.fit-inn-trier.de/app/technogym' },
    },
    {
      title: 'Unser Fit-Inn Online-Shop',
      paragraphs: [
        'Protein, Kreatin, Vitamine und mehr für dein Training bekommst du auch bequem online in unserem Shop: https://shop.fit-inn-trier.de',
        'Exklusiv für Mitglieder: Wenn du über unsere Fit-Inn App bestellst, bekommst du dauerhaft 10 % Rabatt auf deine Shop-Bestellungen. Den Rabattcode findest du direkt in der App (gilt ab 30 € Bestellwert, nicht mit anderen Rabatten kombinierbar).',
      ],
      link: { label: 'Zum Shop', href: 'https://shop.fit-inn-trier.de' },
    },
    Object.assign({ title: 'Abbuchung & Zahlungsinfos', paragraphs: zahlen },
      L.iban ? { note: 'IBAN nicht korrekt? Aktualisiere sie einfach hier:', link: { label: 'IBAN ändern', href: L.iban } } : { note: 'IBAN nicht korrekt? Schreib uns kurz oder ändere sie im Mitgliederbereich unter „Daten“.' }),
    Object.assign({
      title: 'Gemeinsam trainieren lohnt sich',
      paragraphs: [
        'Teile deine Begeisterung für Fitness! Lade Freunde, Familie oder Bekannte ein – ganz einfach über die App oder mit deinem persönlichen Einladungscode.',
        'Als Dankeschön bekommst du für jede erfolgreiche Anmeldung wahlweise 4 Wochen gratis Training oder 50 Punkte in der App.',
      ],
    }, d.referralCode ? { code: { label: 'Dein Einladungscode', value: String(d.referralCode) } } : {}),
    {
      title: 'Wir sind für dich da',
      paragraphs: [
        'Du erreichst uns telefonisch unter ' + WELCOME_TEL + ', per E-Mail an info@fit-inn-trier.de oder persönlich bei uns im Studio. Melde dich jederzeit gerne!',
        'Oder schreib uns direkt auf WhatsApp: ' + WELCOME_WA + ' (' + WELCOME_WA_LINK + ')',
        'Folge uns auf Social Media: Facebook: https://www.facebook.com/FitInnFeyen · Instagram: https://www.instagram.com/fit_inn_trier/',
        'Viel Spaß und Erfolg beim Training! Dein Fit-Inn Trier Team',
      ],
    },
  ];
  return {
    preheader: 'Herzlich willkommen im Fit-Inn Trier – hier sind deine Mitgliedschaft, App und alle wichtigen Infos.',
    name: d.first || '',
    eyebrow: 'Willkommen',
    headline: 'Herzlich Willkommen im Fit-Inn Trier!',
    intro: [
      'Wir freuen uns riesig, dich als neues Mitglied bei Fit-Inn Trier begrüßen zu dürfen!',
      'Ab jetzt bist du ein fester Teil unserer Trainingsfamilie – und wir begleiten dich persönlich auf deinem Weg zu mehr Fitness, Gesundheit und Wohlbefinden.',
      d.mitPdf ? 'Eine Kopie deines Vertrages findest du im Anhang dieser E-Mail.'
        : 'Eine Kopie deines Vertrages kannst du jederzeit in deinem Mitgliederbereich unter „Vertrag“ per E-Mail anfordern – oder sag uns kurz Bescheid.',
    ],
    panel: panel,
    sections: sections,
    button: L.portal ? { label: 'Zum Mitgliederbereich', href: L.portal } : undefined,
    secondary: L.wa ? { label: 'Per WhatsApp verbinden', href: L.wa } : undefined,
    note: d.waText || 'Viel Spaß und Erfolg beim Training! Dein Fit-Inn Trier Team',
    promo: false,
    footer: 'member',
  };
}

async function vertragPdf(id) {
  try {
    const r = await M.ml('GET', '/customers/' + encodeURIComponent(String(id)) + '/contracts');
    const list = Array.isArray(r.json) ? r.json.slice().sort((a, b) => new Date(b.startDate || 0) - new Date(a.startDate || 0)) : [];
    const c = list.find((x) => !x.reversed && /ACTIVE|RUNNING|LAUF/i.test(String(x.contractStatus || ''))) || list.find((x) => !x.reversed);
    if (!c || !c.signedDocumentUrl) return null;
    const fr = await fetch(c.signedDocumentUrl);
    if (!fr.ok) return null;
    const buf = Buffer.from(await fr.arrayBuffer());
    if (buf.length > 100 && buf.length < 9000000 && /pdf/i.test(String(fr.headers.get('content-type') || ''))) return buf.toString('base64');
  } catch (e) {}
  return null;
}

// Baut + sendet die volle Willkommens-Mail. -> { ok, sent, email, reason }. Wirft nie.
async function sendVollMail(id) {
  if (!hasMail) return { ok: false, sent: false, reason: 'no_mail' };
  let m; try { m = await M.getMember(id); } catch (e) { m = null; }
  if (!m) return { ok: false, sent: false, reason: 'not_found' };
  const p = M.publicProfile(m) || {};
  const email = p.email && String(p.email).trim();
  if (!email) return { ok: false, sent: false, reason: 'no_email' };
  let ct = null; try { ct = await M.getContract(String(id)); } catch (e) {}
  const links = { portal: await memberLink(String(id), 'home') };
  try { const AL = require('./actionlink'); const r = await AL.create({ memberId: String(id), action: 'payment', createdBy: 'willkommen' }); if (r && r.ok) links.iban = r.url; } catch (e) {}
  let waText = null;
  if (!unter18(p.dateOfBirth)) {   // Minderjährige: kein Verbinden-Link (Einwilligung), Rest identisch
    try {
      const J = require('./journeys');
      if (J.config().on()) { const code = await J.createCode(String(id), ['service', 'marketing'], 14 * 86400, 'welcome'); const link = code ? J.waLink(code) : null; if (link) { links.wa = link; waText = 'Per WhatsApp erinnern wir dich an deine Termine und begleiten dich durch die ersten Wochen – mit Motivation und Tipps passend zu deinen Check-ins, höchstens zwei Nachrichten pro Woche. Freiwillig; Abmeldung jederzeit mit „STOP“.'; } }
    } catch (e) {}
  }
  const pdf = await vertragPdf(id);
  const em = renderEmail(vollMailOpts({
    first: String(p.firstName || '').trim(), customerNumber: p.customerNumber,
    tarif: ct && ct.rateName, start: ct && ct.startDate, fee: ct && ct.fee,
    ibanMasked: p.ibanMasked, referralCode: p.referralCode, mitPdf: !!pdf, links: links, waText: waText,
  }));
  let sent = false;
  try {
    const r = await sendMailRaw({ to: email, subject: 'Herzlich Willkommen im Fit-Inn Trier!', text: em.text, html: em.html,
      attachments: pdf ? [{ filename: 'Vertrag-' + (p.customerNumber || 'Fit-Inn-Trier') + '.pdf', content: pdf }] : undefined });
    sent = !!(r && r.ok);
  } catch (e) {}
  return { ok: sent, sent: sent, email: maskEmail(email), reason: sent ? null : 'send_failed', voll: true, pdf: !!pdf };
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

module.exports = { vollMailOpts, vollModus, vollFuer, sendVollMail, unter18, sendAccessInfoMail, sendAccessInfoOnce, maskEmail, istNeumitglied, welcomeForContract, markWelcomed, fruehesterAbschluss, NEU_TAGE };
