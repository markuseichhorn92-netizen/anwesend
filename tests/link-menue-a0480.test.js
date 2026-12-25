'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0480 Nach dem Link: Menü + Folge-Knöpfe, Bericht-Link 7 Tage mehrfach (Markus 19.12.2026 ~09:10: „Sie hat jetzt den Link
// geschickt, aber am Ende nicht nochmal das Menü präsentiert … Menü und Antwort-Knöpfe fehlen. Und der Link soll länger gültig
// sein, nicht nur einmal“). Geprüft: Regressionsfall 19.12. 09:06 (Bericht-Link als fester Ablauf ohne Knöpfe), Regel für alle
// Link-Antworten (Bericht, Selbstbedienung, Menü-Links, Plan), Ausnahmen (Rückfrage, Team, System, Fenster zu, Interessent),
// Eingang der Folge-Knöpfe (Kennung, Titel, Nummer, Menü-Nummer), Website-Chat, Ansichts-Links mehrfach (7 Tage, Geburtsdatum
// jedes Mal, Zähler, Fehlversuche) vs. Aktions-Links einmalig, Bericht-Speicher 7 Tage, Texte. Kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_ECHTE_KI', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF',
  'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER',
  'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'WA_LINK_FOLGE', 'ACTION_LINK_MEHRFACH', 'ACTION_LINK_VIEW_DAYS', 'BERICHT_TTL_H',
  'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217025582, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
const PHONE = '4915100000000', ANDERE = '4915199999999';
const sessions = [];
const isoDate = (s) => { const t = String(s || ''); let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (m) return m[1] + '-' + m[2] + '-' + m[3]; m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(t); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
inject('lib/members.js', { rateLimit: async () => true, createSession: async (id, ttl, o) => { sessions.push({ id, ttl, o }); return 'sess' + sessions.length; }, destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [], isoDate });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
let vPhone = PHONE, takeover = null;
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async () => ({}), reply: async () => ({}), appendSend: async () => ({}),
  get: async () => ({ id: 'V1', phone: vPhone, takeover: takeover }), save: async () => ({}) });
let fenster = 'open';
inject('lib/journeys/window.js', { state: async () => fenster, isOpen: async () => fenster === 'open', touch: async () => {} });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('api/member/coach.js', { memberDetails: async () => ({ text: 'Vertrag: aktiv' }) });
const agentAufrufe = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentAufrufe.push(o); return { handled: true, text: 'Alles klar.', agent: 'concierge' }; } });

const AI = require('../lib/ai');
AI.hasAI = true;
AI.messagesRaw = async () => ({ ok: true, content: [{ type: 'text', text: 'Alles klar.' }] });
global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true }) });
const LM = require('../lib/lenaMenue');
const LF = require('../lib/linkFolge');
const WA = require('../lib/waAssistant');
const WB = require('../lib/waBericht');
const AL = require('../lib/actionlink');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

let vertrag = { contractId: 77, rateName: 'Basic 52', cancelled: false };
LM._setDeps({
  hours: async () => ({ openingHours: [], closingHours: [] }), utilization: async () => null, termine: async () => [],
  vertrag: async () => vertrag, pausen: async () => ({ current: [] }),
  mitgliederLink: async () => ({ ok: true, text: 'Hier ist dein persönlicher Link in den Mitgliederbereich: https://mitglieder.fit-inn-trier.de/mitglieder?alt=abc' }),
  selbst: async (mid, action) => ({ ok: true, text: 'Hier dein persönlicher Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=' + action, url: 'https://mitglieder.fit-inn-trier.de/mitglieder?alt=' + action, action }),
  berichtAn: () => true, kennenlernenAn: () => true,
});

const req = { headers: { host: 'x.test' } };
async function reset(stufe) {
  sent.length = 0; stats.length = 0; agentAufrufe.length = 0; sessions.length = 0;
  fenster = 'open'; vPhone = PHONE; takeover = null; vertrag = { contractId: 77, rateName: 'Basic 52', cancelled: false };
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  delete process.env.WA_MENUE_WEB; delete process.env.WA_LINK_FOLGE;
  if (stufe === 'aus') { delete process.env.WA_MENUE; delete process.env.WA_MENUE_NUR; }
  else { process.env.WA_MENUE = stufe || 'markus'; process.env.WA_MENUE_NUR = '+49 151 00000000'; }
}
const titel = (s) => ((s && s.buttons && s.buttons.options) || []).map((o) => o.title);
// genau der Fall vom 19.12. 09:06:38 (Einordnung + Bericht-Link), mit neuem Link-Satz
const BERICHT = { name: 'Markus', fazit: { satz: 'Du bist auf einem guten Weg.' }, staerken: [{ titel: 'Du hattest schon eine starke Serie', text: 'Deine längste Serie waren 5 Wochen am Stück – daran kannst du anknüpfen' }], tun: { training: [{ text: 'Trag dir 2 feste Trainingstage pro Woche in den Kalender' }] } };
let URL = '';

(async () => {
  // ── A) Regressionsfall 19.12.2026 09:06: Bericht-Link (fester Ablauf) → jetzt Frage + Folge-Knöpfe + Menü ──
  await reset('markus');
  URL = (await AL.create({ memberId: MEMBER.id, action: 'report', createdBy: 'Test' })).url;   // echter Link (Link-Schutz prüft)
  const txt = WB._intern.linkText(URL, true, BERICHT);
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(sent.length === 1, 'A1 genau eine Nachricht');
  ok(sent[0].buttons, 'A2 Bericht-Link kommt MIT Knöpfen (vorher: reiner Text)');
  ok(JSON.stringify(titel(sent[0])) === JSON.stringify(['Werte erklären', 'Plan anpassen', '☰ Menü']), 'A3 Werte erklären · Plan anpassen · ☰ Menü: ' + titel(sent[0]));
  ok(/Was möchtest du als Nächstes\?$/.test(sent[0].buttons.body), 'A4 endet mit „Was möchtest du als Nächstes?“');
  ok(sent[0].buttons.body.indexOf(URL) > 0 && /kurz vorweg/.test(sent[0].buttons.body), 'A5 Einordnung + echter Link bleiben vollständig');
  ok(/\n1\. Werte erklären\n2\. Plan anpassen\n3\. ☰ Menü$/.test(sent[0].text), 'A6 nummerierte Fassung fürs Postfach/Rückfall');
  ok(stats.indexOf('wa_link_folge') >= 0, 'A7 Zähler wa_link_folge');
  ok(!/funktioniert einmal|heute und morgen/.test(txt) && /7 Tage/.test(txt) && /jedes Mal dein Geburtsdatum/.test(txt), 'A8 Link-Text: 7 Tage, mehrfach, Geburtsdatum jedes Mal');

  // ── B) Menü für die Person aus → nur Folge-Knöpfe ──
  await reset('aus');
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(JSON.stringify(titel(sent[0])) === JSON.stringify(['Werte erklären', 'Plan anpassen']), 'B1 ohne Menü: nur die 2 Folge-Knöpfe');
  await reset('markus'); vPhone = ANDERE;
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(titel(sent[0]).length === 2 && titel(sent[0]).indexOf('☰ Menü') < 0, 'B2 Nummer nicht in WA_MENUE_NUR: kein Menü-Knopf');

  // ── C) Ausnahmen ──
  await reset('markus'); fenster = 'closed';
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(!sent[0].buttons && !/Was möchtest du als Nächstes/.test(sent[0].text), 'C1 24-h-Fenster zu → nur Text');
  await reset('markus'); takeover = { by: 'Gudrun' };
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(!sent[0].buttons, 'C2 Team hat übernommen → keine Knöpfe');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Bitte gib den Code ein: https://mitglieder.fit-inn-trier.de/x', 'System', { fest: 'Code' });
  ok(!sent[0].buttons, 'C3 System-/Code-Text → keine Knöpfe');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Hier dein Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=b\n\nSoll ich dir auch die Öffnungszeiten schicken?', 'Lena', { fest: 'Selbstbedienungs-Link' });
  ok(titel(sent[0]).indexOf('Link geht nicht') < 0 && !/Was möchtest du als Nächstes/.test(sent[0].text), 'C4 Lena fragt selbst → keine Folge-Knöpfe');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Das weiß ich leider nicht – schau gern auf https://www.fit-inn-trier.de/ vorbei.', 'Lena', { fest: 'menue' });
  ok(!sent[0].buttons, 'C5 fester Text mit allgemeinem Website-Link ist kein Ergebnis');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Hier dein Link: https://mitglieder.fit-inn-trier.de/x', 'Lena', { fest: 'kennenlernen' });
  ok(!sent[0].buttons, 'C6 andere feste Abläufe (Fragebogen) bleiben unberührt');
  await reset('markus'); process.env.WA_LINK_FOLGE = '0';
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  ok(!sent[0].buttons, 'C7 Schalter WA_LINK_FOLGE=0 → alter Stand');
  ok(LF.knoepfe('bericht', { typ: 'lead' }).length === 0 && LF.knoepfe('bericht', { typ: 'gast' }).length === 0, 'C8 Interessenten/Gäste: keine Mitglieder-Folgeknöpfe');

  // ── D) Regel gilt für alle Link-/Ergebnis-Antworten ──
  const faelle = [
    ['Selbstbedienungs-Link', 'Schade, dass du gehen möchtest! Kündigen kannst du selbst.\n\nHier dein persönlicher Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=c\n\nDer Link gilt nur für dich, nur einmal und 7 Tage lang.', ['Lieber pausieren', 'Mit Team sprechen']],
    ['Selbstbedienungs-Link', 'Eine Pause (Ruhezeit) kannst du selbst beantragen. Hier dein persönlicher Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=d', ['Link geht nicht', 'Mit Team sprechen']],
    ['Selbstbedienungs-Link', 'Deine Bankverbindung änderst du hier. Hier dein persönlicher Link: https://mitglieder.fit-inn-trier.de/mitglieder?alt=e', ['Link geht nicht', 'Mit Team sprechen']],
    ['Selbstbedienungs-Link', 'Deine Anwesenheitsbestätigung: https://mitglieder.fit-inn-trier.de/mitglieder?alt=f', ['Link geht nicht', 'Mein Fit-Inn-Bericht']],
    ['menue', 'Hier ist dein persönlicher Link in den Mitgliederbereich: https://mitglieder.fit-inn-trier.de/mitglieder?alt=g', ['Mein Fit-Inn-Bericht', 'Termin buchen']],
    ['menue', 'Hier geht’s direkt zu unserem Shop: https://shop.fit-inn-trier.de/\nWenn du eine Empfehlung möchtest, schreib mir einfach, was du suchst. 🙂', ['Produkt-Empfehlung', 'Mein Fit-Inn-Bericht']],
    ['plan', 'Dein Trainingsplan „Abnehmen · Anfänger“ ist eingetragen – hier zum Ansehen: https://mitglieder.fit-inn-trier.de/plan/123', ['Plan anpassen', 'Termin buchen']],
    [undefined, 'Deine Werte findest du auch im Mitgliederbereich: https://mitglieder.fit-inn-trier.de/mitglieder', ['Mein Fit-Inn-Bericht', 'Termin buchen']],
  ];
  for (const [fest, t, soll] of faelle) {
    await reset('markus');
    await WA.ownerReply(MEMBER.id, 'V1', t, 'Lena', fest ? { fest } : undefined);
    const last = sent[sent.length - 1];
    ok(JSON.stringify(titel(last)) === JSON.stringify(soll.concat(['☰ Menü'])), 'D ' + (fest || 'Modell') + ': ' + soll.join(' · ') + ' → ' + titel(last));
  }
  // Menü-Weg „Mitgliederbereich“ end-to-end (Knopf im Menü → fester Link → Folge-Knöpfe)
  await reset('markus');
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text: '🏠 Mitgliederbereich', id: 'm1', payload: 'menu:bereich' }, vorgang: { id: 'V1', messages: [] } });
  ok(sent.length === 1 && JSON.stringify(titel(sent[0])) === JSON.stringify(['Mein Fit-Inn-Bericht', 'Termin buchen', '☰ Menü']), 'D9 Menü → Mitgliederbereich-Link mit Folge-Knöpfen: ' + titel(sent[0]));
  // Kündigungs-Kunde: kein „Lieber pausieren“, dafür Team
  await reset('markus'); vertrag = { contractId: 77, cancelled: true, cancellationDate: '2027-01-31' };
  await WA.ownerReply(MEMBER.id, 'V1', faelle[0][1], 'Lena', { fest: 'Selbstbedienungs-Link' });
  ok(JSON.stringify(titel(sent[0])) === JSON.stringify(['Mit Team sprechen', '☰ Menü']), 'D10 laufende Kündigung: Team + Menü: ' + titel(sent[0]));

  // ── E) Eingang der Folge-Knöpfe ──
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  let e = await LF.eingang({ payload: 'folge:werte', text: 'Werte erklären' }, String(MEMBER.id));
  ok(e && /Körperwerte/.test(e.text), 'E1 Kennung folge:werte → fester Satz');
  ok(!WB.detect(e.text), 'E2 „Werte erklären“ erzeugt KEINEN neuen Bericht');
  e = await LF.eingang({ text: 'plan anpassen' }, String(MEMBER.id));
  ok(e && e.plan && require('../lib/waPlanIntent').detect(e.text), 'E3 Titel getippt → Plan-Weg (Plan-Wunsch erkannt)');
  e = await LF.eingang({ text: '1' }, String(MEMBER.id));
  ok(e && e.schluessel === 'werte', 'E4 Nummer 1 → Werte erklären');
  e = await LF.eingang({ text: '3' }, String(MEMBER.id));
  ok(e && e.menue, 'E5 Nummer 3 → Menü');
  ok((await LF.eingang({ text: '1' }, '999')) === null, 'E6 Nummer ohne vorherige Folge-Nachricht → normal');
  ok((await LF.eingang({ text: 'Danke dir!' }, String(MEMBER.id))) === null, 'E7 freie Antwort → normaler Weg');
  const SS = require('../lib/waSelfService');
  ok(SS.folgeLink(LF.K.neuer_link.text), 'E8 „Link geht nicht“ → neuer Link (Folgebitte erkannt)');
  ok(SS.detect(LF.K.pause_statt.text) === 'pause', 'E9 „Lieber pausieren“ → Pause-Link: ' + SS.detect(LF.K.pause_statt.text));
  ok(WB.detect(LF.K.bericht.text), 'E10 „Mein Fit-Inn-Bericht“ → Bericht');
  ok(Object.keys(LF.K).every((k) => LF.K[k].title.length <= 20), 'E11 alle Knopf-Titel ≤ 20 Zeichen (Twilio)');
  sent.length = 0;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text: '3', id: 'm2', payload: '' }, vorgang: { id: 'V1', messages: [] } });
  ok(sent.length === 1 && sent[0].buttons && sent[0].buttons.options.length === 10, 'E12 „3“ nach der Folge-Nachricht → Menü-Liste');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' });
  sent.length = 0;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text: 'Plan anpassen', id: 'm3', payload: 'folge:plan_anpassen' }, vorgang: { id: 'V1', messages: [] } });
  ok(stats.indexOf('wa_link_folge_plan_anpassen') >= 0, 'E13 Knopf erkannt und gezählt');
  ok(sent.length >= 1, 'E14 Lena antwortet auf den Knopf');

  // ── F) Website-Chat ──
  await reset('aus'); process.env.WA_MENUE_WEB = '1';
  const Kanal = require('../lib/kanal');
  await Kanal.lauf({ kanal: 'web' }, () => WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' }));
  ok(sent.length === 1 && JSON.stringify(titel(sent[0])) === JSON.stringify(['Werte erklären', 'Plan anpassen', '☰ Menü']), 'F1 Website-Chat: Folge-Knöpfe + Menü: ' + titel(sent[0]));
  await reset('aus');
  await Kanal.lauf({ kanal: 'web' }, () => WA.ownerReply(MEMBER.id, 'V1', txt, 'Lena', { fest: 'Bericht' }));
  ok(JSON.stringify(titel(sent[0])) === JSON.stringify(['Werte erklären', 'Plan anpassen']), 'F2 Website-Chat ohne Web-Menü: nur Folge-Knöpfe');

  // ── G) Ansichts-Links mehrfach (7 Tage), Aktions-Links einmalig ──
  await reset('aus');
  const r = await AL.create({ memberId: MEMBER.id, action: 'report', createdBy: 'Test' });
  ok(r.ok && r.mehrfach === true && r.tage === 7, 'G1 Bericht-Link mehrfach, 7 Tage');
  ok(Math.abs(r.expiresAt - Date.now() - 7 * 86400000) < 5000, 'G2 läuft nach 7 Tagen ab');
  const pk = await AL.peek(r.token);
  ok(pk.ok && pk.mehrfach === true, 'G3 Vorschau sagt „mehrfach“ (Portal zeigt passenden Hinweis)');
  const v1 = await AL.verify(r.token, '1990-01-01');
  const v2 = await AL.verify(r.token, '01.01.1990');
  ok(v1.ok && v2.ok && v1.scope === 'report' && v2.scope === 'report', 'G4 zweimal öffnen klappt (jedes Mal mit Geburtsdatum)');
  ok(sessions.length === 2 && sessions.every((s) => s.o && s.o.scope === 'report' && s.ttl === 1800), 'G5 jede Öffnung nur Einzelseite Bericht, 30 Min');
  const rec = await AL.get(r.token);
  ok(rec && rec.uses === 2 && rec.attempts === 0, 'G6 Zähler 2, keine Fehlversuche');
  ok(rec.exp === r.expiresAt && rec.exp - Date.now() > 6 * 86400000, 'G7 Ablauf bleibt bei 7 Tagen (kein Zurücksetzen)');
  let w = await AL.verify(r.token, '1991-01-01');
  ok(!w.ok && w.error === 'birthdate' && w.attemptsLeft === 4, 'G8 falsches Geburtsdatum zählt');
  for (let i = 0; i < 3; i++) await AL.verify(r.token, '1991-01-01');
  w = await AL.verify(r.token, '1991-01-01');
  ok(!w.ok && w.error === 'locked' && !(await AL.get(r.token)), 'G9 nach 5 Fehlversuchen gesperrt und gelöscht');
  const r2 = await AL.create({ memberId: MEMBER.id, action: 'report' });
  for (let i = 0; i < AL.MAX_USES; i++) await AL.verify(r2.token, '1990-01-01');
  ok(!(await AL.get(r2.token)) && (await AL.verify(r2.token, '1990-01-01')).error === 'not_found', 'G10 nach ' + AL.MAX_USES + ' Öffnungen verbraucht');
  for (const a of ['payment', 'pause', 'cancel', 'address', 'contract', 'documents']) {
    const x = await AL.create({ memberId: MEMBER.id, action: a });
    ok(x.ok && !x.mehrfach, 'G11 Aktions-Link ' + a + ' bleibt einmalig');
    ok((await AL.verify(x.token, '1990-01-01')).ok && (await AL.verify(x.token, '1990-01-01')).error === 'not_found', 'G12 ' + a + ': zweites Öffnen geht nicht');
  }
  ok(AL.mehrfach('attendance') && AL.mehrfach('referral'), 'G13 Anwesenheit + Werbe-Code (nur Lesen) ebenfalls mehrfach');
  const LS = require('../lib/linkScope');
  ['report', 'attendance', 'referral'].forEach((s) => ok(LS.SCOPES[s].eps.indexOf('update') < 0 && !LS.SCOPES[s].update, 'G14 Scope ' + s + ' ohne Schreibrechte'));
  process.env.ACTION_LINK_MEHRFACH = '0';
  const r3 = await AL.create({ memberId: MEMBER.id, action: 'report' });
  ok(!r3.mehrfach && (await AL.verify(r3.token, '1990-01-01')).ok && !(await AL.get(r3.token)), 'G15 Notschalter ACTION_LINK_MEHRFACH=0 → wieder einmalig');
  delete process.env.ACTION_LINK_MEHRFACH;

  // ── H) Bericht-Speicher hält so lange wie der Link, Portal-Texte ──
  const fs = require('fs');
  const src = fs.readFileSync(path.join(ROOT, 'lib/berichtSpeicher.js'), 'utf8');
  ok(/BERICHT_TTL_H, 10\) \|\| 168\)/.test(src), 'H1 Bericht verschlüsselt 7 Tage (168 h) gespeichert');
  const html = fs.readFileSync(path.join(ROOT, 'mitglieder.html'), 'utf8');
  ok(/S\.alMehrfach=!!j\.mehrfach/.test(html) && /7 Tage lang mehrmals öffnen/.test(html), 'H2 Portal: Hinweis „7 Tage mehrmals öffnen“ bei Ansichts-Links');
  ok(!/Der Link galt einmal/.test(html), 'H3 Bericht-Fuß nicht mehr „galt einmal“');

  console.log('link-menue-a0480: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error('FEHLER', (e && e.stack) || e); process.exit(1); });
