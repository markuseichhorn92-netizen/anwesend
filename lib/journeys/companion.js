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
    const g = await Inbox.addNote(ctx.inboxId, ctx.vorgangId, { author: 'Lena', text: text });
    if (g === null) return false;   // Vorgang nicht gefunden – nichts gespeichert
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

  const r = await anmelden({ ctx: ctx, first: first, last: last, phone: cp, dob: dob, email: a.email, slot: slot, byFirst: myFirst, dry: dry(), source: 'whatsapp' });
  if (r.duplicate && r.existing) return ML().ok({ booked: false, duplicate: true, existing: true, hinweis: first + ' ist schon im System. Das Team trägt sie/ihn zum Termin ein – nicht erneut anlegen.' });
  if (r.duplicate) return ML().ok({ booked: false, duplicate: true, hinweis: first + ' ist schon angemeldet – nichts doppelt anlegen.' });
  if (r.dry) return ML().ok({ booked: true, dry: true, label: label, first: first, hinweis: 'Trockenlauf – es wurde nichts angelegt.' });
  // Nichts angelegt -> Team-Aufgabe mit allen Angaben (intern); Lena sagt ehrlich, dass das Team sich kümmert.
  if (!r.booked) return ML().ok({ booked: false, teamTask: true, reason: r.reason, hinweis: 'Automatisch ging es nicht. Sag, dass das Team ' + first + ' zum Termin einträgt, und melde nicht erneut an.' });
  try { if (lf.st && lf.Store) { lf.st.facts.companions = (f.companions || []).concat([first]).slice(-3); await lf.Store.save(lf.st); } } catch (e) {}
  return ML().ok({ booked: true, label: label, first: first });
}

/**
 * Gemeinsamer Kern (A-0382 Chat, A-0596 persönlicher Link). Eingaben sind schon geprüft (18+, eigene Nummer, Einverständnis).
 * o: { ctx:{inboxId,vorgangId}, first, last, phone (kanonisch), dob (ISO), email?, slot (ISO), byFirst, dry, source:'whatsapp'|'link', zusatz? }
 * → { booked } | { dry } | { duplicate, existing?, noted } | { booked:false, teamTask:true, reason, noted }
 * noted = die Team-Notiz ist wirklich gespeichert (sonst darf niemand „das Team kümmert sich“ versprechen).
 */
async function anmelden(o) {
  const first = o.first, last = o.last, cp = o.phone, slot = o.slot, label = TB.label(slot);
  const zusatz = o.zusatz ? (' ' + o.zusatz) : '';
  // Dubletten: schon angemeldet (Merkschlüssel) oder schon in Magicline (Name + Nummer).
  const k = key(cp, first + last);
  if (KV.available() && await KV.get(k)) return { booked: false, duplicate: true, noted: true };
  const ex = await existing(cp, first, last);
  if (ex.dup) {
    const noted = await teamNote(o.ctx, 'Begleitung zum Probetraining ' + label + ': ' + first + ' ' + last + ' ist in Magicline schon vorhanden (Kunden-Id ' + ex.customerId + ') – bitte dort dem Termin hinzufügen. Nichts neu angelegt.' + zusatz, true);
    return { booked: false, duplicate: true, existing: true, noted: noted };
  }
  if (o.dry) {
    const noted = await teamNote(o.ctx, 'TROCKENLAUF Begleitung: ' + first + ' ' + last + ' wäre zu ' + label + ' angemeldet worden (nichts angelegt).' + zusatz, false);
    return { booked: true, dry: true, noted: noted };
  }

  // A-0596 Befund 22.12.2026: Sobald das eigene Probetraining gebucht ist, bietet Magicline dieselbe Zeit „mit Trainer“ nicht mehr an
  // (der Trainer ist mit dieser Buchung belegt), „ohne eigenen Trainer“ aber schon. Die Begleitung kommt zum selben Trainer dazu:
  // erst mit eigenem Trainer versuchen, bei „voll“ dieselbe Zeit ohne eigenen Trainer. exact = nie eine andere Uhrzeit.
  const person = { startDateTime: slot, firstname: first, lastname: last, dateOfBirth: o.dob, email: o.email, phone: '+' + cp, note: 'BEGLEITUNG von ' + o.byFirst };
  const opts = { source: o.source || 'whatsapp', emailTag: 'beg', exact: true };
  let r = await TB.book(person, opts), gemeinsam = false;
  if (!r.ok && r.error === 'slot_unavailable') {
    r = await TB.book(Object.assign({}, person, { trainerRequired: false, note: person.note + ' (gemeinsamer Trainer)' }), opts);
    gemeinsam = !!r.ok;
  }
  if (!r.ok) {
    const noted = await teamNote(o.ctx, 'Begleitung zum Probetraining ' + label + ' konnte NICHT automatisch angelegt werden (' + r.error + '). Bitte manuell als Interessent anlegen und dem Termin hinzufügen: ' + first + ' ' + last + ', geb. ' + o.dob + ', Handy +' + cp + (o.email ? (', ' + TB.clean(o.email, 120)) : '') + '. ' + (o.einverstanden || 'Die anmeldende Person hat bestätigt, dass die Begleitung einverstanden ist.') + zusatz, true);
    return { booked: false, teamTask: true, reason: r.error, noted: noted };
  }
  if (KV.available()) {
    await KV.set(k, '1', TTL);
    if (r.customerId) await KV.set('beg:c:' + r.customerId, JSON.stringify({ by: o.byFirst, at: Date.now(), slot: slot }), TTL);
  }
  const noted = await teamNote(o.ctx, 'Begleitung zum Probetraining ' + label + ' angemeldet: ' + first + ' ' + last + ' (Interessent in Magicline' + (r.customerNumber ? (', Nr. ' + r.customerNumber) : '') + '). Platzhalter in Magicline ersetzen:'
    + (r.emailPlaceholder ? ' E-Mail' : '') + (r.addressPlaceholder ? ' Anschrift' : '') + '.'
    + (gemeinsam ? ' In Magicline steht „ohne Trainer“, weil der Trainer dieser Zeit schon mit der ersten Person verplant ist – beide trainieren zusammen.' : '') + zusatz, true);
  return { booked: true, noted: noted, customerId: r.customerId || null, gemeinsam: gemeinsam };
}

// Für den Bestätigungs-Dienst: ist diese Magicline-Kunden-Id eine Begleitung? { companion, by, slot }
async function view(customerId) {
  if (!/^[0-9]{1,12}$/.test(String(customerId || ''))) return { ok: false, error: 'bad_customer' };
  const v = KV.available() ? await KV.getJSON('beg:c:' + customerId) : null;
  return v ? { ok: true, companion: true, by: String(v.by || ''), slot: v.slot || null } : { ok: true, companion: false };
}

module.exports = { enabled, dry, bookCompanion, anmelden, teamNote, view, mobile, ageOf, existing, key };
