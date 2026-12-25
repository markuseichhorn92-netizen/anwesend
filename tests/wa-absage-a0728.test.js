'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0728: Lena sagt Termine auf Wunsch ab (Schalter WA_ABSAGE). Magicline ist eine Attrappe, das Modell geskriptet, kein Netz.
process.env.FINN_AGENTS = '1';
['MAGICLINE_MODE', 'WA_PLAENE', 'WA_UEBERLENA', 'WA_WAHRHEIT', 'WA_TERMIN_PRUEFUNG', 'WA_ECHTE_KI', 'WA_ABSAGE_MIN_STUNDEN'].forEach((k) => { delete process.env[k]; });
const assert = require('assert'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);

const TEL = '4915112345678', FREMD = '4915187654321', ICH = '1212753500';
const tag = (n, hhmm) => { const d = new Date(Date.now() + n * 86400000).toISOString().slice(0, 10); return d + 'T' + hhmm + ':00' + (new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(new Date(d + 'T12:00:00Z')).find((x) => x.type === 'timeZoneName').value.slice(3) || '+00:00'); };
let B = {}, K = {}, geloescht = [], delStatus = 200, detailAus = false, listeAus = false;
const ml = async (m, p) => {
  let x = /^\/appointments\/booking\?customerId=(\d+)$/.exec(p);
  if (m === 'GET' && x) return listeAus ? { status: 500, json: null } : { status: 200, json: Object.values(B).filter((b) => String(b.customerId) === x[1] && Math.abs(Date.parse(b.startDateTime) - Date.now()) < 14 * 86400000).map((b) => { const c = Object.assign({}, b); delete c.customerId; return c; }) };
  x = /^\/appointments\/booking\/(\d+)$/.exec(p);
  if (m === 'GET' && x) return detailAus ? { status: 503, json: null } : B[x[1]] ? { status: 200, json: Object.assign({}, B[x[1]]) } : { status: 404, json: null };
  if (m === 'DELETE' && x) { geloescht.push(x[1]); if (delStatus === 200) B[x[1]].bookingStatus = 'CANCELED'; return { status: delStatus, json: null }; }
  throw new Error('UNERWARTET ' + m + ' ' + p);
};
inject('lib/members.js', { ml, rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async (id) => K[String(id)] || null });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const team = [];
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (...a) => { team.push(a); return {}; }, reply: async () => ({}), get: async () => null, setMeta: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: (o && o.buttons) || null }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }), has: async () => false });
global.fetch = async () => { throw new Error('NETZ VERBOTEN'); };
const AI = require('../lib/ai'); AI.hasAI = true;
let script = []; const calls = [];
AI.messagesRaw = async (o) => { calls.push(o); return script.shift() || { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] }; };
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });
const tool = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input: input || {} }] });

const A = require('../lib/waAbsage'), ME = require('../lib/mlEvents'), KV = require('../lib/finn/kv'), WAC = require('../lib/waContext');
const Tools = require('../lib/finn/tools'), Channels = require('../lib/finn/channels'), Agent = require('../lib/waAgent'), U = require('../lib/finn/util');
let n = 0; const ok = (c, m) => { assert(c, m); n++; }; const eq = (a, b, m) => { assert.strictEqual(a, b, m + ' (ist: ' + JSON.stringify(a) + ')'); n++; };
const buchung = async (id, cid, title, start, o) => { B[id] = { bookingId: +id, customerId: +cid, title, startDateTime: start, endDateTime: start, bookingStatus: 'BOOKED', category: o && o.trial ? 'trial' : 'x', instructors: [] }; if (!(o && o.ohneFeed)) await ME.upsertAppointment({ bookingId: id, title, start, customerId: cid, category: B[id].category }); };
let vid = 0;
async function neu(stufe) {
  for (const id of Object.keys(B)) await ME.removeAppointment(id);
  B = {}; geloescht = []; delStatus = 200; detailAus = listeAus = false; script = []; calls.length = sent.length = team.length = 0; vid++; verlauf = [];
  K = { [ICH]: { id: ICH, firstName: 'Test', phonePrivateMobile: '+' + TEL }, 77: { id: 77, firstName: 'Max', phonePrivateMobile: '0151 12345678' }, 88: { id: 88, firstName: 'Fremd', phonePrivateMobile: '+' + FREMD } };
  process.env.WA_ABSAGE = stufe || 'markus'; process.env.WA_ABSAGE_NUR = TEL;
  await WAC.save(ICH, { open: null, parked: null, recent: [] });
  for (const k of ['member:' + ICH, 'lead:wa' + TEL, 'lead:wa' + FREMD]) await KV.del('finnrl:turn:' + k + ':whatsapp');   // Tempolimit je Fall neu
}
const wa = (text, o) => Channels.whatsapp(Object.assign({ memberId: ICH, vorgang: { id: 'V' + vid }, text, phone: TEL, history: [] }, o || {}));
let verlauf = [];
async function ein(text, payload) {   // ganzer Weg wie im Webhook
  const ab = sent.length;
  await require('../lib/waAssistant').handleInbound({ req: { headers: { host: 'x.test' } }, memberId: ICH, member: K[ICH], vorgang: { id: 'V' + vid, messages: verlauf.slice() }, phone: TEL, msg: { from: TEL, text, id: 'm' + Math.random(), payload: payload || '' } });
  verlauf.push({ from: 'member', text, at: Date.now() }); sent.slice(ab).forEach((s) => verlauf.push({ from: 'team', author: 'Lena', text: s.text, at: Date.now() }));
  return sent.slice(ab);
}

(async () => {
  // 1 Schalter
  const cx = (o) => Object.assign({ actor: { kind: 'member', id: ICH }, channel: 'whatsapp', phone: TEL }, o || {});
  await neu('0'); ok(!A.on(cx()), '1a aus'); delete process.env.WA_ABSAGE; ok(!A.on(cx()), '1b Standard aus');
  process.env.WA_ABSAGE = 'markus'; ok(A.on(cx()) && A.on(cx({ phone: '0151 12345678' })), '1c nur Markus');
  ok(!A.on(cx({ phone: FREMD })) && !A.on(cx({ phone: null })) && !A.on(cx({ channel: 'web' })) && !A.on(cx({ actor: { kind: 'team', id: 'x' } })), '1d andere Nummer, ohne Nummer, Website, Team: aus');
  process.env.WA_ABSAGE_NUR = ''; ok(!A.on(cx()), '1e leere Liste: niemand'); process.env.WA_ABSAGE = '1'; ok(A.on(cx({ phone: FREMD })), '1f alle');

  // 2 Wunsch
  ['Muss den Termin stornieren', 'Bitte sag meinen Termin am Montag ab', 'Ich möchte das Probetraining absagen', 'Termin absagen'].forEach((t) => ok(A.wunsch(t), '2 ja: ' + t));
  ['Ich will meinen Vertrag stornieren', 'Kurs absagen', 'Sag mir, ab wann ein Termin frei ist', 'Ist mein Termin abgesagt?', 'Ich brauche einen Termin', 'Bestellung stornieren'].forEach((t) => ok(!A.wunsch(t), '2 nein: ' + t));

  // 3 Kandidaten: weit entfernt, Probetraining auf dieselbe Nummer, nie fremde/abgesagte/vergangene
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('2', '77', 'Probetraining', tag(3, '15:00'), { trial: 1 }); await buchung('3', '88', 'Probetraining', tag(4, '15:00'), { trial: 1 });
  await buchung('4', '77', 'Trainingsplanung', tag(5, '10:00')); await buchung('5', ICH, 'Trainingsplanung', tag(6, '10:00')); B[5].bookingStatus = 'CANCELED'; await buchung('6', ICH, 'Trainingsplanung', tag(-1, '10:00')); await buchung('7', ICH, 'InBody', tag(8, '10:00'), { ohneFeed: 1 });
  let r = await A.kandidaten(cx()); eq(r.data.map((x) => x.bookingId).join(), '2,7,1', '3a genau die eigenen künftigen und das Probetraining dieser Nummer');
  eq(r.data[0].name, 'Max', '3b Vorname beim Probetraining'); r = await A.kandidaten({ actor: { kind: 'lead', id: 'wa' + TEL }, channel: 'whatsapp', phone: TEL }); eq(r.data.map((x) => x.bookingId).join(), '2', '3c Interessent: nur das Probetraining dieser Nummer');
  listeAus = true; ok(!(await A.kandidaten(cx())).ok, '3d Magicline-Liste nicht lesbar: Fehler statt „kein Termin“');

  // 4 Markus' Fall: mehrere Termine, „Muss den Termin stornieren“ → feste Nachfrage, auch wenn das Modell einen rät und Nebenfragen einbaut
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('2', '77', 'Probetraining', tag(3, '15:00'), { trial: 1 });
  script = [tool('list_appointments'), { ok: true, content: [{ type: 'text', text: 'Übrigens: deine Mitgliedschaftsbestätigung …' }, { type: 'tool_use', id: 'x', name: 'cancel_appointment', input: { bookingId: '1' } }] }];
  r = await wa('Muss den Termin stornieren');
  ok(/^Welchen Termin soll ich absagen\?/.test(r.text) && !/Mitgliedschaft/.test(r.text) && r.fest === 'absage' && r.buttons.options.length === 2, '4a Nachfrage: ' + r.text);
  ok(r.buttons.options.every((o) => o.title.length <= 20), '4b Knöpfe passen in WhatsApp'); eq(calls.length, 0, '4c klarer Wunsch: ohne Sprachmodell'); eq(geloescht.length, 0, '4d nichts abgesagt');
  // Knopf „Probetraining“ → genau eine Rückfrage mit Datum, Uhrzeit, Art; das Modell rät wieder falsch
  script = [tool('cancel_appointment', { bookingId: '1' })]; r = await wa(r.buttons.options[0].title);
  eq(r.text.split('\n\n1)')[0], 'Soll ich diesen Termin absagen?\n\nProbetraining (Max) am ' + U.fmtDT(B[2].startDateTime), '4e Rückfrage nennt den gewählten Termin'); eq(r.buttons.options.map((o) => o.title).join('|'), 'Ja, absagen|Nein, behalten', '4f Knöpfe'); eq(geloescht.length, 0, '4g noch nichts abgesagt');
  const okId = r.buttons.options[0].id;
  ok(!(await Channels.whatsapp({ memberId: '999', vorgang: { id: 'V' + vid }, text: 'Ja', payload: okId, phone: TEL, history: [] })).done && !geloescht.length, '4h andere Person kann die Rückfrage nicht einlösen');
  r = await wa('Ja, absagen', { payload: okId }); ok(r.done && /^Erledigt ✓ Abgesagt ist: Probetraining/.test(r.text) && !/folgt|E-Mail/.test(r.text), '4i Bestätigung ohne falsches Versprechen: ' + r.text); eq(geloescht.join(), '2', '4j genau dieser eine Termin');
  eq(await KV.get('sn:quelle:2'), 'lena', '4k Merker: keine zweite Storno-Nachricht'); await wa('Ja, absagen', { payload: okId }); eq(geloescht.length, 1, '4l Doppelklick sagt nicht noch einmal ab'); eq(B[1].bookingStatus, 'BOOKED', '4m anderer Termin steht noch');

  // 5 getippte Antworten
  for (const [t, soll] of [['Ja', 1], ['Ja, absagen', 1], ['Nein', 0], ['Nein, behalten', 0]]) {
    await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); script = [tool('cancel_appointment', { bookingId: '0' })];
    r = await wa('Termin absagen'); ok(/Soll ich diesen Termin absagen/.test(r.text), '5 Rückfrage'); r = await wa(t); eq(geloescht.length, soll, '5 „' + t + '“'); if (!soll) eq(r.text, A.BEHALTEN, '5 behalten');
  }
  // 6 Angaben im Wunsch
  const l = [{ title: 'Trainingsplanung', start: '2027-01-11T09:30:00+01:00' }, { title: 'Probetraining', start: '2026-12-28T15:00:00+01:00' }, { title: 'Probetraining', start: '2026-12-28T09:30:00+01:00' }];
  const g = (t, d) => A.gemeint(t, d, l, Date.parse('2026-12-27T12:00:00+01:00')).map((x) => l.indexOf(x)).join();
  eq(g('Termin am 11.1. absagen'), '0', '6a Datum'); eq(g('11. Januar bitte stornieren'), '0', '6b Monat'); eq(g('den um 15 Uhr'), '1', '6c Uhrzeit'); eq(g('morgen um 9:30 Uhr'), '2', '6d morgen'); eq(g('das Probetraining absagen'), '1,2', '6e Art mehrdeutig');
  eq(g('Termin am 5.2. stornieren'), '', '6f Datum ohne Termin'); eq(g('Mo 28.12. 15:00 Uhr'), '1', '6g Knopftext'); eq(g('um 3 Uhr'), '1', '6h drei Uhr'); eq(g('ja den', 'Meinst du Trainingsplanung am Mo., 11.01.2027, 09:30 Uhr?'), '0', '6i zuletzt genannt'); eq(g('übermorgen'), '', '6j übermorgen');
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); script = [tool('cancel_appointment', { bookingId: '1' })]; r = await wa('Termin am 1.1. um 23 Uhr stornieren'); ok(/Zu dieser Angabe finde ich keinen Termin/.test(r.text) && !geloescht.length, '6k falsches Datum: sagt es ehrlich, statt den einzigen anzubieten');

  // 7 frisch prüfen
  const ab = async (id, o) => Tools.execute(cx(Object.assign({ agent: 'appointment' }, o)), 'cancel_appointment', { bookingId: id }, { confirmed: true });
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('3', '88', 'Probetraining', tag(4, '15:00'), { trial: 1 }); await buchung('4', '77', 'Trainingsplanung', tag(5, '10:00'));
  eq((await ab('3')).error, 'not_your_booking', '7a fremdes Probetraining'); eq((await ab('4')).error, 'not_your_booking', '7b anderer Kunde mit gleicher Nummer, kein Probetraining'); detailAus = true; eq((await ab('1')).error, 'verify_failed', '7c nicht prüfbar'); detailAus = false;
  process.env.WA_ABSAGE_MIN_STUNDEN = '24'; B[1].startDateTime = tag(0, '00:00').replace(/T.*/, 'T00:00:00+01:00'); eq((await ab('1')).error, 'zu_spaet', '7d begonnen oder Frist'); delete process.env.WA_ABSAGE_MIN_STUNDEN; eq((await ab('1')).error, 'zu_spaet', '7e begonnen'); eq(geloescht.length, 0, '7f nie abgesagt');
  B[1].startDateTime = tag(17, '09:30'); delStatus = 409; r = await ab('1'); ok(!r.ok && !(await KV.get('sn:quelle:1')), '7g Magicline lehnt ab: kein Erfolg, Merker wieder weg'); ok(/nicht geklappt/.test(A.ergebnis({ ok: false, preview: 'Termin absagen: x', error: r.error })), '7h ehrlicher Text');
  B[1].bookingStatus = 'CANCELED'; eq((await ab('1')).error, 'schon_abgesagt', '7i schon abgesagt');

  // 8 Aktions-Agent: nie ohne Rückfrage
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); script = [tool('cancel_appointment', { bookingId: '1' }), say('Erledigt')];
  r = await Agent.tryAction({ req: { headers: { host: 'x.test' } }, memberId: ICH, question: 'Verschieb das bitte', history: [], phone: TEL, vorgangId: 'V' + vid, health: false, verified: true, planOk: true });
  ok(r.handled && /^Soll ich diesen Termin absagen/.test(r.text) && !geloescht.length, '8a Rückfrage: ' + r.text); await wa('Ja'); eq(geloescht.join(), '1', '8b nach Ja abgesagt');

  // 8c fester Ablauf: unklare Formulierungen bleiben beim Modell; fragt es selbst, kommt trotzdem genau eine Rückfrage
  const FRAGE = 'Du hast Trainingsplanung am ' + U.fmtDT(tag(17, '09:30')) + '. Soll ich diesen Termin absagen?';
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('7', ICH, 'InBody', tag(5, '10:00')); script = [say(FRAGE)];
  r = await wa('Zu dem Termin mit der Trainingsplanung kann ich leider nicht kommen'); eq(r.text.split('\n\n1)')[0], 'Soll ich diesen Termin absagen?\n\nTrainingsplanung am ' + U.fmtDT(B[1].startDateTime), '8c feste Rückfrage statt der des Modells'); ok(/TERMIN ABSAGEN/.test(calls[0].system), '8c Regel im Auftrag an das Modell');
  r = await wa('Ja'); eq(geloescht.join(), '1', '8d ein Ja genügt');
  for (const t of ['Ich will den Termin nicht absagen', 'Termin nicht absagen, nur verschieben', 'Wie kann ich einen Termin absagen?', 'Bis wann kann man einen Termin stornieren?', 'Muss ich zahlen, wenn ich den Termin absage?']) { await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); script = [say('Klar.')]; r = await wa(t); ok(calls.length && !r.buttons && !geloescht.length, '8e keine Absage: ' + t); }
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('7', ICH, 'InBody', tag(5, '10:00'));
  r = await wa('Bitte sag alle meine Termine ab'); ok(/^Ich sage immer nur einen Termin auf einmal ab/.test(r.text) && r.buttons.options.length === 2, '8f nie mehrere: ' + r.text); r = await wa('beide'); ok(/immer nur einen/.test(r.text) && !geloescht.length, '8g auch nicht auf Nachfrage');
  r = await wa('2'); ok(/^Soll ich diesen Termin absagen/.test(r.text) && /Trainingsplanung/.test(r.text), '8h Nummer wählt'); r = await wa('Nein'); eq(r.text, A.BEHALTEN, '8i Nein'); eq(geloescht.length, 0, '8j nichts abgesagt'); eq(calls.length, 0, '8k alles ohne Sprachmodell');
  await wa('Termin absagen'); r = await wa('Nein'); eq(r.text, A.BEHALTEN, '8l Nein auf die Auswahl');
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); r = await wa('Termin am 1.1. um 23 Uhr stornieren'); r = await wa('Ja'); ok(/^Soll ich diesen Termin absagen/.test(r.text) && !geloescht.length, '8m Ja auf den einzigen Vorschlag: noch die eine Rückfrage');
  await neu(); r = await wa('Ich möchte meinen Termin stornieren'); ok(r.text === A.NICHT_GEFUNDEN && r.handoff && team.length === 1 && !r.buttons, '8n nichts gefunden: ehrlich und ans Team');
  await neu(); listeAus = true; script = [say('Ich komme gerade nicht an den Kalender.')]; r = await wa('Termin absagen'); ok(r.text !== A.NICHT_GEFUNDEN && calls.length, '8o Magicline gestört: nie „nicht gefunden“');

  // 9 Interessent
  await neu('1'); await buchung('2', '77', 'Probetraining', tag(3, '15:00'), { trial: 1 }); script = [tool('cancel_appointment', { bookingId: '0' })];
  r = await Channels.whatsappLead({ phone: TEL, text: 'Muss mein Probetraining absagen', history: [] }); ok(r.buttons && /Probetraining \(Max\)/.test(r.text), '9a Interessent: Rückfrage'); r = await Channels.whatsappLead({ phone: TEL, text: 'Ja', history: [] }); eq(geloescht.join(), '2', '9b abgesagt');
  await neu('markus'); await buchung('3', '88', 'Probetraining', tag(3, '15:00'), { trial: 1 }); script = [tool('cancel_appointment', { bookingId: '3' })]; await Channels.whatsappLead({ phone: FREMD, text: 'Probetraining absagen', history: [] }); await Channels.whatsappLead({ phone: FREMD, text: 'Ja', history: [] });
  ok(!calls[0].tools.some((t) => t.name === 'cancel_appointment') && !geloescht.length, '9c Stufe „markus“: für andere Interessenten kein Werkzeug');

  // 10 ganzer Weg: alte Nebenfrage (Mitgliedschaftsbestätigung) kommt nicht in die Absage
  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30'));
  await WAC.setOpen(ICH, 'Deine Mitgliedschaftsbestätigung schicke ich dir direkt hier im Chat. Was für einen Termin möchtest du buchen?', [{ title: 'Trainingsplanung' }, { title: 'Check-up / InBody' }], {});
  script = [tool('cancel_appointment', { bookingId: '1' })];
  let s = await ein('Kannst du bitte meinen Termin stornieren?'); eq(s.length, 1, '10a eine Nachricht'); ok(/^Soll ich diesen Termin absagen\?/.test(s[0].text) && !/Mitgliedschaft|zurück zu/.test(JSON.stringify(s)), '10b ohne Nebenfrage: ' + JSON.stringify(s)); eq(s[0].buttons.options.length, 2, '10c nur Ja und Nein');
  s = await ein('Ja, absagen', s[0].buttons.options[0].id); ok(s.length === 1 && /^Erledigt ✓ Abgesagt/.test(s[0].text) && !s[0].buttons && !/Mitgliedschaft|zurück zu|http/.test(s[0].text), '10d Bestätigung ohne Anhang: ' + JSON.stringify(s)); eq(geloescht.join(), '1', '10e abgesagt'); eq(team.length, 0, '10f keine Übergabe');

  // 10g Nebenfragen schachteln sich nicht mehr: gemerkt wird nur die Frage selbst
  for (const [st, soll] of [['markus', 'Was für einen Termin möchtest du?'], ['0', null]]) {
    await neu(st); process.env.WA_ECHTE_KI = '1'; await WAC.setOpen(ICH, 'Was für einen Termin möchtest du?', [{ title: 'Trainingsplanung' }, { title: 'Check-up / InBody' }], {});
    script = [{ ok: true, content: [{ type: 'tool_use', id: 'd', name: 'deutung', input: { art: 'frage' } }] }, say('Ja, bis 22 Uhr.'), say('Ja, bis 22 Uhr.')];
    s = await ein('Habt ihr am Montag eigentlich lange offen?'); const o = (await WAC.load(ICH)).open; delete process.env.WA_ECHTE_KI;
    if (soll) eq(o && o.body, soll, '10g nur die Frage gemerkt'); else ok(o && o.body !== 'Was für einen Termin möchtest du?', '10h ohne Schalter wie bisher');
  }

  await neu(); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); verlauf = [{ from: 'team', author: 'Lena', text: 'Soll ich dir einen Trainingsplan erstellen?', at: Date.now() }]; script = [tool('cancel_appointment', { bookingId: '1' })];
  s = await ein('Bitte die Trainingsplanung stornieren'); ok(/^Soll ich diesen Termin absagen\?/.test(s[0].text), '10i auch im Plan-Gespräch zur Absage: ' + s[0].text);

  // 11 Schalter aus: alter Weg unverändert
  await neu('0'); await buchung('1', ICH, 'Trainingsplanung', tag(17, '09:30')); await buchung('7', ICH, 'InBody', tag(5, '10:00')); script = [tool('cancel_appointment', { bookingId: '7' })];
  r = await wa('Termin absagen'); ok(/Soll ich das so machen\?\n→ Termin stornieren: InBody/.test(r.text) && r.buttons.options[0].title === 'Ja, bestätigen' && !r.fest, '11a alte Rückfrage: ' + r.text); ok(!/TERMIN ABSAGEN/.test(calls[0].system), '11b keine neue Regel');
  console.log('wa-absage-a0728: ' + n + ' Prüfungen bestanden'); process.exit(0);
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
