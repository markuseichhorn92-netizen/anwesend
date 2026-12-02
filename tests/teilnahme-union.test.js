'use strict';
// A-0234: Teilnahmebestätigung zählt Magicline-Check-ins und MyWellness-Trainingstage IMMER zusammen
// (je Kalendertag einmal). Server: lib/attendance.resolveAttendance, API-Antwort. Frontend: Zahl-Hinweis,
// „Wert übernehmen“, Liste, PDF ohne Quellenangabe.

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const A = require(path.resolve(ROOT, 'lib/attendance.js'));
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
// Magicline-Fixture: 10 Check-ins an 8 Tagen (01., 02., 04., 06., 09., 11., 13., 16.03.)
const ML_DAYS = ['2026-03-01', '2026-03-02', '2026-03-04', '2026-03-06', '2026-03-09', '2026-03-11', '2026-03-13', '2026-03-16'];
// MyWellness: 02.03. liegt auch in Magicline (Überschneidung), 03./05./10. nur MyWellness
const MW_DAYS = ['2026-03-02', '2026-03-03', '2026-03-05', '2026-03-10'];

async function run() {
  let pass = true;
  const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (!c && extra ? ' -> ' + extra : '')); };
  const mlFx = async () => ({ ok: true, checkins: mapped(Mock.attendanceFixture(FROM, TO)) });
  const mlLeer = async () => ({ ok: true, checkins: [] });
  const mlFehler = async () => ({ ok: false, checkins: [] });
  const mwTage = (dates) => async () => ({ ok: true, found: true, match: 'externalId', dates });
  const mwLeer = mwTage([]);

  // ── 1. Zusammenzählen (Server-Logik) ──
  let r = await A.resolveAttendance(FROM, TO, mlFx, mwTage(MW_DAYS));
  ok('1a. Überschneidung: gleicher Tag in beiden zählt 1 (8 + 3 nur MW = 11)', r.ok && r.days === 11 && r.count === 11 && r.mlCount === 8 && r.mwCount === 4 && r.mwOnlyCount === 3 && r.checkins === 10, JSON.stringify(r));
  ok('1b. Tage sortiert, je Tag einmal', r.dates.join() === r.dates.slice().sort().join() && new Set(r.dates).size === r.dates.length && r.dates.includes('2026-03-03') && r.dates.includes('2026-03-02'));
  ok('1c. Quellen ok/ok, kein Hinweis', r.sources.magicline === 'ok' && r.sources.mywellness === 'ok' && r.hinweis === '' && r.source === 'union');
  r = await A.resolveAttendance(FROM, TO, mlFx, mwLeer);
  ok('1d. nur Magicline (MyWellness leer): 8 Tage', r.ok && r.days === 8 && r.mwCount === 0 && r.mwOnlyCount === 0 && r.hinweis === '');
  r = await A.resolveAttendance(FROM, TO, mlLeer, mwTage(MW_DAYS));
  ok('1e. nur MyWellness (Magicline 0): 4 Tage, alle „nur MyWellness“', r.ok && r.days === 4 && r.mlCount === 0 && r.mwOnlyCount === 4 && r.hinweis === '');
  r = await A.resolveAttendance(FROM, TO, mlFx, async () => ({ ok: false, error: 'mw_login' }));
  ok('1f. MyWellness-Fehler: Magicline zählt + deutlicher Hinweis', r.ok && r.days === 8 && r.sources.mywellness === 'fehler' && r.hinweis === 'MyWellness nicht erreichbar – nur Magicline gezählt', JSON.stringify(r));
  r = await A.resolveAttendance(FROM, TO, mlFx, async () => { throw new Error('netz'); });
  ok('1g. MyWellness wirft: wie Fehler, nie still', r.ok && r.days === 8 && /MyWellness nicht erreichbar/.test(r.hinweis));
  r = await A.resolveAttendance(FROM, TO, mlFx, async () => ({ ok: false, error: 'not_configured' }));
  ok('1h. MyWellness nicht eingerichtet: Magicline zählt, Hinweis, Quelle not_configured', r.ok && r.days === 8 && r.sources.mywellness === 'not_configured' && /noch nicht verbunden – nur Magicline/.test(r.hinweis));
  r = await A.resolveAttendance(FROM, TO, mlFehler, mwTage(MW_DAYS));
  ok('1i. Magicline-Fehler: MyWellness zählt + Hinweis', r.ok && r.days === 4 && r.sources.magicline === 'fehler' && r.hinweis === 'Magicline nicht erreichbar – nur MyWellness gezählt');
  r = await A.resolveAttendance(FROM, TO, async () => { throw new Error('x'); }, mwTage(MW_DAYS));
  ok('1j. Magicline wirft: wie Fehler', r.ok && r.days === 4 && /Magicline nicht erreichbar/.test(r.hinweis));
  r = await A.resolveAttendance(FROM, TO, mlLeer, mwLeer);
  ok('1k. beide leer -> ok:false, Feld leer („bitte eintragen“)', !r.ok && r.source === 'none' && r.days === undefined && r.magicline === 'leer' && r.mywellness === 'leer');
  r = await A.resolveAttendance(FROM, TO, mlFehler, async () => ({ ok: false, error: 'bridge_502' }));
  ok('1l. beide Fehler -> ok:false + Hinweis', !r.ok && r.sources.magicline === 'fehler' && r.sources.mywellness === 'fehler' && /nicht erreichbar – bitte eintragen/.test(r.hinweis));
  r = await A.resolveAttendance(FROM, TO, mlLeer, async () => ({ ok: true, found: false, dates: [] }));
  ok('1m. in MyWellness nicht gefunden + Magicline 0 -> ok:false mit Grund', !r.ok && r.mywellness === 'nicht_gefunden' && r.sources.mywellness === 'ok');
  // Zeitraumgrenzen
  r = await A.resolveAttendance(FROM, TO, mlFx, mwTage(['2026-02-28', '2026-03-01', '2026-03-16', '2026-03-17', 'kaputt', '2026-03-16']));
  ok('1n. Zeitraumgrenzen: 01. und 16. zählen (je 1×, schon in Magicline), 28.02./17.03./Müll nicht', r.ok && r.days === 8 && r.mwCount === 2 && r.mwOnlyCount === 0, JSON.stringify(r));
  r = await A.resolveAttendance('2026-03-17', '2026-03-31', mlFx, mwTage(['2026-03-17', '2026-03-31']));
  ok('1o. Magicline außerhalb des Zeitraums zählt nicht, MyWellness-Grenztage schon', r.ok && r.days === 2 && r.mlCount === 0 && r.checkins === 0);
  r = await A.resolveAttendance(FROM, TO, async () => ({ ok: true, checkins: [{ in: '2026-03-04T23:30:00Z' }, { in: '2026-03-05T08:00:00Z' }] }), mwTage(['2026-03-05']));
  ok('1p. Kalendertag nach Europe/Berlin: 04.03. 23:30Z = 05.03. -> gleicher Tag wie MyWellness 05.03. (1 Tag)', r.ok && r.days === 1 && r.mlCount === 1 && r.mwOnlyCount === 0 && r.checkins === 2, JSON.stringify(r));
  // parallel
  let t0 = Date.now();
  r = await A.resolveAttendance(FROM, TO, async () => { await new Promise((x) => setTimeout(x, 150)); return { ok: true, checkins: [] }; }, async () => { await new Promise((x) => setTimeout(x, 150)); return { ok: true, found: true, dates: ['2026-03-03'] }; });
  ok('1q. beide Quellen laufen parallel (≈150 ms, nicht 300)', Date.now() - t0 < 280 && r.days === 1, String(Date.now() - t0));
  r = await A.resolveAttendance(FROM, TO, mlFx);
  ok('1r. ohne MyWellness-Lader: Magicline zählt, Quelle fehler', r.ok && r.days === 8 && r.sources.mywellness === 'fehler');

  // ── 2. API-Endpunkt ──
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
  mwResult = { ok: true, found: true, match: 'externalId', dates: MW_DAYS };
  let x = await call(U);
  ok('2a. Magicline > 0: MyWellness wird trotzdem gefragt, Vereinigung 11 Tage', x.s === 200 && x.j.ok && x.j.source === 'union' && x.j.days === 11 && x.j.mlCount === 8 && x.j.mwOnlyCount === 3
    && mwArgs && mwArgs[0].id === '1001' && mwArgs[0].lastName === 'Muster' && mwArgs[1] === FROM && mwArgs[2] === TO, JSON.stringify(x.j));
  ok('2b. Antwort nur Datumsangaben/Zahlen, keine Namen/Uhrzeiten', !/Muster|Erika|e@example|T\d{2}:/.test(JSON.stringify(x.j)));
  between = mlLeer; x = await call(U);
  ok('2c. Magicline 0: nur MyWellness-Tage', x.j.ok && x.j.days === 4 && x.j.mlCount === 0);
  mwResult = { ok: true, found: false, dates: [] };
  x = await call(U);
  ok('2d. beide leer -> ok:false, Gründe, keine Zahl', x.j.ok === false && x.j.magicline === 'leer' && x.j.mywellness === 'nicht_gefunden' && x.j.days === undefined);
  between = mlFx; mwResult = { ok: false, error: 'mw_read' };
  x = await call(U);
  ok('2e. MyWellness-Fehler: Magicline zählt + Hinweis in der Antwort', x.j.ok && x.j.days === 8 && /MyWellness nicht erreichbar/.test(x.j.hinweis));
  member = null; mwArgs = null;
  x = await call(U);
  ok('2f. Mitglied nicht lesbar: kein Dienst-Aufruf, Magicline zählt mit Hinweis', x.j.ok && x.j.days === 8 && mwArgs === null && /MyWellness nicht erreichbar/.test(x.j.hinweis));
  const vj = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'vercel.json'), 'utf8'));
  ok('2g. Laufzeit reicht (maxDuration ≥ 90, Quellen laufen parallel)', ((vj.functions || {})['api/team/attendance.js'] || {}).maxDuration >= 90);

  // ── 3. Frontend ──
  const html = fs.readFileSync(path.resolve(ROOT, 'team-backend.html'), 'utf8');
  const code = ['esc', 'ci2', 'ciYmd', 'ciDate', 'ciToday', 'dpFmt', 'atPresetSilent', 'atSpanDays', 'atWeeks', 'atPerWeek', 'atResolve', 'atSource', 'atSplitText',
    'atListDates', 'atHintHtml', 'atCheck', 'attendanceBlock', 'buildAttendancePdf'].map((nm) => grab(html, nm)).join('\n');
  function mk(S) {
    const texts = [];
    const doc = new Proxy({}, { get: (_, k) => k === 'text' ? (t) => { texts.push([].concat(t).join(' ')); } : k === 'getTextWidth' ? () => 10 : k === 'splitTextToSize' ? (t) => [t] : () => {} });
    const ctx = { S, TEAL: '#0e6072', texts, window: { jspdf: { jsPDF: function () { return doc; } } },
      ciLogoImg() {}, dpTouch: () => false, dateFieldHTML: (id, v) => '<button data-datefield="' + id + '">' + v + '</button>', accWrap: (id, t, body, desc) => '<p data-desc>' + desc + '</p>' + body };
    vm.createContext(ctx); vm.runInContext(code, ctx); return ctx;
  }
  const P = { id: 1001, name: 'Test Mitglied', nr: '10001', birthday: '1990-05-04' };
  const dates11 = ML_DAYS.concat(['2026-03-03', '2026-03-05', '2026-03-10']).sort();
  const un = { ok: true, source: 'union', checkins: 10, days: 11, count: 11, dates: dates11, mlCount: 8, mwCount: 4, mwOnlyCount: 3, sources: { magicline: 'ok', mywellness: 'ok' }, hinweis: '' };
  const base = (o) => Object.assign({ atFrom: FROM, atTo: TO, atPreset: '', atData: un, atLoading: false, atCount: null, atList: false }, o || {});
  let X = mk(base());
  ok('3a. Zahl vorbefüllt mit der Vereinigung (11)', X.atResolve().n === 11 && /data-atcount value="11"/.test(X.attendanceBlock(P)));
  ok('3b. Hinweis „11 Tage: 8 aus Magicline, 3 nur aus MyWellness · je Kalendertag 1 Besuch“', /11 Tage: 8 aus Magicline, 3 nur aus MyWellness<\/span><span[^>]*> · je Kalendertag 1 Besuch/.test(X.atHintHtml()), X.atHintHtml());
  ok('3c. Block-Beschreibung: aus Magicline und MyWellness zusammengezählt', /aus Magicline und dem MyWellness-Trainingskalender zusammengezählt/.test(X.attendanceBlock(P)));
  X = mk(base({ atData: Object.assign({}, un, { days: 8, mlCount: 8, mwCount: 0, mwOnlyCount: 0 }) }));
  ok('3d. nur Magicline: „8 Tage aus Magicline (10 Check-ins)“', /8 Tage aus Magicline \(10 Check-ins\)/.test(X.atHintHtml()), X.atHintHtml());
  X = mk(base({ atData: Object.assign({}, un, { days: 4, checkins: 0, mlCount: 0, mwCount: 4, mwOnlyCount: 4 }) }));
  ok('3e. nur MyWellness: „4 Tage nur aus MyWellness“', /4 Tage nur aus MyWellness/.test(X.atHintHtml()), X.atHintHtml());
  X = mk(base({ atData: Object.assign({}, un, { days: 8, mlCount: 8, mwCount: 0, mwOnlyCount: 0, sources: { magicline: 'ok', mywellness: 'fehler' }, hinweis: 'MyWellness nicht erreichbar – nur Magicline gezählt' }) }));
  ok('3f. MyWellness-Fehler: deutlicher Hinweis neben der Zahl', /MyWellness nicht erreichbar – nur Magicline gezählt/.test(X.atHintHtml()) && X.atResolve().n === 8);
  X = mk(base({ atCount: '5' }));
  ok('3g. von Hand änderbar; Knopf „Wert übernehmen“ nimmt die Vereinigung zurück', X.atResolve().n === 5 && X.atResolve().manual && /Wert übernehmen/.test(X.attendanceBlock(P)) && /von Hand geändert/.test(X.atHintHtml()) && X.atResolve().auto === 11);
  X = mk(base({ atCount: '11' }));
  ok('3h. Eingabe gleich Vereinigung gilt nicht als geändert', X.atResolve().manual === false);
  X = mk(base({ atList: true }));
  ok('3i. Liste der Trainingstage = Vereinigung (11 Daten)', X.atListDates().length === 11 && X.atListDates().join() === dates11.join());
  X = mk(base({ atData: { ok: true, checkins: 10, days: 8, dates: [] } }));
  ok('3j. ältere Antwort ohne source = Magicline, Text wie früher', X.atSource() === 'magicline' && /aus Magicline: 10 Check-ins an 8 Tagen/.test(X.atHintHtml()));
  X = mk(base({ atData: { ok: false, source: 'none', magicline: 'leer', mywellness: 'nicht_gefunden' } }));
  ok('3k. nichts gefunden: Feld leer + „bitte Anzahl eintragen“ mit Grund', X.atResolve().n === null && /data-atcount value=""/.test(X.attendanceBlock(P))
    && /In Magicline keine Check-ins, in MyWellness nicht gefunden – bitte Anzahl eintragen/.test(X.atHintHtml()), X.atHintHtml());
  X = mk(base({ atData: { ok: false, source: 'none', magicline: 'fehler', mywellness: 'fehler' } }));
  ok('3l. beide Fehler: leer + Hinweis', X.atResolve().n === null && /MyWellness nicht erreichbar – bitte Anzahl eintragen/.test(X.atHintHtml()));
  // PDF
  const pdf = (S) => { const x = mk(S); x.buildAttendancePdf(P); return x.texts.join(' | '); };
  let t = pdf(base({ atList: true }));
  ok('3m. PDF-Satz „an 11 Tagen am Fitnesstraining“, Liste mit 11 Tagen', t.includes('vom 01.03.2026 bis 16.03.2026 an 11 Tagen am Fitnesstraining im Fit-Inn Trier teilgenommen hat.') && /Trainingstage \(11\)/.test(t) && /10\.03\.2026/.test(t), t);
  ok('3n. keine Quelle auf dem PDF (kein MyWellness/Magicline/Check-ins-Satz)', !/mywellness|magicline|technogym|Check-ins am Studioeingang/i.test(t));
  t = pdf(base({ atData: Object.assign({}, un, { days: 8, mlCount: 8, mwCount: 0, mwOnlyCount: 0 }) }));
  ok('3o. rein Magicline: PDF-Text unverändert (Check-ins am Studioeingang)', /Check-ins am Studioeingang/.test(t));

  console.log(pass ? 'TEILNAHME-UNION PASS' : 'TEILNAHME-UNION FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
