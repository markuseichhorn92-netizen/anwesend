'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0556 „Neue Nachricht“ aus der App: Nummern, Emojis, Fenster offen/zu, Türöffner-Fehler, STOP, Doppelversand, Schalter aus.
// Alles mit Fakes und erfundenen Nummern – nichts geht ins Netz.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
const TOKEN = 'c'.repeat(64);
process.env.LENA_TEAM_TOKEN = TOKEN;
process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.WA_FREITEXT_TUER_SID = 'HX' + 'b'.repeat(32);

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
inject('lib/finn/audit.js', { record: async () => ({}) });
const pushed = [];
inject('lib/push.js', { hasPush: true, sendToTeam: async (m) => { pushed.push(m); }, sendToMember: async () => {}, notifyMember: async () => {}, hasFcm: false });
const sent = [];
let failText = false, failTpl = false;
let win = { state: 'closed', last: Date.now() - 30 * 3600 * 1000 };
const OPEN_MS = 24 * 3600 * 1000 - 600000;
inject('lib/journeys/window.js', { OPEN_MS, state: async () => win.state, lastInbound: async () => win.last, touch: async () => true });
let suppressed = false, kein = false;
inject('lib/journeys/consent.js', { suppressed: async () => suppressed });
inject('lib/keinWhatsapp.js', { istVermerkt: async () => kein, loesche: async () => false, merke: async () => false });
inject('lib/members.js', { readBody: async (r) => r.body || {}, rateLimit: async () => true, getMember: async () => null, ml: async () => ({}) });
const Receipts = require(path.join(ROOT, 'lib/receipts.js'));
const WAreal = require(path.join(ROOT, 'lib/whatsapp.js'));
inject('lib/whatsapp.js', Object.assign({}, WAreal, {
  hasWhatsApp: true, hasTwilio: true,
  sendText: async (to, t) => { if (failText) return { ok: false, error: 'x' }; sent.push({ kind: 'text', to, t }); return { ok: true, id: 'SMt' + sent.length }; },
  sendContentTemplate: async (to, sid, vars) => { if (failTpl) return { ok: false, error: 'x' }; sent.push({ kind: 'tuer', to, sid, vars }); return { ok: true, id: 'SMq' + sent.length }; },
  verifyTwilioSignature: () => true,
}));
const spy = { assistant: 0, lead: 0, onInbound: 0 };
let stopNext = false;
inject('lib/journeys/index.js', {
  firstDelivery: async () => true,
  onInbound: async () => { spy.onInbound++; return stopNext ? { consumed: true, kind: 'stop' } : { consumed: false }; },
  isLeadConversation: async () => true, leadTurn: async () => { spy.lead++; return { handled: true }; },
  onStatus: async () => {}, closeLeadForMember: async () => ({}),
});
inject('lib/waAssistant.js', { waLog() {}, handleInbound: async () => { spy.assistant++; } });
inject('lib/ai.js', { hasAI: true });
inject('lib/leadflow.js', { onLeadMessage: async () => {}, linkPhone: async () => {}, linkEmail: async () => {} });
inject('lib/studioReply.js', Object.assign({}, require(path.join(ROOT, 'lib/studioReply.js')), { applyMemberReply: async () => ({ ok: true }) }));
const bekannt = {};
inject('lib/waIdentity.js', { resolve: async (o) => bekannt[o.from] || { memberId: 'wa' + o.from, snapshot: { name: o.name || ('+' + o.from), phone: o.from }, via: 'lead', isLead: true }, pickTurn: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const FT = require(path.join(ROOT, 'lib/waFreitext.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const Neu = require(path.join(ROOT, 'lib/waNeu.js'));
const api = require(path.join(ROOT, 'api/team/wa-neu.js'));

async function call(body, o) {
  o = o || {};
  const r = { method: o.method || 'POST', url: '/api/team/wa-neu', headers: o.ohne ? {} : { authorization: 'Bearer ' + TOKEN }, body, on() { return this; } };
  const res = { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } };
  await api(r, res);
  let json = {}; try { json = JSON.parse(res.body || '{}'); } catch (e) {}
  return { status: res.statusCode, json };
}
let lfd = 0;
const cid = () => 'test-' + String(++lfd).padStart(8, '0');
const senden = (phone, text, x) => call(Object.assign({ action: 'senden', phone, text, client_id: cid() }, x || {}));

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const zu = () => { win = { state: 'closed', last: null }; };
  const auf = () => { win = { state: 'open', last: Date.now() }; };
  const vorgaenge = async (p) => (await Inbox.list('wa' + p)) || [];
  // Erfundene Nummern (0176 0400 0xxx)
  const P = (n) => '4917604000' + n;

  // 1) Nummern
  const N = { '0176 04000123': P('123'), '+49 176 04000123': P('123'), '0049 176/04000-123': P('123'), '+49 (0)176 04000123': P('123'), '+49 0176 04000123': P('123'),
    '4917604000123': P('123'), '17604000123': P('123'), '‪+49 176 04000123‬': P('123'), '+352 621 123 456': '352621123456', '0651 1234567': '496511234567',
    '': '', 'abc': '', '0176': '', '0176 0400012a': '', '0176 040': '', '04000123': '494000123', '65112345': '', '+0176': '', '0176040001234567': '' };
  Object.keys(N).forEach((k) => ok('1. Nummer „' + k + '“', Neu.nummer(k) === N[k], Neu.nummer(k)));
  ok('1a. Festnetz erkannt, Mobil nicht', Neu.festnetz('496511234567') && !Neu.festnetz(P('123')) && !Neu.festnetz('352621123456'));

  // 2) Emojis: nie zerschneiden, unverändert bis Twilio
  const fam = '👨‍👩‍👧', s = 'x'.repeat(1496) + fam.repeat(300);
  const t = WAreal.teile(s, 1500);
  ok('2. Emoji-Kette: Teile vollständig, kein Emoji zerschnitten', t.join('') === s && t.every((x) => x.length <= 1500 && x.replace(/^x+/, '').split(fam).join('') === ''), t.map((x) => x.length).join());
  ok('2a. normaler Text unverändert', WAreal.teile('Hallo 😀', 1500).join('|') === 'Hallo 😀');

  // 3) Schalter aus / Anmeldung
  delete process.env.WA_NEUE_NACHRICHT; process.env.WA_FREITEXT_FENSTER = '1'; auf();
  let r = await senden('017604000001', 'Hallo');
  ok('3. Schalter aus: nichts gesendet, kein Gespräch', r.json.error === 'aus' && !sent.length && !(await vorgaenge(P('001'))).length, JSON.stringify(r.json));
  r = await call(null, { method: 'GET' });
  ok('3a. Fähigkeiten: neue_nachricht aus, freitext_zu an', r.json.ok && r.json.neue_nachricht === false && r.json.freitext_zu === true);
  ok('3b. ohne Anmeldung 401', (await call({ action: 'senden' }, { ohne: true })).status === 401);
  process.env.WA_NEUE_NACHRICHT = '1';

  // 4) Fenster offen: Text direkt, Gespräch angelegt und übernommen
  const T = 'Hey 👋🏽 bis morgen! 🇩🇪 ❤️\nVon: Markus\n> kein Zitat';
  r = await senden('0176 04000001', T, { name: 'Tina Test' });
  let v = (await vorgaenge(P('001')))[0]; v = v && await Inbox.get('wa' + P('001'), v.id);
  ok('4. offen: Text samt Emojis/Zeilen unverändert direkt gesendet', r.json.ok && r.json.mode === 'direkt' && sent.length === 1 && sent[0].t === T && sent[0].to === P('001'), JSON.stringify([r.json.error, sent]));
  ok('4a. ein Gespräch, übernommen, Name gesetzt, als Mensch gekennzeichnet', v && v.takeover && v.takeover.by && v.member.name === 'Tina Test' && r.json.conversation.messages.some((m) => m.text === T && m.mensch));
  await Receipts.applyStatus('SMt1', 'delivered');
  const st = async (p, text) => { const x = (await vorgaenge(p))[0]; return (await Inbox.get('wa' + p, x.id)).messages.find((m) => m.text === text); };
  ok('4b. Zustellstatus kommt an', (await st(P('001'), T)).st === 'delivered');
  r = await senden('017604000001', 'Zweite Nachricht');
  ok('4c. zweite Nachricht landet im selben Gespräch', r.json.ok && (await vorgaenge(P('001'))).length === 1);

  // 5) Fenster zu: Türöffner, Text wartet; Türöffner-Status färbt nicht ab
  sent.length = 0; zu();
  r = await senden('+4917604000002', 'Hallo Ben, kurze Frage 🙂', { name: 'Ben Beispiel' });
  ok('5. zu: nur Türöffner raus, Text wartet', r.json.ok && r.json.mode === 'warteschlange' && sent.length === 1 && sent[0].kind === 'tuer' && sent[0].vars[1] === 'Ben' && (await FT.wartend(P('002'))) === 1, JSON.stringify([r.json.error, sent]));
  await Receipts.applyStatus('SMq1', 'delivered'); await Receipts.applyStatus('SMq1', 'read');
  ok('5a. Türöffner gelesen → Text bleibt „wartet“', (await st(P('002'), 'Hallo Ben, kurze Frage 🙂')).st === 'queued');

  // 6) Kein WhatsApp (63024): sofort Fehler am Text, Warteschlange leer, eine Notiz
  await Receipts.applyStatus('SMq1', 'undelivered', { code: 63024 });
  let m = await st(P('002'), 'Hallo Ben, kurze Frage 🙂');
  ok('6. Türöffner abgelehnt: Text „failed“ mit Code, nichts wartet mehr', m.st === 'failed' && String(m.err) === '63024' && (await FT.wartend(P('002'))) === 0, JSON.stringify(m));
  await Receipts.applyStatus('SMq1', 'failed', { code: 63024 });
  v = await Inbox.get('wa' + P('002'), (await vorgaenge(P('002')))[0].id);
  ok('6a. genau eine Notiz, sagt „kein WhatsApp“', (v.notes || []).filter((n) => /kein WhatsApp/.test(n.text)).length === 1);

  // 7) Doppelversand
  sent.length = 0; auf();
  const c1 = cid();
  const beide = await Promise.all([senden('017604000003', 'Nur einmal', { client_id: c1 }), senden('017604000003', 'Nur einmal', { client_id: c1 })]);
  ok('7. gleichzeitig zweimal gedrückt: einmal gesendet', sent.length === 1 && beide.filter((x) => x.json.ok).length >= 1, JSON.stringify(beide.map((x) => x.json.error)));
  r = await senden('017604000003', 'Nur einmal', { client_id: c1 });
  ok('7a. Wiederholung nach Netzfehler: ok, nicht erneut gesendet', r.json.ok && r.json.doppelt && sent.length === 1);
  r = await senden('0049 17604000003', 'Nur einmal');
  ok('7b. gleicher Text mit neuer Kennung: abgelehnt', r.json.error === 'doppelt' && sent.length === 1);

  // 8) STOP, kein WhatsApp, Eingaben: nichts gesendet, kein leeres Gespräch
  sent.length = 0;
  suppressed = true; r = await senden('017604000004', 'Hallo');
  ok('8. STOP gilt auch bei offenem Fenster', r.json.error === 'stop'); suppressed = false;
  kein = true; r = await senden('017604000004', 'Hallo');
  ok('8a. Nummer ohne WhatsApp', r.json.error === 'kein_whatsapp'); kein = false;
  ok('8b. falsche Nummer / leer / zu lang / keine Kennung', (await senden('12', 'x')).json.error === 'nummer' && (await senden('017604000004', '  ')).json.error === 'empty'
    && (await senden('017604000004', 'x'.repeat(4001))).json.error === 'zu_lang' && (await senden('017604000004', 'x', { client_id: '' })).json.error === 'client_id');
  zu(); process.env.WA_FREITEXT_FENSTER = ''; r = await senden('017604000004', 'Hallo');
  ok('8c. zu und Türöffner aus: abgelehnt', r.json.error === 'aus'); process.env.WA_FREITEXT_FENSTER = '1';
  ok('8d. nichts gesendet, kein Gespräch angelegt', !sent.length && !(await vorgaenge(P('004'))).length);

  // 9) Versand scheitert: neues Gespräch abgeschlossen, nochmal senden erlaubt
  failTpl = true; r = await senden('017604000005', 'Hallo'); failTpl = false;
  ok('9. Türöffner scheitert: Fehler, kein offenes Gespräch', !r.json.ok && (await vorgaenge(P('005'))).every((x) => x.status === 'abgeschlossen'), JSON.stringify(r.json));
  r = await senden('017604000005', 'Hallo');
  ok('9a. danach geht derselbe Text', r.json.ok && r.json.mode === 'warteschlange', JSON.stringify(r.json));

  // 10) Von einer anderen Person übernommen
  sent.length = 0; auf();
  v = await Inbox.addVorgang('wa' + P('006'), { type: 'whatsapp', channel: 'whatsapp', phone: P('006'), subject: 'WhatsApp', systemText: 'x', notifyTeam: false });
  await Inbox.setTakeover('wa' + P('006'), v.id, 'Gudrun');
  r = await senden('017604000006', 'Hallo');
  ok('10. andere Person führt das Gespräch: nicht dazwischenfunken, Gespräch nennen', r.json.error === 'andere_person' && r.json.id === v.id && !sent.length);

  // 11) Vorschau sendet und speichert nichts
  zu(); r = await call({ action: 'pruefen', phone: '0651 1234567' });
  ok('11. Vorschau: Fenster zu, Festnetz-Hinweis, kein Gespräch', r.json.ok && r.json.fenster === 'zu' && r.json.festnetz && !r.json.gespraech && r.json.name === null && !r.json.hindernis && !sent.length && !(await vorgaenge('496511234567')).length, JSON.stringify(r.json));
  bekannt[P('007')] = { memberId: '4711', snapshot: { name: 'Mia Mitglied' }, via: 'phone', isLead: false };
  auf(); r = await call({ action: 'pruefen', phone: '017604000007' });
  ok('11a. Vorschau: bekanntes Mitglied, Fenster offen mit Ende', r.json.mitglied && r.json.name === 'Mia Mitglied' && r.json.fenster === 'offen' && r.json.fenster_bis > Date.now(), JSON.stringify(r.json));

  process.exit(pass ? 0 : 1);
})();
