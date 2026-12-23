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
const A = require(lib('rueckblickAnfrage.js')), V = require(lib('rueckblickCodeVorab.js')), RB = require(lib('waRueckblick.js'));
const OPS = require(lib('opsStat.js'));
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const logs = []; const rohLog = console.log; console.log = (...a) => { const t = a.join(' '); if (/^\[rueckblick-fehler\]/.test(t)) logs.push(t); else rohLog(...a); };
const stat = {}; OPS.bump = async (n) => { stat[n] = (stat[n] || 0) + 1; };
const gutRb = (extra) => Object.assign({ jahr: 2026, tage: 40, erzeugt: new Date().toISOString(), minderj: false, kraft: null, koerper: null, letzteMessung: null }, extra || {});
let plan = [], aufrufe = [];   // plan[i] = Ergebnis oder 'wirf' für den i-ten Aufruf von erzeugen
A.D.RB = () => ({ gesundheitErlaubt: async () => true, erzeugen: async (id, eo) => {
  aufrufe.push(eo || {}); const p = plan[aufrufe.length - 1]; if (p === 'wirf') throw Object.assign(new Error('Brücke abgestürzt: anna@beispiel.de'), { code: 'ECONNRESET' });
  return p; } });
const SP = require(lib('rueckblickSpeicher.js'));
A.D.SP = () => ({ lesen: async () => null });
const frei = async (h) => { await roh([['SET', 'rbanf:frei:' + A._intern.tokHash(h), '1', 'EX', '600']]); };
const neu = async (id, tok, o) => { aufrufe = []; logs.length = 0; for (const k of Object.keys(stat)) delete stat[k]; await roh([['DEL', 'rbanf:bau:' + id]]); await frei(tok); return V.vorbereiten(id, tok, o); };

(async () => {
  // 1 Alles gut: ein Versuch, kein Protokoll
  plan = [{ ok: true, rb: gutRb({ werteDa: true }) }]; let r = await neu('1', 't1');
  ok('1 Alles gut: ok, ein Versuch, nichts protokolliert', r.ok && !r.werteFehlen && aufrufe.length === 1 && logs.length === 0);
  // 2 Erster Versuch wirft → zweiter klappt (so liefen 10 von 11 Fällen)
  plan = ['wirf', { ok: true, rb: gutRb({ werteDa: true }) }]; r = await neu('1', 't2');
  ok('2 Erster Versuch scheitert, zweiter klappt: Besucher sieht keinen Fehler', r.ok && !r.werteFehlen && aufrufe.length === 2);
  ok('2a Fehler steht im Protokoll mit Grund und Dauer, ohne Adresse oder ID', logs.length === 1 && /"grund":"ausnahme"/.test(logs[0]) && /"versuch":1/.test(logs[0]) && /"ms":\d+/.test(logs[0]) && !/beispiel|anna/.test(logs[0]) && !/"1"/.test(logs[0]) && stat.rueckblick_fehler_ausnahme === 1);
  ok('2b Zweiter Versuch hat kürzere Wartezeit', aufrufe[1].ms === 20000 && aufrufe[1].health === undefined);
  // 3 Magicline liefert kein Mitglied (zweimal) → dritter Versuch ohne Werte
  plan = [{ ok: false, grund: 'kein_mitglied' }, { ok: false, grund: 'kein_mitglied' }, { ok: true, rb: gutRb() }]; r = await neu('1', 't3');
  ok('3 Zwei Fehlschläge: Rückblick startet ohne Körper-/Kraftwerte, Seite zeigt den Hinweis', r.ok && r.werteFehlen === true && aufrufe.length === 3 && aufrufe[2].health === false);
  ok('3a Dritter Versuch holt NIE mehr Daten als erlaubt (health:false)', aufrufe.every((a, i) => i < 2 ? a.health === undefined : a.health === false));
  ok('3b Zähler je Grund', stat.rueckblick_fehler_kein_mitglied === 2);
  // 4 Ausdrücklich ohne Werte (Kästchen leer): kein Notfallweg nötig, zweiter Versuch genügt, nie ein dritter
  plan = [{ ok: false, grund: 'speicher' }, { ok: false, grund: 'speicher' }, { ok: true, rb: gutRb() }]; r = await neu('1', 't4', { ohne: true });
  ok('4 Ohne Kästchen: nach zwei Fehlschlägen Fehler, kein dritter Versuch', !r.ok && r.error === 'fehler' && aufrufe.length === 2);
  // 5 Alles scheitert mit Kästchen
  plan = ['wirf', 'wirf', 'wirf']; r = await neu('1', 't5');
  ok('5 Drei Fehlschläge: Fehler wie bisher, drei Protokollzeilen', !r.ok && r.error === 'fehler' && aufrufe.length === 3 && logs.length === 3);
  // 6 Zu wenige Besuche / abgemeldet: endgültig, keine Wiederholung, kein Fehlerzähler
  plan = [{ ok: false, grund: 'zu_wenig' }]; r = await neu('1', 't6');
  ok('6 Zu wenige Besuche: kein_rueckblick, keine Wiederholung, kein Fehler im Protokoll', !r.ok && r.error === 'kein_rueckblick' && aufrufe.length === 1 && logs.length === 0 && Object.keys(stat).length === 0);
  plan = [{ ok: false, grund: 'abgemeldet' }]; r = await neu('1', 't7');
  ok('6a Abgemeldet: kein_rueckblick, keine Wiederholung', !r.ok && r.error === 'kein_rueckblick' && aufrufe.length === 1);
  // 7 Gespeicherter Rückblick vorhanden, Neuberechnung scheitert → gespeicherten zeigen, ohne Wiederholungen
  A.D.SP = () => ({ lesen: async () => gutRb({ tage: 30 }) }); plan = [{ ok: false, grund: 'kein_mitglied' }]; r = await neu('1', 't8');
  ok('7 Störung mit gespeichertem Rückblick: der gespeicherte wird gezeigt (wie bisher)', r.ok && aufrufe.length === 1);
  A.D.SP = () => ({ lesen: async () => null });
  // 8 Ohne Code weiter gesperrt
  aufrufe = []; await roh([['DEL', 'rbanf:bau:9']]); r = await V.vorbereiten('9', 'ohne-code', {});
  ok('8 Ohne bestätigten Code bleibt es gesperrt (code_noetig), nichts berechnet', !r.ok && r.error === 'code_noetig' && aufrufe.length === 0);
  // 9 Mehr als 10 Versuche je Stunde weiter begrenzt
  plan = [{ ok: true, rb: gutRb({ werteDa: true }) }]; await roh([['SET', 'rbanf:bau:1', '10']]); await frei('t9'); r = await V.vorbereiten('1', 't9', {});
  ok('9 Die Grenze von 10 Versuchen je Stunde gilt weiter', !r.ok && r.error === 'zu_viele');
  // 10 waRueckblick: Mitglied-Abfrage wird bei kurzem Fehlschlag einmal wiederholt
  console.log = rohLog;
  let n = 0; const MM = require(lib('members.js')); const orig = MM.getMember; MM.getMember = async () => { n++; return n === 1 ? null : null; };
  const t0 = Date.now(); const e1 = await RB.erzeugen('55', { nichtSpeichern: true }); MM.getMember = orig;
  ok('10 Mitglied-Abfrage: bei sofortigem Fehlschlag zweiter Anlauf, dann kein_mitglied', e1.ok === false && e1.grund === 'kein_mitglied' && n === 2 && Date.now() - t0 >= 1100);
  console.log(fail ? '\nFEHLER ' + fail : '\nrueckblick-fehler-a0606: alle grün'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log = rohLog; console.error('FEHLER', e && e.stack); process.exit(1); });
