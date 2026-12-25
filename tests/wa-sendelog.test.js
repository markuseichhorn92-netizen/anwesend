'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0381 WhatsApp-Sendeprotokoll: Direktsendungen (Twilio vom VPS) erscheinen als Verlauf je Nummer, mit Auslöser + Zustellstatus.
// Alles mit Fakes – kein Netz.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
const TOKEN = 'd'.repeat(64);
process.env.LENA_TEAM_TOKEN = TOKEN;

const R = require('./_memredis').create();
inject('lib/store.js', R.store);
inject('lib/finn/audit.js', { record: async () => ({}) });
inject('lib/push.js', { hasPush: false, sendToTeam: async () => { pushed++; }, sendToMember: async () => {}, notifyMember: async () => { pushed++; } });
let pushed = 0;
inject('lib/journeys/window.js', { OPEN_MS: 1, state: async () => 'closed', lastInbound: async () => 0, touch: async () => true });
inject('lib/members.js', { readBody: async (r) => r.body || {}, rateLimit: async () => true, getMember: async () => null, ml: async () => ({}) });
let ident = (msg) => ({ memberId: 'wa' + msg.from, snapshot: { name: '+' + msg.from, phone: msg.from, lead: true }, isLead: true });
let resolves = 0;
inject('lib/waIdentity.js', { resolve: async (msg) => { resolves++; return ident(msg); }, pickTurn: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const Receipts = require(path.join(ROOT, 'lib/receipts.js'));
const convs = require(path.join(ROOT, 'api/team/conversations.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const slog = require(path.join(ROOT, 'api/team/wa-sendelog.js'));

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
async function call(H, method, url, body, tok) {
  const r = { method, url, headers: { authorization: 'Bearer ' + (tok === undefined ? TOKEN : tok) }, body, on() { return this; } };
  const res = res0(); await H(r, res);
  let json = {}; try { json = JSON.parse(res.body || '{}'); } catch (e) {}
  return { status: res.statusCode, json, res };
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const T0 = Date.now() - 3600e3;
  const P = '491701112222';
  const E1 = { phone: '+' + P, text: 'Hi Amina, dein Termin ist eingetragen: Probetraining am 17.12. um 19:30 Uhr.', sid: 'SM' + 'a'.repeat(32), trigger: 'bestaetigung', at: T0, status: 'delivered', name: '' };

  // 1) Eintrag legt Verlauf an, ohne Team-Alarm
  let r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E1] });
  ok('1. neu eingetragen', r.json.ok && r.json.neu === 1, JSON.stringify(r.json));
  ok('1a. kein Push', pushed === 0);
  let li = (await call(convs, 'GET', '/api/team/conversations')).json.conversations.find((c) => c.memberId === 'wa' + P);
  ok('1b. Liste: WhatsApp-Verlauf, nicht ungelesen, letzte = automatisch/bestaetigung', li && li.channel === 'whatsapp' && li.teamUnread === false && li.lastAuto === true && li.lastTrigger === 'bestaetigung' && li.lastFrom === 'team', JSON.stringify(li));
  let g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  const m1 = g.messages[0];
  ok('1c. voller Text, Status zugestellt, auto, Auslöser, Autor Lena', g.messages.length === 1 && m1.text === E1.text && m1.st === 'delivered' && m1.auto && m1.trigger === 'bestaetigung' && m1.author === 'Lena' && m1.at === T0, JSON.stringify(m1));
  ok('1d. Team-Status unverändert (nicht „neu“)', g.teamStatus === 'wartet' && g.teamUnread === false);

  // 2) Wiederholung (gleiche SID) = kein Doppel, Status wird nachgezogen
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [Object.assign({}, E1, { status: 'read' })] });
  ok('2. gleiche SID: bekannt', r.json.bekannt === 1 && r.json.neu === 0, JSON.stringify(r.json));
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('2a. weiterhin 1 Nachricht, Status read', g.messages.length === 1 && g.messages[0].st === 'read', JSON.stringify(g.messages));

  // 3) zweite Sendung an dieselbe Nummer -> derselbe Verlauf
  const E2 = { phone: P, text: 'Hi Amina, kleine Erinnerung: heute 19:30 Uhr.', sid: 'SM' + 'b'.repeat(32), trigger: 'erinnerung', at: T0 + 60e3, status: 'sent' };
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E2] });
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('3. gleiche Nummer = gleicher Verlauf, 2 Nachrichten in Reihenfolge', r.json.neu === 1 && g.messages.length === 2 && g.messages[1].trigger === 'erinnerung', JSON.stringify(r.json));
  const all = (await call(convs, 'GET', '/api/team/conversations')).json.conversations.filter((c) => c.memberId === 'wa' + P);
  ok('3a. nur ein Gespräch je Nummer', all.length === 1);

  // 4) Zustellstatus später über den vorhandenen Twilio-Rückruf (Receipts) – Nachricht ist verfolgt
  await Receipts.applyStatus(E2.sid, 'delivered', {});
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('4. Receipts zieht Status nach (delivered)', g.messages[1].st === 'delivered', JSON.stringify(g.messages[1]));
  await Receipts.applyStatus(E2.sid, 'undelivered', { code: '63016' });   // „zugestellt“ wird nie von „Fehler“ überschrieben
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('4a. zugestellt bleibt zugestellt', g.messages[1].st === 'delivered');

  // 5) Fehlerstatus mit Code
  const E3 = { phone: P, text: 'Noch eine', sid: 'SM' + 'c'.repeat(32), trigger: 'hunter', at: T0 + 120e3, status: 'undelivered', code: '63016' };
  await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E3] });
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  const m3 = g.messages[2];
  ok('5. Fehler: st=failed + Code 63016, Hunter automatisch', m3.st === 'failed' && m3.err === '63016' && m3.trigger === 'hunter' && m3.auto, JSON.stringify(m3));

  // 6) Handversand: nicht „automatisch“, Autor Team
  const E4 = { phone: P, text: 'Persönliche Nachricht', sid: 'SM' + 'd'.repeat(32), trigger: 'hand', at: T0 + 180e3, status: 'sent' };
  await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E4] });
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('6. hand: auto=false, Autor Team', g.messages[3].auto === false && g.messages[3].author === 'Team' && g.messages[3].trigger === 'hand');

  // 7) vom Postfach selbst gesendet (verfolgt über rcpt:) -> nicht doppelt
  const vv = await Inbox.teamReply('wa' + P, li.id, 'Aus dem Postfach', { author: 'Team' });
  const own = vv.messages[vv.messages.length - 1]; await Receipts.track('SM' + 'e'.repeat(32), { m: 'wa' + P, v: li.id, at: own.at });
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [{ phone: P, text: 'Aus dem Postfach', sid: 'SM' + 'e'.repeat(32), trigger: 'team', at: own.at, status: 'delivered' }] });
  g = (await call(conv, 'GET', '/api/team/conversation?m=wa' + P + '&id=' + li.id)).json.conversation;
  ok('7. Postfach-eigene Sendung (SID bekannt) nicht doppelt, Status nachgezogen', r.json.bekannt === 1 && g.messages.filter((m) => m.text === 'Aus dem Postfach').length === 1 && g.messages[g.messages.length - 1].st === 'delivered', JSON.stringify(r.json));
  // 7a) gleicher Text, andere (unverfolgte) SID, ±5 min -> doppelt
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [{ phone: P, text: 'Aus dem Postfach', sid: 'SM' + 'f'.repeat(32), trigger: 'team', at: own.at + 30e3 }] });
  ok('7a. gleicher Text im selben Verlauf ±5 min = doppelt', r.json.doppelt === 1 && r.json.neu === 0, JSON.stringify(r.json));

  // 8) ungültig + Obergrenze + Auth + Datenschutz
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [{ phone: '12', text: 'x', sid: 'SM1' }, { phone: P, text: '', sid: 'SM' + 'g'.repeat(32) }, { phone: P, text: 'x', sid: '../../x' }] });
  ok('8. ungültige Einträge abgelehnt', r.json.ungueltig === 3 && r.json.neu === 0, JSON.stringify(r.json));
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: new Array(41).fill(E1) });
  ok('8a. mehr als 40 → 413', r.status === 413);
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E1] }, 'x'.repeat(64));
  ok('8b. ohne Schlüssel 401', r.status === 401);
  r = await call(slog, 'GET', '/api/team/wa-sendelog');
  ok('8c. GET 405', r.status === 405);
  ok('8d. Antwort ohne Nummern/Text', !/\d{9,}/.test(JSON.stringify((await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E1] })).json)));

  // 9) Mitglied: Zuordnung wie eingehend (memberId aus waIdentity)
  ident = (msg) => ({ memberId: '4711', snapshot: { name: 'Julia Test', nr: '1', initials: 'JT', phone: msg.from }, isLead: false });
  await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [{ phone: '491722223333', text: 'Hallo Julia', sid: 'SM' + 'h'.repeat(32), trigger: 'bestaetigung', at: T0 }] });
  li = (await call(convs, 'GET', '/api/team/conversations')).json.conversations.find((c) => c.memberId === '4711');
  ok('9. Mitglied: Verlauf unter echter Kunden-ID mit Namen', li && li.member && li.member.name === 'Julia Test', JSON.stringify(li));
  ok('9a. Verlauf-Marker: Gespräch wird bei späterer Kundenantwort weiterverwendet (offen)', li.teamStatus === 'wartet');

  // 10) Rückweg: nur Protokoll-Einträge verschwinden, Postfach-eigene Nachrichten bleiben
  const eigen = (await Inbox.get('wa' + P, (await call(convs, 'GET', '/api/team/conversations')).json.conversations.find((c) => c.memberId === 'wa' + P).id)).messages.filter((m) => m.text === 'Aus dem Postfach').length;
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { entfernen: true });
  const after = (await call(convs, 'GET', '/api/team/conversations')).json.conversations;
  const l2 = after.find((c) => c.memberId === 'wa' + P), l3 = after.find((c) => c.memberId === '4711');
  ok('10. entfernen: Protokoll-Nachrichten weg, eigene bleiben, leerer Verlauf abgeschlossen', r.json.ok && r.json.entfernt >= 5 && r.json.verlaeufe === 1 && eigen === 1 && l2 && l2.msgCount === 1 && l3 && l3.teamStatus === 'abgeschlossen', JSON.stringify([r.json, l2 && l2.msgCount, l3 && l3.teamStatus]));
  r = await call(slog, 'POST', '/api/team/wa-sendelog', { eintraege: [E1] });
  ok('10a. nach Rückweg kein Wiedereintrag (Sperre bleibt)', r.json.bekannt === 1 && r.json.neu === 0, JSON.stringify(r.json));

  console.log(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
