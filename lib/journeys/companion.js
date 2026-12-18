'use strict';

/**
 * Begleitperson zum Probetraining (A-0382, Markus 17.12.2026: „Zum Probetraining darf man gern
 * jemanden mitbringen … die Person auch als Lead in Magicline anlegen“).
 * -----------------------------------------------------------------------------
 *   enabled()            Schalter WA_BEGLEITUNG=1 (Standard AUS: Werkzeug und Prompt-Absatz fehlen)
 *   bookCompanion(ctx,a) Werkzeug book_companion (MEDIUM, nur Interessent auf WhatsApp):
 *                        prüft Pflichtangaben, Mindestalter 18, eigene Nummer, Einverständnis,
 *                        Dubletten (Merkschlüssel + Magicline-Suche Name+Nummer) und legt die Person
 *                        als Interessent MIT Buchung im selben Probetraining an.
 *   view(cid)            Lesesicht für den Bestätigungs-Dienst (Team-API view=companion).
 *
 * WARUM über die Connect-Buchung: Die Open-API des Studios kann keine Kunden anlegen (POST /v1/customers
 * = 405, 17.12.2026 geprüft) und keine löschen. Einziger Weg „Lead anlegen“ ist die Probetraining-
 * Buchung (lib/trialBooking.book) – sie erzeugt Interessent + Termin gemeinsam. Geht der Termin nicht
 * (Slot voll/Fehler), legt Lena NICHTS an, sondern schreibt dem Team eine Aufgabe mit den Daten.
 *
 * Nachrichten: dieses Modul sendet NIE etwas an die Begleitung. Die Bestätigung kommt (wie bei jedem
 * Interessenten, Regel probetraining-bestaetigung) vom Bestätigungs-Dienst; der erkennt die Begleitung
 * über view=companion und nutzt eine Vorlage, die den Namen der anmeldenden Person nennt.
 * Dubletten-Schutz: gleicher Name + gleiche Nummer = nie zweimal.
 */

const Phone = require('../phone');
const TB = require('../trialBooking');
const KV = require('../finn/kv');

const TTL = 60 * 86400;
const MIN_AGE = 18;

function enabled() { return String(process.env.WA_BEGLEITUNG || '') === '1'; }
function dry() { return String(process.env.WA_BEGLEITUNG_DRY || '') === '1'; }
function ML() { return require('../finn/magicline'); }
function fail(code, detail) { const r = ML().fail(code, { status: 0 }); if (detail) r.detail = String(detail).slice(0, 400); return r; }

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z]/g, '');
}
function ageOf(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const now = new Date();
  let a = now.getUTCFullYear() - parseInt(m[1], 10);
  const md = (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  if (md < parseInt(m[2], 10) * 100 + parseInt(m[3], 10)) a--;
  return a;
}
// Handynummer: deutsche 15x/16x/17x, sonst Auslandsnummer mit mindestens 9 Ziffern.
function mobile(num) {
  const c = Phone.canon(num);
  if (!c) return '';
  if (c.indexOf('49') === 0) return /^49(15|16|17)\d{8,9}$/.test(c) ? c : '';
  return c.length >= 9 ? c : '';
}
function key(phone, name) { return 'beg:d:' + phone + ':' + norm(name).slice(0, 40); }

// Gibt es die Person schon in Magicline (gleiche Nummer UND gleicher Name)?
async function existing(phone, first, last) {
  let all = [];
  try { all = await require('../members').findAllByPhone('+' + phone); } catch (e) { return { dup: false, unknown: true }; }
  const f = norm(first), l = norm(last);
  for (const c of all) {
    const cf = norm(c.firstName || c.firstname), cl = norm(c.lastName || c.lastname);
    if (cf && cl && cf === f && cl === l) return { dup: true, customerId: c.id != null ? String(c.id) : (c.customerId != null ? String(c.customerId) : null) };
  }
  return { dup: false, sharedPhone: all.length > 0 };
}

async function leadFacts(phone) {
  try {
    const Store = require('./store');
    const subj = await Store.forPhone(phone);
    if (!subj || !Store.isLeadId(subj)) return { st: null };
    return { st: await Store.load(subj), Store: Store };
  } catch (e) { return { st: null }; }
}

async function teamNote(ctx, text, alert) {
  try {
    if (!ctx || !ctx.inboxId || !ctx.vorgangId) return false;
    const Inbox = require('../inbox');
    await Inbox.addNote(ctx.inboxId, ctx.vorgangId, { author: 'Lena', text: text });
    if (alert) await Inbox.alertTeam(ctx.inboxId, ctx.vorgangId, { code: 'plan', notiz: 'Begleitung zum Probetraining: bitte in Magicline nacharbeiten' });
    return true;
  } catch (e) { return false; }
}

async function bookCompanion(ctx, a) {
  a = a || {};
  const phone = Phone.canon(ctx && ctx.phone);
  if (!phone) return fail('no_phone', 'Anmeldung nur per WhatsApp möglich.');
  const first = TB.clean(a.firstname, 60), last = TB.clean(a.lastname, 60);
  if (a.agreed !== true) return fail('invalid', 'Erst fragen, ob die Person einverstanden ist, dass du sie anmeldest (Datenschutz) – dann agreed=true.');
  const cp = mobile(a.phone);
  const dob = TB.birthDate(a.dateOfBirth);
  const missing = [];
  if (!first) missing.push('Vorname');
  if (!last) missing.push('Nachname');
  if (!cp) missing.push('Handynummer der Begleitung');
  if (!dob) missing.push('Geburtsdatum');
  if (missing.length) return fail('invalid', 'Es fehlt oder ist ungültig: ' + missing.join(', '));
  if (cp === phone) return fail('invalid', 'Die Begleitung braucht eine eigene Handynummer – nicht die des Anmeldenden.');
  const age = ageOf(dob);
  if (age == null || age < MIN_AGE) return fail('underage', 'Mindestalter 18 Jahre – auch als Begleitung gilt keine Ausnahme. Freundlich sagen, dass die Person erst ab 18 zum Probetraining kommen kann.');

  // Das eigene Probetraining muss gebucht sein: derselbe Termin gilt für die Begleitung.
  const lf = await leadFacts(phone);
  const f = (lf.st && lf.st.facts) || {};
  if (!f.trialAt || f.trialCancelledAt) return fail('no_trial', 'Die Begleitung kommt zu DEINEM Probetraining – buche erst das eigene Probetraining, dann melde die Begleitung an.');
  const slot = new Date(f.trialAt).toISOString();
  const label = TB.label(slot);
  let myName = '';
  try { const lead = await require('../leadflow').getLeadByPhone(phone); myName = String((lead && lead.name) || '').trim(); } catch (e) {}
  const myFirst = (/^\+?\d+$/.test(myName) ? '' : myName.split(' ')[0]) || 'ein Freund';

  // Dubletten: schon angemeldet (Merkschlüssel) oder schon in Magicline (Name + Nummer).
  const k = key(cp, first + last);
  if (KV.available() && await KV.get(k)) return ML().ok({ booked: false, duplicate: true, hinweis: first + ' ist schon angemeldet – nichts doppelt anlegen.' });
  const ex = await existing(cp, first, last);
  if (ex.dup) {
    await teamNote(ctx, 'Begleitung zum Probetraining ' + label + ': ' + first + ' ' + last + ' ist in Magicline schon vorhanden (Kunden-Id ' + ex.customerId + ') – bitte dort dem Termin hinzufügen. Nichts neu angelegt.', true);
    return ML().ok({ booked: false, duplicate: true, existing: true, hinweis: first + ' ist schon im System. Das Team trägt sie/ihn zum Termin ein – nicht erneut anlegen.' });
  }

  if (dry()) {
    await teamNote(ctx, 'TROCKENLAUF Begleitung: ' + first + ' ' + last + ' wäre zu ' + label + ' angemeldet worden (nichts angelegt).', false);
    return ML().ok({ booked: true, dry: true, label: label, first: first, hinweis: 'Trockenlauf – es wurde nichts angelegt.' });
  }

  const r = await TB.book({ startDateTime: slot, firstname: first, lastname: last, dateOfBirth: dob, email: a.email, phone: '+' + cp, note: 'BEGLEITUNG von ' + myFirst }, { source: 'whatsapp', emailTag: 'beg' });
  if (!r.ok) {
    // Nichts angelegt -> Team-Aufgabe mit allen Angaben (intern); Lena sagt ehrlich, dass das Team sich kümmert.
    await teamNote(ctx, 'Begleitung zum Probetraining ' + label + ' konnte NICHT automatisch angelegt werden (' + r.error + '). Bitte manuell als Interessent anlegen und dem Termin hinzufügen: ' + first + ' ' + last + ', geb. ' + dob + ', Handy +' + cp + (a.email ? (', ' + TB.clean(a.email, 120)) : '') + '. Die anmeldende Person hat bestätigt, dass die Begleitung einverstanden ist.', true);
    return ML().ok({ booked: false, teamTask: true, reason: r.error, hinweis: 'Automatisch ging es nicht. Sag, dass das Team ' + first + ' zum Termin einträgt, und melde nicht erneut an.' });
  }
  if (KV.available()) {
    await KV.set(k, '1', TTL);
    if (r.customerId) await KV.set('beg:c:' + r.customerId, JSON.stringify({ by: myFirst, at: Date.now(), slot: slot }), TTL);
  }
  try { if (lf.st && lf.Store) { lf.st.facts.companions = (f.companions || []).concat([first]).slice(-3); await lf.Store.save(lf.st); } } catch (e) {}
  await teamNote(ctx, 'Begleitung zum Probetraining ' + label + ' angemeldet: ' + first + ' ' + last + ' (Interessent in Magicline' + (r.customerNumber ? (', Nr. ' + r.customerNumber) : '') + '). Platzhalter in Magicline ersetzen:' + (r.emailPlaceholder ? ' E-Mail' : '') + (r.addressPlaceholder ? ' Anschrift' : '') + '.', true);
  return ML().ok({ booked: true, label: label, first: first });
}

// Für den Bestätigungs-Dienst: ist diese Magicline-Kunden-Id eine Begleitung? { companion, by, slot }
async function view(customerId) {
  if (!/^[0-9]{1,12}$/.test(String(customerId || ''))) return { ok: false, error: 'bad_customer' };
  const v = KV.available() ? await KV.getJSON('beg:c:' + customerId) : null;
  return v ? { ok: true, companion: true, by: String(v.by || ''), slot: v.slot || null } : { ok: true, companion: false };
}

module.exports = { enabled, dry, bookCompanion, view, mobile, ageOf, existing, key };
