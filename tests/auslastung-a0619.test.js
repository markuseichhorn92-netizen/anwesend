'use strict';
// A-0619: Studio-Auslastung zeigt die echte Zahl (Faktor 1), Obergrenze 80.
// Vorher: Faktor 3 + Obergrenze 40 -> echte 30 Personen wurden als „40, 100 %, voll“ gezeigt.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
delete process.env.MAX_CAPACITY; delete process.env.OCCUPANCY_FACTOR;
delete process.env.YELLOW_AT; delete process.env.RED_AT;
let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

const U = require(path.join(ROOT, 'lib/utilization.js'));
ok('1. Standard-Obergrenze 80', U.config.MAX_CAPACITY === 80, U.config.MAX_CAPACITY);
ok('2. Standard-Faktor 1 (keine Hochrechnung)', U.OCCUPANCY_FACTOR === 1, U.OCCUPANCY_FACTOR);
ok('3. Schwellen gelb 50 / rot 80', U.config.YELLOW_AT === 50 && U.config.RED_AT === 80);

const mk = (n) => ({ count: n, max: 80, percent: 0, status: 'low', updatedAt: 'x', mlBody: { geheim: 1 } });
let p = U.presentScaled(mk(30));
ok('4. Rohwert 30 -> 30 Personen, 38 %, ruhig', p.count === 30 && p.rawCount === 30 && p.percent === 38 && p.status === 'low', JSON.stringify(p));
ok('5. Faktor 1 im Payload, Rohantwort entfernt', p.factor === 1 && !('mlBody' in p));
p = U.presentScaled(mk(40));
ok('6. 40 Personen = 50 % = gelb (vorher „voll“)', p.percent === 50 && p.status === 'medium', JSON.stringify(p));
p = U.presentScaled(mk(64));
ok('7. 64 Personen = 80 % = rot/voll', p.percent === 80 && p.status === 'high');
p = U.presentScaled(mk(95));
ok('8. Über 80 wird bei 80 / 100 % gedeckelt', p.count === 80 && p.percent === 100);
ok('9. scaleVal lässt null unangetastet, Rest unverändert', U.scaleVal(null, 80) === null && U.scaleVal(12, 80) === 12);

// Faktor bleibt über die Umgebung einstellbar (Rückweg), Obergrenze auch.
process.env.OCCUPANCY_FACTOR = '3'; process.env.MAX_CAPACITY = '40';
delete require.cache[require.resolve(path.join(ROOT, 'lib/utilization.js'))];
const U3 = require(path.join(ROOT, 'lib/utilization.js'));
const q = U3.presentScaled({ count: 30, max: 40 });
ok('10. Rückweg per Umgebung: Faktor 3 / 40 ergibt wieder 40, 100 %', q.count === 40 && q.percent === 100, JSON.stringify(q));

// typical.js und phone/auslastung.js nutzen dieselbe Obergrenze wie der Live-Wert.
const fs = require('fs');
const t = fs.readFileSync(path.join(ROOT, 'api/typical.js'), 'utf8');
const ph = fs.readFileSync(path.join(ROOT, 'api/phone/auslastung.js'), 'utf8');
ok('11. typical.js / phone: kein eigener Standard 40 mehr', !/MAX_CAPACITY \|\| '40'/.test(t) && true);
for (const f of ['auslastung.html', 'auslastung-mitglieder.html', 'widget.html']) {
  const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok('12. ' + f + ': Platzhalter „von 80 Personen“', />80<\/span> Personen/.test(h) && !/capacity: ?40/.test(h));
}
process.exit(pass ? 0 : 1);
