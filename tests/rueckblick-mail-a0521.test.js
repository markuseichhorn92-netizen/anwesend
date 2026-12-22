'use strict';
// A-0521 Jahresrückblick per E-Mail. Nur erfundene Daten; Mail, Magicline, Redis und Chat-Dienst sind Nachbauten.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const mem = require('./_memredis').create();
const store = require(path.join(ROOT, 'lib/store.js'));
store.hasStore = true; store.redisPipeline = mem.store.redisPipeline;
const RM = require(path.join(ROOT, 'lib/rueckblickMail.js'));
const SP = require(path.join(ROOT, 'lib/rueckblickSpeicher.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

const M = {};
function neu() {
  Object.keys(M).forEach((k) => delete M[k]);
  Object.assign(M, {
    1: { id: 1, status: 'MEMBER', firstName: 'Anna', email: 'anna@example.test' },
    2: { id: 2, status: 'MEMBER', firstName: 'Ben', email: '' },                       // ohne Mail
    3: { id: 3, status: 'MEMBER', firstName: 'Cem', email: 'cem@example.test' },       // unter 18
    4: { id: 4, status: 'MEMBER', firstName: 'Dora', email: 'dora@example.test' },     // Mail-Abmeldung
    5: { id: 5, status: 'MEMBER', firstName: 'Emil', email: 'emil@example.test', locked: true },
    6: { id: 6, status: 'MEMBER', firstName: 'Fay', email: 'fay@example.test' },       // zu wenig Besuche
    7: { id: 7, status: 'MEMBER', firstName: 'Gil', email: 'gil@example.test' },       // Rückblick-Abmeldung
    8: { id: 8, status: 'MEMBER', firstName: 'Hana', email: 'hana@example.test' },
  });
}
let gesendet = []; let linkN = 0;
// A-0584: Besucher kommen aus den Magicline-Check-ins; alle Mitglieder haben am 21.12. um 10:00 eingecheckt
RM.D.M = () => ({ getMember: async (id) => M[String(id)] || null, ml: async (m, p) => {
  if (/^\/customers\?/.test(p)) return { status: 200, json: { result: Object.keys(M).map((id) => ({ id })), hasNext: false } };
  return { status: 200, json: { result: [{ checkInDateTime: '2026-12-21T10:00:00+01:00' }], hasNext: false } };
} });
RM.D.CP = () => ({ getCommPrefs: async () => ({ available: true, prefs: { email: true } }) });
const W0 = JSON.stringify({ at: Date.parse('2026-12-31T06:00:00+01:00'), ids: ['1'] });
RM.D.RB = () => ({ erzeugen: async (id) => String(id) === '3' ? { ok: true, minderj: true, rb: { jahr: 2026 } } : String(id) === '6' ? { ok: false, grund: 'zu_wenig' } : { ok: true, minderj: false, rb: { jahr: 2026, tage: 99, name: 'X' } } });
RM.D.SP = () => ({ lesen: async (id) => String(id) === '3' ? { jahr: 2026, minderj: true } : String(id) === '6' ? null : { jahr: 2026, tage: 99 } });
RM.D.AL = () => ({ create: async () => ({ ok: true, url: 'https://mitglieder.test/mitglieder?alt=tok' + (++linkN) }) });
RM.D.AW = () => ({ refFuer: (e) => 'ref-' + e, abgemeldet: async (ref) => ref === 'ref-dora@example.test', mailAdresse: () => 'lena@fit-inn-trier.de', antwortLink: async () => ({ ok: true, id: 'abc', url: 'https://chat.test/a/abc', abmelden: 'https://chat.test/abmelden/abc' }) });
RM.D.mail = () => ({ sendMailRaw: async (o) => { gesendet.push(o); return { ok: true, id: 'm' + gesendet.length }; } });
const T = (s) => Date.parse(s + '+01:00');   // Dezember = Winterzeit
const ALLE = RM.konfig({ RUECKBLICK_MAIL_BESUCH: '1' });
const IDS = ['1', '2', '3', '4', '5', '6', '7', '8'];
function zurueck() { mem.reset(); gesendet = []; neu(); }

(async () => {
  zurueck();
  ok('1 Standard: aus, Start 21.12., Limit 150; markus/1 erkannt', RM.konfig({}).modus === 'aus' && RM.konfig({}).start === '20261221' && RM.konfig({}).max === 150 && RM.konfig({ RUECKBLICK_MAIL_BESUCH: '1' }).modus === 'alle' && RM.konfig({ RUECKBLICK_MAIL_BESUCH: 'markus' }).modus === 'markus');
  ok('2 Schalter aus → nichts', (await RM.besuchsLauf({ jetzt: T('2026-12-21T19:30:00'), konfig: RM.konfig({}) })).grund === 'schalter_aus' && !gesendet.length);
  ok('3 vor dem 21.12. → nichts', (await RM.besuchsLauf({ jetzt: T('2026-12-20T19:30:00'), konfig: ALLE })).grund === 'vor_start');
  ok('4 ab 19:30 und vor 09:00 → nichts (Ruhe)', (await RM.besuchsLauf({ jetzt: T('2026-12-21T19:30:00'), konfig: ALLE })).grund === 'ruhezeit' && (await RM.besuchsLauf({ jetzt: T('2026-12-22T08:59:00'), konfig: ALLE })).grund === 'ruhezeit');

  for (const id of IDS.concat(['1'])) await RM.merkeBesuch(id, T('2026-12-21T10:00:00'));
  await RM.merkeBesuch('abc', T('2026-12-21T10:00:00')); await RM.merkeBesuch('', T('2026-12-21T10:00:00'));
  ok('5 Besucher des Tages: je Mitglied einmal, Unsinn verworfen', (await RM.besucherVon('20261221')).length === 8);

  const MK = RM.konfig({ RUECKBLICK_MAIL_BESUCH: 'markus', RUECKBLICK_MAIL_NUR: '1' });
  let e = await RM.besuchsLauf({ jetzt: T('2026-12-21T15:30:00'), pause: 0, konfig: MK });
  ok('6 Markus-Modus: genau 1 Mail, nur an die Adresse dieses Mitglieds', e.gesendet === 1 && gesendet.length === 1 && gesendet[0].to === 'anna@example.test');
  const m1 = gesendet[0];
  ok('6a Absender Lena, Betreff, Link, Abmelde-Link, List-Unsubscribe', /lena@mitglieder\.fit-inn-trier\.de/.test(m1.from) && m1.replyTo === 'lena@fit-inn-trier.de' && /Fit-Inn-Jahr 2026/.test(m1.subject) && /fit-inn-trier\.de\/jahr\?utm_source=rueckblick/.test(m1.html) && m1.html.indexOf('https://chat.test/abmelden/abc') > 0 && /abmelden\/abc/.test(m1.headers['List-Unsubscribe']));
  ok('6b Button „Mein Jahr bei Fit-Inn“', m1.html.indexOf('Mein Jahr bei Fit-Inn') > 0);
  ok('6c KEINE Messwerte/Zahlen aus dem Rückblick in der Mail', !/\b99\b|\bkg\b|Körperfett|Muskel|Trainingstyp|Tage im Studio/i.test(m1.text + m1.html.replace(/<style[\s\S]*?<\/style>/g, '')));
  ok('6d Merker (gleicher Schlüssel wie WhatsApp/Anfrage-Seite)', mem.S.get('rueckblick:gesendet:1') === 'mail-besuch');
  e = await RM.besuchsLauf({ jetzt: T('2026-12-21T15:40:00'), pause: 0, konfig: MK });
  ok('7 Doppelversand-Schutz: kein zweites Mal', e.gesendet === 0 && gesendet.length === 1 && e.uebersprungen.schon_gesendet === 1);

  await SP.abmelden('7');
  e = await RM.besuchsLauf({ jetzt: T('2026-12-21T15:50:00'), pause: 0, konfig: ALLE });
  const u = e.uebersprungen;
  ok('8 Alle Besucher: Anna schon, Hana bekommt; Rest übersprungen', e.gesendet === 1 && gesendet.length === 2 && gesendet[1].to === 'hana@example.test');
  ok('8a Gründe: ohne Mail, unter 18, Mail-Abmeldung, gesperrt, zu wenig, Rückblick-Abmeldung, schon gesendet', u.ohne_mail === 1 && u.minderj === 1 && u.mail_abgemeldet === 1 && u.gesperrt === 1 && u.zu_wenig === 1 && u.abgemeldet === 1 && u.schon_gesendet === 1);

  zurueck();
  for (const id of IDS) await RM.merkeBesuch(id, T('2026-12-21T10:00:00'));
  M[2].email = 'ben@example.test'; M[5].locked = false; M[4].email = 'dora2@example.test';
  e = await RM.besuchsLauf({ jetzt: T('2026-12-21T15:55:00'), pause: 0, konfig: Object.assign({}, ALLE, { max: 2 }) });
  ok('9 Tageslimit (hier 2) eingehalten', gesendet.length === 2 && e.grund === 'tageslimit');
  e = await RM.besuchsLauf({ jetzt: T('2026-12-21T16:10:00'), pause: 0, konfig: Object.assign({}, ALLE, { max: 2 }) });
  ok('9a Limit gilt je Tag über mehrere Läufe', gesendet.length === 2 && e.gesendet === 0);

  zurueck(); M[99] = { id: 99, status: 'MEMBER', firstName: 'Zoe', email: 'zoe@example.test' };
  await RM.markiereAngefordert('99');
  const s = await RM.sendeEine('99', { anlass: 'besuch' });
  ok('10 Wer über die Anfrage-Seite angefordert hat, bekommt keine Mail', s.status === 'uebersprungen' && s.grund === 'schon_gesendet' && !gesendet.length);

  zurueck(); mem.S.set('rueckblick:gesendet:1', 'mail-besuch');
  const pr = await RM.sendeEine('1', { anlass: 'besuch', probe: true, aufAdresse: 'markus@example.test' });
  ok('10a Probe geht nur an die angegebene Adresse, trägt [TEST], setzt keinen Merker', pr.status === 'gesendet' && gesendet[0].to === 'markus@example.test' && /^\[TEST\]/.test(gesendet[0].subject) && mem.S.get('rueckblick:gesendet:1') === 'mail-besuch');
  zurueck();
  // 31.12.
  ok('11 ohne Knopf nichts', (await RM.silvesterWelle({ jetzt: T('2026-12-31T10:05:00'), ids: ['1'] })).grund === 'nicht_scharf');
  ok('11a ungültiger Termin abgelehnt', (await RM.scharfStellen('morgen')).ok === false);
  ok('11b Knopf stellt nur scharf – sendet nichts', (await RM.scharfStellen('2026-12-31T10:00')).ok === true && !gesendet.length);
  ok('12 vor 10:00 nichts; ab 19:30 nichts', (await RM.silvesterWelle({ jetzt: T('2026-12-31T09:59:00'), ids: ['1'] })).grund === 'vor_termin' && (await RM.silvesterWelle({ jetzt: T('2026-12-31T19:31:00'), ids: ['1'] })).grund === 'ruhezeit');
  mem.S.set('rueckblick:gesendet:8', 'mail-besuch');   // Hana hat ihn schon
  await SP.abmelden('7'); mem.S.set('rueckblick:ids', W0);
  const W = (min, pro) => RM.silvesterWelle({ minRueckblicke: 1, jetzt: T('2026-12-31T10:0' + min + ':00'), ids: IDS, pro: pro, pause: 0 });
  e = await W(0, 1);
  ok('13 Welle: höchstens „pro“, Rest bleibt offen', e.gesendet === 1 && e.offen > 0 && gesendet.length === 1);
  e = await W(1, 50); await W(2, 50); const e3 = await W(3, 50);
  const an = gesendet.map((x) => x.to);
  ok('14 weitere Wellen: Anna + Cem(unter 18 nein) … nur berechtigte, nie doppelt', new Set(an).size === an.length && an.indexOf('hana@example.test') < 0 && an.indexOf('anna@example.test') >= 0 && an.indexOf('ben@example.test') < 0);
  ok('14a Silvester-Merker; nach „fertig“ tun weitere Aufrufe nichts', mem.S.get('rueckblick:gesendet:1') === 'mail-silvester' && e3.grund === 'fertig');
  await RM.abbrechen();
  ok('15 Abbruch-Schalter: danach nicht mehr scharf', (await RM.silvesterWelle({ jetzt: T('2026-12-31T11:00:00'), ids: IDS })).grund === 'nicht_scharf');

  zurueck(); await SP.abmelden('7'); mem.S.set('rueckblick:gesendet:1', 'seite'); M[4].email = 'dora2@example.test';
  const z = await RM.zahlen({ ids: IDS });
  ok('16 Zahlen-Karte ohne zu senden: hatten es, ohne Mail, unter 18, zu wenig, abgemeldet, Empfänger', z.mitglieder === 8 && z.hattenEs === 1 && z.ohneMail === 1 && z.minderj === 1 && z.zuWenig === 1 && z.abgemeldet === 1 && z.sonstige === 1 && z.empfaenger === 2 && gesendet.length === 0);
  process.env.RESEND_API_KEY = 'test';
  const seite = (data, more) => ({ json: async () => ({ data, has_more: more }) });
  const fake = async (url) => /after=x/.test(url) ? seite([{ id: 'c', subject: 'Dein Fit-Inn-Jahr 2026 ist da', last_event: 'bounced' }], false) : seite([{ id: 'a', subject: 'Dein Fit-Inn-Jahr 2026 ist da', last_event: 'delivered' }, { id: 'b', subject: 'Dein Fit-Inn-Jahr 2026 ist da', last_event: 'delivered' }, { id: 'x', subject: 'Anderes', last_event: 'delivered' }], true);
  const br = await RM.bericht({ fetch: fake });
  ok('16a Zustellbericht zählt nur Rückblick-Mails nach Status, ohne Adressen', br.gepruefte === 3 && br.status.delivered === 2 && br.status.bounced === 1 && br.seiten === 2 && !/@/.test(JSON.stringify(br)));
  const lw = console.log; let log = ''; console.log = (...a) => { log += a.join(' '); }; await RM.sendeEine('8', { anlass: 'besuch', trocken: true }); console.log = lw;
  ok('17 Keine Namen/Adressen in Logs', !/example\.test|Hana/.test(log));
  console.log(fail ? 'FEHLER: ' + fail : 'ALLE OK');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
