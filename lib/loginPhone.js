'use strict';

/**
 * Handynummer für den WhatsApp-Login-Code (A-0442).
 * -----------------------------------------------------------------------------
 * Der Code geht nur an eine Nummer, die
 *   - am GEWÄHLTEN Konto hängt (nie an einer Dublette mit gleicher E-Mail),
 *   - sich sicher in E.164 bringen lässt (Ziffern ohne „+", z. B. 49151…),
 *   - kein deutsches Festnetz ist (WhatsApp nur auf Mobilnummern) und
 *   - keine eigene Fit-Inn-Nummer ist (Bot, Studio, Twilio-Absender).
 * Sonst gibt es keine Nummer – der Aufrufer bietet WhatsApp dann nicht an bzw.
 * fällt automatisch auf E-Mail zurück.
 *
 * Hintergrund 18.12.2026: In Magicline stand an einer Dublette „151…" (11 Ziffern)
 * (ohne 0 und ohne +49). Die alte Normalisierung machte daraus +1 … (USA),
 * Twilio meldete 63024. Eine Nummer ohne Ländervorwahl und ohne führende 0
 * wird deshalb nur als deutsche Mobilnummer (15x/16x/17x) gedeutet, sonst verworfen.
 */

// Mobil vor Privat vor Geschäftlich.
const FELDER = ['phonePrivateMobile', 'phoneMobile', 'phoneBusinessMobile', 'phonePrivate', 'phoneBusiness'];

// Eigene Nummern – an die geht nie ein Login-Code.
const FEST_EIGENE = ['4951328533010', '49651308524'];

function digits(v) { return String(v == null ? '' : v).replace(/[^\d]/g, ''); }

// Kanonische E.164-Ziffern oder '' (wenn nicht sicher deutbar).
function normalize(raw) {
  const s = String(raw == null ? '' : raw).replace(/^whatsapp:/i, '').trim();
  if (!s) return '';
  let d = digits(s);
  let intl = /^\+/.test(s);
  if (d.indexOf('00') === 0) { d = d.slice(2); intl = true; }
  if (!intl) {
    if (d.indexOf('0') === 0) d = '49' + d.slice(1);          // 0151… -> 49151…
    else if (/^1[5-7]\d{8,9}$/.test(d)) d = '49' + d;          // 151… ohne 0 -> 49151…
    else if (d.indexOf('49') !== 0) return '';                 // unbekannt: nicht raten
  }
  if (d.indexOf('490') === 0) d = '49' + d.slice(3);           // +49 (0)151… -> 49151…
  return d.length >= 8 && d.length <= 15 ? d : '';
}

function eigeneNummern() {
  const set = new Set(FEST_EIGENE);
  [process.env.TWILIO_WHATSAPP_FROM, process.env.WA_PUBLIC_NUMBER]
    .concat(String(process.env.WA_OWN_NUMBERS || '').split(','))
    .forEach((v) => { const c = normalize(v); if (c) set.add(c); });
  return set;
}

// Grund, warum eine (normalisierte) Nummer NICHT taugt – oder '' wenn sie taugt.
function sperrGrund(c) {
  if (!c) return 'ungueltig';
  if (eigeneNummern().has(c)) return 'eigene_nummer';
  if (c.indexOf('49') === 0 && !/^491[5-7]\d{8,9}$/.test(c)) return 'festnetz';
  return '';
}

function ausObjekt(m) {
  let grund = 'keine_nummer';
  for (const k of FELDER) {
    const raw = m && m[k];
    if (!raw || !digits(raw)) continue;
    const c = normalize(raw);
    const g = sperrGrund(c);
    if (!g) return { phone: c, feld: k, grund: '' };
    grund = g;
  }
  return { phone: null, feld: null, grund: grund };
}

// Nummer des Kontos (Suchtreffer haben oft keine Telefonfelder -> Vollprofil nachladen).
async function loginPhoneFor(member) {
  if (!member) return { phone: null, feld: null, grund: 'kein_konto' };
  let r = ausObjekt(member);
  const id = member.id != null ? member.id : member.customerId;
  if (!r.phone && id != null) {
    try {
      const full = await require('./members').getMember(id);
      if (full) { const r2 = ausObjekt(full); if (r2.phone || r.grund === 'keine_nummer') r = r2; }
    } catch (e) { /* Profil nicht ladbar -> keine Nummer */ }
  }
  return r;
}

// Eine einzelne, vom Mitglied selbst eingegebene Nummer prüfen.
function usable(raw) { const c = normalize(raw); return sperrGrund(c) ? null : c; }

module.exports = { loginPhoneFor, normalize, usable, sperrGrund, FELDER };
