'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0576: Abmeldung über den echten Twilio-Webhook – VOR allen Abläufen, auch in ganzen Sätzen; Sperre dauerhaft und
// nicht per Formular aufhebbar; Einwilligungen nur bei eindeutigem Ja.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.JOURNEYS; delete process.env.JOURNEYS_TRACK;
process.env.TWILIO_SKIP_VALIDATION = '1';

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const sent = [];
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, {
  hasWhatsApp: true, hasTwilio: true, hasWaButtons: false,
  sendText: async (to, text) => { sent.push({ to: String(to), text: String(text) }); return { ok: true, id: 'SM' + sent.length }; },
  verifyTwilioSignature: () => true,
}));
const leadCalls = [], memberReplies = [], consents = [];
const MAX = { id: 4711, firstName: 'Max', lastName: 'Muster', customerNumber: 'K1' };
inject('lib/members.js', { findByPhone: async (p) => (String(p).endsWith('777') ? MAX : null), findAllByPhone: async (p) => (String(p).endsWith('777') ? [MAX] : []),
  getContract: async () => ({ active: true }), rateLimit: async () => true });
inject('lib/studioReply.js', { applyMemberReply: async (m, v, t) => { memberReplies.push({ m, t }); } });
inject('lib/leadflow.js', { resolveKnownLead: async () => null, linkPhone: async () => {}, onLeadMessage: async (o) => { leadCalls.push(o); return { created: false }; } });
inject('lib/ai.js', { hasAI: false });
inject('lib/waAssistant.js', { waLog: () => {}, handleInbound: async () => {} });
inject('lib/privacy.js', { definition: require(path.join(ROOT, 'lib/privacy.js')).definition, recordConsent: async (id, type, g, meta) => { consents.push({ id: String(id), type, g, src: meta && meta.source }); return {}; } });
inject('lib/push.js', { notifyMember: async () => {}, sendToTeam: async () => {}, hasPush: false });

const Inbound = require(path.join(ROOT, 'lib/journeys/inbound.js'));
const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Window = require(path.join(ROOT, 'lib/journeys/window.js'));
const Store = require(path.join(ROOT, 'lib/journeys/store.js'));
const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const Receipts = require(path.join(ROOT, 'lib/receipts.js'));
const H = require(path.join(ROOT, 'api/whatsapp-twilio.js'));

function req(params) {
  const raw = new URLSearchParams(params).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, cb) { if (ev === 'data') cb(raw); else if (ev === 'end') Promise.resolve().then(cb); return r; } };
  return r;
}
function res0() { return { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } }; }
async function tw(params) { const res = res0(); await H(req(params), res); return res; }

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const P = '4915100000001';

  const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
  const Optin = require(path.join(ROOT, 'lib/journeys/optin.js'));
  const Hooks = require(path.join(ROOT, 'lib/journeys/hooks.js'));
  let r, c;

  // 1. natürlicher Satz
  await Consent.grant(P, ['service', 'marketing'], { src: 'test' });
  r = await Inbound.onInbound({ phone: P, text: 'Bitte keine Nachrichten mehr', msgId: 'b1' });
  c = await Consent.get(P);
  ok('1. „Bitte keine Nachrichten mehr“ sperrt', r.consumed && r.kind === 'stop' && c.suppressed && !c.marketing, JSON.stringify(c));
  // 2. Formular hebt die Sperre NICHT auf
  await Optin.record({ email: 'a@example.org', phone: '+' + P, checked: true, src: 'probetraining_haken' });
  ok('2. Formular (Haken) hebt STOP nicht auf', (await Consent.get(P)).suppressed && !(await Consent.get(P)).service);
  await Hooks.onTrialBooked({ phone: P, consent: { service: true, marketing: true }, source: 'website' });
  ok('2a. Buchungsformular hebt STOP nicht auf', (await Consent.get(P)).suppressed);
  // 3. Schlüsselwechsel leert die Sperrliste nicht
  process.env.CRON_SECRET = 'neu-' + Date.now(); process.env.MAGICLINE_WEBHOOK_KEY = 'auch-neu';
  ok('3. Sperre übersteht Schlüsselwechsel', await Consent.suppressed(P));
  // 3a. Alteintrag (altes Verfahren) wird gelesen und übernommen
  const PA = '4915100000011'; const crypto = require('node:crypto');
  const alt = 'jr:sup:' + crypto.createHmac('sha256', 'auch-neu').update(PA).digest('hex').slice(0, 32);
  await KV.set(alt, '1', 100);
  ok('3a. alter Eintrag gilt', await Consent.suppressed(PA));
  await KV.del(alt);
  ok('3b. und ist übernommen', await Consent.suppressed(PA));
  delete process.env.CRON_SECRET; delete process.env.MAGICLINE_WEBHOOK_KEY;
  // 4. START hebt auf
  r = await Inbound.onInbound({ phone: P, text: 'START', msgId: 'b2' });
  c = await Consent.get(P);
  ok('4. START vom Handy hebt auf', r.kind === 'start' && !c.suppressed && c.marketing, JSON.stringify(c));

  // 5. Abmeldung + Anliegen: gesperrt, aber die Frage geht weiter
  const n1 = sent.length;
  let res = await tw({ From: 'whatsapp:+4915100000777', Body: 'Bitte keine Werbung mehr, aber wann habt ihr morgen offen?', MessageSid: 'SMf1' });
  ok('5. gesperrt + bestätigt', (await Consent.suppressed('4915100000777')) && sent.length === n1 + 1 && /START/.test(sent[n1].text));
  ok('5a. Anliegen geht den normalen Weg', memberReplies.some((x) => /offen/.test(x.t)));

  // 6. STOP während offener Probetraining-Ergebnis-Frage und Vorab-Fragen: Abmeldung gewinnt
  process.env.WA_PT_ERGEBNISSE = '1'; process.env.WA_PT_ERGEBNISSE_DIREKT = '1'; process.env.WA_PT_ERGEBNISSE_VORAB = '1'; process.env.WA_PT_VORAB = '1';
  const PE = '4915100000012';
  await KV.set('ptdir:ph:' + PE, 'b77', 1000); await KV.set('ptdir:b77', { stage: 'gesendet', at: Date.now(), tok: 'a'.repeat(48) }, 1000);
  await KV.set('pter:ph:' + PE, 'b78', 1000); await KV.set('pter:b78', { bid: 'b78', stage: 'frage', frageAt: Date.now(), vn: 'Anna', geb: '1990-01-01', ml: '5' }, 1000);
  await KV.set('wa:ptv:' + PE, { step: 'ziele', at: Date.now() }, 1000);
  for (const satz of ['Stop']) await tw({ From: 'whatsapp:+' + PE, Body: satz, MessageSid: 'SMs' + satz });
  ok('6. gesperrt trotz offener Abläufe', await Consent.suppressed(PE));
  ok('6a. Ergebnis-Link-Vorgang geschlossen', (await KV.getJSON('ptdir:b77')).stage === 'abgelehnt' && !(await KV.get('ptdir:ph:' + PE)));
  const e78 = await KV.getJSON('pter:b78');
  ok('6b. offene Ergebnis-Frage geschlossen, Angaben weg', e78.stage === 'nein' && !e78.geb && !e78.vn);
  ok('6c. Vorab-Fragen beendet', (await KV.getJSON('wa:ptv:' + PE)).done === true);
  const n2 = sent.length;
  ok('6d. genau EINE Antwort auf STOP', sent.filter((x) => x.to.indexOf(PE) >= 0).length === 1, JSON.stringify(sent.slice(-3)));

  // 7. Werbe-Einwilligung: „ok“ reicht nicht, höfliches Nein nie
  const PF = '4915100000013';
  await Inbound.ask(PF, ['marketing'], 'invite');
  r = await Inbound.onInbound({ phone: PF, text: 'ok', msgId: 'b7' });
  ok('7. „ok“ → Rückfrage, keine Einwilligung', r.kind === 'ask_again' && !(await Consent.get(PF)).marketing && sent.length === n2 + 1);
  r = await Inbound.onInbound({ phone: PF, text: 'ok', msgId: 'b8' });
  ok('7a. nur einmal nachgefragt', !r.consumed && !(await Consent.get(PF)).marketing);
  r = await Inbound.onInbound({ phone: PF, text: 'ok, lieber nicht', msgId: 'b9' });
  ok('7b. „ok, lieber nicht“ = Nein', r.kind === 'optin_no' && !(await Consent.get(PF)).marketing);
  await Inbound.ask(PF, ['marketing'], 'invite');
  r = await Inbound.onInbound({ phone: PF, text: 'Ja gerne!', msgId: 'b10' });
  ok('7c. „Ja gerne!“ = Ja', r.kind === 'optin' && (await Consent.get(PF)).marketing);

  // 8. Probetraining-Ergebnisse: Gesundheitswerte nur nach eindeutigem Ja
  const Erg = require(path.join(ROOT, 'lib/ptErgebnisDienst.js'));
  for (const [i, [satz, soll]] of [['Bitte nicht', 'nein'], ['ok, lieber nicht', 'nein'], ['Ok', 'frage'], ['ja, aber nicht heute', 'frage'], ['bitte ruf mich an', 'frage']].entries()) {
    const ph = '49151000001' + (20 + i), b = 'c' + i;
    await KV.set('pter:ph:' + ph, b, 1000); await KV.set('pter:' + b, { bid: b, stage: 'frage', frageAt: Date.now(), vn: 'Anna', ml: '5' }, 1000);
    const vor = consents.length;
    await Erg.turn({ phone: ph, text: satz });
    ok('8. Ergebnisse „' + satz + '“ → ' + soll, (await KV.getJSON('pter:' + b)).stage === soll && !consents.slice(vor).some((x) => x.g), JSON.stringify(await KV.getJSON('pter:' + b)));
  }

  console.log(pass ? 'ABMELDUNG ABLAUF PASS' : 'ABMELDUNG ABLAUF FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Ausnahme: ' + (e && e.stack || e)); process.exit(1); });
