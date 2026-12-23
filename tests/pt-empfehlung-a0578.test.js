'use strict';
// A-0578: Empfehlung am Ende der Ergebnisseite je nach Status. Nur erfundene Personen, keine echte Abfrage.
process.env.NODE_ENV = 'test'; process.env.WA_PT_ERGEBNISSE = '1'; process.env.BERICHT_KEY = 'test-schluessel-0123456789abcdef'; process.env.ML_API_KEY = 'nicht-echt';
delete process.env.VERCEL_ENV;
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
inject('lib/store.js', require('./_memredis').create().store);
let KUNDE = async () => null, VERTRAG = async () => null, ABFRAGEN = 0;
inject('lib/members.js', { getMember: (id) => { ABFRAGEN++; return KUNDE(id); }, getContract: (id) => { ABFRAGEN++; return VERTRAG(id); } });
const EMP = require(path.join(ROOT, 'lib/ptEmpfehlung.js'));
const ANFRAGE = require(path.join(ROOT, 'lib/ptAnfrage.js')).erkenne;

let fehler = 0;
const ok = (n, c, x) => { if (!c) { fehler++; console.log('FAIL', n, x || ''); } else console.log('ok  ', n); };
const protokoll = []; const echt = console.log;
const still = async (f) => { console.log = (...a) => protokoll.push(a.join(' ')); try { return await f(); } finally { console.log = echt; } };
const status = (kunde, vertrag, fristMs) => still(() => EMP.statusFuer('4711', { fristMs, members: {
  getMember: async () => { if (kunde instanceof Error) throw kunde; if (kunde === 'haengt') return new Promise(() => {}); return kunde; },
  getContract: async () => { if (vertrag instanceof Error) throw vertrag; return vertrag; } } }));
const K = (s) => ({ firstName: 'Testvorname', lastName: 'Testnachname', status: s });

(async () => {
  ok('1. Mitglied mit laufendem Vertrag', await status(K('MEMBER'), { active: true }) === 'mitglied');
  ok('2. Interessent', await status(K('PROSPECT'), null) === 'interessent');
  ok('2a. Interessent bleibt es auch bei einem Vertragsrest', await status(K('PROSPECT'), { active: true }) === 'interessent');
  ok('3. Ehemalige sind nie Mitglied, auch wenn der Vertrag „aktiv“ meldet', await status(K('FORMER_MEMBER'), { active: true }) === 'unklar');
  ok('3a. ohne laufenden Vertrag', await status(K('MEMBER'), { active: false }) === 'unklar');
  ok('3b. Vertrag nicht lesbar', await status(K('MEMBER'), null) === 'unklar');
  ok('3c. Status fehlt oder ist neu', await status(K(undefined), { active: true }) === 'unklar' && await status(K('LEAD'), { active: true }) === 'unklar');
  ok('4. Kunde nicht lesbar', await status(null, { active: true }) === 'unklar');
  ok('4a. Fehler bei der Kundenabfrage', await status(new Error('Testnachname 4711'), { active: true }) === 'unklar');
  ok('4b. Fehler bei der Vertragsabfrage', await status(K('MEMBER'), new Error('x')) === 'unklar');
  const t = Date.now();
  ok('4c. hängende Abfrage: nach der Frist neutral', await status('haengt', null, 50) === 'unklar' && Date.now() - t < 1000);
  let abgefragt = 0; const m = { members: { getMember: async () => { abgefragt++; return K('MEMBER'); }, getContract: async () => ({ active: true }) } };
  ok('4d. ohne gültige Nummer keine Abfrage', (await still(() => EMP.statusFuer('', m))) === 'unklar' && (await still(() => EMP.statusFuer('../1', m))) === 'unklar' && abgefragt === 0);
  ok('5. Protokoll nur mit Grund, ohne Person', protokoll.length > 0 && protokoll.every((z) => /^\[pt-empfehlung\] \{"ev":"unklar","grund":"[a-z_]+"\}$/.test(z)), protokoll.find((z) => /Test|4711/.test(z)));

  const alles = (s) => JSON.stringify(EMP.TEXTE[s]);
  ok('6. drei Fassungen', Object.keys(EMP.TEXTE).join() === 'mitglied,interessent,unklar');
  ok('6a. Mitglied: Termin und Plan mit Lena', /Termin/.test(alles('mitglied')) && /Trainingsplan mit Lena/.test(alles('mitglied')));
  ok('6b. Mitglied: keine Probetraining- oder Angebotssprache', !/probetraining|angebot|tarif|preis|mitglied werden|mitgliedschaft/i.test(alles('mitglied')));
  ok('6c. Interessent und unklar: keine Mitgliedsvorteile', ['interessent', 'unklar'].every((s) => !/trainingsplan|termin buchen|als mitglied|dein vertrag/i.test(alles(s))));
  ok('6d. Interessent: kein Druck, keine Preise', !/nur (heute|noch)|jetzt sichern|schnell|letzte chance|rabatt|€|garantiert/i.test(alles('interessent')));
  ok('6e. unklar: kein Verkauf und keine Annahme zum Status', !/tarif|preis|mitglied/i.test(alles('unklar')));
  const urls = Object.values(EMP.TEXTE).flatMap((x) => x.punkte.map((p) => p.url));
  ok('6f. nur bekannte Ziele', urls.every((u) => /^https:\/\/(wa\.me\/17756184723\?text=|www\.fit-inn-trier\.de\/)/.test(u)), urls.join());

  // 7. Der ganze Weg: Link öffnen → Status aus Magicline → passende Seite
  const PE = require(path.join(ROOT, 'lib/ptErgebnisse.js')), api = require(path.join(ROOT, 'api/pt-ergebnis.js')), SEITE = require(path.join(ROOT, 'lib/ptErgebnisSeite.js'));
  const T = Object.assign(require(path.join(ROOT, 'lib/ptErklaerungen.js')).fuerSeite(), { empfehlung: EMP.TEXTE.unklar });
  const zeichnen = require(path.join(ROOT, 'lib/ptErgebnisAnsicht.js')).bauen(T);
  const D = '19.12.2026';
  const daten = { v: 2, vorname: 'Testvorname', termin: D, hinweis: 'x', kraft: [{ name: 'Beinpresse', wert: 98, einheit: 'kg', datum: D }], koerper: { datum: D, werte: [{ key: 'kfa', name: 'Körperfett', wert: 24, einheit: '%', datum: D }] } };
  const oeffnen = async (kunde, vertrag, geburt) => {
    KUNDE = kunde; VERTRAG = vertrag || (async () => null); ABFRAGEN = 0;
    const tok = (await PE.linkErzeugen({ nr: '900001', geburt: '1990-01-01', daten }, 'https://x.test/e')).split('/').pop();
    let roh = ''; const res = { statusCode: 0, setHeader() {}, end(x) { roh = x; } };
    await still(() => api({ method: 'POST', url: '/e/' + tok, headers: {} }, res, JSON.stringify({ geburt: geburt || '1990-01-01' })));
    const j = JSON.parse(roh); const h = j.ok ? zeichnen(j.daten, 36) : ''; return { status: res.statusCode, roh, j, h, ende: h.slice(h.indexOf('id="uj"')) };
  };
  const kunde = (s) => async () => Object.assign(K(s), { gender: 'FEMALE' }), aktiv = async () => ({ active: true });
  const PLAN = /Trainingsplan/, VERKAUF = /probetraining|angebot|tarif|preis|mitgliedschaft/i;
  let a = await oeffnen(kunde('MEMBER'), aktiv);
  ok('7. Mitglied: zwei Wege zum Trainingsplan, keine Probetraining- oder Angebotssprache', a.status === 200 && a.ende.includes('Termin mit Lena finden') && a.ende.includes('Plan mit Lena starten') && !VERKAUF.test(a.ende), a.ende);
  ok('7a. Mitglied: Kunde nur einmal gelesen, dazu der Vertrag', ABFRAGEN === 2, ABFRAGEN);
  a = await oeffnen(kunde('PROSPECT'));
  ok('7b. Interessent: Gespräch und Tarife, kein Trainingsplan', a.ende.includes('Ergebnisse besprechen') && a.ende.includes('Tarife ansehen') && !PLAN.test(a.h) && ABFRAGEN === 1, a.ende);
  const neutral = (x) => x.status === 200 && x.ende.includes('Werte besprechen') && !PLAN.test(x.h) && !VERKAUF.test(x.ende) && x.j.daten.kraft.length === 1;
  ok('7c. Ehemalige: neutral', neutral(await oeffnen(kunde('FORMER_MEMBER'), aktiv)));
  ok('7d. Kundenabfrage schlägt fehl: Werte kommen, Empfehlung neutral', neutral(await oeffnen(async () => { throw new Error('Testnachname 900001'); }, aktiv)));
  ok('7e. Vertragsabfrage schlägt fehl: neutral', neutral(await oeffnen(kunde('MEMBER'), async () => { throw new Error('x'); })));
  const t1 = Date.now(); a = await oeffnen(() => new Promise(() => {}));
  ok('7f. Magicline hängt: neutral nach höchstens 4 Sekunden', neutral(a) && Date.now() - t1 < 4000, Date.now() - t1);
  a = await oeffnen(kunde('MEMBER'), aktiv, '1991-01-01');
  ok('7g. falsches Geburtsdatum: keine Abfrage, keine Empfehlung', a.status === 401 && ABFRAGEN === 0 && !/empfehlung/.test(a.roh));
  a = await oeffnen(kunde('MEMBER'), aktiv);
  ok('7h. Antwort ohne Kundennummer und ohne Magicline-Felder', !/900001|MEMBER|Testnachname|"status"/.test(a.roh));
  const key = process.env.ML_API_KEY; delete process.env.ML_API_KEY; a = await oeffnen(kunde('MEMBER'), aktiv); process.env.ML_API_KEY = key;
  ok('7i. ohne Magicline-Schlüssel: keine Anfrage, neutral', neutral(a) && ABFRAGEN === 0);
  ok('7j. ohne Empfehlung in der Antwort: neutraler Ersatz', zeichnen(daten, 36).includes('Werte besprechen') && !PLAN.test(zeichnen(daten, 36)));
  ok('7k. Quelltext der Seite verrät die anderen Fassungen nicht', !/Plan mit Lena starten|Tarife ansehen/.test(SEITE) && SEITE.includes('Werte besprechen'));
  ok('7l. nur https-Ziele werden zum Knopf', !/<a class="kp"/.test(zeichnen(Object.assign({}, daten, { empfehlung: { titel: 'x', einleitung: 'x', punkte: [{ titel: 'x', text: 'x', knopf: 'x', url: 'javascript:alert(1)' }] } }), 36)));
  ok('7m. Knopf-Sätze lösen nicht noch einmal den Ergebnis-Versand aus', Object.values(EMP.TEXTE).flatMap((x) => x.punkte).filter((p) => /wa\.me/.test(p.url)).every((p) => !ANFRAGE({ text: decodeURIComponent(p.url.split('text=')[1]) })));

  // 8. Mail und WhatsApp-Text: beim Versand ist die Person Interessent, deshalb nichts nach Status und kein Trainingsplan
  const mail = require(path.join(ROOT, 'lib/ptErgebnisMail.js')).ergebnisMail({ vorname: 'Testvorname', url: 'https://wa.fit-inn-trier.de/e/' + '0'.repeat(48), hinweis: 'x' });
  ok('8. Mail: allgemein, ohne Trainingsplan, Tarife und Werte', [mail.html, mail.text].every((x) => !/trainingsplan|tarif|mitgliedschaft|deinem Trainer|\d+ ?(kg|%) /i.test(x.replace(/<[^>]+>/g, ' '))));
  const n = PE.nachricht({ vorname: 'Testvorname', kraft: [{ name: 'Beinpresse', einheit: 'kg', bis: { wert: 98, datum: D } }], url: 'https://x.test/e/0' });
  ok('8a. WhatsApp-Text: Gespräch statt Trainingsplan', n.includes('mit einem Trainer besprechen') && !/einen Plan/.test(n));
  ok('9. Protokoll des ganzen Weges ohne Person und Werte', protokoll.every((z) => !/Test|900001|4711|98|24/.test(z)), protokoll.find((z) => /Test|900001|4711|98|24/.test(z)));

  if (fehler) { console.log(fehler + ' Fehler'); process.exit(1); }
  console.log('alle ok');
  process.exit(0);
})().catch((e) => { console.log('FAIL', e && e.stack); process.exit(1); });
