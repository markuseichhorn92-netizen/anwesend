'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0596 Begleitperson per persönlichem Link. Alles gegen Attrappen: nichts in Magicline, keine echte Nachricht.
// Schalter, Signatur, genau EIN Link + EINE Nachricht (WhatsApp nur Fenster/Vorlage, sonst E-Mail), STOP, Pflichtfelder, unter 18, eigene Nummer,
// einmal nutzbar, Ablauf, Termin vorbei/abgesagt, Dublette, Slot „mit Trainer“ belegt → gemeinsamer Trainer, ganz voll → Team-Notiz,
// höchstens eine Erinnerung, Einwilligung WhatsApp nur von der Begleitung selbst, kein Klartext im Log.
const path = require('path'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test'; process.env.LENA_KERN_GEHEIMNIS = 'kerngeheim'; process.env.WA_AUSWEICH = '1';
for (const k of ['WA_BEGLEITUNG', 'WA_BEGLEITUNG_DRY', 'WA_BEGLEITUNG_LINK', 'WA_BEGLEITUNG_LINK_NUR', 'WA_BEGLEITUNG_LINK_SID']) delete process.env[k];
const R = require('./_memredis').create(); inject('lib/store.js', R.store);

const H = 3600e3, D = 86400e3;
const T0 = Math.floor(Date.now() / D) * D + 2 * D + 16 * H;               // übermorgen 16:00 UTC
const iso = (ms) => new Date(ms).toISOString();
let mit = [], ohne = [], bookFail = null; const bookings = [];
inject('lib/connect.js', { wantTrainer: (v) => (v == null || v === '' ? true : !!v),
  getTrialSlots: async (a, b, t) => ({ status: 200, json: { slots: (t ? mit : ohne).map((s) => ({ startDateTime: s })) } }),
  bookTrial: async (d) => { if (bookFail) return bookFail; bookings.push(d); return { ok: true, status: 200, json: { customerId: 900000 + bookings.length, customerNumber: 'T' + bookings.length } }; } });
inject('lib/phoneApi.js', { customerIdFrom: (j) => j && j.customerId, customerNumberFrom: (j) => j && j.customerNumber, fixLocalAsUtc: () => iso(T0 + H) });
let known = []; inject('lib/members.js', { findAllByPhone: async () => known });
const NOTES = [], ALERTS = [], VG = []; let noteFail = false;
inject('lib/inbox.js', { list: async (m) => VG.filter((v) => v.m === m), addVorgang: async (m, o) => { const v = { m, id: 'v' + (VG.length + 1), subject: o.subject, status: 'bearbeitung' }; VG.push(v); return v; },
  addNote: async (m, v, n) => { if (noteFail) return null; NOTES.push(n.text); return {}; }, alertTeam: async () => { ALERTS.push(1); } });
const WA = []; let waOk = true;
inject('lib/whatsapp.js', { hasWhatsApp: true, hasTwilio: true, sendText: async (to, t) => { if (!waOk) return { ok: false }; WA.push({ to, t }); return { ok: true, id: 'x' }; }, twilioSendTemplate: async (to, s, v) => { WA.push({ to, s, v }); return { ok: true }; } });
const lead = { facts: {} };
inject('lib/journeys/store.js', { forPhone: async () => 'lead:1', isLeadId: () => true, load: async () => lead, save: async () => {} });
const CONS = []; let con = { service: false, marketing: false, suppressed: false };
inject('lib/journeys/consent.js', { get: async () => con, grant: async (p, t, m) => { CONS.push({ p, t, m }); return {}; }, textHash: () => 'h' });
let linkFail = false, nr = 0; const LINKS = [], MAILS = [];
const AW = require(path.join(ROOT, 'lib/ausweich.js'));
AW.antwortLink = async (o) => { if (linkFail) return { ok: false }; const id = 'AbCdEfGh' + String(1000 + (++nr)); LINKS.push(o); return { ok: true, id, url: 'https://chat.example/a/' + id }; };
AW.sendMail = async (o) => { MAILS.push(o); return { ok: true, id: 'm' }; };

const L = require(path.join(ROOT, 'lib/journeys/companionLink.js')), KV = require(path.join(ROOT, 'lib/finn/kv.js')), API = require(path.join(ROOT, 'api/begleitung-form.js'));
const Win = require(path.join(ROOT, 'lib/journeys/window.js')), Priv = require(path.join(ROOT, 'lib/privacy.js'));
let pass = true, n = 0; const log0 = console.log, LOGS = [];
console.log = (...a) => { LOGS.push(a.join(' ')); };
const ok = (t, c, x) => { n++; if (!c) { pass = false; log0('FAIL ' + t + (x !== undefined ? ' -- ' + JSON.stringify(x) : '')); } };
function ruf(body, o) {
  o = o || {}; const raw = JSON.stringify(body), zeit = String(o.zeit || Date.now()), sig = crypto.createHmac('sha256', o.geheim || 'kerngeheim').update(zeit + '.' + raw).digest('hex');
  return new Promise((res) => API({ method: 'POST', headers: { 'x-lena-zeit': zeit, 'x-lena-signatur': sig } }, { statusCode: 0, setHeader() {}, end(t) { res({ code: this.statusCode, j: JSON.parse(t) }); } }, raw));
}
let pn = 100; const neuP = () => '49151000' + String(++pn).padStart(5, '0');
const GUT = { vorname: 'Ben', nachname: 'Müller-Lüdenscheidt', handy: '0171 2345678', geburt: '04.05.1990', wer: 'selbst', einverstanden: true, whatsapp: false };
async function link(o) { const p = (o && o.phone) || neuP(); const r = await L.anfordern(Object.assign({ phone: p, email: 'anna@example.org', vorname: 'Anna Beispiel', trialAt: T0, quelle: 'formular' }, o)); return Object.assign({ p }, r); }

(async () => {
  mit = [iso(T0)]; ohne = [iso(T0)];
  // Schalter + Signatur
  ok('aus: 503', (await ruf({ aktion: 'status', id: 'AbCdEfGh1001' })).code === 503);
  ok('aus: kein Link', !(await link()).ok && !LINKS.length);
  process.env.WA_BEGLEITUNG_LINK = 'markus'; process.env.WA_BEGLEITUNG_LINK_NUR = '4915100000001';
  ok('markus: andere Nummer nein', (await link()).grund === 'aus'); ok('markus: ohne Nummer nein', (await link({ phone: '', cid: '7', p: 1 })).grund === 'aus' || !L.fuer(''));
  ok('markus: eigene Nummer ja', L.fuer('0151 00000001'));
  process.env.WA_BEGLEITUNG_LINK = '1';
  ok('falsche Signatur 403', (await ruf({ aktion: 'status', id: 'x' }, { geheim: 'falsch' })).code === 403);
  ok('alte Zeit 403', (await ruf({ aktion: 'status', id: 'x' }, { zeit: Date.now() - 6e5 })).code === 403);

  // Versandweg: Fenster zu, keine Einwilligung → E-Mail; genau eine
  let r = await link(); const p1 = r.p, id1 = r.id;
  ok('E-Mail statt WhatsApp', r.ok && r.weg === 'email' && MAILS.length === 1 && !WA.length, r);
  ok('Mail: Knopf mit /b/-Link, Betreff', MAILS[0].fertig.html.includes('/b/' + id1) && MAILS[0].fertig.text.includes('/b/' + id1) && /Begleitung/.test(MAILS[0].betreff) && !MAILS[0].fertig.html.includes('/a/' + id1));
  ok('Link gilt bis Termin + 1 Tag', LINKS[LINKS.length - 1].gueltigBis === T0 + D && LINKS[LINKS.length - 1].anlass === 'begleitung');
  r = await link({ phone: p1 }); ok('zweites Mal: nichts Neues', r.ok && r.status === 'schon_gesendet' && MAILS.length === 1);
  const z2 = await Promise.all([1, 2, 3].map(() => link({ phone: '4915100077777' }))); ok('gleichzeitig: eine Nachricht', MAILS.length === 2 && z2.filter((x) => x.status === 'gesendet').length === 1);
  const pw = neuP(); await Win.touch(pw); r = await link({ phone: pw }); ok('Fenster offen → WhatsApp', r.weg === 'whatsapp' && WA.length === 1 && WA[0].t.includes('/b/' + r.id) && MAILS.length === 2);
  waOk = false; const pf = neuP(); await Win.touch(pf); r = await link({ phone: pf }); ok('WhatsApp scheitert → E-Mail', r.weg === 'email' && MAILS.length === 3); waOk = true;
  con = { service: true }; r = await link(); ok('Einwilligung ohne Vorlage → E-Mail', r.weg === 'email');
  process.env.WA_BEGLEITUNG_LINK_SID = 'HX' + 'a'.repeat(32); r = await link(); ok('Einwilligung + Vorlage → WhatsApp-Vorlage', r.weg === 'whatsapp_vorlage' && WA[WA.length - 1].v[1] === 'Anna', r);
  con = { service: false }; r = await link(); ok('Vorlage ohne Einwilligung → E-Mail', r.weg === 'email'); delete process.env.WA_BEGLEITUNG_LINK_SID;
  con = { suppressed: true }; let m0 = MAILS.length; r = await link(); ok('STOP → nichts', r.grund === 'stop' && MAILS.length === m0); con = { service: false };
  const pk = neuP(); r = await link({ phone: pk, email: 'info+wa-1@fit-inn-trier.de' }); ok('Platzhalter-Mail ist kein Weg', r.grund === 'kein_weg' && MAILS.length === m0);
  r = await link({ phone: pk }); ok('danach mit echter Mail möglich', r.ok && r.weg === 'email');
  r = await link({ trialAt: Date.now() - H }); ok('Termin vorbei → kein Link', r.grund === 'ohne_termin');
  linkFail = true; r = await link(); ok('Chat-Dienst weg → nichts gesendet', r.grund === 'link_fehlt'); linkFail = false;
  r = await link({ phone: '', cid: '5001' }); ok('nur Kunden-Id + Mail', r.ok && r.weg === 'email');
  // Website-Chat: Telefon ist freiwillig → nur die E-Mail bekannt (der Link kam hier zuerst nicht an)
  m0 = MAILS.length; r = await link({ phone: '', email: 'Nur.Mail@example.org' }); ok('nur E-Mail → Link per E-Mail', r.ok && r.weg === 'email' && MAILS.length === m0 + 1, r); const idMail = r.id;
  r = await link({ phone: '', email: 'nur.mail@example.org' }); ok('gleiche E-Mail, gleicher Termin → kein zweiter Link', r.ok && r.status === 'schon_gesendet' && MAILS.length === m0 + 1);
  r = await link({ phone: '', email: '' }); ok('weder Nummer noch E-Mail → kein Link', r.grund === 'ohne_person');
  ok('E-Mail nie im Klartext als Schlüssel', !/@/.test(L.schluessel({ email: 'nur.mail@example.org', trialAt: T0 })) && L.schluessel({ email: 'nur.mail@example.org', trialAt: T0 }).length > 20);

  // Seite: Zuordnung + Prüfung
  ok('status offen', (await ruf({ aktion: 'status', id: id1 })).j.ok === true);
  ok('unbekannt', (await ruf({ aktion: 'status', id: 'Nichtda12345' })).j.grund === 'unbekannt');
  await KV.set('aw:k:Vorab1234567', { kind: 'vorab', bis: T0 + D, trialAt: T0 }); ok('Vorab-Link öffnet Begleit-Seite nicht', (await ruf({ aktion: 'status', id: 'Vorab1234567' })).j.grund === 'unbekannt');
  const sp = (id, x) => ruf({ aktion: 'speichern', id, daten: Object.assign({}, GUT, x) }).then((y) => y.j);
  r = await ruf({ aktion: 'speichern', id: id1, daten: {} }); ok('leer → alle Felder', r.j.grund === 'felder' && ['vorname', 'nachname', 'handy', 'geburt', 'wer', 'einverstanden'].every((k) => r.j.felder[k]), r.j);
  ok('ohne Einverständnis', (await sp(id1, { einverstanden: false })).felder.einverstanden); ok('Festnetz', (await sp(id1, { handy: '0651 308524' })).felder.handy);
  ok('Nummer der einladenden Person', /einl/.test((await sp(id1, { handy: '+' + p1 })).felder.handy)); ok('31.02.', (await sp(id1, { geburt: '31.02.1990' })).felder.geburt);
  const j = new Date(); const u18 = '01.01.' + (j.getFullYear() - 16); ok('unter 18', (await sp(id1, { geburt: u18 })).grund === 'unter18');
  ok('Markup im Namen', (await sp(id1, { vorname: '<b>Ben' })).felder.vorname); ok('bis hier nichts angelegt, Link offen', !bookings.length && (await L.status(id1)).ok);

  // Anmeldung: Zeit „mit Trainer“ durch die erste Buchung belegt → gleiche Zeit, gemeinsamer Trainer
  mit = [iso(T0 + H)];
  r = await sp(id1, { whatsapp: true }); ok('angemeldet', r.ok && r.status === 'angemeldet' && r.vorname === 'Ben', r);
  ok('exakt dieselbe Uhrzeit, ohne eigenen Trainer', bookings.length === 1 && bookings[0].startDateTime === iso(T0) && bookings[0].trainerRequired === false);
  ok('Notiz Magicline', /BEGLEITUNG von Anna/.test(bookings[0].note) && /Link/.test(bookings[0].note), bookings[0].note);
  ok('Team-Notiz', NOTES.some((t) => /angemeldet: Ben/.test(t) && /trainieren zusammen/.test(t) && /selbst/.test(t)));
  ok('WhatsApp-Einwilligung der Begleitung', CONS.length === 1 && CONS[0].p === '491712345678' && CONS[0].t[0] === 'service');
  ok('an die Begleitung nichts gesendet', !WA.some((x) => String(x.to).includes('491712345678')));
  ok('einmal nutzbar', (await sp(id1, { vorname: 'Cara', handy: '0171 9999999' })).grund === 'benutzt' && bookings.length === 1); ok('Status benutzt', (await L.status(id1)).grund === 'benutzt');
  ok('neu anfordern nach Nutzung: kein Link', (await link({ phone: p1 })).status === 'schon_genutzt');

  // Doppelklick, Dublette, andere trägt ein
  let l2 = await link(); const dd = await Promise.all([sp(l2.id, { vorname: 'Dora', handy: '0171 1111111' }), sp(l2.id, { vorname: 'Dora', handy: '0171 1111111' })]);
  ok('Doppelklick: eine Buchung', bookings.length === 2 && dd.filter((x) => x.ok).length === 1, dd);
  l2 = await link(); r = await sp(l2.id, { vorname: 'dora', handy: '+49 171 1111111' }); ok('schon angemeldet → nie doppelt', r.ok && bookings.length === 2);
  l2 = await link(); r = await sp(l2.id, { vorname: 'Emil', handy: '0171 2222222', wer: 'andere', whatsapp: true }); ok('einladende Person trägt ein: keine WhatsApp-Einwilligung', r.ok && CONS.length === 1 && NOTES.some((t) => /von der einladenden Person/.test(t)));
  known = [{ id: 4711, firstName: 'Fay', lastName: GUT.nachname }]; l2 = await link(); r = await sp(l2.id, { vorname: 'Fay', handy: '0171 3333333' });
  ok('in Magicline vorhanden → Team', r.ok && r.status === 'team' && bookings.length === 3 && ALERTS.length > 0); known = [];

  // Slot ganz voll / Magicline-Fehler → Team-Notiz, nie falsches Versprechen
  mit = [iso(T0 + H)]; ohne = [iso(T0 + H)]; l2 = await link(); r = await sp(l2.id, { vorname: 'Gero', handy: '0171 4444444' });
  ok('voll → Team-Notiz, keine andere Uhrzeit', r.ok && r.status === 'team' && bookings.length === 3 && NOTES.some((t) => /NICHT automatisch/.test(t) && /Gero/.test(t)));
  r = await sp(idMail, { vorname: 'Ida', nachname: 'Beispiel', handy: '0171 7654321' }); ok('Gast nur mit E-Mail: Vorgang läuft unter der Begleitung', r.ok && r.status === 'team' && VG.some((v) => v.m === 'wa491717654321' && /eingeladen von Anna/.test(v.subject)) && NOTES.some((t) => /NICHT automatisch/.test(t) && /Ida/.test(t)) && !VG.some((v) => v.m === 'ptc'), [r, VG.map((v) => v.m)]);
  noteFail = true; l2 = await link(); r = await sp(l2.id, { vorname: 'Hugo', handy: '0171 5555555' }); ok('Notiz nicht speicherbar → Fehler, Link bleibt offen', !r.ok && r.grund === 'fehler' && (await L.status(l2.id)).ok); noteFail = false;
  mit = [iso(T0)]; ohne = [iso(T0)];

  // Ablauf, vorbei, abgesagt, Test-Link
  const setze = async (id, x) => KV.set('aw:k:' + id, Object.assign(await KV.getJSON('aw:k:' + id), x));
  l2 = await link(); await setze(l2.id, { trialAt: Date.now() - H, bis: Date.now() + D }); ok('Termin vorbei', (await L.status(l2.id)).grund === 'vorbei');
  await setze(l2.id, { bis: Date.now() - 1 }); ok('abgelaufen', (await sp(l2.id)).grund === 'abgelaufen');
  l2 = await link(); lead.facts = { trialAt: T0, trialCancelledAt: 1 }; ok('abgesagt', (await L.status(l2.id)).grund === 'abgesagt'); lead.facts = { trialAt: T0 }; ok('Termin gleich → offen', (await L.status(l2.id)).ok); lead.facts = {};
  ok('Test nur eigene Nummer', (await link({ test: true })).grund === 'test_nummer');
  l2 = await link({ phone: '4915100000001', test: true }); const b0 = bookings.length; r = await sp(l2.id, { vorname: 'Test', handy: '0171 6666666' }); ok('Test-Link: Trockenlauf', r.ok && r.test && bookings.length === b0 && CONS.length === 1);

  // Erinnerung: höchstens einmal, nie sofort, nie nachts, nie nach Eintrag/STOP
  await KV.del('begl:offen'); const tag = (h) => { const t = Math.floor((T0 - D) / D) * D + h * H; return t; };
  const jetzt = tag(11); l2 = await link(); const bk = L.schluessel({ phone: l2.p, trialAt: T0 }); m0 = MAILS.length;
  r = await L.erinnern({ jetzt }); ok('frisch: keine Erinnerung', r.gesendet === 0 || jetzt - Date.now() >= 20 * H, r);
  await KV.del('begl:er:' + bk); await KV.zadd('begl:offen', T0, bk); await KV.set('begl:b:' + bk, Object.assign(await KV.getJSON('begl:b:' + bk), { at: jetzt - 21 * H })); m0 = MAILS.length;
  ok('nachts keine', (await L.erinnern({ jetzt: tag(2) })).ruhezeit && MAILS.length === m0); ok('Trockenlauf zählt nur', (await L.erinnern({ jetzt, trocken: true })).gesendet === 1 && MAILS.length === m0);
  r = await L.erinnern({ jetzt }); ok('eine Erinnerung', r.gesendet === 1 && MAILS.length === m0 + 1 && /nicht noch einmal/.test(MAILS[m0].fertig.text), r);
  await KV.zadd('begl:offen', T0, bk); await L.erinnern({ jetzt }); ok('nie eine zweite', MAILS.length === m0 + 1);
  l2 = await link(); const bk2 = L.schluessel({ phone: l2.p, trialAt: T0 }); await sp(l2.id, { vorname: 'Ida', handy: '0171 7777777' }); await KV.zadd('begl:offen', T0, bk2); m0 = MAILS.length; await L.erinnern({ jetzt: jetzt + H }); ok('eingetragen → keine Erinnerung', MAILS.length === m0);

  // Drosselung, Texte, Log
  l2 = await link(); let z = null; for (let i = 0; i < 32; i++) z = await ruf({ aktion: 'status', id: l2.id }); ok('Drosselung', z.j.grund === 'zu_oft');
  ok('Nachweistext = Seitentext', Priv.DEFINITIONS ? Priv.DEFINITIONS.begleitung_link.text === L.TEXTE.selbst : true);
  ok('Vorlage nur Entwurf mit 3 Platzhaltern', [1, 2, 3].every((i) => L.VORLAGE.body.includes('{{' + i + '}}')) && !/^\{\{|\}\}$/.test(L.VORLAGE.body));
  ok('kein Klartext im Log', !LOGS.some((t) => /Ben|Müller|Anna|49151|49171|example\.org|\/b\//.test(t)), LOGS.find((t) => /Ben|Müller|Anna|49151|49171|example\.org|\/b\//.test(t)));
  for (const [t, w] of [['ich bringe meine Freundin mit', 1], ['kann ich jemanden mitbringen?', 1], ['Begleitung', 1], ['wir kommen zu zweit', 1], ['mein Mann möchte auch mitkommen', 1], ['ich bringe niemanden mit', 0], ['muss ich etwas mitbringen?', 0], ['Ein Freund hat euch empfohlen', 0], ['ich bringe mein Handtuch mit', 0]]) ok('Satz: ' + t, L.willBegleitung(t) === !!w);
  log0('begleitung-link-a0596: ' + n + ' Prüfungen ' + (pass ? '✓' : 'FEHLER')); process.exit(pass ? 0 : 1);
})().catch((e) => { log0(e); process.exit(1); });
