'use strict';
// A-0562 Jahresrückblick: Einwilligung per Kästchen für Körperanalyse/Kraftwerte. Nur erfundene Daten, kein Netz.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
process.env.RUECKBLICK_ANFRAGE_FAIL_MS = '0'; process.env.RUECKBLICK_ANFRAGE = '1';
process.env.BERICHT_KEY = process.env.BERICHT_KEY || 'a'.repeat(64);
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const mem = require('./_memredis').create();
// lib/store vor allen anderen Modulen durch den Nachbau ersetzen (echter Speicher + echte lib/privacy im Test)
const ttl = {}, sets = [];
const roh = mem.store.redisPipeline;
let kaputt = null;
mem.store.hasStore = true;
mem.store.redisPipeline = async (c) => {
  if (kaputt && c.some((x) => kaputt.test(String(x[0]) + ' ' + String(x[1])))) throw new Error('speicher');
  const r = await roh(c);
  c.forEach((x, i) => { if (x[0] === 'TTL') r[i] = ttl[x[1]] || -1; if (x[0] === 'SET') { sets.push(x); const e = x.indexOf('EX'); if (e > 0) ttl[x[1]] = Number(x[e + 1]); } });
  return r;
};
const SR = require.resolve(path.join(ROOT, 'lib/store.js')); const echt = require(SR);
require.cache[SR].exports = Object.assign({}, echt, mem.store);
const P = require(path.join(ROOT, 'lib/privacy.js')), RB = require(path.join(ROOT, 'lib/waRueckblick.js')), SP = require(path.join(ROOT, 'lib/rueckblickSpeicher.js')), A = require(path.join(ROOT, 'lib/rueckblickAnfrage.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const V = RB.EINW_VERSION, T = RB.EINW_TYP;
const werte = () => ({ kraft: { geraete: [{ name: 'Beinpresse' }] }, koerper: { reihen: [{ name: 'X' }] } });

let erzeugt = 0, minderj = false, werteDa = true, waehrend = null, n = 0, otps = {}; const sess = {};
A.D.warte = async () => {};
A.D.M = () => ({
  resolveLogin: async (e) => { const m = /^m(\d+)@beispiel\.de$/.exec(e); return m ? { member: { id: m[1] } } : null; },
  createSession: async (id) => { const t = 'tok' + (++n) + 'x'.repeat(10); sess[t] = id; return t; },
  getMember: async (id) => ({ id, email: 'm' + id + '@beispiel.de' }),
  hashCode: (c) => 'h' + c, otpGet: async (c) => otps[c] || null, otpSave: async (c, o) => { otps[c] = o; }, otpDel: async (c) => { delete otps[c]; },
});
A.D.code = () => ({ sendLoginCode: async (m) => { const id = String((m && (m.id || (m.member && m.member.id))) || akt); otps['ch' + id] = { id, codeHash: 'h123456', exp: Date.now() + 600000, tries: 0 }; return { challenge: 'ch' + id, channel: 'email' }; } });
let akt = '';
// Berechnung nachgebaut, Einwilligungs-Prüfung und Speichern echt
A.D.RB = () => ({ gesundheitErlaubt: RB.gesundheitErlaubt, erzeugen: async (id) => {
  erzeugt++; let rb = { jahr: 2026, tage: 40, erzeugt: new Date().toISOString(), minderj, kraft: null, koerper: null, letzteMessung: null };
  if (!minderj && await RB.gesundheitErlaubt(id) && werteDa) Object.assign(rb, werte(), { werteDa: true });
  if (waehrend) await waehrend();
  rb = await RB.vorSpeichern(id, rb); await SP.speichern(id, rb); return { ok: true, rb };
} });
const rein = (id, einw) => { akt = id; return A.anfragen({ email: 'm' + id + '@beispiel.de', dob: '17.05.1990', ip: '1.1.1.' + id, dauerMs: 9000, einw }).then((r) => r.body); };
const sicht = async (id, t) => A.ansicht(id, t, await SP.lesen(id));
const code = async (id, t, c) => { akt = id; await A.codeSenden(id, t, 'h'); return A.codePruefen(id, t, c); };
const stand = async (id) => (await P.currentConsents(id))[T];

(async () => {
  process.env.RUECKBLICK_ANFRAGE_MODUS = 'code';
  delete process.env.RUECKBLICK_EINWILLIGUNG;
  let b = await rein('1', V);
  ok('1 Schalter aus: Kreuz wird nicht ausgewertet, Code-Schranke wie bisher', b.codeNoetig === true && !(await stand('1')) && !mem.keys().some((k) => /rbanf:(einw|ohne)/.test(k)));
  process.env.RUECKBLICK_EINWILLIGUNG = '1';
  // Ohne Kreuz
  b = await rein('2', ''); let s = await sicht('2', b.token);
  ok('2 Ohne Kreuz: Rückblick da, keine Werte, kein Code nötig, nichts gespeichert', b.ok && !b.codeNoetig && s.rueckblick.tage === 40 && !RB.hatWerte(s.rueckblick) && !s.codeNoetig && !s.einwilligung && !(await stand('2')));
  b = await rein('3', 'alte-version'); ok('2a Falsche/alte Textversion zählt nicht als Kreuz', !b.codeNoetig && !(await stand('3')));
  b = await rein('3', true); ok('2b Bloßes true ohne Version zählt nicht', !b.codeNoetig);
  // Mit Kreuz
  b = await rein('4', V); s = await sicht('4', b.token);
  ok('3 Mit Kreuz, vor dem Code: nichts gespeichert, keine Werte, Code-Karte', b.codeNoetig === true && s.codeNoetig === true && s.rueckblick.gesperrt === true && !RB.hatWerte(s.rueckblick) && !(await stand('4')));
  let r = await code('4', b.token, '000000'); ok('3a Falscher Code: weiterhin keine Einwilligung', !r.ok && !(await stand('4')));
  const vor = Date.now(); r = await code('4', b.token, '123456'); s = await sicht('4', b.token); let e = await stand('4');
  ok('4 Richtiger Code: Einwilligung gespeichert (Ja, Zeitstempel, Textversion), Werte sichtbar, Widerruf möglich', r.ok && !r.werteFehlen && e.granted === true && e.textVersion === V && e.at >= vor && !!e.textHash && RB.hatWerte(s.rueckblick) && s.einwilligung === true && !s.codeNoetig);
  // Bestehende Einwilligung, Anmeldung ohne Kreuz
  b = await rein('4', ''); s = await sicht('4', b.token);
  ok('5 Spätere Anmeldung ohne Kreuz: keine Werte in dieser Sitzung, kein Widerruf der Zustimmung, Widerruf-Knopf da', !RB.hatWerte(s.rueckblick) && !s.codeNoetig && s.einwilligung === true && (await stand('4')).granted === true);
  // Widerruf
  ttl[SP.key('4')] = 5000; r = await A.widerrufen('4'); const g = await SP.lesen('4');
  ok('6 Widerruf: Nein gespeichert, Werte aus dem Speicher, Rest bleibt, Ablaufzeit nicht verlängert', r.ok && (await stand('4')).granted === false && !RB.hatWerte(g) && !g.werteDa && g.tage === 40 && ttl[SP.key('4')] === 5000);
  s = await sicht('4', 'irgendein-link-token'); ok('6a Nach Widerruf auch über den persönlichen Link keine Werte', !RB.hatWerte(s.rueckblick) && !s.einwilligung);
  // Nachträglich eingewilligt, obwohl der Rückblick frisch gespeichert ist
  b = await rein('4', V); const e0 = erzeugt; r = await code('4', b.token, '123456'); s = await sicht('4', b.token);
  ok('7 Neu eingewilligt trotz frischem Rückblick: wird mit Werten neu berechnet', r.ok && erzeugt === e0 + 1 && RB.hatWerte(s.rueckblick));
  // Widerruf während der Berechnung
  b = await rein('5', V); waehrend = () => P.recordConsent('5', T, false, { version: V, source: 'test' }); await code('5', b.token, '123456'); waehrend = null;
  ok('8 Widerruf während der Berechnung: Werte kommen nicht in den Speicher', !RB.hatWerte(await SP.lesen('5')));
  // Speichern der Einwilligung scheitert
  b = await rein('6', V); akt = '6'; await A.codeSenden('6', b.token, 'h'); kaputt = /consent/i;
  let warf = false; await A.codePruefen('6', b.token, '123456').catch(() => { warf = true; }); kaputt = null;
  ok('9 Einwilligung nicht speicherbar: Fehler, keine Werte, Code bleibt gültig', warf && !!otps.ch6 && (await A.gesperrt(b.token)) === true);
  r = await A.codePruefen('6', b.token, '123456'); ok('9a Zweiter Versuch mit demselben Code klappt', r.ok && (await stand('6')).granted === true);
  // Werte nicht abrufbar
  werteDa = false; b = await rein('7', V); r = await code('7', b.token, '123456'); werteDa = true;
  ok('10 Werte gerade nicht erreichbar: Einwilligung steht, Hinweis werteFehlen', r.ok && r.werteFehlen === true && (await stand('7')).granted === true);
  const e1 = erzeugt; await rein('7', V); ok('10a Nächste Anmeldung holt die Werte nach (12-Stunden-Zwischenspeicher blockiert nicht)', erzeugt === e1 + 1 && RB.hatWerte(await SP.lesen('7')));
  // Minderjährig
  minderj = true; b = await rein('8', V); s = await sicht('8', b.token); r = await code('8', b.token, '123456'); minderj = false;
  ok('11 Unter 18: keine Code-Karte, keine Einwilligung, keine Werte', !s.codeNoetig && !(await stand('8')) && !RB.hatWerte(await SP.lesen('8')));
  // Bestehende Gesundheits-Zustimmung bei Lena, alte Rückblicke
  await SP.speichern('9', Object.assign({ jahr: 2026, tage: 9 }, werte()));
  ok('12 Alter Rückblick mit Werten ohne Einwilligung: Werte werden nicht angezeigt', !RB.hatWerte((await sicht('9', 'x')).rueckblick) && RB.hatWerte(await SP.lesen('9')));
  await P.recordConsent('9', 'wa_ai_health', true, { version: 'x', source: 'test' });
  ok('12a Ausdrückliche Gesundheits-Zustimmung bei Lena gilt mit', RB.hatWerte((await sicht('9', 'y')).rueckblick));
  await P.recordConsent('9', T, false, { version: V, source: 'test' });
  ok('12b Ein Nein zum Rückblick geht vor', (await RB.gesundheitErlaubt('9')) === false);
  delete process.env.RUECKBLICK_EINWILLIGUNG; ok('12c … auch wenn der Schalter wieder aus ist', (await RB.gesundheitErlaubt('9')) === false); process.env.RUECKBLICK_EINWILLIGUNG = '1';
  // Speicher weg → zu
  kaputt = /./; ok('13 Speicher nicht erreichbar: keine Werte', !RB.hatWerte((await A.ansicht('7', 'z', Object.assign({ tage: 1 }, werte()))).rueckblick)); kaputt = null;
  // Modus sofort
  process.env.RUECKBLICK_ANFRAGE_MODUS = 'sofort'; b = await rein('10', V);
  ok('14 Modus ohne Code: Kreuz gilt sofort', b.ok && !b.codeNoetig && (await stand('10')).granted === true && RB.hatWerte(await SP.lesen('10')));
  ok('15 Vormerkungen und Einwilligung ohne Klartext-Adresse im Speicher', !mem.keys().some((k) => /@/.test(k)) && !sets.some((x) => /@beispiel/.test(String(x[2]))));
  // Echte Berechnung: Schalter hebelt „alle“ und health:true aus
  const D0 = Object.assign({}, RB.D); let abruf = 0;
  const tage = []; for (let i = 1; i <= 28; i++) tage.push({ in: '2026-03-' + String(i).padStart(2, '0') + 'T10:00:00Z' });
  Object.assign(RB.D, { mwTage: () => ({ configured: () => false }), mwWerte: () => ({ configured: () => true, werteFor: async () => { abruf++; return { ok: true, found: false }; } }) });
  if (RB.D.M) RB.D.M = () => ({ getMember: async (id) => ({ id, firstName: 'Test', dateOfBirth: '1990-01-01' }), checkinHistory: async () => tage });
  process.env.RUECKBLICK_GESUNDHEIT = 'alle'; const x1 = await RB.erzeugen('20', { health: true });
  ok('16 Echte Berechnung ohne Einwilligung: Werte werden gar nicht erst abgefragt (auch nicht mit „alle“/health:true)', x1.ok && abruf === 0 && !x1.rb.werteDa);
  delete process.env.RUECKBLICK_GESUNDHEIT; await P.recordConsent('20', T, true, { version: V, source: 'test' }); const x2 = await RB.erzeugen('20', {});
  ok('16a Mit Einwilligung: abgefragt und als geprüft markiert', x2.ok && abruf === 1 && x2.rb.werteDa === true); Object.assign(RB.D, D0);
  // Seite
  const H = fs.readFileSync(path.join(ROOT, 'jahr.html'), 'utf8'), MH = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  const box = (/<input id="einw"[^>]*>/.exec(H) || [''])[0], lab = (/<label class="einw"[\s\S]*?<\/label>/.exec(H) || [''])[0].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  ok('17 Kästchen: nicht vorangekreuzt, nicht verpflichtend, Label am Feld', /type="checkbox"/.test(box) && !/checked|required/.test(box) && /for="einw"/.test(H));
  ok('17a Wortlaut am Kästchen = gespeicherter Nachweistext, Version gleich', lab === P.DEFINITIONS[T].text && H.includes("EINW_V='" + V + "'"));
  ok('17b Einwilligung wird nicht an die Messung gegeben', !/fiM\([^)]*einw/i.test(H + MH));
  const act = MH.slice(MH.indexOf('rbNeu:function(){ RB_ACT.rbNeu(); }')).slice(0, 700);
  ok('18 Alle Knöpfe der Rückblick-Seite sind verdrahtet', ['rbNeu', 'rbTeilen', 'rbAus', 'rbCodeAnfordern', 'rbMail', 'rbWiderruf'].every((k) => act.includes('RB_ACT.' + k + '()')));
  console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-einwilligung-a0562: alle grün'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e && e.stack); process.exit(1); });
