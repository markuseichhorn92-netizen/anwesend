'use strict';
// A-0576: Lena sagt nur „erledigt ✅“, wenn ein schreibendes Werkzeug wirklich Erfolg gemeldet hat.
process.env.MAGICLINE_MODE = 'mock'; process.env.NODE_ENV = 'test';
delete process.env.WA_BUCHUNG_SICHER; delete process.env.VERCEL_ENV;
const assert = require('assert'); const path = require('path'); const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
inject('lib/store.js', require('./_memredis').create().store);
const M = { id: 77, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => M });
const notes = [], stats = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async () => ({}) });
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
const AI = require('../lib/ai'); AI.hasAI = true;
const WAG = require('../lib/waAgent'); const E = require('../lib/waErfolg');

const tool = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input: input || {} }] });
const text = (t) => ({ ok: true, content: t ? [{ type: 'text', text: t }] : [] });
async function lauf(schritte, api) {
  notes.length = 0; stats.length = 0; let i = 0;
  AI.messagesRaw = async () => { const s = schritte[Math.min(i, schritte.length - 1)]; i++; return s; };
  const antwort = async () => ({ ok: api, status: api ? 200 : 409, text: async () => JSON.stringify(api ? { ok: true, success: true } : { ok: false, error: 'slot_taken' }), json: async () => (api ? { ok: true } : { ok: false, error: 'slot_taken' }) });
  global.fetch = antwort;
  return WAG.tryAction({ req: { headers: { host: 'x.test' } }, memberId: 77, question: 'Sag bitte meinen Termin am Montag ab', history: [], health: false, vorgangId: 'V1' });
}
const AB = tool('cancel_appointment', { bookingId: '123' });
const AUS = { ok: false, error: 'throttled' };
(async () => {
  // Buchhaltung für sich
  let b = E.buch(); assert(!b.schluss().ok); b.merke('list_appointments', { ok: true }); assert(!b.schluss().ok, 'Lesen ist kein Erfolg');
  b.merke('book_appointment', { ok: false }); assert(!/✅/.test(b.schluss().text)); b.merke('book_appointment', { ok: true }); assert(b.schluss().ok, 'zweiter Versuch geglückt');
  b.merke('log_food', { ok: false }); assert(/Ernährungstagebuch/.test(b.schluss().text) && !/✅/.test(b.schluss().text));
  b = E.buch(); ['book_appointment'].forEach((n) => { b.merke(n, null); b.merke(n, undefined); }); assert(!b.schluss().ok);

  let r = await lauf([AB, AUS], false);
  assert(r.handled && !/✅|erledigt\./.test(r.text) && /nicht geklappt/.test(r.text), 'gescheitert + Modell fällt aus: ' + r.text);
  assert(notes.some((n) => /Terminabsage/.test(n)) && stats.includes('wa_aktion_fehlgeschlagen'), 'Notiz + Zähler');
  r = await lauf([AB, text('')], false); assert(!/✅/.test(r.text), 'gescheitert + kein Text: ' + r.text);
  r = await lauf([AB], false); assert(!/✅/.test(r.text), 'gescheitert, 6 Runden ohne Ende: ' + r.text);
  r = await lauf([tool('list_appointments'), AUS], true); assert(!/✅/.test(r.text), 'nur gelesen: ' + r.text);
  r = await lauf([AB, AUS], true); assert(/erledigt. ✅/.test(r.text), 'echter Erfolg: ' + r.text); assert(notes.every((n) => !/Nicht geklappt/.test(n)));
  r = await lauf([AB, text('')], true); assert(/✅/.test(r.text));
  r = await lauf([AUS], true); assert(r.handled === false, 'ohne Werkzeug bleibt es beim bisherigen Weg');
  console.log('erledigt-nur-bei-erfolg-a0576: ok'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
