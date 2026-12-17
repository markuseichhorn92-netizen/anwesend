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

module.exports = { VERSION, TEXT, record, lookup, emailOk, mobileOk, key };
