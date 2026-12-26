'use strict';
// A-0750 Terminal-Lena kennt Weihnachts-/Silvesterzeiten: Sondertage kommen aus der Dashboard-Liste (specialDays / Rückfall), laufen von selbst ab.
process.env.MAGICLINE_MODE = 'mock';
delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; delete process.env.LENA_TERMINAL_WISSEN;
process.env.TERMIN_OEFFNUNG_URL = 'http://127.0.0.1:9/nichts';
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
(async () => {
  const TW = require('../lib/terminalWissen');
  const F = require('../lib/wahrheitsSchutz').FAKTEN.sondertage;
  const zeiten = () => TW.docsSync().find((d) => d.id === 'terminal:zeiten').body;

  // 1) Sa 26.12.: alles Genannte steht drin, heute ist ein Sondertag
  TW._test({ sonder: F, heute: '2026-12-26' });
  let z = zeiten();
  ok(/Do 24\.12\..*9:00–15:00 Uhr/.test(z) && /Fr 25\.12\..*9:00–15:00 Uhr/.test(z) && /Sa 26\.12\..*9:00–15:00 Uhr/.test(z), '1.1 24./25./26.12. je 9–15');
  ok(/Do 31\.12\. Silvester: 10:00–13:00 Uhr/.test(z), '1.2 31.12. 10–13');
  ok(/Fr 01\.01\. Neujahr: geschlossen/.test(z), '1.3 01.01. geschlossen');
  ok(/normalen Zeiten \(27\.–30\.12\.\)/.test(z), '1.4 27.–30.12. normal');
  ok(/HEUTE \(Sa 26\.12\..*NICHT die übliche Samstag-Zeit.*9:00–15:00 Uhr/.test(z), '1.5 „heute offen?“: Sa 26.12. 9–15, nicht 13–18');
  ok(/nur bis 01\.01\.2027/.test(z) && /Samstag: 13:00–18:00 Uhr/.test(z), '1.6 Ablauf-Hinweis + Regelzeiten bleiben');
  ok(!/Markus/.test(z), '1.7 keine interne Notiz im Kundentext');

  // 2) Wissenssuche findet das Dokument für beide Fragen
  const K = require('../lib/finn/knowledge');
  const s1 = await K.search('Wann habt ihr an Silvester auf?', 3, { chars: 1800, terminalFaktor: 1 });
  const t1 = s1.map((x) => x.snippet).join(' ');
  ok(/Silvester: 10:00–13:00 Uhr/.test(t1), '2.1 Silvester-Frage liefert 10–13 Uhr: ' + t1.slice(0, 200));
  const s2 = await K.search('Habt ihr heute offen?', 3, { chars: 1800, terminalFaktor: 1 });
  const t2 = s2.map((x) => x.snippet).join(' ');
  ok(/HEUTE \(Sa 26\.12/.test(t2) || /Sa 26\.12\..*9:00–15:00/.test(t2), '2.2 „heute offen“-Frage liefert Sondertag Sa 26.12. 9–15: ' + t2.slice(0, 200));

  // 3) Andere Tage: kein „HEUTE“; 28.12. normal
  TW._test({ heute: '2026-12-28' }); z = zeiten();
  ok(!/HEUTE/.test(z) && /Do 31\.12\./.test(z) && /27\.–30\.12|28\.–30\.12/.test(z), '3.1 28.12.: kein Sondertag heute, Silvester steht da');

  // 4) Ablauf: nach dem 04.01.2027 nur noch Regelzeiten, Dashboard-Änderung wirkt sofort (kein zweiter Pflegeort)
  TW._test({ heute: '2027-01-05' }); z = zeiten();
  ok(!/Geänderte Zeiten|Silvester|Weihnacht/.test(z) && /Montag–Freitag: 9:30–13:00/.test(z) && /Welche Zeiten gerade gelten/.test(z), '4.1 nach Neujahr automatisch weg');
  TW._test({ heute: '2026-12-26', sonder: [{ date: '2026-12-31', name: 'Silvester', closed: false, slots: [{ open: '10:00', close: '12:00' }] }] }); z = zeiten();
  ok(/Silvester: 10:00–12:00 Uhr/.test(z) && !/10:00–13:00/.test(z), '4.2 Änderung im Dashboard (10–12) ersetzt den Text');
  TW._test({ heute: '2026-12-26', sonder: [] }); z = zeiten();
  ok(!/Silvester/.test(z), '4.3 leere Dashboard-Liste: keine erfundenen Sonderzeiten');
  ok(TW.sondertageSatz(null, '2026-12-26') === '' && TW.sondertageSatz([{ date: 'x' }, null, {}], '2026-12-26') === '' && TW.sondertageSatz(F, 'kaputt') === '', '4.4 Müll-Eingaben ohne Fehler');

  // 5) Dashboard nicht erreichbar: Rückfall = Faktenliste des Wahrheitsschutzes (async docs() wirft nie)
  TW._reset(); TW._test({ heute: '2026-12-26' });
  const d = (await TW.docs()).find((x) => x.id === 'terminal:zeiten').body;
  ok(/Do 31\.12\. Silvester: 10:00–13:00 Uhr/.test(d), '5.1 Rückfall bei Dashboard-Ausfall');
  console.log('terminal-zeiten-a0750: ' + n + ' Prüfungen ok'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
