'use strict';
// A-0571 (Markus 22.12.2026: „Check mal die Konversation mit Sascha, da ist einiges schief gelaufen“). Der Verlauf in Kurzform:
// Terminwunsch 29.01. 9:30 → „ausgebucht“ (falsch: Kalender mit unbekannter Terminart gar nicht gelesen), „29.01. ist ein Mittwoch“
// (falsch: Freitag), „Schreib mir ‚freie Termine‘“, zwei widersprüchliche Antworten auf zwei schnelle Nachrichten, „Und zurück zu
// unserer Frage“ mit dem ganzen Hinweistext, und der Verschiebewunsch kam nie beim Team an.
process.env.WA_TERMIN_PRUEFUNG = '1';
process.env.FINN_AGENTS = '1';
process.env.WA_ECHTE_KI = '1';
['MAGICLINE_MODE', 'WA_UEBERLENA', 'WA_WAHRHEIT', 'WA_KNOEPFE', 'WA_MENUE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_BETREUUNG', 'WA_KENNENLERNEN', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_GANZHEITLICH'].forEach((k) => { delete process.env[k]; });
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const JETZT = Date.parse('2026-12-22T11:20:00Z');
Date.now = () => JETZT;

// ── Magicline nachgebaut: Terminarten wie im Studio, freie Zeiten an allen Werktagen außer 03.02. ──
const ARTEN = [{ id: 1211232710, title: 'Gesundheits-Check-Up / Inbody Analyse', duration: 60 }, { id: 1210192880, title: 'Trainingsplanung', duration: 60 },
  { id: 1213391510, title: 'Biocircuit Einweisung', duration: 60 }, { id: 1219867340, title: 'Besprechung Stoffwechselanalyse', duration: 30 }];
let slotRufe = []; let typRufe = 0; let kalenderKaputt = false; let fensterKaputt = null; let typenKaputt = false;
const ZEITEN = ['09:30', '10:30', '11:30', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'];
const plus = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const M = {
  rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => ({ id: 4711 }), findAllByPhone: async () => [],
  bearer: () => 'tok', getSession: async () => ({ id: 4711 }),
  ml: async (method, p) => {
    if (/\/appointments\/bookable\?/.test(p)) { typRufe++; return typenKaputt ? { status: 500, json: null } : { status: 200, json: { result: ARTEN } }; }
    const m = p.match(/bookable\/(\d+)\/slots\?daysAhead=6&slotWindowStartDate=([\d-]+)/);
    if (m) {
      slotRufe.push(m[2]);
      if (kalenderKaputt || fensterKaputt === m[2]) return { status: 503, json: null };
      if (!ARTEN.some((a) => String(a.id) === m[1])) return { status: 404, json: { error: 'x' } };
      const out = [];
      for (let i = 0; i < 6; i++) { const d = plus(m[2], i), wt = new Date(d + 'T12:00:00Z').getUTCDay(); if (wt === 0 || wt === 6 || d === '2027-02-03') continue;
        ZEITEN.forEach((z) => out.push({ startDateTime: d + 'T' + z + ':00+01:00', endDateTime: d + 'T' + String(+z.slice(0, 2) + 1).padStart(2, '0') + z.slice(2) + ':00+01:00', instructors: [{ id: 5, publicName: 'T' }] })); }
      return { status: 200, json: out };
    }
    if (/\/appointments\/booking\?customerId/.test(p)) return { status: 200, json: [] };
    return { status: 404, json: null };
  },
};
inject('lib/members.js', M);
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
inject('lib/studioHours.js', { fetchHours: async () => ({ available: false }) });
const alarme = []; let vorgang = null; let abgelegt = [];
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (m, v, g) => { alarme.push(g); return {}; }, reply: async (m, v, t) => { abgelegt.push(t); return {}; }, appendSend: async () => ({}), get: async () => vorgang, save: async () => ({}) });
const sent = []; let sendeDauer = 0;
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { if (sendeDauer) await new Promise((r) => setTimeout(r, sendeDauer)); sent.push({ text, buttons: o && o.buttons ? o.buttons : null }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
let antwort = null; const gefragt = []; let denkt = 0; let laufend = 0, maxLaufend = 0;
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { gefragt.push(o); laufend++; maxLaufend = Math.max(maxLaufend, laufend); if (denkt) await new Promise((r) => setTimeout(r, denkt)); laufend--; return { handled: true, text: typeof antwort === 'function' ? antwort(o) : antwort, agent: 'appointment' }; } });
global.fetch = async () => { throw new Error('kein Netz im Test'); };

const B = require('../lib/bookable');
const TP = require('../lib/terminPruefung');
const KV = require('../lib/finn/kv');
const Tools = require('../lib/finn/tools');
const Runtime = require('../lib/finn/router');
const WA = require('../lib/waAssistant');
const WAC = require('../lib/waContext');
const EK = require('../lib/waVerstehen');
const W = require('../lib/wahrheitsSchutz');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const ID = 4711;
const member = { actor: { kind: 'member', id: String(ID) }, channel: 'whatsapp', agent: 'appointment' };
const finde = (args) => Tools.get('find_appointment_slots').run(member, args);
const neu = async () => { for (const k of [TP.SLOT_KEY(ID), TP.TAGE_KEY(ID), TP.BUCH_KEY(ID), 'tm:verschieb:' + ID]) await KV.set(k, 'null', 60); await WAC.clearOpen(ID); sent.length = 0; alarme.length = 0; gefragt.length = 0; slotRufe = []; abgelegt = []; };
const rede = (text, hist) => WA.handleInbound({ req: { headers: {} }, memberId: ID, msg: { from: '49150000000', text, id: 'm' + Math.random() }, vorgang: { id: 'V1', messages: (hist || []).map((h) => ({ from: h[0], text: h[1], at: new Date(JETZT - 60000).toISOString() })) } });
const texte = () => sent.map((s) => s.text + ' ' + JSON.stringify(s.buttons || '')).join('\n');

(async () => {
  // ── (1) Unbekannte Terminart ist ein Fehler, nie eine leere Liste ──
  let r = await B.slotAbfrage('999999', ID, '2027-01-29', 1);
  ok(!r.ok && r.fehler === 'terminart_unklar' && r.arten.length === 4 && !slotRufe.length, '1a erfundene Zahl → Fehler mit echten Terminarten, kein Kalenderaufruf');
  r = await B.slotAbfrage('analyse', ID, '2027-01-29', 1);
  ok(!r.ok && r.fehler === 'terminart_unklar' && r.arten.length === 2, '1b „analyse“ passt auf zwei Arten → nachfragen, nicht raten');
  r = await B.slotAbfrage('inbody_analyse', ID, '2027-01-29', 1);
  ok(r.ok && r.art.id === '1211232710' && r.slots.some((s) => /2027-01-29T09:30/.test(s.start)), '1c eindeutiger Name → echte Terminart, 29.01. 9:30 ist frei');
  r = await B.slotAbfrage('123', ID, '2027-01-29', 1, 'Trainingsplanung');
  ok(r.ok && r.art.id === '1210192880', '1d falsche Id, aber richtiger Name → echte Terminart');
  kalenderKaputt = true; r = await B.slotAbfrage('1211232710', ID, '2027-01-29', 7); kalenderKaputt = false;
  ok(!r.ok && r.fehler === 'kalender', '1e Kalender nicht lesbar → Fehler');
  r = await B.slotAbfrage('1211232710', ID, '2027-02-03', 1);
  ok(r.ok && !r.slots.length && r.tage.join() === '2027-02-03' && r.voll.tage.length === 6 && r.voll.slots.length > 0, '1f genau der angefragte Tag, das ganze Fenster steht in voll');
  fensterKaputt = '2027-02-07'; r = await B.slotAbfrage('1211232710', ID, '2027-02-01', 12); fensterKaputt = null;
  ok(r.ok && r.lueckenhaft && r.tage.indexOf('2027-02-06') >= 0 && r.tage.indexOf('2027-02-07') < 0, '1g Teil nicht lesbar → diese Tage gelten nicht als gelesen');
  typenKaputt = true; const B2 = (() => { const p = require.resolve('../lib/bookable'); const alt = require.cache[p]; delete require.cache[p]; const x = require('../lib/bookable'); require.cache[p] = alt; return x; })();
  ok(!(await B2.slotAbfrage('analyse', ID, '2027-01-29', 1)).ok && (await B2.slotAbfrage('1211232710', ID, '2027-01-29', 1)).ok, '1h Terminarten nicht lesbar: Name → Fehler, echte Id → Kalender entscheidet'); typenKaputt = false;

  // Werkzeug des Termin-Agenten
  await neu();
  r = await finde({ typeId: 'analyse', startDate: '2027-01-29', days: 1 });
  ok(!r.ok && r.error === 'terminart_unklar' && /NICHT „ausgebucht“/.test(r.detail) && /1211232710/.test(r.detail), '1i Werkzeug meldet Fehler mit Klartext und echten Ids');
  ok(!(await KV.getJSON(TP.TAGE_KEY(ID))), '1j nichts als gelesen gemerkt');
  const bk = await Tools.get('book_appointment').resolve(member, { typeId: '999', start: '2027-01-29T09:30:00+01:00', title: 'Trainingsplanung' });
  ok(bk.args && bk.args.typeId === '1210192880', '1k Buchung nimmt immer die echte Terminart');
  ok(!(await Tools.get('book_appointment').resolve(member, { typeId: '999', start: 'x' })).args, '1l Buchung mit unbekannter Art → Rückfrage');

  // Mitglieder-Schnittstelle (App + Aktions-Agent)
  const api = require('../api/member/appointment-slots');
  const ruf = async (q) => { let body = ''; const res = { setHeader() {}, end(b) { body = b; }, statusCode: 0 }; await api({ url: '/api/member/appointment-slots?' + q, headers: {} }, res); return { status: res.statusCode, j: JSON.parse(body) }; };
  let a = await ruf('id=analyse&days=3'); ok(a.status === 400 && a.j.ok === false && a.j.error === 'bad_id' && a.j.types.length === 2, '1m Schnittstelle: unbekannte Art');
  kalenderKaputt = true; a = await ruf('id=1211232710&days=3'); kalenderKaputt = false; ok(a.j.ok === false && a.j.error === 'kalender', '1n Schnittstelle: Kalenderfehler ist nicht ok:true');
  a = await ruf('id=1211232710&days=1&start=2027-01-29'); ok(a.j.ok && a.j.slots.length === ZEITEN.length && a.j.type.id === '1211232710', '1o Schnittstelle: Startdatum');
  a = await ruf('id=1211232710&days=1&start=2020-01-01'); ok(a.j.ok && a.j.tage[0] >= '2026-12-22', '1p Vergangenheit → heute');

  process.env.WA_BUCHUNG_SICHER = '1';
  const bs = await require('../lib/buchungSicher').buchen(async (m, p) => (/bookable/.test(p) ? { ok: true, types: ARTEN } : { ok: false, error: 'kalender', slots: [] }), { bookableAppointmentId: '1211232710', startDateTime: '2027-01-29T09:30:00+01:00' }, { jetzt: JETZT });
  ok(!bs.ok && bs.grund === 'technik', '1q Buchung: Kalenderfehler ist nicht „nicht frei“'); delete process.env.WA_BUCHUNG_SICHER;

  // ── (2)+(3) Absage nur für wirklich gelesene Tage ──
  await neu();
  await finde({ typeId: '1211232710', title: 'Inbody', startDate: '2027-01-18', days: 3 });   // gelesen 18.–23.01., 29.01. NICHT dabei
  slotRufe = [];
  let g = await TP.guard(ID, 'Am 29.01. ist leider kein Termin frei.');
  ok(g.blocked && slotRufe.indexOf('2027-01-29') >= 0 && /Fr 29\.01\. 09:30 Uhr/.test(g.text) && !/vertan|Entschuldige/.test(g.text), '2a Saschas Fall: Lena schaut selbst nach und bietet den 29.01. an');
  g = await TP.guard(ID, 'Die erste Februarwoche ist komplett ausgebucht. Passt dir etwas ab dem 10.02.?');
  ok(g.blocked && /0[1-5]\.02\./.test(g.text), '2b „erste Februarwoche ausgebucht“ → echte Zeiten');
  g = await TP.guard(ID, 'Am 03.02. ist leider kein Termin frei.');
  ok(!g.blocked, '2c echte Absage (gelesen, nichts frei) geht unverändert raus');
  slotRufe = []; g = await TP.guard(ID, 'Am 03.02. ist leider nichts frei – passt dir der 04.02. um 10:30 Uhr?');
  ok(!g.blocked && !slotRufe.length, '2d schon gelesen → kein zweiter Aufruf');
  g = await TP.guard(ID, 'Am 29.01. um 9:30 Uhr ist frei. Soll ich buchen?'); ok(!g.blocked, '2e echte Zusage geht raus');
  g = await TP.guard(ID, 'Am Mittwoch, 17.02., ist vormittags 9:30 bis 12 Uhr noch etwas frei.');
  ok(!g.blocked, '3a Tag nicht im Speicher → nachgeladen; Zeitfenster ist keine Einzelzeit');
  g = await TP.guard(ID, 'Am 17.02. um 12:15 Uhr ist frei.'); ok(g.blocked && /Um 12:15 Uhr ist am Mi 17\.02\. leider kein Termin frei/.test(g.text), '3b erfundene Zeit bleibt gestoppt');
  await neu();
  g = await TP.guard(ID, 'Am 29.01. ist leider alles ausgebucht.');
  ok(g.blocked && !g.team && /Um welchen Termin geht es\?/.test(g.text) && /Trainingsplanung/.test(g.text) && /Fr 29\.01\./.test(g.text), '2f nie nachgesehen, Terminart unbekannt → nachfragen statt absagen');
  await finde({ typeId: '1211232710', startDate: '2027-01-25', days: 1 });
  kalenderKaputt = true; g = await TP.guard(ID, 'Am 05.02. ist leider ausgebucht.'); kalenderKaputt = false;
  ok(g.blocked && g.team && /Ich komme gerade nicht an den Kalender/.test(g.text), '2g Kalender kaputt → ehrlich + Team');
  for (const t of ['Du hast aktuell keinen Termin gebucht.', 'Falls am 29.01. nichts frei ist, sag Bescheid.', 'Für das Probetraining ist am Samstag kein Termin mehr frei.', 'Der Shaker ist leider nicht mehr verfügbar.', 'Am 24.12. haben wir nur bis 15 Uhr offen.'])
    ok(!(await TP.guard(ID, t)).blocked, '2h keine Kalender-Absage: ' + t);
  await neu(); await finde({ typeId: '1211232710', startDate: '2027-01-04', days: 21 });
  await finde({ typeId: '1211232710', startDate: '2027-01-25', days: 21 });
  await finde({ typeId: '1210192880', startDate: '2027-01-04', days: 21 });
  const st = await KV.getJSON(TP.TAGE_KEY(ID)); const sl = await KV.getJSON(TP.SLOT_KEY(ID));
  ok(sl.length <= 400 && sl.some((s) => /2027-01-22/.test(s.start) && s.a === '1210192880'), '3c Speicher fasst einen ganzen Zeitraum');
  ok(st.tage['1211232710'].every((d) => [0, 6].indexOf(new Date(d + 'T12:00:00Z').getUTCDay()) >= 0 || d === '2027-02-03' || sl.some((s) => s.a === '1211232710' && s.start.indexOf(d) === 0)), '3d aus dem Speicher gefallene Tage gelten nicht als gelesen');

  // ── (4) Auswahl über alle Tage verteilt, Übersicht vollständig ──
  await neu(); r = await finde({ typeId: '1211232710', startDate: '2027-01-25', days: 21 });
  ok(r.data.length === 16 && /2027-02-1[0-4]/.test(r.data[r.data.length - 1].start) && r.info.alleZeiten.some((z) => /^Mi 10\.02\. 09:30/.test(z)) && /Auswahl/.test(r.info.hinweis), '4a letzter Tag ist sichtbar');
  ok(JSON.stringify({ ok: true, data: r.data, info: r.info }).length < 3500, '4b passt in das Werkzeug-Ergebnis');
  r = await finde({ typeId: '1211232710', startDate: '2027-02-03', days: 1 });
  ok(r.ok && !r.data.length && /nichts frei/.test(r.info.hinweis) && /Mi 03\.02\./.test(r.info.gelesen) && r.info.danachFrei[0] === 'Do 04.02. 09:30', '4c wirklich voll → klar benannt, nur für diesen Tag');

  // ── (5) Wochentag ──
  const wt = (t) => W.pruefe(t, { jetzt: JETZT, quelle: { openingHours: {} } });
  ok(!wt('Der 29.01. ist ein **Mittwoch**.').ok && /Freitag/.test(wt('Der 29.01. ist ein **Mittwoch**.').text) && !wt('Der 29. Januar ist ein Mittwoch.').ok && wt('Der 29.01. ist ein **Freitag**.').ok, '5a Fettdruck und Monatsname');
  process.env.WA_UEBERLENA = 'an';
  const AI = require('../lib/ai'); AI.hasAI = true;
  let fassung = 'Der 29.01. ist ein **Mittwoch**. Da haben wir ab 9:30 Uhr offen.';
  AI.messagesRaw = async (o) => { const w = o.tools && o.tools[0] && o.tools[0].name; return w === 'urteil' ? { ok: true, content: [{ type: 'tool_use', id: 'u', name: 'urteil', input: { ergebnis: 'KORRIGIEREN', punkt: '1', grund: 'x', fassung: fassung, text: fassung } }], usage: {} } : { ok: false, error: 'aus' }; };
  const UL = require('../lib/ueberLena'); UL.beginTurn(ID, { frage: '29.01. meinte ich', kanal: 'whatsapp' });
  let u = await UL.pruefe({ memberId: ID, text: 'Der 29.01. ist ein Freitag. Da haben wir ab 9:30 Uhr offen.', author: 'Lena' });
  ok(u.text === 'Der 29.01. ist ein **Freitag**. Da haben wir ab 9:30 Uhr offen.' && !u.stopp, '5b falscher Wochentag in der Korrektur wird berichtigt ' + u.aktion);
  fassung = 'Mittwoch passt: Der 29.01. ist ein Mittwoch.'; u = await UL.pruefe({ memberId: ID, text: 'Der 29.01. ist ein Freitag.', author: 'Lena' });
  ok(!/29\.01\. ist ein Mittwoch/.test(u.text), '5c nicht eindeutig → Fassung gilt nicht');
  fassung = 'So machen wir das: Sonntag, den 29.01. um 9:30 Uhr.'; u = await UL.pruefe({ memberId: ID, text: 'Am 29.01. um 9:30 Uhr.', author: 'Lena' });
  ok(/^So machen wir das: Freitag, den 29\.01\./.test(u.text), 'R9 „So“ am Satzanfang bleibt ' + u.text);
  UL.endTurn(ID); delete process.env.WA_UEBERLENA; AI.messagesRaw = async () => ({ ok: false, error: 'aus' });

  // ── (6) Tag + Uhrzeit im Termin-Gespräch → Termin-Agent, nicht der Werte-Weg ──
  const Router = Runtime; const S = 'Das ist ein Freitag, oder? 9:30 Uhr wäre super';
  const mit = Router.route(S, Object.assign({ terminKontext: true }, member), { agent: 'concierge' });
  ok(mit.agent === 'appointment' && mit.reason === 'termin_kontext', '6a mit Termin-Kontext → Termin-Agent');
  ok(Router.route(S, member, { agent: 'concierge' }).agent === 'concierge', '6b ohne Kontext unverändert');
  ok(Router.route('Ich möchte am 29.01. kündigen', Object.assign({ terminKontext: true }, member), null).agent !== 'appointment', '6c feste Regeln haben Vorrang');
  process.env.WA_MITGLIEDSDATEN = '1'; await neu();
  await finde({ typeId: '1211232710', startDate: '2027-01-29', days: 1 });
  antwort = 'Am Fr 29.01. um 09:30 Uhr ist frei. Schau auch in deine Technogym App für deinen Trainingsplan. Soll ich buchen?';
  await rede(S, [['member', 'Ich möchte einen Termin Ende Januar'], ['studio', 'Welcher Termin passt dir?']]);
  ok(gefragt.length === 1 && gefragt[0].terminKontext === true && sent.length === 1 && /29\.01\. um 09:30/.test(sent[0].text), '6d kein Umweg über die Werte ' + texte()); delete process.env.WA_MITGLIEDSDATEN;

  // ── (7) „Ich melde mich“ beendet die Frage; Hinweistext nie als offene Frage ──
  ok(EK.meldetSich('Da passt keiner von den Terminen. Ich melde mich nochmals') && EK.meldetSich('Ok dann melde ich mich wieder') && !EK.meldetSich('Habt ihr abends was? Ich melde mich sonst nochmal') && !EK.meldetSich('Ich melde mich gerade im Kurs an') && !EK.meldetSich('bitte melde dich nochmal'), '7a Erkennung');
  await neu(); await finde({ typeId: '1211232710', startDate: '2027-02-16', days: 2 });
  await WA.ownerReply(ID, 'V1', 'Am 17.02. ist leider alles ausgebucht.', 'Lena');
  const offen = (await WAC.load(ID)).open;
  ok(offen && offen.body === 'Welche Zeit passt dir?' && offen.options.length >= 2, '7b gemerkt wird nur die kurze Frage ' + JSON.stringify(offen));
  sent.length = 0; gefragt.length = 0;
  await rede('Da passt keiner von den Terminen. Ich melde mich nochmals', []);
  ok(sent.length === 1 && /kein Problem/.test(sent[0].text) && !/zurück zu unserer Frage|wirklich frei/.test(texte()) && !(await WAC.load(ID)).open, '7c kurze freundliche Antwort, Frage zu');

  // ── (8) Folgenachrichten nacheinander ──
  await neu(); denkt = 40; maxLaufend = 0; antwort = (o) => 'Antwort auf ' + o.text;
  await Promise.all([rede('Ja gerne das passt mir gut', []), rede('10.02. wäre mir recht', []), rede('Oder habt ihr sonst was', [])]);
  ok(maxLaufend === 1 && sent.length === 3 && /Ja gerne/.test(sent[0].text) && /10\.02\./.test(sent[1].text), '8a nie zwei Antworten gleichzeitig, Reihenfolge bleibt');
  maxLaufend = 0; await Promise.all([rede('Hallo zusammen ihr Lieben', []), WA.handleInbound({ req: { headers: {} }, memberId: 4712, msg: { from: '49150000001', text: 'Hallo zusammen ihr Lieben', id: 'x1' }, vorgang: { id: 'V2', messages: [] } })]);
  ok(maxLaufend === 2, '8b verschiedene Personen warten nicht aufeinander');
  sent.length = 0; abgelegt = []; const p1 = rede('Erste Nachricht von mir hier', []); vorgang = { id: 'V1', messages: [], takeover: { by: 'Team' } }; await Promise.all([p1, rede('Zweite Nachricht von mir', [])]); vorgang = null;
  ok(sent.length === 1 && abgelegt.indexOf('Zweite Nachricht von mir') >= 0, '8c Team hat inzwischen übernommen → Lena schweigt, Nachricht bleibt erhalten');
  denkt = 0;

  // ── (9) Verschiebewunsch ohne Termin im System → Team ──
  await neu(); await Tools.get('list_appointments').run(member, {}); antwort = 'Ich sehe gerade keine gebuchten Termine bei dir. Vielleicht hast du noch gar nicht gebucht?';
  await rede('Ich habe morgen einen Termin für eine Analyse und bin erkältet. Kann ich den verschieben?', []);
  ok(sent.length === 1 && /ans Team weitergegeben/.test(sent[0].text) && !/noch gar nicht gebucht/.test(sent[0].text) && alarme.length === 1, '9a ehrlich + Team wirklich benachrichtigt');
  await rede('Ich möchte den Termin verschieben', []); ok(alarme.length === 1, '9b Team nur einmal');
  await neu(); await rede('Habe ich einen Termin?', []); ok(alarme.length === 0 && /keine gebuchten Termine/.test(sent[0].text), '9c reine Auskunft bleibt');
  const la = await Tools.get('list_appointments').run(member, {}); ok(la.ok && la.info && /handoff_to_team/.test(la.info.hinweis), '9d Hinweis für das Modell');

  // ── (R) Review-Befunde ──
  await neu(); await Tools.get('list_appointments').run(member, {}); TP.vermerke(ID, 'geaendert');
  antwort = 'Dein Termin ist abgesagt. Du hast jetzt keine weiteren Termine gebucht.';
  await rede('Ich muss meinen Termin morgen leider absagen', []); ok(alarme.length === 0 && /ist abgesagt/.test(sent[0].text), 'R1 nach echter Absage bleibt die Bestätigung');
  await neu();
  const HARMLOS = ['Für das freie Training brauchst du keinen Termin, das ist während der Öffnungszeiten immer möglich.', 'Die Sauna ist am Montag leider nicht verfügbar.', 'Das Angebot ist leider schon weg, es galt nur bis Sonntag.',
    'Freitag ab 9:30 Uhr ist es meist nicht voll belegt.', 'Du hast noch keinen Termin bei uns, möchtest du mehr erfahren?', 'Du hast jetzt keine weiteren Termine gebucht.', 'Am Freitag ist abends oft alles voll.', 'In den nächsten 14 Tagen sehe ich keinen Termin bei dir.', 'Am Sonntag ist nach 15 Uhr kein Training mehr möglich.'];
  for (const t of HARMLOS) ok(!(await TP.guard(ID, t)).blocked, 'R2 harmlos: ' + t);
  await finde({ typeId: '1211232710', startDate: '2027-01-29', days: 1 });
  for (const t of HARMLOS.filter((x) => !/alles voll/.test(x))) ok(!(await TP.guard(ID, t)).blocked, 'R2b harmlos auch im Termin-Gespräch: ' + t);
  for (const t of ['Leider ist schon alles ausgebucht.', 'Da ist leider nichts mehr frei.', 'Am Freitag ist leider alles voll.', 'Am Freitag gibt es leider keine Termine.', 'Am 05.02. habe ich leider keinen Termin für dich.', 'Am 05.02. um 9:30 Uhr ist leider nicht verfügbar.'])
    ok((await TP.guard(ID, t)).blocked, 'R3 falsche Absage gestoppt: ' + t);
  for (const t of ['Ja, 10 Uhr passt, ich melde mich dann an der Theke', 'Ja buch das. Wenn was ist, melde ich mich nochmal', 'Ich melde mich bei euch ab, ich möchte kündigen', 'Der erste passt, ich melde mich dann']) ok(!EK.meldetSich(t), 'R4 kein Abschied: ' + t);
  ok(EK.meldetSich('Passt leider nicht, ich melde mich wieder') && !EK.meldetSich('Ich melde mich wieder', ['Ich melde mich wieder']), 'R4b');
  await neu(); await finde({ typeId: '1210192880', startDate: '2027-01-04', days: 1 }); await finde({ typeId: '1211232710', startDate: '2027-01-29', days: 1 });
  slotRufe = []; g = await TP.guard(ID, 'Am 05.01. um 12:15 Uhr ist frei.');
  ok(g.blocked && slotRufe.length === 1 && (await KV.getJSON(TP.TAGE_KEY(ID))).art.id === '1211232710', 'R6 erfundene Zeit → der Tag wird für die besprochene Terminart nachgelesen');
  { // gleicher Tag, zwei Terminarten im Speicher: angeboten wird nur die besprochene
    const gemischt = [{ start: '2027-01-05T08:00:00+01:00', end: '2027-01-05T09:00:00+01:00', a: '1210192880' }, { start: '2027-01-05T10:30:00+01:00', end: '2027-01-05T11:30:00+01:00', a: '1211232710' }];
    const alt = TP.alternativen({ slots: gemischt, jetzt: JETZT, abfrage: { art: { id: '1211232710', title: 'x' }, tage: {} } }, []);
    ok(alt.length === 1 && /10:30/.test(alt[0]), 'R6 Alternativen nur aus der besprochenen Terminart ' + JSON.stringify(alt));
  }
  await neu(); await finde({ typeId: '1211232710', startDate: '2027-02-03', days: 1 }); slotRufe = [];
  g = await TP.guard(ID, 'Für die Trainingsplanung ist am 04.02. leider nichts frei.'); ok(g.blocked && slotRufe.length === 1 && (await KV.getJSON(TP.TAGE_KEY(ID))).art.id === '1210192880', 'R6b Absage nennt andere Terminart → diese wird gelesen');
  process.env.WA_BUCHUNG_SICHER = '1';
  const b7 = await require('../lib/buchungSicher').buchen(async (m, p) => (/bookable/.test(p) ? { ok: true, types: ARTEN } : { ok: true, lueckenhaft: true, tage: ['2027-01-25'], slots: [{ start: '2027-01-25T09:30:00+01:00', end: '2027-01-25T10:30:00+01:00', instructorIds: [] }] }), { bookableAppointmentId: '1211232710', startDateTime: '2027-01-29T09:30:00+01:00' }, { jetzt: JETZT });
  ok(b7.grund === 'technik', 'R7 Wunschtag nicht lesbar'); delete process.env.WA_BUCHUNG_SICHER;
  { // R5: schnelles Foto darf laufenden Text nicht aus der Schlange werfen
    await neu(); maxLaufend = 0; laufend = 0; antwort = 'ok'; denkt = 200;
    const A1 = rede('Erster langer Text von mir', []); await new Promise((r2) => setTimeout(r2, 20));
    const F = WA.handleInbound({ req: { headers: {} }, memberId: ID, msg: { from: '49150000000', text: '', id: 'f1', image: { data: 'x', mediaType: 'image/jpeg' } }, vorgang: null });
    await F; await Promise.all([A1, rede('Dritter Text von mir danach', [])]); denkt = 0;
    ok(maxLaufend === 1, 'R5 Text C wartet weiter auf Text A');
  }

  // Kalender kaputt im echten Versandweg: Team wird benachrichtigt
  await neu(); await finde({ typeId: '1211232710', startDate: '2027-01-25', days: 1 }); kalenderKaputt = true;
  await WA.ownerReply(ID, 'V1', 'Am 05.02. ist leider ausgebucht.', 'Lena'); kalenderKaputt = false;
  ok(alarme.length === 1 && /ans Team weitergegeben/.test(sent[0].text), '10 Versprechen „ans Team“ wird eingelöst');

  // Schalter aus = alter Stand der Prüfung
  delete process.env.WA_TERMIN_PRUEFUNG; ok(!(await TP.guard(ID, 'Am 29.01. ist leider ausgebucht.')).blocked, '11 Schalter aus');
  console.log('sascha-a0571: ' + n + ' Prüfungen ok'); process.exit(0);
})().catch((e) => { console.error(e && e.message, (e && e.stack || '').split('\n').slice(1, 4).join('\n')); process.exit(1); });
