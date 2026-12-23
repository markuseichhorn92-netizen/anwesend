'use strict';
// A-0522 „Mein Jahresrückblick“ per QR (Seite /jahr). Nur erfundene Daten, kein Netz.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
process.env.RUECKBLICK_ANFRAGE_FAIL_MS = '0';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const A = require(path.join(ROOT, 'lib/rueckblickAnfrage.js'));
const mem = require('./_memredis');
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

function baue() { const R = mem.create(); return { R, store: R.store }; }
const ANNA = { id: '777', firstName: 'Anna', email: 'anna@beispiel.de', dateOfBirth: '1990-05-17' };
let erzeugt = 0, sessionen = {}, mails = 0, codes = 0, otps = {}, abgemeldet = false, rbSpeicher = null, zuWenig = false;
const base = baue();
A.D.store = () => base.store;
A.D.warte = async () => {};
A.D.M = () => ({
  resolveLogin: async (e, d) => (e === 'anna@beispiel.de' && d === '1990-05-17' ? { member: ANNA } : null),
  createSession: async (id, ttl, o) => { const t = 'tok' + Object.keys(sessionen).length + 'x'.repeat(10); sessionen[t] = { id, ttl, scope: o && o.scope }; return t; },
  getMember: async () => ANNA,
  hashCode: (c) => 'h' + c, otpGet: async (ch) => otps[ch] || null, otpSave: async (ch, o) => { otps[ch] = o; }, otpDel: async (ch) => { delete otps[ch]; },
});
A.D.SP = () => ({ istAbgemeldet: async () => abgemeldet, lesen: async () => rbSpeicher });
A.D.RB = () => ({ erzeugen: async () => { erzeugt++; return zuWenig ? { ok: false, grund: 'zu_wenig' } : { ok: true }; } });
A.D.code = () => ({ sendLoginCode: async () => { codes++; otps.ch1 = { id: '777', codeHash: 'h123456', exp: Date.now() + 600000, tries: 0 }; return { challenge: 'ch1', channel: 'email' }; } });
A.D.mailModul = () => ({ sendeEine: async () => { mails++; return { status: 'gesendet' }; } });

(async () => {
  const gut = { email: 'Anna@Beispiel.de ', dob: '17.05.1990', ip: '1.2.3.4', dauerMs: 9000 };
  // Schalter aus (Standard)
  delete process.env.RUECKBLICK_ANFRAGE;
  let r = await A.anfragen(gut);
  ok('1 Schalter aus (Standard): nichts passiert, keine Abfrage', r.body.ok === false && r.body.error === 'aus' && erzeugt === 0);
  process.env.RUECKBLICK_ANFRAGE = '1';
  // Treffer
  r = await A.anfragen(gut);
  ok('2 Treffer (A): Sitzung 30 Min, Scope rueckblick, Rückblick erzeugt', r.status === 200 && r.body.ok && /^tok/.test(r.body.token) && r.body.ttlSec === 1800 && sessionen[r.body.token].scope === 'rueckblick' && erzeugt === 1 && r.body.codeNoetig === false);
  ok('2a Doppelversand-Schutz: Merker rueckblick:gesendet:<id> = seite', (await base.store.redisPipeline([['GET', 'rueckblick:gesendet:777']]))[0] === 'seite');
  // Kein Treffer / abgemeldet / zu wenig → gleiche Antwortform
  const k1 = await A.anfragen({ email: 'fremd@beispiel.de', dob: '01.01.1980', ip: '1.2.3.5', dauerMs: 9000 });
  abgemeldet = true; const k2 = await A.anfragen({ email: 'anna@beispiel.de', dob: '17.05.1990', ip: '1.2.3.6', dauerMs: 9000 }); abgemeldet = false;
  zuWenig = true; const k3 = await A.anfragen({ email: 'anna@beispiel.de', dob: '17.05.1990', ip: '1.2.3.7', dauerMs: 9000 }); zuWenig = false;
  const k4 = await A.anfragen({ email: 'anna@beispiel.de', dob: '18.05.1990', ip: '1.2.3.8', dauerMs: 9000 });   // richtige Adresse, falsches Datum
  const form = (x) => JSON.stringify([x.status, Object.keys(x.body).sort(), x.body.error, x.body.message]);
  ok('3 Kein Treffer / abgemeldet / zu wenig Besuche / falsches Datum: IDENTISCHE Antwort (Status, Felder, Text)', form(k1) === form(k2) && form(k2) === form(k3) && form(k3) === form(k4) && /nichts gefunden/.test(k1.body.message) && !('token' in k1.body));
  ok('3a Antwort verrät nicht, ob es die Adresse gibt (kein „Adresse“/„Mitglied“/„Datum falsch“)', !/existiert|kein Mitglied|Datum (ist )?falsch|unbekannt/i.test(JSON.stringify(k1.body)));
  // Eingabe
  const e1 = await A.anfragen({ email: 'kaputt', dob: '17.05.1990', ip: 'x', dauerMs: 9000 }); const e2 = await A.anfragen({ email: 'a@b.de', dob: '31.02.1990', ip: 'x', dauerMs: 9000 });
  ok('4 Ungültige Eingabe (E-Mail/Datum) → Eingabe-Hinweis, keine Abfrage', e1.body.error === 'eingabe' && e2.body.error === 'eingabe' && A.datumParsen('17.5.1990') === '1990-05-17' && A.datumParsen('1990-05-17') === '1990-05-17' && A.datumParsen('17051990') === '1990-05-17' && A.datumParsen('2999-01-01') === null);
  // Bot-Schutz
  const n0 = erzeugt; const b1 = await A.anfragen(Object.assign({}, gut, { ip: '9.9.9.1', hp: 'http://spam' })); const b2 = await A.anfragen(Object.assign({}, gut, { ip: '9.9.9.2', dauerMs: 300 }));
  ok('5 Bot-Schutz: Honigtopf gefüllt / in 0,3 s ausgefüllt → wie „nichts gefunden“', form(b1) === form(k1) && form(b2) === form(k1) && erzeugt === n0);
  // Rate-Limit je Adresse: 5 pro Stunde
  const adr = 'limit@beispiel.de'; const res = [];
  for (let i = 0; i < 7; i++) res.push(await A.anfragen({ email: adr, dob: '01.01.1985', ip: '5.5.5.' + i, dauerMs: 9000 }));
  ok('6 Rate-Limit je Adresse: 5 Versuche, dann Sperre (429) – auch mit wechselnder IP', res.slice(0, 5).every((x) => x.status === 200) && res[5].status === 429 && res[6].status === 429 && res[5].body.error === 'zu_viele');
  const ipRes = []; for (let i = 0; i < 32; i++) ipRes.push(await A.anfragen({ email: 'u' + i + '@beispiel.de', dob: '01.01.1985', ip: '6.6.6.6', dauerMs: 9000 }));
  ok('6a Rate-Limit je IP: 30/h (Studio-WLAN), danach 429', ipRes[29].status === 200 && ipRes[30].status === 429);
  // Kein Speicher → gesperrt
  const alt = A.D.store; A.D.store = () => ({ hasStore: false, redisPipeline: async () => [] });
  const ns = await A.anfragen({ email: 'x@beispiel.de', dob: '01.01.1985', ip: '7.7.7.7', dauerMs: 9000 }); A.D.store = alt;
  ok('6b Ohne Speicher: fail closed (429), nichts wird abgefragt', ns.status === 429);
  // Adresse nur als Hash im Speicher
  const keys = base.R.keys ? base.R.keys() : (base.R.dump ? Object.keys(base.R.dump()) : null);
  ok('7 Im Speicher steht keine Klartext-Adresse (nur Hash-Schlüssel)', A._intern.hash('anna@beispiel.de').length === 24 && !!keys && keys.length > 3 && !keys.some((k) => /@/.test(k)));
  // Logs
  const lw = console.log, le = console.error; let log = ''; console.log = (...a) => { log += a.join(' '); }; console.error = console.log; console.warn = console.log;
  await A.anfragen(gut); await A.anfragen({ email: 'fremd@beispiel.de', dob: '01.01.1980', ip: '3.3.3.3', dauerMs: 9000 });
  console.log = lw; console.error = le;
  ok('8 Keine Adresse/Geburtsdatum/Werte in Logs', log === '');
  // Modus B (Zähler zurücksetzen: die Adresse hatte oben schon 5 Versuche)
  base.R.reset();
  process.env.RUECKBLICK_ANFRAGE_MODUS = 'code';
  const rb = await A.anfragen({ email: 'anna@beispiel.de', dob: '17.05.1990', ip: '4.4.4.1', dauerMs: 9000 });
  ok('9 Modus B: Anzeige sofort, aber Code nötig', rb.body.ok && rb.body.codeNoetig === true && (await A.gesperrt(rb.body.token)) === true);
  const voll = { name: 'Anna', tage: 40, kraft: { geraete: [{ name: 'Beinpresse' }] }, koerper: { reihen: [{ name: 'Gewicht' }] }, letzteMessung: null };
  const gek = A.ohneGesundheit(voll);
  ok('9a Modus B: ohne Code kein Körper/Kraft, aber Besuche bleiben; „gesperrt“-Marker', gek.kraft === null && gek.koerper === null && gek.tage === 40 && gek.gesperrt === true && voll.kraft !== null);
  const s = await A.codeSenden('777', rb.body.token, 'h'); ok('9b Code geht per E-Mail an die hinterlegte Adresse (maskiert angezeigt)', s.ok && codes === 1 && s.hint === 'a•••@beispiel.de');
  const f1 = await A.codePruefen('777', rb.body.token, '000000'); ok('9c Falscher Code → abgewiesen, noch gesperrt', f1.ok === false && f1.error === 'falsch' && (await A.gesperrt(rb.body.token)) === true);
  const f2 = await A.codePruefen('777', rb.body.token, '123456'); ok('9d Richtiger Code → freigeschaltet', f2.ok && (await A.gesperrt(rb.body.token)) === false);
  const f3 = await A.codePruefen('888', rb.body.token, '123456'); ok('9e Code gilt nur für die eigene Sitzung (fremde ID → abgelaufen)', f3.ok === false);
  ok('9f Fehlende Sperr-Marke (Speicherfehler) → im Zweifel gesperrt', (await (async () => { const a2 = A.D.store; A.D.store = () => ({ hasStore: true, redisPipeline: async () => { throw new Error('x'); } }); const g = await A.gesperrt('irgendwas'); A.D.store = a2; return g; })()) === true);
  // Modus C
  process.env.RUECKBLICK_ANFRAGE_MODUS = 'mail'; mails = 0;
  const c1 = await A.anfragen({ email: 'anna@beispiel.de', dob: '17.05.1990', ip: '4.4.4.2', dauerMs: 9000 }); const c2 = await A.anfragen({ email: 'fremd@beispiel.de', dob: '01.01.1980', ip: '4.4.4.3', dauerMs: 9000 });
  ok('10 Modus C: Treffer und Nicht-Treffer bekommen DIESELBE Antwort, kein Token; Mail nur bei Treffer', JSON.stringify(c1) === JSON.stringify(c2) && c1.body.mail === true && !('token' in c1.body) && mails === 1);
  delete process.env.RUECKBLICK_ANFRAGE_MODUS;
  // Mail nachfordern
  mails = 0; await base.store.redisPipeline([['SET', 'rueckblick:gesendet:777', 'seite']]);
  const m1 = await A.mailNachfordern('777'), m2 = await A.mailNachfordern('777');
  ok('11 „Noch per E-Mail erhalten?“: einmal am Tag, schickt über das Mail-Modul', m1.ok && mails === 1 && m2.ok === false && m2.error === 'schon_heute');
  // Seite + Schnittstelle (Quelltext)
  const H = fs.readFileSync(path.join(ROOT, 'jahr.html'), 'utf8'), API = fs.readFileSync(path.join(ROOT, 'api/rueckblick-anfrage.js'), 'utf8'), MH = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8'), V = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  ok('12 Seite: noindex, kein Cache-Zwischenspeicher, kein Referrer, Datenschutz-Link', /noindex, nofollow, noarchive/.test(H) && /name="referrer" content="no-referrer"/.test(H) && /href="\/datenschutz"/.test(H) && /no-store/.test(API) && /X-Robots-Tag/.test(API));
  ok('12a Seite: Ladeansicht mit Fortschrittsbalken (role=progressbar, aria-live), Bewegung reduzierbar', /id="lade"[^>]*aria-live="polite"/.test(H) && /role="progressbar"/.test(H) && /prefers-reduced-motion/.test(H) && /Wir erstellen dein Jahr/.test(H));
  ok('12b Seite: Eingabefelder beschriftet (label for), Handy-Tastaturen, 16+ px, Honigtopf versteckt', /<label for="email"/.test(H) && /<label for="dob"/.test(H) && /inputmode="email"/.test(H) && /inputmode="numeric"/.test(H) && /font-size:17px/.test(H) && /class="hp" aria-hidden="true"/.test(H));
  ok('12c Seite: keine Werte in der Adresse (kein location.search/hash, POST statt GET, ohne Cookies/Referrer)', !/location\.(search|hash)/.test(H) && /method:'POST'/.test(H) && /credentials:'omit'/.test(H) && !/localStorage/.test(H));
  ok('12d Erfolg → Sitzung nur im sessionStorage, weiter zum Rückblick (/mitglieder)', /sessionStorage\.setItem\('fi_task'/.test(H) && /scope:'rueckblick'/.test(H) && /location\.replace\('\/mitglieder'\)/.test(H));
  ok('13 Routen /jahr + /rueckblick, Funktion mit Zeitlimit', /"\/jahr"/.test(V) && /"\/rueckblick"/.test(V) && /rueckblick-anfrage\.js/.test(V));
  ok('14 Rückblick-Seite: Code-Karte (Modus B) + E-Mail-Knopf nur bei Sitzung von /jahr', /rbCodeAnfordern/.test(MH) && /autocomplete="one-time-code"/.test(MH) && /rbSeite\(\)\?'<button class="rbLink" data-act="rbMail"/.test(MH));
  ok('15 Ohne Messwerte: Karten entfallen (keine leere Karte) – gesperrt-Karte nur bei gesperrt UND Modus B', /if\(B\.gesperrt && S\.rbCodeNoetig\)/.test(MH));
  console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-anfrage-a0522: alle grün'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e && e.message); process.exit(1); });
