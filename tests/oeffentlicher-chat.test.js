'use strict';
// A-0592 Lena-Chat auf den öffentlichen Seiten (statt Magicline-Widget).
//  Führt den Einbau-Code jeder Seite in einer nachgebauten Umgebung aus: richtige Adresse, Schalter, Ausfall-Knopf,
//  und dass ref/name aus der Adresszeile nirgends beim Chat ankommen.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const { LENA_CHAT_URL } = require('../lib/features');
const KONTAKT = 'https://fit-inn-trier.de/kontakt';
const SEITEN = ['angebot', 'einladung', 'konto-loeschen', 'mitglied-werden', 'probetraining-info', 'probetraining', 'teilen', 'werben'];

let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
const lies = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const einbau = (html) => { const m = html.match(/<script>(\/\* A-0592 [\s\S]*?)<\/script>/g) || []; return m.length === 1 ? m[0].replace(/^<script>|<\/script>$/g, '') : null; };
const warte = () => new Promise((r) => setImmediate(() => setImmediate(r)));

// app: Antwort von /api/app-info (Objekt), 'kaputt' = Netzfehler, 'http500' = Fehlerantwort
async function lauf(code, app, o) {
  o = o || {};
  const teile = [], abrufe = [], uhren = [];
  const el = (tag) => ({ tag, style: {}, attr: {}, setAttribute(k, v) { this.attr[k] = String(v); }, remove() { teile.splice(teile.indexOf(this), 1); } });
  const document = { createElement: el, body: { appendChild(e) { teile.push(e); } }, getElementById: (id) => teile.find((e) => e.id === id) || null, title: 'Einladung von Testperson' };
  const window = { name: o.rahmen ? 'lena-ansicht' : '' }; window.self = window; window.top = o.rahmen ? {} : window;
  const location = { href: 'https://mitglieder.fit-inn-trier.de/einladung?ref=TESTREF1&name=Testperson', search: '?ref=TESTREF1&name=Testperson', pathname: '/einladung' };
  const fetch = (u, opt) => { abrufe.push([u, opt]); return app === 'kaputt' ? Promise.reject(new Error('Netz')) : Promise.resolve({ ok: app !== 'http500', json: () => Promise.resolve(app) }); };
  const umgebung = { window, document, location, fetch, setTimeout: (f, ms) => { uhren.push({ f, ms }); return uhren.length; }, Promise };
  vm.runInNewContext(code, umgebung);
  if (o.doppelt) vm.runInNewContext(code, umgebung);
  await warte();
  return { window, abrufe, uhren, teile, skripte: () => teile.filter((e) => e.tag === 'script'), knoepfe: () => teile.filter((e) => e.tag === 'a') };
}
const AN = { partner: { lenachat: LENA_CHAT_URL } }, AUS = { partner: { lenachat: null } };

(async function () {
  const codes = SEITEN.map((s) => einbau(lies(s + '.html')));
  ok('1. Alle 8 Seiten haben genau einen Einbau, überall wortgleich', codes.every((c) => c && c === codes[0]), SEITEN.filter((s, i) => !codes[i] || codes[i] !== codes[0]).join(', '));
  const alle = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
  const alt = alle.filter((f) => f !== 'mitglieder.html' && /__fiLaunch|chatbot\/widget|ml-member-chatbot/.test(lies(f)));
  ok('2. Keine öffentliche Seite lädt noch das Magicline-Widget', alt.length === 0, alt.join(', '));
  if (!codes[0]) { console.log('\nFEHLER'); process.exit(1); }
  const code = codes[0];

  const a = await lauf(code, AN), s = a.skripte()[0] || { attr: {} };
  ok('3. Schalter an: genau ein Skript mit der festen Adresse, kein Kontakt-Knopf', a.skripte().length === 1 && s.src === LENA_CHAT_URL && a.knoepfe().length === 0, JSON.stringify(a.teile));
  ok('4. Projekt „website“ (keine Portal-Sitzung), sonst keine Angaben an den Chat', JSON.stringify(s.attr) === '{"data-projekt":"website"}' && !/fi_member_token|localStorage|sessionStorage/.test(code), JSON.stringify(s.attr));
  ok('5. ref und name tauchen nirgends auf (Skript, Attribute, Abrufe)', !/TESTREF1|Testperson/.test(JSON.stringify([a.teile, a.abrufe])) && !/location|document\.title|document\.URL/.test(code));
  ok('6. Referrer ohne Pfad und Suchteil', s.referrerPolicy === 'origin');
  ok('7. Doppelt eingebunden: trotzdem nur ein Chat', (await lauf(code, AN, { doppelt: true })).skripte().length === 1);

  const b = await lauf(code, AUS);
  ok('8. FEATURE_LENA_CHAT=0: kein Skript, Knopf zur Kontaktseite', b.skripte().length === 0 && b.knoepfe().length === 1 && b.knoepfe()[0].href === KONTAKT, JSON.stringify(b.teile));
  const f = await lauf(code, { partner: { lenachat: 'https://evil.example/x.js' } });
  ok('9. Fremde Adresse aus der Abfrage wird nie geladen', f.skripte().length === 0 && f.knoepfe().length === 1);
  for (const art of ['kaputt', 'http500']) {
    const k = await lauf(code, art);
    ok('10. Abfrage gestört (' + art + '): feste Adresse lädt trotzdem', k.skripte().length === 1 && k.skripte()[0].src === LENA_CHAT_URL && k.knoepfe().length === 0);
  }

  const c = await lauf(code, AN); c.skripte()[0].onerror();
  ok('11. Skript nicht ladbar: Knopf zur Kontaktseite', c.knoepfe().length === 1 && c.knoepfe()[0].href === KONTAKT);
  const z = await lauf(code, AN); z.uhren.forEach((u) => u.f());
  const vorher = z.knoepfe().length; z.window.LenaChat = {}; z.skripte()[0].onload();
  ok('12. Verbindung hängt: Knopf kommt, verschwindet, sobald der Chat doch lädt', vorher === 1 && z.knoepfe().length === 0, vorher + '/' + z.knoepfe().length);
  const g = await lauf(code, AN); g.window.LenaChat = {}; g.skripte()[0].onload(); g.uhren.forEach((u) => u.f());
  ok('13. Chat läuft: Zeitlimit bringt keinen zweiten Knopf', g.knoepfe().length === 0);
  const r = await lauf(code, AN, { rahmen: true });
  ok('14. Seite im Chatfenster (lena-ansicht): weder Chat noch Knopf', r.teile.length === 0 && r.abrufe.length === 0);

  console.log(pass ? '\nALLE OK' : '\nFEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
