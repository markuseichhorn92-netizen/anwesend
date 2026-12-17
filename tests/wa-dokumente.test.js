'use strict';
// A-0395: Bestätigungen/Dokumente kommen direkt im WhatsApp-Chat (lib/waDoc, lib/pdfLite, api/wa-doc,
// lib/whatsapp.sendDocument). Server baut das PDF, Einmal-Link 10 Min, Mail nur auf Wunsch/als Rückfall.
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+10000000000';
process.env.PUBLIC_BASE_URL = 'https://mitglieder.example.invalid';
delete process.env.WA_DOC; delete process.env.WA_DOC_STRICT;
const crypto = require('crypto');

const Pdf = require('../lib/pdfLite');
const WD = require('../lib/waDoc');
const KV = require('../lib/finn/kv');

// Struktur-Prüfung eines PDFs: Kopf, EOF, xref-Offsets zeigen auf "<n> 0 obj", Seitenzahl.
function checkPdf(buf) {
  const s = buf.toString('latin1');
  if (s.indexOf('%PDF-1.4') !== 0 || !/%%EOF\n$/.test(s)) return { ok: false, why: 'kopf/eof' };
  const sx = Number(/startxref\n(\d+)\n/.exec(s)[1]);
  if (s.slice(sx, sx + 4) !== 'xref') return { ok: false, why: 'startxref' };
  const lines = s.slice(sx).split('\n');
  const n = Number(lines[1].split(' ')[1]);
  for (let i = 1; i < n; i++) {
    const off = Number(lines[2 + i].slice(0, 10));
    if (s.slice(off, off + (i + ' 0 obj').length) !== i + ' 0 obj') return { ok: false, why: 'offset ' + i };
  }
  const pages = (s.match(/\/Type \/Page /g) || []).length;
  return { ok: true, pages: pages, ascii: /^[\x00-\x7f]*$/.test(s) };
}

const member = { id: '1001', firstName: 'Mia', lastName: 'Muster', customerNumber: '4711', email: 'mia.muster@example.invalid' };
const contractData = { startDate: '01.03.2024', endDate: '28.02.2027', active: true, rateName: 'Fit-Inn Flex' };
function stubs(over) {
  const sent = [], mails = [];
  const o = Object.assign({
    memberId: '1001', phone: '49151000000', kind: 'membership', verified: false, now: Date.parse('2026-12-17T12:00:00Z'),
    M: { getMember: async () => member, getContract: async () => contractData, checkinsBetween: async () => ({ ok: true, checkins: [] }), ml: async () => ({ json: [] }) },
    A: require('../lib/attendance'),
    loadMagicline: async () => ({ ok: true, checkins: [{ in: '2026-03-04T17:10:00Z' }, { in: '2026-03-04T19:00:00Z' }, { in: '2026-05-06T08:00:00Z' }] }),
    loadMyWellness: async () => ({ ok: false, error: 'not_configured' }),
    WA: { sendDocument: async (to, d) => { sent.push({ to: to, d: d }); return { ok: true, id: 'SMdoc1' }; } },
    Win: { state: async () => 'open' },
    Mail: { hasMail: true, sendMailRaw: async (m) => { mails.push(m); return { ok: true }; } },
    T: { renderEmail: () => ({ text: 't', html: '<p>h</p>' }) },
  }, over || {});
  return { o: o, sent: sent, mails: mails };
}

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

  // ── PDF-Schreiber ──
  const p1 = Pdf.build({ blocks: [{ t: 'h1', text: 'Teilnahmebestätigung (äöüß €)' }, { t: 'kv', key: 'Name', value: 'Mia Muster' }, { t: 'p', text: 'Klammern ( ) und \\ Rückstrich' }], footer: 'Fit-Inn · Trier' });
  const c1 = checkPdf(p1);
  ok('1. PDF: gültige Struktur (Kopf, xref-Offsets, EOF), reines ASCII', c1.ok && c1.pages === 1 && c1.ascii, JSON.stringify(c1));
  const s1 = p1.toString('latin1');
  ok('2. PDF: Umlaute als WinAnsi-Oktal, Klammern/Rückstrich maskiert', /\\344\\366\\374\\337/.test(s1) && /\\\( \\\)/.test(s1) && /\\\\ R/.test(s1));
  const many = []; for (let i = 0; i < 160; i++) many.push({ t: 'p', text: 'Zeile ' + i });
  const c2 = checkPdf(Pdf.build({ blocks: many, footer: 'x' }));
  ok('3. PDF: lange Listen laufen auf weitere Seiten, Struktur bleibt gültig', c2.ok && c2.pages >= 3, JSON.stringify(c2));
  ok('4. PDF: Umbruch kappt Zeilen auf die Seitenbreite', Pdf.wrap('Wort '.repeat(80), 11, false, 480).every((l) => Pdf.width(l, 11, false) <= 480));

  // ── Erkennung ──
  const pos = [
    ['Kannst du mir die Teilnahmebestätigung schicken?', 'attendance'], ['Ich brauche eine Anwesenheitsbestätigung für die Krankenkasse', 'attendance'],
    ['Bitte Teilnahmebescheinigung für 2025', 'attendance'], ['Ich hätte gern einen Nachweis über mein Training für die Krankenkasse', 'attendance'],
    ['Mitgliedschaftsbestätigung bitte', 'membership'], ['Kannst du mir eine Mitgliedsbescheinigung schicken?', 'membership'], ['ich brauche einen Nachweis über meine Mitgliedschaft', 'membership'],
    ['Schick mir bitte eine Kopie von meinem Vertrag', 'contract'], ['Vertragskopie bitte', 'contract'], ['Kannst du mir meinen Vertrag als PDF schicken?', 'contract'],
  ];
  const wrong = pos.filter((c) => { const d = WD.detect(c[0]); return !d || d.kind !== c[1]; }).map((c) => c[0] + ' -> ' + JSON.stringify(WD.detect(c[0])));
  ok('5. Dokument-Wünsche werden erkannt', wrong.length === 0, wrong.join(' | '));
  const neg = ['Was ist eine Teilnahmebestätigung?', 'Wann habt ihr offen?', 'Ich will kündigen', 'Wie oft war ich diesen Monat da?', 'Ich trainiere gern mit Bestätigung meiner Ziele durch den Trainer, das ist wirklich hilfreich für mich',
    'Wie funktioniert die Mitgliedschaft?', 'Danke für die Bestätigung'];
  const fp = neg.filter((t) => WD.detect(t));
  ok('6. Info-Fragen und Fremdes lösen KEIN Dokument aus', fp.length === 0, fp.join(' | '));
  ok('7. „per Mail“ wird erkannt, „keine Mail“ nicht', WD.detect('Teilnahmebestätigung bitte per Mail').mail === true && WD.detect('Teilnahmebestätigung bitte, keine Mail').mail === false && WD.detect('Teilnahmebestätigung bitte').mail === false);
  const now = Date.parse('2026-12-17T12:00:00Z');
  ok('8. Zeitraum: Vorgabe 12 Monate, Jahr, letztes Jahr, letzte N Monate, von–bis',
    JSON.stringify(WD.parseRange('Teilnahmebestätigung', now)) === JSON.stringify({ from: '2025-12-17', to: '2026-12-17', label: 'letzte 12 Monate' })
    && WD.parseRange('für 2025', now).from === '2025-01-01' && WD.parseRange('für 2025', now).to === '2025-12-31'
    && WD.parseRange('letztes Jahr', now).from === '2025-01-01' && WD.parseRange('dieses Jahr', now).to === '2026-12-17'
    && WD.parseRange('letzte 6 Monate', now).from === '2026-06-17' && WD.parseRange('vom 01.02.2026 bis 31.03.2026', now).to === '2026-03-31');

  // ── Einmal-Link ──
  const pdf = Pdf.build({ blocks: [{ t: 'h1', text: 'x' }] });
  const ln = await WD.issueLink({ pdf: pdf, kind: 'membership', filename: 'a.pdf' });
  ok('9. Link: https, ein Zufallswert (43 Zeichen), keine Personendaten in der URL', ln.ok && /^https:\/\/mitglieder\.example\.invalid\/api\/wa-doc\?t=[A-Za-z0-9_-]{43}$/.test(ln.url) && !/1001|4711|mia|muster/i.test(ln.url), ln.url);
  const h = WD.hashToken(ln.token);
  ok('10. KV hält nur den Hash, nie den Token; PDF liegt dort', (await KV.get('wadoc:' + h)) != null && (await KV.get('wadoc:' + ln.token)) == null);
  const r1 = await WD.redeem(ln.token);
  ok('11. Einlösen liefert das PDF unverändert', r1.ok && Buffer.compare(r1.pdf, pdf) === 0 && r1.filename === 'a.pdf');
  ok('12. Zweiter Abruf = weg (einmalig)', (await WD.redeem(ln.token)).ok === false);
  ok('13. Falsche/erratene Token werden abgewiesen', (await WD.redeem('abc')).ok === false && (await WD.redeem(crypto.randomBytes(32).toString('base64').replace(/[+/=]/g, 'a').slice(0, 43))).ok === false && (await WD.redeem('../../etc')).ok === false);
  const big = Buffer.alloc(WD.MAX_PDF + 1, 1);
  ok('14. Zu große PDFs bekommen keinen Link (Mail-Rückfall)', (await WD.issueLink({ pdf: big, kind: 'contract', filename: 'v.pdf' })).error === 'too_large');
  ok('15. Gültigkeit 10 Minuten', WD.TTL_SEC === 600);

  // ── Zustellung ──
  let t = stubs({ kind: 'attendance', range: { from: '2026-01-01', to: '2026-12-17' } });
  let r = await WD.deliver(t.o);
  ok('16. Teilnahmebestätigung: kommt als WhatsApp-Dokument an die Nummer der Anfrage, keine Mail',
    r.ok && r.channel === 'whatsapp' && t.sent.length === 1 && t.sent[0].to === '49151000000' && t.mails.length === 0, JSON.stringify(r));
  const d0 = t.sent[0] && t.sent[0].d;
  ok('17. Dokument: https-Einmal-Link, Dateiname ohne Personenbezug, Beschriftung mit Zähler und 10-Min-Hinweis', d0 && /^https:\/\//.test(d0.url) && d0.filename === 'teilnahmebestaetigung.pdf' && /2 Trainingstage/.test(d0.caption) && /10 Minuten/.test(d0.caption), JSON.stringify(d0));
  const got = await WD.redeem(d0.url.split('t=')[1]);
  const gs = got.ok ? got.pdf.toString('latin1') : '';
  ok('18. Der gesendete Link liefert ein gültiges PDF mit Name und Trainingstagen', got.ok && checkPdf(got.pdf).ok && /Mia Muster/.test(gs) && /04\.03\.2026/.test(gs) && /06\.05\.2026/.test(gs), gs.slice(0, 200));

  t = stubs({ kind: 'attendance', range: { from: '2020-01-01', to: '2020-12-31' }, loadMagicline: async () => ({ ok: true, checkins: [] }) });
  r = await WD.deliver(t.o);
  ok('19. Keine Trainingstage im Zeitraum: ehrliche Antwort, nichts gesendet, nichts erfunden', !r.ok && /keine Trainingstage/.test(r.text) && t.sent.length === 0 && t.mails.length === 0, JSON.stringify(r));

  t = stubs({ kind: 'membership' });
  r = await WD.deliver(t.o);
  ok('20. Mitgliedschaftsbestätigung per WhatsApp', r.channel === 'whatsapp' && t.sent[0].d.filename === 'mitgliedschaftsbestaetigung.pdf' && /Mitglied seit 01\.03\.2024/.test(t.sent[0].d.caption), JSON.stringify(r));

  t = stubs({ kind: 'membership', mail: true });
  r = await WD.deliver(t.o);
  ok('21. „per Mail“ bleibt: Mail mit PDF an die hinterlegte Adresse, nichts per WhatsApp, Adresse im Chat maskiert', r.channel === 'mail' && t.sent.length === 0 && t.mails.length === 1 && t.mails[0].to === member.email && t.mails[0].attachments[0].filename === 'mitgliedschaftsbestaetigung.pdf' && !/mia\.muster/.test(r.text) && /m\*\*\*@/.test(r.text), JSON.stringify(r));

  t = stubs({ kind: 'membership', Win: { state: async () => 'closed' } });
  r = await WD.deliver(t.o);
  ok('22. 24-h-Fenster zu: kein WhatsApp-Dokument, Mail-Rückfall', r.channel === 'mail' && r.why === 'fenster_zu' && t.sent.length === 0 && t.mails.length === 1, JSON.stringify(r));

  t = stubs({ kind: 'membership', WA: { sendDocument: async () => ({ ok: false, error: 'boom' }) } });
  r = await WD.deliver(t.o);
  ok('23. WhatsApp-Fehler: Mail-Rückfall', r.channel === 'mail' && r.why === 'wa_fehler' && /nicht geklappt/.test(r.text), JSON.stringify(r));

  t = stubs({ kind: 'membership', WA: { sendDocument: async () => ({ ok: false, error: 'boom' }) }, M: { getMember: async () => Object.assign({}, member, { email: '' }), getContract: async () => contractData } });
  r = await WD.deliver(t.o);
  ok('24. WhatsApp-Fehler UND keine Mail-Adresse: höfliche Absage mit Hinweis ans Team, nichts verschwindet still', !r.ok && /Team/.test(r.text), JSON.stringify(r));

  const contractM = { getMember: async () => member, getContract: async () => contractData, ml: async () => ({ json: [{ id: 1, startDate: '2024-03-01', contractStatus: 'ACTIVE', signedDocumentUrl: 'https://ml.example.invalid/v.pdf', rateName: 'Flex' }] }) };
  const pdfFetch = async () => ({ ok: true, headers: { get: () => 'application/pdf' }, arrayBuffer: async () => Buffer.alloc(500, 7) });
  t = stubs({ kind: 'contract', verified: false, M: contractM, fetch: pdfFetch });
  r = await WD.deliver(t.o);
  ok('25. Vertragskopie ohne Link-Bestätigung: NIE in den Chat, nur Mail an die hinterlegte Adresse', r.channel === 'mail' && r.why === 'nicht_bestaetigt' && t.sent.length === 0 && t.mails.length === 1 && /Datenschutz/.test(r.text), JSON.stringify(r));
  t = stubs({ kind: 'contract', verified: true, M: contractM, fetch: pdfFetch });
  r = await WD.deliver(t.o);
  ok('26. Vertragskopie nach Link-Bestätigung: als WhatsApp-Dokument', r.channel === 'whatsapp' && t.sent[0].d.filename === 'Vertrag-4711.pdf', JSON.stringify(r));

  process.env.WA_DOC_STRICT = '1';
  t = stubs({ kind: 'membership', verified: false }); r = await WD.deliver(t.o);
  ok('27. WA_DOC_STRICT=1: auch Bestätigungen nur nach Link-Bestätigung (sonst Mail)', r.channel === 'mail' && t.sent.length === 0, JSON.stringify(r));
  delete process.env.WA_DOC_STRICT;
  process.env.WA_DOC = '0';
  t = stubs({ kind: 'membership' }); r = await WD.deliver(t.o);
  ok('28. WA_DOC=0: WhatsApp-Weg aus, alles per Mail wie früher', r.channel === 'mail' && t.sent.length === 0 && WD.enabled() === false, JSON.stringify(r));
  delete process.env.WA_DOC;

  // ── Twilio-Versand ──
  const WA = require('../lib/whatsapp');
  let call = null; const realFetch = global.fetch;
  global.fetch = async (url, init) => { call = { url: url, init: init }; return { ok: true, status: 201, text: async () => JSON.stringify({ sid: 'SMabc' }) }; };
  const sres = await WA.sendDocument('0151 000 0000', { url: 'https://mitglieder.example.invalid/api/wa-doc?t=' + 'a'.repeat(43), filename: 'x.pdf', caption: 'Hallo' });
  global.fetch = realFetch;
  const qs = call && new URLSearchParams(call.init.body);
  ok('29. Twilio: MediaUrl + Beschriftung, Ziel whatsapp:+49…', sres.ok && sres.id === 'SMabc' && /Messages\.json/.test(call.url) && qs.get('MediaUrl').indexOf('https://mitglieder.example.invalid/api/wa-doc?t=') === 0 && qs.get('Body') === 'Hallo' && qs.get('To') === 'whatsapp:+491510000000', JSON.stringify(call));
  ok('30. Nur https-Adressen werden als Medium angenommen', (await WA.sendDocument('49151000000', { url: 'http://x/y.pdf' })).error === 'bad_media' && (await WA.sendDocument('49151000000', {})).error === 'bad_media');

  // ── Endpunkt api/wa-doc ──
  const handler = require('../api/wa-doc');
  const mk = (method, query) => { const res = { h: {}, statusCode: 0, body: null, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } }; return { req: { method: method, url: '/api/wa-doc' + query, headers: { 'x-forwarded-for': '1.2.3.4' } }, res: res }; };
  const ln2 = await WD.issueLink({ pdf: pdf, kind: 'attendance', filename: 'teilnahmebestaetigung.pdf' });
  let c = mk('GET', '?t=' + ln2.token); await handler(c.req, c.res);
  ok('31. Endpunkt: 200 application/pdf, Dateiname, no-store', c.res.statusCode === 200 && c.res.h['Content-Type'] === 'application/pdf' && /teilnahmebestaetigung\.pdf/.test(c.res.h['Content-Disposition']) && /no-store/.test(c.res.h['Cache-Control']) && Buffer.compare(c.res.body, pdf) === 0, JSON.stringify(c.res.h));
  c = mk('GET', '?t=' + ln2.token); await handler(c.req, c.res);
  ok('32. Endpunkt: zweiter Abruf 404 (einmalig), ohne Details', c.res.statusCode === 404 && c.res.body === JSON.stringify({ ok: false }));
  c = mk('GET', '?t=kaputt'); await handler(c.req, c.res);
  ok('33. Endpunkt: ungültiger Token 404', c.res.statusCode === 404);
  c = mk('POST', '?t=' + 'a'.repeat(43)); await handler(c.req, c.res);
  ok('34. Endpunkt: POST = 405', c.res.statusCode === 405);

  console.log(pass ? 'WA-DOKUMENTE PASS' : 'WA-DOKUMENTE FAIL');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.log('FAIL crash ' + (e && e.stack)); process.exit(1); });
