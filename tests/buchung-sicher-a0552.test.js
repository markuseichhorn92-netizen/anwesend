'use strict';
// A-0552 (Markus 21.12.2026, WhatsApp-Verlauf „E."): Auf „Ja" zu „Di 22.12. 19:00–20:00 Trainingsplanung" rief das Modell
// book_appointment direkt auf – ohne in diesem Zug Terminart und Slots zu holen. Terminart-Id, Trainer und Zeit waren
// geraten, Magicline lehnte ab, Lena schrieb „doch nicht verfügbar". Der Slot war laut Kalender frei.
// Geprüft: (A) Zeit lesen, (B) Absicherung mit echter Terminart + echtem Slot, (C) nicht frei → echte Ausweichzeiten,
// (D) Slot frei, Buchung abgelehnt → fester ehrlicher Text + Team-Hinweis, (E) echter Agentenweg (tryAction) inkl. Fall
// vom 21.12., (F) Schalter aus = alter Stand, (G) Regel im Prompt nur mit Schalter.
process.env.MAGICLINE_MODE = 'mock';
process.env.WA_BUCHUNG_SICHER = '1';
['WA_UEBERLENA', 'WA_KNOEPFE', 'WA_MENUE', 'WA_PLAN_SCHUTZ', 'WA_TERMIN_PRUEFUNG', 'WA_WAHRHEIT'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => null });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o); return {}; }, alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}) });

const BS = require('../lib/buchungSicher');
const AI = require('../lib/ai');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Montag, 21.12.2026, 14:10 Berlin – wie das „Ja" im echten Verlauf
const JETZT = Date.parse('2026-12-21T13:10:00Z');
const TYPEN = [
  { id: 1210192870, title: 'Einführungstraining', duration: 60 },
  { id: 1210192880, title: 'Trainingsplanung', duration: 60 },
  { id: 1210192890, title: 'Stoffwechselanalyse', duration: 45 },
];
// Gleiche Form wie /api/member/appointment-slots (Zeiten wie Magicline am 21.12., Trainer-Ids synthetisch)
const sl = (d, h, ins) => ({ start: '2026-12-' + d + 'T' + h + ':00:00+01:00', end: '2026-12-' + d + 'T' + String(+h + 1).padStart(2, '0') + ':00:00+01:00', instructorIds: [ins] });
const SLOTS = [sl(21, 17, 900002), sl(21, 18, 900002), sl(22, '09', 900001), sl(22, 15, 900003), sl(22, 16, 900003), sl(22, 17, 900002), sl(22, 18, 900002), sl(22, 19, 900002), sl(22, 20, 900002), sl(23, 15, 900003)];

// Ersatz für die Mitglieder-API
function fakeApi(o) {
  o = o || {};
  const calls = [];
  const api = async (m, p, b) => {
    calls.push({ m, p, b });
    if (o.wirft) throw new Error('netz');
    if (p === '/api/member/bookable') return o.ohneTypen ? {} : { types: TYPEN };
    if (p.indexOf('/api/member/appointment-slots') === 0) {
      const id = new URL('http://x' + p).searchParams.get('id');
      if (o.ohneSlots) return {};
      return { ok: true, slots: id === '1210192880' ? SLOTS : [] };
    }
    if (p === '/api/member/appointment-book') return o.ablehnen ? { ok: false, mlStatus: 400, message: 'Dieser Termin konnte nicht gebucht werden. Bitte wähle einen anderen Zeitpunkt.' } : { ok: true, status: 'BOOKED', message: 'Dein Termin ist gebucht! ✓', mlStatus: 200 };
    return {};
  };
  return { api, calls, buchung: () => calls.filter((c) => c.p === '/api/member/appointment-book') };
}

(async () => {
  // ════════ A) Zeit lesen ════════
  ok(BS.wunschZeit('2026-12-22T19:00:00+01:00').hm === '19:00' && BS.wunschZeit('2026-12-22T19:00:00+01:00').wt === 'Di', 'A mit Zone');
  ok(BS.wunschZeit('2026-12-22T18:00:00Z').hm === '19:00', 'A UTC → Berliner Zeit');
  ok(BS.wunschZeit('2026-12-22T19:00').hm === '19:00' && BS.wunschZeit('2026-12-22 19:00:00').ymd === '2026-12-22', 'A ohne Zone = Berliner Ortszeit');
  ok(BS.wunschZeit('2026-07-01T19:00:00Z').hm === '21:00', 'A Sommerzeit');
  ok(BS.wunschZeit('Dienstag 19 Uhr') === null && BS.wunschZeit('') === null, 'A Unlesbares → null');
  ok(BS.tagText(BS.wunschZeit('2026-12-22T19:00')) === 'Di 22.12. 19:00', 'A Tag-Text');
  ok(BS.tageBis('2026-12-22', JETZT) === 3 && BS.tageBis('2027-06-01', JETZT) === 42, 'A Zeitraum bis zum Wunschtag (max 42)');

  // ════════ B) Echter Fall: geratene Werte → echte Terminart + echter Slot ════════
  let f = fakeApi();
  let r = await BS.buchen(f.api, { bookableAppointmentId: 'trainingsplanung', startDateTime: '2026-12-22T19:00:00', endDateTime: '2026-12-22T20:00:00', title: 'Trainingsplanung' }, { jetzt: JETZT });
  ok(r.ok && r.grund === 'gebucht' && r.tag === 'Di 22.12. 19:00', 'B Fall 21.12. wird gebucht');
  const b = f.buchung()[0].b;
  ok(b.bookableAppointmentId === 1210192880 && b.startDateTime === '2026-12-22T19:00:00+01:00' && b.endDateTime === '2026-12-22T20:00:00+01:00' && b.instructorIds[0] === 900002, 'B Buchung mit echter Id, Zeit und Trainer aus dem Slot');
  f = fakeApi();
  r = await BS.buchen(f.api, { bookableAppointmentId: '123', startDateTime: '2026-12-22T18:00:00Z', endDateTime: 'x', title: 'Trainingsplan-Erstellung' }, { jetzt: JETZT });
  ok(r.ok && f.buchung()[0].b.bookableAppointmentId === 1210192880 && f.buchung()[0].b.startDateTime === '2026-12-22T19:00:00+01:00', 'B falsche Id + Titel „Trainingsplan-Erstellung" + UTC-Zeit → richtig');
  f = fakeApi();
  r = await BS.buchen(f.api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-22T19:00:00+01:00', endDateTime: '2026-12-22T20:00:00+01:00', instructorIds: ['42'] }, { jetzt: JETZT });
  ok(r.ok && f.buchung()[0].b.instructorIds[0] === 900002, 'B geratener Trainer wird durch den echten ersetzt');
  ok(/days=3$/.test(f.calls.find((c) => c.p.indexOf('/api/member/appointment-slots') === 0).p), 'B Kalender bis zum Wunschtag geladen');

  // ════════ C) nicht frei → echte Ausweichzeiten, keine Buchung ════════
  f = fakeApi();
  r = await BS.buchen(f.api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-22T19:30:00', endDateTime: '2026-12-22T20:30:00' }, { jetzt: JETZT });
  ok(!r.ok && r.grund === 'nicht_frei' && f.buchung().length === 0, 'C 19:30 gibt es nicht → keine Buchung');
  ok(r.freieZeiten.length === 5 && r.freieZeiten.every((z) => z.tag.indexOf('Di 22.12.') === 0) && r.freieZeiten.some((z) => z.tag === 'Di 22.12. 19:00'), 'C Ausweichzeiten = echte Slots am Wunschtag, nächste zur Wunschzeit');
  r = await BS.buchen(fakeApi().api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-24T19:00:00' }, { jetzt: JETZT });
  ok(r.grund === 'nicht_frei' && r.tag === 'Do 24.12. 19:00' && r.freieZeiten.length > 0 && r.freieZeiten.every((z) => SLOTS.some((s) => s.start === z.startDateTime) && z.tag.indexOf('24.12.') < 0), 'C Heiligabend abends: nicht frei, nur echte Zeiten aus dem Kalender');
  r = await BS.buchen(fakeApi().api, { bookableAppointmentId: '1210192880', startDateTime: 'Dienstag 19 Uhr' }, { jetzt: JETZT });
  ok(r.grund === 'zeit_unklar', 'C unlesbare Zeit → zeit_unklar');
  f = fakeApi();
  r = await BS.buchen(f.api, { bookableAppointmentId: 'termin', startDateTime: '2026-12-22T19:00:00' }, { jetzt: JETZT });
  ok(r.grund === 'terminart_unklar' && r.terminarten.length === 3 && f.buchung().length === 0, 'C Terminart unklar → Rückfrage statt Raten');

  // ════════ D) Slot frei, Buchung abgelehnt → nie „nicht verfügbar", Team-Hinweis ════════
  f = fakeApi({ ablehnen: true });
  const nz = [];
  r = await BS.buchen(f.api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-22T19:00:00' }, { jetzt: JETZT, notiz: async (t) => { nz.push(t); } });
  ok(!r.ok && r.grund === 'technik' && r.fest && /ist frei/.test(r.fest.text) && !/nicht (?:frei|verfügbar)/i.test(r.fest.text), 'D fester Text: frei, technisch nicht geklappt');
  ok(/Team/.test(r.fest.text) && nz.length === 1 && /HTTP 400/.test(nz[0]) && /Di 22\.12\. 19:00/.test(nz[0]), 'D Team-Hinweis mit Termin und Status');
  r = await BS.buchen(fakeApi({ wirft: true }).api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-22T19:00:00' }, { jetzt: JETZT });
  ok(r.grund === 'technik' && !r.fest, 'D Netzfehler → wirft nie');
  r = await BS.buchen(fakeApi({ ohneSlots: true }).api, { bookableAppointmentId: '1210192880', startDateTime: '2026-12-22T19:00:00' }, { jetzt: JETZT });
  ok(r.grund === 'technik', 'D Kalender nicht lesbar → technik (nicht „nicht frei")');

  // ════════ E) Echter Agentenweg ════════
  let script = [];
  const gesehen = [];
  AI.hasAI = true;
  AI.messagesRaw = async (opts) => { gesehen.push(opts); const x = script.shift(); if (!x) throw new Error('Modell unerwartet gefragt'); return x; };
  const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
  const text = (t) => ({ ok: true, content: [{ type: 'text', text: t }] });
  let fetches = [];
  let ablehnen = false;
  global.fetch = async (url, opt) => {
    const u = new URL(url); const p = u.pathname + u.search;
    const body = opt && opt.body ? JSON.parse(opt.body) : undefined;
    fetches.push({ p, body });
    let j = {};
    if (u.pathname === '/api/member/bookable') j = { types: TYPEN };
    else if (u.pathname === '/api/member/appointment-slots') j = { ok: true, slots: u.searchParams.get('id') === '1210192880' ? SLOTS : [] };
    else if (u.pathname === '/api/member/appointment-book') j = ablehnen ? { ok: false, mlStatus: 400, message: 'Dieser Termin konnte nicht gebucht werden.' } : { ok: true, status: 'BOOKED', message: 'Dein Termin ist gebucht! ✓', mlStatus: 200 };
    return { ok: true, status: 200, text: async () => JSON.stringify(j) };
  };
  const req = { headers: { host: 'x.test' } };
  const HIST = [
    { role: 'assistant', text: 'Hallo E., entschuldige die Verwirrung heute. Du hast recht: Dienstag, 22.12., um 19:00 Uhr ist frei! Soll ich dir den Termin am Dienstag um 19:00 bis 20:00 Uhr buchen? Die Art ist die Trainingsplanung. Schreib mir bitte nur „ja", dann buche ich ihn.' },
  ];
  const GERATEN = { bookableAppointmentId: 'trainingsplanung', startDateTime: '2026-12-22T19:00:00', endDateTime: '2026-12-22T20:00:00', title: 'Trainingsplanung' };
  script = [toolUse('book_appointment', GERATEN), text('Super, dein Termin am Di 22.12. um 19:00 Uhr ist gebucht! 💪')];
  let res = await WAG.tryAction({ req, memberId: 4711, vorgangId: 'v1', question: 'Ja', history: HIST });
  let buch = fetches.filter((x) => x.p === '/api/member/appointment-book');
  ok(res.handled && /gebucht/.test(res.text) && buch.length === 1 && buch[0].body.bookableAppointmentId === 1210192880 && buch[0].body.startDateTime === '2026-12-22T19:00:00+01:00' && buch[0].body.instructorIds[0] === 900002, 'E Fall 21.12.: „Ja" bucht den echten Slot');
  const ergebnis = JSON.stringify(gesehen[1].messages[gesehen[1].messages.length - 1].content);
  ok(/gebucht/.test(ergebnis) && /Di 22\.12\. 19:00/.test(ergebnis), 'E Modell sieht Ergebnis mit Grund und Tag');
  ok(/BUCHUNGS-REGEL \(A-0552\)/.test(gesehen[0].system), 'G Regel im Prompt (Schalter an)');

  fetches = []; ablehnen = true; notes.length = 0;
  script = [toolUse('book_appointment', GERATEN)];   // zweiter Modellschritt darf NICHT nötig sein
  res = await WAG.tryAction({ req, memberId: 4711, vorgangId: 'v1', question: 'Ja', history: HIST });
  ok(res.handled && res.fest === 'termin' && /ist frei/.test(res.text) && !/nicht verfügbar/i.test(res.text), 'E abgelehnt: fester ehrlicher Text statt „nicht verfügbar"');
  ok(notes.length === 1 && /manuell eintragen/.test(notes[0].text), 'E Team-Hinweis im Vorgang');
  ok(script.length === 0, 'E kein weiterer Modellschritt nach dem festen Text');

  ablehnen = false; fetches = [];
  script = [toolUse('book_appointment', Object.assign({}, GERATEN, { startDateTime: '2026-12-22T19:30:00' })), text('19:30 ist nicht frei. Frei sind: Di 22.12. 19:00, Di 22.12. 20:00.')];
  res = await WAG.tryAction({ req, memberId: 4711, vorgangId: 'v1', question: 'Ja', history: HIST });
  ok(fetches.filter((x) => x.p === '/api/member/appointment-book').length === 0 && /nicht_frei/.test(JSON.stringify(gesehen[gesehen.length - 1].messages)), 'E nicht frei: keine Buchung, Modell bekommt echte Zeiten');

  // ════════ F) Schalter aus = alter Stand ════════
  delete process.env.WA_BUCHUNG_SICHER;
  fetches = []; gesehen.length = 0;
  script = [toolUse('book_appointment', GERATEN), text('ok')];
  await WAG.tryAction({ req, memberId: 4711, vorgangId: 'v1', question: 'Ja', history: HIST });
  buch = fetches.filter((x) => x.p === '/api/member/appointment-book');
  ok(buch.length === 1 && buch[0].body.bookableAppointmentId === 'trainingsplanung' && fetches.length === 1, 'F aus: geratene Werte gehen unverändert raus (alter Stand)');
  ok(!/BUCHUNGS-REGEL/.test(gesehen[0].system), 'G aus: keine Regel im Prompt');

  console.log('buchung-sicher-a0552: ' + n + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
