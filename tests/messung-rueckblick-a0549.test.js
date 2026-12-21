'use strict';
// A-0549 Messung der Rückblick-Seite (/jahr + Ansicht im Mitgliederbereich): feste Namen, nie Personenbezug,
// Seite läuft fehlerfrei auch ohne Mess-Baustein (/_m/ antwortet nicht). Nur erfundene Daten, kein Netz.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const jahr = fs.readFileSync(path.join(ROOT, 'jahr.html'), 'utf8');
const mitg = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');

const ID = /<script defer src="\/_m\/m\.js" data-website-id="([0-9a-f-]{36})"><\/script>/;
ok('jahr.html bindet den Mess-Baustein ein', ID.test(jahr));
ok('gleiche Messung-ID wie der Mitgliederbereich', (jahr.match(ID) || [])[1] === (mitg.match(ID) || [])[1]);
ok('Messung steht vor dem Seiten-Skript (defer, blockiert nichts)', jahr.indexOf('/_m/m.js') < jahr.indexOf("'use strict'"));

// Alle Aufrufe statisch prüfen: nur feste Namen + feste Arten als Textliteral
const NAMEN = ['rueckblick_seite', 'rueckblick_anfrage', 'rueckblick_antwort', 'rueckblick_code', 'rueckblick_gesehen', 'rueckblick_mail'];
const ARTEN = ['sofort', 'mail', 'fehler', 'eingabe', 'angefordert', 'bestaetigt', 'ok', 'seite', 'link'];
const calls = [...jahr.matchAll(/\bmess\(('[a-z_]+')(?:,('[a-z]+'))?\)/g)].concat([...mitg.matchAll(/fiM\(('rueckblick_[a-z]+')(?:,\{art:([^}]*)\})?\)/g)]);
ok('Aufrufe gefunden', calls.length >= 9);
ok('nur bekannte Namen', calls.every((m) => NAMEN.includes(m[1].replace(/'/g, ''))));
ok('Arten sind Textliterale aus fester Liste', calls.every((m) => !m[2] || (m[2].match(/'([a-z]+)'/g) || []).every((a) => ARTEN.includes(a.replace(/'/g, '')))));
ok('Ereignisnamen höchstens 50 Zeichen', NAMEN.every((n) => n.length <= 50));
ok('keine Adresse/Token/Datum in Mess-Aufrufen im Quelltext', !/mess\([^)]*(email|dob|token|\be\b|\bd\b)/.test(jahr) && !/fiM\('rueckblick_[a-z]+',\{[^}]*(email|dob|token|hint|code:)/.test(mitg));

// Ausführen: jahr.html-Skript mit Attrappen (kein Netz)
function lauf(mitMess, antwort, absenden) {
  const mess = [];
  const els = {}, ev = {};
  const el = (id) => els[id] || (els[id] = { id, value: '', style: {}, hidden: false, disabled: false, classList: { add() {}, remove() {} }, setAttribute() {}, getAttribute() { return null; }, querySelector() { return { setAttribute() {} }; }, focus() {}, addEventListener(t, f) { ev[id + ':' + t] = f; }, textContent: '' });
  const doc = { getElementById: el, body: { classList: { add() {}, remove() {} } } };
  const win = { matchMedia: () => ({ matches: false }), AbortController, setTimeout, clearTimeout, setInterval, clearInterval, location: { replace() {} } };
  if (mitMess) win.fiMess = (n, d) => mess.push([n, d]);
  const sess = {};
  const ctx = vm.createContext(Object.assign(win, { window: win, document: doc, sessionStorage: { setItem: (k, v) => { sess[k] = v; } }, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, Date, JSON, Math, String, Object, fetch: async () => ({ json: async () => antwort() }), console }));
  const code = [...jahr.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
  let err = null;
  try { vm.runInContext(code, ctx); } catch (e) { err = e; }
  return { mess, err, el, ev, ctx };
}
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const MAILADR = 'anna@beispiel.de', GEBURT = '17.05.1990', TOK = 'tok1234567890abcdef';
  for (const [name, antwort, art] of [['Sofort-Zugang', () => ({ ok: true, token: TOK, ttlSec: 1800, go: 'home' }), 'sofort'], ['Mail-Weg', () => ({ ok: true, mail: true, message: 'Link per Mail an ' + MAILADR }), 'mail'], ['Fehler', () => ({ ok: false, message: 'Fehler für ' + MAILADR }), 'fehler']]) {
    const r = lauf(true, antwort);
    ok(name + ': Seite lädt ohne Fehler', !r.err);
    await wait(10);
    r.el('email').value = MAILADR; r.el('dob').value = GEBURT; r.el('hp').value = '';
    r.ev['f:submit']({ preventDefault() {} });
    await wait(60);
    const namen = r.mess.map((m) => m[0]);
    ok(name + ': Seite + Anfrage + Antwort gezählt', namen[0] === 'rueckblick_seite' && namen.includes('rueckblick_anfrage') && namen.includes('rueckblick_antwort'));
    ok(name + ': Antwort-Art ' + art, (r.mess.find((m) => m[0] === 'rueckblick_antwort') || [0, {}])[1].art === art);
    const roh = JSON.stringify(r.mess);
    ok(name + ': kein Personenbezug in den Mess-Aufrufen', !roh.includes(MAILADR) && !roh.includes('beispiel') && !roh.includes(GEBURT) && !roh.includes('1990') && !roh.includes(TOK) && !/@/.test(roh));
  }
  // Ungültige Eingabe: gezählt als „eingabe“, ohne den Inhalt
  { const r = lauf(true, () => ({})); await wait(10); r.el('email').value = 'kaputt'; r.el('dob').value = '1.2.'; r.ev['f:submit']({ preventDefault() {} }); await wait(20);
    ok('falsche Eingabe: nur Art „eingabe“, kein Inhalt', r.mess.some((m) => m[0] === 'rueckblick_antwort' && m[1].art === 'eingabe') && !JSON.stringify(r.mess).includes('kaputt') && !r.mess.some((m) => m[0] === 'rueckblick_anfrage')); }
  // Ohne Mess-Baustein (/_m/ antwortet nicht): keine Fehler, Seite funktioniert, kein Dauer-Timer
  { const r = lauf(false, () => ({ ok: true, token: TOK, ttlSec: 1800 })); ok('ohne Mess-Baustein: Seite lädt fehlerfrei', !r.err);
    await wait(10); r.el('email').value = MAILADR; r.el('dob').value = GEBURT;
    let werfen = null; try { r.ev['f:submit']({ preventDefault() {} }); await wait(60); } catch (e) { werfen = e; }
    ok('ohne Mess-Baustein: Absenden klappt ohne Fehler', !werfen); }
  // Mitgliederbereich: Messung nur über fiM (hat Puffer + Ausfall-Schutz) und nur im Rückblick-Zweig
  ok('Ansicht: gesehen höchstens einmal je Ansicht', /S\.rbGemessen/.test(mitg) && /if\(!S\.rbGemessen\)/.test(mitg));
  ok('fiM verwirft Ereignisse, wenn der Baustein fehlt', /else FI_MQ\.length=0/.test(mitg));
  console.log(fail ? '\n' + fail + ' FEHLER' : '\nalles ok');
  process.exit(fail ? 1 : 0);
})();
