'use strict';
// A-0443: Neuer Lena-Chat im Mitgliederbereich statt Magicline-Chatbot. Das angemeldete Portal übergibt die Identität per
// Einmal-Schlüssel (api/member/chat-handover -> lib/chatAuth.issueHandover), der Chat-Dienst löst ihn signiert ein
// (api/chat-auth aktion „portal“). Alles mit Stubs, kein Netz.
process.env.CHAT_AUTH_SECRET = 'test-secret';
delete process.env.FEATURE_LENA_CHAT;
delete process.env.FEATURE_ML_CHAT;
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const KV = require('../lib/finn/kv');

let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

// lib/members durch einen Stub ersetzen (Sitzung „tok-mia“ gehört Mitglied 1001, „tok-task“ ist ein Aufgaben-Link)
const realM = require('../lib/members');
const mStub = Object.assign({}, realM, {
  getSession: async (t) => (t === 'tok-mia' ? { id: '1001' } : null),
  getMember: async (id) => (String(id) === '1001' ? { id: '1001', firstName: 'Mia', lastName: 'Muster' } : null),
});
require.cache[require.resolve('../lib/members')].exports = mStub;
const Auth = require('../lib/chatAuth');

function call(H, method, body, hdr) {
  return new Promise((resolve) => {
    const { EventEmitter } = require('events'); const req = new EventEmitter(); req.method = method; req.headers = hdr || {}; req.url = '/';
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ code: this.statusCode, body: JSON.parse(b), headers: this.headers }); } };
    Promise.resolve(H(req, res)); setImmediate(() => { if (body != null) req.emit('data', body); req.emit('end'); });
  });
}
const sign = (b, sec) => { const z = Date.now(); return { 'x-lena-zeit': String(z), 'x-lena-signatur': crypto.createHmac('sha256', sec || 'test-secret').update(z + '.' + b).digest('hex') }; };

async function run() {
  // ── Bibliothek ──
  const h = await Auth.issueHandover({ memberId: '1001', firstName: 'Mia' });
  ok('1. Schlüssel: 256-Bit-Zufall (43 Zeichen), 2 Minuten', h && Auth.TOKEN_RE.test(h.token) && h.expiresAt - Date.now() <= 120000 && Auth.HANDOVER_TTL === 120, JSON.stringify(h));
  const roh = await KV.get('chatho:' + h.token);
  const gehasht = await KV.getJSON('chatho:' + crypto.createHash('sha256').update(h.token).digest('hex'));
  ok('2. In KV nur als Hash abgelegt (nicht unter dem Schlüssel selbst)', roh == null && gehasht && gehasht.m === '1001');
  const r1 = await Auth.redeemHandover({ uebergabe: h.token, clientKey: 'c1' });
  ok('3. Einlösen -> Chat-Sitzung Stufe „portal“ mit Vorname', r1.ok && Auth.TOKEN_RE.test(r1.token) && r1.firstName === 'Mia' && r1.level === 'portal', JSON.stringify(r1));
  const r2 = await Auth.redeemHandover({ uebergabe: h.token, clientKey: 'c1' });
  ok('4. Zweites Einlösen scheitert (einmalig)', !r2.ok && r2.error === 'uebergabe');
  const s = await Auth.getSession({ token: r1.token });
  ok('5. Sitzung gehört dem Mitglied aus der Portal-Sitzung', s.ok && s.memberId === '1001' && s.level === 'portal' && s.fresh === false, JSON.stringify(s));
  const pl = await Auth.personalLink({ token: r1.token });
  ok('6. Portal-Stufe: kein Einmal-Link (nur nach Code)', !pl.ok && pl.error === 'stufe');
  const dk = await Auth.document({ token: r1.token, kind: 'contract' });
  ok('7. Portal-Stufe: Vertragskopie nur nach Code', !dk.ok && dk.error === 'stufe');
  const r3 = await Auth.redeemHandover({ uebergabe: 'x'.repeat(43), clientKey: 'c1' });
  const r4 = await Auth.redeemHandover({ uebergabe: '../../etwas', clientKey: 'c1' });
  ok('8. Unbekannter oder kaputter Schlüssel -> abgelehnt', !r3.ok && !r4.ok);
  const h2 = await Auth.issueHandover({ memberId: '1001', firstName: 'Mia', now: Date.now() - 200000 });
  const r5 = await Auth.redeemHandover({ uebergabe: h2.token, clientKey: 'c1' });
  ok('9. Abgelaufener Schlüssel -> abgelehnt', !r5.ok);
  ok('10. Ohne Mitglied kein Schlüssel', (await Auth.issueHandover({})) === null);

  // ── Portal-Endpunkt ──
  const HO = require('../api/member/chat-handover');
  const a1 = await call(HO, 'POST', '{}', { authorization: 'Bearer tok-mia' });
  ok('11. /api/member/chat-handover: angemeldet -> Schlüssel, no-store', a1.code === 200 && a1.body.ok && Auth.TOKEN_RE.test(a1.body.uebergabe) && /no-store/.test(a1.headers['Cache-Control']), JSON.stringify(a1));
  const a2 = await call(HO, 'POST', '{}', {});
  const a3 = await call(HO, 'POST', '{}', { authorization: 'Bearer tok-task' });
  const a4 = await call(HO, 'GET', null, { authorization: 'Bearer tok-mia' });
  ok('12. Ohne Sitzung / Aufgaben-Link -> 401, GET -> 405', a2.code === 401 && a3.code === 401 && a4.code === 405, JSON.stringify([a2.code, a3.code, a4.code]));
  ok('13. Antwort enthält keine Mitgliedsdaten (nur Schlüssel + Ablauf)', Object.keys(a1.body).sort().join(',') === 'gueltigBis,ok,uebergabe');

  // ── Chat-Dienst löst signiert ein ──
  const CA = require('../api/chat-auth');
  const b1 = JSON.stringify({ aktion: 'portal', uebergabe: a1.body.uebergabe, clientKey: 'webchat' });
  const c0 = await call(CA, 'POST', b1, sign(b1, 'falsch'));
  ok('14. /api/chat-auth portal: falsche Signatur -> 403 (Schlüssel bleibt gültig)', c0.code === 403);
  const c1 = await call(CA, 'POST', b1, sign(b1));
  ok('15. /api/chat-auth portal: signiert -> Sitzung für Mia', c1.code === 200 && c1.body.ok && c1.body.firstName === 'Mia' && c1.body.level === 'portal', JSON.stringify(c1.body));
  const c2 = await call(CA, 'POST', b1, sign(b1));
  ok('16. Wiederholung mit demselben Schlüssel -> abgelehnt', c2.code === 200 && !c2.body.ok);

  delete process.env.CHAT_AUTH_SECRET;
  const a5 = await call(HO, 'POST', '{}', { authorization: 'Bearer tok-mia' });
  ok('17. Ohne CHAT_AUTH_SECRET: kein Schlüssel (aus)', a5.code === 200 && a5.body.error === 'aus');
  process.env.CHAT_AUTH_SECRET = 'test-secret';

  // ── Schalter ──
  const appInfo = () => { delete require.cache[require.resolve('../api/app-info')]; delete require.cache[require.resolve('../lib/features')]; let out; require('../api/app-info')({}, { setHeader() {}, end(b) { out = JSON.parse(b); } }); return out; };
  const p0 = appInfo().partner;
  ok('18. Standard: Lena-Chat an, Magicline-Chatbot aus', p0.lenachat === 'https://briefing.fit-inn-trier.de/lena-chat/lena-chat.js' && p0.mlchat === null, JSON.stringify(p0));
  process.env.FEATURE_LENA_CHAT = '0';
  const p1 = appInfo().partner;
  ok('19. FEATURE_LENA_CHAT=0 -> zurück zum Magicline-Chatbot', p1.lenachat === null && /web\.magicline\.com/.test(p1.mlchat), JSON.stringify(p1));
  delete process.env.FEATURE_LENA_CHAT;

  // ── Oberfläche (statisch) ──
  const html = fs.readFileSync(path.join(__dirname, '..', 'mitglieder.html'), 'utf8');
  ok('20. Client lädt nur die EINE feste Skript-Adresse (Projekt „mitglieder“)', /var LENA_CHAT_SRC='https:\/\/briefing\.fit-inn-trier\.de\/lena-chat\/lena-chat\.js'/.test(html) && /srvFlags\(\)\.lenachat===LENA_CHAT_SRC/.test(html) && /setAttribute\('data-projekt','mitglieder'\)/.test(html));
  ok('21. Lena-Einstiege öffnen den neuen Chat vor dem Magicline-Weg', /openFinn:function\(topic\)\{ if\(lenaChatOn\(\)\)\{ lenaChatOpen\(\); return; \}/.test(html) && /finnQuick:function\(q\)\{ if\(lenaChatOn\(\)\)\{ lenaChatOpen\(q\); return; \}/.test(html));
  ok('22. Übergabe nur über den Server-Endpunkt, Abmelden beendet die Chat-Anmeldung', /api\('\/api\/member\/chat-handover'/.test(html) && /L\.portalAnmelden\(d\.uebergabe\)/.test(html) && /L\.abmelden\(\)/.test(html));
  ok('23. Gäste: Chat wird vor dem frühen Ausstieg in renderChrome eingebunden', /document\.body\.className = inApp \? 'app-in' : 'app-guest';\n\s+lenaChatSync\(\);/.test(html));
  ok('24. Magicline-Chatbot nur noch, wenn der Lena-Chat aus ist', /function mlChatOn\(\)\{ return !!TOKEN && !!mlChatUrl\(\) && !lenaChatOn\(\); \}/.test(html));
  ok('25. Bereichs-Knöpfe aus dem Chat nur über die freigegebene Liste (ACT.finnGo)', /addEventListener\('lena-chat-ziel'[\s\S]{0,300}ACT\.finnGo\(z\)/.test(html));
  const vj = fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8');
  ok('26. CSP (Report-Only) kennt briefing.fit-inn-trier.de für Skript und Verbindung', /script-src[^;]*https:\/\/briefing\.fit-inn-trier\.de/.test(vj) && /connect-src[^;]*https:\/\/briefing\.fit-inn-trier\.de/.test(vj));

  console.log(pass ? '\nALLE OK' : '\nFEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
