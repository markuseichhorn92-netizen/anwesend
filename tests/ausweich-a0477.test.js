'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0477 Ausweichweg WhatsApp → SMS → E-Mail: SMS-Texte (1 Teil inkl. Link, GSM-7), SMS-Versand mit Absender „FitInn",
// Monatsdeckel, Festnetz → E-Mail; WhatsApp-Fehlercode merkt SMS; Journeys bei ungültiger Nummer → E-Mail nur nach Regeln
// (Mitglied/§ 7 Abs. 3, Abmeldelink, Sperren, Probelauf, nie Einladung); Login-Code per SMS als letzter Weg;
// eingehende E-Mail → Lena antwortet im selben Verlauf (Kennung + Absender müssen passen) + Posteingang; Schalter AUS = wie bisher.
// Nichts geht nach außen: fetch, Mail und Magicline sind ersetzt.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.WEBCHAT_URL = 'http://chat.test'; process.env.WEBCHAT_SECRET = 'geheim';
delete process.env.WA_AUSWEICH; delete process.env.RESEND_INBOUND_KEY;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const MAILS = [];
const realMail = require(path.join(ROOT, 'lib/mail.js'));
inject('lib/mail.js', Object.assign({}, realMail, { hasMail: true, sendMailRaw: async (o) => { MAILS.push(o); return { ok: true, id: 'em' + MAILS.length }; } }));
const realMembers = require(path.join(ROOT, 'lib/members.js'));
const EMAIL = { '7001': 'mara@example.org', '7003': 'kai@example.org' };
inject('lib/members.js', Object.assign({}, realMembers, { getMember: async (id) => (EMAIL[id] ? { id: id, email: EMAIL[id] } : null) }));
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false, hasWaLogin: false,
  sendText: async () => ({ ok: true, id: 'SMwa' }), twilioSendTemplate: async () => ({ ok: true, id: 'SMwa' }) }));

// fetch-Ersatz: Twilio (SMS), Lena-Webchat (Antwort-Link, Abmeldung, Mail-Antwort), Resend Receiving
const CALLS = [];
let twilioAntwort = () => ({ status: 201, body: { sid: 'SMsms' + CALLS.length } });
const ABGEMELDET = {}; let linkNr = 0;
global.fetch = async (url, opt) => {
  opt = opt || {}; CALLS.push({ url: String(url), opt: opt });
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status: status, json: async () => body, text: async () => JSON.stringify(body) });
  const u = String(url);
  if (u.indexOf('api.twilio.com') >= 0) { const a = twilioAntwort(); return res(a.status, a.body); }
  if (u === 'http://chat.test/intern/antwortlink') { linkNr++; const id = ('Abc' + linkNr + 'xxxxxxxxxxxx').slice(0, 12); return res(200, { ok: true, id: id, url: 'https://briefing.fit-inn-trier.de/lena-chat/a/' + id, abmelden: 'https://briefing.fit-inn-trier.de/lena-chat/ab/' + id }); }
  if (u.indexOf('http://chat.test/intern/abgemeldet') === 0) { const ref = decodeURIComponent(u.split('ref=')[1]); return res(200, { ok: true, abgemeldet: !!ABGEMELDET[ref] }); }
  if (u === 'http://chat.test/intern/antwortlink/mail') { const b = JSON.parse(opt.body); return res(200, { ok: true, text: 'Kein Problem, bis gleich!', team: /absagen/i.test(b.text), chat: 'https://briefing.fit-inn-trier.de/lena-chat/a/' + b.id }); }
  if (u.indexOf('https://api.resend.com/emails/receiving?') === 0) return res(200, { data: [{ id: 'in1' }, { id: 'in2' }] });
  if (u.indexOf('https://api.resend.com/emails/receiving/') === 0) {
    const id = u.split('/').pop();
    return res(200, id === 'in1' ? { from: 'Mara <Mara@Example.org>', subject: 'Re: Nachricht von Lena [FI-Abc1xxxxxxxx]', text: 'Ich komme später.\n\nAm Fr., 19.12. schrieb Lena:\n> alt', headers: { 'message-id': '<m1@example.org>' } }
      : { from: 'fremd@example.org', subject: 'Hallo [FI-Abc1xxxxxxxx]', text: 'Spam' });
  }
  return res(404, {});
};

const A = require(path.join(ROOT, 'lib/ausweich.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Sender = require(path.join(ROOT, 'lib/journeys/sender.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Status = require(path.join(ROOT, 'lib/journeys/status.js'));
const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const AT = Date.parse('2026-10-06T08:00:00Z');   // Dienstag, 10:00 Berlin
const LINK = 'https://briefing.fit-inn-trier.de/lena-chat/a/K7Q2m9XaB3cD';
const WELCOME = { journey: 'onboarding', step: 'welcome', tpl: 'fi_onb_welcome', vars: { 1: 'Mara' } };
async function person(id, phone, facts) { const s = Store.blank(id); s.phone = phone; s.firstName = 'Mara'; Object.assign(s.facts, facts || {}); await Store.save(s); await Consent.grant(phone, ['service', 'marketing'], { src: 'test' }); return s; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };

  // 1. SMS-Texte: 1 Teil inkl. Link, GSM-7, ohne Emoji/Gedankenstrich
  const t1 = A.smsText('bestaetigung', { vorname: 'Maximiliane', art: 'Probetraining', datum: 'Mittwoch, 24. Dezember', uhrzeit: '18:30', link: LINK });
  const t2 = A.smsText('erinnerung', { vorname: 'Maximiliane', art: 'Probetraining', datum: 'morgen, Mittwoch', uhrzeit: '18:30', link: LINK });
  ok('1. Bestätigung = 1 SMS-Teil mit Link', A.smsTeile(t1) === 1 && t1.indexOf(LINK) > 0, t1.length + ' ' + t1);
  ok('1a. Erinnerung = 1 SMS-Teil mit Link', A.smsTeile(t2) === 1 && t2.indexOf(LINK) > 0, t2.length + ' ' + t2);
  const tc = A.smsText('code', { code: '123456' });
  ok('1b. Code-SMS ohne Link, 1 Teil', A.smsTeile(tc) === 1 && tc.indexOf('http') < 0);
  ok('1c. gsm7 entfernt Emoji, ersetzt Gedankenstrich/Anführungszeichen', A.gsm7('Hi 👋 – „ok“') === 'Hi - "ok"', A.gsm7('Hi 👋 – „ok“'));
  ok('1d. Umlaute bleiben GSM-7 (160 je Teil)', A.smsTeile('Grüße aus Trier, schön dass du da bist. ' + 'x'.repeat(100)) === 1);

  // 2. Schalter AUS = nichts
  let r = await A.sendSms('015112345678', 'x', { now: AT });
  ok('2. Schalter aus: keine SMS', r.error === 'aus' && CALLS.length === 0);
  const stOff = await person('7001', '4915111110001', { invalidPhone: AT - 1000 });
  r = await Sender.send(stOff, WELCOME, AT);
  ok('2a. Schalter aus: Journey bei ungültiger Nummer wie bisher übersprungen', r.status === 'skipped' && r.reason === 'invalid_phone' && MAILS.length === 0, JSON.stringify(r));

  process.env.WA_AUSWEICH = '1';
  // 3. SMS-Versand
  r = await A.sendSms('0151 1234 5678', t1, { now: AT, anlass: 'bestaetigung' });
  const tw = CALLS.find((c) => c.url.indexOf('api.twilio.com') >= 0);
  const body = new URLSearchParams(tw.opt.body);
  ok('3. SMS gesendet mit Absender FitInn an +49…', r.ok && body.get('From') === 'FitInn' && body.get('To') === '+4915112345678' && body.get('Body') === t1, tw.opt.body);
  ok('3a. Monatszähler', Number(await KV.get('aw:sms:2026-10')) === 1);
  process.env.SMS_MONAT_MAX = '1';
  r = await A.sendSms('015112345678', 'x', { now: AT });
  ok('3b. Monatsdeckel greift', r.error === 'deckel');
  delete process.env.SMS_MONAT_MAX;
  twilioAntwort = () => ({ status: 400, body: { code: 21614, message: 'not a mobile' } });
  r = await A.sendSms('0651308524', 'x', { now: AT });
  ok('3c. Festnetz (21614) → Weg E-Mail gemerkt', !r.ok && r.weiter === 'mail' && (await A.kanalFuer('0651308524')) === 'mail', JSON.stringify(r));
  twilioAntwort = () => ({ status: 201, body: { sid: 'SMx' } });
  process.env.KANAL_SMS = '0';
  ok('3d. KANAL_SMS=0: keine SMS', (await A.sendSms('015112345678', 'x', { now: AT })).error === 'aus');
  delete process.env.KANAL_SMS;

  // 4. WhatsApp-Fehlercode → SMS gemerkt (Statusrückmeldung)
  await KV.set('jr:out:WA1', { subj: '7002', j: 'lead', s: 'x', via: 'template', p: '4915122223333', at: AT }, 3600);
  const s2 = Store.blank('7002'); s2.phone = '4915122223333'; await Store.save(s2);
  await Status.onStatus('WA1', 'undelivered', '63003');
  ok('4. 63003 → Nummer gesperrt UND Weg SMS gemerkt', (await Store.load('7002')).facts.invalidPhone && (await A.kanalFuer('4915122223333')) === 'sms');
  ok('4a. Fenster zu (63016) löst nichts aus, Meta 131026 → SMS', A.nachWaFehler(63016) === null && A.nachWaFehler(131026) === 'sms');

  // 5. Journeys bei ungültiger Nummer → E-Mail
  MAILS.length = 0;
  r = await Sender.send(stOff, WELCOME, AT);
  const m = MAILS[0] || {};
  ok('5. Mitglied ohne WhatsApp: Mail von Lena statt Sperre', r.status === 'sent' && r.via === 'mail' && m.to === 'mara@example.org' && /lena@fit-inn-trier\.de/.test(m.from) && m.replyTo === 'lena@fit-inn-trier.de', JSON.stringify(r) + JSON.stringify(m).slice(0, 200));
  ok('5a. Betreff mit Kennung, Kopfzeile, Antwort-Link; Service-Mail ohne Abmeldelink', /\[FI-[A-Za-z0-9]{12}\]$/.test(m.subject || '') && m.headers && /^FI-/.test(m.headers['X-Lena-Kennung']) && m.text.indexOf('/lena-chat/ab/') < 0 && m.html.indexOf('/lena-chat/a/') > 0, m.subject);
  ok('5b. Zuordnung für Antworten gemerkt (Adresse klein)', m.headers && (await KV.getJSON('aw:k:' + m.headers['X-Lena-Kennung'].slice(3))).email === 'mara@example.org');
  const st5 = stOff;   // sender.send ergänzt st.sent, gespeichert wird vom Aufrufer (engine)
  ok('5c. als gesendet (via mail) gezählt', (st5.sent || []).some((x) => x.via === 'mail'), JSON.stringify(st5.sent));
  MAILS.length = 0;
  r = await Sender.send(st5, { journey: 'lead', step: 'f', tpl: 'fi_lead_followup', vars: { 1: 'Mara' } }, AT + 3600000);
  ok('5d. Werbe-Mail (Mitglied, § 7 Abs. 3) mit Abmeldelink', r.status === 'sent' && MAILS[0] && MAILS[0].text.indexOf('/lena-chat/ab/') > 0 && MAILS[0].html.indexOf('/lena-chat/ab/') > 0, JSON.stringify(r));
  r = await Sender.send(st5, { journey: 'lead', step: 'g', tpl: 'fi_lead_last', vars: { 1: 'Mara' } }, AT + 2 * 3600000);
  ok('5d2. zweite Werbe-Mail am selben Tag → verschoben (Kappe)', r.status === 'deferred' && r.reason === 'cap', JSON.stringify(r));
  ABGEMELDET[A.refFuer('kai@example.org')] = 1;
  r = await Sender.send(await person('7003', '4915133334444', { invalidPhone: 1 }), WELCOME, AT);
  ok('5e. abgemeldet (Abmeldelink) → keine Mail', r.status === 'skipped' && r.reason === 'mail_abgemeldet', JSON.stringify(r));
  EMAIL['7004'] = 'x@example.org';
  r = await Sender.send(await person('7004', '4915144445555', { invalidPhone: 1, cancelled: 1 }), WELCOME, AT);
  ok('5f. übrige Sperren gelten weiter (gekündigt)', r.status === 'skipped' && r.reason === 'cancelled', JSON.stringify(r));
  r = await Sender.send(await person('L777', '4915155556666', { invalidPhone: 1 }), WELCOME, AT);
  ok('5g. Interessent ohne E-Mail → übersprungen', r.status === 'skipped' && /ohne_mail/.test(r.reason), JSON.stringify(r));
  delete process.env.JOURNEYS_MODE;
  const n0 = MAILS.length; EMAIL['7006'] = 'y@example.org';
  const s6 = await person('7006', '4915166667777', { invalidPhone: 1 });
  r = await Sender.send(s6, WELCOME, AT);
  ok('5h. Probelauf: keine Mail, nur Vorschau', r.status === 'dry' && r.via === 'mail' && MAILS.length === n0, JSON.stringify(r));
  process.env.JOURNEYS_MODE = 'auto';
  r = await A.journeyMail(s6, { journey: 'invite' }, 'x', 'invite', {});
  ok('5i. Einladung (invite) nie per Mail', r.status === 'skipped');
  r = await A.journeyMail(s6, { journey: 'habit' }, 'x', 'marketing', { emailFuer: async () => 'z@example.org', abgemeldet: async () => false, antwortLink: async () => ({ ok: false }) });
  ok('5j. Werbung ohne Abmeldelink → verschoben', r.status === 'deferred' && r.reason === 'kein_abmeldelink');
  r = await A.journeyMail(s6, { journey: 'habit' }, 'x', 'marketing', { emailFuer: async () => 'z@example.org', abgemeldet: async () => null });
  ok('5k. Abmeldestand unklar → nicht senden', r.status === 'skipped' && r.reason === 'mail_abmeldung_unklar');

  // 6. Eingehende E-Mail (Nachtrag 2/3)
  MAILS.length = 0;
  r = await A.abholen({});
  ok('6. ohne Lese-Schlüssel: nichts', r.ok === false && r.grund === 'kein_schluessel');
  process.env.RESEND_INBOUND_KEY = 're_test';
  r = await A.abholen({});
  const ant = MAILS[0] || {};
  ok('6a. zwei Mails abgeholt, nur die passende beantwortet', r.ok && r.neu === 2 && MAILS.length === 1 && ant.to === 'mara@example.org', JSON.stringify(r) + ' ' + MAILS.length);
  ok('6b. Antwort im selben Verlauf (Re:, Kennung, In-Reply-To)', /^Re: Nachricht von Lena \[FI-Abc1xxxxxxxx\]$/.test(ant.subject || '') && ant.headers && ant.headers['In-Reply-To'] === '<m1@example.org>', ant.subject);
  const chatCall = CALLS.filter((c) => c.url === 'http://chat.test/intern/antwortlink/mail').pop();
  ok('6c. Lena bekommt nur die neue Antwort (Zitat abgeschnitten), signiert', chatCall && JSON.parse(chatCall.opt.body).text === 'Ich komme später.' && !!chatCall.opt.headers['x-lena-signatur']);
  const box = await Inbox.list('7001');
  const ve = (box || []).find((x) => x.channel === 'email');
  ok('6d. im Posteingang (Kanal E-Mail) mit Kunden- und Lena-Nachricht', ve && ve.messages.some((x) => x.from === 'member' && x.ch === 'email') && ve.messages.some((x) => x.author === 'Lena'), JSON.stringify(box && box.map((x) => x.channel)));
  r = await A.abholen({});
  ok('6e. zweiter Abruf: nichts doppelt', r.neu === 0 && MAILS.length === 1);
  r = await A.mailEingang({ from: 'mara@example.org', subject: 'Ich muss absagen [FI-Abc1xxxxxxxx]', text: 'Ich muss leider absagen.' }, {});
  ok('6f. Absage → Team-Übergabe vermerkt', r.ok && r.team && (await Inbox.list('7001')).find((x) => x.channel === 'email').teamUnread === true);
  r = await A.mailEingang({ from: 'mara@example.org', subject: 'ohne Kennung', text: 'x' }, {});
  ok('6g. ohne Kennung → nicht zugeordnet', !r.ok && r.grund === 'ohne_kennung');
  ok('6h. Kennung auch aus Kopfzeile/In-Reply-To', A.kennungAus({ subject: 'x', kennung: 'FI-Abc1xxxxxxxx' }) === 'Abc1xxxxxxxx');

  // 7. Login-Code per SMS, wenn WhatsApp und E-Mail fehlen
  const LC = require(path.join(ROOT, 'lib/loginCode.js'));
  const nSms = CALLS.filter((c) => c.url.indexOf('api.twilio.com') >= 0).length;
  r = await LC.sendLoginCode({ id: '7009', firstName: 'Ole', email: '' }, 'mitglieder.fit-inn-trier.de', { phone: '+4915177778888' });
  const sms = CALLS.filter((c) => c.url.indexOf('api.twilio.com') >= 0);
  ok('7. Code per SMS (letzter Weg)', r.channel === 'sms' && sms.length === nSms + 1 && /Fit-Inn-Code: \d{6}/.test(new URLSearchParams(sms[sms.length - 1].opt.body).get('Body')), JSON.stringify(r));
  process.env.WA_AUSWEICH = '0';
  r = await LC.sendLoginCode({ id: '7009', firstName: 'Ole', email: '' }, 'mitglieder.fit-inn-trier.de', { phone: '+4915177778888' });
  ok('7a. Schalter aus: wie bisher kein Kanal', r.channel === null);

  console.log(pass ? 'AUSWEICH A0477 PASS' : 'AUSWEICH A0477 FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Ausnahme: ' + (e && e.stack || e)); process.exit(1); });
