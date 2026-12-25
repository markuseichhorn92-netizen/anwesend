'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0424 WhatsApp-Bereich: Eskalation mit Grund + Zeit bleibt stehen, bis ein Mensch antwortet,
// „Zurück an Lena“ oder abgeschlossen wird – Lenas eigene Antwort („ich hole einen Kollegen“) beendet sie NICHT.
// Liste liefert escalation, waitingSince, lastSt, autoRecent. Alles mit Fakes.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
const TOKEN = 'd'.repeat(64);
process.env.LENA_TEAM_TOKEN = TOKEN;
const R = require('./_memredis').create();
inject('lib/store.js', R.store);
inject('lib/finn/audit.js', { record: async () => ({}) });
let pushes = 0;
inject('lib/push.js', { hasPush: false, sendToTeam: async () => { pushes++; }, sendToMember: async () => {}, notifyMember: async () => {} });
inject('lib/journeys/window.js', { OPEN_MS: 86e6, state: async () => 'open', lastInbound: async () => Date.now(), touch: async () => true });
inject('lib/members.js', { readBody: async (r) => r.body || {}, rateLimit: async () => true, getMember: async () => null, ml: async () => ({}) });

const Inbox = require(path.join(ROOT, 'lib/inbox.js'));
const View = require(path.join(ROOT, 'lib/teamView.js'));
const conv = require(path.join(ROOT, 'api/team/conversation.js'));
const convs = require(path.join(ROOT, 'api/team/conversations.js'));
function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(x) { this.body = x; } }; }
async function call(H, method, url, body) {
  const r = { method, url, headers: { authorization: 'Bearer ' + TOKEN }, body, on() { return this; } };
  const res = res0(); await H(r, res); let json = {}; try { json = JSON.parse(res.body || '{}'); } catch (e) {}
  return { status: res.statusCode, json };
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };
  const M = 'wa491700000';
  const v = await Inbox.addVorgang(M, { type: 'whatsapp', channel: 'whatsapp', phone: '491700000', subject: 'WhatsApp', systemText: 'x', notifyTeam: false });
  await Inbox.reply(M, v.id, 'Ich will mich beschweren', null, { notifyTeam: false });
  const t0 = (await Inbox.get(M, v.id)).messages.slice(-1)[0].at;

  // 1) Übergabe mit Grund
  await Inbox.alertTeam(M, v.id, { code: 'heikel', notiz: 'heikles Thema' });
  let g = await Inbox.get(M, v.id);
  ok('1. Eskalation gespeichert (Code, Notiz, Zeit)', g.escalation && g.escalation.code === 'heikel' && g.escalation.notiz === 'heikles Thema' && g.escalation.at > 0 && g.teamUnread === true, JSON.stringify(g.escalation));
  const at1 = g.escalation.at;

  // 2) Lena/System antwortet danach („ich hole einen Kollegen“) -> bleibt offen + ungelesen (vorher: sofort gelesen)
  await Inbox.teamReply(M, v.id, 'Alles klar – da hole ich einen Kollegen dazu.', { author: 'System' });
  g = await Inbox.get(M, v.id);
  ok('2. System-Antwort beendet Eskalation NICHT', g.escalation && g.escalation.at === at1 && g.teamUnread === true && g.teamStatus === 'neu');

  // 3) „gelesen“ allein beendet sie nicht
  await Inbox.markTeamRead(M, v.id);
  g = await Inbox.get(M, v.id);
  ok('3. Gelesen lässt Eskalation stehen', !!g.escalation && g.teamUnread === false);

  // 4) zweiter Alarm: Zeit bleibt (Wartezeit), Code wird aktualisiert, unbekannter Code -> neue_nachricht
  await Inbox.alertTeam(M, v.id, 'quatsch');
  g = await Inbox.get(M, v.id);
  ok('4. erneuter Alarm: erste Zeit bleibt, unbekannter Code = neue_nachricht', g.escalation.at === at1 && g.escalation.code === 'neue_nachricht');
  await Inbox.alertTeam(M, v.id, { code: 'mensch', notiz: 'x'.repeat(300) });
  g = await Inbox.get(M, v.id);
  ok('4a. Notiz max 120 Zeichen', g.escalation.notiz.length === 120 && g.escalation.code === 'mensch');

  // 5) Liste: escalation, waitingSince, lastSt, autoRecent
  await Inbox.appendSend(M, v.id, { text: 'Hallo Anna, schön dass du da warst!', at: Date.now() - 1000, auto: true, trigger: 'betreuung', st: 'delivered' });
  let r = await call(convs, 'GET', '/api/team/conversations');
  const it = (r.json.conversations || []).find((c) => c.id === v.id);
  ok('5. Liste: escalation mit code/at', it && it.escalation && it.escalation.code === 'mensch' && it.escalation.at === at1, JSON.stringify(it && it.escalation));
  ok('5a. Liste: waitingSince = Kundennachricht vor letzter Antwort? (Antwort kam danach -> null)', it && it.waitingSince === null, String(it && it.waitingSince));
  ok('5b. Liste: lastSt + autoRecent (Auslöser, Status, Text)', it.lastSt === 'delivered' && it.autoRecent.length === 1 && it.autoRecent[0].trigger === 'betreuung' && it.autoRecent[0].st === 'delivered' && /Hallo Anna/.test(it.autoRecent[0].text));
  await Inbox.reply(M, v.id, 'Hallo??', null, { notifyTeam: false });
  r = await call(convs, 'GET', '/api/team/conversations');
  const it2 = (r.json.conversations || []).find((c) => c.id === v.id);
  ok('5c. waitingSince = erste unbeantwortete Kundennachricht', it2.waitingSince > 0 && it2.waitingSince >= t0);
  r = await call(conv, 'GET', '/api/team/conversation?m=' + M + '&id=' + v.id);
  ok('5d. Einzelansicht: escalation', r.json.conversation && r.json.conversation.escalation && r.json.conversation.escalation.code === 'mensch');

  // 6) Übernehmen: bleibt (Grund sichtbar), Antwort über Lena-App-Schlüssel (Autor „Lena“) zählt als Mensch
  await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'takeover' });
  g = await Inbox.get(M, v.id);
  ok('6. Übernehmen lässt Grund stehen', !!g.escalation && g.takeover && g.takeover.by);
  await Inbox.teamReply(M, v.id, 'Hallo, hier Markus.', { author: 'Lena' });
  g = await Inbox.get(M, v.id);
  ok('6a. Antwort nach Übernahme beendet Eskalation (auch Autor Lena)', g.escalation === null && g.teamUnread === false);

  // 7) Zurück an Lena + Abschließen löschen
  await Inbox.alertTeam(M, v.id, 'unsicher');
  await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'release' });
  g = await Inbox.get(M, v.id);
  ok('7. Zurück an Lena löscht Eskalation', g.escalation === null && !g.takeover);
  await Inbox.alertTeam(M, v.id, 'fehler');
  await call(conv, 'POST', '/api/team/conversation', { m: M, id: v.id, action: 'close' });
  g = await Inbox.get(M, v.id);
  ok('7a. Abschließen löscht Eskalation', g.escalation === null && g.teamStatus === 'abgeschlossen');
  await Inbox.alertTeam(M, v.id, 'plan');
  await Inbox.setMeta(M, v.id, { teamStatus: 'abgeschlossen' });
  ok('7b. Status abgeschlossen löscht Eskalation', (await Inbox.get(M, v.id)).escalation === null);

  // 8) Mensch antwortet im Web-Team-Bereich (Autor = Name) -> beendet
  await Inbox.alertTeam(M, v.id, 'mensch');
  await Inbox.teamReply(M, v.id, 'Hi', { author: 'Gudrun' });
  ok('8. Antwort eines Menschen beendet Eskalation', (await Inbox.get(M, v.id)).escalation === null);

  // 9) alter Vorgang ohne Feld: escalation null, nichts bricht
  const v2 = await Inbox.addVorgang(M, { type: 'whatsapp', channel: 'whatsapp', phone: '491700000', subject: 'Alt', systemText: 'x' });
  ok('9. ohne Eskalation: View null', View.listItem(Object.assign({}, await Inbox.get(M, v2.id), { _memberId: M })).escalation === null);

  console.log(pass ? '\nALLE OK' : '\nFEHLER'); process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
