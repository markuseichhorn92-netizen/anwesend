'use strict';
// A-0449: Anmeldung im Website-Chat NUR mit Handynummer (Markus 18.12.) – Code per WhatsApp an GENAU die eingegebene Nummer,
// nur wenn sie in Magicline zu einem Mitglied passt; mehrere Mitglieder an einer Nummer -> Auswahl nach richtigem Code.
// Alles mit Stubs, kein Netz, kein Versand.
process.env.PUBLIC_BASE_URL = 'https://mitglieder.example.invalid';
process.env.CHAT_AUTH_SECRET = 'test-secret';
const crypto = require('crypto');
const KV = require('../lib/finn/kv');
const Auth = require('../lib/chatAuth');
const RealM = require('../lib/members');

// Mia: Nummer privat, eine ANDERE Nummer mobil (Code darf nur an die eingegebene gehen)
const mia = { id: '2001', firstName: 'Mia', lastName: 'Muster', dateOfBirth: '1990-05-17', phonePrivate: '+49 151 0000000', phoneMobile: '+49 171 9999999', email: 'mia@example.invalid' };
// Familie an einer Nummer: zwei „Max“ (verschiedene Jahrgänge) + Lena
const max1 = { id: '2002', firstName: 'Max', lastName: 'Muster', dateOfBirth: '1985-02-01', phonePrivate: '0170 1111111' };
const max2 = { id: '2003', firstName: 'Max', lastName: 'Muster', dateOfBirth: '2012-08-09', phonePrivate: '0170 1111111' };
const lena = { id: '2004', firstName: 'Lena', lastName: 'Muster', dateOfBirth: '1987-11-30', phonePrivate: '0170 1111111' };
// Zwillinge: gleicher Vorname + gleicher Jahrgang
const tw1 = { id: '2005', firstName: 'Tom', lastName: 'Alpha', dateOfBirth: '2010-01-01', phonePrivate: '0160 2222222' };
const tw2 = { id: '2006', firstName: 'Tom', lastName: 'Beta', dateOfBirth: '2010-01-01', phonePrivate: '0160 2222222' };
const PEOPLE = [mia, max1, max2, lena, tw1, tw2];
const digits = (s) => { let d = String(s).replace(/\D/g, ''); if (d.indexOf('00') === 0) d = d.slice(2); else if (d[0] === '0') d = '49' + d.slice(1); return d; };
const sent = []; const calls = [];
const stubs = (over) => Object.assign({
  KV: KV, now: Date.parse('2026-12-18T12:00:00Z'),
  M: {
    hasStore: true, isoDate: RealM.isoDate,
    findAllByPhone: async (p) => { calls.push(p); const t = digits(p); return PEOPLE.filter((c) => [c.phonePrivate, c.phoneMobile].some((x) => x && digits(x) === t)); },
    findAllByEmailDob: async () => [], findByNumberDob: async () => null,
    getMember: async (id) => PEOPLE.find((c) => c.id === String(id)) || null,
  },
  WA: { hasWaLogin: true, sendLoginTemplate: async (to, code) => { sent.push({ to: to, code: code }); return { ok: true }; } },
  Mail: { hasMail: true, sendMailRaw: async (m) => { sent.push({ to: m.to, mail: true }); return { ok: true }; } },
}, over || {});

async function run() {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };
  const base = stubs();
  const frei = async () => {
    for (const c of PEOPLE) await KV.del('chatauth:to:' + c.id);
    for (const n of ['491510000000', '491701111111', '491602222222', '491709876543', '491719999999']) await KV.del('chatauth:id:h' + n);
  };
  const last = () => sent[sent.length - 1];

  // ── ein Mitglied ──
  await frei();
  const s1 = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', clientKey: 'h1' }));
  ok('1. nur Handynummer (ohne Geburtsdatum): Schritt „code“, Weg WhatsApp', s1.ok && s1.step === 'code' && s1.kanal === 'whatsapp' && /an diese Nummer/.test(s1.text), JSON.stringify(s1));
  ok('2. Code geht an GENAU die eingegebene Nummer (kanonisch 49…), nicht an eine andere hinterlegte', sent.length === 1 && last().to === '491510000000' && /^\d{6}$/.test(last().code), JSON.stringify(sent));
  ok('3. Antwort verrät weder Name noch Treffer', !/Mia|Muster|2001/.test(JSON.stringify(s1)));
  const v1 = await Auth.verifyCode(Object.assign({}, base, { challenge: s1.challenge, code: last().code, clientKey: 'h1' }));
  ok('4. richtiger Code: angemeldet als Mia, Stufe „code“, 7 Tage', v1.ok && v1.token && v1.firstName === 'Mia' && v1.level === 'code' && v1.expiresAt - base.now === 7 * 86400000, JSON.stringify(v1));
  const ss = await Auth.getSession(Object.assign({}, base, { token: v1.token }));
  ok('5. Sitzung: Mitglied 2001, frisch, Weg WhatsApp', ss.ok && ss.memberId === '2001' && ss.fresh && ss.kanal === 'whatsapp', JSON.stringify(ss));
  const later = base.now + 2 * 86400000;
  await frei();
  const rn = await Auth.startRenew(Object.assign({}, base, { token: v1.token, now: later }));
  ok('6. Erneuern nach Handy-Anmeldung: Code wieder an DIESELBE Nummer (nicht an die Mobil-Nummer aus dem Profil)', rn.ok && last().to === '491510000000' && /deine Nummer/.test(rn.text), JSON.stringify([rn, last()]));
  const rv = await Auth.verifyCode(Object.assign({}, base, { challenge: rn.challenge, code: last().code, clientKey: 'h1', now: later }));
  ok('7. Erneuern bestätigt: dieselbe Sitzung wieder frisch', rv.ok && rv.erneuert, JSON.stringify(rv));

  // ── Schreibweisen ──
  await frei();
  for (const f of ['+49 151 0000000', '0049-151-0000000', '(0151) 000 0000']) {
    const n0 = sent.length; await Auth.startLogin(Object.assign({}, base, { phone: f, clientKey: 'f' + f.length }));
    ok('8. Schreibweise „' + f + '“ -> gleiche Nummer', sent.length === n0 + 1 && last().to === '491510000000', JSON.stringify(last()));
    await frei();
  }

  // ── keine Treffer / Unsinn ──
  const n0 = sent.length;
  const u1 = await Auth.startLogin(Object.assign({}, base, { phone: '0170 9876543', clientKey: 'u1' }));
  ok('9. unbekannte Nummer: gleiche Antwort wie bei Treffer, nichts versendet', u1.ok && u1.step === 'code' && u1.text === s1.text && u1.kanal === s1.kanal && sent.length === n0, JSON.stringify(u1));
  const uv = await Auth.verifyCode(Object.assign({}, base, { challenge: u1.challenge, code: '123456', clientKey: 'u1' }));
  ok('10. Attrappen-Challenge nie einlösbar', !uv.ok && uv.error === 'code');
  const g1 = await Auth.startLogin(Object.assign({}, base, { phone: '12345', clientKey: 'g1' }));
  const g2 = await Auth.startLogin(Object.assign({}, base, { phone: '0151 abc 0000', clientKey: 'g2' }));
  ok('11. zu kurz / Buchstaben: abgewiesen (nur Formfehler, keine Auskunft)', !g1.ok && g1.error === 'angaben' && !g2.ok && g2.error === 'angaben');
  const old = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', dob: '18.05.1990', clientKey: 'o1' }));
  ok('12. alter Weg (Nummer + Geburtsdatum) bleibt: falsches Datum -> kein Versand, gleiche Antwortform', old.ok && old.step === 'code' && sent.length === n0 && /hinterlegte Nummer/.test(old.text), JSON.stringify(old));

  // ── mehrere Mitglieder an einer Nummer ──
  await frei();
  const m1 = await Auth.startLogin(Object.assign({}, base, { phone: '0170 1111111', clientKey: 'm1' }));
  ok('13. Familien-Nummer: EIN Code an die Nummer, Antwort unverändert', m1.ok && m1.text === s1.text && last().to === '491701111111', JSON.stringify(m1));
  const famCode = last().code;
  const mw = await Auth.verifyCode(Object.assign({}, base, { challenge: m1.challenge, code: famCode === '000000' ? '111111' : '000000', clientKey: 'm1' }));
  ok('14. falscher Code: keine Auswahl, keine Namen', !mw.ok && !mw.optionen && !/Max|Lena/.test(JSON.stringify(mw)));
  const vz = await Auth.chooseMember(Object.assign({}, base, { challenge: m1.challenge, wahl: 'deadbeef', clientKey: 'm1' }));
  ok('15. „waehlen“ VOR dem richtigen Code geht nicht', !vz.ok && vz.error === 'auswahl');
  const mv = await Auth.verifyCode(Object.assign({}, base, { challenge: m1.challenge, code: famCode, clientKey: 'm1' }));
  const texte = (mv.optionen || []).map((x) => x.text).sort();
  ok('16. richtiger Code: Auswahl statt Sitzung (kein Token)', mv.ok && mv.step === 'auswahl' && !mv.token && mv.challenge === m1.challenge, JSON.stringify(mv));
  ok('17. Auswahl: Vorname, bei gleichem Vornamen + Jahrgang', JSON.stringify(texte) === JSON.stringify(['Lena', 'Max (Jahrgang 1985)', 'Max (Jahrgang 2012)']), JSON.stringify(texte));
  ok('18. Auswahl-Ids sind Zufallswerte, keine Mitgliedsnummern/Nachnamen/Daten', mv.optionen.every((x) => /^[a-f0-9]{8}$/.test(x.wahl)) && !/200[234]|Muster|-02-|-08-/.test(JSON.stringify(mv)));
  const again = await Auth.verifyCode(Object.assign({}, base, { challenge: m1.challenge, code: famCode, clientKey: 'm1' }));
  ok('19. Code danach nicht nochmal einlösbar', !again.ok);
  const kid = mv.optionen.find((x) => x.text === 'Max (Jahrgang 2012)');
  const fremd = await Auth.chooseMember(Object.assign({}, base, { challenge: newCh(), wahl: kid.wahl, clientKey: 'm1' }));
  ok('20. Wahl-Id nur mit der eigenen Challenge gültig', !fremd.ok);
  const wv = await Auth.chooseMember(Object.assign({}, base, { challenge: m1.challenge, wahl: kid.wahl, clientKey: 'm1' }));
  const ws = wv.ok ? await Auth.getSession(Object.assign({}, base, { token: wv.token })) : {};
  ok('21. Wahl -> angemeldet als gewähltes Mitglied (2003), Stufe „code“', wv.ok && wv.firstName === 'Max' && wv.level === 'code' && ws.memberId === '2003' && ws.fresh, JSON.stringify([wv, ws]));
  const w2 = await Auth.chooseMember(Object.assign({}, base, { challenge: m1.challenge, wahl: mv.optionen[0].wahl, clientKey: 'm1' }));
  ok('22. Auswahl ist einmalig (zweite Wahl geht nicht)', !w2.ok);

  await frei();
  const m2 = await Auth.startLogin(Object.assign({}, base, { phone: '0170 1111111', clientKey: 'm2' }));
  const mv2 = await Auth.verifyCode(Object.assign({}, base, { challenge: m2.challenge, code: last().code, clientKey: 'm2' }));
  const spaet = await Auth.chooseMember(Object.assign({}, base, { challenge: m2.challenge, wahl: mv2.optionen[0].wahl, clientKey: 'm2', now: base.now + 301000 }));
  ok('23. Auswahl verfällt nach 5 Minuten', mv2.step === 'auswahl' && !spaet.ok, JSON.stringify(spaet));
  const m3 = await Auth.startLogin(Object.assign({}, base, { phone: '0170 1111111', clientKey: 'm3' }));
  const mv3 = await Auth.verifyCode(Object.assign({}, base, { challenge: m3.challenge, code: last().code, clientKey: 'm3' }));
  const falsch = await Auth.chooseMember(Object.assign({}, base, { challenge: m3.challenge, wahl: '00000000', clientKey: 'm3' }));
  const danach = await Auth.chooseMember(Object.assign({}, base, { challenge: m3.challenge, wahl: mv3.optionen[0].wahl, clientKey: 'm3' }));
  ok('24. unbekannte Wahl verbraucht die Auswahl (kein Durchprobieren)', !falsch.ok && !danach.ok);

  await frei();
  const t1 = await Auth.startLogin(Object.assign({}, base, { phone: '0160 2222222', clientKey: 't1' }));
  const tv = await Auth.verifyCode(Object.assign({}, base, { challenge: t1.challenge, code: last().code, clientKey: 't1' }));
  const tt = (tv.optionen || []).map((x) => x.text).sort();
  ok('25. gleicher Vorname + gleicher Jahrgang: Nachnamen-Initiale trennt', JSON.stringify(tt) === JSON.stringify(['Tom A. (Jahrgang 2010)', 'Tom B. (Jahrgang 2010)']), JSON.stringify(tt));

  // ── Limits ──
  await frei();
  const l0 = sent.length; let lim;
  for (let i = 0; i < 6; i++) lim = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', clientKey: 'L' + i }));
  ok('26. Begrenzung je Nummer: 5 Starts / 30 Min, danach „zu viele“', !lim.ok && lim.error === 'zu_viele' && sent.length === l0 + 5, String(sent.length - l0));
  await frei();
  const p0 = sent.length;
  for (let i = 0; i < 5; i++) await Auth.startLogin(Object.assign({}, base, { email: 'mia@example.invalid', dob: '17.05.1990', kanal: 'whatsapp', clientKey: 'P' + i, M: Object.assign({}, base.M, { findAllByEmailDob: async () => [mia] }) }));
  const p6 = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', clientKey: 'P9' }));
  ok('27. Begrenzung je Mitglied gilt wegübergreifend: nach 5 Codes kein weiterer Versand, Antwort bleibt gleich', sent.length === p0 + 5 && p6.ok && p6.text === s1.text, String(sent.length - p0));
  let ipl; for (let i = 0; i < 11; i++) ipl = await Auth.startLogin(Object.assign({}, base, { phone: '0170 55' + String(10000 + i), clientKey: 'gleicherBesucher' }));
  ok('28. Begrenzung je Besucher (10 Starts / 10 Min)', !ipl.ok && ipl.error === 'zu_viele');
  await frei();
  const nw = sent.length;
  const ow = await Auth.startLogin(Object.assign({}, base, { phone: '0151 0000000', clientKey: 'nw', WA: { hasWaLogin: false, sendLoginTemplate: async () => { throw new Error('darf nicht'); } } }));
  ok('29. ohne WhatsApp-Login-Vorlage: kein Versand, keine Mail als Ersatz, gleiche Antwort', ow.ok && ow.text === s1.text && sent.length === nw);

  // ── Endpunkt ──
  await frei();
  const H = require('../api/chat-auth');
  const call = (body) => new Promise((resolve) => {
    const { EventEmitter } = require('events'); const req = new EventEmitter(); req.method = 'POST';
    const zeit = Date.now(); req.headers = { 'x-lena-zeit': String(zeit), 'x-lena-signatur': crypto.createHmac('sha256', 'test-secret').update(zeit + '.' + body).digest('hex') };
    const res = { setHeader() {}, end(b) { resolve({ code: this.statusCode, body: JSON.parse(b) }); } };
    Promise.resolve(H(req, res)); setImmediate(() => { req.emit('data', body); req.emit('end'); });
  });
  const e1 = await call(JSON.stringify({ aktion: 'start', handy: '0170 9876543', clientKey: 'ep1' }));
  ok('30. Endpunkt: start nur mit handy -> gleiche Antwortform', e1.code === 200 && e1.body.ok && e1.body.step === 'code' && e1.body.kanal === 'whatsapp', JSON.stringify(e1));
  const e2 = await call(JSON.stringify({ aktion: 'waehlen', challenge: e1.body.challenge, wahl: 'abcdef12', clientKey: 'ep1' }));
  ok('31. Endpunkt: waehlen ohne vorherigen Code -> abgelehnt', e2.code === 200 && !e2.body.ok && e2.body.error === 'auswahl', JSON.stringify(e2));

  console.log(pass ? '\nALLE OK' : '\nFEHLER');
  process.exit(pass ? 0 : 1);
}
function newCh() { return crypto.randomBytes(32).toString('base64url'); }
run().catch((e) => { console.error(e); process.exit(1); });
