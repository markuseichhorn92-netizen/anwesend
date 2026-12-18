'use strict';
// Startseite (A-0441, Dezember 2026): Der Mitgliederbereich ist keine eigene App mehr,
// sondern der Web-Bereich für Daten, Vertrag, Beitrag, Besuche, Termine und die
// WhatsApp-Links. Abgesichert wird: eine Begrüßung, nächster Termin im Hero, keine
// Reste der alten App (Einchecken, Standort-Frage, Upfit, Lena-Tipp, Fragebogen),
// Lena auf WhatsApp + beide Apps verlinkt, feste Leiste Start · Termine · Vertrag ·
// Hilfe · Profil, abgeschaltete Bereiche führen auf die Startseite.
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');

let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

// ── 1. Quelltext ──
ok('1. Leiste auf der Startseite zeigt nur das Datum (keine ab-greet-Zeile mehr)', !/class="ab-greet"/.test(html) && /data-ab="date"/.test(html));
ok('1b. Hero ist kein <button> um alles (verschachtelte Knöpfe wären ungültig)', /<div data-hero="home"/.test(html) && !/<button[^>]*data-hero="home"/.test(html));
ok('1c. Startseite ohne Einchecken, Standort-Frage, Lena-Tipp, Upfit, Feedback-Banner', (function () {
  const a = html.indexOf('  function scrHome(){'); const b = html.indexOf('\n  }\n', a);
  const body = a >= 0 && b > a ? html.slice(a, b) : '';
  return body.length > 0 && !/checkinBtn\(\)|geoAskRow\(\)|homeCoachHero\(\)|homeMeinTagHero\(\)|feedbackBanner\(\)|loadFinnTip\(\)/.test(body);
})());
ok('1d. Abgeschaltete Bereiche zentral gesperrt (nav)', /var RETIRED=\{[^}]*card:1[^}]*fort:1[^}]*coach:1[^}]*ern:1/.test(html) && /if\(RETIRED\[s\]\) s='home';/.test(html));
ok('1e. Upfit und Magicline-Chatbot aus', /function upfitUrl\(\)\{ return null; \}/.test(html) && /function mlChatUrl\(\)\{ return null; \}/.test(html));
ok('1f. Kein Rückhol-Rabatt mehr in der Kündigung', !/>10 % Rabatt für 6 Monate<\/div><span/.test(html) && !/data-act="takeRabatt"/.test(html) && !/if\(t==='apply_discount'\)\{ vaDoDiscount/.test(html) && !/ab rund 1 € pro Trainingstag/.test(html));
ok('1g. WhatsApp-Lena-Nummer + App-Seiten verlinkt', html.includes("WA_LENA_URL='https://wa.me/17756184723'") && html.includes('/app/technogym') && html.includes('/app/fitinn'));

(async function () {
  let chromium = null;
  try { chromium = require('playwright-core').chromium; } catch (e) { chromium = null; }
  const bin = [process.env.PW_CHROME || '', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome']
    .filter(function (p) { try { return p && fs.existsSync(p); } catch (e) { return false; } })[0];
  if (!chromium || !bin) {
    console.log('HINWEIS Kein Browser vorhanden - die Oberflaeche wurde NICHT geprueft.');
    console.log(pass ? 'STARTSEITE PASS (ohne Browser)' : 'STARTSEITE FAIL');
    process.exit(pass ? 0 : 1);
  }

  const in3 = new Date(Date.now() + 3 * 864e5);
  const server = http.createServer(function (req, res) {
    const u = String(req.url || '').split('?')[0];
    const J = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u === '/api/member/me') return J({ ok: true, profile: { firstName: 'Mara', lastName: 'M' }, contract: { rateName: 'Flex 12', active: true } });
    if (u === '/api/member/appointments') return J({ ok: true, appointments: [{ id: 'a1', title: 'Einführungstraining', startDateTime: in3.toISOString() }] });
    if (u === '/api/member/checkins') return J({ ok: true, checkins: [{ in: new Date(Date.now() - 2 * 864e5).toISOString() }] });
    if (u.indexOf('/api/') === 0) return J({ ok: true });
    const f = path.join(ROOT, u === '/' ? '/mitglieder.html' : u);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'application/javascript' : (u.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8') });
    res.end(fs.readFileSync(f));
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  const basis = 'http://127.0.0.1:' + server.address().port;
  const b = await chromium.launch({ executablePath: bin });

  async function openPage(vp, ohneFragebogen) {
    const c = await b.newContext({ viewport: vp || { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const p = await c.newPage();
    const fehler = []; p.on('pageerror', function (e) { fehler.push(String(e.message)); });
    await p.addInitScript(function (leer) {
      try {
        localStorage.setItem('fi_member_token', 'test');
        if (!leer) localStorage.setItem('fi_ob_v2', JSON.stringify({ goal: 'abnehmen', freq: 3 }));
        localStorage.setItem('fi_flags_srv', JSON.stringify({ ern: false, social: false, demo: false, train: false, vital: false, abo: false, upfit: 'https://fit-inn-trier.upfit.io/' }));
      } catch (e) {}
    }, !!ohneFragebogen);
    await p.goto(basis + '/mitglieder.html', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1100);
    return { c: c, p: p, fehler: fehler };
  }
  const click = (p, sel) => p.evaluate(function (s) { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel);

  // ── 2. Handy 390 px ──
  let m = await openPage();
  const st = await m.p.evaluate(function () {
    const body = document.getElementById('app').innerText;
    const hero = document.querySelector('[data-hero="home"]');
    const nav = document.getElementById('btmnav');
    const wa = document.querySelector('a[href^="https://wa.me/17756184723"]');
    return {
      greetings: (body.match(/Guten (Morgen|Tag|Abend)|Gute Nacht/g) || []).length,
      date: (document.querySelector('#appbar [data-ab="date"]') || {}).textContent || '',
      appt: hero ? (hero.querySelector('[data-hero="appt"]') || {}).innerText || '' : '',
      nested: hero ? hero.querySelectorAll('button button').length : -1,
      alt: /Einchecken|Upfit|Tipp des Tages|Standort erlauben|Deine Meinung zählt/.test(body),
      waTop: wa ? wa.getBoundingClientRect().top : -1,
      apps: /Technogym-App/.test(body) && /Fit-Inn App/.test(body),
      nav: nav ? nav.innerText.replace(/\s+/g, ' ').trim() : ''
    };
  });
  ok('2. Genau EINE Begrüßung, Leiste zeigt das Datum', st.greetings === 1 && /^(Sonntag|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag), /.test(st.date.trim()), JSON.stringify(st));
  ok('2b. Nächster Termin steht im Hero (Titel + Tag)', /Einführungstraining/.test(st.appt) && /\d{1,2}\.\d{1,2}\./.test(st.appt), st.appt);
  ok('2c. Keine verschachtelten Knöpfe im Hero', st.nested === 0);
  ok('2d. Keine Reste der alten App auf der Startseite', !st.alt);
  ok('2e. Lena auf WhatsApp + beide Apps auf der Startseite', st.waTop > 0 && st.apps, JSON.stringify(st));
  ok('2f. Leiste: Start · Termine · Vertrag · Hilfe · Profil', st.nav === 'Start Termine Vertrag Hilfe Profil', st.nav);
  await click(m.p, '#btmnav [data-arg="contract"]'); await m.p.waitForTimeout(400);
  const vertrag = await m.p.evaluate(function () { return document.getElementById('app').innerText; });
  ok('2g. Leiste „Vertrag" öffnet den Vertrag', /Vertragskopie/.test(vertrag), vertrag.slice(0, 120));
  ok('2h. Keine Skriptfehler', m.fehler.length === 0, m.fehler.join(' | '));
  await m.c.close();

  // ── 3. Ohne gespeicherten Fragebogen: kein Fragebogen-Overlay mehr ──
  m = await openPage(null, true);
  const ob = await m.p.evaluate(function () { return /Willkommen bei|Vital-Check/.test(document.body.innerText); });
  ok('3. Kein Willkommens-Fragebogen (Coach/Vital-Check) mehr', !ob);
  ok('3b. Keine Skriptfehler', m.fehler.length === 0, m.fehler.join(' | '));
  await m.c.close();

  // ── 4. iPhone SE: Hero + Termin über der Falz ──
  m = await openPage({ width: 375, height: 667 });
  const se = await m.p.evaluate(function () { const a = document.querySelector('[data-hero="appt"]'); return { top: a ? a.getBoundingClientRect().bottom : 9999 }; });
  ok('4. iPhone SE: nächster Termin ohne Scrollen sichtbar', se.top < 667, JSON.stringify(se));
  await m.c.close();

  await b.close(); server.close();
  console.log(pass ? 'STARTSEITE PASS' : 'STARTSEITE FAIL');
  process.exit(pass ? 0 : 1);
})().catch(function (e) { console.error(e); console.log('STARTSEITE FAIL'); process.exit(1); });
