'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0382: Begleitperson zum Probetraining. Alles gegen Attrappen – es wird NICHTS in Magicline angelegt.
// Geprüft: Schalter, Pflichtangaben, Mindestalter 18, eigene Nummer, Einverständnis, Dubletten (Merkschlüssel +
// Magicline Name+Nummer), Trockenlauf, Buchung im selben Termin, Fehlerfall -> Team-Aufgabe, Werkzeug-Weg mit
// Bestätigung, Prompt/Agenten-Sichtbarkeit, Lesesicht für den Bestätigungs-Dienst, Wissen.
const path = require('path'); const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.WA_BEGLEITUNG; delete process.env.WA_BEGLEITUNG_DRY;
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const R = require('./_memredis').create();
inject('lib/store.js', R.store);

const DAY = 86400000;
const SLOT = new Date(Math.floor(Date.now() / DAY) * DAY + 2 * DAY + 16 * 3600000).toISOString();
const bookings = []; let bookFail = null;
inject('lib/connect.js', {
  wantTrainer: () => true,
  getTrialSlots: async () => ({ status: 200, json: { slots: [{ startDateTime: SLOT }] } }),
  bookTrial: async (d) => {
    if (bookFail) return bookFail;
    bookings.push(d);
    return { ok: true, status: 200, json: { customerId: 900000 + bookings.length, customerNumber: 'T' + bookings.length } };
  },
});
inject('lib/phoneApi.js', { customerIdFrom: (j) => j && j.customerId, customerNumberFrom: (j) => j && j.customerNumber, fixLocalAsUtc: () => null, rememberLead: async () => {} });
let known = [];
inject('lib/members.js', { findAllByPhone: async () => known });
const notes = [], alerts = [];
inject('lib/inbox.js', { addNote: async (m, id, note) => { notes.push(note.text); }, alertTeam: async () => { alerts.push(1); } });
inject('lib/leadflow.js', { getLeadByPhone: async () => ({ name: 'Anna Beispiel' }) });
const facts = { trialAt: Date.parse(SLOT) };
inject('lib/journeys/store.js', { forPhone: async () => 'lead:1', isLeadId: () => true, load: async () => ({ facts: facts }), save: async () => {} });

const C = require(path.join(ROOT, 'lib/journeys/companion.js'));
const Tools = require(path.join(ROOT, 'lib/finn/tools.js'));
const ctx = { actor: { kind: 'lead', id: 'wa4915112345678' }, channel: 'whatsapp', agent: 'lead', securityScope: 'member', phone: '4915112345678', vorgangId: '7', inboxId: 'wa:4915112345678' };
const good = { firstname: 'Ben', lastname: 'Muster', phone: '0171 2345678', dateOfBirth: '04.05.1990', agreed: true };
const err = (r) => (r && r.error) || null;

(async () => {
  // 1) Schalter: ohne WA_BEGLEITUNG ist das Werkzeug unsichtbar und nicht ausführbar
  ok(!C.enabled(), 'Standard aus');
  let names = (await Tools.toolsFor(ctx)).map((t) => t.name);
  ok(names.indexOf('book_trial') >= 0 && names.indexOf('book_companion') < 0, 'ohne Schalter kein book_companion');
  let r = await Tools.execute(ctx, 'book_companion', good, { confirmed: true });
  ok(!r.ok, 'ohne Schalter nicht ausführbar');
  process.env.WA_BEGLEITUNG = '1';
  names = (await Tools.toolsFor(ctx)).map((t) => t.name);
  ok(names.indexOf('book_companion') >= 0, 'mit Schalter sichtbar');
  ok((await Tools.toolsFor(Object.assign({}, ctx, { channel: 'public' }))).map((t) => t.name).indexOf('book_companion') < 0, 'nicht auf der Website');
  ok((await Tools.toolsFor(Object.assign({}, ctx, { actor: { kind: 'member', id: '1' }, agent: 'member' }))).map((t) => t.name).indexOf('book_companion') < 0, 'nicht für Mitglieder');

  // 2) Pflichtangaben, Alter, Nummer, Einverständnis
  r = await C.bookCompanion(ctx, Object.assign({}, good, { agreed: false })); ok(err(r) === 'invalid' && /einverstanden/i.test(r.detail), 'ohne Einverständnis nein');
  r = await C.bookCompanion(ctx, Object.assign({}, good, { phone: '' })); ok(err(r) === 'invalid' && /Handynummer/.test(r.detail), 'ohne Nummer nein');
  r = await C.bookCompanion(ctx, Object.assign({}, good, { phone: '0651 308524' })); ok(err(r) === 'invalid', 'Festnetz ist keine Handynummer');
  r = await C.bookCompanion(ctx, Object.assign({}, good, { phone: '0151 12345678' })); ok(err(r) === 'invalid' && /eigene/.test(r.detail), 'Nummer des Anmeldenden abgelehnt');
  r = await C.bookCompanion(ctx, Object.assign({}, good, { dateOfBirth: '' })); ok(err(r) === 'invalid' && /Geburtsdatum/.test(r.detail), 'ohne Geburtsdatum nein');
  const young = new Date(); young.setUTCFullYear(young.getUTCFullYear() - 17);
  r = await C.bookCompanion(ctx, Object.assign({}, good, { dateOfBirth: young.getUTCDate() + '.' + (young.getUTCMonth() + 1) + '.' + young.getUTCFullYear() })); ok(err(r) === 'underage', '17 Jahre = nein');
  const adult = new Date(); adult.setUTCFullYear(adult.getUTCFullYear() - 18); adult.setUTCDate(adult.getUTCDate() - 1);
  ok(C.ageOf(adult.toISOString().slice(0, 10)) === 18, '18 Jahre + 1 Tag zählt');
  ok(bookings.length === 0 && notes.length === 0, 'bis hier nichts angelegt, keine Notiz');

  // 3) kein eigenes Probetraining -> nein
  delete facts.trialAt; r = await C.bookCompanion(ctx, good); ok(err(r) === 'no_trial', 'ohne eigenes Probetraining nein'); facts.trialAt = Date.parse(SLOT);

  // 4) Trockenlauf: nichts angelegt, aber Notiz
  process.env.WA_BEGLEITUNG_DRY = '1';
  r = await C.bookCompanion(ctx, good); ok(r.ok && r.data.dry && bookings.length === 0, 'Trockenlauf legt nichts an');
  ok(notes.some((t) => /TROCKENLAUF/.test(t)), 'Trockenlauf-Notiz'); delete process.env.WA_BEGLEITUNG_DRY;

  // 5) Magicline kennt Name+Nummer schon -> nicht anlegen, Team-Aufgabe
  known = [{ id: 4711, firstName: 'Ben', lastName: 'Muster' }];
  r = await C.bookCompanion(ctx, good); ok(r.ok && r.data.duplicate && r.data.existing && bookings.length === 0, 'vorhandene Person nicht doppelt');
  ok(notes.some((t) => /schon vorhanden/.test(t)) && alerts.length > 0, 'Team bekommt Aufgabe');
  // geteilte Nummer, anderer Name -> normale Anmeldung
  known = [{ id: 9, firstName: 'Clara', lastName: 'Muster' }];

  // 6) Buchung im selben Termin, Platzhalter, Notiz, Merkschlüssel
  r = await C.bookCompanion(ctx, good);
  ok(r.ok && r.data.booked && !r.data.dry, 'angemeldet');
  ok(bookings.length === 1 && bookings[0].startDateTime === SLOT, 'gleicher Termin wie das eigene Probetraining');
  ok(/^\+49171/.test(bookings[0].leadCustomer ? bookings[0].leadCustomer.phone : bookings[0].phone), 'eigene Nummer der Begleitung');
  ok(/BEGLEITUNG von Anna/.test(bookings[0].note), 'Magicline-Notiz nennt die anmeldende Person: ' + bookings[0].note);
  ok(/beg-/.test(bookings[0].email), 'E-Mail-Platzhalter erkennbar');
  ok(notes.some((t) => /angemeldet: Ben Muster/.test(t) && /Platzhalter/.test(t)), 'Team-Notiz mit Platzhalter-Hinweis');
  const v = await C.view('900001'); ok(v.ok && v.companion && v.by === 'Anna' && v.slot === SLOT, 'Lesesicht: Begleitung von Anna');
  ok(JSON.stringify(v).indexOf('4917') < 0, 'Lesesicht ohne Nummer');
  ok((await C.view('123')).companion === false, 'fremde Id ist keine Begleitung');
  ok((await C.view('abc')).ok === false, 'ungültige Id');

  // 7) zweites Mal: Dublette per Merkschlüssel
  r = await C.bookCompanion(ctx, good); ok(r.ok && r.data.duplicate && bookings.length === 1, 'nie zweimal anlegen');
  r = await C.bookCompanion(ctx, Object.assign({}, good, { firstname: 'ben', lastname: 'MUSTER' })); ok(r.data.duplicate && bookings.length === 1, 'Schreibweise egal');

  // 8) Magicline-Fehler -> nichts angelegt, Team-Aufgabe
  bookFail = { ok: false, status: 500, json: null, text: 'kaputt' };
  r = await C.bookCompanion(ctx, Object.assign({}, good, { firstname: 'Dora', phone: '0160 9876543' }));
  ok(r.ok && r.data.booked === false && r.data.teamTask, 'Fehler -> Team-Aufgabe statt Anlage');
  ok(notes.some((t) => /NICHT automatisch/.test(t) && /Dora Muster/.test(t)), 'Aufgabe nennt Daten fürs Team');
  bookFail = { ok: false, status: 400, json: { code: 'TRIALSESSION_ALREADY_BOOKED' }, text: 'already booked a trial' };
  r = await C.bookCompanion(ctx, Object.assign({}, good, { firstname: 'Emil', phone: '0160 1112223' }));
  ok(r.data.teamTask && r.data.reason === 'already_booked', 'bereits gebucht -> Team'); bookFail = null;

  // 9) Werkzeug-Weg: MEDIUM braucht Bestätigung, Vorschau nennt, wer angemeldet hat
  r = await Tools.execute(ctx, 'book_companion', Object.assign({}, good, { firstname: 'Finn', phone: '0152 5550001' }), {});
  ok(r.needsConfirm && /Finn Muster/.test(r.preview) && /dass du/.test(r.preview), 'Vorschau vor Ausführung: ' + r.preview);
  const before = bookings.length;
  r = await Tools.execute(ctx, 'book_companion', Object.assign({}, good, { firstname: 'Finn', phone: '0152 5550001' }), { confirmed: true });
  ok(r.ok && r.data.booked && bookings.length === before + 1, 'nach Bestätigung angelegt');
  r = await Tools.execute(ctx, 'book_companion', { firstname: 'X' }, { confirmed: true }); ok(!r.ok, 'Schema verlangt alle Pflichtfelder');

  // 10) Prompt + Agent + Wissen
  const Agents = require(path.join(ROOT, 'lib/finn/agents.js'));
  ok(Agents.get('lead').tools.indexOf('book_companion') >= 0, 'Lead-Agent kennt das Werkzeug');
  const RT = require(path.join(ROOT, 'lib/finn/runtime.js'));
  const flat = (x) => (Array.isArray(x) ? x.map((s) => s.text || s).join('\n') : String(x));
  const sys = flat(await RT.buildSystem(ctx, Agents.get('lead'), 'Hi'));
  ok(/jemanden mitbringen/.test(sys) && /Ja, jemand kommt mit/.test(sys) && /einverstanden/.test(sys) && /18/.test(sys), 'Prompt: Frage, Knöpfe, Einverständnis, 18');
  delete process.env.WA_BEGLEITUNG;
  ok(!/Ja, jemand kommt mit/.test(flat(await RT.buildSystem(ctx, Agents.get('lead'), 'Hi'))), 'Schalter aus: kein Prompt-Absatz');
  const K = require(path.join(ROOT, 'lib/finn/knowledge.js'));
  const hits = await K.search('Kann ich jemanden zum Probetraining mitbringen?');
  ok(JSON.stringify(hits).indexOf('mitbringen') >= 0, 'Wissen: Begleitung erlaubt (auch bei Schalter aus)');

  console.log('wa-begleitung: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
