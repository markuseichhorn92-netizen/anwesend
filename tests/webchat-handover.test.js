'use strict';
// A-0357: Übergabe Website-Chat → WhatsApp per Einmal-Code (lib/webchatHandover).
const crypto = require('crypto');
let pass = true;
const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

(async () => {
  const H = require('../lib/webchatHandover');
  const msg = (text) => ({ from: '491511234567', text: text });
  const SATZ = 'LENA-7K3Q – Hallo Lena, ich möchte unser Gespräch von der Website hier weiterführen.';

  // 1) Ohne Schalter: nichts passiert
  delete process.env.WEBCHAT_HANDOVER;
  ok('1 ohne Schalter unberührt', (await H.process(msg(SATZ))).handled === false);

  process.env.WEBCHAT_HANDOVER = '1'; process.env.WEBCHAT_URL = 'https://dienst.test/lena-chat'; process.env.WEBCHAT_SECRET = 'geheim';
  ok('2 Code erkannt (klein geschrieben)', H.detect('hallo lena-7k3q') === 'LENA-7K3Q');
  ok('3 kein Code bei LENA-0000 (0 nicht im Alphabet)', H.detect('LENA-0000') === null);
  ok('4 Standardsatz zählt nicht als eigener Text', H.restText(SATZ) === '');
  ok('5 eigener Text bleibt', H.restText('LENA-7K3Q kann ich pausieren?') === 'kann ich pausieren?');

  // 6) Erfolg: Signatur korrekt, Text enthält Zusammenfassung + offene Frage
  let gesehen = null;
  const fakeOk = async (url, o) => { gesehen = { url, h: o.headers }; return { status: 200, json: async () => ({ ok: true, projekt: 'website', zusammenfassung: 'Thema: Was kostet Flex? · Seite: /preise', verlauf: [{ rolle: 'kunde', text: 'Was kostet Flex?' }, { rolle: 'lena', text: '15 € pro Woche.' }, { rolle: 'kunde', text: 'Kann ich pausieren?' }] }) }; };
  const r = await H.process(msg(SATZ), { fetch: fakeOk, now: 1000 });
  const soll = crypto.createHmac('sha256', 'geheim').update('1000.LENA-7K3Q').digest('hex');
  ok('6a Abruf-URL', gesehen && gesehen.url === 'https://dienst.test/lena-chat/intern/uebergabe/LENA-7K3Q', gesehen && gesehen.url);
  ok('6b Signatur', gesehen && gesehen.h['x-lena-signatur'] === soll && gesehen.h['x-lena-zeit'] === '1000');
  ok('6c übernommen', r.handled && r.ok && /Vom Website-Chat übernommen/.test(r.text) && /Offene Frage: Kann ich pausieren\?/.test(r.text) && /Thema: Was kostet Flex/.test(r.text), r.text);
  ok('6d Lenas letzte Antwort dabei', /15 € pro Woche/.test(r.text));

  // 7) Eigene neue Nachricht hat Vorrang vor der alten Frage
  const r7 = await H.process(msg('LENA-7K3Q Und wie kündige ich?'), { fetch: fakeOk });
  ok('7 neue Nachricht', /Neue Nachricht: Und wie kündige ich\?/.test(r7.text) && !/Offene Frage/.test(r7.text));

  // 8) Code verbraucht/abgelaufen → Code raus, normal weiter
  const fake404 = async () => ({ status: 404, json: async () => ({ ok: false, grund: 'verbraucht' }) });
  const r8 = await H.process(msg(SATZ), { fetch: fake404 });
  ok('8 ungültiger Code → „Hallo Lena“', r8.handled && !r8.ok && r8.grund === 'verbraucht' && r8.text === 'Hallo Lena');

  // 9) Dienst nicht erreichbar → kein Absturz
  const r9 = await H.process(msg('LENA-7K3Q wann habt ihr offen?'), { fetch: async () => { throw new Error('x'); } });
  ok('9 Dienst weg', r9.handled && !r9.ok && r9.grund === 'nicht_erreichbar' && r9.text === 'wann habt ihr offen?');

  // 10) Limit je Nummer
  const r10 = await H.process(msg(SATZ), { fetch: fakeOk, rateLimit: async () => false });
  ok('10 Limit greift ohne Abruf', r10.grund === 'limit');

  // 11) Handler bindet das Modul ein (vor Journeys/Opt-in-Codes)
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'whatsapp-twilio.js'), 'utf8');
  ok('11 Handler-Einbindung vor Journeys.onInbound', src.indexOf('WebchatHandover.process(msg') > 0 && src.indexOf('WebchatHandover.process(msg') < src.indexOf('Journeys.onInbound('));

  console.log(pass ? 'webchat-handover: alle OK' : 'webchat-handover: FEHLER');
  process.exit(pass ? 0 : 1);
})();
