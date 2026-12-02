'use strict';
// A-0232: Teilnahmebestätigung Fitnesstraining.
// Server: Zählung je Kalendertag (Europe/Berlin), Zeitraumgrenzen, Magicline-Fehler (lib/attendance,
// M.checkinsBetween, api/team/attendance). Frontend: Handeingabe hat Vorrang, leere Antwort -> Feld leer,
// PDF-Texte (Funktionen aus team-backend.html per vm, jsPDF als Recorder).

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

async function run() {
  let pass = true;
  const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (!c && extra ? ' -> ' + extra : '')); };

  // ── 1. Zählung je Kalendertag ──
  let r = A.countDays([{ in: '2026-05-04T06:00:00Z' }, { in: '2026-05-04T16:00:00Z' }, { in: '2026-05-05T16:00:00Z' }], '2026-05-01', '2026-05-31');
  ok('1a. zwei Check-ins am selben Tag = 1 Trainingstag', r.checkins === 3 && r.days === 2 && r.dates.join() === '2026-05-04,2026-05-05', JSON.stringify(r));
  ok('1b. Berlin-Zeitzone: 22:30Z im Sommer = nächster Kalendertag', A.berlinYmd('2026-06-30T22:30:00Z') === '2026-07-01');
  ok('1c. Berlin-Zeitzone: 23:30Z im Winter = nächster Kalendertag', A.berlinYmd('2026-01-14T23:30:00Z') === '2026-01-15');
  ok('1d. Zeitstempel mit Offset', A.berlinYmd('2026-03-10T00:15:00+01:00') === '2026-03-10');
  r = A.countDays([{ in: null }, { in: 'kaputt' }, {}, null], '2026-01-01', '2026-12-31');
  ok('1e. ungültige Einträge werden ignoriert', r.checkins === 0 && r.days === 0 && r.dates.length === 0);

  // ── 2. Zeitraumgrenzen ──
  const edge = [{ in: '2026-02-28T23:30:00Z' }, { in: '2026-03-01T08:00:00Z' }, { in: '2026-03-31T21:00:00Z' }, { in: '2026-03-31T23:30:00Z' }];
  r = A.countDays(edge, '2026-03-01', '2026-03-31');
  // 02-28 23:30Z = 01.03. 00:30 Berlin (drin); 03-31 21:00Z = 23:00 Berlin (drin); 03-31 23:30Z = 01.04. 01:30 Berlin (draußen)
  ok('2a. erster und letzter Tag zählen, Berlin-Mitternacht trennt richtig', r.days === 2 && r.dates.join() === '2026-03-01,2026-03-31', JSON.stringify(r));
  ok('2b. checkRange: von > bis -> bad_range', A.checkRange('2026-05-02', '2026-05-01').error === 'bad_range');
  ok('2c. checkRange: 31.02. ist kein Datum', A.checkRange('2026-02-31', '2026-03-01').error === 'bad_date');
  ok('2d. checkRange: > 10 Jahre abgelehnt', A.checkRange('2010-01-01', '2026-01-01').error === 'range_too_long');
  ok('2e. checkRange: gleicher Tag ok', A.checkRange('2026-05-01', '2026-05-01').ok === true);
  ok('2f. spanDays inkl. beider Tage', A.spanDays('2026-01-01', '2026-01-07') === 7 && A.spanDays('2026-01-01', '2026-12-31') === 365);

  // ── 3. Mock-Verlauf (lib/finn/mock.js) ──
  const fx = mapped(Mock.attendanceFixture('2026-03-01', '2026-03-16'));
  r = A.countDays(fx, '2026-03-01', '2026-03-16');
  // 01. (2×), 02., 04., 06., 09., 11., 13., 16. (Mo 17 Uhr + 15. 23:30Z) -> 10 Check-ins an 8 Tagen
  ok('3a. Mock: 10 Check-ins an 8 Tagen', r.checkins === 10 && r.days === 8, JSON.stringify(r));

  // ── 4. M.checkinsBetween: Fenster, Fehler ──
  process.env.ML_API_KEY = process.env.ML_API_KEY || 'test-only';
  const M = require(path.resolve(ROOT, 'lib/members.js'));
  const realFetch = global.fetch;
  const all = Mock.attendanceFixture('2025-01-01', '2026-11-30');
  let calls = [];
  global.fetch = async (url) => {
    const u = new URL(url); calls.push(u.searchParams.get('fromDate') + '..' + u.searchParams.get('toDate'));
    const f = u.searchParams.get('fromDate'), t = u.searchParams.get('toDate');
    const res = all.filter((c) => c.checkInDateTime.slice(0, 10) >= f && c.checkInDateTime.slice(0, 10) <= t);
    return { status: 200, text: async () => JSON.stringify({ result: res, hasNext: false }), headers: { get: () => null } };
  };
  let b = await M.checkinsBetween('1001', '2025-12-01', '2026-11-30');
  let c = A.countDays(b.checkins, '2025-12-01', '2026-11-30');
  const direct = A.countDays(mapped(all), '2025-12-01', '2026-11-30');
  ok('4a. 12 Monate: ok, gleiche Zahl wie direkt gezählt', b.ok && c.days === direct.days && c.days > 150, c.days + ' vs ' + direct.days);
  ok('4b. Fenster <= 351 Tage, mit 1 Tag Puffer', calls.length === 2 && calls[0].startsWith('2025-11-30'), calls.join(' '));
  calls = [];
  b = await M.checkinsBetween('1001', '2025-01-01', '2025-01-31');
  ok('4c. kurzer Zeitraum = 1 Abfrage', b.ok && calls.length === 1);
  global.fetch = async () => ({ status: 403, text: async () => '{"message":"forbidden"}', headers: { get: () => null } });
  b = await M.checkinsBetween('1001', '2025-12-01', '2026-11-30');
  ok('4d. Magicline 403 -> ok:false (nie raten)', b.ok === false && b.checkins.length === 0);
  global.fetch = async () => { throw new Error('netz'); };
  b = await M.checkinsBetween('1001', '2025-12-01', '2026-11-30');
  ok('4e. Netzfehler -> ok:false', b.ok === false);
  let n = 0;
  global.fetch = async () => (++n === 1
    ? { status: 200, text: async () => JSON.stringify({ result: [], hasNext: false }), headers: { get: () => null } }
    : { status: 500, text: async () => '', headers: { get: () => null } });
  b = await M.checkinsBetween('1001', '2024-12-01', '2026-11-30');
  ok('4f. zweites Fenster scheitert -> ganzes Ergebnis ok:false', b.ok === false);
  global.fetch = realFetch;

  // ── 5. API-Endpunkt ──
  const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
  let SESSION = { user: 'T', role: 'trainer' };
  let between = async () => ({ ok: true, checkins: mapped(Mock.attendanceFixture('2026-03-01', '2026-03-16')) });
  inject('lib/teamAuth.js', { requireTeam: async () => SESSION, roleOf: (s) => (s ? (s.role || 'admin') : null) });
  inject('lib/members.js', { checkinsBetween: (...a) => between(...a) });
  delete require.cache[path.resolve(ROOT, 'lib/capabilities.js')];
  const H = require(path.resolve(ROOT, 'api/team/attendance.js'));
  const call = async (url, method) => {
    const res = { statusCode: 0, h: {}, body: '', setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b || ''; } };
    await H({ method: method || 'GET', url, headers: {} }, res);
    let j = null; try { j = JSON.parse(res.body); } catch (e) {}
    return { s: res.statusCode, j, h: res.h };
  };
  let x = await call('/api/team/attendance?id=1001&from=2026-03-01&to=2026-03-16');
  ok('5a. 200: 10 Check-ins, 8 Tage, nur Datumsangaben', x.s === 200 && x.j.ok && x.j.checkins === 10 && x.j.days === 8 && x.j.dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)), JSON.stringify(x.j));
  ok('5b. keine Uhrzeiten in der Antwort', !/T\d{2}:/.test(JSON.stringify(x.j)));
  ok('5c. Cache-Control no-store', /no-store/.test(x.h['Cache-Control']));
  x = await call('/api/team/attendance?id=1001&from=2026-03-01&to=2026-03-16', 'POST');
  ok('5d. nur GET', x.s === 405);
  x = await call('/api/team/attendance?id=1001&from=2026-04-01&to=2026-03-01');
  ok('5e. Zeitraum verkehrt -> 400', x.s === 400 && x.j.error === 'bad_range');
  x = await call('/api/team/attendance?from=2026-03-01&to=2026-03-16');
  ok('5f. ohne Mitglied -> 400', x.s === 400);
  between = async () => ({ ok: false, checkins: [] });
  x = await call('/api/team/attendance?id=1001&from=2026-03-01&to=2026-03-16');
  ok('5g. Magicline-Fehler -> ok:false, keine Zahl', x.s === 200 && x.j.ok === false && x.j.days === undefined);
  SESSION = null;
  x = await call('/api/team/attendance?id=1001&from=2026-03-01&to=2026-03-16');
  ok('5h. ohne Team-Sitzung -> 401', x.s === 401);
  SESSION = { user: 'X', role: 'gast' };
  x = await call('/api/team/attendance?id=1001&from=2026-03-01&to=2026-03-16');
  ok('5i. Rolle ohne checkin.manage -> 403', x.s === 403);
  const pdfSrc = fs.readFileSync(path.resolve(ROOT, 'api/team/attendance-pdf.js'), 'utf8');
  ok('5j. Mail-Endpunkt: POST, checkin.manage, Betreff Teilnahmebestätigung',
    /req\.method !== 'POST'/.test(pdfSrc) && /'checkin\.manage'/.test(pdfSrc) && /Deine Teilnahmebestätigung – Fit-Inn Trier/.test(pdfSrc) && /teilnahmebestaetigung\.pdf/.test(pdfSrc));

  // ── 6. Frontend: Vorrang der Eingabe, leer bei Fehler, PDF ──
  const html = fs.readFileSync(path.resolve(ROOT, 'team-backend.html'), 'utf8');
  const code = ['esc', 'ci2', 'ciYmd', 'ciDate', 'ciToday', 'dpFmt', 'atPresetSilent', 'atSpanDays', 'atWeeks', 'atPerWeek', 'atResolve',
    'atSource', 'atSplitText', 'atListDates', 'atHintHtml', 'atCheck', 'attendanceBlock', 'buildAttendancePdf'].map((nm) => grab(html, nm)).join('\n');
  function mk(S) {
    const texts = []; let pages = 1;
    const doc = new Proxy({}, { get: (_, k) => k === 'text' ? (t) => { texts.push([].concat(t).join(' ')); }
      : k === 'addPage' ? () => { pages++; } : k === 'getTextWidth' ? () => 10 : k === 'splitTextToSize' ? (t) => [t] : () => {} });
    const ctx = { S, TEAL: '#0e6072', texts, pages: () => pages, window: { jspdf: { jsPDF: function () { return doc; } } },
      ciLogoImg() {}, dpTouch: () => false, dateFieldHTML: (id, v) => '<button data-datefield="' + id + '">' + v + '</button>', accWrap: (id, t, body) => body };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
  }
  const P = { id: 1001, name: 'Test Mitglied', nr: '10001', birthday: '1990-05-04' };
  const okData = { ok: true, checkins: 10, days: 8, dates: ['2026-03-01', '2026-03-02', '2026-03-04', '2026-03-06', '2026-03-09', '2026-03-11', '2026-03-13', '2026-03-16'] };
  const base = (o) => Object.assign({ atFrom: '2026-03-01', atTo: '2026-03-28', atPreset: '', atData: okData, atLoading: false, atCount: null, atList: false }, o || {});

  let X = mk(base());
  let rr = X.atResolve();
  ok('6a. ohne Eingabe: Zahl aus Magicline', rr.n === 8 && rr.manual === false);
  ok('6b. Hinweis „aus Magicline: 10 Check-ins an 8 Tagen“', /aus Magicline: 10 Check-ins an 8 Tagen/.test(X.atHintHtml()));
  X = mk(base({ atCount: '12' })); rr = X.atResolve();
  ok('6c. Eingabe hat Vorrang + „von Hand geändert“', rr.n === 12 && rr.manual === true && /von Hand geändert/.test(X.atHintHtml()));
  X = mk(base({ atCount: '8' }));
  ok('6d. Eingabe gleich Magicline-Wert gilt nicht als geändert', X.atResolve().manual === false);
  X = mk(base({ atCount: '3,5' }));
  ok('6e. keine ganze Zahl -> ungültig, kein PDF', X.atResolve().invalid === true && /ganze Zahl/.test(X.atCheck()));
  X = mk(base({ atData: { ok: false } })); rr = X.atResolve();
  ok('6f. Magicline-Fehler: Feld leer + „bitte eintragen“', rr.n === null && /bitte Anzahl eintragen/.test(X.atHintHtml())
    && /data-atcount value=""/.test(X.attendanceBlock(P)) && /eintragen/.test(X.atCheck()));
  X = mk(base({ atData: { ok: false }, atCount: '20' }));
  ok('6g. Fehler + Handeingabe -> PDF möglich', X.atResolve().n === 20 && X.atCheck() === '');
  X = mk(base({ atData: { ok: true, checkins: 0, days: 0, dates: [] } }));
  ok('6h. Magicline liefert 0 -> 0 (echte Zahl, kein Raten)', X.atResolve().n === 0 && /data-atcount value="0"/.test(X.attendanceBlock(P)));
  ok('6i. Ø pro Woche: 8 in 28 Tagen = 2,0; 52 in 365 Tagen = 1,0; < 1 Woche zählt als 1 Woche',
    X.atPerWeek(8, '2026-03-01', '2026-03-28') === '2,0' && X.atPerWeek(52, '2026-01-01', '2026-12-31') === '1,0' && X.atPerWeek(3, '2026-03-01', '2026-03-03') === '3,0');
  X = mk({});
  X.atPresetSilent('lastyear');
  ok('6j. Schnellwahl letztes Kalenderjahr', /^\d{4}-01-01$/.test(X.S.atFrom) && X.S.atTo === X.S.atFrom.slice(0, 4) + '-12-31' && +X.S.atFrom.slice(0, 4) === new Date().getFullYear() - 1);
  X.atPresetSilent('12m');
  ok('6k. Vorgabe 12 Monate bis heute', X.S.atTo === X.ciYmd(new Date()) && X.atSpanDays(X.S.atFrom, X.S.atTo) >= 365);

  // PDF
  const pdf = (S) => { const x = mk(S); x.buildAttendancePdf(P); return { t: x.texts.join(' | '), pages: x.pages() }; };
  let o = pdf(base());
  ok('6l. PDF: Bestätigungssatz mit Zeitraum und Tagen',
    o.t.includes('Hiermit bestätigt das Fit-Inn Trier, dass Test Mitglied im Zeitraum vom 01.03.2026 bis 28.03.2026 an 8 Tagen am Fitnesstraining im Fit-Inn Trier teilgenommen hat.'), o.t);
  ok('6m. PDF: Name, Mitgliedsnummer, Geburtsdatum, Ø pro Woche', /Test Mitglied/.test(o.t) && /10001/.test(o.t) && /04\.05\.1990/.test(o.t) && /Ø PRO WOCHE \| 2,0/.test(o.t));
  ok('6n. PDF ohne Schalter: keine Liste', !/Trainingstage \(/.test(o.t));
  o = pdf(base({ atList: true }));
  ok('6o. PDF mit Liste: 8 Trainingstage, deutsches Datum', /Trainingstage \(8\)/.test(o.t) && /16\.03\.2026/.test(o.t));
  o = pdf(base({ atList: true, atCount: '12' }));
  ok('6p. Handeingabe: Zahl 12, keine Liste, kein Check-in-Hinweis', /an 12 Tagen/.test(o.t) && !/Trainingstage \(/.test(o.t) && !/Check-ins am Studioeingang/.test(o.t));
  o = pdf(base({ atCount: '1', atData: { ok: false } }));
  ok('6q. Einzahl „an 1 Tag“', /an 1 Tag am Fitnesstraining/.test(o.t));
  ok('6r. keine Gesundheits-/Kurs-/Präventionsaussagen', !/gesund|prävention|kurs|zertifi|§ ?20/i.test(pdf(base({ atList: true })).t));
  const many = []; const d0 = Date.parse('2025-01-01T00:00:00Z'); for (let i = 0; i < 300; i++) many.push(new Date(d0 + i * 86400000).toISOString().slice(0, 10));
  o = pdf(base({ atFrom: '2025-01-01', atTo: '2025-12-31', atList: true, atData: { ok: true, checkins: 300, days: 300, dates: many } }));
  ok('6s. lange Liste bricht auf Folgeseiten um', o.pages >= 2 && /27\.10\.2025/.test(o.t), 'Seiten ' + o.pages);

  // Verdrahtung
  ok('6t. Block steht im Tab Dokumente unter der Mitgliedsbestätigung', /membershipBlock\(p\)\+attendanceBlock\(p\)\+docsCard/.test(html));
  ok('6u. Eingabe ohne render (kein Fokusverlust)', /data-atcount\]'\); if\(atc\) atc\.oninput=function\(\)\{[^}]*S\.atCount=this\.value/.test(html));
  ok('6v. Mitgliedswechsel setzt Teilnahme-Zustand zurück', /atReset\(\);/.test(grab(html, 'openProfile')));

  console.log(pass ? 'TEILNAHME PASS' : 'TEILNAHME FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error('FAIL', e); process.exit(1); });
