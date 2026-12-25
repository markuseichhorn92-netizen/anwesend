'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0570 Fehlersuche WhatsApp: STOP kommt immer bis zur Abmeldung (auch mitten in den Vorab-Fragen / nach dem Kraftwerte-Link),
// Kundennachricht während des Team-Versands bleibt erhalten, Warteschlange überschreibt nichts, wartender Text geht auch bei
// einem festen Ablauf raus, Datei ohne Text landet beim Team. Alles mit Fakes – nichts geht ins Netz.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.JOURNEYS; delete process.env.JOURNEYS_TRACK; delete process.env.WA_ECHTE_KI;
process.env.TWILIO_SKIP_VALIDATION = '1';
process.env.WA_PT_VORAB = '1'; process.env.WA_PT_ERGEBNISSE = '1'; process.env.WA_PT_ERGEBNISSE_DIREKT = '1';
process.env.WA_FREITEXT_FENSTER = '1'; process.env.WA_FREITEXT_TUER_SID = 'HX' + 'b'.repeat(32);

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const sent = [];
let beimSenden = null;   // läuft WÄHREND des Versands (Kunde schreibt gleichzeitig)
const senden = (kind) => async (to, t) => { const id = 'SM' + (sent.push({ kind, t: String(t && t.body || t) })); const f = beimSenden; beimSenden = null; if (f) await f(); return { ok: true, id }; };
const realWA = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, realWA, {
  hasWhatsApp: true, hasTwilio: true, hasWaButtons: false, hasWaText: false,
  sendText: senden('text'), sendContentTemplate: senden('tuer'), sendButtons: senden('text'), verifyTwilioSignature: () => true,
}));
inject('lib/members.js', { findByPhone: async () => null, findAllByPhone: async () => [], getMember: async () => null, getContract: async () => null, rateLimit: async () => true });
inject('lib/leadflow.js', { resolveKnownLead: async () => null, linkPhone: async () => {}, onLeadMessage: async () => ({ created: false }) });
inject('lib/ai.js', { hasAI: false });
inject('lib/waAssistant.js', { waLog: () => {}, handleInbound: async () => {} });
inject('lib/privacy.js', { recordConsent: async () => ({}), definition: () => ({ text: '' }) });
const pushed = [];
inject('lib/push.js', { notifyMember: async () => {}, sendToMember: async () => {}, sendToTeam: async (m) => { pushed.push(m); }, hasPush: true });
inject('lib/mail.js', { hasMail: false, sendMail: async () => ({ ok: true }), sendMailRaw: async () => ({ ok: true }) });
const geloescht = [];
const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js'));
inject('lib/ptErgebnisse.js', Object.assign({}, PE, { linkLoeschen: async (t) => { geloescht.push(t); return true; } }));

const Consent = require(path.join(ROOT, 'lib/journeys/consent.js'));
const Window = require(path.join(ROOT, 'lib/journeys/window.js'));
const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const PV = require(path.join(ROOT, 'lib/waPtVorab.js'));
const PD = require(path.join(ROOT, 'lib/ptDirekt.js'));
const FT = require(path.join(ROOT, 'lib/waFreitext.js'));
const SR = require(path.join(ROOT, 'lib/studioReply.js'));
const WV = require(path.join(ROOT, 'lib/waVorgang.js'));
const H = require(path.join(ROOT, 'api/whatsapp-twilio.js'));

let n = 0;
async function tw(phone, body, extra) {
  const raw = new URLSearchParams(Object.assign({ From: 'whatsapp:+' + phone, Body: body, MessageSid: 'SMin' + (++n), ProfileName: 'Test' }, extra || {})).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, cb) { if (ev === 'data') cb(raw); else if (ev === 'end') Promise.resolve().then(cb); return r; } };
  const res = { statusCode: 0, setHeader() {}, end() {} }; await H(r, res); return res;
}
const stand = async (p) => KV.getJSON(PV.K.st(p));

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };

  // 1. STOP mitten in den Vorab-Fragen
  const A = '4915100000101';
  await Consent.grant(A, ['service', 'marketing'], { src: 'test' });
  await tw(A, 'Vorab-Fragen');
  ok('1. Vorab-Fragen laufen', (await stand(A)).step === 'ziele', JSON.stringify(await stand(A)));
  sent.length = 0;
  await tw(A, 'Stopp');
  let c = await Consent.get(A);
  ok('1a. „Stopp“: abgemeldet + Sperrliste', c.suppressed && !c.marketing && !c.service, JSON.stringify(c));
  ok('1b. genau eine Antwort (Bestätigung der Abmeldung)', sent.length === 1 && /START/.test(sent[0].t), JSON.stringify(sent));
  ok('1c. Vorab-Fragen beendet', !(await stand(A)).step && (await stand(A)).done === true);

  // 1d. auch pausiert
  const A2 = '4915100000102';
  await tw(A2, 'Vorab-Fragen'); await tw(A2, 'später');
  ok('1d. pausiert', (await stand(A2)).paused === true);
  await tw(A2, 'STOP');
  ok('1e. STOP im pausierten Ablauf: abgemeldet und beendet', (await Consent.get(A2)).suppressed && !(await stand(A2)).step);

  // 1f. „abbrechen“ beendet weiterhin nur die Fragen
  const A3 = '4915100000103';
  await tw(A3, 'Vorab-Fragen'); await tw(A3, 'abbrechen');
  ok('1f. „abbrechen“ meldet nicht ab, beendet nur die Fragen', !(await Consent.get(A3)).suppressed && !(await stand(A3)).step);

  // 2. STOP nach dem Kraftwerte-Link
  const B = '4915100000104';
  await KV.set(PD.K.ph(B), 'b77', 9999); await KV.set(PD.K.st('b77'), { stage: 'gesendet', weg: 'whatsapp', at: Date.now(), tok: null }, 9999);
  sent.length = 0;
  await tw(B, 'stop');
  ok('2. „stop“ nach dem Kraftwerte-Link: abgemeldet', (await Consent.get(B)).suppressed);
  ok('2a. Link-Vorgang beendet, nur eine Antwort', (await KV.getJSON(PD.K.st('b77'))).stage === 'abgelehnt' && sent.length === 1 && /START/.test(sent[0].t), JSON.stringify(sent));
  const B2 = '4915100000105';
  await KV.set(PD.K.ph(B2), 'b78', 9999); await KV.set(PD.K.st('b78'), { stage: 'gesendet', weg: 'whatsapp', at: Date.now(), tok: null }, 9999);
  sent.length = 0;
  await tw(B2, 'Nein danke');
  ok('2b. „Nein danke“ wie bisher: nur Link weg, keine Abmeldung', !(await Consent.get(B2)).suppressed && sent.length === 1 && sent[0].t === PD.TXT.nein, JSON.stringify(sent));

  // 3. Kunde schreibt, während die Team-Antwort verschickt wird
  const P = '4915100000106', M = 'wa' + P;
  const v = await WV.create(M, P, 'Test', { name: 'Test' });
  await Window.touch(P);
  const texte = async () => (await Inbox.get(M, v.id)).messages.map((m) => m.text);
  for (const [name, opts] of [['App', { strict: true, author: 'Team' }], ['Postfach', { author: 'Team' }]]) {
    beimSenden = () => Inbox.reply(M, v.id, 'Zwischendurch ' + name, null, { notifyTeam: true });
    const r = await SR.applyOwnerReply(M, v.id, 'Antwort ' + name, opts);
    const f = await Inbox.get(M, v.id), t = f.messages.find((m) => m.text === 'Antwort ' + name);
    ok('3. ' + name + ': Kundennachricht während des Versands bleibt', (await texte()).includes('Zwischendurch ' + name), JSON.stringify(await texte()));
    ok('3a. ' + name + ': Status an der richtigen Nachricht, Vorgang bleibt ungelesen', t.st === 'sent' && t.ch === 'whatsapp' && f.teamUnread === true);
    ok('3b. ' + name + ': Rückgabe enthält den aktuellen Verlauf', r.ok && r.vorgang.messages.some((m) => m.text === 'Zwischendurch ' + name));
  }

  // 4. Warteschlange
  const Q = '4915100000107', MQ = 'wa' + Q;
  const vq = await WV.create(MQ, Q, 'Test', { name: 'Test' });
  const ein = (text) => FT.einreihen({ memberId: MQ, vorgangId: vq.id, phone: Q, text: text, author: 'Team' });
  await ein('Text eins');
  beimSenden = () => ein('Text zwei');
  let z = await FT.zustellen({ phone: Q });
  ok('4. neuer Text während der Auslieferung geht nicht verloren', z.delivered === 1 && (await FT.wartend(Q)) === 1, JSON.stringify(z));
  z = await FT.zustellen({ phone: Q });
  ok('4a. … und wird danach genau einmal ausgeliefert', z.delivered === 1 && sent.filter((x) => x.t === 'Text zwei').length === 1 && (await FT.wartend(Q)) === 0);

  // 4b. ausgeliefert, aber noch nicht ausgetragen (Neustart dazwischen) → keine falsche „nicht zugestellt“-Meldung
  await KV.del('ft:tuer:' + Q); await ein('Text drei');
  const roh = await KV.get('ft:q:' + Q);
  await FT.zustellen({ phone: Q });
  const it = JSON.parse(roh).items[0];
  await KV.set('ft:q:' + Q, roh, 9999); await KV.zadd('ft:idx', it.exp, Q);
  pushed.length = 0;
  await FT.aufraeumen(Date.now() + 80 * 3600 * 1000);
  const m3 = (await Inbox.get(MQ, vq.id)).messages.find((m) => m.text === 'Text drei');
  ok('4b. schon ausgelieferter Text wird nicht als gescheitert gemeldet', m3.st === 'sent' && pushed.length === 0 && (await FT.wartend(Q)) === 0, m3.st + ' ' + pushed.length);

  // 4c. STOP während der Auslieferung: der gerade gesendete Text bleibt „sent“
  await KV.del('ft:tuer:' + Q); await ein('Text vier');
  beimSenden = () => FT.verwerfen(Q, 'stop');
  await FT.zustellen({ phone: Q });
  ok('4c. STOP während des Versands: Status bleibt richtig', (await Inbox.get(MQ, vq.id)).messages.find((m) => m.text === 'Text vier').st === 'sent' && (await FT.wartend(Q)) === 0);

  // 5. Fester Ablauf beantwortet die Nachricht → wartender Team-Text geht trotzdem raus, Fenster ist gemerkt
  await KV.del('ft:tuer:' + Q); await ein('Text fünf'); sent.length = 0;
  await KV.del('jr:win:' + Q);
  await tw(Q, 'Vorab-Fragen');
  ok('5. Vorab-Antwort öffnet das Fenster und liefert den wartenden Text aus', sent.some((x) => x.t === 'Text fünf') && (await FT.wartend(Q)) === 0 && (await Window.isOpen(Q)), JSON.stringify(sent));

  // 6. Datei ohne Text
  const D = '4915100000108', MD = 'wa' + D;
  await tw(D, '', { NumMedia: '1', MediaUrl0: 'https://api.twilio.com/x', MediaContentType0: 'application/pdf' });
  const vd = await WV.findOpen(MD);
  const md = vd && (vd.messages || []).find((m) => m.from === 'member' && m.media);
  ok('6. PDF ohne Text: im Vorgang, fürs Team ungelesen', !!md && md.media[0].type === 'document' && vd.teamUnread === true, JSON.stringify(vd && vd.messages));
  await tw('4915100000109', '', { NumMedia: '1', MediaUrl0: 'https://api.twilio.com/x', MediaContentType0: 'audio/ogg' });
  const va = await WV.findOpen('wa4915100000109');
  ok('6a. Sprachnachricht ohne Text: wie bisher (Weiche kümmert sich)', !va || !(va.messages || []).some((m) => m.media));

  console.log(pass ? '\nA-0570: alles grün' : '\nA-0570: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
