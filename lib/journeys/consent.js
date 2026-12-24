'use strict';

/**
 * WhatsApp-Einwilligungen und Sperrliste – je Rufnummer.
 * -----------------------------------------------------------------------------
 * Zwei getrennte Einwilligungen (UWG § 7, DSGVO Art. 6/7):
 *   service    – Terminerinnerungen und Hinweise zur Mitgliedschaft / zum Probetraining
 *   marketing  – Motivation, Fortschritt (aus Check-ins), Tipps und Angebote
 *   angebote   – A-0622: „Angebote per Telefon, E-Mail und WhatsApp“ aus dem einen Haken im Probetraining-Formular (nur Nachweis; die
 *                WhatsApp-Werbung mit Check-in-Auswertung bleibt allein an marketing). STOPP nimmt auch dieses Merkmal zurück.
 *   magicline  – A-0642: Interessent mit Probetraining in Magicline (Regel Markus 23.12.2026). Zählt NUR für die Lead-Journey
 *                (get(phone,{lead:true})) als service+marketing, nie für Motivation/Check-in-Werbung an Mitglieder. STOPP schlägt es immer.
 *   nachfassen – A-0594: eng begrenzt auf die Nachfrage nach einem verpassten Probetraining (Dienst hunter). Erlaubt sonst
 *                nichts: weder Erinnerungen noch Tipps/Angebote. Wortlaut + Quelle: lib/journeys/optin.NACHFASSEN_TEXTE
 * Beides hängt an der NUMMER: WhatsApp ist ein Kanal je Nummer, und STOP kommt
 * von der Nummer, nicht von einer Kundennummer. Ist die Person bekannt (Mitglied),
 * wird die Einwilligung zusätzlich im Datenschutz-Nachweis (lib/privacy) geführt.
 *
 * jr:con:<nummer>  { service:{g,at,src,v,h}, marketing:{…}, log:[…20], cid?, lead? }
 * jr:sup:<hmac>    STOP-Sperre. Gehasht, damit nach einer Löschung keine Klarnummer
 *                  übrig bleibt; bleibt als Nachweis des Widerspruchs stehen.
 *                  A-0576: läuft nicht mehr ab und hängt an einem eigenen festen Schlüssel (jr:supkey),
 *                  damit ein Wechsel anderer Geheimnisse die Sperrliste nicht leert. Alte Einträge werden
 *                  weiter gelesen und beim Lesen übernommen; der alte Eintrag wird mitgeschrieben (Rückweg).
 *                  Aufheben kann die Sperre nur das Handy selbst (START / Antwort) oder das angemeldete
 *                  Mitglied in der App – nie ein Formular (grant mit meta.hebtSperre).
 */

const crypto = require('node:crypto');
const KV = require('../finn/kv');
const Phone = require('../phone');

const VERSION = '2026-09-29.1';
const TEXTS = Object.freeze({
  service: 'Ich möchte von Fit-Inn Trier per WhatsApp an meine Termine (z. B. Probetraining oder Einführungstraining) erinnert werden und Hinweise zu meiner Anmeldung bzw. Mitgliedschaft erhalten. Abmeldung jederzeit mit der Nachricht „STOP".',
  marketing: 'Ich möchte von Fit-Inn Trier per WhatsApp Motivation, Hinweise zu meinem Trainingsfortschritt, Tipps und Angebote erhalten (höchstens zwei Nachrichten pro Woche). Dafür wertet Fit-Inn die Anzahl und Häufigkeit meiner Check-ins aus. Einwilligung freiwillig, Abmeldung jederzeit mit „STOP".',
});
const TYPES = ['service', 'marketing', 'nachfassen', 'angebote', 'magicline'];
const PRIVACY_TYPE = { service: 'wa_service', marketing: 'wa_marketing' };
const CON_TTL = 3 * 365 * 86400;
const SUP_TTL = 3 * 365 * 86400;
const LOG_CAP = 20;

const K = (p) => 'jr:con:' + p;
const hmac = (k, p) => crypto.createHmac('sha256', k).update(String(p)).digest('hex').slice(0, 32);
// Frühere Schlüssel (in dieser Reihenfolge): der erste gesetzte war der aktive.
function alteSchluessel(p) {
  const ks = [process.env.JOURNEYS_HASH_KEY, process.env.MAGICLINE_WEBHOOK_KEY, process.env.CRON_SECRET, 'fitinn-journeys'].filter(Boolean);
  return ks.filter((k, i) => ks.indexOf(k) === i).map((k) => 'jr:sup:' + hmac(k, p));
}
const SUPKEY = 'jr:supkey';
async function supKey(p) {
  let k = await KV.get(SUPKEY);
  if (!k) { await KV.set(SUPKEY, crypto.randomBytes(32).toString('hex'), 0, { nx: true }); k = await KV.get(SUPKEY); }
  return k ? 'jr:sup:v2:' + hmac(String(k), p) : null;
}
function textHash(t) { return crypto.createHash('sha256').update(String(t || ''), 'utf8').digest('hex').slice(0, 16); }

async function raw(phone) {
  const p = Phone.canon(phone); if (!p) return null;
  return (await KV.getJSON(K(p))) || { log: [] };
}

// { service:bool, marketing:bool, nachfassen:bool, suppressed:bool, serviceAt, marketingAt, src }
async function get(phone, opts) {
  const p = Phone.canon(phone);
  if (!p) return { service: false, marketing: false, nachfassen: false, angebote: false, suppressed: false };
  const r = (await KV.getJSON(K(p))) || {};
  const sup = await suppressed(p);
  const ml = !!(opts && opts.lead && r.magicline && r.magicline.g);   // A-0642: nur Lead-Journey
  const s = !!(r.service && r.service.g) || ml, m = !!(r.marketing && r.marketing.g) || ml;
  return { service: !sup && (s || m), marketing: !sup && m, nachfassen: !sup && !!(r.nachfassen && r.nachfassen.g), angebote: !sup && !!(r.angebote && r.angebote.g), magicline: !sup && !!(r.magicline && r.magicline.g), suppressed: sup, serviceAt: r.service ? r.service.at : null, marketingAt: r.marketing ? r.marketing.at : null, src: (r.marketing && r.marketing.src) || (r.service && r.service.src) || null };
}

async function mirrorPrivacy(cid, types, granted, src) {
  if (!cid || !/^[0-9]{1,12}$/.test(String(cid))) return;
  try {
    const Privacy = require('../privacy');
    for (const t of types) { if (PRIVACY_TYPE[t]) await Privacy.recordConsent(String(cid), PRIVACY_TYPE[t], granted, { source: String(src || 'whatsapp').slice(0, 60) }); }
  } catch (e) {}
}

// Einwilligung(en) erteilen. meta: { src, cid?, leadId?, texte?:{typ:Wortlaut}, v? } – texte = genau das, was die Person angekreuzt hat
async function grant(phone, types, meta) {
  meta = meta || {};
  const p = Phone.canon(phone); if (!p) return null;
  types = (Array.isArray(types) ? types : [types]).filter((t) => TYPES.indexOf(t) >= 0);
  if (!types.length) return null;
  const r = await raw(p);
  const now = Date.now();
  types.forEach((t) => {
    r[t] = { g: true, at: now, src: String(meta.src || 'unbekannt').slice(0, 40), v: String(meta.v || VERSION).slice(0, 30), h: textHash((meta.texte && meta.texte[t]) || TEXTS[t]) };
    if (meta.texte && meta.texte[t]) r[t].text = String(meta.texte[t]).slice(0, 600);   // Nachweis im Wortlaut (A-0594)
    r.log = [{ t: t, g: true, at: now, src: r[t].src }].concat(r.log || []).slice(0, LOG_CAP);
  });
  if (meta.cid) r.cid = String(meta.cid);
  if (meta.leadId) r.lead = String(meta.leadId);
  await KV.set(K(p), r, CON_TTL);
  if (meta.hebtSperre === true) await unsuppress(p);   // A-0576: nur vom selben Handy (START, Code, Antwort) oder aus der angemeldeten App – ein Formular hebt STOP nicht auf
  await mirrorPrivacy(meta.cid || r.cid, types, true, meta.src);
  return get(p);
}

// Einwilligung(en) widerrufen. Ohne types: beide.
async function withdraw(phone, types, meta) {
  meta = meta || {};
  const p = Phone.canon(phone); if (!p) return null;
  types = (Array.isArray(types) && types.length ? types : TYPES).filter((t) => TYPES.indexOf(t) >= 0);
  const r = await raw(p);
  const now = Date.now();
  types.forEach((t) => {
    r[t] = { g: false, at: now, src: String(meta.src || 'unbekannt').slice(0, 40), v: VERSION };
    r.log = [{ t: t, g: false, at: now, src: r[t].src }].concat(r.log || []).slice(0, LOG_CAP);
  });
  if (meta.cid) r.cid = String(meta.cid);
  await KV.set(K(p), r, CON_TTL);
  await mirrorPrivacy(meta.cid || r.cid, types, false, meta.src);
  return get(p);
}

async function suppress(phone) { const p = Phone.canon(phone); if (!p) return false; 
  const at = String(Date.now()); const neu = await supKey(p);
  const a = await KV.set(alteSchluessel(p)[0], at, SUP_TTL);   // alter Eintrag bleibt für den Rückweg lesbar
  const b = neu ? await KV.set(neu, at) : null;                // ohne Ablauf
  return !!(a || b);
}
async function unsuppress(phone) { const p = Phone.canon(phone); if (!p) return false; 
  const neu = await supKey(p); let ok = true;
  for (const k of alteSchluessel(p).concat(neu ? [neu] : [])) ok = !!(await KV.del(k)) && ok;
  return ok;
}
async function suppressed(phone) { const p = Phone.canon(phone); if (!p) return false; 
  const neu = await supKey(p);
  if (neu && (await KV.get(neu)) != null) return true;
  for (const k of alteSchluessel(p)) {
    const v = await KV.get(k);
    if (v != null) { if (neu) await KV.set(neu, String(v)); return true; }   // übernehmen, damit die Sperre nicht abläuft
  }
  return false;
}

// Nachweis für Export/Team: Verlauf ohne Klartexte.
async function history(phone) { const r = await raw(phone); return r ? (r.log || []) : []; }
// Löschung der App-Daten: Einwilligungs-Datensatz der Nummer entfernen (Widerruf
// ist dann ohnehin im Datenschutz-Nachweis vermerkt). Die Sperrliste bleibt.
async function erase(phone) { const p = Phone.canon(phone); if (!p) return false; return !!(await KV.del(K(p))); }

module.exports = { VERSION, TEXTS, TYPES, PRIVACY_TYPE, get, grant, withdraw, suppress, unsuppress, suppressed, history, erase, textHash };
