'use strict';

/**
 * A-0448 Nachtrag (Markus 18.12.2026): WhatsApp – zweiter Schritt vor persönlichen Daten.
 * -----------------------------------------------------------------------------
 * „Man authentifiziert sich über die Handynummer und bekommt zusätzlich per E-Mail, wenn eine E-Mail-Adresse
 * hinterlegt ist, einen Code.“ Die Nummer erkennt das Mitglied (lib/waIdentity); bevor Lena Plan-Details, Erfolge,
 * Körperanalyse oder Vertrag/Zahlungen zeigt (lib/waMitgliedsdaten), kommt ein 6-stelliger Code an die in Magicline
 * hinterlegte E-Mail. Ohne E-Mail: Rückfrage nach dem Geburtsdatum (prüft der Server, nie das Modell).
 * Freigabe gilt 7 Tage je Nummer + Mitglied. Allgemeine Fragen (Öffnungszeiten, Termine buchen …) ohne Code.
 *
 *   start({ phone, memberId, frage })  → { text }   Code schicken bzw. nach Geburtsdatum fragen (feste Texte)
 *   turn({ phone, memberId, text })    → { reply?, stop?, question, ok }   Antwort auf die Rückfrage prüfen
 *   ok(phone, memberId)                → true, wenn in den letzten 7 Tagen bestätigt
 *
 * Gespeichert wird nur: Hash des Codes (15 Min), Freigabe-Marke (7 Tage), Tageszähler. Kein Code, kein Geburtsdatum
 * im Klartext, nichts davon im Protokoll. Schalter: WA_MD_CODE=0 schaltet den Schritt ab (dann reicht die Nummer).
 */

const crypto = require('node:crypto');
const KV = require('./finn/kv');

const OK_TTL = 7 * 86400;
const PEND_TTL = 15 * 60;
const MAX_TRIES = 5;
const MAX_FALSCH_TAG = 6;   // A-0576: falsche Codes/Geburtsdaten je Nummer und Tag
const MAX_PER_DAY = 3;

function on() { return process.env.WA_MD_CODE !== '0'; }
function digitsOf(p) { return String(p == null ? '' : p).replace(/[^\d]/g, ''); }
function hash(s) { return crypto.createHash('sha256').update('md-code:' + String(s)).digest('hex'); }
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
// wa.me-Link zu Lena; vorbefüllt ist nur der Code, genau das erkennt turn().
function waLink(code) {
  const nr = digitsOf(process.env.TWILIO_WHATSAPP_FROM) || '17756184723';
  return 'https://wa.me/' + nr + '?text=' + encodeURIComponent(code);
}
function maskMail(e) { const m = /^([^@]{1,2})[^@]*@([^.])[^.]*\.(.+)$/.exec(String(e || '')); return m ? (m[1] + '…@' + m[2] + '….' + m[3]) : 'deine E-Mail-Adresse'; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  ML: function () { return require('./finn/magicline'); },
  mail: function () { return require('./mail'); },
  mailTpl: function () { return require('./emailTemplate'); },
  parseDob: function (t) { return require('./waIdentity').parseDob(t); },
  code: function () { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); },
  today: function () { return new Date().toISOString().slice(0, 10); },
};

const TXT = {
  mail: function (adr) { return 'Kurz zur Sicherheit, bevor ich dir persönliche Daten zeige: Ich habe dir einen 6-stelligen Code an ' + adr + ' geschickt (gilt 15 Minuten). Schick ihn mir einfach hier – danach musst du das 7 Tage lang nicht mehr machen. 🔐'; },
  noch: 'Schick mir bitte noch den 6-stelligen Code aus deiner E-Mail. 🔐',
  geburt: 'Kurz zur Sicherheit, bevor ich dir persönliche Daten zeige: Wie lautet dein Geburtsdatum? (z. B. 24.05.1990) – danach musst du das 7 Tage lang nicht mehr machen. 🔐',
  falsch: 'Das passt leider nicht. Magst du es nochmal versuchen?',
  zuViel: 'Das hat jetzt mehrmals nicht gepasst – aus Sicherheitsgründen zeige ich dir deine persönlichen Daten gerade nicht. Frag später einfach nochmal oder wende dich ans Team. 🙏',
  zuVielHeute: 'Das hat heute mehrmals nicht gepasst – aus Sicherheitsgründen zeige ich dir deine persönlichen Daten erst morgen wieder. Im Studio hilft dir das Team gern sofort weiter. 🙏',
  limit: 'Ich habe dir heute schon mehrere Codes geschickt – bitte nimm den letzten aus deinem Postfach oder frag morgen nochmal. Das Team hilft dir auch gern weiter.',
  fehler: 'Ich konnte dir gerade keinen Code schicken. Bitte versuch es gleich nochmal – oder wende dich ans Team.',
  danke: 'Danke, passt ✅',
};

async function ok(phone, memberId) {
  if (!on()) return true;
  const d = digitsOf(phone); if (!d || memberId == null) return false;
  const v = await KV.getJSON('md:ok:' + d).catch(function () { return null; });
  return !!(v && String(v.memberId) === String(memberId));
}

// Code an die Magicline-E-Mail schicken bzw. nach dem Geburtsdatum fragen. frage = ursprüngliche Frage (wird danach beantwortet).
async function start(o) {
  o = o || {};
  const d = digitsOf(o.phone);
  if (!d || o.memberId == null) return { text: TXT.fehler };
  const falsch = Number(await KV.get('md:falsch:' + d + ':' + D.today()).catch(function () { return 0; })) || 0;
  if (falsch >= MAX_FALSCH_TAG) return { text: TXT.zuVielHeute };
  const offen = await KV.getJSON('md:pend:' + d).catch(function () { return null; });
  if (offen && String(offen.memberId) === String(o.memberId)) {
    offen.q = String(o.frage || offen.q || '').slice(0, 1000);
    await KV.set('md:pend:' + d, offen, PEND_TTL).catch(function () {});
    return { text: offen.art === 'code' ? TXT.noch : TXT.geburt };
  }
  const c = await D.ML().customer.get(o.memberId).catch(function () { return null; });
  const email = c && c.ok && c.data && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.data.email || '')) ? String(c.data.email) : '';
  if (!email) {
    await KV.set('md:pend:' + d, { memberId: String(o.memberId), art: 'geburt', n: 0, q: String(o.frage || '').slice(0, 1000), at: Date.now() }, PEND_TTL);
    return { text: TXT.geburt };
  }
  const n = await KV.incr('md:cnt:' + d + ':' + D.today(), 86400 * 2);
  if (n != null && n > MAX_PER_DAY) return { text: TXT.limit };
  const M = D.mail();
  if (!M.hasMail) return { text: TXT.fehler };
  const code = D.code();
  const link = waLink(code);
  let html = null, text = 'Dein Bestätigungs-Code für Lena auf WhatsApp: ' + code + '\n\nIn WhatsApp einfügen (danach nur noch auf Senden tippen): ' + link + '\n\nGilt 15 Minuten. Hast du nicht danach gefragt? Dann ignoriere diese E-Mail.';
  try {
    const t = D.mailTpl().renderEmail({ preheader: 'Dein Code: ' + code + ' (15 Minuten gültig)', name: (c.data && c.data.firstName) || '', eyebrow: 'WhatsApp mit Lena', headline: 'Dein Bestätigungs-Code', intro: 'Damit Lena dir auf WhatsApp deine persönlichen Daten (Trainingsplan, Erfolge, Vertrag) zeigen darf, schick ihr diesen Code im Chat. Tippe auf den Knopf, dann steht er schon im Eingabefeld und du musst nur noch auf Senden tippen.', code: { label: 'Dein Code (15 Minuten gültig)', value: code, spacing: 6 }, button: { label: 'In WhatsApp einfügen', href: link, solid: true }, note: 'Hast du nicht danach gefragt? Dann ignoriere diese E-Mail – ohne Code zeigt Lena nichts.' });
    if (t && t.html && t.html.indexOf(code) >= 0) { html = t.html; text = t.text || text; }
  } catch (e) {}
  const r = await M.sendMailRaw({ to: email, subject: 'Dein Code für Lena: ' + code, text: text, html: html }).catch(function () { return null; });
  if (!r || r.ok === false) return { text: TXT.fehler };
  await KV.set('md:pend:' + d, { memberId: String(o.memberId), art: 'code', h: hash(code), n: 0, q: String(o.frage || '').slice(0, 1000), at: Date.now() }, PEND_TTL);
  return { text: TXT.mail(maskMail(email)) };
}

// Eingehende Nachricht: ist sie die Antwort auf unsere Rückfrage? → prüfen. Sonst normal weiter.
async function turn(o) {
  o = o || {};
  const text = String(o.text || '').trim();
  const d = digitsOf(o.phone);
  if (!on()) return { question: text, ok: true };
  if (!d || o.memberId == null) return { question: text, ok: false };
  const p = await KV.getJSON('md:pend:' + d).catch(function () { return null; });
  if (!p || String(p.memberId) !== String(o.memberId)) return { question: text, ok: await ok(o.phone, o.memberId) };
  let passt = null;   // null = keine Antwort auf die Rückfrage → normal weiter
  if (p.art === 'code') {
    const m = /^\s*(\d{3})\s?(\d{3})\s*[.!]?\s*$/.exec(text);
    if (m) passt = same(hash(m[1] + m[2]), p.h || '');
  } else {
    const dob = D.parseDob(text);
    if (dob) {
      const c = await D.ML().customer.get(o.memberId).catch(function () { return null; });
      const soll = c && c.ok && c.data ? String(c.data.dateOfBirth || '').slice(0, 10) : '';
      passt = !!soll && soll === dob;
    }
  }
  if (passt === null) return { question: text, ok: false };
  if (passt) {
    await KV.del('md:pend:' + d).catch(function () {});
    await KV.set('md:ok:' + d, { memberId: String(o.memberId), at: Date.now(), weg: p.art === 'code' ? 'mail' : 'geburt' }, OK_TTL);
    return { reply: TXT.danke, question: p.q || text, ok: true, bestaetigt: true };
  }
  p.n = (p.n || 0) + 1;
  // A-0576: Tagesgrenze über alle Rückfragen hinweg – sonst ließe sich das Geburtsdatum mit immer neuen Fragen beliebig oft raten
  const heute = await KV.incr('md:falsch:' + d + ':' + D.today(), 86400 * 2).catch(function () { return null; });
  if (p.n >= MAX_TRIES || (heute != null && heute >= MAX_FALSCH_TAG)) { await KV.del('md:pend:' + d).catch(function () {}); return { reply: TXT.zuViel, stop: true, question: text, ok: false }; }
  await KV.set('md:pend:' + d, p, PEND_TTL).catch(function () {});
  return { reply: TXT.falsch, stop: true, question: text, ok: false };
}

async function forget(phone) { const d = digitsOf(phone); if (!d) return; await KV.del('md:ok:' + d).catch(function () {}); await KV.del('md:pend:' + d).catch(function () {}); }

module.exports = { on, ok, start, turn, forget, maskMail, hash, TXT, D, OK_TTL, PEND_TTL, MAX_TRIES, MAX_FALSCH_TAG, MAX_PER_DAY };
