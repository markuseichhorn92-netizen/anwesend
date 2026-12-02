'use strict';
// A-0233: Aufruf des VPS-Lese-Dienstes für die MyWellness-Trainingstage (lib/mwTrainingDays).
// Zusammenzählen mit Magicline, API und Frontend: tests/teilnahme-union.test.js (A-0234).

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const MW = require(path.resolve(ROOT, 'lib/mwTrainingDays.js'));

const FROM = '2026-03-01', TO = '2026-03-16';
const MWDATES = ['2026-03-03', '2026-03-05', '2026-03-10'];

async function run() {
  let pass = true;
  const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (!c && extra ? ' -> ' + extra : '')); };
  // ── 2. Aufruf des Lese-Dienstes ──
  const realFetch = global.fetch;
  delete process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_TOKEN;
  let fetched = 0; global.fetch = async () => { fetched++; return { status: 200, json: async () => ({}) }; };
  let m = await MW.fetchTrainingDays({ id: 1001, lastName: 'Test' }, FROM, TO);
  ok('2a. ohne Umgebungsvariablen: not_configured, kein Netz', m.ok === false && m.error === 'not_configured' && fetched === 0);
  process.env.MW_BRIDGE_URL = 'https://vps.example/intern-api/mw-trainingstage'; process.env.MW_BRIDGE_TOKEN = 't'.repeat(40);
  let seen = null;
  global.fetch = async (u, o) => { seen = { u, o }; return { status: 200, json: async () => ({ ok: true, found: true, match: 'name_geburt', dates: MWDATES }) }; };
  m = await MW.fetchTrainingDays({ id: 1001, firstName: 'Erika', lastName: 'Muster', dateOfBirth: '1985-03-04T00:00:00', email: 'e@example.org' }, FROM, TO);
  const sent = seen ? JSON.parse(seen.o.body) : {};
  ok('2b. POST mit Bearer, nur Zuordnungsdaten + Zeitraum', m.ok && m.found && m.dates.length === 3 && seen.o.method === 'POST'
    && seen.o.headers.Authorization === 'Bearer ' + 't'.repeat(40) && sent.ml === '1001' && sent.geburt === '1985-03-04' && sent.from === FROM
    && Object.keys(sent).sort().join() === 'email,from,geburt,ml,nachname,to,vorname', JSON.stringify(sent));
  global.fetch = async () => ({ status: 502, json: async () => ({}) });
  m = await MW.fetchTrainingDays({ id: 1001, lastName: 'T' }, FROM, TO);
  ok('2c. Dienst antwortet 502 -> ok:false', m.ok === false && /bridge_502/.test(m.error));
  global.fetch = async () => { throw new Error('ECONNREFUSED'); };
  m = await MW.fetchTrainingDays({ id: 1001, lastName: 'T' }, FROM, TO);
  ok('2d. Dienst nicht erreichbar -> ok:false', m.ok === false && m.error === 'bridge_unreachable');
  global.fetch = async () => ({ status: 200, json: async () => ({ ok: false, error: 'mw_login' }) });
  m = await MW.fetchTrainingDays({ id: 1001, lastName: 'T' }, FROM, TO);
  ok('2e. MyWellness-Anmeldung klappt nicht -> ok:false', m.ok === false && m.error === 'mw_login');
  const src = fs.readFileSync(path.resolve(ROOT, 'lib/mwTrainingDays.js'), 'utf8');
  ok('2f. kein Logging, Zeitlimit gesetzt', !/console\./.test(src) && MW.TIMEOUT_MS <= 60000);
  global.fetch = realFetch; delete process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_TOKEN;

  console.log(pass ? 'TEILNAHME-MYWELLNESS PASS' : 'TEILNAHME-MYWELLNESS FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
