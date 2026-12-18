'use strict';
// A-0442: WhatsApp-Login-Code geht an die Nummer des GEWÄHLTEN Kontos – nie an eine
// Dublette mit gleicher E-Mail+Geburtsdatum, nie an Festnetz/eigene Fit-Inn-Nummer,
// und „151…" ohne 0 wird nicht mehr zur US-Nummer. Alles gegen Mocks, kein Versand.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+4915199999999';
delete process.env.WA_PUBLIC_NUMBER;

// Konten wie bei Markus am 18.12.: alte Dublette zuerst, mit kaputter Nummer.
const ALT = { id: 11, customerNumber: 'M-1918', email: 'x@y.de' };            // Suchtreffer ohne Telefon
const ECHT = { id: 22, customerNumber: 'M-1146', email: 'x@y.de' };
const FULL = {
  11: { id: 11, phonePrivate: '15123456789' },
  22: { id: 22, phonePrivate: '+49 151 22223333', phonePrivateMobile: '0170 4445556' },
  33: { id: 33, phonePrivate: '0651 1234567' },                                  // nur Festnetz
  44: { id: 44, phonePrivate: '+49 151 99999999' },                              // eigene Absendernummer
};
let MATCHES = [ALT, ECHT];
let PICK = ECHT;
let BODY = {};
const sent = [];
const mails = [];

inject('lib/members.js', {
  hasStore: true,
  isoDate: (s) => String(s || '').slice(0, 10),
  rateLimit: async () => true,
  readBody: async () => BODY,
  findAllByEmailDob: async () => MATCHES,
  pickMembershipAccount: async () => PICK,
  phoneByEmailDob: async () => { for (const m of MATCHES) { const f = FULL[m.id]; if (f && f.phonePrivate) return f.phonePrivate; } return null; },
  getMember: async (id) => FULL[id] || null,
  findByPhone: async () => Object.assign({ dateOfBirth: '1990-01-01' }, ECHT),
  otpSave: async () => {}, mlinkSave: async () => {}, hashCode: (c) => 'h' + c,
});
inject('lib/whatsapp.js', { hasWaLogin: true, sendLoginTemplate: async (to) => { sent.push(to); return { ok: true, id: 'SM1' }; }, fehlerInfo: () => null });
inject('lib/mail.js', { hasMail: true, sendMailRaw: async (m) => { mails.push(m.to); return { ok: true }; } });
inject('lib/emailTemplate.js', { renderEmail: () => ({ text: 't', html: 'h' }) });

const LP = require(path.join(ROOT, 'lib/loginPhone.js'));
const REQ = require(path.join(ROOT, 'api/member/login-request.js'));
const PHONE = require(path.join(ROOT, 'api/member/login-phone.js'));

function res0() { return { statusCode: 0, setHeader() {}, body: null, end(s) { this.body = s; } }; }
async function call(h, b) { BODY = b; const r = res0(); await h({ method: 'POST', headers: { host: 'h', 'x-forwarded-for': '1.2.3.4' } }, r); return JSON.parse(r.body); }

(async () => {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  // Normalisierung
  ok('1. 151… ohne 0 -> 49151… (nicht USA)', LP.normalize('15123456789') === '4915123456789');
  ok('2. 0151 … -> 49151…', LP.normalize('0151 23456789') === '4915123456789');
  ok('3. +49 (0)151 … -> 49151…', LP.normalize('+49 (0)151 23456789') === '4915123456789');
  ok('4. 490151… -> 49151…', LP.normalize('490151 23456789') === '4915123456789');
  ok('5. 0049 151 … -> 49151…', LP.normalize('0049 151 23456789') === '4915123456789');
  ok('6. ausdrücklich +44 bleibt Ausland', LP.normalize('+44 7700 900123') === '447700900123');
  ok('7. unklare Ziffern ohne Vorwahl -> verworfen', LP.normalize('6511234567') === '');
  ok('8. Festnetz gesperrt', LP.usable('0651 308524') === null && LP.sperrGrund('49651308524') !== '');
  ok('9. Fit-Inn-Bot gesperrt', LP.usable('+49 5132 8533010') === null);
  ok('10. Twilio-Absender gesperrt', LP.usable('0151 99999999') === null);

  // Konto-Nummer: Mobil vor Privat, Vollprofil nachladen
  let r = await LP.loginPhoneFor(ECHT);
  ok('11. gewähltes Konto: Mobil vor Privat', r.phone === '491704445556' && r.feld === 'phonePrivateMobile');
  r = await LP.loginPhoneFor({ id: 33 });
  ok('12. nur Festnetz -> keine Nummer', r.phone === null && r.grund === 'festnetz');
  r = await LP.loginPhoneFor({ id: 44 });
  ok('13. eigene Nummer -> keine Nummer', r.phone === null && r.grund === 'eigene_nummer');

  // login-request: Mehrfach-Treffer, automatisch gewähltes Konto (zweiter Treffer)
  MATCHES = [ALT, ECHT]; PICK = ECHT; sent.length = 0;
  let j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01' });
  const wa = (j.channels || []).find((c) => c.type === 'whatsapp');
  ok('14. Kanalwahl zeigt Nummer des gewählten Kontos', j.step === 'channel' && wa && /5556$/.test(wa.hint));
  j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01', deliver: 'whatsapp' });
  ok('15. Code geht an gewähltes Konto, nicht an Dublette', j.via === 'whatsapp' && sent.length === 1 && sent[0] === '491704445556');

  // Mehrfach-Treffer per Mitgliedsnummer gewählt
  sent.length = 0;
  j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01', customerNumber: 'M-1146', deliver: 'whatsapp' });
  ok('16. per Mitgliedsnummer gewählt -> dessen Nummer', sent[0] === '491704445556');

  // Gewähltes Konto hat nur Festnetz, Dublette hätte eine Handynummer -> KEIN WhatsApp
  const FEST = { id: 33, customerNumber: 'M-3', email: 'x@y.de' };
  MATCHES = [ECHT, FEST]; PICK = FEST; sent.length = 0; mails.length = 0;
  j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01' });
  ok('17. ohne Handynummer am Konto kein WhatsApp-Angebot', j.step === 'channel' && !(j.channels || []).some((c) => c.type === 'whatsapp'));
  j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01', deliver: 'whatsapp' });
  ok('18. WhatsApp gewünscht -> E-Mail + Hinweis, nichts an Dublette', sent.length === 0 && j.via === 'email' && !!j.hinweis && mails.length === 1);

  // Genau ein Treffer: weiter wie bisher
  MATCHES = [ECHT]; sent.length = 0;
  j = await call(REQ, { email: 'x@y.de', dob: '1990-01-01', deliver: 'whatsapp' });
  ok('19. ein Treffer -> dessen Handynummer', sent[0] === '491704445556');

  // login-phone: an genau die eingegebene Nummer; Festnetz-Eingabe -> kein WhatsApp
  sent.length = 0;
  j = await call(PHONE, { phone: '0151 22223333', dob: '1990-01-01' });
  ok('20. login-phone: eingegebene Nummer', sent[0] === '4915122223333' && j.via === 'whatsapp');
  sent.length = 0;
  j = await call(PHONE, { phone: '0651 1234567', dob: '1990-01-01' });
  ok('21. login-phone: Festnetz -> nichts per WhatsApp', sent.length === 0);

  console.log(pass ? 'LOGIN-NUMMER A-0442 PASS' : 'LOGIN-NUMMER A-0442 FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
