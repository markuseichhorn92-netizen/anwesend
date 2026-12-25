'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0478 Probetraining – Ziele + Gesundheit vorab (lib/waPtVorab.js): Schalter, Angebot, Ziele (Mehrfach + Freitext),
// Einwilligung Art. 9 (ja/nein), Überspringen, Später/weiter, Warnzeichen → Arzt-Hinweis + Team-Info, MyWellness-Vermerk
// (nur Beschwerden, Ersatz-Dienst), Löschen, Knopf-Längen, Einbau im Webhook/Lead-Agent, keine Gesundheitsdaten im Log.

const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');

const storePath = require.resolve(path.join(ROOT, 'lib/store.js'));
const DB = new Map();
function fakePipeline(cmds) {
  return Promise.resolve((cmds || []).map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') return DB.has(c[1]) ? DB.get(c[1]) : null;
    if (op === 'SET') { DB.set(c[1], c[2]); return 'OK'; }
    if (op === 'DEL') { const had = DB.delete(c[1]); return had ? 1 : 0; }
    if (op === 'EXPIRE') return 1;
    return null;
  }));
}
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { hasStore: true, redisPipeline: fakePipeline } };

// Posteingang ersetzen: Notizen + Team-Alarm mitschreiben
const inboxPath = require.resolve(path.join(ROOT, 'lib/inbox.js'));
const NOTES = [], ALERTS = [];
require.cache[inboxPath] = { id: inboxPath, filename: inboxPath, loaded: true, exports: {
  addNote: async (m, v, n) => { NOTES.push({ m, v, text: n.text }); return {}; },
  alertTeam: async (m, v, g) => { ALERTS.push({ m, v, g }); return {}; },
  reply: async () => ({}), get: async () => null, save: async () => ({}),
} };

const PV = require(path.join(ROOT, 'lib/waPtVorab.js'));
const Priv = require(path.join(ROOT, 'lib/privacy.js'));

let pass = true;
const ok = (l, c) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l); };
const LOGS = [];
const origLog = console.log;
function mitschneiden(on) { console.log = on ? function () { LOGS.push(Array.from(arguments).join(' ')); origLog.apply(console, arguments); } : origLog; }

async function schritt(phone, text, payload, extra) {
  return PV.turn(Object.assign({ phone, text: text || '', payload: payload || '', memberId: 'wa' + phone, vorgangId: 'v1' }, extra || {}));
}
function idOf(r, title) { const o = (r.reply.options || []).find((x) => x.title === title); return o ? o.id : ''; }

async function run() {
  delete process.env.WA_ECHTE_KI;
  delete process.env.WA_PT_VORAB;
  ok('0 Schalter aus → nichts, auch nicht „Vorab-Fragen“', !(await schritt('4915100000001', 'Vorab-Fragen')).handled && (await PV.angebot('4915100000001')) === null);

  process.env.WA_PT_VORAB = '1';
  mitschneiden(true);

  // ── Knopf-Regeln ──
  const alle = ['angebot', 'ziele', 'erfahrung', 'einwilligung', 'beschwerden', 'seite', 'beschreibung', 'herz', 'medis', 'medisText', 'schwanger']
    .map((s) => PV.question({ step: s, beschwerden: [{ k: 'knie', name: 'Knie' }] }));
  ok('1 jede Frage hat 2–10 Knöpfe', alle.every((q) => q && q.options.length >= 2 && q.options.length <= 10));
  ok('2 Quick-Reply (≤3) Titel ≤ 20, Listen ≤ 24 Zeichen', alle.every((q) => q.options.every((o) => o.title.length <= (q.options.length <= 3 ? 20 : 24))));
  ok('3 Einwilligungstext = Nachweistext (eine Quelle)', PV.TXT.einwilligung === Priv.definition('wa_pt_vorab').text);
  ok('4 Einwilligung nennt Gesundheitsdaten, MyWellness, KI, keine Diagnose, Löschen', /Gesundheitsdaten/.test(PV.TXT.einwilligung) && /MyWellness/.test(PV.TXT.einwilligung) && /KI/.test(PV.TXT.einwilligung) && /keine Diagnose/.test(PV.TXT.einwilligung) && /Angaben löschen/.test(PV.TXT.einwilligung));

  // ── A: voller Weg mit Einwilligung, Warnzeichen, MyWellness ──
  const A = '4915100000010';
  await PV.merkeBuchung(A, { offen: true, ml: '1219999999', vorname: 'Test', nachname: 'Person', trialAt: Date.now() + 86400000 });
  const q0 = await PV.angebot(A);
  ok('5 Angebot mit [Ja, gern] [Lieber nicht]', q0 && /vorab ein paar kurze Fragen/.test(q0.body) && q0.options.map((o) => o.title).join('|') === 'Ja, gern|Lieber nicht');
  ok('6 Angebot nie doppelt', (await PV.angebot(A)) === null);
  let r = await schritt(A, 'Ja, gern', 'ptv:angebot:0');
  ok('7 Ja → Ziele (Mehrfach, Überspringen)', r.handled && /erreichen/.test(r.reply.body) && r.reply.options.some((o) => o.title === 'Überspringen'));
  r = await schritt(A, 'Abnehmen', idOf(r, 'Abnehmen'));
  ok('8 Ziel gewählt → gleiche Frage mit „Notiert“ + Fertig, ohne das gewählte', /Notiert: Abnehmen/.test(r.reply.body) && r.reply.options.some((o) => o.title === 'Fertig') && !r.reply.options.some((o) => o.title === 'Abnehmen'));
  r = await schritt(A, 'Rücken stärken', '');
  ok('9 zweites Ziel per Text', /Abnehmen, Rücken stärken/.test(r.reply.body));
  r = await schritt(A, 'Fertig', '');
  ok('10 Fertig → Erfahrung', /Trainingserfahrung/.test(r.reply.body));
  r = await schritt(A, '1', '');
  ok('11 Nummer „1“ → Neu dabei → Einwilligung', /Gesundheitsdaten/.test(r.reply.body) && r.reply.options.length === 2);
  r = await schritt(A, 'Ja, einverstanden', 'ptv:einwilligung:0');
  const con = await Priv.listConsents('wa' + A);
  ok('12 Einwilligung ja → Nachweis gespeichert + Beschwerden-Frage', con.some((c) => c.type === 'wa_pt_vorab' && c.granted === true) && /Beschwerden/.test(r.reply.body) && r.reply.options[0].title === 'Keine Beschwerden');
  r = await schritt(A, 'Knie', idOf(r, 'Knie'));
  r = await schritt(A, 'Rücken', idOf(r, 'Rücken'));
  ok('13 Mehrfach-Beschwerden → Notiert: Knie, Rücken', /Notiert: Knie, Rücken/.test(r.reply.body));
  r = await schritt(A, 'fertig', '');
  ok('14 Fertig → Seite fürs Knie', /Seite.*Knie/.test(r.reply.body) && r.reply.options.map((o) => o.title).join('|') === 'Links|Rechts|Beide');
  r = await schritt(A, 'rechts', '');
  ok('15 Seite → kurze Beschreibung (Freitext)', /was genau los ist/.test(r.reply.body));
  r = await schritt(A, 'Bandscheibenvorfall vor 3 Monaten, Knie nach OP', '');
  ok('16 Freitext → Herz-Frage', /Herz-Kreislauf/.test(r.reply.body));
  r = await schritt(A, 'nein', '');
  ok('17 nein → Medikamente', /Medikamente/.test(r.reply.body));
  r = await schritt(A, 'Ja', 'ptv:medis:1');
  ok('18 Medikamente ja → Stichwort', /Welche Art Medikament/.test(r.reply.body));
  r = await schritt(A, 'Überspringen', 'ptv:medisText:s');
  ok('19 Überspringen → Schwangerschaft', /schwanger/.test(r.reply.body));
  const CALLS = [];
  process.env.WA_PT_VORAB_MW = '1'; process.env.MW_BESCHWERDE_URL = 'http://127.0.0.1:1/beschwerden'; process.env.MW_BESCHWERDE_TOKEN = 'x';
  const fetchFn = async (u, o) => { CALLS.push(JSON.parse(o.body)); return { status: 200, json: async () => ({ ok: true, eintraege: [] }) }; };
  r = await schritt(A, 'Nein/trifft nicht zu', 'ptv:schwanger:0', { fetchFn, warteMw: true });
  ok('20 Ende: Danke + Zusammenfassung + Hinweis keine ärztliche Betreuung', r.fertig && /Danke dir/.test(r.reply.body) && /Das habe ich für deinen Trainer notiert/.test(r.reply.body) && /keine ärztliche Betreuung/.test(r.reply.body));
  ok('21 Warnzeichen (Bandscheibenvorfall/OP) → Arzt-Hinweis, keine Diagnose', /mit deinem Arzt abzuklären/.test(r.reply.body) && r.warn.length === 1 && !/Diagnose:/.test(r.reply.body));
  ok('22 Team-Info: Notiz mit Zielen/Beschwerden + Alarm', NOTES.some((n) => /Ziele: Abnehmen, Rücken stärken/.test(n.text) && /Knie rechts/.test(n.text) && /⚠️/.test(n.text)) && ALERTS.length === 1);
  ok('23 MyWellness: nur Beschwerden (Knie rechts + unterer Rücken), Name/ML vom Server', CALLS.length === 2 && CALLS.every((c) => c.aktion === 'setzen' && c.ml === '1219999999' && c.nachname === 'Person') && CALLS.some((c) => c.stelle === 'KneeRight' && c.art === 'gelenk') && CALLS.some((c) => c.stelle === 'LowerBack' && c.art === 'muskel'));
  ok('24 MyWellness-Vermerk: „Laut Kunde … Keine ärztliche Angabe“, Herz/Medis nie', CALLS.every((c) => /^Laut Kunde vor Probetraining/.test(c.vermerk) && /Keine ärztliche Angabe/.test(c.vermerk) && !/Medikament|Herz/.test(c.vermerk)));
  const info = JSON.parse(DB.get(PV.K.info(A)));
  ok('25 Ergebnis gespeichert (Termin, ML, mw-Ergebnis)', info.ml === '1219999999' && info.termin && info.mw.length === 2 && info.mw.every((m) => m.ok));
  const liste = await PV.liste(Date.now(), Date.now() + 2 * 86400000);
  ok('26 Liste für Ausdruck: Eintrag mit Trainer-Text, ohne Rufnummer', liste.length === 1 && /Vorab-Angaben/.test(liste[0].text) && JSON.stringify(liste).indexOf(A) < 0);
  r = await schritt(A, 'Meine Angaben', '');
  ok('27 „Meine Angaben“ zeigt Zusammenfassung', r.handled && /Knie rechts/.test(r.reply.body));
  CALLS.length = 0;
  r = await schritt(A, 'Angaben löschen', '', { fetchFn });
  const con2 = await Priv.listConsents('wa' + A);
  ok('28 Löschen: Angaben weg, MyWellness-Vermerke entfernt, Widerruf gespeichert', r.handled && !DB.get(PV.K.info(A)) && CALLS.length === 2 && CALLS.every((c) => c.aktion === 'entfernen') && con2.some((c) => c.type === 'wa_pt_vorab' && c.granted === false));
  ok('29 Nach Abschluss kein Abfangen normaler Nachrichten', !(await schritt(A, 'Wann habt ihr heute auf?', '')).handled);

  // ── B: Einwilligung abgelehnt ──
  const B = '4915100000020'; NOTES.length = 0; ALERTS.length = 0; CALLS.length = 0;
  await PV.angebot(B);
  await schritt(B, 'ja', '');
  await schritt(B, 'Muskelaufbau', '');
  await schritt(B, 'fertig', '');
  await schritt(B, 'Erfahren', '');
  r = await schritt(B, 'Nein, lieber nicht', 'ptv:einwilligung:1', { fetchFn, warteMw: true });
  const iB = JSON.parse(DB.get(PV.K.info(B)));
  ok('30 Einwilligung nein → sofort Ende, „Gesundheitsfragen weg“, keine Gesundheitsdaten', r.fertig && /Gesundheitsfragen weg/.test(r.reply.body) && !iB.gesundheit && iB.einwilligung === 'nein');
  ok('31 … Ziele bleiben, Notiz „bitte vor Ort fragen“, kein MyWellness, kein Alarm', iB.ziele[0] === 'Muskelaufbau' && NOTES.some((n) => /keine Einwilligung/.test(n.text)) && CALLS.length === 0 && ALERTS.length === 0);
  ok('32 kein Hinweis „keine ärztliche Betreuung“ ohne Gesundheitsfragen', !/keine ärztliche Betreuung/.test(r.reply.body));

  // ── C: Angebot abgelehnt, Später/weiter, Überspringen, Herz ja ──
  const C = '4915100000030';
  await PV.angebot(C);
  r = await schritt(C, 'Lieber nicht', 'ptv:angebot:1');
  ok('33 Lieber nicht → freundlich beendet, nichts gespeichert', r.handled && /kein Problem/.test(r.reply.body) && !DB.get(PV.K.info(C)));
  r = await schritt(C, 'Vorab-Fragen', '');
  ok('34 „Vorab-Fragen“ startet trotzdem neu bei den Zielen', r.handled && /erreichen/.test(r.reply.body));
  r = await schritt(C, 'Später', '');
  ok('35 Später → Pause', /weiter/.test(r.reply.body));
  ok('36 in der Pause normale Nachricht nicht abgefangen', !(await schritt(C, 'Habt ihr Parkplätze?', '')).handled);
  r = await schritt(C, 'weiter', '');
  ok('37 „weiter“ → gleiche Frage zurück', /erreichen/.test(r.reply.body));
  r = await schritt(C, 'Überspringen', 'ptv:ziele:s');
  r = await schritt(C, 'weiter', '');
  ok('38 Ziele + Erfahrung übersprungen → Einwilligung', /einverstanden/.test(r.reply.body));
  r = await schritt(C, 'ja', '');
  r = await schritt(C, 'Keine Beschwerden', 'ptv:beschwerden:k');
  ok('39 Keine Beschwerden → direkt Herz (keine Seite/Beschreibung)', /Herz-Kreislauf/.test(r.reply.body));
  r = await schritt(C, 'ja', '');
  r = await schritt(C, 'nein', '');
  r = await schritt(C, 'nein', '');
  ok('40 Herz ja → Warnzeichen, Arzt-Hinweis', r.fertig && r.warn.indexOf('Herz-Kreislauf') >= 0 && /Arzt/.test(r.reply.body));

  // ── D: Vorlage (Entwurf) Knöpfe, alte Frage, Abbruch behält Ziele ──
  const D = '4915100000040';
  r = await schritt(D, '', 'fi_pt_vorab_v1_2');
  ok('41 Vorlagen-Knopf 2 → beendet', r.handled && /kein Problem/.test(r.reply.body));
  r = await schritt(D, '', 'fi_pt_vorab_v1_1');
  ok('42 Vorlagen-Knopf 1 → Ziele', r.handled && /erreichen/.test(r.reply.body));
  await schritt(D, 'Ausdauer', '');
  r = await schritt(D, 'stopp', '');
  ok('43 Stopp mitten drin → beendet, Ziele bleiben für den Trainer', r.handled && JSON.parse(DB.get(PV.K.info(D))).ziele[0] === 'Ausdauer');
  const E = '4915100000050';
  await PV.angebot(E);
  const stE = JSON.parse(DB.get(PV.K.st(E))); stE.at = Date.now() - 40 * 3600 * 1000; DB.set(PV.K.st(E), JSON.stringify(stE));
  ok('44 alte Frage (> 36 h): „ja“ ohne Knopf wird nicht abgefangen', !(await schritt(E, 'ja', '')).handled);
  ok('45 … der Knopf selbst geht noch', (await schritt(E, 'Ja, gern', 'ptv:angebot:0')).handled);

  // ── F: freie Antwort ohne KI → Zwischenfrage, Stand pausiert ──
  const F = '4915100000060';
  await PV.angebot(F); await schritt(F, 'ja', '');
  r = await schritt(F, 'Muss ich Handtuch mitbringen?', '');
  ok('46 Zwischenfrage → nicht abgefangen (normal beantworten), „weiter“ holt die Frage zurück', !r.handled && r.zwischenfrage && /erreichen/.test((await schritt(F, 'weiter', '')).reply.body));

  // ── nachFrage (zurückgestelltes Angebot) ──
  const G = '4915100000070';
  await PV.merkeBuchung(G, { offen: true, ml: '1', vorname: 'A', nachname: 'B', trialAt: Date.now() + 3600000 });
  const WA = require(path.join(ROOT, 'lib/whatsapp.js'));
  const SENT = []; const oT = WA.sendText, oB = WA.sendButtons;
  WA.sendText = async (to, t) => { SENT.push({ to, t }); return { ok: true }; };
  WA.sendButtons = async (to, c) => { SENT.push({ to, c }); return { ok: true }; };
  const g1 = await PV.nachFrage(G, 'waG', 'vG');
  const g2 = await PV.nachFrage(G, 'waG', 'vG');
  WA.sendText = oT; WA.sendButtons = oB;
  ok('47 nachFrage: genau einmal gesendet', g1 === true && g2 === false && SENT.length === 1);
  const H = '4915100000080';
  await PV.merkeBuchung(H, { offen: true, trialAt: Date.now() - 3600000 });
  ok('48 nachFrage: Termin vorbei → nichts', (await PV.nachFrage(H, 'waH', 'vH')) === false);

  // ── echte KI (Ersatz für lib/waVerstehen): freie Antworten deuten, Notiz merken, unklar → nachfragen ──
  const vPath = require.resolve(path.join(ROOT, 'lib/waVerstehen.js'));
  require.cache[vPath] = { id: vPath, filename: vPath, loaded: true, exports: {
    on: () => true, TXT: { dank: 'Gern geschehen! 😊', unklar: 'Das habe ich noch nicht ganz verstanden 🙂' },
    bestaetigung: (d) => d.titel ? 'Alles klar, „' + d.titel + '“.' : 'Danke, das merke ich mir.',
    deuten: async (o) => {
      if (/anf[aä]nger/i.test(o.text)) return { art: 'option', option: 0, titel: o.optionen[0], notiz: '' };
      if (/schulter.*zieht/i.test(o.text)) return { art: 'option', option: o.optionen.indexOf('Schulter'), titel: 'Schulter', notiz: 'zieht beim Überkopf' };
      if (/hmm/i.test(o.text)) return { art: 'unklar', antwort: '' };
      return { art: 'frage' };
    },
  } };
  const KI = '4915100000090';
  await PV.angebot(KI); await schritt(KI, 'ja', ''); await schritt(KI, 'fertig', '');
  r = await schritt(KI, 'bin eher Anfänger', '');
  ok('47a KI: „eher Anfänger“ → Neu dabei, Bestätigung + nächste Frage', r.handled && /Alles klar, „Neu dabei“/.test(r.reply.body) && /einverstanden/.test(r.reply.body));
  await schritt(KI, 'ja', '');
  r = await schritt(KI, 'die Schulter zieht manchmal', '');
  const stKI = JSON.parse(DB.get(PV.K.st(KI)));
  ok('47b KI: Beschwerde erkannt + Notiz nur mit Einwilligung gemerkt', /Notiert: Schulter/.test(r.reply.body) && stKI.notizen[0] === 'zieht beim Überkopf');
  r = await schritt(KI, 'hmm', '');
  ok('47c KI unklar → Nachfrage mit denselben Knöpfen', r.handled && /nicht ganz verstanden/.test(r.reply.body) && r.reply.options.some((o) => o.title === 'Fertig'));
  delete require.cache[vPath];

  mitschneiden(false);
  const logText = LOGS.filter((l) => /\[pt-vorab\]/.test(l)).join('\n');
  ok('49 Log ohne Gesundheitsdaten, Namen oder Nummern', logText.length > 0 && !/Bandscheibe|Knie|Person|4915100/.test(logText));

  // ── Einbau ──
  const src = fs.readFileSync(path.join(ROOT, 'api/whatsapp-twilio.js'), 'utf8');
  const iP = src.indexOf("require('../lib/waPtVorab').turn("), iJ = src.indexOf('Journeys.onInbound(');
  ok('50 Webhook: Vorab-Ablauf VOR Journeys.onInbound, nur mit Schalter und ohne Übernahme', iP > 0 && iJ > 0 && iP < iJ && /WA_PT_VORAB === '1' && !\(v\.takeover && v\.takeover\.by\)/.test(src));
  ok('51 Webhook: nach beantworteter Werbe-Frage → nachFrage', /optin_no'\) && process\.env\.WA_PT_VORAB === '1'\) \{ try \{ await require\('\.\.\/lib\/waPtVorab'\)\.nachFrage/.test(src));
  const lt = fs.readFileSync(path.join(ROOT, 'lib/journeys/leadtools.js'), 'utf8');
  ok('52 Buchung merkt Termin + Magicline-Id (Rufnummer vom Webhook, nie vom Modell)', /PV\.merkeBuchung\(phone, \{ offen: true, ml: r\.customerId/.test(lt));
  const lc = fs.readFileSync(path.join(ROOT, 'lib/journeys/leadchat.js'), 'utf8');
  ok('53 Lead-Agent: Angebot erst, wenn keine andere Frage offen ist', (lc.match(/waPtVorab'\)\.nachFrage/g) || []).length === 3);   // A-0596: dritte Stelle = nach dem Begleit-Link, nur ohne offene Werbe-Frage

  delete process.env.WA_PT_VORAB; delete process.env.WA_PT_VORAB_MW; delete process.env.MW_BESCHWERDE_URL; delete process.env.MW_BESCHWERDE_TOKEN;
  console.log(pass ? '\nwa-pt-vorab-a0478: alle Prüfungen bestanden' : '\nwa-pt-vorab-a0478: FEHLER');
  process.exit(pass ? 0 : 1);
}
run().catch((e) => { console.log = origLog; console.error(e); process.exit(1); });
