'use strict';
/**
 * A-0397 · Teambereich „Heute-Cockpit“ (assets/team-cockpit.js/.css).
 *
 * Teil 1 (immer): Einbindung, Rückfall /team?alt=1, alle 18 Bereiche erreichbar,
 *   Knöpfe ohne Recht für Trainer ausgeblendet, Öffnungszeiten statt fester Uhrzeit.
 * Teil 3 (immer): Lena-Team-Zugang + Mitarbeiter-Termine (Endpunkte unverändert erreichbar).
 * Teil 2 (Browser, überspringt sich ohne playwright/Chromium): echte Team-Seite gegen die
 *   echten Endpunkte (api/team/*) mit Ersatz-Speicher (tests/_memredis.js). Nichts geht nach
 *   außen – jeder fremde fetch wird abgewiesen, Magicline-Daten kommen aus Stubs.
 *   Handy (390 px) und Schreibtisch (1280 px): Anmelden, jeder Bereich einmal, Kassenbuch
 *   erfassen/speichern/Preise/Prüfung/PDF/Abschluss/Wieder öffnen, Anwesenheit (PDF),
 *   Mitgliedschaftsbestätigung Woche/Monat, Termine, WhatsApp-Abläufe-Schalter, Rückfall alt.
 *   Erwartung: 0 Seitenfehler, 0 Konsolenfehler.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const KV = 'https://ersatz-kv.test';
Object.assign(process.env, {
  KV_REST_API_URL: KV, KV_REST_API_TOKEN: 'ersatz', TEAM_PASSWORD: 'cockpit-test-pw',
  LENA_TEAM_TOKEN: 'lena-test-token-0123456789abcdef', HUB_FEED_KEY: 'hub-test-key',
  ML_API_KEY: '', ML_TENANT: '', JOURNEYS: '1', JOURNEYS_MODE: 'dry', AI_PROVIDER: 'none',
});
delete process.env.KV_URL; delete process.env.UPSTASH_REDIS_REST_URL;
const R = require('./_memredis').create();

// Alles außer dem Ersatz-Speicher wird abgewiesen – so kann der Test nie echte Dienste erreichen.
const echtFetch = globalThis.fetch;
const extern = [];
globalThis.fetch = async function (input, init) {
  const u = String(input && input.url ? input.url : input);
  if (u.indexOf(KV) === 0) {
    const cmds = JSON.parse((init && init.body) || '[]');
    const out = await R.store.redisPipeline(cmds);
    return new Response(JSON.stringify(out.map((x) => ({ result: x }))), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (/^http:\/\/127\.0\.0\.1:/.test(u)) return echtFetch(input, init);
  extern.push(u.replace(/\?.*$/, ''));
  return new Response('{"error":"extern_gesperrt"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
};

let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

// ── Teil 1: statisch ──
const html = fs.readFileSync(path.join(ROOT, 'team-backend.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'assets/team-cockpit.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'assets/team-cockpit.css'), 'utf8');
const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
ok('1. Team-Seite lädt das Cockpit-CSS', /<link rel="stylesheet" href="\/assets\/team-cockpit\.css/.test(html));
ok('1b. … und das Cockpit-Skript NACH dem Hauptskript', html.lastIndexOf('/assets/team-cockpit.js') > html.lastIndexOf('function goScreen('));
ok('1c. Rückfall: ?alt=1 merkt sich die alte Ansicht im Tab, ?alt=0 hebt auf', /get\('alt'\)==='1'/.test(js) && /get\('alt'\)==='0'/.test(js) && /sessionStorage\.getItem\(ALT\)==='1'\) return/.test(js));
ok('1d. Kein Link/Hinweis auf die alte Ansicht in der Oberfläche', !/alt=1/.test(code));
ok('1e. Keine Entwurfs-Sperre im Live-Skript', !/entwurf/i.test(code) && !/window\.tapi\s*=/.test(code));
ok('1f. CSS greift global nur mit html[data-cockpit] (alte Ansicht unberührt)', !/data-ent/.test(css) && /html\[data-cockpit\] body/.test(css));
const slugs = (html.match(/var SCREEN2SLUG=\{([^}]*)\}/) || [])[1] || '';
const screens = slugs.split(',').map((x) => x.split(':')[0].trim()).filter(Boolean);
const grp = (js.match(/var GRUPPEN=\[([\s\S]*?)\];/) || [])[1] || '';
const fehlt = screens.filter((k) => grp.indexOf("'" + k + "'") < 0);
ok('2. Alle ' + screens.length + ' Bereiche stehen unter „Alle Bereiche“', screens.length === 17 && fehlt.length === 0, fehlt.join(','));
ok('2b. Jeder Bereich hat einen Alltagsnamen', screens.every((k) => new RegExp('[{,\\s]' + k + ":'").test(js)), screens.filter((k) => !new RegExp('[{,\\s]' + k + ":'").test(js)).join(','));
ok('3. „Nachricht senden“ nur für Admins (Server verlangt admin.manage)', /\(isAdmin\(\)\?'<button data-msgsend="1"/.test(html) && /\(isAdmin\(\)\?'<div[^']*><button data-msgsend2="1"/.test(html));
// A-0403: Rückholung im Teambereich für alle ausgeblendet (API + gespeicherte Daten bleiben).
ok('3b. Keine Rückholung mehr im Teambereich (Menü, Knöpfe, Karten)', !/Rückhol|winback|data-wbopen|data-rhooffer|dashRetentionCard|memberOffersCard|\/api\/team\/retention/i.test(html + js + css) && !/'wb'/.test(grp) && !/wb:'/.test(slugs));
ok('4. „Studio geöffnet“ aus /api/hours statt fest 7–22 Uhr', /fetch\('\/api\/hours'/.test(js) && !/h>=7&&h<22/.test(js));

// ── Stubs für alles, was sonst Magicline bräuchte ──
const TODAY = new Date();
const iso = (h, m) => { const d = new Date(TODAY); d.setHours(h, m || 0, 0, 0); return d.toISOString(); };
const PROFIL = {
  id: '9001', name: 'Erika Testfrau', nr: '1000', status: 'active', email: 'erika@example.test', phone: '+49 151 0000000',
  birthday: '01.01.1990', address: 'Teststr. 1, 54290 Trier',
  contract: { contractId: 'c1', rateName: 'Premium', startDate: '01.01.2025', status: 'ACTIVE', price: 9.9, paymentInterval: 'WEEK' },
  history: [], tags: [], appointments: [], measurements: [], benefits: [], handled: 0,
};
const STUB = {
  '/api/auslastung': { count: 12, max: 60, percent: 20, status: 'low' },
  '/api/hours': { available: true, openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '00:00:00', timeTo: '23:59:00' }], closingHours: [] },
  '/api/trial/slots': { ok: true, slots: [] },
  '/api/team/employees': { ok: true, employees: [{ id: 'e1', name: 'Gudrun' }] },
  '/api/team/checkins': (q) => (q.get('live') ? { ok: true, present: 3, recent: [{ name: 'Max Muster', at: Date.now() - 6e5 }] } : { ok: true, checkins: [{ in: iso(9), out: iso(10) }] }),
  '/api/team/appointments': { ok: true, available: true, appointments: [{ start: iso(17), end: iso(18), title: 'Probetraining' }, { start: iso(10), end: iso(11), title: 'Einführung' }] },
  '/api/team/members': (q) => (q.get('id') ? { ok: true, profile: PROFIL } : { ok: true, members: [{ id: '9001', name: 'Erika Testfrau', nr: '1000' }], results: [{ id: '9001', name: 'Erika Testfrau', nr: '1000' }] }),
  '/api/team/attendance': { ok: true, days: 24, dates: ['2026-12-01', '2026-12-03'], magicline: { ok: true }, mywellness: { ok: true }, mlCount: 20, mwOnlyCount: 4 },
  '/api/team/dues': { ok: true, members: [] },
  '/api/team/churn': { ok: true, members: [] },
  '/api/team/duplicates': { ok: true, groups: [] },
  '/api/team/new-members': { ok: true, members: [{ id: '9001', name: 'Erika Testfrau', nr: '1000', since: Date.now() - 864e5 }] },
  '/api/team/documents': { ok: true, documents: [] },
  '/api/team/access-medium': { ok: true, media: [] },
  '/api/team/pause': { ok: true, pauses: [] },
  '/api/team/cancel': { ok: true, eligible: false },
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const serverFehler = [];

function startServer() {
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const p = u.pathname;
    try {
      if (p === '/team' || p.indexOf('/team/') === 0) { res.setHeader('Content-Type', TYPES['.html']); return res.end(fs.readFileSync(path.join(ROOT, 'team-backend.html'))); }
      if (p === '/favicon.ico') { res.statusCode = 204; return res.end(); }
      if (p.indexOf('/api/') === 0) {
        res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store');
        const st = STUB[p];
        if (st && req.method === 'GET') return res.end(JSON.stringify(typeof st === 'function' ? st(u.searchParams) : st));
        if (st && req.method === 'POST' && p !== '/api/team/members') return res.end('{"ok":true}');
        const f = path.join(ROOT, p + '.js');
        if (!f.startsWith(path.join(ROOT, 'api')) || !fs.existsSync(f)) { res.statusCode = 404; return res.end('{}'); }
        req.query = Object.fromEntries(u.searchParams);
        await require(f)(req, res);
        if (res.statusCode >= 500) serverFehler.push(req.method + ' ' + p + ' ' + res.statusCode);
        return;
      }
      const f = path.join(ROOT, decodeURIComponent(p));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('nope'); }
      res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
      fs.createReadStream(f).pipe(res);
    } catch (e) { serverFehler.push(p + ' ' + e.message); if (!res.headersSent) res.statusCode = 500; res.end('{}'); }
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port })));
}

function findChromium() {
  if (process.env.PW_CHROMIUM && fs.existsSync(process.env.PW_CHROMIUM)) return process.env.PW_CHROMIUM;
  for (const b of ['/opt/pw-browsers', path.join(process.env.HOME || '/root', '.cache/ms-playwright')]) {
    if (!fs.existsSync(b)) continue;
    for (const d of fs.readdirSync(b).sort().reverse()) {
      if (!/^chromium-/.test(d)) continue;
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const p = path.join(b, d, rel); if (fs.existsSync(p)) return p; }
    }
  }
  return null;
}

async function api(port, method, p, body, token) {
  const r = await echtFetch('http://127.0.0.1:' + port + p, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  return { status: r.status, j };
}

(async () => {
  const { srv, port } = await startServer();
  const base = 'http://127.0.0.1:' + port;

  // ── Teil 3: Lena-Team-Zugang + Mitarbeiter-Termine ──
  const lt = await api(port, 'GET', '/api/team/me', null, process.env.LENA_TEAM_TOKEN);
  ok('5. Lena-Team-Zugang: /api/team/me mit festem Schlüssel → 200', lt.status === 200, JSON.stringify(lt));
  const kbL = await api(port, 'GET', '/api/team/kassenbuch', null, process.env.LENA_TEAM_TOKEN);
  ok('5b. … Kassenbuch lesen geht', kbL.status === 200 && kbL.j && kbL.j.ok, kbL.status);
  const lo = await api(port, 'POST', '/api/team/impersonate', { id: '9001' }, process.env.LENA_TEAM_TOKEN);
  ok('5c. … „Login als Mitglied“ ist für Lena gesperrt', lo.status === 401 || lo.status === 403, lo.status);
  const mt0 = await api(port, 'GET', '/api/team/mitarbeiter-termine?employeeId=1');
  const mt1 = await api(port, 'GET', '/api/team/mitarbeiter-termine?employeeId=1', null, process.env.HUB_FEED_KEY);
  ok('6. Mitarbeiter-Termine: ohne Schlüssel abgewiesen, mit Schlüssel erreichbar', mt0.status === 401 && mt1.status !== 401 && mt1.status !== 404, mt0.status + '/' + mt1.status);

  // ── Teil 2: Browser ──
  let chromium = null;
  try { chromium = require('playwright-core').chromium; } catch (e) { try { chromium = require('playwright').chromium; } catch (e2) { chromium = null; } }
  const EXE = chromium && findChromium();
  if (!chromium || !EXE) {
    console.log('TEAM-COCKPIT BROWSER UEBERSPRUNGEN: ' + (!chromium ? 'playwright-core fehlt' : 'kein Chromium'));
    srv.close(); console.log(pass ? 'TEAM-COCKPIT PASS' : 'TEAM-COCKPIT FAIL'); process.exit(pass ? 0 : 1);
  }
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const monat = TODAY.getFullYear() + '-' + String(TODAY.getMonth() + 1).padStart(2, '0');
  const tag = String(TODAY.getDate());

  async function lauf(name, viewport) {
    R.reset();
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, deviceScaleFactor: 1, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    const page = await ctx.newPage();
    const fehler = [];
    page.on('pageerror', (e) => fehler.push('JS: ' + e.message.split('\n')[0]));
    page.on('console', (m) => { if (m.type() === 'error') fehler.push('Konsole: ' + m.text().slice(0, 160)); });
    page.on('dialog', (d) => d.accept().catch(() => {}));
    await page.route(/fonts\.googleapis|fonts\.gstatic/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }).catch(() => {}));
    const L = name + ': ';

    await page.goto(base + '/team', { waitUntil: 'domcontentloaded' });
    await page.fill('input[type="password"]', process.env.TEAM_PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.eApp.eA', { timeout: 10000 });
    ok(L + 'Anmelden → neues Cockpit', await page.locator('.eHero h1').count() === 1);
    await page.waitForFunction(() => /Termine? heute/.test((document.querySelector('.eSatz') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const satz = await page.locator('.eSatz').innerText();
    ok(L + 'Tagessatz mit Terminen', /2 Termine heute/.test(satz), satz);
    await page.waitForSelector('.eAus .ePunkt', { timeout: 5000 }).catch(() => {});
    ok(L + 'Studio-Status aus Öffnungszeiten', await page.locator('.eAus .ePunkt.auf').count() === 1);

    if (process.env.COCKPIT_SHOTS) await page.screenshot({ path: path.join(process.env.COCKPIT_SHOTS, name.toLowerCase() + '-heute.png'), fullPage: false });
    // Kasse heute: +2 Kaffee auf der Startseite → automatisch gespeichert (Ersatz-Speicher)
    await page.waitForSelector('[data-kbstep="kaffee"][data-d="1"]', { timeout: 8000 });
    await page.click('[data-kbstep="kaffee"][data-d="1"]');
    await page.click('[data-kbstep="kaffee"][data-d="1"]');
    await page.waitForFunction(() => /gespeichert ·/.test((document.getElementById('cpKbHint') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const m1 = R.json('kb:m:' + monat);
    ok(L + 'Kasse heute: 2 Kaffee gespeichert', m1 && m1.days && m1.days[tag] && String(m1.days[tag].kaffee) === '2', JSON.stringify(m1 && m1.days && m1.days[tag]));

    // Jeder Bereich einmal über „Alle Bereiche“
    const kaputt = [];
    for (const k of ['inbox', 'members', 'newmembers', 'appts', 'trial', 'help', 'stats', 'msg', 'leads', 'tester', 'kassenbuch', 'feedback', 'community', 'shoporders', 'finn', 'journeys', 'dash']) {
      const vorher = fehler.length;
      await page.click('[data-eall]');
      await page.waitForSelector('.eBlatt [data-ego="' + k + '"]', { timeout: 5000 });
      await page.click('.eBlatt [data-ego="' + k + '"]');
      await page.waitForTimeout(300);
      const t = await page.locator('.mainBody').innerText().catch(() => '');
      if (t.trim().length < 20) kaputt.push(k + ' leer');
      if (fehler.length > vorher) kaputt.push(k + ': ' + fehler[vorher]);
    }
    ok(L + 'alle 17 Bereiche öffnen ohne Fehler', kaputt.length === 0, kaputt.join(' ; '));

    // Kassenbuch: Tageswert, Preis, Prüfung, PDF, Abschluss, Wieder öffnen
    await page.click('.eTabs [data-ego="kassenbuch"]');
    await page.waitForSelector('[data-kbd="' + tag + '"][data-kbf="eiweissshake"]', { timeout: 8000 }).catch(() => {});
    const shake = page.locator('[data-kbd="' + tag + '"][data-kbf="eiweissshake"]').first();
    if (await shake.count()) { await shake.fill('3'); await shake.dispatchEvent('input'); await shake.blur(); }
    const tg = page.locator('[data-kbtog]'); if (await tg.count()) await tg.first().click();
    const preis = page.locator('[data-kbd="_price"][data-kbf="kaffee"]').first();
    if (await preis.count()) { await preis.fill('1,80'); await preis.dispatchEvent('input'); await preis.blur(); }
    await page.waitForTimeout(2500);
    const m2 = R.json('kb:m:' + monat);
    ok(L + 'Kassenbuch: Tageswert gespeichert', m2 && m2.days && m2.days[tag] && String(m2.days[tag].eiweissshake) === '3', JSON.stringify(m2 && m2.days && m2.days[tag]));
    ok(L + 'Kassenbuch: Monatspreis gespeichert', m2 && m2.prices && Number(m2.prices.kaffee) === 1.8, JSON.stringify(m2 && m2.prices));
    await page.click('[data-kbcheck]');
    await page.waitForTimeout(1000);
    ok(L + 'Kassenbuch: Prüfung antwortet ohne Absturz', (await page.locator('.mainBody').innerText()).length > 50);
    const dl = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await page.click('[data-kbpdf]');
    const d = await dl;
    ok(L + 'Kassenbuch: PDF-Export lädt eine Datei', d && /kassenbuch-\d{4}-\d{2}\.pdf/.test(d.suggestedFilename()), d ? d.suggestedFilename() : 'kein Download');
    await page.click('[data-kbclose]');
    await page.waitForFunction(() => /abgeschlossen und als PDF/i.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
    const m3 = R.json('kb:m:' + monat);
    ok(L + 'Kassenbuch: Monat abgeschlossen + PDF abgelegt', m3 && m3.closed === true && R.S.has('kb:pdf:' + monat), JSON.stringify({ closed: m3 && m3.closed, pdf: R.S.has('kb:pdf:' + monat) }));
    await page.click('[data-kbreopen]');
    await page.waitForFunction(() => /wieder geöffnet/i.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
    const m4 = R.json('kb:m:' + monat);
    ok(L + 'Kassenbuch: wieder geöffnet', m4 && !m4.closed && !R.S.has('kb:pdf:' + monat));

    if (process.env.COCKPIT_SHOTS) await page.screenshot({ path: path.join(process.env.COCKPIT_SHOTS, name.toLowerCase() + '-kassenbuch.png') });
    // Mitglied: Profil, Anwesenheit (PDF), Mitgliedschaftsbestätigung Woche/Monat, Teilnahme
    await page.goto(base + '/team/mitglieder/9001', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-ptab="docs"]', { timeout: 10000 });
    ok(L + 'Profil öffnet im neuen Rahmen', await page.locator('.eApp.eA').count() === 1);
    await page.click('[data-acc="checkins"]');
    await page.waitForSelector('[data-cidownload]', { timeout: 8000 });
    const dl2 = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await page.click('[data-cidownload]');
    ok(L + 'Anwesenheit: Bestätigung als PDF', !!(await dl2));
    await page.click('[data-ptab="docs"]');
    await page.click('[data-acc="mship"]');
    await page.waitForSelector('[data-mbinterval]', { timeout: 8000 });
    const iv = await page.locator('[data-mbinterval]').evaluateAll((n) => n.map((x) => x.getAttribute('data-mbinterval')));
    await page.locator('[data-mbinterval]').last().click();
    await page.locator('[data-mbinterval]').first().click();
    const dl3 = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await page.click('[data-mbdownload]');
    const d3 = await dl3;
    ok(L + 'Mitgliedschaftsbestätigung: Woche/Monat wählbar + PDF', iv.length >= 2 && !!d3, JSON.stringify(iv) + ' dl=' + !!d3);
    await page.click('[data-acc="teiln"]');
    await page.waitForSelector('[data-atdownload]', { timeout: 8000 });
    const dl4 = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await page.click('[data-atdownload]');
    ok(L + 'Teilnahmebestätigung: PDF', !!(await dl4));

    // Termine: Woche blättern
    await page.click('.eTabs [data-ego="appts"]');
    await page.waitForSelector('[data-apptnext]', { timeout: 8000 });
    await page.click('[data-apptnext]'); await page.click('[data-appttoday]');
    await page.waitForTimeout(300);
    ok(L + 'Termine: Woche blättern + Heute', /Einführung|Probetraining/.test(await page.locator('.mainBody').innerText()));

    // WhatsApp-Abläufe: Schalter umlegen → Speicher ändert sich
    await page.click('[data-eall]'); await page.click('.eBlatt [data-ego="journeys"]');
    await page.waitForSelector('[data-jrtoggle]', { timeout: 8000 });
    const vorher = JSON.stringify(R.keys().filter((x) => /^jr:/.test(x)).sort().map((k) => [k, R.S.get(k) || null]));
    await page.locator('[data-jrtoggle]').first().click();
    await page.waitForTimeout(1000);
    const nachher = JSON.stringify(R.keys().filter((x) => /^jr:/.test(x)).sort().map((k) => [k, R.S.get(k) || null]));
    ok(L + 'WhatsApp-Abläufe: Schalter speichert', vorher !== nachher, nachher.slice(0, 200));

    // Aktualisieren
    await page.click('.eTabs [data-ego="dash"]'); await page.click('[data-ereload]');
    await page.waitForTimeout(400);

    // Rückfall alte Ansicht
    await page.goto(base + '/team?alt=1', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    ok(L + 'Rückfall /team?alt=1 zeigt die alte Ansicht', await page.locator('.eApp').count() === 0 && await page.locator('.mb-sidebar').count() === 1);
    await page.goto(base + '/team?alt=0', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.eApp.eA', { timeout: 8000 });

    // Barrierefreiheit kurz: Knöpfe benannt, Ziele ≥ 40 px, aktiver Reiter markiert, Sprache
    const a11y = await page.evaluate(() => {
      const ohne = Array.from(document.querySelectorAll('.eApp button, .eApp a')).filter((b) => !(b.innerText || '').trim() && !b.getAttribute('aria-label')).map((b) => b.outerHTML.slice(0, 60));
      const klein = Array.from(document.querySelectorAll('.eTop button, .eQ, .eRow, .eSuche button, .eStep-c button')).filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height < 40; }).length;
      return { ohne, klein, cur: document.querySelectorAll('.eTabs [aria-current="page"]').length, lang: document.documentElement.lang };
    });
    ok(L + 'Barrierefreiheit: Knöpfe benannt, Ziele ≥ 40 px, aktiver Reiter, Sprache de', a11y.ohne.length === 0 && a11y.klein === 0 && a11y.cur === 1 && /^de/.test(a11y.lang), JSON.stringify(a11y));
    await page.click('[data-eall]');
    await page.keyboard.press('Escape');
    ok(L + 'Blatt „Alle Bereiche“ schließt mit Escape', await page.locator('.eBlatt').count() === 0);
    await page.click('[data-eall]'); await page.click('.eBlatt [data-eact="logout"]');
    await page.waitForSelector('input[type="password"]', { timeout: 8000 });
    ok(L + 'Abmelden', await page.locator('.eApp').count() === 0);

    ok(L + '0 Seiten-/Konsolenfehler', fehler.length === 0, fehler.slice(0, 5).join(' ; '));
    await ctx.close();
  }

  await lauf('Handy', { width: 390, height: 844 });
  await lauf('Desktop', { width: 1280, height: 800 });
  ok('7. Keine Serverfehler (5xx) im Testlauf', serverFehler.length === 0, serverFehler.slice(0, 5).join(' ; '));
  await browser.close();
  srv.close();
  console.log(pass ? 'TEAM-COCKPIT PASS' : 'TEAM-COCKPIT FAIL');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.log('FAIL Absturz: ' + (e && e.stack || e)); process.exit(1); });
