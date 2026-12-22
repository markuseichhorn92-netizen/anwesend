'use strict';
// A-0584 Rückblick per E-Mail: nach jedem Training und am 30.12. an alle. Nur erfundene Daten; Mail, Magicline, Redis und Chat-Dienst sind Nachbauten.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
process.env.RUECKBLICK_EINWILLIGUNG = '1';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const mem = require('./_memredis').create();
const store = require(path.join(ROOT, 'lib/store.js'));
store.hasStore = true; store.redisPipeline = mem.store.redisPipeline;
const RM = require(path.join(ROOT, 'lib/rueckblickMail.js'));
const SP = require(path.join(ROOT, 'lib/rueckblickSpeicher.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const T = (s) => Date.parse(s + '+01:00');

let M, CI, CP, sende, gesendet, links, erzeugt;
function neu(n) {
  mem.reset(); gesendet = []; links = []; erzeugt = []; M = {}; CI = {}; CP = {}; sende = async () => ({ ok: true, status: 200 });
  for (let i = 1; i <= n; i++) M[i] = { id: i, status: 'MEMBER', firstName: 'Vor' + i, email: 'm' + i + '@example.test', dateOfBirth: '1990-01-01' };
}
let mlKaputt = false;
RM.D.M = () => ({
  getMember: async (id) => M[String(id)] || null,
  ml: async (m, p) => {
    if (/^\/customers\?/.test(p)) return { status: 200, json: { result: Object.keys(M).map((id) => ({ id })), hasNext: false } };
    if (mlKaputt) return { status: 403, json: null };
    const id = /customers\/(\d+)\//.exec(p)[1];
    return { status: 200, json: { result: (CI[id] || []).map((t) => ({ checkInDateTime: t + '+01:00' })), hasNext: false } };
  },
});
RM.D.CP = () => ({ getCommPrefs: async (id) => (CP[id] === 'kaputt' ? { available: false } : { available: true, prefs: { email: CP[id] !== false } }) });
RM.D.RB = () => ({ erzeugen: async (id, o) => { erzeugt.push(o || {}); return { ok: true, minderj: false, rb: { jahr: 2026, tage: 9 } }; } });
RM.D.SP = () => ({ lesen: async () => ({ jahr: 2026, tage: 9 }) });
RM.D.AL = () => ({ create: async (o) => { links.push(o); return { ok: true, url: 'https://mitglieder.test/mitglieder?alt=t' + links.length }; } });
RM.D.AW = () => ({ refFuer: (e) => e, abgemeldet: async () => false, mailAdresse: () => 'lena@fit-inn-trier.de', antwortLink: async () => ({ ok: true, id: 'a', url: 'https://c.test/a', abmelden: 'https://c.test/ab' }) });
RM.D.mail = () => ({ sendMailRaw: async (o) => { const r = await sende(o); if (r.ok) gesendet.push(o); return r; } });
const K = (x) => Object.assign(RM.konfig({ RUECKBLICK_MAIL_BESUCH: '1', RUECKBLICK_MAIL_START: '2026-12-22' }), x || {});
const besuch = (t, o) => RM.besuchsLauf(Object.assign({ jetzt: T(t), pause: 0, konfig: K() }, o || {}));
const an = () => gesendet.map((x) => x.to.split('@')[0]).join(',');

(async () => {
  // ── Nach dem Training ──
  neu(4); CI = { 1: ['2026-12-22T09:00:00'], 2: ['2026-12-22T12:00:00'], 3: ['2026-12-21T18:00:00'] };
  let e = await besuch('2026-12-22T13:00:00');
  ok('1 nur Besucher von heute, frühestens 90 Min. nach dem Check-in', an() === 'm1' && e.besucher === 2 && e.nochImTraining === 1);
  e = await besuch('2026-12-22T15:00:00');
  ok('2 nächster Lauf: der Zweite, der Erste nicht noch einmal', an() === 'm1,m2');
  ok('2a Webhook-Merker wird nicht gebraucht', !mem.S.has('rueckblick:besuch:20261222'));
  CI[4] = ['2026-12-22T19:00:00'];
  await besuch('2026-12-22T19:29:00');
  e = await besuch('2026-12-23T09:15:00', { gestern: true });
  ok('3 Abendbesucher bekommt sie am nächsten Morgen, mit „gestern“', an() === 'm1,m2,m4' && /gestern/.test(gesendet[2].subject) && /gestern bei uns/.test(gesendet[2].text) && /heute/.test(gesendet[0].subject));
  ok('4 Nachzügler von vor dem Start bekommen nichts', (await besuch('2026-12-22T09:15:00', { gestern: true })).grund === 'vor_start');
  for (const [t, n] of [['2026-12-24T11:00:00', 'Heiligabend'], ['2026-12-25T11:00:00', '1. Feiertag'], ['2026-12-27T11:00:00', 'Sonntag'], ['2026-12-23T19:30:00', 'ab 19:30'], ['2026-12-23T08:59:00', 'vor 9']]) ok('5 kein Versand: ' + n, (await besuch(t)).grund === 'ruhezeit');
  neu(3); CI = { 1: ['2026-12-27T11:00:00'] };
  await besuch('2026-12-28T09:15:00', { gestern: true });
  ok('6 Sonntagsbesucher (27.12.) am Montagmorgen', an() === 'm1');

  neu(3); CI = { 1: ['2026-12-22T09:00:00'], 2: ['2026-12-22T09:00:00'], 3: ['2026-12-22T09:00:00'] }; CP = { 1: false, 2: 'kaputt' };
  e = await besuch('2026-12-22T13:00:00');
  ok('7 Werbe-E-Mails in Magicline aus → keine Mail; nicht lesbar → keine Mail', an() === 'm3' && e.uebersprungen.werbung_aus === 1 && e.uebersprungen.werbung_unklar === 1);
  ok('7a Übersprungene behalten keinen Merker', !mem.S.has('rueckblick:gesendet:1') && !mem.S.has('rueckblick:gesendet:2'));
  const sa = await RM.sendeEine('1', { anlass: 'silvester', angefordert: true });
  ok('7b selbst auf der Seite angefordert → geht trotzdem, persönlicher Link verlangt den Code', sa.status === 'gesendet' && links.length === 1 && links[0].code === true && /alt=t1/.test(gesendet[1].text));

  neu(2); M[1].dateOfBirth = '2010-05-05'; CI = { 1: ['2026-12-22T09:00:00'], 2: ['2026-12-22T09:00:00'] };
  e = await besuch('2026-12-22T13:00:00', { trocken: true });
  ok('8 Trockenlauf: unter 18 zählt nicht, nichts gesendet, kein Merker, kein Rückblick gespeichert', e.trocken === 1 && e.uebersprungen.minderj === 1 && !gesendet.length && !mem.S.has('rueckblick:gesendet:2') && erzeugt.every((x) => x.nichtSpeichern === true));
  mlKaputt = true; e = await besuch('2026-12-22T13:00:00'); mlKaputt = false;
  ok('9 Magicline nicht lesbar → nichts, Grund genannt', e.grund === 'magicline' && !gesendet.length);

  // ── Höchstens eine Mail ──
  neu(1); let merkerBeimSenden = null; sende = async () => { merkerBeimSenden = mem.S.get('rueckblick:gesendet:1'); return { ok: true, status: 200 }; };
  const [a, b] = await Promise.all([RM.sendeEine('1', { anlass: 'besuch' }), RM.sendeEine('1', { anlass: 'silvester' })]);
  ok('10 zwei Läufe gleichzeitig → genau eine Mail', gesendet.length === 1 && [a, b].filter((x) => x.status === 'gesendet').length === 1);
  ok('10a Merker steht schon vor dem Senden, Mail trägt Schlüssel gegen Wiederholung', merkerBeimSenden === 'mail-laeuft' && gesendet[0].idempotenz === 'rueckblick-2026-1');
  ok('10b Knopf führt auf /jahr, kein persönlicher Link, Text passt dazu', links.length === 0 && gesendet[0].text.indexOf('https://mitglieder.fit-inn-trier.de/jahr?utm_source=rueckblick') > 0 && !/alt=t/.test(gesendet[0].text + gesendet[0].html) && /E-Mail-Adresse und deinem Geburtsdatum/.test(gesendet[0].text) && !/7 Tage/.test(gesendet[0].text));
  neu(1); sende = async () => ({ ok: false, error: 'timeout' });
  ok('11 Zeitüberschreitung: Merker bleibt (lieber keine als zwei)', (await RM.sendeEine('1', { anlass: 'besuch' })).grund === 'sende_unklar' && mem.S.get('rueckblick:gesendet:1') === 'mail-unklar');
  neu(1); sende = async () => ({ ok: false, status: 422 });
  ok('11a klare Absage: Merker wieder frei', (await RM.sendeEine('1', { anlass: 'besuch' })).grund === 'sendefehler' && !mem.S.has('rueckblick:gesendet:1'));
  neu(1); sende = async () => ({ ok: false, status: 409 });
  await RM.sendeEine('1', { anlass: 'besuch' });
  ok('11b 409 (Schlüssel schon benutzt): Merker bleibt', mem.S.get('rueckblick:gesendet:1') === 'mail-unklar');

  // ── 30.12. an alle ──
  const AUSW = (n, at) => mem.S.set('rueckblick:ids', JSON.stringify({ at: T(at || '2026-12-30T06:30:00'), ids: Array.from({ length: n }, (x, i) => String(i + 1)) }));
  const W = (t, o) => RM.silvesterWelle(Object.assign({ jetzt: T(t), pause: 0, minRueckblicke: 1, konfig: K() }, o || {}));
  neu(12); await RM.scharfStellen('2026-12-30T10:00', { pro: 5 });
  ok('12 ohne Auswertung oder mit alter Auswertung kein Versand', (await W('2026-12-30T10:00:00')).grund === 'auswertung_fehlt' && (AUSW(12, '2026-12-27T06:00:00'), (await W('2026-12-30T10:00:00')).grund === 'auswertung_fehlt') && (AUSW(12), (await W('2026-12-30T10:00:00', { minRueckblicke: 300 })).grund === 'auswertung_fehlt'));
  AUSW(12);
  ok('12a vor 10 Uhr, ab 19:30 und am nächsten Tag kein Versand', (await W('2026-12-30T09:59:00')).grund === 'vor_termin' && (await W('2026-12-30T19:30:00')).grund === 'ruhezeit' && (await W('2026-12-31T10:00:00')).grund === 'termin_vorbei' && !gesendet.length);
  ok('12b unvollständige Mitgliederliste → kein Versand', (await W('2026-12-30T10:00:00', { ids: ['1', '2'] })).grund === 'mitgliederliste');
  mem.S.set('rueckblick:gesendet:2', 'mail-besuch'); mem.S.set('rueckblick:gesendet:3', 'seite');
  e = await W('2026-12-30T10:00:00');
  ok('13 erste Welle höchstens 5, wer ihn hatte, wird ausgelassen', an() === 'm1,m4,m5,m6,m7' && e.offen === 5);
  CP[9] = 'kaputt';
  e = await W('2026-12-30T10:01:00');
  ok('14 zweite Welle macht dort weiter; Wackelkandidat vorgemerkt', an() === 'm1,m4,m5,m6,m7,m8,m10,m11,m12' && e.runde2 === true && !e.abgeschlossen);
  CP = {};
  e = await W('2026-12-30T10:02:00');
  ok('15 zweite Runde holt ihn nach, dann abgeschlossen mit Gesamtzahl', /m9$/.test(an()) && e.abgeschlossen === true && e.gesamt === 10 && gesendet.length === 10);
  ok('15a danach nichts mehr', (await W('2026-12-30T10:03:00')).grund === 'fertig' && gesendet.length === 10);

  neu(12); await RM.scharfStellen('2026-12-30T10:00', { pro: 50 }); AUSW(12); let nr = 0; sende = async () => (++nr > 2 && nr <= 7 ? { ok: false, status: 401 } : { ok: true, status: 200 });
  e = await W('2026-12-30T10:00:00');
  ok('16 fünf Fehler in Folge → Welle hält an', e.grund === 'stoerung' && gesendet.length === 2);
  e = await W('2026-12-30T10:01:00'); await W('2026-12-30T10:02:00');
  ok('16a nächste Welle macht vor der Störung weiter, alle genau einmal', new Set(gesendet.map((x) => x.to)).size === 12 && gesendet.length === 12);

  neu(12); await RM.scharfStellen('2026-12-30T10:00', { pro: 50 }); AUSW(12);
  e = await W('2026-12-30T10:00:00', { konfig: K({ maxAlle: 4 }) });
  ok('17 Obergrenze gilt', gesendet.length === 4 && e.grund === 'obergrenze' && (await W('2026-12-30T10:01:00', { konfig: K({ maxAlle: 4 }) })).gesendet === 0);
  await RM.abbrechen();
  ok('18 Abbruch → keine Welle mehr', (await W('2026-12-30T10:02:00')).grund === 'nicht_scharf');

  // ── Mail-Link: Körper-/Kraftwerte erst nach dem Code (echte Module) ──
  neu(1);
  const members = require(path.join(ROOT, 'lib/members.js')); members.getMember = async (id) => ({ id, dateOfBirth: '1990-01-01', email: 'm1@example.test' });
  const AL = require(path.join(ROOT, 'lib/actionlink.js')); const AF = require(path.join(ROOT, 'lib/rueckblickAnfrage.js'));
  AF.D.RB = () => ({ gesundheitErlaubt: async () => true });
  const rb = { jahr: 2026, tage: 9, minderj: false, kraft: [{ x: 1 }], koerper: { x: 1 }, letzteMessung: 'x', werteDa: true };
  const auf = async (o) => { const l = await AL.create(Object.assign({ memberId: '1', action: 'rueckblick' }, o)); const v = await AL.verify(l.token, '1990-01-01'); return v.ok ? AF.ansicht('1', v.token, rb) : v; };
  let s = await auf({ code: true });
  ok('19 Mail-Link mit Einwilligung: ohne Code keine Werte, Code wird angeboten', s.rueckblick && s.rueckblick.kraft === null && s.rueckblick.koerper === null && s.rueckblick.letzteMessung === null && s.codeNoetig === true && s.rueckblick.tage === 9);
  s = await auf({});
  ok('19a andere Rückblick-Links bleiben wie bisher', s.rueckblick && s.rueckblick.kraft && s.codeNoetig === false);
  const alt = AF.D.store; AF.D.store = () => ({ redisPipeline: async () => { throw new Error('weg'); } }); s = await auf({ code: true }); AF.D.store = alt;
  ok('19b Sperre nicht speicherbar → keine Sitzung', s.ok === false && s.error === 'session_failed');

  console.log(fail ? 'FEHLER: ' + fail : 'ALLE OK');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
