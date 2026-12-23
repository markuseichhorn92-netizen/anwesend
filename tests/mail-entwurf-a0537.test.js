'use strict';
// A-0537 Mail-Antworten mit Knopf: neue Mail an lena@ ohne Kennung → Fall im Posteingang (ohne Team-Alarm) + Entwurf + Karte,
// gesendet wird NUR über senden() (nach Markus' Knopf). Kündigung/Geld/Recht/Beschwerde/Gesundheit → fester Text ohne Zusagen;
// einfache Frage → KI aus Wissen, unbelegte Beträge/Zusagen → fester Text; nie doppelt; Kundenantwort → wieder Entwurf;
// Schalter AUS = wie bisher verworfen. Nichts geht nach außen: fetch, Mail, KI sind ersetzt.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.WA_AUSWEICH = '1'; process.env.KANAL_MAIL = '1'; process.env.RESEND_INBOUND_KEY = 're_test';
process.env.AUSWEICH_MAIL_FROM = 'Lena von Fit-Inn <lena@mitglieder.fit-inn-trier.de>'; process.env.AUSWEICH_MAIL_REPLY = 'lena@fit-inn-trier.de';
process.env.WEBCHAT_URL = 'http://chat.test'; process.env.WEBCHAT_SECRET = 'geheim';
delete process.env.LENA_MAIL_ENTWURF;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const MAILS = [];
const realMail = require(path.join(ROOT, 'lib/mail.js'));
inject('lib/mail.js', Object.assign({}, realMail, { hasMail: true, sendMailRaw: async (o) => { MAILS.push(o); return { ok: true, id: 'em' + MAILS.length }; } }));
let KI = () => ({ ok: true, answer: 'Hallo Anna,\n\nunser Studio hat täglich geöffnet, die genauen Zeiten findest du auf fit-inn-trier.de.\n\nViele Grüße\nLena von Fit-Inn' });
const KI_CALLS = [];
const realAI = require(path.join(ROOT, 'lib/ai.js'));
inject('lib/ai.js', Object.assign({}, realAI, { complete: async (s, m) => { KI_CALLS.push({ s: s, m: m }); return KI(); } }));
inject('lib/studioHours.js', { fetchHours: async () => ({ available: true, openingHours: { mo: '06:00-23:00' } }), TTL_MS: 1 });

const CALLS = [];
const KUENDIGEN = { from: 'Markus Eichhorn <markuseichhorn92@gmail.com>', subject: 'Kündigen', text: 'Hiermit möchte ich meinen Vertrag kündigen', headers: { 'message-id': '<k1@mail.gmail.com>' } };
global.fetch = async (url, opt) => {
  opt = opt || {}; CALLS.push({ url: String(url), opt: opt });
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status: status, json: async () => body, text: async () => JSON.stringify(body) });
  const u = String(url);
  if (u.indexOf('https://api.resend.com/emails/receiving?') === 0) return res(200, { data: [{ id: 'e2ed6989-19bd-4f1e-953b-aed4c004e869' }] });
  if (u.indexOf('https://api.resend.com/emails/receiving/') === 0) return res(200, KUENDIGEN);
  return res(404, {});
};

const A = require(path.join(ROOT, 'lib/ausweich.js'));
const ME = require(path.join(ROOT, 'lib/mailEntwurf.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Inbox = require(path.join(ROOT, 'lib/inbox.js'));

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const PFLICHT_NIE = /frist|zum\s+\d|endet|bestätigt|bestaetigt|wirksam|kulanz|erstatt|\d{1,2}\.\d{1,2}\./i;

  // 1. Schalter AUS = wie bisher verworfen
  let r = await A.abholen({});
  ok('1. Schalter aus: Kündigungs-Mail wie bisher verworfen, kein Entwurf, nichts gesendet', r.ok && r.neu === 1 && MAILS.length === 0 && (await ME.ohneKarte()).length === 0, JSON.stringify(r));
  r = await ME.neu({ from: 'a@example.org', subject: 'x', text: 'y' });
  ok('1a. neu() bei Schalter aus: nichts', r.grund === 'aus');

  // 2. Schalter AN: Markus' Test-Mail „Kündigen“ durchspielen (frische Resend-ID wie 07:41)
  process.env.LENA_MAIL_ENTWURF = '1';
  await KV.del('aw:in:e2ed6989-19bd-4f1e-953b-aed4c004e869');
  r = await A.abholen({});
  const liste = await ME.ohneKarte();
  const e = liste[0] || {};
  ok('2. Kündigung → genau ein Entwurf, nichts gesendet, keine KI', r.neu === 1 && liste.length === 1 && MAILS.length === 0 && KI_CALLS.length === 0, JSON.stringify(r) + ' ' + liste.length);
  ok('2a. Art Kündigung, Vermerk „Kündigung – bitte prüfen“, Absender Markus', e.art === 'kuendigung' && e.vermerk === 'Kündigung – bitte prüfen' && e.an === 'markuseichhorn92@gmail.com' && e.vorname === 'Markus', JSON.stringify(e));
  ok('2b. Entwurf: Eingang bestätigt, wird geprüft, Antwort mit Vertragsdaten folgt', /angekommen/.test(e.text) && /prüfen/.test(e.text) && /Vertragsdaten/.test(e.text) && /^Hallo Markus,/.test(e.text) && /Lena von Fit-Inn$/.test(e.text), e.text);
  ok('2c. Entwurf ohne Frist, Datum, Bestätigung, Kulanz', !PFLICHT_NIE.test(e.text), e.text);
  ok('2d. Betreff „Re: Kündigen“', e.betreff === 'Re: Kündigen', e.betreff);
  const rec = await ME.laden(e.eid);
  ok('2e. Antwort-Kennung angelegt (Kunde kann antworten, Merker Entwurf)', rec && /^[A-Za-z0-9]{12}$/.test(rec.kennung) && (await KV.getJSON('aw:k:' + rec.kennung)).entwurf === true);
  const mBox = 'mail' + A.refFuer('markuseichhorn92@gmail.com').slice(0, 12);
  const v = ((await Inbox.list(mBox)) || [])[0];
  ok('2f. Fall im Posteingang (E-Mail), Kundentext drin, KEIN Team-Alarm', v && v.channel === 'email' && v.teamUnread === false && v.messages.some((x) => x.from === 'member' && /kündigen/.test(x.text)) && /Kündigung – bitte prüfen/.test(v.subject), JSON.stringify(v));

  // 3. gleiche Mail nie doppelt (auch wenn der Abhol-Merker fehlt)
  await KV.del('aw:in:e2ed6989-19bd-4f1e-953b-aed4c004e869');
  r = await A.abholen({});
  ok('3. gleiche Mail (Message-ID) → kein zweiter Entwurf', (await ME.ohneKarte()).length === 1);

  // 4. Karte gemerkt → nicht erneut gemeldet
  await ME.karteGemerkt(e.eid, 'F-9999');
  ok('4. nach Karte: nicht mehr in „ohne Karte“', (await ME.ohneKarte()).length === 0);

  // 5. Senden nur über senden(): genau einmal, richtiger Absender, Kennung, In-Reply-To, kein doppeltes Hallo
  r = await ME.senden(e.eid);
  const m = MAILS[0] || {};
  ok('5. senden → genau 1 Mail an den Absender', r.ok && MAILS.length === 1 && m.to === 'markuseichhorn92@gmail.com', JSON.stringify(r));
  ok('5a. Absender Lena von Fit-Inn <lena@mitglieder…>, Antwort-an lena@', m.from === 'Lena von Fit-Inn <lena@mitglieder.fit-inn-trier.de>' && m.replyTo === 'lena@fit-inn-trier.de', m.from + ' ' + m.replyTo);
  ok('5b. Betreff mit Kennung, In-Reply-To gesetzt', m.subject === 'Re: Kündigen [FI-' + rec.kennung + ']' && m.headers['In-Reply-To'] === '<k1@mail.gmail.com>' && m.headers['X-Lena-Kennung'] === 'FI-' + rec.kennung, m.subject);
  ok('5c. Text: Anrede einmal, Entwurf drin', (m.text.match(/Hallo/g) || []).length === 1 && /Vertragsdaten/.test(m.text) && /Hallo Markus,/.test(m.text), m.text);
  r = await ME.senden(e.eid);
  ok('5d. zweites Senden → abgelehnt', !r.ok && r.grund === 'gesendet' && MAILS.length === 1);
  const v2 = await Inbox.get(mBox, v.id);
  ok('5e. Posteingang: Lena-Antwort eingetragen, beantwortet', v2.status === 'beantwortet' && v2.messages.some((x) => x.author === 'Lena'));

  // 6. Kunde antwortet auf die gesendete Mail → wieder Entwurf, KEINE Auto-Antwort, kein Chat-Aufruf
  const nChat = CALLS.filter((c) => c.url.indexOf('chat.test') >= 0).length;
  r = await A.mailEingang({ from: 'markuseichhorn92@gmail.com', subject: 'Re: Kündigen [FI-' + rec.kennung + ']', text: 'Bis wann gilt das?\n\nAm 21.12. schrieb Lena:\n> alt', messageId: '<k2@mail.gmail.com>' }, {});
  const l6 = await ME.ohneKarte();
  ok('6. Kundenantwort → neuer Entwurf im selben Verlauf, nichts gesendet', r.ok && r.entwurf && l6.length === 1 && MAILS.length === 1 && CALLS.filter((c) => c.url.indexOf('chat.test') >= 0).length === nChat, JSON.stringify(r));
  ok('6a. Folge-Entwurf: Kennung bleibt, Zitat abgeschnitten', (await ME.laden(l6[0].eid)).kennung === rec.kennung && l6[0].kunde === 'Bis wann gilt das?');
  r = await A.mailEingang({ from: 'fremd@example.org', subject: 'Re: Kündigen [FI-' + rec.kennung + ']', text: 'x' }, {});
  ok('6b. fremder Absender mit Kennung → abgelehnt', !r.ok && r.grund === 'absender');
  await ME.verwerfen(l6[0].eid);
  ok('6c. verwerfen → weg, senden danach abgelehnt', (await ME.ohneKarte()).length === 0 && (await ME.senden(l6[0].eid)).grund === 'verworfen' && MAILS.length === 1);

  // 7. einfache Frage → KI aus Wissen
  r = await ME.neu({ from: 'Anna Beispiel <anna@example.org>', subject: 'Öffnungszeiten', text: 'Wann habt ihr an Weihnachten offen?', messageId: '<q1@x>' });
  let x = await ME.laden(r.eid);
  ok('7. Frage → KI-Entwurf', r.ok && x.art === 'frage' && x.quelle === 'ki' && /Hallo Anna/.test(x.text), JSON.stringify(x && x.quelle));
  ok('7a. KI bekam Fakten (Wissen + Öffnungszeiten) und Mail als unvertraut markiert', /FAKTEN:/.test(KI_CALLS[0].s) && /Öffnungszeiten laut Magicline/.test(KI_CALLS[0].s) && /unvertraut/.test(KI_CALLS[0].m[0].content));
  KI = () => ({ ok: true, answer: 'Hallo Ben,\n\ndas Probetraining kostet nur 9,90 € und ist danach garantiert super.\n\nViele Grüße\nLena von Fit-Inn' });
  r = await ME.neu({ from: 'ben@example.org', subject: 'Probetraining', text: 'Was kostet ein Probetraining?', messageId: '<q2@x>' });
  x = await ME.laden(r.eid);
  ok('7b. KI nennt unbelegten Preis/Claim → fester Text', x.quelle === 'fest' && !/9,90|garantiert/.test(x.text) && /^Hallo,/.test(x.text), x.text);
  KI = () => ({ ok: false, error: 'x' });
  r = await ME.neu({ from: 'cem@example.org', subject: 'Frage', text: 'Habt ihr Parkplätze?', messageId: '<q3@x>' });
  ok('7c. KI fällt aus → fester Text', (await ME.laden(r.eid)).quelle === 'fest');

  // 8. sensible Themen nie per KI
  const n0 = KI_CALLS.length;
  const faelle = [['Abbuchung', 'Ihr habt doppelt abgebucht, bitte erstatten', 'geld'], ['Beschwerde', 'Ich bin sehr unzufrieden mit dem Service', 'beschwerde'],
    ['Datenschutz', 'Ich verlange Auskunft nach DSGVO', 'recht'], ['Pause', 'Ich bin krank und habe ein Attest', 'gesundheit'], ['Widerruf', 'Ich widerrufe meinen Vertrag', 'kuendigung']];
  let alle = true;
  for (let i = 0; i < faelle.length; i++) {
    r = await ME.neu({ from: 'k' + i + '@example.org', subject: faelle[i][0], text: faelle[i][1], messageId: '<s' + i + '@x>' });
    const y = await ME.laden(r.eid);
    if (!y || y.art !== faelle[i][2] || y.quelle !== 'fest' || PFLICHT_NIE.test(y.text)) { alle = false; console.log('   ', faelle[i][0], y && y.art, y && y.text); }
  }
  ok('8. Geld/Beschwerde/Recht/Gesundheit/Widerruf → fester Text ohne Zusagen, keine KI', alle && KI_CALLS.length === n0);

  // 9. Systemabsender/eigene Adressen, Spam-Deckel
  r = await ME.neu({ from: 'MAILER-DAEMON@googlemail.com', subject: 'Undelivered', text: 'x', messageId: '<d1@x>' });
  const r2 = await ME.neu({ from: 'info@fit-inn-trier.de', subject: 'x', text: 'y', messageId: '<d2@x>' });
  ok('9. Zustellfehler/eigene Adresse → kein Entwurf', r.grund === 'system' && r2.grund === 'system');
  let letzt;
  for (let i = 0; i < 6; i++) letzt = await ME.neu({ from: 'spam@example.org', subject: 'Frage ' + i, text: 'Hallo ' + i, messageId: '<sp' + i + '@x>' });
  ok('9a. mehr als 5 Mails/Tag vom selben Absender → gebremst', letzt.grund === 'deckel');

  // 10. Ändern → neue Karte nötig; Senden aus bei Schalter aus
  r = await ME.neu({ from: 'dora@example.org', subject: 'Frage', text: 'Habt ihr Duschen?', messageId: '<a1@x>' });
  await ME.karteGemerkt(r.eid, 'F-1');
  ok('10. ändern → wieder ohne Karte (neue Version)', (await ME.aendern(r.eid, 'Hallo Dora,\n\nja, Duschen gibt es.\n\nViele Grüße\nLena von Fit-Inn')).ok && (await ME.ohneKarte()).some((z) => z.eid === r.eid));
  process.env.LENA_MAIL_ENTWURF = '0';
  const nM = MAILS.length;
  ok('10a. Schalter aus → senden abgelehnt', (await ME.senden(r.eid)).grund === 'aus' && MAILS.length === nM);

  console.log(pass ? 'MAIL-ENTWURF A0537 PASS' : 'MAIL-ENTWURF A0537 FAIL');
  process.exit(pass ? 0 : 1);
})();
