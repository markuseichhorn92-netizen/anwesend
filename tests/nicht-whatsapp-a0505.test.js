'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0505 „Nicht-WhatsApp-Nummern merken": Twilio 63024 -> Vermerk (nur Hash), Journey-/Vorlagen-Versand überspringt die Nummer,
// Ersatzweg E-Mail (A-0477) nur mit Adresse + Einwilligung, eingehende Nachricht löscht den Vermerk, 90 Tage Verfall,
// Schalter AUS = wie vorher, freie Antworten unberührt. Nichts geht nach außen: fetch, Mail, WhatsApp sind ersetzt.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
process.env.JOURNEYS = '1'; process.env.JOURNEYS_MODE = 'auto'; delete process.env.JOURNEYS_TEST_NUMBERS;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.WEBCHAT_URL = 'http://chat.test'; process.env.WEBCHAT_SECRET = 'geheim';
delete process.env.WA_AUSWEICH; delete process.env.WA_KEIN_WHATSAPP_MERKEN;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const MAILS = [];
const realMail = require(path.join(ROOT, 'lib/mail.js'));
inject('lib/mail.js', Object.assign({}, realMail, { hasMail: true, sendMailRaw: async (o) => { MAILS.push(o); return { ok: true, id: 'em' + MAILS.length }; } }));
const realMembers = require(path.join(ROOT, 'lib/members.js'));
const EMAIL = { '8001': 'mara@example.org' };
inject('lib/members.js', Object.assign({}, realMembers, { getMember: async (id) => (EMAIL[id] ? { id: id, email: EMAIL[id] } : null), readBody: async (r) => r.body || {}, rateLimit: async () => true }));
const WASENT = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, { hasWhatsApp: true, hasTwilio: true, hasMeta: false, hasWaButtons: false, hasWaLogin: false,
  verifyTwilioSignature: () => true,
  sendText: async (to) => { WASENT.push({ k: 'text', to }); return { ok: true, id: 'SMwa' }; },
  twilioSendTemplate: async (to) => { WASENT.push({ k: 'tpl', to }); return { ok: true, id: 'SMwa' + WASENT.length }; } }));
let linkNr = 0;
global.fetch = async (url) => {
  const u = String(url);
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status: status, json: async () => body, text: async () => JSON.stringify(body) });
  if (u === 'http://chat.test/intern/antwortlink') { linkNr++; return res(200, { ok: true, id: ('Abc' + linkNr + 'xxxxxxxxxxxx').slice(0, 12), url: 'https://briefing.fit-inn-trier.de/lena-chat/a/K7Q2m9XaB3cD' }); }
  if (u.indexOf('http://chat.test/intern/abgemeldet') === 0) return res(200, { ok: true, abgemeldet: false });
  return res(404, {});
};
const spy = { assistant: 0 };
inject('lib/waAssistant.js', { waLog() {}, handleInbound: async () => { spy.assistant++; } });
inject('lib/waIdentity.js', { resolve: async () => ({ memberId: 'wa4915111110001', snapshot: { name: 'T' }, isLead: true }), pickTurn: async () => ({}) });
inject('lib/leadflow.js', { onLeadMessage: async () => {}, linkPhone: async () => {}, linkEmail: async () => {} });
inject('lib/ai.js', { hasAI: true });

const KW = require(path.join(ROOT, 'lib/keinWhatsapp.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const Sender = require(path.join(ROOT, 'lib/journeys/sender.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const hook = require(path.join(ROOT, 'api/whatsapp-twilio.js'));
const AT = Date.parse('2026-10-06T08:00:00Z');   // Dienstag, 10:00 Berlin
const WELCOME = { journey: 'onboarding', step: 'welcome', tpl: 'fi_onb_welcome', vars: { 1: 'Mara' } };
const NR = '4915111110001';
async function person(id, phone, facts) { const s = Store.blank(id); s.phone = phone; s.firstName = 'Mara'; Object.assign(s.facts, facts || {}); await Store.save(s); await Consent.grant(phone, ['service', 'marketing'], { src: 'test' }); return s; }
function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
async function callback(params) {
  const raw = new URLSearchParams(params).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, f) { if (ev === 'data') setTimeout(() => f(raw), 0); if (ev === 'end') setTimeout(f, 5); return this; } };
  const res = res0(); await hook(r, res); return res;
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const FAIL63024 = { MessageSid: 'SMfail1', MessageStatus: 'undelivered', ErrorCode: '63024', To: 'whatsapp:+' + NR, From: 'whatsapp:+4965130000' };

  // 1. Schalter AUS: nichts wird vermerkt, Versand wie bisher
  await callback(FAIL63024);
  ok('1. Schalter aus: kein Vermerk', !(await KW.istVermerkt(NR)) && (await KV.get(KW.schluessel(NR))) == null);

  process.env.WA_KEIN_WHATSAPP_MERKEN = '1';
  // 2. 63024 -> Vermerk (nur Hash, kein Klartext, Datum + Code)
  const res = await callback(FAIL63024);
  const v = await KV.getJSON(KW.schluessel(NR));
  ok('2. 63024 wird vermerkt (Datum, Code)', res.statusCode === 200 && v && v.c === 63024 && v.at > 0 && await KW.istVermerkt(NR), JSON.stringify(v));
  ok('2a. Schlüssel ist ein Hash ohne Nummer', /^nw:[0-9a-f]{32}$/.test(KW.schluessel(NR)) && KW.schluessel(NR).indexOf(NR) < 0);
  ok('2b. andere Schreibweisen derselben Nummer treffen denselben Vermerk', await KW.istVermerkt('+49 151 1111 0001') && await KW.istVermerkt('015111110001'));
  // 2c. andere Fehlercodes und SMS-Rückmeldungen vermerken nichts
  await callback({ MessageSid: 'SMx', MessageStatus: 'undelivered', ErrorCode: '63016', To: 'whatsapp:+4915122220002', From: 'whatsapp:+4965130000' });
  await callback({ MessageSid: 'SMy', MessageStatus: 'undelivered', ErrorCode: '63024', To: '+4915133330003', From: 'FitInn' });
  ok('2c. 63016 und SMS-Rückmeldung vermerken nichts', !(await KW.istVermerkt('4915122220002')) && !(await KW.istVermerkt('4915133330003')));
  ok('2d. Schalter: merke() ohne 63024-Code tut nichts', (await KW.merke('4915144440004', 63016)) === false && !(await KW.istVermerkt('4915144440004')));

  // 3. Vermerk -> Versand übersprungen (kein WhatsApp), auch Begrüßung
  const st = await person('8002', NR, {});
  WASENT.length = 0; MAILS.length = 0;
  let r = await Sender.send(st, WELCOME, AT);
  ok('3. vermerkte Nummer: keine WhatsApp-Vorlage', WASENT.length === 0 && r.status === 'skipped', JSON.stringify(r));
  ok('3a. ohne E-Mail-Adresse: nichts gesendet, nur übersprungen', MAILS.length === 0 && /invalid_phone/.test(String(r.reason)), JSON.stringify(r));
  r = await Sender.send(st, { journey: 'lead', step: 'f', tpl: 'fi_lead_followup', vars: { 1: 'Mara' } }, AT + 3600000);
  ok('3b. auch Folgeschritte: keine WhatsApp-Vorlage', WASENT.length === 0 && r.status === 'skipped', JSON.stringify(r));

  // 4. Ersatzweg E-Mail: nur mit Adresse + Einwilligung (A-0477, Mitglied = Bestandskunde)
  process.env.WA_AUSWEICH = '1';
  r = await Sender.send(st, WELCOME, AT);
  ok('4-. Ausweichweg an, aber keine Adresse: nichts gesendet', r.status === 'skipped' && MAILS.length === 0 && WASENT.length === 0, JSON.stringify(r));
  const stM = await person('8001', NR, {}); stM.kind = 'member'; stM.cid = '8001'; await Store.save(stM);
  r = await Sender.send(stM, WELCOME, AT);
  ok('4. Mitglied mit Adresse: E-Mail statt WhatsApp', r.status === 'sent' && r.via === 'mail' && MAILS.length === 1 && WASENT.length === 0, JSON.stringify(r));
  const stL = await person('8003', NR, {}); stL.kind = 'lead'; stL.cid = '8001'; await Store.save(stL);
  MAILS.length = 0;
  r = await Sender.send(stL, { journey: 'lead', step: 'f', tpl: 'fi_lead_followup', vars: { 1: 'Mara' } }, AT + 7200000);
  ok('4a. Interessent ohne Werbe-Einwilligung: Werbung nicht per Mail, nichts gesendet', r.status === 'skipped' && MAILS.length === 0 && WASENT.length === 0, JSON.stringify(r));

  // 5. Freie Antworten sind nie betroffen: gleiche Nummer, normale Textnachricht über die Zentrale
  const wa = require(path.join(ROOT, 'lib/whatsapp.js'));
  const t = await wa.sendText(NR, 'Hallo, frei geantwortet');
  ok('5. freie Antwort an vermerkte Nummer wird nicht blockiert', t && t.ok === true && WASENT.some((x) => x.k === 'text'));

  // 6. Eingehende Nachricht löscht den Vermerk
  ok('6. vor dem Eingang noch vermerkt', await KW.istVermerkt(NR));
  await callback({ From: 'whatsapp:+' + NR, To: 'whatsapp:+4965130000', Body: 'Hallo Lena', MessageSid: 'SMin1', ProfileName: 'M' });
  ok('6a. nach eingehender WhatsApp-Nachricht: Vermerk gelöscht', !(await KW.istVermerkt(NR)) && (await KV.get(KW.schluessel(NR))) == null);
  WASENT.length = 0;
  r = await Sender.send(await person('8004', NR, {}), { journey: 'onboarding', step: 'welcome', tpl: 'fi_onb_welcome', vars: { 1: 'Mara' } }, AT + 86400000);
  ok('6b. danach wieder normaler WhatsApp-Weg', r.status !== 'skipped' || !/invalid_phone/.test(String(r.reason)), JSON.stringify(r));

  // 7. Verfall nach 90 Tagen
  await KW.merke('4915155550005', 63024, AT);
  ok('7. frisch vermerkt', await KW.istVermerkt('4915155550005', AT + 89 * 86400000));
  ok('7a. nach 90 Tagen verfallen und aus dem Speicher entfernt', !(await KW.istVermerkt('4915155550005', AT + 91 * 86400000)) && (await KV.get(KW.schluessel('4915155550005'))) == null);
  ok('7b. 90 Tage Speicherdauer', KW.TTL_TAGE === 90);

  // 8. Schalter AUS: vermerkte Nummer wird wie vorher behandelt (kein Skip durch den Vermerk), Löschen bleibt möglich
  await KW.merke('4915166660006', 63024, AT);
  process.env.WA_KEIN_WHATSAPP_MERKEN = '0';
  ok('8. Schalter aus: istVermerkt false', !(await KW.istVermerkt('4915166660006', AT)));
  ok('8a. Löschen geht auch bei Schalter aus', (await KW.loesche('4915166660006')) === true);

  console.log(pass ? 'ALLE OK' : 'FEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
