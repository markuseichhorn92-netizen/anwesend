'use strict';
// A-0395 Teil 2: Mitglieds-Anmeldung im Website-Chat (lib/chatAuth, api/chat-auth) – Code per WhatsApp, 7 Tage gemerkt,
// E-Mail- oder Nummer-Weg (Markus 17.12. 22:59), frisch 24 h für die Vertragskopie, Dokument-Link (10 Min), angemeldeter Einmal-Link (30 Min). Alles mit Stubs, kein Netz.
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
const ben = { id: '1002', firstName: 'Ben', lastName: 'Beispiel', customerNumber: '4712', dateOfBirth: DOB, email: 'ben@example.invalid' };          // nur E-Mail
const cem = { id: '1003', firstName: 'Cem', lastName: 'Code', customerNumber: '4713', dateOfBirth: DOB, phonePrivate: '+49 160 3333333' };      // nur Nummer
const dop1 = { id: '1004', firstName: 'Dora', dateOfBirth: DOB, email: 'familie@example.invalid' };
const dop2 = { id: '1005', firstName: 'Dirk', dateOfBirth: DOB, email: 'familie@example.invalid' };                                         // gleiche Adresse + gleiches Datum
const PEOPLE = [mia, ben, cem, dop1, dop2];
const sent = []; const links = []; const mails = [];
function stubs(over) {
  return Object.assign({
    KV: KV, WD: WD, now: Date.parse('2026-12-17T12:00:00Z'),
    M: {
      hasStore: true, isoDate: RealM.isoDate,
      findByNumberDob: async (n, d) => (String(n).replace(/^M-?/, '') === '4711' && d === DOB ? mia : null),
      findAllByPhone: async (p) => { const d = String(p).replace(/\D/g, ''); return d.endsWith('1510000000') ? [mia] : d.endsWith('1603333333') ? [cem] : []; },
      findAllByEmailDob: async (e, d) => PEOPLE.filter((c) => c.email && c.email === String(e).toLowerCase() && c.dateOfBirth === d),
      getMember: async (id) => PEOPLE.find((c) => c.id === String(id)) || mia,
      getContract: async () => ({ startDate: '01.03.2024', endDate: '28.02.2027', active: true, rateName: 'Fit-Inn Flex' }),
      mlinkSave: async (t, obj, ttl) => { links.push({ t: t, obj: obj, ttl: ttl }); },
      ml: async () => ({ json: [] }),
    },
    WA: { hasWaLogin: true, sendLoginTemplate: async (to, code) => { sent.push({ to: to, code: code }); return { ok: true, id: 'SMx' }; } },
    Mail: { hasMail: true, sendMailRaw: async (m) => { const code = (/(\d{6})/.exec(m.subject) || [])[1]; mails.push({ to: m.to, code: code, subject: m.subject, html: m.html }); sent.push({ to: m.to, code: code, mail: true }); return { ok: true }; } },
  }, over || {});
}

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const base = stubs();
  const frei = async () => { for (const c of PEOPLE) await KV.del('chatauth:to:' + c.id); };   // Begrenzung je Mitglied zwischen den Fällen zurücksetzen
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

  await frei();
  const f1 = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: DOB, clientKey: 'c6' }));
  const richtig = sent[sent.length - 1].code;
  let last; for (let i = 0; i < 6; i++) last = await Auth.verifyCode(Object.assign({}, base, { challenge: f1.challenge, code: '11111' + i, clientKey: 'c6' }));
  const rightAfter = await Auth.verifyCode(Object.assign({}, base, { challenge: f1.challenge, code: richtig, clientKey: 'c6' }));
  ok('14. nach 5 Fehlversuchen ist der Code gesperrt (auch der richtige)', !last.ok && !rightAfter.ok, JSON.stringify(rightAfter));

  await frei();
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
  await frei();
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

  // ── E-Mail oder Nummer (Markus 17.12. 22:59) ──
  await frei();
  const m0 = mails.length, w0 = sent.filter((x) => !x.mail).length;
  const em1 = await Auth.startLogin(Object.assign({}, base, { email: ' Ben@Example.invalid ', dob: '17.05.1990', clientKey: 'e1' }));
  const benCode = mails.length > m0 ? mails[mails.length - 1].code : null;
  ok('28. E-Mail-Weg: Geburtsdatum + E-Mail -> Code per Mail an die HINTERLEGTE Adresse, kein WhatsApp', em1.ok && em1.step === 'code' && em1.kanal === 'email' && mails.length === m0 + 1 && mails[m0].to === ben.email && /^\d{6}$/.test(benCode) && sent.filter((x) => !x.mail).length === w0, JSON.stringify(em1));
  ok('29. Code-Mail im Fit-Inn-Look, Code im Betreff, keine Personendaten außer Vorname', /Fit-Inn/.test(mails[m0].html) && /Dein Code für den Fit-Inn-Chat: \d{6}/.test(mails[m0].subject) && !/Beispiel|4712|1990/.test(mails[m0].html));
  const ev = await Auth.verifyCode(Object.assign({}, base, { challenge: em1.challenge, code: benCode, clientKey: 'e1' }));
  const es = await Auth.getSession(Object.assign({}, base, { token: ev.token }));
  ok('30. E-Mail-Code einlösen -> 7 Tage angemeldet, Weg „email“ gemerkt (Erneuern geht wieder per Mail)', ev.ok && ev.firstName === 'Ben' && es.ok && es.kanal === 'email' && es.fresh, JSON.stringify([ev, es]));
  const er = await Auth.startRenew(Object.assign({}, base, { token: ev.token }));
  ok('31. Erneuern bei E-Mail-Anmeldung: neuer Code per Mail an die hinterlegte Adresse', er.ok && er.kanal === 'email' && mails[mails.length - 1].to === ben.email, JSON.stringify(er));

  await frei();
  const n1 = await Auth.startLogin(Object.assign({}, base, { phone: '+49 160 3333333', dob: '17.05.1990', clientKey: 'n1' }));
  ok('32. Nummer-Weg: Geburtsdatum + Handynummer -> Code per WhatsApp an die hinterlegte Nummer', n1.ok && n1.kanal === 'whatsapp' && sent[sent.length - 1].to === cem.phonePrivate && !sent[sent.length - 1].mail, JSON.stringify(n1));
  const n2 = await Auth.startLogin(Object.assign({}, base, { phone: '0160 3333333', dob: '17.05.1990', kanal: 'email', clientKey: 'n2' }));
  ok('33. nur Nummer hinterlegt, aber E-Mail gewählt -> Code trotzdem per WhatsApp (an die hinterlegte Nummer)', n2.ok && sent[sent.length - 1].to === cem.phonePrivate && !sent[sent.length - 1].mail);
  const n3 = await Auth.startLogin(Object.assign({}, base, { email: 'ben@example.invalid', dob: '17.05.1990', kanal: 'whatsapp', clientKey: 'n3' }));
  ok('34. nur E-Mail hinterlegt, aber WhatsApp gewählt -> Code per Mail an die hinterlegte Adresse', n3.ok && sent[sent.length - 1].mail && sent[sent.length - 1].to === ben.email);

  await frei();
  const b1 = await Auth.startLogin(Object.assign({}, base, { email: 'mia@example.invalid', dob: '17.05.1990', clientKey: 'b1' }));
  ok('35. beides hinterlegt, E-Mail eingegeben (ohne Wahl) -> per Mail', b1.ok && sent[sent.length - 1].mail && sent[sent.length - 1].to === mia.email);
  const b2 = await Auth.startLogin(Object.assign({}, base, { email: 'mia@example.invalid', dob: '17.05.1990', kanal: 'whatsapp', clientKey: 'b2' }));
  ok('36. beides hinterlegt, WhatsApp gewählt -> gewählter Weg gilt (WhatsApp an hinterlegte Nummer)', b2.ok && !sent[sent.length - 1].mail && sent[sent.length - 1].to === mia.phonePrivate);
  const b3 = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', dob: '17.05.1990', kanal: 'email', clientKey: 'b3' }));
  ok('37. beides hinterlegt, Nummer eingegeben + E-Mail gewählt -> Mail an die HINTERLEGTE Adresse', b3.ok && sent[sent.length - 1].mail && sent[sent.length - 1].to === mia.email);

  await frei();
  const k0 = sent.length;
  const k1 = await Auth.startLogin(Object.assign({}, base, { email: 'fremd@example.invalid', dob: '17.05.1990', clientKey: 'k1' }));
  const k2 = await Auth.startLogin(Object.assign({}, base, { email: 'ben@example.invalid', dob: '18.05.1990', clientKey: 'k2' }));
  const k3 = await Auth.startLogin(Object.assign({}, base, { phone: '0170 9999999', dob: '17.05.1990', clientKey: 'k3' }));
  ok('38. keins passend (fremde Adresse / falsches Datum / fremde Nummer): gleiche Antwort wie bei Treffer, nichts versendet', k1.ok && k2.ok && k3.ok && k1.text === em1.text && k3.text === n1.text && k1.kanal === 'email' && k3.kanal === 'whatsapp' && sent.length === k0, JSON.stringify([k1, k3]));
  const kv = await Auth.verifyCode(Object.assign({}, base, { challenge: k1.challenge, code: '123456', clientKey: 'k1' }));
  ok('39. keins passend: Challenge nie einlösbar', !kv.ok && kv.error === 'code');
  const d1x = await Auth.startLogin(Object.assign({}, base, { email: 'familie@example.invalid', dob: '17.05.1990', clientKey: 'd1' }));
  ok('40. mehrere Treffer (gleiche Adresse + gleiches Datum): kein Code, gleiche Antwort – nicht raten', d1x.ok && d1x.text === em1.text && sent.length === k0, JSON.stringify(d1x));
  const bad1 = await Auth.startLogin(Object.assign({}, base, { email: 'kein-at-zeichen', dob: '17.05.1990', clientKey: 'x1' }));
  const bad2 = await Auth.startLogin(Object.assign({}, base, { email: 'ben@example.invalid', dob: '', clientKey: 'x2' }));
  ok('41. ungültige E-Mail / fehlendes Geburtsdatum abgewiesen', !bad1.ok && bad1.error === 'angaben' && !bad2.ok);

  await frei();
  for (const k of ['p01510000000', 'e' + crypto.createHash('sha256').update('mia@example.invalid').digest('hex').slice(0, 32), 'n4711']) await KV.del('chatauth:id:' + k);   // Eingabe-Begrenzung aus früheren Fällen
  const t0n = sent.length;
  for (let i = 0; i < 5; i++) await Auth.startLogin(Object.assign({}, base, { email: i % 2 ? 'mia@example.invalid' : undefined, phone: i % 2 ? undefined : '0151 0000000', dob: DOB, clientKey: 'z' + i }));
  const z6 = await Auth.startLogin(Object.assign({}, base, { number: '4711', dob: DOB, clientKey: 'z9' }));
  ok('42. Begrenzung je hinterlegter Adresse/Nummer: nach 5 Codes in 30 Min kein weiterer Versand (Antwort bleibt gleich)', sent.length === t0n + 5 && z6.ok && z6.step === 'code', String(sent.length - t0n));
  let ipl; for (let i = 0; i < 11; i++) ipl = await Auth.startLogin(Object.assign({}, base, { email: 'x' + i + '@example.invalid', dob: DOB, clientKey: 'gleicherBesucher' }));
  ok('43. Begrenzung je Besucher (10 Starts / 10 Min)', !ipl.ok && ipl.error === 'zu_viele');
  await frei();

  // ── WhatsApp ──
  const t0 = Date.parse('2026-12-17T12:00:00Z');
  ok('44. WhatsApp: Bestätigung < 24 h frisch, älter nicht, ohne nie', Auth.waFresh({ verifiedAt: t0 - 3600e3 }, t0) && !Auth.waFresh({ verifiedAt: t0 - 25 * 3600e3 }, t0) && !Auth.waFresh(null, t0));
  const wl = await Auth.memberLinkOnce('1001', 'checkins', base);
  ok('45. WhatsApp-Einmal-Link nutzt dieselbe Logik (30 Min, einmalig)', wl && /mlt=[a-f0-9]{48}&go=checkins$/.test(wl.url) && links[links.length - 1].ttl === 1800 && !links[links.length - 1].obj.reusable);

  ok('45b. WhatsApp: „Link zum Mitgliederbereich“ wird erkannt, Info-Fragen nicht', ['Schick mir den Link zum Mitgliederbereich', 'Kannst du mir einen Anmelde-Link schicken?', 'Mitgliederbereich öffnen'].every(Auth.waLinkWant) && !['Wann ist offen?', 'Was kostet das?', 'Ich möchte kündigen'].some(Auth.waLinkWant));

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
  ok('46. Endpunkt: richtige Signatur -> 200; falsch/alt -> 403; GET -> 405', e1.code === 200 && e1.body.ok === false && e2.code === 403 && e3.code === 403 && e4.code === 405, JSON.stringify([e1.code, e2.code, e3.code, e4.code]));
  const sb = JSON.stringify({ aktion: 'start', email: 'ben@example.invalid', geburtsdatum: '17.05.1990', kanal: 'email', clientKey: 'ep' });
  const e6 = await call('POST', sb, sign(sb, Date.now()));
  ok('46b. Endpunkt nimmt E-Mail + Wahl des Weges an (gleiche Antwortform)', e6.code === 200 && e6.body.step === 'code' && e6.body.kanal === 'email', JSON.stringify(e6));
  delete process.env.CHAT_AUTH_SECRET;
  const e5 = await call('POST', body, sign(body, Date.now()));
  ok('47. ohne CHAT_AUTH_SECRET: Endpunkt aus (503)', e5.code === 503);

  console.log(pass ? '\nALLE OK' : '\nFEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
