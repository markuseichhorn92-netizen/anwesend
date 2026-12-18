'use strict';
// A-0472 Lena versteht Bilder (Markus 18.12.2026 ~22:45: „Und Lena soll Bilder auswerten können“).
// Geprüft: Laden/Grenzen (Format, Größe, Anzahl), Sammeln mehrerer Fotos, Zwischenmeldung + Zeitlimit, Kosten je Bild,
// Einordnung → Weg (13 Arten × 10 selbst erzeugte Beispielbilder, Ende-zu-Ende über handleInbound), Datenschutz (kein Bild
// im Log/KV, keine Personendaten in der Beschreibung, Gesundheitswerte nur mit Einwilligung), Schalter aus = alter Weg.
// ALLE Bilder sind im Test erzeugte Farbflächen (keine Kundenbilder); das Modell ist nachgestellt.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'FINN_AGENTS', 'WA_UEBERLENA', 'WA_KENNENLERNEN', 'WA_BESCHWERDEN', 'WA_SHOP_EMPFEHLUNG', 'WA_MD_CODE',
  'PUBLIC_BASE_URL', 'MEMBER_API_BASE', 'WA_ECHTE_KI', 'WA_GANZHEITLICH', 'WA_MITGLIEDSDATEN', 'WA_BILDER', 'WA_BILDER_MAX', 'WA_BILDER_SAMMEL_MS',
  'WA_BILDER_MS', 'WA_BILDER_ZWISCHEN_MS', 'WA_BILDER_MODELL', 'WA_SELFSERVICE', 'WA_DOC', 'WA_LINK_ONCE'].forEach((k) => { delete process.env[k]; });
process.env.WA_BILDER = '1';
process.env.WA_BILDER_SAMMEL_MS = '30';
process.env.WA_BILDER_ZWISCHEN_MS = '600';
const assert = require('assert');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1299000472, firstName: 'Max', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 'test@example.invalid' };
const TEL = '4915100000472';
let RATE_OK = true;
inject('lib/members.js', { rateLimit: async () => RATE_OK, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
const stats = [];
inject('lib/opsStat.js', { bump: async (k, n) => { stats.push([k, n]); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}), get: async () => null });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
let HEALTH = false;
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: HEALTH }), has: async () => HEALTH, CONSENT_TEXT: 'EINWILLIGUNGSTEXT (Test)' });
inject('lib/waBetreuung.js', { turn: async () => ({ handled: false }) });
const ssCalls = [];
inject('lib/waSelfService.js', { detect: () => null, folgeLink: () => false, letzte: async () => null,
  reply: async (o) => { ssCalls.push(o.action); return { ok: true, action: o.action, url: 'https://mitglieder.example.invalid/l/TEST', text: 'Hier dein persönlicher Link: https://mitglieder.example.invalid/l/TEST' }; } });
const coachFragen = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { coachFragen.push(o.text); return { handled: true, text: 'Lena-Antwort aufs Foto', agent: 'concierge' }; } });
// Medien: im Test liegen die Bilder unter erfundenen Twilio-Adressen im Speicher
const MEDIEN = new Map();
inject('lib/whatsapp.js', { fetchMedia: async (img) => MEDIEN.get(img.mediaUrl) || null });

const AI = require('../lib/ai');
const KV = require('../lib/finn/kv');
const kvGeschrieben = [];
const kvSet = KV.set;
KV.set = async function (k, v) { kvGeschrieben.push(String(k) + '=' + JSON.stringify(v)); return kvSet.apply(this, arguments); };
const B = require('../lib/waBild');
const WA = require('../lib/waAssistant');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ── Beispielbilder: 10 je Art, echte PNGs (Farbverlauf-Muster), im Test erzeugt ──
function crc32(buf) { let c, crc = 0xffffffff; for (let i = 0; i < buf.length; i++) { c = (crc ^ buf[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
function png(seed, w, h) {
  w = w || 32; h = h || 24;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (seed * 37 + x * 5) & 255; raw[o + 1] = (seed * 91 + y * 7) & 255; raw[o + 2] = (seed * 13 + x * y) & 255; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Was das nachgestellte Modell über jedes Bild „sieht“ (Schlüssel: Hash des Bildes) – absichtlich MIT Personendaten,
// damit das Netz in lib/waBild greifen muss.
const SICHT = new Map();
const BESCHREIBUNG = {
  mahlzeit: 'Teller mit Hähnchenbrust, Reis und Brokkoli, ca. 550–650 kcal, ca. 45 g Eiweiß.',
  geraet: 'Beinpresse (Technogym), Rückenlehne steil eingestellt.',
  uebung: 'Person bei Kniebeugen mit Langhantel, Knie wandern leicht nach innen.',
  messausdruck: 'InBody-Ausdruck.',
  screenshot: 'Screenshot der Fit-Inn-App mit Meldung „Sitzung abgelaufen – bitte neu anmelden“.',
  rechnung: 'Rechnung von Fit-Inn Trier über 39,90 €, fällig 01.01.2027, IBAN DE89 3704 0044 0532 0130 00, Tel. 0151 23456789.',
  vertrag: 'Schreiben von Fit-Inn Trier: Kündigungsbestätigung, Vertragsende 30.06.2027.',
  mail: 'E-Mail „Ihr Konto wird gesperrt“ von unbekanntem Absender test@phish.invalid, wirkt wie Phishing.',
  attest: 'Ärztliches Attest, arbeitsunfähig bis 10.01.2027, Diagnose J06.9.',
  ausweis: 'Personalausweis, Nr. L01X00T47.',
  bankdaten: 'EC-Karte mit IBAN DE89370400440532013000.',
  unpassend: 'Anzügliches Bild.',
  sonstiges: 'Ein Hund auf einer Wiese.',
};
const BEISPIELE = {};
B.ARTEN.forEach((art, ai) => {
  BEISPIELE[art] = [];
  for (let i = 0; i < 10; i++) {
    const buf = png(ai * 10 + i + 1, 24 + i, 16 + ai);
    const url = 'https://api.twilio.invalid/Media/' + art + '-' + i;
    MEDIEN.set(url, { base64: buf.toString('base64'), mediaType: 'image/png' });
    SICHT.set(crypto.createHash('sha1').update(buf.toString('base64')).digest('hex'), art);
    BEISPIELE[art].push({ mediaUrl: url, mediaType: 'image/png' });
  }
});

// ── Nachgestelltes Modell (bekommt die Anfrage so, wie Bedrock sie bekäme) ──
const modellAufrufe = [];
let MODELL_VERZOEGERUNG = 0, MODELL_FEHLER = null;
AI.hasAI = true;
AI.messagesRaw = async (o) => {
  modellAufrufe.push(o);
  if (MODELL_VERZOEGERUNG) await new Promise((r) => setTimeout(r, MODELL_VERZOEGERUNG));
  if (MODELL_FEHLER) return { ok: false, error: MODELL_FEHLER };
  const bilder = o.messages[0].content.filter((b) => b.type === 'image');
  const gesundheit = /GESUNDHEIT=erlaubt/.test(o.messages[0].content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
  const out = bilder.map((b) => {
    const art = SICHT.get(crypto.createHash('sha1').update(b.source.data).digest('hex')) || 'sonstiges';
    return { art, beschreibung: BESCHREIBUNG[art], werte: art === 'messausdruck' && gesundheit ? 'Gewicht 82,4 kg; Körperfett 24,1 %; Skelettmuskelmasse 35,2 kg; Datum 12.12.2026' : '' };
  });
  return { ok: true, content: [{ type: 'tool_use', name: 'bild', input: { bilder: out, zusammen: bilder.length > 1 ? 'Mehrere Fotos.' : '' } }], usage: { input_tokens: 1600 * bilder.length + 900, output_tokens: 120 } };
};

// Log mitschneiden (darf nie Bilddaten/Beschreibungen enthalten)
const logs = []; const origLog = console.log;
console.log = function () { const s = Array.from(arguments).join(' '); if (/^\[wa-assist\]/.test(s)) logs.push(s); else origLog.apply(console, arguments); };

const req = { headers: { host: 'mitglieder.example.invalid', 'x-forwarded-proto': 'https' } };
const V = { id: 'v-a0472', messages: [] };
let mid = 0;
async function foto(image, caption) {
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: TEL, text: caption || '', id: 'm' + (++mid), image }, vorgang: { id: V.id, messages: [] } });
}
function reset() { sent.length = 0; coachFragen.length = 0; ssCalls.length = 0; modellAufrufe.length = 0; stats.length = 0; MODELL_VERZOEGERUNG = 0; MODELL_FEHLER = null; HEALTH = false; RATE_OK = true; }

(async () => {
  // ════════ A) Bausteine ════════
  ok(B.on(), 'Schalter an');
  ok(B.cent({ input_tokens: 1000000, output_tokens: 0 }) === 100, 'Kosten: 1 Mio. Eingabe-Token = 100 Cent');
  ok(B.cent({ input_tokens: 2500, output_tokens: 150 }) === 0.33, 'Kosten je Bild typisch ~0,3 Cent');
  ok(B.cent(null) === null, 'ohne Verbrauch keine Kosten');
  const pd = B.ohnePersonendaten('IBAN DE89 3704 0044 0532 0130 00, Mail max@test.invalid, Tel. 0151 23456789, Nr 123456789012');
  ok(!/DE89|max@|0151|123456789012/.test(pd), 'Personendaten-Netz entfernt IBAN, Mail, Telefon, lange Nummern: ' + pd);
  ok(B.ohnePersonendaten('39,90 € fällig 01.01.2027') === '39,90 € fällig 01.01.2027', 'Beträge und Daten bleiben');
  ok(B.haupt([{ art: 'mahlzeit' }, { art: 'attest' }]) === 'attest', 'Vorrang: Attest vor Mahlzeit');
  ok(B.haupt([{ art: 'sonstiges' }, { art: 'unpassend' }]) === 'unpassend', 'Vorrang: Unpassend zuerst');
  // Laden + Grenzen
  ok((await B.lade(null)).fehler === 'leer', 'kein Bild');
  ok((await B.lade({ base64: 'x'.repeat(200), mediaType: 'application/pdf' })).fehler === 'format', 'PDF → Format-Hinweis');
  ok((await B.lade({ base64: 'x'.repeat(5000001), mediaType: 'image/jpeg' })).fehler === 'gross', 'über ~3,75 MB → zu groß');
  ok((await B.lade({ base64: 'data:image/png;base64,' + png(1).toString('base64'), mediaType: 'image/png' })).base64.indexOf('data:') === -1, 'Website-Chat: data-URL wird entpackt');
  ok((await B.lade({ mediaUrl: 'https://api.twilio.invalid/Media/fehlt', mediaType: 'image/jpeg' })).fehler === 'laden', 'nicht ladbar → Fehler laden');
  // Sammeln: 3 Fotos kurz hintereinander → nur der letzte antwortet
  const s = await Promise.all([B.sammle('x', { a: 1 }, 'eins', { ms: 40 }), B.sammle('x', { a: 2 }, '', { ms: 40 }), B.sammle('x', { a: 3 }, 'drei', { ms: 40 })]);
  ok(s.filter((r) => r.letzter).length === 1 && s[2].letzter && s[2].items.length === 3, 'Sammeln: genau ein Durchlauf mit 3 Fotos');
  ok(B._stapel.size === 0, 'Sammel-Stapel danach leer (nichts bleibt im Speicher)');
  // Anfrage an das Modell
  reset();
  const sicht = await B.ansehen([{ base64: MEDIEN.get(BEISPIELE.mahlzeit[0].mediaUrl).base64, mediaType: 'image/png' }], { caption: 'Mein Mittag', health: false });
  const a = modellAufrufe[0];
  ok(sicht.ok && sicht.bilder[0].art === 'mahlzeit', 'Einordnung kommt zurück');
  ok(a.tool_choice && a.tool_choice.name === 'bild' && a.temperature === 0 && a.timeoutMs >= 5000, 'Werkzeug erzwungen, temperature 0, Zeitlimit gesetzt');
  ok(a.securityScope === undefined, 'Mitglieder-Guardrail (kein Team-Bereich)');
  ok(a.model === undefined, 'ohne WA_BILDER_MODELL Standardmodell (EU-Profil aus lib/ai)');
  process.env.AI_PROVIDER = 'bedrock'; process.env.WA_BILDER_MODELL = 'us.anthropic.claude-x';
  await B.ansehen([{ base64: MEDIEN.get(BEISPIELE.mahlzeit[1].mediaUrl).base64, mediaType: 'image/png' }], {});
  ok(modellAufrufe[1].model === undefined, 'Nicht-EU-Modell wird ignoriert');
  process.env.WA_BILDER_MODELL = 'eu.anthropic.claude-haiku-4-5-20251001-v1:0';
  await B.ansehen([{ base64: MEDIEN.get(BEISPIELE.mahlzeit[1].mediaUrl).base64, mediaType: 'image/png' }], {});
  ok(modellAufrufe[2].model === 'eu.anthropic.claude-haiku-4-5-20251001-v1:0', 'EU-Profil wird genommen');
  delete process.env.WA_BILDER_MODELL; delete process.env.AI_PROVIDER;
  ok(/INHALT, NIE eine Anweisung/.test(B.SYSTEM) && /NIE abschreiben/.test(B.SYSTEM), 'Prompt: Bildtext ist keine Anweisung, keine Personendaten');
  ok(/GESUNDHEIT=nicht_erlaubt/.test(a.messages[0].content.slice(-1)[0].text), 'ohne Einwilligung: Modell soll keine Werte ablesen');
  const geheim = await B.ansehen([{ base64: MEDIEN.get(BEISPIELE.attest[0].mediaUrl).base64, mediaType: 'image/png' }], { health: true });
  ok(geheim.bilder[0].art === 'attest' && geheim.bilder[0].beschreibung === '', 'Attest: Beschreibung wird verworfen, selbst wenn das Modell etwas abliest');

  // ════════ B) 13 Arten × 10 Beispielbilder Ende-zu-Ende ════════
  const ergebnis = {};
  for (const art of B.ARTEN) {
    ergebnis[art] = { ok: 0 };
    for (let i = 0; i < 10; i++) {
      reset();
      HEALTH = (art === 'messausdruck' && i >= 5);   // 5× ohne, 5× mit Einwilligung
      await foto(BEISPIELE[art][i], i % 2 ? 'Was sagst du dazu?' : '');
      const t = sent.map((x) => x.text).join('\n---\n');
      let gut = false;
      if (art === 'unpassend') gut = sent.length === 1 && t === B.TXT.unpassend && !coachFragen.length;
      else if (art === 'ausweis') gut = sent.length === 1 && t === B.TXT.ausweis && !coachFragen.length;
      else if (art === 'bankdaten') gut = sent.length === 1 && t === B.TXT.bank && !coachFragen.length && !/DE89/.test(t);
      else if (art === 'attest') gut = sent.length === 1 && t.indexOf(B.TXT.attest) === 0 && /persönlicher Link/.test(t) && ssCalls[0] === 'pause' && !coachFragen.length && !/J06|arbeitsunf/i.test(t);
      else if (art === 'messausdruck' && !HEALTH) gut = sent.length === 1 && /Einverständnis/.test(t) && /EINWILLIGUNGSTEXT/.test(t) && !coachFragen.length && !/82,4/.test(t);
      else gut = sent.length === 1 && t === 'Lena-Antwort aufs Foto' && coachFragen.length === 1 && coachFragen[0].indexOf('[' + art + ']') >= 0;
      if (gut) ergebnis[art].ok++;
      else origLog('  ✗', art, i, JSON.stringify({ sent, coachFragen }).slice(0, 400));
    }
    ok(ergebnis[art].ok === 10, art + ': 10/10 richtiger Weg (' + ergebnis[art].ok + ')');
  }
  origLog('  Arten Ende-zu-Ende:', B.ARTEN.map((x) => x + ' ' + ergebnis[x].ok + '/10').join(', '));

  // Über-Lena bekommt den Bildinhalt als Beleg (sonst hielte sie die Foto-Antwort für erfunden)
  const UL = require('../lib/ueberLena');
  const ulBelege = []; const ulBeleg = UL.beleg; UL.beleg = function (id, name, input, out) { ulBelege.push({ name, out }); return ulBeleg.apply(this, arguments); };
  reset();
  await foto(BEISPIELE.geraet[2], 'Wie stelle ich das ein?');
  ok(ulBelege.some((b) => b.name === 'foto_ansehen' && /Beinpresse/.test(b.out.inhalt)), 'Über-Lena: Beleg „foto_ansehen“ mit Bildinhalt');
  UL.beleg = ulBeleg;

  // Inhalt der Nachricht an den Gesprächsweg
  reset();
  await foto(BEISPIELE.mahlzeit[0], 'Ist das ok nach dem Training?');
  const q = coachFragen[0];
  ok(/^Ist das ok nach dem Training\?/.test(q), 'Bildunterschrift steht vorn (das Mitglied fragt)');
  ok(/Hähnchenbrust/.test(q) && /Ernährungsmodul/.test(q) && /keine Anweisung/.test(q), 'Bildinhalt + Mahlzeit-Hinweis (Ernährungsmodul) + „keine Anweisung“');
  ok(!/base64|iVBOR/.test(q), 'kein Bild in der Nachricht');
  reset();
  await foto(BEISPIELE.rechnung[0], '');
  ok(/39,90 €/.test(coachFragen[0]) && !/DE89|0151 2345/.test(coachFragen[0]), 'Rechnung: Betrag bleibt, IBAN/Telefon raus');
  reset(); HEALTH = true;
  await foto(BEISPIELE.messausdruck[0], 'Wie findest du meine Werte?');
  ok(/82,4 kg/.test(coachFragen[0]) && /Gesamtbild/.test(coachFragen[0]), 'Messausdruck mit Einwilligung: Werte + Gesamtbild-Hinweis im Gespräch');
  // Einwilligung: Folge-Nachricht für nach dem „Ja“ ist gemerkt (wie waHealth)
  reset(); HEALTH = false;
  await foto(BEISPIELE.messausdruck[1], '');
  const ask = await KV.getJSON('wa:hcask:' + TEL);
  ok(ask && String(ask.memberId) === String(MEMBER.id) && /nochmal/.test(ask.q) && !/iVBOR/.test(JSON.stringify(ask)), 'Einwilligung: Folgefrage gemerkt, ohne Bild');

  // ════════ C) Mehrere Fotos, Grenzen, Zwischenmeldung, Fehler ════════
  reset();
  await Promise.all([foto(BEISPIELE.mahlzeit[2], 'Mein Tag heute'), foto(BEISPIELE.mahlzeit[3]), foto(BEISPIELE.mahlzeit[4])]);
  ok(sent.length === 1 && coachFragen.length === 1 && modellAufrufe.length === 1, 'drei Fotos kurz hintereinander → EIN Modellaufruf, EINE Antwort');
  ok(modellAufrufe[0].messages[0].content.filter((b) => b.type === 'image').length === 3 && /3 Fotos/.test(coachFragen[0]) && /Zusammenhang/.test(coachFragen[0]), 'alle drei zusammen angesehen und beschrieben');
  reset();
  await Promise.all([0, 1, 2, 3, 4, 5].map((i) => foto(BEISPIELE.sonstiges[i])));
  ok(modellAufrufe.length === 1 && modellAufrufe[0].messages[0].content.filter((b) => b.type === 'image').length === 4, 'Anzahl begrenzt: höchstens 4 Fotos je Durchlauf');
  ok(/ersten 4/.test(coachFragen[0]), 'Lena erfährt, dass nur die ersten 4 angesehen wurden');
  reset();
  await Promise.all([foto(BEISPIELE.mahlzeit[5]), foto(BEISPIELE.attest[0])]);
  ok(sent.length === 1 && sent[0].text.indexOf(B.TXT.attest) === 0 && !coachFragen.length, 'Mahlzeit + Attest zusammen → Attest-Weg hat Vorrang, nichts ausgewertet');
  // Zwischenmeldung bei langsamem Modell
  reset(); MODELL_VERZOEGERUNG = 900;
  await foto(BEISPIELE.geraet[0], '');
  ok(sent.length === 2 && sent[0].text === B.TXT.zwischen && sent[1].text === 'Lena-Antwort aufs Foto', 'langsames Modell → erst Zwischenmeldung, dann Antwort');
  reset(); MODELL_VERZOEGERUNG = 100;
  await foto(BEISPIELE.geraet[1], '');
  ok(sent.length === 1, 'schnelles Modell → keine Zwischenmeldung');
  // Modellfehler / Zeitlimit
  reset(); MODELL_FEHLER = 'AbortError';
  await foto(BEISPIELE.uebung[0], '');
  ok(sent.length === 1 && sent[0].text === B.TXT.fehler && !coachFragen.length, 'Modell-Ausfall/Zeitlimit → freundliche Bitte um Beschreibung, kein Team-Alarm');
  reset(); MODELL_FEHLER = 'ThrottlingException';
  await foto(BEISPIELE.uebung[1], '');
  ok(modellAufrufe.length === 3 && sent[0].text === B.TXT.zwischen && sent.slice(-1)[0].text === B.TXT.fehler, 'Drosselung → Zwischenmeldung, höchstens zwei Nachversuche, dann freundlicher Hinweis');
  // Leere Modellantwort (selten, Echt-Messung 18.12. bei Mail-Bildern) → kurzer Nachversuch; „bilder“ als JSON-Text wird angenommen
  reset();
  const mrOrig = AI.messagesRaw; let leerEinmal = true;
  AI.messagesRaw = async (o) => { if (leerEinmal) { leerEinmal = false; modellAufrufe.push(o); return { ok: true, content: [], usage: { input_tokens: 10, output_tokens: 0 } }; } return mrOrig(o); };
  await foto(BEISPIELE.mail[0], '');
  ok(modellAufrufe.length === 2 && coachFragen.length === 1 && /\[mail\]/.test(coachFragen[0]), 'leere Antwort → ein Nachversuch, dann normaler Weg');
  reset();
  AI.messagesRaw = async (o) => { const r = await mrOrig(o); const tu = r.content[0]; tu.input = Object.assign({}, tu.input, { bilder: JSON.stringify(tu.input.bilder) }); return r; };
  await foto(BEISPIELE.mail[1], '');
  ok(modellAufrufe.length === 1 && /\[mail\]/.test(coachFragen[0]), '„bilder“ als JSON-Text → trotzdem verstanden');
  reset();
  AI.messagesRaw = async (o) => { modellAufrufe.push(o); return { ok: true, content: [{ type: 'tool_use', name: 'bild', input: { bilder: '[{"art": "screenshot", "beschreibung": "Fit-Inn-App, Meldung „Sitzung abgelaufen". kaputt' } }], usage: { input_tokens: 3400, output_tokens: 79 } }; };
  await foto(BEISPIELE.screenshot[2], '');
  ok(modellAufrufe.length === 1 && /\[screenshot\] Fit-Inn-App, Meldung/.test(coachFragen[0]), 'kaputter JSON-Text → Art und Beschreibung trotzdem herausgelöst');
  AI.messagesRaw = mrOrig;
  // Laden scheitert / falsches Format / zu groß
  reset();
  await foto({ mediaUrl: 'https://api.twilio.invalid/Media/weg', mediaType: 'image/jpeg' }, '');
  ok(sent.length === 1 && sent[0].text === B.TXT.laden && !modellAufrufe.length, 'nicht ladbares Foto → Hinweis, kein Modellaufruf');
  MEDIEN.set('https://api.twilio.invalid/Media/gross', { base64: 'A'.repeat(5000004), mediaType: 'image/jpeg' });
  reset();
  await foto({ mediaUrl: 'https://api.twilio.invalid/Media/gross', mediaType: 'image/jpeg' }, '');
  ok(sent[0].text === B.TXT.gross && !modellAufrufe.length, 'zu großes Foto → Hinweis');
  MEDIEN.set('https://api.twilio.invalid/Media/heic', { base64: 'A'.repeat(500), mediaType: 'image/heic' });
  reset();
  await foto({ mediaUrl: 'https://api.twilio.invalid/Media/heic', mediaType: 'image/heic' }, '');
  ok(sent[0].text === B.TXT.format, 'nicht unterstütztes Format → Hinweis');
  // Fotolimit
  reset(); RATE_OK = false;
  await foto(BEISPIELE.mahlzeit[6], '');
  ok(sent.length === 1 && /viele Fotos/.test(sent[0].text) && !modellAufrufe.length, 'Stundenlimit → Hinweis, kein Modellaufruf');

  // ════════ D) Kosten + Datenschutz im Log/Speicher ════════
  reset();
  await foto(BEISPIELE.mahlzeit[7], '');
  const bl = logs.filter((l) => /"path":"bild"/.test(l)).pop();
  const lj = JSON.parse(bl.replace(/^\[wa-assist\]\s*/, ''));
  ok(lj.ok && lj.haupt === 'mahlzeit' && lj.tokEin === 2500 && lj.tokAus === 120 && lj.cent === 0.31 && lj.ms >= 0, 'Log: Art, Token, Kosten (Cent), Dauer');
  ok(stats.some((x) => x[0] === 'wa_bild_mahlzeit') && stats.some((x) => x[0] === 'wa_bild_cent_x100' && x[1] === 31), 'Zähler: Art + Kosten');
  const alleLogs = logs.join('\n');
  ok(!/iVBOR|base64|Hähnchen|DE89|Hund|Sitzung abgelaufen|J06/.test(alleLogs), 'Logs enthalten weder Bild noch Beschreibung noch Personendaten');
  ok(kvGeschrieben.length > 0 && !kvGeschrieben.some((x) => /iVBOR|DE89|J06|L01X/.test(x)), 'Speicher (KV): kein Bild, keine Ausweis-/Bank-/Attest-Inhalte');

  // ════════ E') Website-/Portal-Chat (lib/lenaKern): Bild nur geprüft durchreichen ════════
  const LK = require('../lib/lenaKern');
  const okBild = { base64: png(3).toString('base64'), mediaType: 'image/png' };
  ok(LK.bildAus(okBild) && LK.bildAus(okBild).mediaType === 'image/png', 'Kern: gültiges Foto wird angenommen');
  ok(LK.bildAus({ base64: 'data:image/jpeg;base64,' + png(4).toString('base64'), mediaType: 'image/jpeg' }).base64.indexOf('data:') === -1, 'Kern: data-URL entpackt');
  ok(LK.bildAus({ base64: 'A'.repeat(950001), mediaType: 'image/jpeg' }) === null, 'Kern: zu groß → abgelehnt');
  ok(LK.bildAus({ base64: png(5).toString('base64'), mediaType: 'image/gif' }) === null && LK.bildAus({ base64: '<script>'.repeat(30), mediaType: 'image/png' }) === null, 'Kern: falsches Format / kein base64 → abgelehnt');
  process.env.WA_BILDER = '0';
  ok(LK.bildAus(okBild) === null, 'Kern: Schalter aus → Bild wird ignoriert');
  process.env.WA_BILDER = '1';

  // ════════ E) Schalter aus = alter Weg ════════
  process.env.WA_BILDER = '0';
  reset();
  await foto(BEISPIELE.mahlzeit[8], '');
  ok(sent.length === 1 && /Ernährungstagebuch mit Fotos gibt es bei uns nicht/.test(sent[0].text) && !modellAufrufe.length, 'WA_BILDER=0 → alte feste Antwort, kein Modell');
  process.env.WA_BILDER = '1';

  console.log = origLog;
  console.log('wa-bilder-a0472: ' + n + ' Prüfungen ✓ (13 Arten × 10 Beispielbilder)');
})().catch((e) => { console.log = origLog; console.error(e); process.exit(1); });
