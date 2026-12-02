'use strict';
// A-0233: Teilnahmebestätigung – MyWellness-Trainingstage als Ersatz, wenn Magicline keine Check-ins hat.
// Server: Quellenwahl (lib/attendance.resolveAttendance), Aufruf des VPS-Lese-Dienstes (lib/mwTrainingDays),
// API-Antworten. Frontend: Quellenanzeige, Feld leer bei „nichts gefunden“, PDF ohne Quelle.

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const A = require(path.resolve(ROOT, 'lib/attendance.js'));
const MW = require(path.resolve(ROOT, 'lib/mwTrainingDays.js'));
const Mock = require(path.resolve(ROOT, 'lib/finn/mock.js'));

function grab(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('Funktion fehlt: ' + name);
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  throw new Error('Klammern: ' + name);
}
const mapped = (raw) => raw.map((c) => ({ in: c.checkInDateTime, out: c.checkOutDateTime }));
const FROM = '2026-03-01', TO = '2026-03-16';
const MWDATES = ['2026-03-03', '2026-03-05', '2026-03-10'];

async function run() {
  let pass = true;
  const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (!c && extra ? ' -> ' + extra : '')); };
  const mlFx = async () => ({ ok: true, checkins: mapped(Mock.attendanceFixture(FROM, TO)) });
  const mlLeer = async () => ({ ok: true, checkins: [] });
  const mlFehler = async () => ({ ok: false, checkins: [] });
  let mwCalls = 0;
  const mwTage = async () => { mwCalls++; return { ok: true, found: true, match: 'externalId', dates: MWDATES.concat(['2026-03-05', '2026-04-01', 'kaputt']) }; };

  // ── 1. Quellenwahl ──
  mwCalls = 0;
  let r = await A.resolveAttendance(FROM, TO, mlFx, mwTage);
  ok('1a. Magicline > 0 -> Magicline, MyWellness wird gar nicht gefragt', r.ok && r.source === 'magicline' && r.days === 8 && r.checkins === 10 && mwCalls === 0, JSON.stringify(r));
  r = await A.resolveAttendance(FROM, TO, mlLeer, mwTage);
  ok('1b. Magicline 0 -> MyWellness (je Tag 1, nur im Zeitraum, nur gültige Daten)', r.ok && r.source === 'mywellness' && r.days === 3 && r.dates.join() === MWDATES.join() && r.magicline === 'leer', JSON.stringify(r));
  r = await A.resolveAttendance(FROM, TO, mlFehler, mwTage);
  ok('1c. Magicline-Fehler -> MyWellness, Hinweis „fehler“', r.ok && r.source === 'mywellness' && r.magicline === 'fehler');
  r = await A.resolveAttendance(FROM, TO, async () => { throw new Error('x'); }, mwTage);
  ok('1d. Magicline wirft -> MyWellness', r.ok && r.source === 'mywellness');
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: true, found: true, dates: [] }));
  ok('1e. beide 0 -> leer (ok:false, keine Zahl)', !r.ok && r.source === 'none' && r.magicline === 'leer' && r.mywellness === 'leer' && r.days === undefined, JSON.stringify(r));
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: true, found: false, dates: [] }));
  ok('1f. in MyWellness nicht gefunden -> leer + Grund', !r.ok && r.mywellness === 'nicht_gefunden');
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: false, error: 'mw_login' }));
  ok('1g. MyWellness-Fehler -> leer + Hinweis', !r.ok && r.mywellness === 'fehler');
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => { throw new Error('netz'); });
  ok('1h. MyWellness wirft -> leer + Hinweis', !r.ok && r.mywellness === 'fehler');
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: false, error: 'not_configured' }));
  ok('1i. Dienst noch nicht eingerichtet -> leer, eigener Hinweis', !r.ok && r.mywellness === 'nicht_eingerichtet');
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: true, found: true, dates: ['2026-02-28', '2026-03-17'] }));
  ok('1j. MyWellness nur außerhalb des Zeitraums -> leer', !r.ok && r.mywellness === 'leer');
  r = await A.resolveAttendance(FROM, TO, mlFx, mwTage);
  ok('1k. nie gemischt: Magicline-Antwort enthält keine MyWellness-Tage', r.dates.indexOf('2026-03-03') < 0 || r.source === 'magicline');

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

  // ── 3. API-Endpunkt ──
  const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
  let between = mlFx, member = { firstName: 'Erika', lastName: 'Muster', dateOfBirth: '1985-03-04', email: 'e@example.org' }, mwResult = null, mwArgs = null;
  inject('lib/teamAuth.js', { requireTeam: async () => ({ user: 'T', role: 'trainer' }), roleOf: (s) => (s ? (s.role || 'admin') : null) });
  inject('lib/members.js', { checkinsBetween: (...a) => between(...a), getMember: async () => member });
  inject('lib/mwTrainingDays.js', { fetchTrainingDays: async (...a) => { mwArgs = a; return mwResult; } });
  delete require.cache[path.resolve(ROOT, 'lib/capabilities.js')];
  delete require.cache[path.resolve(ROOT, 'api/team/attendance.js')];
  const H = require(path.resolve(ROOT, 'api/team/attendance.js'));
  const call = async (url) => {
    const res = { statusCode: 0, h: {}, body: '', setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b || ''; } };
    await H({ method: 'GET', url, headers: {} }, res);
    let j = null; try { j = JSON.parse(res.body); } catch (e) {}
    return { s: res.statusCode, j };
  };
  const U = '/api/team/attendance?id=1001&from=' + FROM + '&to=' + TO;
  let x = await call(U);
  ok('3a. Magicline > 0: source magicline, MyWellness nicht gefragt', x.s === 200 && x.j.ok && x.j.source === 'magicline' && x.j.days === 8 && mwArgs === null);
  between = mlLeer; mwResult = { ok: true, found: true, match: 'externalId', dates: MWDATES };
  x = await call(U);
  ok('3b. Magicline 0: source mywellness, 3 Tage, Mitgliedsdaten an den Dienst', x.j.ok && x.j.source === 'mywellness' && x.j.days === 3
    && mwArgs && mwArgs[0].id === '1001' && mwArgs[0].lastName === 'Muster' && mwArgs[1] === FROM && mwArgs[2] === TO, JSON.stringify(x.j));
  ok('3c. Antwort nur Datumsangaben, keine Namen/Uhrzeiten', !/Muster|Erika|e@example|T\d{2}:/.test(JSON.stringify(x.j)));
  mwResult = { ok: true, found: false, dates: [] };
  x = await call(U);
  ok('3d. beide leer -> ok:false, Gründe', x.j.ok === false && x.j.magicline === 'leer' && x.j.mywellness === 'nicht_gefunden' && x.j.days === undefined);
  between = mlFehler; mwResult = { ok: false, error: 'mw_read' };
  x = await call(U);
  ok('3e. Magicline-Fehler + MyWellness-Fehler -> ok:false', x.j.ok === false && x.j.magicline === 'fehler' && x.j.mywellness === 'fehler');
  member = null; between = mlLeer; mwArgs = null;
  x = await call(U);
  ok('3f. Mitglied nicht lesbar -> kein Dienst-Aufruf, ok:false', x.j.ok === false && mwArgs === null);
  const vj = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'vercel.json'), 'utf8'));
  ok('3g. Laufzeit für Magicline + MyWellness reicht (maxDuration ≥ 90)', ((vj.functions || {})['api/team/attendance.js'] || {}).maxDuration >= 90);

  // ── 4. Frontend ──
  const html = fs.readFileSync(path.resolve(ROOT, 'team-backend.html'), 'utf8');
  const code = ['esc', 'ci2', 'ciYmd', 'ciDate', 'ciToday', 'dpFmt', 'atPresetSilent', 'atSpanDays', 'atWeeks', 'atPerWeek', 'atResolve', 'atSource',
    'atListDates', 'atHintHtml', 'atCheck', 'attendanceBlock', 'buildAttendancePdf'].map((nm) => grab(html, nm)).join('\n');
  function mk(S) {
    const texts = [];
    const doc = new Proxy({}, { get: (_, k) => k === 'text' ? (t) => { texts.push([].concat(t).join(' ')); } : k === 'getTextWidth' ? () => 10 : k === 'splitTextToSize' ? (t) => [t] : () => {} });
    const ctx = { S, TEAL: '#0e6072', texts, window: { jspdf: { jsPDF: function () { return doc; } } },
      ciLogoImg() {}, dpTouch: () => false, dateFieldHTML: (id, v) => '<button data-datefield="' + id + '">' + v + '</button>', accWrap: (id, t, body) => body };
    vm.createContext(ctx); vm.runInContext(code, ctx); return ctx;
  }
  const P = { id: 1001, name: 'Test Mitglied', nr: '10001', birthday: '1990-05-04' };
  const mwData = { ok: true, source: 'mywellness', checkins: 0, days: 3, dates: MWDATES, magicline: 'leer' };
  const base = (o) => Object.assign({ atFrom: FROM, atTo: TO, atPreset: '', atData: mwData, atLoading: false, atCount: null, atList: false }, o || {});
  let X = mk(base());
  ok('4a. MyWellness-Zahl vorbefüllt', X.atResolve().n === 3 && /data-atcount value="3"/.test(X.attendanceBlock(P)));
  ok('4b. Hinweis „aus MyWellness (Trainingskalender): 3 Tage – in Magicline keine Check-ins“', /aus MyWellness \(Trainingskalender\): 3 Tage – in Magicline keine Check-ins/.test(X.atHintHtml()), X.atHintHtml());
  X = mk(base({ atData: Object.assign({}, mwData, { magicline: 'fehler' }) }));
  ok('4c. Magicline-Fehler: „in Magicline nicht abrufbar“', /in Magicline nicht abrufbar/.test(X.atHintHtml()));
  X = mk(base({ atCount: '5' }));
  ok('4d. von Hand überschreibbar, Knopf „MyWellness-Wert übernehmen“', X.atResolve().n === 5 && X.atResolve().manual && /MyWellness-Wert übernehmen/.test(X.attendanceBlock(P)) && /von Hand geändert/.test(X.atHintHtml()));
  X = mk(base({ atData: { ok: true, source: 'magicline', checkins: 10, days: 8, dates: [] }, atCount: '5' }));
  ok('4e. bei Magicline-Quelle bleibt „Magicline-Wert übernehmen“', /Magicline-Wert übernehmen/.test(X.attendanceBlock(P)) && !/MyWellness-Wert/.test(X.attendanceBlock(P)));
  X = mk(base({ atData: { ok: true, checkins: 10, days: 8, dates: [] } }));
  ok('4f. ältere Antwort ohne source = Magicline', X.atSource() === 'magicline' && /aus Magicline: 10 Check-ins an 8 Tagen/.test(X.atHintHtml()));
  X = mk(base({ atData: { ok: false, source: 'none', magicline: 'leer', mywellness: 'nicht_gefunden' } }));
  ok('4g. nichts gefunden: Feld leer + „bitte Anzahl eintragen“ mit Grund', X.atResolve().n === null && /data-atcount value=""/.test(X.attendanceBlock(P))
    && /In Magicline keine Check-ins, in MyWellness nicht gefunden – bitte Anzahl eintragen/.test(X.atHintHtml()), X.atHintHtml());
  X = mk(base({ atData: { ok: false, source: 'none', magicline: 'leer', mywellness: 'fehler' } }));
  ok('4h. MyWellness-Fehler: leer + Hinweis „nicht erreichbar“', X.atResolve().n === null && /MyWellness gerade nicht erreichbar – bitte Anzahl eintragen/.test(X.atHintHtml()));
  X = mk(base({ atData: { ok: false } }));
  ok('4i. alte Fehlerantwort weiter verständlich', /Magicline hat keine Check-ins geliefert – bitte Anzahl eintragen/.test(X.atHintHtml()));
  // PDF
  const pdf = (S) => { const x = mk(S); x.buildAttendancePdf(P); return x.texts.join(' | '); };
  let t = pdf(base({ atList: true }));
  ok('4j. PDF-Satz unverändert „an 3 Tagen am Fitnesstraining“', t.includes('vom 01.03.2026 bis 16.03.2026 an 3 Tagen am Fitnesstraining im Fit-Inn Trier teilgenommen hat.'), t);
  ok('4k. Liste der Trainingstage auch aus MyWellness', /Trainingstage \(3\)/.test(t) && /10\.03\.2026/.test(t));
  ok('4l. keine Quelle auf dem PDF (kein MyWellness/Magicline/Check-ins-Satz)', !/mywellness|magicline|technogym|Check-ins am Studioeingang/i.test(t));
  t = pdf(base({ atData: { ok: true, source: 'magicline', checkins: 10, days: 8, dates: [] } }));
  ok('4m. Magicline-PDF unverändert (Check-ins am Studioeingang)', /Check-ins am Studioeingang/.test(t));

  console.log(pass ? 'TEILNAHME-MYWELLNESS PASS' : 'TEILNAHME-MYWELLNESS FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
