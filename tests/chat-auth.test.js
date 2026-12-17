'use strict';
// A-0395 Teil 2: Mitglieds-Anmeldung im Website-Chat (lib/chatAuth, api/chat-auth) – Code per WhatsApp, 7 Tage gemerkt,
// frisch 24 h für die Vertragskopie, Dokument-Link (10 Min), angemeldeter Einmal-Link (30 Min). Alles mit Stubs, kein Netz.
process.env.PUBLIC_BASE_URL = 'https://mitglieder.example.invalid';
process.env.CHAT_AUTH_SECRET = 'test-secret';
delete process.env.CHAT_AUTH_MODE;
const crypto = require('crypto');
const KV = require('../lib/finn/kv');
const WD = require('../lib/waDoc');
const Auth = require('../lib/chatAuth');
const RealM = require('../lib/members');

const DOB = '1990-05-17';
const mia = { id: '1001', firstName: 'Mia', lastName: 'Muster', customerNumber: '4711', dateOfBirth: DOB, phonePrivate: '+49 151 0000000', email: 'mia@example.invalid' };
const sent = []; const links = [];
function stubs(over) {
  return Object.assign({
    KV: KV, WD: WD, now: Date.parse('2026-12-17T12:00:00Z'),
    M: {
      hasStore: true, isoDate: RealM.isoDate,
      findByNumberDob: async (n, d) => (String(n).replace(/^M-?/, '') === '4711' && d === DOB ? mia : null),
      findAllByPhone: async (p) => (String(p).replace(/\D/g, '').endsWith('1510000000') ? [mia] : []),
      getMember: async () => mia,
      getContract: async () => ({ startDate: '01.03.2024', endDate: '28.02.2027', active: true, rateName: 'Fit-Inn Flex' }),
      mlinkSave: async (t, obj, ttl) => { links.push({ t: t, obj: obj, ttl: ttl }); },
      ml: async () => ({ json: [] }),
    },
    WA: { hasWaLogin: true, sendLoginTemplate: async (to, code) => { sent.push({ to: to, code: code }); return { ok: true, id: 'SMx' }; } },
  }, over || {});
}

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const base = stubs();
  const login = async (o, who) => {
    const s1 = await Auth.startLogin(Object.assign({}, o, who || { number: 'M-4711', dob: '17.05.1990', clientKey: 'c1' }));
    return { s1: s1, code: sent.length ? sent[sent.length - 1].code : null };
  };

  // ── Variante A ──
  const r = await login(base);
  ok('1. Start: Schritt „code“, Code an die HINTERLEGTE Nummer (nicht an eine eingegebene)', r.s1.ok && r.s1.step === 'code' && sent.length === 1 && sent[0].to === mia.phonePrivate && /^\d{6}$/.test(sent[0].code), JSON.stringify(r.s1));
  ok('2. Antwort verrät keine Nummer und keinen Namen', !/0000|Mia|Muster/.test(JSON.stringify(r.s1)));
  const bad = await Auth.verifyCode(Object.assign({}, base, { challenge: r.s1.challenge, code: '000000', clientKey: 'c1' }));
  ok('3. falscher Code: abgelehnt, Zähler läuft', !bad.ok && /Noch 4 Versuche/.test(bad.text), JSON.stringify(bad));
  const v = await Auth.verifyCode(Object.assign({}, base, { challenge: r.s1.challenge, code: r.code, clientKey: 'c1' }));
  ok('4. richtiger Code: Sitzung mit Token, Vorname, 7 Tage, Stufe „code“', v.ok && /^[A-Za-z0-9_-]{43}$/.test(v.token) && v.firstName === 'Mia' && v.level === 'code' && v.expiresAt - base.now === 7 * 86400000, JSON.stringify(v));
  ok('5. Token enthält keine Mitgliedsdaten (nur Zufallswert)', !/4711|1001|Mia|Muster|1990/.test(v.token));
  const again = await Auth.verifyCode(Object.assign({}, base, { challenge: r.s1.challenge, code: r.code, clientKey: 'c1' }));
  ok('6. Code ist einmalig', !again.ok);
  const st = await Auth.getSession(Object.assign({}, base, { token: v.token }));
  ok('7. Sitzung gemerkt: frisch direkt nach dem Code', st.ok && st.fresh && st.memberId === '1001', JSON.stringify(st));
  const st8 = await Auth.getSession(Object.assign({}, base, { token: v.token, now: base.now + 6 * 86400000 }));
  const vx = await login(base, { phone: '0151 0000000', dob: '1990-05-17', clientKey: 'cx' });
  const vxs = await Auth.verifyCode(Object.assign({}, base, { challenge: vx.s1.challenge, code: vx.code, clientKey: 'cx' }));
  const st9 = await Auth.getSession(Object.assign({}, base, { token: vxs.token, now: base.now + 7 * 86400000 + 1000 }));
  ok('8. nach 6 Tagen noch angemeldet, aber nicht mehr frisch', st8.ok && !st8.fresh, JSON.stringify(st8));
  ok('9. nach 7 Tagen abgelaufen (fest, nicht gleitend)', !st9.ok);

  // unbekannt / falsches Datum: gleiche Antwortform, nie einlösbar
  const n0 = sent.length;
  const u1 = await Auth.startLogin(Object.assign({}, base, { number: '9999', dob: '17.05.1990', clientKey: 'c2' }));
  const u2 = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: '18.05.1990', clientKey: 'c3' }));
  ok('10. unbekannte Nummer / falsches Datum: gleiche Antwort wie bei Treffer, kein Versand', u1.ok && u1.step === 'code' && u2.ok && u2.step === 'code' && u1.text === r.s1.text && sent.length === n0);
  const uv = await Auth.verifyCode(Object.assign({}, base, { challenge: u1.challenge, code: '123456', clientKey: 'c2' }));
  ok('11. Attrappen-Challenge nie einlösbar', !uv.ok && uv.error === 'code');
  const gm = await Auth.startLogin(Object.assign({}, base, { number: 'abc', dob: '17.05.1990', clientKey: 'c4' }));
  ok('12. ungültige Eingaben werden abgewiesen', !gm.ok && gm.error === 'angaben');

  const ph = await login(base, { phone: '0151 0000000', dob: '1990-05-17', clientKey: 'c5' });
  ok('13. Anmeldung mit Handynummer + Geburtsdatum schickt Code an die hinterlegte Nummer', ph.s1.ok && sent[sent.length - 1].to === mia.phonePrivate);

  const f1 = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: DOB, clientKey: 'c6' }));
  const richtig = sent[sent.length - 1].code;
  let last; for (let i = 0; i < 6; i++) last = await Auth.verifyCode(Object.assign({}, base, { challenge: f1.challenge, code: '11111' + i, clientKey: 'c6' }));
  const rightAfter = await Auth.verifyCode(Object.assign({}, base, { challenge: f1.challenge, code: richtig, clientKey: 'c6' }));
  ok('14. nach 5 Fehlversuchen ist der Code gesperrt (auch der richtige)', !last.ok && !rightAfter.ok, JSON.stringify(rightAfter));

  let lim; for (let i = 0; i < 7; i++) lim = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: DOB, clientKey: 'k' + i }));
  ok('15. Begrenzung je Mitgliedsnummer (5 Versuche / 30 Min)', !lim.ok && lim.error === 'zu_viele', JSON.stringify(lim));

  // ── Dokumente ──
  const tok = v.token;
  const d1 = await Auth.document(Object.assign({}, base, { token: tok, kind: 'membership' }));
  ok('16. Mitgliedschaftsbestätigung: Download-Link (10 Min), Dateiname generisch, keine Personendaten in der URL', d1.ok && /^https:\/\/mitglieder\.example\.invalid\/api\/wa-doc\?t=[A-Za-z0-9_-]{43}$/.test(d1.url) && d1.filename === 'mitgliedschaftsbestaetigung.pdf' && Math.abs(d1.expiresAt - Date.now() - 600000) < 5000, JSON.stringify(d1));
  const t1 = new URL(d1.url).searchParams.get('t');
  const a1 = await WD.redeem(t1, { KV: KV }); const a2 = await WD.redeem(t1, { KV: KV });
  ok('17. Chat-Link im Fenster mehrfach abrufbar (Browser-PDF-Ansicht), PDF gültig', a1.ok && a2.ok && a1.pdf.slice(0, 5).toString() === '%PDF-');
  const wa = await WD.issueLink({ pdf: Buffer.from('%PDF-1.4 x'), kind: 'membership', filename: 'a.pdf', KV: KV });
  const w1 = await WD.redeem(wa.token, { KV: KV }); const w2 = await WD.redeem(wa.token, { KV: KV });
  ok('18. WhatsApp-Link bleibt Einmal-Link (unverändert)', w1.ok && !w2.ok);
  const later = base.now + 2 * 86400000;
  const dc = await Auth.document(Object.assign({}, base, { token: tok, kind: 'contract', now: later }));
  ok('19. Vertragskopie nach 2 Tagen: „frischen Code nötig“ statt Dokument', !dc.ok && dc.needFresh === true, JSON.stringify(dc));
  const rn = await Auth.startRenew(Object.assign({}, base, { token: tok, now: later }));
  ok('20. Erneuern schickt einen neuen Code an die hinterlegte Nummer', rn.ok && rn.step === 'code' && sent[sent.length - 1].to === mia.phonePrivate, JSON.stringify(rn));
  const rv = await Auth.verifyCode(Object.assign({}, base, { challenge: rn.challenge, code: sent[sent.length - 1].code, clientKey: 'c1', now: later }));
  const st2 = await Auth.getSession(Object.assign({}, base, { token: tok, now: later }));
  ok('21. nach dem Erneuern: dieselbe Sitzung ist wieder frisch', rv.ok && rv.erneuert && st2.ok && st2.fresh, JSON.stringify([rv, st2]));
  ok('22. unbekannte Dokumentart abgelehnt', !(await Auth.document(Object.assign({}, base, { token: tok, kind: 'rechnung' }))).ok);
  ok('23. ohne Sitzung kein Dokument', !(await Auth.document(Object.assign({}, base, { token: 'x'.repeat(43), kind: 'membership' }))).ok);

  // ── angemeldeter Link ──
  links.length = 0;
  const pl = await Auth.personalLink(Object.assign({}, base, { token: tok, screen: 'contract' }));
  ok('24. Angemeldeter Link: nur Zufallswert in der URL, Ziel-Tab erlaubt', pl.ok && /^https:\/\/mitglieder\.example\.invalid\/\?mlt=[a-f0-9]{48}&go=contract$/.test(pl.url) && !/1001|4711|Mia/.test(pl.url), JSON.stringify(pl));
  ok('25. Link: 30 Min, einmalig (nicht „reusable“), an Mitglied 1001 gebunden', links.length === 1 && links[0].ttl === 1800 && links[0].obj.id === '1001' && !links[0].obj.reusable && links[0].obj.exp - base.now === 1800000, JSON.stringify(links));
  const pl2 = await Auth.personalLink(Object.assign({}, base, { token: tok, screen: 'http://böse' }));
  ok('26. unbekanntes Ziel fällt auf Startseite zurück (keine Umleitung)', pl2.ok && !/go=/.test(pl2.url));

  await Auth.logout(Object.assign({}, base, { token: tok }));
  ok('27. Abmelden widerruft serverseitig', !(await Auth.getSession(Object.assign({}, base, { token: tok }))).ok && !(await Auth.personalLink(Object.assign({}, base, { token: tok }))).ok);

  // ── Variante B ──
  process.env.CHAT_AUTH_MODE = 'b';
  const sentB = sent.length;
  const b1 = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: '17.05.1990', clientKey: 'b1' }));
  ok('28. B: richtige Nummer + Datum -> Sitzung ohne Code (Stufe „wissen“), kein WhatsApp-Versand', b1.ok && b1.step === 'fertig' && b1.level === 'wissen' && sent.length === sentB, JSON.stringify(b1));
  const bm = await Auth.document(Object.assign({}, base, { token: b1.token, kind: 'membership' }));
  const bc = await Auth.document(Object.assign({}, base, { token: b1.token, kind: 'contract' }));
  const bl = await Auth.personalLink(Object.assign({}, base, { token: b1.token }));
  ok('29. B: Bestätigung ja – Vertragskopie und Link in den Mitgliederbereich nein', bm.ok && !bc.ok && bc.error === 'stufe' && !bl.ok && bl.error === 'stufe', JSON.stringify([bc, bl]));
  for (let i = 0; i < 3; i++) await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: '18.05.1990', clientKey: 'bx' + i }));
  const blocked = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: '17.05.1990', clientKey: 'by' }));
  ok('30. B: nach 3 Fehlversuchen 30 Min Sperre – auch mit richtigen Angaben', !blocked.ok && blocked.error === 'gesperrt', JSON.stringify(blocked));
  const bp = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', dob: '17.05.1990', clientKey: 'bz' }));
  ok('31. B: Handynummer allein reicht nicht', !bp.ok);
  delete process.env.CHAT_AUTH_MODE;

  // ── WhatsApp ──
  const t0 = Date.parse('2026-12-17T12:00:00Z');
  ok('32. WhatsApp: Bestätigung < 24 h frisch, älter nicht, ohne nie', Auth.waFresh({ verifiedAt: t0 - 3600e3 }, t0) && !Auth.waFresh({ verifiedAt: t0 - 25 * 3600e3 }, t0) && !Auth.waFresh(null, t0));
  const wl = await Auth.memberLinkOnce('1001', 'checkins', base);
  ok('33. WhatsApp-Einmal-Link nutzt dieselbe Logik (30 Min, einmalig)', wl && /mlt=[a-f0-9]{48}&go=checkins$/.test(wl.url) && links[links.length - 1].ttl === 1800 && !links[links.length - 1].obj.reusable);

  ok('33b. WhatsApp: „Link zum Mitgliederbereich“ wird erkannt, Info-Fragen nicht', ['Schick mir den Link zum Mitgliederbereich', 'Kannst du mir einen Anmelde-Link schicken?', 'Mitgliederbereich öffnen'].every(Auth.waLinkWant) && !['Wann ist offen?', 'Was kostet das?', 'Ich möchte kündigen'].some(Auth.waLinkWant));

  // ── Endpunkt ──
  const H = require('../api/chat-auth');
  const call = (method, body, hdr) => new Promise((resolve) => {
    const { EventEmitter } = require('events'); const req = new EventEmitter(); req.method = method; req.headers = hdr || {};
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ code: this.statusCode, body: JSON.parse(b) }); } };
    Promise.resolve(H(req, res)); setImmediate(() => { if (body != null) req.emit('data', body); req.emit('end'); });
  });
  const sign = (b, zeit, sec) => ({ 'x-lena-zeit': String(zeit), 'x-lena-signatur': crypto.createHmac('sha256', sec || 'test-secret').update(zeit + '.' + b).digest('hex') });
  const body = JSON.stringify({ aktion: 'status', token: 'y'.repeat(43) });
  const e1 = await call('POST', body, sign(body, Date.now()));
  const e2 = await call('POST', body, sign(body, Date.now(), 'falsch'));
  const e3 = await call('POST', body, sign(body, Date.now() - 600000));
  const e4 = await call('GET', null, {});
  ok('34. Endpunkt: richtige Signatur -> 200; falsch/alt -> 403; GET -> 405', e1.code === 200 && e1.body.ok === false && e2.code === 403 && e3.code === 403 && e4.code === 405, JSON.stringify([e1.code, e2.code, e3.code, e4.code]));
  delete process.env.CHAT_AUTH_SECRET;
  const e5 = await call('POST', body, sign(body, Date.now()));
  ok('35. ohne CHAT_AUTH_SECRET: Endpunkt aus (503)', e5.code === 503);

  console.log(pass ? '\nALLE OK' : '\nFEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
