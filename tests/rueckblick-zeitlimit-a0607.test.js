'use strict';
// A-0607 Rückblick /jahr: Ursache war das fehlende Zeitlimit für api/member/rueckblick (Standard 10 s → 504, Berechnung mit Werten braucht bis ~60 s).
// Prüft Konfiguration, Router-Limit, Wiederholungsgrenzen, Protokoll im Handler und die stille Wiederholung der Seite. Nur Dateien, kein Netz, keine Personendaten.
process.env.TEAM_PASSWORD = process.env.TEAM_PASSWORD || 'test-only';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..'); const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fail = 0; const ok = (l, c) => { if (!c) fail++; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };

const cfg = JSON.parse(rd('vercel.json'));
const lim = cfg.functions['api/member/rueckblick.js'];
ok('1 Zeitlimit für api/member/rueckblick gesetzt (mind. 100 s, höchstens 125 s – die Seite wartet 130 s)', lim && lim.maxDuration >= 100 && lim.maxDuration <= 125);
// Router: dasselbe Laden wie auf dem Server (vps/router.js, falls im Arbeitsordner vorhanden), sonst gleiche Rechnung
let ms; try { const R = require(path.join(ROOT, 'vps', 'router.js')); ms = R.load(ROOT).limits['api/member/rueckblick']; } catch (e) { ms = null; }
if (ms == null) ms = ((cfg.functions['api/member/rueckblick.js'] || {}).maxDuration || 10) * 1000;
ok('2 Router-Limit für die Funktion ist ' + ms + ' ms (nicht mehr 10000)', ms >= 100000);
ok('3 Die Anfrage zum Code-Schritt behält ihr Limit', cfg.functions['api/rueckblick-anfrage.js'].maxDuration === 60);

const V = rd('lib/rueckblickCodeVorab.js');
const m2 = /t0 < (\d+)\) a = await versuch\(sessId, 2/.exec(V), m3 = /t0 < (\d+)\) \{ a = await versuch\(sessId, 3/.exec(V);
ok('4 Wiederholungen starten nur früh genug: Versuch 2 vor 30 s, Versuch 3 vor 50 s (je höchstens ~60 s) → bleibt unter dem Limit', m2 && m3 && +m2[1] <= 30000 && +m3[1] <= 50000 && +m3[1] + 61000 <= lim.maxDuration * 1000 + 2000);

const H = rd('api/member/rueckblick.js');
ok('5 Handler protokolliert Ausnahmen beim Erstellen (Grund handler, ohne Personendaten) und zählt rueckblick_fehler_handler', /\[rueckblick-fehler\]/.test(H) && /rueckblick_fehler_handler/.test(H) && !/e\.message/.test(H.split('[rueckblick-fehler]')[1].slice(0, 200)));

const J = rd('jahr.html');
ok('6 Seite fragt nach einem Zeitlimit höchstens zweimal still neu an', /zeitlimit/.test(J) && /zl<2/.test(J) && /zl=0/.test(J));
ok('7 Seite zeigt die Fehlermeldung erst danach (verständlicher Text bleibt)', /ließ sich gerade nicht erstellen/.test(J) && J.indexOf('zl<2') < J.indexOf('ließ sich gerade nicht erstellen'));
// Skript der Seite muss weiter syntaktisch laufen
try { const s = /<script>([\s\S]*?)<\/script>\s*<\/body>/.exec(J); new vm.Script(s ? s[1] : ''); ok('8 Skript der Seite ist gültig', !!s); } catch (e) { ok('8 Skript der Seite ist gültig: ' + e.message, false); }
// Einwilligung/Datenschutz unverändert: Wortlaut und Version bleiben
ok('9 Einwilligung unverändert (Version und Pflicht-Code)', /EINW_V='rueckblick-health-2026-12'/.test(J) && /code_noetig/.test(V));
console.log(fail ? fail + ' fehlgeschlagen' : 'ALLE OK'); process.exit(fail ? 1 : 0);
