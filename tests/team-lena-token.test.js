'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// Lena-Zugang zum Team-Backend (A-0355): fester Schlüssel LENA_TEAM_TOKEN als Rolle 'lena'.
// Falscher/leerer/zu kurzer Schlüssel = 401, gesperrte Endpunkte = 401, Schreiben landet im
// Audit (ohne Schlüssel), normale Sitzungen unverändert.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';

const TOKEN = 'a'.repeat(20) + 'b'.repeat(44);   // 64 Zeichen, synthetisch
const R = require('./_memredis').create();
inject('lib/store.js', R.store);
const audits = [];
inject('lib/finn/audit.js', { record: async (e) => { audits.push(e); return e; } });

function fresh(env) {
  ['lib/teamAuth.js', 'lib/capabilities.js', 'api/team/me.js', 'api/team/journeys.js', 'api/team/impersonate.js']
    .forEach((rel) => { delete require.cache[path.resolve(ROOT, rel)]; });
  if (env == null) delete process.env.LENA_TEAM_TOKEN; else process.env.LENA_TEAM_TOKEN = env;
  return require(path.join(ROOT, 'lib/teamAuth.js'));
}
function req(method, url, tok) { return { method: method, url: url, headers: tok == null ? {} : { authorization: 'Bearer ' + tok }, on() { return this; } }; }
function res0() { return { statusCode: 0, setHeader() {}, body: null, end(x) { this.body = x; } }; }
async function call(H, method, url, tok, body) {
  const r = req(method, url, tok); if (body) r.body = body;
  const res = res0(); await H(r, res);
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') };
}

(async function () {
  let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };

  // 1) ohne Variable: Weg aus
  let TA = fresh(null);
  ok('1. ohne LENA_TEAM_TOKEN aus', !TA.hasLenaToken && (await TA.requireTeam(req('GET', '/api/team/me', TOKEN))) === null);
  // 1a) zu kurzer Wert gilt nicht
  TA = fresh('kurz');
  ok('1a. zu kurzer Schlüssel wird ignoriert', !TA.hasLenaToken && (await TA.requireTeam(req('GET', '/api/team/me', 'kurz'))) === null);

  TA = fresh(TOKEN);
  const Cap = require(path.join(ROOT, 'lib/capabilities.js'));
  const me = require(path.join(ROOT, 'api/team/me.js'));

  // 2) richtiger Schlüssel -> Rolle lena
  let r = await call(me, 'GET', '/api/team/me', TOKEN);
  ok('2. richtiger Schlüssel: 200, Rolle lena', r.status === 200 && r.json.role === 'lena' && r.json.name === 'Lena', JSON.stringify(r));
  ok('2a. Antwort enthält den Schlüssel nicht', JSON.stringify(r.json).indexOf(TOKEN) < 0);
  const s = await TA.requireTeam(req('GET', '/api/team/journeys', TOKEN));
  ok('2b. lena hat admin.manage und gilt als Admin', Cap.can(s, 'admin.manage') && TA.isAdmin(s));

  // 3) falsch / leer / abgewandelt -> 401
  r = await call(me, 'GET', '/api/team/me', 'x'.repeat(64));
  ok('3. falscher Schlüssel 401', r.status === 401);
  r = await call(me, 'GET', '/api/team/me', '');
  ok('3a. leerer Schlüssel 401', r.status === 401);
  r = await call(me, 'GET', '/api/team/me', null);
  ok('3b. ohne Kopfzeile 401', r.status === 401);
  r = await call(me, 'GET', '/api/team/me', TOKEN + 'x');
  ok('3c. Schlüssel mit Anhang 401', r.status === 401);
  r = await call(me, 'GET', '/api/team/me', TOKEN.slice(0, -1));
  ok('3d. Schlüssel zu kurz 401', r.status === 401);

  // 4) gesperrte Endpunkte
  for (const ep of ['login', 'logout', 'impersonate', 'push', 'employees']) {
    ok('4. gesperrt: ' + ep, (await TA.requireTeam(req('POST', '/api/team/' + ep, TOKEN))) === null);
  }
  const imp = require(path.join(ROOT, 'api/team/impersonate.js'));
  r = await call(imp, 'POST', '/api/team/impersonate', TOKEN, { id: '1' });
  ok('4a. Login als Mitglied über Lena-Schlüssel 401', r.status === 401);
  ok('4b. außerhalb /api/team gilt der Schlüssel nicht', (await TA.requireTeam(req('GET', '/api/member/me', TOKEN))) === null);
  ok('4c. Pfad-Tricks gelten nicht', (await TA.requireTeam(req('GET', '/api/team/../member/me', TOKEN))) === null
    && (await TA.requireTeam(req('GET', '/api/team/journeys/x', TOKEN))) === null);
  ok('4d. Abfrage-Teil stört nicht', !!(await TA.requireTeam(req('GET', '/api/team/journeys?view=kpi', TOKEN))));

  // 5) Audit: nur Schreiben, ohne Schlüssel
  audits.length = 0;
  await TA.requireTeam(req('GET', '/api/team/journeys', TOKEN));
  ok('5. Lesen erzeugt keinen Audit-Eintrag', audits.length === 0);
  process.env.JOURNEYS = '1';
  const J = require(path.join(ROOT, 'api/team/journeys.js'));
  r = await call(J, 'POST', '/api/team/journeys', TOKEN, { action: 'journey', key: 'reminder', on: true });
  ok('5a. Journey schalten über Lena-Schlüssel', r.status === 200 && r.json.ok, JSON.stringify(r));
  const a = audits[0] || {};
  ok('5b. Audit-Eintrag mit wer=lena', audits.length === 1 && a.actor && a.actor.kind === 'lena' && a.tool === 'team/journeys' && a.via === 'POST', JSON.stringify(audits));
  ok('5c. Audit ohne Schlüssel', JSON.stringify(audits).indexOf(TOKEN) < 0);
  const cfg = await require(path.join(ROOT, 'lib/journeys/config.js')).load(true);
  ok('5d. Änderung trägt „Lena“ als Bearbeiterin', cfg.updatedBy === 'Lena', cfg.updatedBy);

  // 6) normale Sitzungen unverändert
  const tok = await TA.createSession({ user: 'Tina', role: 'trainer' });
  const t = await TA.requireTeam(req('GET', '/api/team/me', tok));
  ok('6. Trainer-Sitzung bleibt Trainer', t && TA.roleOf(t) === 'trainer' && !TA.isAdmin(t) && !Cap.can(t, 'admin.manage'));
  ok('6a. Trainer-Sitzung darf weiter auf employees', !!(await TA.requireTeam(req('GET', '/api/team/employees', tok))));

  console.log(pass ? '\nteam-lena-token: alle OK' : '\nteam-lena-token: FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
