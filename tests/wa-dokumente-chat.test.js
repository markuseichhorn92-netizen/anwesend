'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0395: Ablauf im WhatsApp-Eingang (handleInbound): Dokument-Wunsch -> PDF als WhatsApp-Dokument,
// „per Mail" -> Mail, Vertragskopie ohne Bestätigung -> Mail, WA_DOC=0 -> alter Selbst-Service-Link.
process.env.MAGICLINE_MODE = 'mock';
process.env.PUBLIC_BASE_URL = 'https://mitglieder.example.invalid';
delete process.env.WA_DOC; delete process.env.WA_SELFSERVICE;
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const member = { id: '1001', firstName: 'Mia', lastName: 'Muster', customerNumber: '4711', email: 'mia.muster@example.invalid' };
let verifiedRec = null;
inject('lib/members.js', {
  rateLimit: async () => true, getMember: async () => member,
  getContract: async () => ({ startDate: '01.03.2024', endDate: '28.02.2027', active: true, rateName: 'Fit-Inn Flex' }),
  checkinsBetween: async () => ({ ok: true, checkins: [{ in: '2025-03-04T17:10:00Z' }, { in: '2025-06-01T08:00:00Z' }] }),
  ml: async () => ({ json: [{ id: 1, startDate: '2024-03-01', contractStatus: 'ACTIVE', signedDocumentUrl: 'https://ml.example.invalid/v.pdf', rateName: 'Flex' }] }),
});
inject('lib/actionlink.js', { TTL_DAYS: 7, actionMeta: () => ({ label: 'x' }), create: async () => ({ ok: true, url: 'https://mitglieder.example.invalid/mitglieder?alt=' + 'x'.repeat(48) }) });
const replies = [], alerts = [], logged = [], docs = [], mails = [];
inject('lib/studioReply.js', { applyOwnerReply: async (mid, vid, text, opt) => { replies.push({ text: text, opt: opt }); return { ok: true, channel: 'whatsapp' }; }, notifyStudio: async (o) => { alerts.push(o.subject); } });
inject('lib/inbox.js', { reply: async () => ({}), alertTeam: async () => { alerts.push('alert'); }, appendSend: async (mid, vid, msg) => { logged.push(msg); return msg; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => verifiedRec, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/waHealth.js', { turn: async (o) => ({ question: o.text, health: false }) });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/finn/channels.js', { agentsOn: () => false });
inject('lib/ai.js', { hasAI: false });
inject('lib/whatsapp.js', { hasWhatsApp: true, sendDocument: async (to, d) => { docs.push({ to: to, d: d }); return { ok: true, id: 'SMx' }; } });
inject('lib/journeys/window.js', { state: async () => 'open' });
inject('lib/mail.js', { hasMail: true, sendMailRaw: async (m) => { mails.push(m); return { ok: true }; } });
inject('lib/emailTemplate.js', { renderEmail: () => ({ text: 't', html: '<p>h</p>' }) });
inject('lib/mwTrainingDays.js', { fetchTrainingDays: async () => ({ ok: false, error: 'not_configured' }) });

const WAA = require('../lib/waAssistant');
const WD = require('../lib/waDoc');

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const v = { id: 'v1', messages: [] };
  const reset = () => { replies.length = 0; alerts.length = 0; logged.length = 0; docs.length = 0; mails.length = 0; };
  const send = (text, id) => WAA.handleInbound({ req: { headers: { host: 'x' } }, memberId: '1001', msg: { from: '+4915100000000', text: text, id: id }, vorgang: v });

  reset();
  await send('Kannst du mir die Teilnahmebestätigung für 2025 schicken?', 'a1');
  ok('1. Teilnahmebestätigung: genau ein WhatsApp-Dokument an die Absender-Nummer, keine Mail, kein Team-Alarm',
    docs.length === 1 && docs[0].to === '+4915100000000' && mails.length === 0 && alerts.length === 0, JSON.stringify({ docs: docs.length, mails: mails.length, alerts: alerts }));
  ok('2. Dokument: Beschriftung nennt Zeitraum 2025 und zwei Trainingstage; kein zusätzlicher Chat-Text', docs.length === 1 && /2 Trainingstage vom 01\.01\.2025 bis 31\.12\.2025/.test(docs[0].d.caption) && replies.length === 0, JSON.stringify({ c: docs[0] && docs[0].d.caption, r: replies }));
  ok('3. Postfach-Vorgang bekommt eine Notiz (ohne Personendaten) für das Team', logged.length === 1 && /Teilnahmebestätigung/.test(logged[0].text) && !/Muster|4711|@/.test(logged[0].text) && logged[0].author === 'Lena', JSON.stringify(logged));
  const tok = docs[0] ? docs[0].d.url.split('t=')[1] : '';
  const red = await WD.redeem(tok);
  ok('4. Der Link im Chat trägt ein PDF und ist danach verbraucht', red.ok && /Mia Muster/.test(red.pdf.toString('latin1')) && (await WD.redeem(tok)).ok === false);

  reset();
  await send('Ich brauche eine Mitgliedschaftsbestätigung per Mail', 'a2');
  ok('5. „per Mail": Mail an die hinterlegte Adresse, nichts per WhatsApp, Antwort mit maskierter Adresse',
    docs.length === 0 && mails.length === 1 && mails[0].to === member.email && replies.length === 1 && /E-Mail/.test(replies[0].text) && !/mia\.muster/.test(replies[0].text), JSON.stringify({ mails: mails.length, replies: replies }));

  reset(); verifiedRec = null;
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => 'application/pdf' }, arrayBuffer: async () => Buffer.alloc(500, 7) });
  await send('Schick mir bitte eine Kopie von meinem Vertrag', 'a3');
  global.fetch = realFetch;
  ok('6. Vertragskopie ohne Link-Bestätigung: nur Mail, nie in den Chat', docs.length === 0 && mails.length === 1 && replies.length === 1 && /Datenschutz/.test(replies[0].text), JSON.stringify({ docs: docs.length, mails: mails.length, replies: replies }));

  reset(); verifiedRec = { memberId: '1001', verifiedAt: Date.now() - 3600e3 };
  global.fetch = async () => ({ ok: true, headers: { get: () => 'application/pdf' }, arrayBuffer: async () => Buffer.alloc(500, 7) });
  await send('Vertragskopie bitte', 'a4');
  global.fetch = realFetch; verifiedRec = null;
  ok('7. Vertragskopie mit Link-Bestätigung: als WhatsApp-Dokument', docs.length === 1 && docs[0].d.filename === 'Vertrag-4711.pdf' && mails.length === 0, JSON.stringify({ docs: docs.length, mails: mails.length }));

  // A-0395 Teil 2: Bestätigung älter als 24 h ist für die Vertragskopie nicht „frisch“ -> nur Mail an die hinterlegte Adresse
  reset(); verifiedRec = { memberId: '1001', verifiedAt: Date.now() - 26 * 3600e3 };
  global.fetch = async () => ({ ok: true, headers: { get: () => 'application/pdf' }, arrayBuffer: async () => Buffer.alloc(500, 7) });
  await send('Vertragskopie bitte', 'a4b');
  global.fetch = realFetch; verifiedRec = null;
  ok('7b. Vertragskopie mit alter Bestätigung (> 24 h): nur Mail, nicht in den Chat', docs.length === 0 && mails.length === 1, JSON.stringify({ docs: docs.length, mails: mails.length }));

  reset();
  await send('Was ist eine Teilnahmebestätigung?', 'a5');
  ok('8. Reine Info-Frage löst kein Dokument aus', docs.length === 0 && mails.length === 0, JSON.stringify({ docs: docs.length, mails: mails.length }));

  reset(); process.env.WA_DOC = '0';
  await send('Ich brauche die Teilnahmebestätigung', 'a6');
  delete process.env.WA_DOC;
  ok('9. WA_DOC=0: kein Dokument, der alte Selbst-Service-Weg antwortet (Link)', docs.length === 0 && replies.length === 1 && /alt=x{48}/.test(replies[0].text), JSON.stringify({ docs: docs.length, replies: replies }));

  reset();
  await send('Ich brauche die Teilnahmebestätigung für 2019', 'a7');
  ok('10. Zeitraum ohne Trainingstage: ehrliche Antwort im Chat, kein Dokument, kein leeres PDF', docs.length === 0 && mails.length === 0 && replies.length === 1 && /keine Trainingstage/.test(replies[0].text), JSON.stringify({ docs: docs.length, replies: replies }));

  console.log(pass ? 'WA-DOKUMENTE-CHAT PASS' : 'WA-DOKUMENTE-CHAT FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.log('FAIL crash ' + (e && e.stack)); process.exit(1); });
