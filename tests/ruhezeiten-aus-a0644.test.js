'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0644: Schalter QUIET_AUS hebt Uhrzeit-/Sonntags-/Feiertagssperren auf; Tageskappen bleiben.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
delete process.env.VERCEL_ENV; process.env.NODE_ENV = 'test';
delete process.env.QUIET_AUS;
const Quiet = require(path.join(ROOT, 'lib/journeys/quiet.js'));
function berlin(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi || 0);
  for (const off of [1, 2]) { const t = guess - off * 3600000; const p = Quiet.parts(t); if (p.hh === h && p.mm === (mi || 0) && p.d === d) return t; }
  return guess;
}
let pass = true; const ok = (l, c, x) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (x || ''))); };

const nacht = berlin(2026, 12, 23, 3, 0), sonntag = berlin(2026, 12, 27, 12, 0), feiertag = berlin(2026, 12, 25, 12, 0), spaet = berlin(2026, 12, 23, 21, 30);
// Schalter AUS = bisheriges Verhalten (Rückweg)
ok('1. ohne Schalter: nachts gesperrt (service+marketing)', !Quiet.allowed(nacht, 'service') && !Quiet.allowed(nacht, 'marketing'));
ok('1a. ohne Schalter: Sonntag/Feiertag marketing+invite gesperrt', !Quiet.allowed(sonntag, 'marketing') && !Quiet.allowed(feiertag, 'invite'));
ok('1b. ohne Schalter: nextAllowed verschiebt', Quiet.nextAllowed(feiertag, 'marketing') > feiertag);
ok('1c. quietAus() false', Quiet.quietAus() === false);
for (const v of ['0', 'false', '', 'aus', 'nein']) { process.env.QUIET_AUS = v; ok('1d. QUIET_AUS=' + JSON.stringify(v) + ' bleibt aus', !Quiet.quietAus() && !Quiet.allowed(nacht, 'service')); }
// Schalter AN
for (const v of ['1', 'true', 'an', ' TRUE ']) {
  process.env.QUIET_AUS = v;
  ok('2. QUIET_AUS=' + JSON.stringify(v) + ' erlaubt alles', Quiet.quietAus() && [nacht, sonntag, feiertag, spaet].every((t) => ['service', 'marketing', 'invite', 'xyz'].every((c) => Quiet.allowed(t, c))));
}
process.env.QUIET_AUS = '1';
ok('2a. nextAllowed liefert sofort ts (keine Verschiebung)', Quiet.nextAllowed(feiertag, 'marketing') === feiertag && Quiet.nextAllowed(nacht, 'service') === nacht);
// Kappen bleiben
ok('3. Tageskappen-Helfer unverändert (sameDay/nextDayStart)', Quiet.sameDay(berlin(2026, 12, 23, 1, 0), berlin(2026, 12, 23, 23, 0)) && !Quiet.sameDay(nacht, Quiet.nextDayStart(nacht)) && Quiet.nextDayStart(nacht) > nacht);
// Rückblick-Mail: Weihnachtspause nur ohne Schalter
const RM = require(path.join(ROOT, 'lib/rueckblickMail.js'));
ok('4. rueckblickMail lädt', !!RM);
process.exit(pass ? 0 : 1);
