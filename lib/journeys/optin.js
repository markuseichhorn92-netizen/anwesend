'use strict';

/**
 * WhatsApp-Einwilligung per Haken im Probetraining-Formular (A-0377).
 * Der Haken ist freiwillig und nicht vorausgewählt. Wer ihn setzt, willigt in „service“ ein
 * (Bestätigung + Erinnerung zum Termin). Nachweis: Nummer, Zeitpunkt, Wortlaut (Hash + Klartext), Quelle.
 * Die Nummer steht nicht in Magicline (Konfigurator sendet kein Telefon), daher wird sie hier unter dem
 * Hash der E-Mail-Adresse abgelegt; die Prüfung (buchungsbestaetigung) holt sie über Team-API view=optin.
 *
 * jr:optin:<hmac(email)>  { phone, at, src, v, text, h }   (30 Tage)
 */

const crypto = require('node:crypto');
const KV = require('../finn/kv');
const Phone = require('../phone');
const Consent = require('./consent');

const VERSION = '2026-12-17.1';
const TTL = 30 * 86400;
const TEXT = 'Ja, schickt mir die Bestätigung meines Probetrainings und die Erinnerung am Vortag per WhatsApp. Abmeldung jederzeit mit „STOP“.';
const SRC_OK = /^[a-z0-9_]{1,30}$/;

// A-0594: eigener, freiwilliger Haken für die Nachfrage nach einem verpassten Probetraining (Werbung, NICHT Teil der Termin-Bestätigung).
// Der Wortlaut MUSS dem Haken im Konfigurator entsprechen (Website src/content/11-wizard.json: nachfassText bzw. marketingText).
// A = eigener Haken nur für diesen Zweck · B = der vorhandene Werbe-Haken, um diesen Zweck ergänzt.
const NACHFASSEN_VERSION = '2026-12-22.1';
const NACHFASSEN_TEXTE = Object.freeze({
  A: 'Wenn ich mein Probetraining verpasse, darf mir Lena, die KI von Fit-Inn Trier, per WhatsApp schreiben und einen neuen Termin anbieten (höchstens zwei Nachrichten). Abmelden geht jederzeit mit „STOPP“.',
  B: 'Fit-Inn Trier darf mich per Telefon, E-Mail oder WhatsApp über Angebote informieren und nachfragen, wenn ich mein Probetraining verpasse (jederzeit widerrufbar, bei WhatsApp mit „STOPP“).',
  // A-0622: EIN Haken für alles (Termin-Kontakt, Angebote, Nachfrage). Wortlaut = Website src/content/11-wizard.json: einHakenText (live.sh vergleicht beide).
  C: 'Meine Angaben gehen zur Terminbuchung an das Studio-System von Fit-Inn Trier (Magicline). Fit-Inn Trier darf mir per Telefon, E-Mail und WhatsApp zu meinem Probetraining schreiben (Bestätigung, Rückfragen, Terminerinnerung, bei verpasstem Termin höchstens zwei Nachrichten mit einem neuen Termin) und mich über Angebote informieren. Widerrufen geht jederzeit (WhatsApp: „STOPP“, E-Mail: Abmeldelink). Datenschutzhinweise gelesen.',
});
const EIN_HAKEN_VERSION = '2026-12-23.4';

function emailNorm(e) { return String(e || '').trim().toLowerCase(); }
function emailOk(e) { return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254; }
function key(email) {
  const k = process.env.JOURNEYS_HASH_KEY || process.env.MAGICLINE_WEBHOOK_KEY || process.env.CRON_SECRET || 'fitinn-journeys';
  return 'jr:optin:' + crypto.createHmac('sha256', k).update(emailNorm(email)).digest('hex').slice(0, 32);
}
// Nur Mobilnummern: DE 15x/16x/17x oder andere Länder ab 10 Ziffern.
function mobileOk(p) { return /^491[567]\d{8,9}$/.test(p) || (p.indexOf('49') !== 0 && p.length >= 10); }

async function record(o) {
  o = o || {};
  const email = emailNorm(o.email);
  const phone = Phone.canon(o.phone);
  if (!emailOk(email)) return { ok: false, error: 'bad_email' };
  if (!phone || !mobileOk(phone)) return { ok: false, error: 'bad_phone' };
  if (o.checked !== true) return { ok: false, error: 'not_checked' };
  const src = SRC_OK.test(String(o.src || '')) ? String(o.src) : 'probetraining_haken';
  const now = Date.now();
  const con = await Consent.grant(phone, ['service'], { src });
  if (!con) return { ok: false, error: 'consent_failed' };
  const rec = { phone, at: now, src, v: VERSION, text: TEXT, h: Consent.textHash(TEXT) };
  const saved = await KV.set(key(email), rec, TTL);
  if (!saved) return { ok: false, error: 'store_failed' };
  return { ok: true, service: !!con.service };
}

async function lookup(email) {
  email = emailNorm(email);
  if (!emailOk(email)) return null;
  return KV.getJSON(key(email));
}

// Haken „Nachfrage bei verpasstem Probetraining“: speichert NUR diese Einwilligung je Nummer (keine E-Mail, kein service/marketing).
// Eine STOPP-Sperre bleibt bestehen: nachfassen ist dann false.
async function recordNachfassen(o) {
  o = o || {};
  const phone = Phone.canon(o.phone);
  if (!phone || !mobileOk(phone)) return { ok: false, error: 'bad_phone' };
  const text = Object.prototype.hasOwnProperty.call(NACHFASSEN_TEXTE, String(o.variante)) ? NACHFASSEN_TEXTE[String(o.variante)] : null;
  if (!text) return { ok: false, error: 'bad_text' };
  // C = der eine Haken (A-0622): alle drei Merker mit demselben Wortlaut, derselben Fassung und Quelle. Bestehende Einwilligungen werden dabei nur ergänzt, nie gelöscht.
  const ein = String(o.variante) === 'C';
  const typen = ein ? ['service', 'nachfassen', 'angebote'] : ['nachfassen'];
  const texte = {}; typen.forEach((t) => { texte[t] = text; });
  const con = await Consent.grant(phone, typen, { src: ein ? 'ein_haken' : 'nachfassen_haken_' + o.variante, texte, v: ein ? EIN_HAKEN_VERSION : NACHFASSEN_VERSION });
  const r = await KV.getJSON('jr:con:' + phone);   // grant prüft das Speichern nicht – ohne Nachweis keine Zusage
  if (!con || !r || typen.some((t) => !r[t] || !r[t].g)) return { ok: false, error: 'store_failed' };
  return ein ? { ok: true, nachfassen: !!con.nachfassen, service: !!con.service, angebote: !!con.angebote } : { ok: true, nachfassen: !!con.nachfassen };
}

module.exports = { VERSION, TEXT, EIN_HAKEN_VERSION, NACHFASSEN_VERSION, NACHFASSEN_TEXTE, recordNachfassen, record, lookup, emailOk, mobileOk, key };
