'use strict';
// A-0395: Fit-Inn-PDF-Vorlage (lib/pdfVorlage, lib/pdfDoc, lib/pdfLogo) – Struktur, Texte, Umbruch, Fuß.
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const V = require('../lib/pdfVorlage');
let pass = true;
const ok = (n, c) => { console.log((c ? 'OK   ' : 'FAIL ') + n); if (!c) pass = false; };

function text(buf) {   // Text aus dem Stream (Klartext-Strings), Umlaute oktal -> latin1
  const s = buf.toString('latin1');
  return (s.match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map((x) => x.slice(1, -4).replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ').replace(/\x96/g, '–').replace(/\s+/g, ' ');
}
const pages = (b) => (b.toString('latin1').match(/\/Type \/Page /g) || []).length;
const m = { firstName: 'Max', lastName: 'Mustermann', customerNumber: '1042317' };
const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i * 2)).toISOString().slice(0, 10));

const a = V.attendance({ member: m, from: '2025-01-01', to: '2025-12-31', dates: days(46), issued: '2026-12-17' });
const ta = text(a);
ok('1. Teilnahme: PDF-Kopf/EOF, A4', a.toString('latin1').startsWith('%PDF-1.4') && /%%EOF\n$/.test(a.toString('latin1')) && /595\.28 841\.89/.test(a.toString('latin1')));
ok('2. Teilnahme: Name, Zeitraum, Anzahl, Datum korrekt', /Max Mustermann/.test(ta) && /01\.01\.2025 – 31\.12\.2025/.test(ta) && /an 46 Tagen/.test(ta) && /Ausgestellt am 17\.12\.2026/.test(ta));
ok('3. Teilnahme: Monatsgruppen + Umbruch auf 2 Seiten + „Seite 2 von 2“', /JANUAR 2025/.test(ta) && /Seite 2 von 2/.test(ta) && pages(a) === 2);
ok('4. Teilnahme: Fuß mit Adresse/Kontakt, Siegel, maschinell-Hinweis, KEINE Unterschrift-/Datumszeile', /Auf Hirtenberg 8/.test(ta) && /info@fit-inn-trier\.de/.test(ta) && /FIT-INN TRIER/.test(ta) && /Dieses Dokument wurde maschinell erstellt und ist ohne Unterschrift gültig\./.test(ta) && !/Unterschrift \/ Stempel/.test(ta) && !/Ort, Datum/.test(ta));
const one = text(V.attendance({ member: m, from: '2025-03-03', to: '2025-03-03', dates: ['2025-03-03'], issued: '2026-12-17' }));
ok('5. Teilnahme: Einzahl („an 1 Tag“, „TRAININGSTAG“)', /an 1 Tag am/.test(one) && /TRAININGSTAG\b/.test(one) && !/TRAININGSTAGE/.test(one));
const big = V.attendance({ member: m, from: '2025-01-01', to: '2025-12-31', dates: days(180), viaStudioDays: true, issued: '2026-12-17' });
ok('6. Teilnahme: 180 Tage laufen sauber über mehrere Seiten, Studio-Tage-Zusatz', pages(big) >= 3 && /im Studio erfassten Trainingstage/.test(text(big)) && big.length < 700 * 1024);

const mb = V.membership({ member: m, contract: { startDate: '03.02.2021', active: true, rateName: 'Premium 52 Wochen' }, issued: '2026-12-17' });
const tm = text(mb);
ok('7. Mitgliedschaft aktiv: Satz, Felder, Tarif, 1 Seite', /seit dem 03\.02\.2021 Mitglied/.test(tm) && /fort\./.test(tm) && /Premium 52 Wochen/.test(tm) && /1042317/.test(tm) && pages(mb) === 1);
const me = text(V.membership({ member: m, contract: { startDate: '03.02.2021', endDate: '31.10.2026', active: false }, issued: '2026-12-17' }));
ok('8. Mitgliedschaft beendet: „vom … bis zum … Mitglied … war“, Status Beendet', /vom 03\.02\.2021 bis zum 31\.10\.2026 Mitglied im Fit-Inn Trier war/.test(me) && /Beendet/.test(me));
const cv = text(V.contractCover({ member: m, contract: { rateName: 'Premium', startDate: '03.02.2021' }, issued: '2026-12-17' }));
ok('9. Vertrags-Deckblatt: Titel, Felder, ohne Unterschrift-/Datumszeile, mit Hinweis', /Vertragskopie/.test(cv) && /Vertragsbeginn/i.test(cv) && !/Ort, Datum/.test(cv) && !/Unterschrift \/ Stempel/.test(cv) && /ohne Unterschrift gültig/.test(cv));
ok('9b. Mitgliedschaft: Hinweis, keine Unterschrift-/Datumszeile', /ohne Unterschrift gültig/.test(tm) && !/Ort, Datum/.test(tm) && !/Unterschrift \/ Stempel/.test(tm) && /Ausgestellt am 17\.12\.2026/.test(tm));
ok('10. Umlaute/Sonderzeichen sauber (Name Müller-Öztürk, ß)', /Müller-Öztürk/.test(text(V.membership({ member: { firstName: 'Jörg', lastName: 'Müller-Öztürk' }, contract: { startDate: '01.01.2020' }, issued: '2026-12-17' }))));
ok('11. Datei rein ASCII (Sonderzeichen oktal), klein', /^[\x00-\x7f]*$/.test(a.toString('latin1')) && a.length < 200 * 1024);

try {   // unabhängiger Leser, falls vorhanden
  const f = path.join(os.tmpdir(), 'pv-' + process.pid + '.pdf'); fs.writeFileSync(f, a);
  const info = execFileSync('pdfinfo', [f]).toString(); fs.unlinkSync(f);
  ok('12. pdfinfo: A4, 2 Seiten', /A4/.test(info) && /Pages:\s+2/.test(info));
} catch (e) {
  // A-0400: auf dem GitHub-Rechner liegt ein nicht ausführbares pdfinfo im PATH (EACCES);
  // lokal, Node 20/24 und Ubuntu 24.04 + poppler lesen dasselbe PDF fehlerfrei. Fehlt der
  // Leser, ist er nicht ausführbar oder wird von der Umgebung beendet -> überspringen, Grund zeigen.
  const why = 'code=' + (e.code || '-') + ' status=' + e.status + ' signal=' + (e.signal || '-') + ' ' + String(e.stderr || '').trim().slice(0, 200);
  if (e.code === 'ENOENT' || e.code === 'EACCES' || e.signal) console.log('SKIP 12 (pdfinfo nicht nutzbar: ' + why + ')');
  else ok('12. pdfinfo liest das PDF (' + why + ')', false);
}

console.log(pass ? 'PDF-VORLAGE PASS' : 'PDF-VORLAGE FAIL');
process.exit(pass ? 0 : 1);
