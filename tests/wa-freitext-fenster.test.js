'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0553 Freitext nach Ablauf des 24-h-Fensters: Fensterprüfung, Türöffner, Warteschlange, Auslieferung bei Antwort/Knopf,
// Verfall nach 72 h, Doppelversand-Schutz, STOP/Sperrliste, kein WhatsApp, Schalter aus. Alles mit Fakes – nichts geht ins Netz.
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
inject('lib/receipts.js', { track: async () => {}, applyStatus: async () => {} });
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
const ident = { memberId: 'wa491511234', snapshot: { name: 'Anna Test' }, isLead: true };
inject('lib/waIdentity.js', { resolve: async () => ident, pickTurn: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const KV = require(path.join(ROOT, 'lib/finn/kv.js'));
const FT = require(path.join(ROOT, 'lib/waFreitext.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const hook = require(path.join(ROOT, 'api/whatsapp-twilio.js'));

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
async function call(body) {
  const r = { method: 'POST', url: '/api/team/conversation', headers: { authorization: 'Bearer ' + TOKEN }, body, on() { return this; } };
  const res = res0(); await conv(r, res);
  let json = {}; try { json = JSON.parse(res.body || '{}'); } catch (e) {}
  return { status: res.statusCode, json };
}
async function inbound(params) {
  const raw = new URLSearchParams(params).toString();
  const r = { method: 'POST', url: '/api/whatsapp-twilio', headers: { host: 'x' }, on(ev, f) { if (ev === 'data') setTimeout(() => f(raw), 0); if (ev === 'end') setTimeout(f, 5); return this; } };
  const res = res0(); await hook(r, res); return res;
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const M = 'wa491511234', P = '491511234';
  const base = { From: 'whatsapp:+491511234', Body: 'Hallo', MessageSid: 'SMa1', ProfileName: 'Anna' };
  const v = await Inbox.addVorgang(M, { type: 'whatsapp', channel: 'whatsapp', phone: P, subject: 'WhatsApp', systemText: 'x', notifyTeam: false });
  await Inbox.setMemberSnapshot(M, v.id, { name: 'Anna Test' });
  const reply = (text) => call({ m: M, id: v.id, action: 'reply', text: text, strict: true });
  const msgOf = async (needle) => (await Inbox.get(M, v.id)).messages.find((x) => x.from === 'team' && x.text === needle);
  const zu = () => { win = { state: 'closed', last: Date.now() - 30 * 3600 * 1000 }; };
  const auf = () => { win = { state: 'open', last: Date.now() }; };
  const neuTuer = () => KV.del('ft:tuer:' + P);

  // 0) Schalter aus (Standard) = wie vorher
  delete process.env.WA_FREITEXT_FENSTER;
  let r = await reply('Hallo, kurz was');
  ok('0. Schalter aus: Fenster zu → window_closed, nichts gesendet', r.status === 409 && r.json.error === 'window_closed' && sent.length === 0, JSON.stringify(r.json));
  ok('0a. Schalter aus: Modul tut nichts', (await FT.einreihen({ memberId: M, vorgangId: v.id, phone: P, text: 'x' })).error === 'aus' && (await FT.zustellen({ phone: P })).delivered === 0);

  process.env.WA_FREITEXT_FENSTER = '1';

  // 1) Fenster offen: direkter Freitext, kein Türöffner
  auf();
  r = await reply('Direkt raus');
  ok('1. Fenster offen: Freitext direkt, kein Türöffner', r.json.ok && sent.length === 1 && sent[0].kind === 'text' && sent[0].t === 'Direkt raus' && (await FT.wartend(P)) === 0, JSON.stringify(sent));

  // 2) Fenster zu: Türöffner statt Freitext, Text wartet
  sent.length = 0; zu();
  r = await reply('Dein Beitrag ist angepasst – magst du kurz schauen?');
  ok('2. Fenster zu: nur Türöffner gesendet (Vorname als {{1}}), Freitext NICHT', r.json.ok && sent.length === 1 && sent[0].kind === 'tuer' && sent[0].sid === process.env.WA_FREITEXT_TUER_SID && sent[0].vars[1] === 'Anna', JSON.stringify(sent));
  ok('2a. Text wartet, Nachricht im Verlauf als „queued“', (await FT.wartend(P)) === 1 && (await msgOf('Dein Beitrag ist angepasst – magst du kurz schauen?')).st === 'queued');

  // 3) Zweiter Text: kein zweiter Türöffner; gleicher Text zweimal: nur einmal
  r = await reply('Und noch etwas: Dienstag bleibt zu.');
  ok('3. zweiter Text: kein zweiter Türöffner, 2 wartend', r.json.ok && sent.filter((x) => x.kind === 'tuer').length === 1 && (await FT.wartend(P)) === 2);
  r = await reply('Und noch etwas: Dienstag bleibt zu.');
  ok('3a. identischer Text doppelt abgeschickt: nicht doppelt eingereiht', r.json.ok && (await FT.wartend(P)) === 2 && sent.filter((x) => x.kind === 'tuer').length === 1);

  // 4) Kunde tippt den Knopf: alles in Reihenfolge ausgeliefert, Lena schweigt, jeder Text genau einmal
  const lead0 = spy.lead, ass0 = spy.assistant;
  auf();
  await inbound({ From: 'whatsapp:+491511234', Body: 'Nachricht anzeigen', ButtonText: 'Nachricht anzeigen', ButtonPayload: 'fi_freitext_tuer_v1_1', MessageSid: 'SMb1' });
  const texts = sent.filter((x) => x.kind === 'text').map((x) => x.t);
  ok('4. Knopf: beide Texte raus, in Reihenfolge', texts.length === 2 && texts[0].startsWith('Dein Beitrag') && texts[1].startsWith('Und noch etwas'), JSON.stringify(texts));
  ok('4a. Knopf allein: Lena antwortet nicht (kein Lead-/Assistent-Aufruf)', spy.lead === lead0 && spy.assistant === ass0);
  ok('4b. Verlauf „sent“, Warteschlange leer', (await msgOf('Dein Beitrag ist angepasst – magst du kurz schauen?')).st === 'sent' && (await FT.wartend(P)) === 0);
  await inbound({ From: 'whatsapp:+491511234', Body: 'Nachricht anzeigen', ButtonPayload: 'fi_freitext_tuer_v1_1', MessageSid: 'SMb2' });
  ok('4c. Knopf nochmal: nichts doppelt', sent.filter((x) => x.kind === 'text').length === 2);

  // 5) Parallele Zustellung (zwei Webhooks gleichzeitig): genau einmal
  sent.length = 0; zu(); await neuTuer();
  await reply('Parallel-Test');
  const par = await Promise.all([FT.zustellen({ phone: P }), FT.zustellen({ phone: P })]);
  ok('5. gleichzeitig zwei Antworten: Text genau einmal gesendet', sent.filter((x) => x.kind === 'text').length === 1 && par[0].delivered + par[1].delivered === 1, JSON.stringify(par));

  // 6) Freie Antwort statt Knopf: Text geht raus UND normaler Weg läuft weiter
  sent.length = 0; await neuTuer(); zu();
  await reply('Frage zu deinem Termin');
  const l1 = spy.lead; auf();
  await inbound({ From: 'whatsapp:+491511234', Body: 'ja gerne, wann?', MessageSid: 'SMc1' });
  ok('6. freie Antwort: wartender Text geht raus, normaler Weg läuft weiter', sent.some((x) => x.kind === 'text' && x.t === 'Frage zu deinem Termin') && spy.lead === l1 + 1);

  // 7) Verfall nach 72 h: nichts wird gesendet, EINE Meldung, Vorschlag E-Mail/SMS
  sent.length = 0; pushed.length = 0; await neuTuer(); zu();
  await reply('Wird nie gelesen');
  const t0 = Date.now();
  let a = await FT.aufraeumen(t0 + 71 * 3600 * 1000);
  ok('7. nach 71 h: noch nichts verfallen', a.verfallen === 0 && (await FT.wartend(P)) === 1);
  a = await FT.aufraeumen(t0 + 73 * 3600 * 1000);
  const vv = await Inbox.get(M, v.id);
  ok('7a. nach 73 h: verfallen, nie gesendet, genau eine Meldung', a.verfallen === 1 && !sent.some((x) => x.t === 'Wird nie gelesen') && pushed.length === 1 && (await msgOf('Wird nie gelesen')).st === 'failed', JSON.stringify({ a, pushed: pushed.length }));
  ok('7b. Notiz nennt E-Mail/SMS als Vorschlag', (vv.notes || []).some((n) => /E-Mail oder SMS/.test(n.text)) && vv.teamUnread === true);
  a = await FT.aufraeumen(t0 + 80 * 3600 * 1000);
  ok('7c. zweiter Lauf: keine zweite Meldung', a.verfallen === 0 && pushed.length === 1);
  auf();
  const z = await FT.zustellen({ phone: P, now: t0 + 90 * 3600 * 1000 });
  ok('7d. späte Antwort: nichts Altes ausgeliefert', z.delivered === 0 && !sent.some((x) => x.t === 'Wird nie gelesen'));

  // 8) Späte Kundenantwort zwischen Ablauf und Zeitgeber: nicht senden, eine Meldung
  sent.length = 0; pushed.length = 0; await neuTuer(); zu();
  await reply('Zu spät');
  const z2 = await FT.zustellen({ phone: P, now: Date.now() + 73 * 3600 * 1000 });
  ok('8. Antwort nach 72 h: verfallen statt gesendet, eine Meldung', z2.delivered === 0 && z2.expired === 1 && pushed.length === 1 && !sent.some((x) => x.t === 'Zu spät'));
  await FT.aufraeumen(Date.now() + 100 * 3600 * 1000);
  ok('8a. Zeitgeber danach: keine zweite Meldung', pushed.length === 1);

  // 9) STOP: Sperrliste beim Einreihen, Verwerfen beim STOP, Nachprüfung beim Ausliefern
  sent.length = 0; pushed.length = 0; await neuTuer(); zu();
  suppressed = true;
  r = await reply('Trotz STOP');
  ok('9. Kunde auf Sperrliste: kein Türöffner, kein Text, nichts gespeichert', r.json.ok === false && sent.length === 0 && (await FT.wartend(P)) === 0 && !(await msgOf('Trotz STOP')));
  suppressed = false;
  await reply('Vor dem STOP geschrieben'); sent.length = 0;
  stopNext = true; auf();
  await inbound({ From: 'whatsapp:+491511234', Body: 'STOP', MessageSid: 'SMs1' });
  stopNext = false;
  ok('9a. STOP des Kunden verwirft den wartenden Text, es geht nichts raus', (await FT.wartend(P)) === 0 && sent.length === 0 && (await msgOf('Vor dem STOP geschrieben')).st === 'failed');
  await neuTuer(); zu();
  await reply('Nochmal vor STOP'); sent.length = 0; suppressed = true; auf();
  const z3 = await FT.zustellen({ phone: P });
  suppressed = false;
  ok('9b. Sperre zwischen Einreihen und Antwort: nichts ausgeliefert', z3.delivered === 0 && z3.verworfen === 1 && sent.length === 0);

  // 10) Fehlerfälle
  sent.length = 0; await neuTuer(); zu();
  failTpl = true; r = await reply('Türöffner kaputt'); failTpl = false;
  ok('10. Türöffner scheitert: nichts gespeichert, nichts gesendet, window_closed', r.json.ok === false && (await FT.wartend(P)) === 0 && !(await msgOf('Türöffner kaputt')));
  r = await reply('Türöffner kaputt');
  ok('10a. danach Wiederholung möglich (keine Sperre hängt)', r.json.ok === true && sent.filter((x) => x.kind === 'tuer').length === 1);
  failText = true; auf();
  let zz = await FT.zustellen({ phone: P });
  ok('10b. Senden scheitert 1×: bleibt in der Warteschlange', zz.delivered === 0 && (await FT.wartend(P)) === 1);
  zz = await FT.zustellen({ phone: P }); failText = false;
  ok('10c. Senden scheitert 2×: aufgegeben, nicht endlos', zz.failed === 1 && (await FT.wartend(P)) === 0 && (await msgOf('Türöffner kaputt')).st === 'failed');
  delete process.env.WA_FREITEXT_TUER_SID; zu(); const n0 = sent.length;
  r = await reply('Ohne Vorlage');
  ok('10d. ohne genehmigte Türöffner-Vorlage: wie bisher window_closed', r.json.error === 'window_closed' && sent.length === n0);
  process.env.WA_FREITEXT_TUER_SID = 'HX' + 'b'.repeat(32);
  kein = true; r = await reply('Kein WhatsApp'); kein = false;
  ok('10e. Nummer ohne WhatsApp (A-0505): nichts gesendet', r.json.ok === false && !(await msgOf('Kein WhatsApp')));

  // 11) Obergrenze
  await neuTuer(); await FT.verwerfen(P, 'test');
  const rr = []; for (let i = 0; i < 5; i++) rr.push((await reply('Text ' + i)).json.ok);
  ok('11. höchstens 3 wartende Texte je Nummer', rr.filter(Boolean).length === 3, JSON.stringify(rr));

  // 12) Kleinkram
  ok('12. Vorname: Sonderzeichen/leer → neutral', FT.vornameOf('Anna Test') === 'Anna' && FT.vornameOf('') === 'zusammen' && FT.vornameOf('{{1}} x') === 'zusammen' && FT.vornameOf('Zoë-Marie K') === 'Zoë-Marie');
  ok('12a. Knopf nur über Knopf-ID erkannt', FT.istTuerKnopf({ payload: 'fi_freitext_tuer_v2_1' }) && !FT.istTuerKnopf({ payload: '', text: 'Nachricht anzeigen' }) && !FT.istTuerKnopf({ payload: 'fi_storno_probe_v1_1' }));

  console.log(pass ? '\nA-0553 Freitext-Fenster: alles grün' : '\nA-0553 Freitext-Fenster: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
