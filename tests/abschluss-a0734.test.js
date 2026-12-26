'use strict';
require('./_ohne-kv');
// A-0734: neuer Online-Abschluss. Schalter, Auslieferung, Doppelschutz, Texte und Felder wie auf der bisherigen Seite. Ohne Netz.
const fs = require('fs'), path = require('path'), { Readable } = require('stream');
const ROOT = path.resolve(__dirname, '..'), lies = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('  ✗ ' + n + (x === undefined ? '' : ' – ' + JSON.stringify(x))); } };
const mem = require('./_memredis').create();
const attrappe = (f, exp) => { const p = require.resolve(path.join(ROOT, f)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
attrappe('lib/store.js', mem.store);
let TREFFER = []; let limit = true; const LIM = [];
attrappe('lib/members.js', { rateLimit: async (k) => { LIM.push(k.split(':')[0]); return limit; }, findByEmailDob: async () => null, findAllByEmailDob: async () => TREFFER });
attrappe('lib/mail.js', { hasMail: false, sendMailRaw: async () => { throw new Error('nie'); } });
let antwort = async () => ({ ok: true, status: 200, json: { customerNumber: '1-7' }, text: '' }); const ANGELEGT = [];
attrappe('lib/connect.js', { createContract: async (d) => { ANGELEGT.push(d); return antwort(); } });
const create = require('../api/contract/create'), seite = require('../api/mitglied-werden'), Sperre = require('../lib/abschluss/sperre');
const { entscheide, modus } = require('../lib/abschluss/schalter'), Bauen = require('../lib/abschluss/bauen');
const ruf = (h, o) => new Promise((resolve) => {
  const req = o.body ? Readable.from([JSON.stringify(o.body)]) : Readable.from([]); req.method = o.method || (o.body ? 'POST' : 'GET'); req.url = o.url || '/'; req.headers = o.headers || {};
  const kopf = {}; h(req, { setHeader: (k, v) => { kopf[k.toLowerCase()] = v; }, set statusCode(v) { this.s = v; }, get statusCode() { return this.s; }, end(t) { let j = null; try { j = JSON.parse(t); } catch (e) {} resolve({ s: this.s, kopf, t, j }); } });
});
const ID = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const DATEN = { rateBundleTermId: 1, startDate: '2027-01-01', firstname: 'A', lastname: 'B', email: 'a@beispiel.de', dateOfBirth: '1990-01-01', street: 'S', houseNumber: '1', zipCode: '54290', city: 'Trier', iban: 'DE89370400440532013000' };

(async () => {
  // Schalter
  ok('fehlt/unbekannt = alt', modus({}) === 'alt' && modus({ ABSCHLUSS_LOOK: 'xyz' }) === 'alt' && modus({ ABSCHLUSS_LOOK: ' Neu ' }) === 'neu');
  const e = (url, look, cookie) => entscheide({ url, headers: { cookie } }, { ABSCHLUSS_LOOK: look });
  ok('alt: Link und Cookie wirkungslos', e('/mitglied-werden?look=markus', 'alt', 'fi_abschluss=neu').seite === 'alt' && !e('/mitglied-werden?look=markus', 'alt').cookie);
  ok('markus: ohne Cookie alt', e('/mitglied-werden', 'markus').seite === 'alt' && e('/mitglied-werden', 'markus', 'xfi_abschluss=neu').seite === 'alt');
  ok('markus: mit Cookie neu', e('/mitglied-werden', 'markus', 'a=b; fi_abschluss=neu').seite === 'neu');
  ok('markus: Link behält ref/voucher', e('/mitglied-werden?ref=A&look=markus&voucher=x%20y', 'markus').weiter === '/mitglied-werden?ref=A&voucher=x+y');
  ok('Weiterleitung bleibt auf der eigenen Seite', e('//evil.example/mitglied-werden?look=markus', 'markus').weiter === '/mitglied-werden');
  ok('neu: alle neu, ohne Test-Hinweis', JSON.stringify(e('/mitglied-werden', 'neu')) === '{"seite":"neu","test":false}');

  // Auslieferung
  delete process.env.ABSCHLUSS_LOOK; const alt = lies('mitglied-werden.html');
  let r = await ruf(seite, { url: '/mitglied-werden' }); ok('Standard: bisherige Seite unverändert', r.s === 200 && r.t === alt && /no-cache/.test(r.kopf['cache-control']));
  process.env.ABSCHLUSS_LOOK = 'neu'; r = await ruf(seite, { url: '/mitglied-werden' }); const neu = r.t; delete process.env.ABSCHLUSS_LOOK;
  ok('neue Seite vollständig', r.s === 200 && !/\{\{[A-Z]+\}\}/.test(neu) && neu.includes('window.K=') && !neu.includes('Testansicht'));
  const chat = (h) => (h.match(/<script>\/\* A-0592 [\s\S]*?<\/script>/) || [])[0], mess = (h) => (h.match(/<script defer src="\/_m\/m\.js"[^>]*>/) || [])[0];
  ok('Lena-Chat und Messung wortgleich', !!chat(alt) && chat(alt) === chat(neu) && !!mess(alt) && mess(alt) === mess(neu));
  ok('Adresse läuft über den Schalter', JSON.parse(lies('vercel.json')).rewrites.some((x) => x.source === '/mitglied-werden' && x.destination === '/api/mitglied-werden'));
  ok('Zeitlimit länger als das Magicline-Limit (45 s)', JSON.parse(lies('vercel.json')).functions['api/contract/create.js'].maxDuration > 45);

  // Gleiche Texte und Felder wie bisher
  const kern = lies('lib/abschluss/kern.js'), wert = (s, re) => (s.match(re) || [])[1];
  ok('Vertragshinweis gleich', wert(alt, /LEGAL='([^']+)'/) && wert(alt, /LEGAL='([^']+)'/) === wert(kern, /LEGAL='([^']+)'/));
  ok('Leistungen gleich', wert(alt, /INCLUDED=(\[[^\]]+\])/) && wert(alt, /INCLUDED=(\[[^\]]+\])/) === wert(kern, /INCLUDED=(\[[^\]]+\])/));
  for (const t of ['Ich erteile das SEPA-Lastschriftmandat zum Einzug der Beiträge.', 'ein SEPA-Lastschriftmandat zum Einzug der fälligen Beiträge.', 'Ich möchte Infos zu Angeboten & Kursen per E-Mail erhalten (optional).', 'Zahlungspflichtig Mitglied werden', 'Mit Klick schließt du einen kostenpflichtigen Vertrag ab.', 'Gesamt-Vertragsvolumen', 'immer bis einschließlich Sonntag.']) ok('Text gleich: ' + t.slice(0, 40), alt.includes(t) && kern.includes(t));
  for (const k of ['paymentChoice', 'referralCode', 'voucherCode', 'marketing', 'accountHolder', 'rateBundleTermId', 'gender', 'countryCode', 'phone', 'confirmedTextBlockIds']) ok('Feld: ' + k, new RegExp(k).test(alt) && new RegExp('[ .]' + k + '[:=]').test(kern));
  ok('IBAN wird nie gespeichert', /if\(k!=='iban'&&k\.indexOf\('conf_'\)!==0\)/.test(kern));

  // Doppelschutz
  r = await ruf(create, { body: DATEN }); ok('ohne Kennung wie bisher', r.j.ok && r.j.customerNumber === '1-7' && ANGELEGT.length === 1 && mem.keys().length === 0);
  const zwei = await Promise.all([ruf(create, { body: { ...DATEN, abschlussId: ID(1) } }), ruf(create, { body: { ...DATEN, abschlussId: ID(1) } })]);
  ok('gleichzeitig zweimal = 1 Vertrag', ANGELEGT.length === 2 && zwei.filter((x) => x.j.ok).length === 1, zwei.map((x) => x.j));
  r = await ruf(create, { body: { ...DATEN, abschlussId: ID(1) } }); ok('später nochmal: fertig statt neuer Vertrag', ANGELEGT.length === 2 && !r.j.ok && r.j.stand === 'fertig' && r.j.customerNumber === '1-7');
  const frage = async (n, x) => (await ruf(create, { body: { abschlussId: ID(n), nurStand: true, ...x } })).j;
  ok('Standabfrage', (await frage(1)).stand === 'fertig' && (await frage(2)).stand === 'unbekannt' && ANGELEGT.length === 2);
  ok('Standabfrage zählt nicht als Abschluss', LIM.filter((x) => x === 'contract-stand').length === 2 && LIM.filter((x) => x === 'contract-create').length === 4);
  const v = await frage(3, { verwerfen: true }); r = await ruf(create, { body: { ...DATEN, abschlussId: ID(3) } });
  ok('verworfene Kennung: verspätete Anfrage legt nichts an', v.verworfen === true && ANGELEGT.length === 2 && r.j.stand === 'fehlgeschlagen');
  ok('Verwerfen ändert fertige Verträge nicht', (await frage(1, { verwerfen: true })).stand === 'fertig');
  antwort = async () => ({ ok: false, status: 400, json: null, text: 'nein' }); r = await ruf(create, { body: { ...DATEN, abschlussId: ID(4) } }); ok('Ablehnung ist eindeutig', r.j.stand === 'fehlgeschlagen' && (await frage(4)).stand === 'fehlgeschlagen');
  antwort = async () => ({ ok: false, status: 502, json: null, text: '' }); r = await ruf(create, { body: { ...DATEN, abschlussId: ID(5) } }); ok('Störung ist unklar', r.j.stand === 'unklar' && (await frage(5)).stand === 'unklar');
  antwort = async () => { throw new Error('Zeit'); }; r = await ruf(create, { body: { ...DATEN, abschlussId: ID(6) } }); ok('Zeitlimit ist unklar', r.s === 500 && r.j.stand === 'unklar' && (await frage(6)).stand === 'unklar');
  r = await ruf(create, { body: DATEN }); ok('ohne Kennung: Fehlerantwort wie bisher', r.s === 500 && !('stand' in r.j) && /Fehler aufgetreten/.test(r.j.message));
  // A-0737: Ablehnungsgrund festhalten, ohne Personendaten
  const LOG = [], ce = console.error; console.error = (x) => LOG.push(String(x));
  antwort = async () => ({ ok: false, status: 409, json: { errorCodes: ['CONFLICT'], message: 'Customer a@beispiel.de in Trier, iban DE89370400440532013000', traceId: '6b2ed40a00000000' }, text: 'x' });
  const k1 = await ruf(create, { body: { ...DATEN, abschlussId: ID(20) } }), k0 = await ruf(create, { body: DATEN });
  antwort = async () => ({ ok: false, status: 400, json: [{ errorCodes: ['VALIDATION_FAILED'], message: "Invalid value of field 'iban'" }], text: 'x' }); const k2 = await ruf(create, { body: { ...DATEN, abschlussId: ID(21) } });
  antwort = async () => ({ ok: false, status: 400, json: { errorCodes: ['VOUCHER_VALIDATION_FAILED_INVALID_CODE'] }, text: 'x' }); const k3 = await ruf(create, { body: { ...DATEN, abschlussId: ID(22) } });
  antwort = async () => ({ ok: false, status: 403, json: null, text: '<html>' }); const k4 = await ruf(create, { body: { ...DATEN, abschlussId: ID(23) } });
  console.error = ce;
  ok('Konflikt: klare Meldung', k1.j.stand === 'fehlgeschlagen' && /kein Vertrag/.test(k1.j.message) && /schon bei uns angemeldet/.test(k1.j.message), k1.j);
  ok('bisherige Seite: Meldung unverändert', k0.j.message === 'Der Abschluss hat nicht geklappt. Bitte Eingaben prüfen oder später erneut versuchen.' && LOG.length === 4, LOG.length);
  ok('IBAN, Code und leere Antwort', /Bankdaten/.test(k2.j.message) && /Der Code gilt hier nicht/.test(k3.j.message) && /prüf deine Angaben/.test(k4.j.message));
  ok('Grund im Protokoll und im Speicher', /409/.test(LOG[0]) && /CONFLICT/.test(LOG[0]) && /CONFLICT/.test(mem.S.get('abschluss:' + ID(20))) && /"iban"/.test(LOG[1]), LOG);
  ok('Telefonnummer wie auf der Seite', k1.j.message.includes(wert(kern, /TEL='([^']+)'/)));
  ok('Protokoll ohne Personendaten', !/beispiel|DE89|Trier/.test(LOG.join()));

  // A-0739: Kontoinhaber ohne Umlaute, Magiclines Text geschwärzt, Merkmale statt Werte
  const A = require('../lib/abschluss/ablehnung'), ERLAUBT = /^[A-Za-z0-9/\-?:().,' +]+$/;
  ok('Kontoinhaber lesbar umgeschrieben', A.sepaName(' Jürgen  Groß ') === 'Juergen Gross' && A.sepaName('Mu\u0308ller & Söhne') === 'Mueller + Soehne' && A.sepaName('René O’Neil-Łuć') === "Rene O'Neil-Luc" && A.sepaName('Max Muster') === 'Max Muster');
  ok('nur erlaubte Zeichen', ['A_B', 'Ñandú Çelik', 'Ærø Đặng', 'a"b;c'].every((x) => ERLAUBT.test(A.sepaName(x))));
  antwort = async () => ({ ok: true, status: 200, json: { customerNumber: '1-8' }, text: '' });
  await ruf(create, { body: { ...DATEN, accountHolder: 'Jörg Weiß', abschlussId: ID(30) } }); ok('neue Seite: umgeschrieben, Name selbst bleibt', ANGELEGT.at(-1).accountHolder === 'Joerg Weiss' && ANGELEGT.at(-1).firstname === 'A');
  await ruf(create, { body: { ...DATEN, firstname: 'Jörg', lastname: 'Weiß', abschlussId: ID(31) } }); ok('leerer Kontoinhaber folgt dem Namen', ANGELEGT.at(-1).accountHolder === 'Joerg Weiss' && ANGELEGT.at(-1).lastname === 'Weiß');
  await ruf(create, { body: { ...DATEN, accountHolder: 'Jörg Weiß' } }); ok('bisherige Seite: unverändert übergeben', ANGELEGT.at(-1).accountHolder === 'Jörg Weiß');
  LOG.length = 0; console.error = (x) => LOG.push(String(x)); TREFFER = [{ status: 'PROSPECT' }, { status: 'MEMBER' }];
  const nein = (message) => async () => ({ ok: false, status: 400, json: { errorCodes: ['VALIDATION_FAILED'], message, traceId: '6b2edab200000000' }, text: 'x' });
  antwort = nein('The name of account holder contains invalid characters.'); const m1 = await ruf(create, { body: { ...DATEN, phone: '0151 23456789', abschlussId: ID(32) } });
  antwort = nein("Customer Erika Beispielfrau (a@beispiel.de, DE89370400440532013000) already exists in 'Trier', Hauptstr. 12"); TREFFER = []; await ruf(create, { body: { ...DATEN, phone: '+49 151 23456789', abschlussId: ID(33) } });
  console.error = ce;
  ok('Kontoinhaber erkannt', /"accountHolder"/.test(LOG[0]) && /Bankdaten/.test(m1.j.message) && /name of account holder contains invalid characters/.test(LOG[0]), LOG[0]);
  ok('Merkmale', /"schonMitglied":true/.test(LOG[0]) && /ohne Vorwahl, 12 Ziffern/.test(LOG[0]) && /"schonMitglied":false/.test(LOG[1]) && /mit Vorwahl, 13 Ziffern/.test(LOG[1]), LOG);
  ok('Text geschwärzt', /already exists/.test(LOG[1]) && !/Erika|Beispiel|DE89|Trier|Haupt|23456789|1990/i.test(LOG.join() + Array.from(mem.S.values()).join()), LOG[1]);
  // A-0741: schon Mitglied -> freundlicher Hinweis, nur wenn Magicline kein Feld nennt und schonMitglied true ist
  const SM = 'Du bist schon Mitglied bei uns. Für einen Tarifwechsel oder zweiten Vertrag komm bitte kurz an die Theke oder ruf uns an: 0651 308524.';
  const ce2 = console.error; console.error = () => {};
  TREFFER = [{ status: 'MEMBER' }]; antwort = nein('Validation failed'); const s1 = await ruf(create, { body: { ...DATEN, abschlussId: ID(40) } });
  TREFFER = []; const s2 = await ruf(create, { body: { ...DATEN, abschlussId: ID(41) } });
  TREFFER = [{ status: 'MEMBER' }]; antwort = nein('The name of account holder contains invalid characters.'); const s3 = await ruf(create, { body: { ...DATEN, abschlussId: ID(42) } });
  TREFFER = [{ status: 'MEMBER' }]; const s4 = await ruf(create, { body: DATEN });
  TREFFER = [{ status: 'MEMBER' }]; antwort = async () => ({ ok: false, status: 409, json: { errorCodes: ['CONFLICT'] }, text: 'x' }); const s5 = await ruf(create, { body: { ...DATEN, abschlussId: ID(43) } });
  console.error = ce2;
  ok('schon Mitglied: freundlicher Hinweis', s1.j.message === SM && s1.j.stand === 'fehlgeschlagen', s1.j);
  ok('nicht Mitglied: bisherige Meldung', /prüf deine Angaben/.test(s2.j.message) && s2.j.message !== SM, s2.j);
  ok('Mitglied, aber Feld genannt: Bankdaten-Meldung', /Bankdaten/.test(s3.j.message), s3.j);
  ok('bisherige Seite: Meldung unverändert', s4.j.message === 'Der Abschluss hat nicht geklappt. Bitte Eingaben prüfen oder später erneut versuchen.');
  ok('Konflikt bleibt Konflikt-Meldung', /schon bei uns angemeldet/.test(s5.j.message) && s5.j.message !== SM, s5.j);
  mem.S.set('abschluss:' + ID(7), JSON.stringify({ stand: 'laeuft', zeit: Date.now() - 200000 })); ok('hängender Lauf wird unklar', (await frage(7)).stand === 'unklar');
  ok('gespeichert werden keine Personendaten', !/beispiel|DE89|Trier/.test(Array.from(mem.S.values()).join()));
  ok('falsche Kennung', !Sperre.gueltig('x') && !Sperre.gueltig(null) && (await ruf(create, { body: { abschlussId: 'x', nurStand: true } })).s === 400);
  const n = ANGELEGT.length; limit = false; r = await ruf(create, { body: { ...DATEN, abschlussId: ID(8) } }); ok('Drossel greift vor dem Belegen', r.s === 429 && ANGELEGT.length === n && !mem.S.has('abschluss:' + ID(8)));
  ok('Test-Hinweis nur in der Testansicht', Bauen.neu(true).includes('echter Vertrag'));

  { const h = Bauen.neu(false); ok('A-0743 Tastatur: Leiste wird bei fokussiertem Feld ausgeblendet', /classList\.add\('tippt'\)/.test(h) && /classList\.remove\('tippt'\)/.test(h) && /\.tippt \.leiste\{[^}]*visibility:hidden/.test(h) && /scroll-margin-bottom/.test(h) && /scrollIntoView\(\{block:'center'/.test(h)); }

  console.log('abschluss-a0734: ' + pass + ' ok, ' + fail + ' Fehler'); process.exit(fail ? 1 : 0);
})().catch((x) => { console.error(x); process.exit(1); });
