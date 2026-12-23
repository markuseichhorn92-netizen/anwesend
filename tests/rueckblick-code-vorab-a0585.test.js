'use strict';
// A-0585 Rückblick: Kreuz auf /jahr → Code sofort, Prüfung auf der Seite, erst danach entsteht und startet der Rückblick. Nur erfundene Daten, kein Netz.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
Object.assign(process.env, { RUECKBLICK_ANFRAGE_FAIL_MS: '0', RUECKBLICK_ANFRAGE: '1', RUECKBLICK_ANFRAGE_MODUS: 'code', RUECKBLICK_EINWILLIGUNG: '1', RUECKBLICK_CODE_VORAB: '1' });
process.env.BERICHT_KEY = process.env.BERICHT_KEY || 'a'.repeat(64);
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..'), lib = (n) => path.join(ROOT, 'lib', n);
const mem = require('./_memredis').create(); let kaputt = null; const roh = mem.store.redisPipeline;
mem.store.hasStore = true;
mem.store.redisPipeline = async (c) => { if (kaputt && c.some((x) => kaputt.test(x[0] + ' ' + x[1]))) throw new Error('speicher'); return roh(c); };
const SR = require.resolve(lib('store.js')); const echtStore = require(SR); require.cache[SR].exports = Object.assign({}, echtStore, mem.store);
// Mail und WhatsApp nachgebaut, lib/loginCode und lib/members (Sitzung, Code-Speicher) echt
const mails = [], was = []; let mailOk = true;
const MR = require.resolve(lib('mail.js')); const echtMail = require(MR); require.cache[MR].exports = Object.assign({}, echtMail, { hasMail: true, sendMailRaw: async (m) => { if (mailOk) mails.push(m); return { ok: mailOk }; } });
const WR = require.resolve(lib('whatsapp.js')); const echtWa = require(WR); let waOk = true;
require.cache[WR].exports = Object.assign({}, echtWa, { hasWaLogin: true, sendLoginTemplate: async (p, c) => { if (waOk) was.push(c); return { ok: waOk, id: 'wa' + was.length }; }, fehlerInfo: () => ({}) });
const M = require(lib('members.js')), LP = require(lib('loginPhone.js')), P = require(lib('privacy.js')), RB = require(lib('waRueckblick.js')), SP = require(lib('rueckblickSpeicher.js')), A = require(lib('rueckblickAnfrage.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const V = RB.EINW_VERSION, T = RB.EINW_TYP;

LP.loginPhoneFor = async () => ({ phone: '+4915100000000' });
const person = (id) => ({ id, firstName: 'Anna', email: 'm' + id + '@beispiel.de', dateOfBirth: +id >= 900 ? '2012-05-17' : '1990-05-17' });
let mitgliedDa = true;
A.D.warte = async () => {};
A.D.M = () => Object.assign({}, M, { resolveLogin: async (e, d) => { const m = /^m(\d+)@beispiel\.de$/.exec(e); return m && person(m[1]).dateOfBirth === d ? { member: person(m[1]) } : null; }, getMember: async (id) => (mitgliedDa ? person(id) : null) });
let erzeugt = 0, bau = 'ok';
A.D.RB = () => ({ gesundheitErlaubt: RB.gesundheitErlaubt, erzeugen: async (id) => {
  erzeugt++; if (bau !== 'ok' && bau !== 'ohneWerte') return { ok: false, grund: bau };
  const minderj = RB.minderjaehrig(person(id).dateOfBirth); let rb = { jahr: 2026, tage: 40, erzeugt: new Date().toISOString(), minderj, kraft: null, koerper: null, letzteMessung: null };
  if (!minderj && bau === 'ok' && await RB.gesundheitErlaubt(id)) Object.assign(rb, { kraft: { geraete: [{ name: 'Beinpresse' }] }, koerper: { reihen: [{ name: 'X' }] }, werteDa: true, werteStand: RB.WERTE_STAND });
  rb = await RB.vorSpeichern(id, rb); await SP.speichern(id, rb); return { ok: true, rb };
} });
const handler = require(path.join(ROOT, 'api/member/rueckblick.js')), anfrageApi = require(path.join(ROOT, 'api/rueckblick-anfrage.js'));
const ruf = (h, method, body, token) => new Promise((res) => { const r = { statusCode: 200, setHeader() {}, end(s) { res(Object.assign({ http: r.statusCode }, JSON.parse(s))); } }; h({ method, on(ev, cb) { if (ev === 'data') cb(JSON.stringify(body || {})); if (ev === 'end') setImmediate(cb); }, destroy() {}, headers: { authorization: token ? 'Bearer ' + token : '', host: 'x.test', 'x-forwarded-for': '1.1.1.' + (++ruf.n) } }, r); }); ruf.n = 0;
const rein = (id, o) => ruf(anfrageApi, 'POST', Object.assign({ email: 'm' + id + '@beispiel.de', dob: +id >= 900 ? '17.05.2012' : '17.05.1990', dauerMs: 9000, einw: V, vorab: true }, o));
const post = (t, b) => ruf(handler, 'POST', b, t), sicht = (t) => ruf(handler, 'GET', null, t);
const letzterCode = () => /(\d{6})/.exec(mails[mails.length - 1].subject)[1];
const falsch = () => (letzterCode() === '000000' ? '000001' : '000000');
const stand = async (id) => (await P.currentConsents(id))[T];
const leer = (s) => !RB.hatWerte(s.rueckblick) && !s.rueckblick.werteDa;

(async () => {
  let g = await ruf(anfrageApi, 'GET'); ok('1 Seite erfährt, dass der Code vorab kommt', g.codeVorab === true && g.einwilligung === true);
  // Mit Kreuz
  let b = await rein('1'); let t = b.token;
  ok('2 Kreuz: Code sofort per E-Mail unterwegs, Rückblick noch NICHT berechnet', b.ok && b.schritt === 'code' && b.kanal === 'email' && b.hint === 'm•••@beispiel.de' && mails.length === 1 && erzeugt === 0 && !(await SP.lesen('1')));
  ok('2a Code-Mail passt zum Rückblick, ohne Anmelde-Link', /Rückblick/.test(mails[0].subject) && !/mlt=/.test(mails[0].html + mails[0].text) && !mem.keys().some((k) => /mlink|mlt/i.test(k)));
  ok('2b Antwort enthält weder Code noch Werte', !JSON.stringify(b).includes(letzterCode()) && !/kraft|koerper/.test(JSON.stringify(b)));
  let r = await post(t, { erstellen: true }); ok('3 Ohne Code lässt sich der Rückblick nicht erstellen', !r.ok && r.error === 'code_noetig' && erzeugt === 0);
  await SP.speichern('1', { jahr: 2026, tage: 9, minderj: false, erzeugt: '2026-01-01T00:00:00Z', werteDa: true, kraft: { geraete: [{ name: 'Beinpresse' }] } });
  let s = await sicht(t); ok('3a Direktaufruf ohne Code: keine Körper-/Kraftwerte', s.ok && leer(s) && !(await stand('1')));
  await roh([['DEL', SP.key('1')]]);
  r = await post(t, { code: falsch(), vorab: true }); ok('4 Falscher Code: abgewiesen, 4 Versuche übrig, keine Einwilligung', !r.ok && r.error === 'falsch' && r.versucheUebrig === 4 && !(await stand('1')) && erzeugt === 0);
  r = await post(t, { code: letzterCode(), vorab: true }); ok('5 Richtiger Code: Einwilligung gespeichert, Rückblick noch nicht berechnet', r.ok && (await stand('1')).granted === true && erzeugt === 0);
  r = await post(t, { code: letzterCode(), vorab: true }); ok('5a Antwort verloren, nochmal geschickt: weiter bestätigt', r.ok);
  r = await post(t, { erstellen: true }); s = await sicht(t);
  ok('6 Danach entsteht der Rückblick einmal, komplett mit Körper und Kraft, ohne weitere Code-Karte', r.ok && !r.werteFehlen && erzeugt === 1 && RB.hatWerte(s.rueckblick) && s.codeNoetig === false && !s.rueckblick.gesperrt);
  r = await post(t, { erstellen: true }); ok('6a Wiederholung rechnet nicht neu', r.ok && erzeugt === 1);
  ok('6b Doppelversand-Schutz erst nach dem Erstellen', (await roh([['GET', 'rueckblick:gesendet:1']]))[0] === 'seite');
  // Einwilligung vorhanden, neue Anmeldung ohne Code → trotzdem gesperrt
  b = await rein('1'); s = await sicht(b.token); ok('7 Frühere Zustimmung ersetzt den Code nicht: neue Sitzung ohne Code zeigt keine Werte', b.schritt === 'code' && leer(s));
  r = await post(b.token, { erstellen: true, ohne: true }); s = await sicht(b.token); ok('7a „Ohne diese Werte ansehen“: Rückblick da, keine Werte, keine Code-Karte', r.ok && !r.werteFehlen && s.rueckblick.tage === 40 && leer(s) && !s.codeNoetig);
  r = await post(b.token, { code: letzterCode(), vorab: true }); s = await sicht(b.token); ok('7b Danach öffnet auch der alte Code nichts mehr', !r.ok && leer(s));
  // Ohne Kreuz
  let n = mails.length; b = await rein('2', { einw: '' }); s = await sicht(b.token);
  ok('8 Ohne Kreuz: sofort Rückblick, kein Code, keine Werte', b.ok && !b.schritt && b.codeNoetig === false && mails.length === n && s.rueckblick.tage === 40 && leer(s) && !s.codeNoetig && !(await stand('2')));
  // Abgelaufen
  b = await rein('3'); const echt = Date.now; Date.now = () => echt() + 11 * 60000; r = await post(b.token, { code: letzterCode(), vorab: true }); Date.now = echt;
  ok('9 Abgelaufener Code: klare Kennung, keine Freigabe', r.error === 'abgelaufen' && (await post(b.token, { erstellen: true })).error === 'code_noetig' && !(await stand('3')));
  const alt = letzterCode(); r = await post(b.token, { codeAnfordern: true }); const neu = letzterCode();
  if (alt !== neu) ok('9a Neuer Code: der alte gilt nicht mehr, der neue schon', r.ok && !(await post(b.token, { code: alt, vorab: true })).ok && (await post(b.token, { code: neu, vorab: true })).ok);
  // Versuche: 5 je Code, auch gleichzeitig
  b = await rein('4'); const f = falsch(), e = []; for (let i = 0; i < 6; i++) e.push(await post(b.token, { code: f, vorab: true }));
  ok('10 Fünf falsche Eingaben, dann ist der Code tot', e[4].versucheUebrig === 0 && e[5].error === 'zu_viele' && !(await post(b.token, { code: letzterCode(), vorab: true })).ok);
  await post(b.token, { codeAnfordern: true }); const ff = falsch(); const par = await Promise.all(Array.from({ length: 20 }, () => post(b.token, { code: ff, vorab: true })));
  ok('10a 20 gleichzeitige Versuche: höchstens 5 werden geprüft', par.filter((x) => x.error === 'falsch').length <= 5 && !(await stand('4')));
  // Codes: 5 je Stunde
  b = await rein('5'); const c = []; for (let i = 0; i < 5; i++) c.push(await post(b.token, { codeAnfordern: true }));
  ok('11 Höchstens 5 Codes je Stunde', c.slice(0, 4).every((x) => x.ok) && c[4].error === 'zu_viele');
  b = await rein('5'); ok('11a … auch über eine neue Anmeldung; ohne Werte geht es weiter', b.schritt === 'code' && b.codeFehler === 'zu_viele' && (await post(b.token, { erstellen: true, ohne: true })).ok && leer(await sicht(b.token)));
  // WhatsApp
  b = await rein('6'); r = await post(b.token, { codeAnfordern: true, kanal: 'whatsapp' }); ok('12 Code per WhatsApp: gleiches Muster', r.ok && r.kanal === 'whatsapp' && (await post(b.token, { code: was[was.length - 1], vorab: true })).ok);
  mailOk = false; b = await rein('7'); ok('12a E-Mail gestört: Code kommt per WhatsApp, Seite nennt den Weg', b.kanal === 'whatsapp' && !b.codeFehler);
  waOk = false; b = await rein('8'); ok('12b Kein Weg offen: Fehler statt „unterwegs“', b.schritt === 'code' && b.codeFehler === 'nicht_zugestellt' && !b.kanal); mailOk = waOk = true;
  // Unter 18, kein Treffer
  n = mails.length; b = await rein('901'); s = await sicht(b.token); ok('13 Unter 18 mit Kreuz: kein Code, Hinweis, keine Werte', b.ok && b.unter18 === true && !b.schritt && mails.length === n && leer(s) && !s.codeNoetig && !(await stand('901')));
  const x1 = await rein('9', { dob: '18.05.1990' }), x2 = await rein('9', { email: 'fremd@beispiel.de' }); ok('14 Falsches Datum / unbekannte Adresse: gleiche Antwort, keine Mail', JSON.stringify(x1) === JSON.stringify(x2) && !x1.token && mails.length === n);
  // Störungen
  bau = 'zu_wenig'; b = await rein('10'); await post(b.token, { code: letzterCode(), vorab: true }); r = await post(b.token, { erstellen: true }); ok('15 Zu wenige Besuche: ehrliche Meldung nach dem Code', r.error === 'kein_rueckblick');
  bau = 'speicher'; r = await post(b.token, { erstellen: true }); ok('15a Störung beim Erstellen: Fehler, Wiederholen ohne neuen Code klappt', r.error === 'fehler' && ((bau = 'ok'), (await post(b.token, { erstellen: true })).ok));
  bau = 'ohneWerte'; b = await rein('11'); await post(b.token, { code: letzterCode(), vorab: true }); r = await post(b.token, { erstellen: true }); bau = 'ok'; ok('15b Werte nicht erreichbar: Rückblick startet, Seite sagt es', r.ok && r.werteFehlen === true);
  b = await rein('12'); mitgliedDa = false; r = await post(b.token, { code: letzterCode(), vorab: true }); mitgliedDa = true;
  ok('15c Mitglied gerade nicht prüfbar: keine Freigabe, Code bleibt gültig', r.error === 'fehler' && (await post(b.token, { erstellen: true })).error === 'code_noetig' && (await post(b.token, { code: letzterCode(), vorab: true })).ok);
  b = await rein('13'); kaputt = /consent/i; r = await post(b.token, { code: letzterCode(), vorab: true }); kaputt = null; ok('15d Einwilligung nicht speicherbar: keine Freigabe', !r.ok && (await post(b.token, { erstellen: true })).error === 'code_noetig');
  kaputt = /rbanf:sperre/; b = await rein('14'); kaputt = null; ok('15e Sperre nicht speicherbar: keine Sitzung', !b.ok && !b.token);
  // Link aus Mail (A-0584): Sitzung gesperrt, kein Kreuz → Rückblick ohne Werte und ohne Code-Karte mittendrin
  const lt = await M.createSession('1', 600, { scope: 'rueckblick' }); await roh([['SET', 'rbanf:sperre:' + A._intern.tokHash(lt), '1']]); s = await sicht(lt);
  ok('15f Gesperrter Link trotz Zustimmung: läuft am Stück, ohne Werte, ohne Code-Karte', s.ok && leer(s) && s.codeNoetig === false && !s.rueckblick.gesperrt && s.mehrAufJahr === true);
  ok('15g Hinweis auf /jahr nur dort, nicht nach Anmeldung über die Seite', !('mehrAufJahr' in (await sicht((await rein('2', { einw: '' })).token))) && /S\.rbMehr\?'<a class="rbBtn" href="\/jahr">/.test(fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8')));
  // Schalter aus / alte Seite
  b = await rein('15', { vorab: false }); ok('16 Noch offene alte Seite: bisheriger Ablauf mit Code-Karte', b.ok && !b.schritt && b.codeNoetig === true && (await sicht(b.token)).codeNoetig === true);
  process.env.RUECKBLICK_CODE_VORAB = '0'; b = await rein('16'); g = await ruf(anfrageApi, 'GET');
  ok('16a Schalter aus: alles wie vorher', g.codeVorab === false && !b.schritt && b.codeNoetig === true && (await post(b.token, { erstellen: true, ohne: true })).error === 'aus');
  process.env.RUECKBLICK_CODE_VORAB = '1'; process.env.RUECKBLICK_ANFRAGE_MODUS = 'sofort'; ok('16b Nur zusammen mit Modus code', require(lib('rueckblickCodeVorab.js')).an() === false); process.env.RUECKBLICK_ANFRAGE_MODUS = 'code';
  ok('17 Kein Code und keine Adresse im Klartext im Speicher', !mem.keys().some((k) => /@/.test(k)) && !/beispiel\.de/.test(JSON.stringify(mem.keys())));

  // Seite: Skript mit Attrappen
  const H = fs.readFileSync(path.join(ROOT, 'jahr.html'), 'utf8'); const skript = [...H.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
  async function seite(antworten) {
    const els = {}, ev = {}, rufe = [], sess = {}; let ziel = null;
    const el = (id) => els[id] || (els[id] = { id, value: '', style: {}, hidden: false, disabled: false, checked: false, textContent: '', setAttribute() {}, querySelector: () => ({ setAttribute() {} }), focus() {}, select() {}, addEventListener(a, h) { ev[id + ':' + a] = h; } });
    const win = { matchMedia: () => ({ matches: true }), AbortController, setTimeout: (h, ms) => setTimeout(h, Math.min(ms, 20000)), clearTimeout, setInterval, clearInterval, location: { replace(z) { ziel = z; } } }; const mess = []; win.fiMess = (a, d) => mess.push([a, d]);
    const ctx = vm.createContext(Object.assign(win, { window: win, document: { getElementById: el, body: { classList: { add() {}, remove() {} } } }, sessionStorage: { setItem: (k, v) => { sess[k] = v; } }, console,
      fetch: async (u, o) => { const m = (o && o.method) || 'GET', bd = o && o.body ? JSON.parse(o.body) : null; if (m === 'POST') rufe.push([u, bd, o.headers.Authorization]); return { json: async () => (m === 'GET' ? { einwilligung: true, codeVorab: true } : antworten(u, bd)) }; } }));
    vm.runInContext(skript, ctx); await w(15); return { el, ev, rufe, sess, mess, ziel: () => ziel };
  }
  const w = (ms) => new Promise((z) => setTimeout(z, ms)), TOK = 'tok123';
  const srv = (u, bd) => (/anfrage/.test(u) ? (bd.einw ? { ok: true, schritt: 'code', token: TOK, ttlSec: 1800, kanal: 'email', hint: 'a•••@beispiel.de' } : { ok: true, token: TOK, ttlSec: 1800 }) : bd.code ? (bd.code === '123456' ? { ok: true } : { ok: false, error: 'falsch', versucheUebrig: 4 }) : { ok: true });
  const fuell = (p) => { p.el('email').value = 'anna@beispiel.de'; p.el('dob').value = '17.05.1990'; };
  let p = await seite(srv); fuell(p); p.el('einw').checked = true; p.ev['einw:change'](); await w(15);
  ok('18 Ankreuzen fordert den Code sofort an, Code-Feld erscheint, Rückblick startet noch nicht', p.rufe.length === 1 && p.rufe[0][1].einw === V && p.rufe[0][1].vorab === true && p.el('codeTeil').hidden === false && /a•••@beispiel\.de/.test(p.el('codeSt').textContent) && !p.ziel() && !p.sess.fi_task);
  p.el('code').value = '000000'; p.ev['code:input'](); await w(15); ok('18a Falscher Code: Meldung mit Restversuchen, kein Start', /noch 4 Versuche/.test(p.el('err').textContent) && p.el('err').hidden === false && !p.ziel());
  p.el('code').value = '123456'; p.ev['code:input'](); await w(260); ok('18b Richtiger Code: erst erstellen, dann Start', JSON.stringify(p.rufe[p.rufe.length - 1][1]) === '{"erstellen":true}' && p.rufe[p.rufe.length - 1][2] === 'Bearer ' + TOK && p.ziel() === '/mitglieder' && /"scope":"rueckblick"/.test(p.sess.fi_task));
  ok('18c Messung ohne Code, Adresse oder Token', !/123456|000000|beispiel|tok123|1990/.test(JSON.stringify(p.mess)) && p.mess.some((m) => m[0] === 'rueckblick_code' && m[1].art === 'bestaetigt'));
  p = await seite(srv); p.el('einw').checked = true; p.ev['einw:change'](); await w(10); ok('19 Kreuz ohne Angaben: Hinweis, nichts wird verschickt', p.rufe.length === 0 && /E-Mail und Geburtsdatum/.test(p.el('err').textContent) && p.el('go').textContent === 'Code anfordern');
  p = await seite(srv); fuell(p); p.ev['f:submit']({ preventDefault() {} }); await w(260); ok('20 Ohne Kreuz: direkt zum Rückblick, kein Code', p.rufe.length === 1 && p.rufe[0][1].einw === '' && p.ziel() === '/mitglieder');
  p = await seite(srv); fuell(p); p.el('einw').checked = true; p.ev['einw:change'](); await w(15); p.el('einw').checked = false; p.ev['einw:change'](); p.ev['f:submit']({ preventDefault() {} }); await w(260);
  ok('21 Kreuz wieder weg: Start ausdrücklich ohne Werte', JSON.stringify(p.rufe[1][1]) === '{"erstellen":true,"ohne":true}' && p.ziel() === '/mitglieder');
  p = await seite(srv); fuell(p); p.el('einw').checked = true; p.ev['einw:change'](); await w(15); p.el('email').value = 'ben@beispiel.de'; p.ev['email:input'](); ok('22 Adresse geändert: alter Code-Schritt ist weg', p.el('codeTeil').hidden === true && p.el('go').textContent === 'Code anfordern');
  ok('23 Code-Feld: beschriftet, Ziffern-Tastatur, Code-Vorschlag vom Handy', /<label for="code">/.test(H) && /id="code"[^>]*inputmode="numeric"[^>]*autocomplete="one-time-code"/.test(H));
  console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-code-vorab-a0585: alle grün'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e && e.stack); process.exit(1); });
