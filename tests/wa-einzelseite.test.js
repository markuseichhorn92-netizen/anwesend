'use strict';
// A-0337 Teil 3 – Einzelseiten-Modus für Aktions-Links (?alt=…):
// Der Link öffnet nur noch GENAU EINE Aufgabe. Die Sitzung trägt den Scope serverseitig,
// M.getSession lässt sie nur an die Endpunkte dieser Aufgabe, sie läuft nach 30 Min ab,
// „Fertig" beendet sie. Eine volle Sitzung per Link gibt es nicht mehr.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const kv = new Map();
const ttls = new Map();
async function redisPipeline(cmds) {
  return cmds.map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') return kv.has(c[1]) ? kv.get(c[1]) : null;
    if (op === 'SET') { kv.set(c[1], String(c[2])); if (String(c[3] || '').toUpperCase() === 'EX') ttls.set(c[1], Number(c[4])); return 'OK'; }
    if (op === 'DEL') { const had = kv.delete(c[1]); return had ? 1 : 0; }
    if (op === 'INCR') { const n = Number(kv.get(c[1]) || 0) + 1; kv.set(c[1], String(n)); return n; }
    if (op === 'EXPIRE' || op === 'SREM' || op === 'SADD') return 1;
    if (op === 'SMEMBERS') return [];
    return null;
  });
}
const inject = (rel, exports) => {
  const p = path.resolve(ROOT, rel);
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
};
inject('lib/store.js', { hasStore: true, redisPipeline, TZ: 'Europe/Berlin' });
inject('lib/push.js', { hasPush: false, unregisterToken: async () => {}, unregisterTeamToken: async () => {} });

const M = require(path.join(ROOT, 'lib/members.js'));
const LS = require(path.join(ROOT, 'lib/linkScope.js'));
const AL = require(path.join(ROOT, 'lib/actionlink.js'));
const H_LOGIN = require(path.join(ROOT, 'api/member/action-login.js'));
const H_UPDATE = require(path.join(ROOT, 'api/member/update.js'));
const H_LOGOUT = require(path.join(ROOT, 'api/member/logout.js'));

// Mitglied aus Magicline nachgebaut (nur Geburtsdatum wird gebraucht).
let memberLookup = true;
M.getMember = async (id) => (memberLookup && id === 'M42' ? { id: 'M42', dateOfBirth: '1990-04-12' } : null);

function res0() { return { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, body: null, end(s) { this.body = s; } }; }
async function call(handler, { method = 'POST', token, body, url = '/' } = {}) {
  const r = res0();
  const req = { method, url, headers: token ? { authorization: 'Bearer ' + token } : {}, socket: { remoteAddress: '127.0.0.1' } };
  req.on = (ev, cb) => { if (ev === 'data' && body) cb(JSON.stringify(body)); if (ev === 'end') cb(); };
  await handler(req, r);
  let j = null; try { j = JSON.parse(r.body); } catch (e) {}
  return { code: r.statusCode, j };
}
async function linkLogin(action) {
  const c = await AL.create({ memberId: 'M42', action, createdBy: 'test' });
  const r = await call(H_LOGIN, { body: { token: c.token, birthdate: '12.04.1990' } });
  return { created: c, r };
}

const EPS = fs.readdirSync(path.join(ROOT, 'api/member')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));

async function run() {
  let pass = true; const ok = (l, c) => { if (!c) pass = false; console.info((c ? 'OK  ' : 'FAIL') + ' ' + l); };

  // ── 1) Link → Aufgaben-Sitzung (Scope im Token-Datensatz, 30 Min) ──
  const { created, r } = await linkLogin('payment');
  ok('1. Link-Login ok', r.code === 200 && r.j.ok === true && !!r.j.token);
  ok('1b. Antwort nennt die Aufgabe (scope payment, 30 Min)', r.j.scope === 'payment' && r.j.ttlSec === 1800 && r.j.go === 'data' && r.j.sub === 'iban');
  const rec = JSON.parse(kv.get('msess:' + r.j.token));
  ok('1c. Sitzung serverseitig mit scope gespeichert', rec.id === 'M42' && rec.scope === 'payment');
  ok('1d. Sitzung läuft nach 30 Min ab (nicht mehr 30 Tage)', ttls.get('msess:' + r.j.token) === 1800);
  ok('1e. Link ist einmalig (zweiter Versuch: not_found)', (await AL.verify(created.token, '1990-04-12')).error === 'not_found');
  ok('1f. Link selbst gilt weiter 7 Tage', AL.TTL_DAYS === 7);
  const payTok = r.j.token;

  // ── 2) Durchsetzung je Endpunkt ──
  ok('2. payment darf me', !!(await M.getSession(payTok, { ep: 'me' })));
  ok('2b. payment darf update', !!(await M.getSession(payTok, { ep: 'update' })));
  ok('2c. payment darf NICHT account/checkins/inbox/finn/cancel', (await Promise.all(['account', 'checkins', 'inbox', 'finn', 'cancel', 'profile', 'appointment-book'].map((ep) => M.getSession(payTok, { ep })))).every((x) => x === null));
  ok('2d. ohne Endpunkt-Angabe gesperrt (fail closed)', (await M.getSession(payTok)) === null);
  const req = {}; await M.getSession(payTok, { ep: 'account', req });
  ok('2e. Sperre wird am Request markiert', req.scopeDenied === true);

  // Volle Matrix: jede Aufgabe × jeder Mitglieder-Endpunkt.
  let matrixOk = true;
  for (const scope of Object.keys(LS.SCOPES)) {
    const t = await M.createSession('M42', 1800, { scope });
    for (const ep of EPS) {
      const want = LS.ALWAYS.includes(ep) || LS.SCOPES[scope].eps.includes(ep);
      const got = !!(await M.getSession(t, { ep }));
      if (want !== got) { matrixOk = false; console.info('     Matrix falsch: ' + scope + ' / ' + ep); }
    }
  }
  ok('2f. Matrix: jede Aufgabe nur ihre Endpunkte (' + Object.keys(LS.SCOPES).length + ' × ' + EPS.length + ')', matrixOk);
  ok('2g. Freunde werben braucht nur „me"', LS.SCOPES.referral.eps.join() === 'me');

  // ── 3) Manipulierter / unbekannter Scope ──
  const forged = 'f'.repeat(64);
  kv.set('msess:' + forged, JSON.stringify({ id: 'M42', scope: 'alles' }));
  ok('3. unbekannter Scope: überall gesperrt', (await Promise.all(['me', 'account', 'update'].map((ep) => M.getSession(forged, { ep })))).every((x) => x === null));
  // Datensatz eines Links nachträglich verfälscht (Aktion, die es nicht gibt) -> keine Sitzung.
  const bad = await AL.create({ memberId: 'M42', action: 'contract' });
  const badRec = JSON.parse(kv.get('alink:' + bad.token)); badRec.action = 'vollzugang'; kv.set('alink:' + bad.token, JSON.stringify(badRec));
  ok('3b. verfälschte Link-Aktion → keine Sitzung', (await AL.verify(bad.token, '1990-04-12')).error === 'bad_action');
  ok('3c. update: payment-Link darf keine Adresse ändern (403)', (await call(H_UPDATE, { token: payTok, body: { type: 'address', data: { street: 'X' } } })).code === 403);
  ok('3d. update: payment-Link darf keine Kontaktdaten ändern (403)', (await call(H_UPDATE, { token: payTok, body: { type: 'contact', data: { email: 'a@b.de' } } })).code === 403);
  memberLookup = false;   // ab hier: Scope-Prüfung bestanden -> Handler sucht das Mitglied (404 im Test)
  ok('3e. update: payment-Link darf Bankverbindung (Scope-Prüfung bestanden)', (await call(H_UPDATE, { token: payTok, body: { type: 'payment', data: {} } })).code === 404);
  const addr = await M.createSession('M42', 1800, { scope: 'address' });
  ok('3f. update: address-Link darf Adresse + Kontakt, keine Bank', (await call(H_UPDATE, { token: addr, body: { type: 'address', data: {} } })).code === 404
    && (await call(H_UPDATE, { token: addr, body: { type: 'contact', data: { email: 'a@b.de' } } })).code === 404
    && (await call(H_UPDATE, { token: addr, body: { type: 'payment', data: {} } })).code === 403);
  const ctr = await M.createSession('M42', 1800, { scope: 'contract' });
  ok('3g. update: Vertrags-Link darf gar nichts ändern', (await call(H_UPDATE, { token: ctr, body: { type: 'payment', data: {} } })).code === 401);
  memberLookup = true;

  // ── 4) Fremde Endpunkte über die echten Handler ──
  const H_ACCOUNT = require(path.join(ROOT, 'api/member/account.js'));
  ok('4. Beitragskonto mit Bank-Link → 401', (await call(H_ACCOUNT, { method: 'GET', token: payTok })).code === 401);
  const att = await M.createSession('M42', 1800, { scope: 'attendance' });
  const H_PAUSE = require(path.join(ROOT, 'api/member/pause.js'));
  ok('4b. Pause mit Teilnahme-Link → 401', (await call(H_PAUSE, { token: att, body: { reason: 'x' } })).code === 401);

  // ── 5) Normale Anmeldung bleibt unverändert ──
  const normal = await M.createSession('M42', 3600);
  ok('5. normale Sitzung ohne scope', !JSON.parse(kv.get('msess:' + normal)).scope);
  ok('5b. normale Sitzung: alle Endpunkte', (await Promise.all(EPS.map((ep) => M.getSession(normal, { ep })))).every(Boolean));
  ok('5c. normale Sitzung: auch ohne Endpunkt-Angabe (Altcode)', !!(await M.getSession(normal)));
  ok('5d. update: normale Sitzung darf alle Typen', LS.allowsUpdate(undefined, 'payment') && LS.allowsUpdate(undefined, 'address') && LS.allowsUpdate(undefined, 'contact'));

  // ── 6) Ablauf + Fertig ──
  const t6 = (await linkLogin('attendance')).r.j.token;
  ok('6. Teilnahme-Link: checkins erlaubt', !!(await M.getSession(t6, { ep: 'checkins' })));
  kv.delete('msess:' + t6);   // Redis-Ablauf (EX 1800) nachgestellt
  ok('6b. nach Ablauf: nichts mehr erlaubt', (await M.getSession(t6, { ep: 'checkins' })) === null);
  const t7 = (await linkLogin('documents')).r.j.token;
  const lo = await call(H_LOGOUT, { token: t7, body: {} });
  ok('6c. „Fertig" (Logout) ok', lo.code === 200 && lo.j.ok === true);
  ok('6d. nach „Fertig": Sitzung weg', (await M.getSession(t7, { ep: 'documents' })) === null && !kv.has('msess:' + t7));

  // ── 7) Alle Link-Aktionen haben eine Aufgabe; jeder Endpunkt meldet seinen Namen ──
  ok('7. jede Link-Aktion hat einen Scope', Object.keys(AL.ACTIONS).every((a) => LS.isScope(a)));
  const missing = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'api/member'))) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(ROOT, 'api/member', f), 'utf8');
    const calls = src.match(/M\.getSession\([^;\n]*/g) || [];
    calls.forEach((c) => { if (c.indexOf("ep: '" + f.slice(0, -3) + "'") < 0) missing.push(f + ': ' + c); });
  }
  ok('7b. jeder getSession-Aufruf nennt seinen Endpunkt', missing.length === 0);
  if (missing.length) console.info('     ' + missing.join('\n     '));

  // ── 8) Oberfläche: Spiegel der Liste + Einzelseite ohne Wege nach draußen ──
  const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  const m = html.match(/var TASK_EPS=(\{[^;]+\});/);
  const fe = m ? JSON.parse(m[1]) : {};
  const be = {}; Object.keys(LS.SCOPES).forEach((k) => { be[k] = LS.SCOPES[k].eps; });
  ok('8. TASK_EPS im Frontend = lib/linkScope', JSON.stringify(fe) === JSON.stringify(be));
  const fa = html.match(/var TASK_ALWAYS=(\[[^\]]*\]);/);
  ok('8b. TASK_ALWAYS = ALWAYS', !!fa && JSON.stringify(JSON.parse(fa[1])) === JSON.stringify(LS.ALWAYS));
  const a = html.indexOf('// ---- Einzelseiten-Modus'), b = html.indexOf('function renderTask()');
  const block = html.slice(a, html.indexOf('\n  }\n', b));
  ok('8c. Einzelseite enthält keine Navigation (data-act="nav")', a > 0 && block.indexOf('data-act="nav"') < 0 && block.indexOf("nav('") < 0);
  ok('8d. render() zeichnet im Link-Modus nur die Einzelseite', /function render\(\)\{\n\s+if\(TASK \|\| S\.screen==='alogin' \|\| S\.taskLegal\)\{ renderTask\(\); return; \}/.test(html));
  ok('8e. nav() bleibt im Link-Modus stehen', /function nav\(s\)\{\n\s+if\(TASK\)\{ render\(\); return; \}/.test(html));
  ok('8f. api() setzt gesperrte Aufrufe gar nicht erst ab', html.indexOf("function api(path, opt){ if(TASK && !taskAllowed(path)) return Promise.reject") >= 0);
  ok('8g. Link-Sitzung landet nicht im localStorage', /function taskEnter[\s\S]*?\n {2}\}/.exec(html)[0].indexOf('localStorage.setItem') < 0);
  ok('8h. Fertig-Knopf beendet die Sitzung serverseitig', /taskDone:function\(\)\{ taskEnd\('done'\); \}/.test(html) && /function taskEnd[\s\S]*?\/api\/member\/logout/.test(html));
  ok('8i. Eingaben mobil: 16 px, Geburtsdatum mit autocomplete=bday, IBAN ohne Autokorrektur', /body\.taskmode \.inp\{font-size:16px/.test(html) && html.indexOf('autocomplete="bday"') > 0 && /id="d_iban"[^>]*autocorrect="off"/.test(html));

  if (!pass) { console.error('wa-einzelseite: FEHLGESCHLAGEN'); process.exit(1); }
  console.info('wa-einzelseite: alle Tests grün');
}
run().catch((e) => { console.error(e); process.exit(1); });
