'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0547: Willkommens-/Zugangsmail bei CONTRACT_CREATED nur für NEUE Mitglieder; Team-Knopf setzt den
// Dedup-Merker; Webhook-Wiederholung bleibt einmalig. Nur erfundene Daten, kein Netz, kein Versand.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

process.env.MAGICLINE_WEBHOOK_KEY = 'testsecret';
delete process.env.WELCOME_NUR_NEUE;

const KV = new Map(), LISTS = new Map();
inject('lib/store.js', {
  hasStore: true,
  redisPipeline: async (cmds) => cmds.map((c) => {
    const op = String(c[0]).toUpperCase(), k = String(c[1]);
    if (op === 'GET') return KV.has(k) ? KV.get(k) : null;
    if (op === 'SET') { if (c.includes('NX') && KV.has(k)) return null; KV.set(k, String(c[2])); return 'OK'; }
    if (op === 'INCR') { const n = (parseInt(KV.get(k), 10) || 0) + 1; KV.set(k, String(n)); return n; }
    if (op === 'DEL') { KV.delete(k); return 1; }
    if (op === 'LPUSH') { if (!LISTS.has(k)) LISTS.set(k, []); LISTS.get(k).unshift(String(c[2])); return 1; }
    if (op === 'LRANGE') return LISTS.get(k) || [];
    return 'OK';
  }),
});
const NOW = Date.parse('2026-12-21T10:00:00Z');
const VERTRAEGE = {
  '9001': [{ conclusionDate: '2026-12-21', startDate: '2027-01-01' }],                                   // neu
  '9002': [{ conclusionDate: '2024-03-02' }, { conclusionDate: '2026-12-21' }],                          // Tarifwechsel
  '9003': null,                                                                                         // API-Fehler
};
const mails = [];
inject('lib/members.js', {
  ml: async (m, p) => { const id = (p.match(/customers\/(\d+)\/contracts/) || [])[1]; const v = VERTRAEGE[id]; return v ? { status: 200, json: v } : { status: 500, json: null }; },
  getMember: async (id) => ({ id: id, firstName: 'Testa', email: 'test' + id + '@example.invalid' }),
  publicProfile: (m) => ({ firstName: m.firstName, email: m.email, customerNumber: '1' + m.id }),
  rateLimit: async () => true,
  readBody: async (req) => req.body,
  getSession: async () => null,
});
inject('lib/mail.js', { hasMail: true, sendMailRaw: async (o) => { mails.push(o.to); return { ok: true }; } });
inject('lib/emailTemplate.js', { renderEmail: () => ({ text: 't', html: 'h' }) });
inject('lib/magic.js', { memberLink: async () => 'https://example.invalid/x' });
inject('lib/journeys/index.js', { config: () => ({ on: () => false }) });
const joins = [];
inject('lib/newMembers.js', { recordJoin: async (id) => { joins.push(String(id)); } });
inject('lib/finn/events.js', { ingest: async () => null, finish: async () => {}, emit: async () => {}, stats: async () => ({}) });
inject('lib/finn/automations.js', { register: () => {} });
inject('lib/mlWebhookLog.js', { record: async () => {}, summary7d: async () => ({}) });
inject('lib/journeys/autotick.js', { maybe: () => {} });

const W = require('../lib/welcome');
const { handleWebhook } = require('../api/webhooks/magicline');

let pass = true;
function ok(name, cond, info) { console.log((cond ? '✓ ' : '✗ ') + name + (cond ? '' : ('  ' + (info || '')))); if (!cond) pass = false; }
function post(body) {
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/api/webhooks/magicline', headers: { 'x-api-key': 'testsecret' }, query: {},
      on(ev, cb) { if (ev === 'data') setImmediate(() => cb(JSON.stringify(body))); if (ev === 'end') setImmediate(() => setImmediate(cb)); } };
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, json: JSON.parse(s) }); } };
    handleWebhook(req, res);
  });
}
const ev = (id) => ({ entityId: id, uuid: 'u-' + id + '-' + Math.random(), payload: [{ type: 'CONTRACT_CREATED', timestamp: NOW, content: {} }] });

async function run() {
  ok('1. frühester Abschluss = ältester Vertrag', W.fruehesterAbschluss(VERTRAEGE['9002']) === '2024-03-02');
  ok('2. neu (heute abgeschlossen) -> true', (await W.istNeumitglied('9001', NOW)) === true);
  ok('3. Tarifwechsel Bestandsmitglied -> false', (await W.istNeumitglied('9002', NOW)) === false);
  ok('4. API-Fehler -> unbekannt (null)', (await W.istNeumitglied('9003', NOW)) === null);

  let r = await post(ev('9001'));
  ok('5. Neumitglied: Mail + Zuletzt beigetreten', r.json.summary[0].action === 'welcome_sent' && mails.length === 1 && joins.includes('9001'), JSON.stringify(r.json));
  r = await post(ev('9001'));
  ok('6. zweite Zustellung (andere Kennung): keine zweite Mail', r.json.summary[0].action === 'welcome_already_sent' && mails.length === 1, JSON.stringify(r.json));
  r = await post(ev('9002'));
  ok('7. Bestandsmitglied: keine Mail, nicht in Zuletzt beigetreten', r.json.summary[0].action === 'welcome_bestand' && mails.length === 1 && !joins.includes('9002'), JSON.stringify(r.json));
  r = await post(ev('9003'));
  ok('8. unbekannt (API-Fehler): wie bisher senden', r.json.summary[0].action === 'welcome_sent' && mails.length === 2);

  process.env.WELCOME_NUR_NEUE = '0';
  r = await post(ev('9002'));
  ok('9. Schalter 0 = altes Verhalten (Bestand bekommt Mail)', r.json.summary[0].action === 'welcome_sent' && mails.length === 3);
  delete process.env.WELCOME_NUR_NEUE;

  // Team-Knopf vor dem Webhook: Merker gesetzt -> Webhook schickt nicht nochmal.
  VERTRAEGE['9004'] = [{ conclusionDate: '2026-12-21' }];
  const s = await W.sendAccessInfoMail('9004'); if (s.sent) await W.markWelcomed('9004');
  r = await post(ev('9004'));
  ok('10. Team-Knopf zuerst, dann Webhook: nur eine Mail', r.json.summary[0].action === 'welcome_already_sent' && mails.filter((m) => /9004/.test(m)).length === 1, JSON.stringify(r.json));

  console.log(pass ? 'VERTRAG-NEU-A0547 PASS' : 'VERTRAG-NEU-A0547 FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
