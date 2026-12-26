'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0745: volle Willkommens-Mail (alle Infos der Magicline-Mail „Neues Mitglied online/offline“), Schalter, einmal je Person.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
function mock(rel, exp) { const p = require.resolve(path.join(ROOT, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; }

const KV = new Map(); const SENT = [];
mock('lib/store.js', { hasStore: true, redisPipeline: (cmds) => Promise.resolve(cmds.map((c) => {
  const op = String(c[0]).toUpperCase();
  if (op === 'SET') { if (c.indexOf('NX') > 0 && KV.has(c[1])) return null; KV.set(c[1], c[2]); return 'OK'; }
  if (op === 'DEL') { KV.delete(c[1]); return 1; }
  return null; })) });
mock('lib/mail.js', { hasMail: true, sendMailRaw: async (o) => { SENT.push(o); return { ok: true }; }, sendMail: async () => ({ ok: true }), TO: 'x@y' });
mock('lib/magic.js', { memberLink: async () => 'https://mitglieder.example/?mlt=abc', PUBLIC_BASE: 'https://mitglieder.example' });
const PROFILE = { customerNumber: '4711', firstName: 'Test', email: 'test@example.com', dateOfBirth: '1990-01-01', ibanMasked: 'DE12 **** 1234', referralCode: 'ABC123' };
mock('lib/members.js', {
  getMember: async () => ({}), publicProfile: () => PROFILE,
  getContract: async () => ({ rateName: 'Basic 104 Wochen', startDate: '01.01.2027', fee: { amount: 12.9, unit: 'WEEK', every: 1, label: 'wöchentlich', free: false } }),
  ml: async () => ({ status: 200, json: [{ conclusionDate: new Date().toISOString().slice(0, 10), contractStatus: 'ACTIVE' }] }),
});
mock('lib/actionlink.js', { create: async () => ({ ok: true, url: 'https://mitglieder.example/mitglieder?alt=tok' }) });
mock('lib/journeys/index.js', { config: () => ({ on: () => false }) });
try { mock('lib/journeys.js', { config: () => ({ on: () => false }) }); } catch (e) {}

const W = require(path.join(ROOT, 'lib/welcome.js'));
let pass = true; const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

(async () => {
  // Schalter
  delete process.env.WELCOME_VOLL; ok('Standard aus', W.vollModus() === 'aus' && !W.vollFuer('test@example.com'));
  process.env.WELCOME_VOLL = 'markus'; process.env.WELCOME_VOLL_NUR = 'Test@Example.com, andere@example.com';
  ok('markus: nur Liste (ohne Groß/Klein)', W.vollFuer('test@example.com') && !W.vollFuer('fremd@example.com') && !W.vollFuer(''));
  process.env.WELCOME_VOLL = '1'; ok('1: alle', W.vollFuer('irgendwer@example.com'));

  // Inhalt (reine Funktion)
  const o = W.vollMailOpts({ first: 'Test', customerNumber: '4711', tarif: 'Basic', start: '01.01.2027', fee: { amount: 12.9, label: 'wöchentlich' }, ibanMasked: 'DE12 **** 1234', referralCode: 'ABC123', mitPdf: true, links: { portal: 'https://p', iban: 'https://iban', wa: 'https://wa.me/1?text=START%20x' }, waText: 'WA-Hinweis' });
  const { renderEmail } = require(path.join(ROOT, 'lib/emailTemplate.js'));
  const em = renderEmail(o); const T = em.text, H = em.html;
  for (const must of ['Mitgliedsnummer: 4711', 'Vertragsart: Basic', 'Vertragsbeginn: 01.01.2027', 'Mitgliedsbeitrag: 12,90', 'Finion Capital GmbH', 'DE12 **** 1234', 'Polar-Brustgurt', 'Smilodox', '5 Extra-Punkte', 'Ernährungspläne', 'Technogym App', 'https://angebot.fit-inn-trier.de/app/fitinn', 'https://angebot.fit-inn-trier.de/app/technogym', 'https://shop.fit-inn-trier.de', '10 % Rabatt', 'Einladungscode: ABC123', '4 Wochen gratis Training oder 50 Punkte', '0651 308524', 'info@fit-inn-trier.de', '+1 775 618 4723', 'facebook.com/FitInnFeyen', 'instagram.com/fit_inn_trier', 'IBAN ändern: https://iban', 'im Anhang dieser E-Mail']) ok('enthält: ' + must, T.indexOf(must) >= 0);
  ok('Design-Mail (HTML mit Kopf/Fußzeile)', /<table/.test(H) && H.indexOf('Fit-Inn Trier') > 0 && H.indexOf('Herzlich Willkommen im Fit-Inn Trier!') > 0);
  ok('keine alte Telefonnummer / kein Preis außer Beitrag', (T.match(/0651[\s\d]{6,}/g) || []).every((x) => x.trim() === '0651 308524') && T.indexOf('Aktivierungsgebühr') < 0);
  const o2 = W.vollMailOpts({ first: 'T', fee: null, mitPdf: false, links: {} }); const T2 = renderEmail(o2).text;
  ok('ohne PDF: kein „im Anhang“, Hinweis Mitgliederbereich', T2.indexOf('im Anhang') < 0 && T2.indexOf('Mitgliederbereich') > 0);
  ok('ohne Beitrag/Tarif: „siehe Vertragskopie“', T2.indexOf('Mitgliedsbeitrag: siehe Vertragskopie') > 0);

  // Versand + einmal je Person
  process.env.WELCOME_VOLL = '1';
  const r1 = await W.sendAccessInfoOnce('M1'); const r2 = await W.sendAccessInfoOnce('M1');
  ok('volle Mail gesendet', r1.sent && r1.voll && SENT.length === 1 && SENT[0].subject === 'Herzlich Willkommen im Fit-Inn Trier!');
  ok('zweiter Versand für dieselbe Person verhindert', !r2.sent && r2.reason === 'already_sent' && SENT.length === 1);
  ok('Webhook-Weg (Neumitglied) nutzt denselben Merker', (await W.welcomeForContract('M1')).reason === 'already_sent' && SENT.length === 1);
  // Minderjährige: kein WhatsApp-Verbinden
  PROFILE.dateOfBirth = '2014-05-05'; KV.clear();
  await W.sendAccessInfoOnce('M2'); ok('Minderjährig: Mail geht raus, ohne Verbinden-Link', SENT.length === 2 && SENT[1].html.indexOf('Per WhatsApp verbinden') < 0);
  // Aus = alte Mail
  process.env.WELCOME_VOLL = '0'; KV.clear(); PROFILE.dateOfBirth = '1990-01-01';
  await W.sendAccessInfoOnce('M3'); ok('Schalter 0: bisherige kurze Mail', SENT[2].subject === 'Dein Zugang zum Fit-Inn Mitgliederbereich');
  console.log(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
