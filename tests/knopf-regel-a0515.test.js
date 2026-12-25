'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0515 Knopf-Regel (Markus 19.12.2026: „Die Antwort-Button-Konsequenz, gerade mit dem Menü, musst du optimieren.“).
// Geprüft: Schalter (aus/nur Markus/alle/Web), Klassen (Frage/Abschluss/Fehler/Eingabe/Team), einheitliche Beschriftung und Längen,
// Regelprüfung, Entscheidung je Klasse (Fenster zu, Übergabe, laufender Ablauf, Fehler, Doppel-Schutz), Einbau in ownerReply/ownerChoice
// (WhatsApp + Website-Chat), abgelaufene Knopf-Kennung, „Regel aus = wie vorher“. Kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_ECHTE_KI', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF',
  'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER',
  'WA_KNOEPFE_REGEL', 'WA_KNOEPFE_NUR', 'WA_KNOEPFE_REGEL_WEB', 'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
process.env.FINN_AGENTS = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217025582, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01' };
const PHONE = '4915100000000', ANDERE = '4915199999999';
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER, findAllByPhone: async () => [] });
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const alerts = [];
let vPhone = PHONE, takeover = null;
inject('lib/inbox.js', { addNote: async () => ({}), alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}),
  get: async () => ({ id: 'V1', phone: vPhone, takeover: takeover }), save: async () => ({}) });
let fenster = 'open';
inject('lib/journeys/window.js', { state: async () => fenster, isOpen: async () => fenster === 'open', touch: async () => {} });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
inject('lib/waHealth.js', { turn: async (o) => ({ reply: null, stop: false, question: o.text, health: false }) });
inject('api/member/coach.js', { memberDetails: async () => ({ text: 'Vertrag: aktiv' }) });
let concierge = 'Alles klar.'; const agentAufrufe = [];
inject('lib/finn/channels.js', { agentsOn: () => true, whatsapp: async (o) => { agentAufrufe.push(o); return { handled: true, text: concierge, agent: 'concierge' }; } });

const AI = require('../lib/ai');
let modellAufrufe = 0;
AI.hasAI = true;
AI.messagesRaw = async () => { modellAufrufe++; return { ok: true, content: [{ type: 'text', text: 'Alles klar.' }] }; };
global.fetch = async () => ({ text: async () => JSON.stringify({ ok: true }) });
const LM = require('../lib/lenaMenue');
const WA = require('../lib/waAssistant');
const W = require('../lib/whatsapp');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const KR = require('../lib/knopfRegel');
const MENUE_ID = 'menu:open';

LM._setDeps({ hours: async () => null, utilization: async () => null, termine: async () => [], vertrag: async () => ({ contractId: 77, rateName: 'Basic', cancelled: false }), pausen: async () => ({ current: [] }),
  mitgliederLink: async () => ({ ok: true, text: 'Link' }), selbst: async () => ({ ok: true, text: 'x' }), berichtAn: () => true, kennenlernenAn: () => true });

const req = { headers: { host: 'x.test' } };
async function reset(regel, menue) {
  sent.length = 0; alerts.length = 0; stats.length = 0; fenster = 'open'; vPhone = PHONE; takeover = null;
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  ['WA_KNOEPFE_REGEL', 'WA_KNOEPFE_NUR', 'WA_KNOEPFE_REGEL_WEB', 'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB'].forEach((k) => { delete process.env[k]; });
  if (regel) { process.env.WA_KNOEPFE_REGEL = regel; process.env.WA_KNOEPFE_NUR = '+49 151 00000000'; }
  if (menue) { process.env.WA_MENUE = menue; process.env.WA_MENUE_NUR = '+49 151 00000000'; }
}
const ids = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.id) : []);
const titles = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.title) : []);

(async function () {
  // ── A) Schalter (rein) ──
  await reset();
  ok(!KR.an() && !KR.fuer(PHONE), 'A1 Standard: aus');
  process.env.WA_KNOEPFE_REGEL = 'markus'; process.env.WA_KNOEPFE_NUR = '0151 00000000';
  ok(KR.an() && KR.fuer(PHONE) && !KR.fuer(ANDERE), 'A2 nur Markus');
  process.env.WA_KNOEPFE_REGEL = '1'; ok(KR.fuer(ANDERE), 'A3 alle');
  process.env.WA_KNOEPFE_REGEL = '0'; process.env.WA_KNOEPFE_REGEL_WEB = '1'; ok(KR.an() && !KR.fuer(PHONE) && KR.webAn(), 'A4 Web getrennt');
  await reset('markus');
  ok(LM.on() && LM.fuer(PHONE) && !LM.fuer(ANDERE), 'A5 die Regel schaltet das Menü für ihre Nummern mit ein, nicht für andere');
  await reset();
  ok(!LM.on(), 'A6 ohne Regel und ohne Menü-Schalter bleibt alles aus');

  // ── B) Klassen (rein) ──
  ok(KR.klasse('Gerade ist es angenehm ruhig (etwa 38 % Auslastung).') === 'abschluss', 'B1 Auskunft = Abschluss');
  ok(KR.klasse('Kann ich dir noch was zum Vertrag helfen? 💪') === 'frage', 'B2 Schlussfrage = Frage');
  ok(KR.klasse('Welche neue Adresse soll ich eintragen? Gib mir bitte: Straße, Hausnummer') === 'eingabe', 'B3 Datenabfrage = Eingabe');
  ok(KR.klasse('Wie lautet dein Name?') === 'eingabe', 'B4 Name = Eingabe');
  ok(KR.klasse('Ich verstehe deine Eingabe nicht. 😊') === 'fehler', 'B5 „verstehe nicht“ = Fehler');
  ok(KR.klasse('Die Öffnungszeiten kann ich gerade nicht abrufen – versuch es gleich nochmal.') === 'fehler', 'B6 „nicht abrufen“ = Fehler');
  ok(KR.klasse('Das kann ich dir gerade nicht sicher beantworten – ein Kollege schaut hier drauf und meldet sich. 🙌') === 'team', 'B7 Übergabe = Team (Vorrang vor Fehler)');
  ok(KR.klasse('Alles klar – ich gebe dein Anliegen an das Team weiter. Jemand meldet sich hier bei dir. 🙌') === 'team', 'B8 Team-Übergabe');
  ok(KR.klasse('Hallo', { team: true }) === 'team', 'B9 Team hat übernommen');

  // ── C) Beschriftung + Längen (rein) ──
  ok(KR.titel('Ja, gerne') === 'Ja, gern' && KR.titel('ja gern!') === 'Ja, gern', 'C1 „Ja, gern“ einheitlich');
  ok(KR.titel('Nein danke') === 'Nein, danke' && KR.titel('Nein, danke.') === 'Nein, danke', 'C2 „Nein, danke“ einheitlich');
  ['Menü', 'menü', 'Hauptmenü', '☰ Menü', 'Zurück zum Menü'].forEach((t) => ok(KR.titel(t) === '☰ Menü', 'C3 Menü-Titel ' + t));
  ok(KR.titel('Später') === 'Später' && KR.titel('Überspringen') === 'Überspringen', 'C4 andere Titel bleiben');
  const k = KR.kuerzen('Ein ziemlich langer Antworttitel', 20);
  ok(k.length <= 20 && /…$/.test(k), 'C5 Kürzen auf 20 mit …: ' + k);
  const v1 = KR.vereinheitlichen([{ id: 'a', title: 'Ja, gerne' }, { id: 'b', title: 'Nein danke' }, { id: 'menu:open', title: 'Menü' }]);
  ok(v1.map((x) => x.title).join('|') === 'Ja, gern|Nein, danke|☰ Menü' && v1[2].id === MENUE_ID, 'C6 vereinheitlichen');
  const v2 = KR.vereinheitlichen([{ id: 'menu:open', title: '☰ Menü' }, { id: 'a', title: 'Eins' }, { id: 'b', title: 'eins' }]);
  ok(v2.length === 2 && v2[1].id === MENUE_ID, 'C7 Menü immer zuletzt, doppelte Titel raus');
  const v3 = KR.vereinheitlichen([1, 2, 3, 4].map((i) => ({ id: 'o' + i, title: 'Ein Titel mit mehr als zwanzig Zeichen ' + i })));
  ok(v3.every((x) => x.title.length <= 24), 'C8 Liste: Titel ≤ 24');
  const v4 = KR.vereinheitlichen([1, 2].map((i) => ({ id: 'o' + i, title: 'Ein Titel mit mehr als zwanzig Zeichen ' + i })));
  ok(v4.every((x) => x.title.length <= 20), 'C9 bis 3 Knöpfe: Titel ≤ 20');

  // ── D) Regelprüfung (rein) ──
  ok(KR.pruefe([{ id: 'a', title: 'Ja' }, { id: 'b', title: 'Nein' }, KR.MENUE]).length === 0, 'D1 2 + Menü ok');
  ok(KR.pruefe([KR.MENUE, { id: 'a', title: 'Ja' }]).some((f) => /nicht zuletzt/.test(f)), 'D2 Menü nicht zuletzt');
  ok(KR.pruefe([{ id: 'a', title: 'Ja' }]).length === 1, 'D3 einzelner Knopf (kein Menü)');
  ok(KR.pruefe([{ id: 'a', title: 'x'.repeat(25) }, { id: 'b', title: 'y' }]).length === 1, 'D4 Titel zu lang');
  ok(KR.pruefe([KR.MENUE], { klasse: 'team' }).length === 1 && KR.pruefe([KR.MENUE], { fensterOffen: false }).length === 1, 'D5 nach Übergabe / Fenster zu keine Knöpfe');
  ok(KR.pruefe([KR.MENUE], { klasse: 'ablauf' }).length === 1 && KR.pruefe([{ id: 'a', title: 'Ja' }, KR.TEAM], { klasse: 'fehler' }).some((f) => /ohne Menü/.test(f)), 'D6 Menü im Ablauf / Fehler ohne Menü');

  // ── E) Entscheidung je Klasse ──
  await reset('markus');
  let e = await KR.entscheide('Gerade ist es ruhig.', { key: 'k1' });
  ok(e.art === 'nur_menue' && e.options.length === 1 && e.options[0].id === MENUE_ID, 'E1 Abschluss → „☰ Menü“ allein');
  e = await KR.entscheide('Und noch eine Auskunft.', { key: 'k1' });
  ok(e.keine && e.grund === 'doppel', 'E2 Doppel-Schutz: nicht nach jeder Zeile');
  e = await KR.entscheide('Und noch eine Auskunft.', { key: 'k1', jetzt: Date.now() + KR.DOPPEL_MS + 1000 });
  ok(e.art === 'nur_menue', 'E3 nach 90 Sekunden wieder');
  e = await KR.entscheide('Passt dir das?', { key: 'k2', options: [{ id: 'opt_1', title: 'Ja, gerne' }, { id: 'opt_2', title: 'Nein danke' }] });
  ok(e.art === 'qr' && titles({ buttons: { options: e.options } }).join('|') === 'Ja, gern|Nein, danke|☰ Menü', 'E4 Frage: 2 eigene + Menü, einheitlich beschriftet');
  e = await KR.entscheide('Wann?', { key: 'k2', options: [1, 2, 3].map((i) => ({ id: 'opt_' + i, title: 'Zeit ' + i })) });
  ok(e.art === 'liste' && e.options.length === 4 && e.options[3].id === MENUE_ID, 'E5 3 eigene → Liste mit Menü zuletzt');
  e = await KR.entscheide('Wie oft trainierst du?', { key: 'k3', fest: 'kennenlernen', options: [{ id: 'kl:a', title: 'Oft' }, { id: 'kl:b', title: 'Selten' }] });
  ok(e.keine && e.klasse === 'ablauf' && KR.pruefe([], { klasse: e.klasse }).length === 0, 'E6 laufender Ablauf: nur die Knöpfe des Ablaufs');
  e = await KR.entscheide('Alles klar, dann lassen wir den Fragebogen.', { key: 'k4', fest: 'kennenlernen' });
  ok(e.art === 'nur_menue', 'E7 fester Ablauf am ENDE (keine Frage) → Menü');
  e = await KR.entscheide('Und weiter?', { key: 'k5', fest: 'kennenlernen' });
  ok(e.keine && e.klasse === 'ablauf', 'E8 fester Ablauf wartet auf Antwort → kein Menü');
  e = await KR.entscheide('Ich verstehe deine Eingabe nicht.', { key: 'k6' });
  ok(e.art === 'fehler' && e.options.map((x) => x.id).join() === 'menu:team,menu:open' && KR.pruefe(e.options, { klasse: 'fehler' }).length === 0, 'E9 Fehler → Team + Menü');
  e = await KR.entscheide('Ich gebe dein Anliegen an das Team weiter.', { key: 'k7' });
  ok(e.keine && e.klasse === 'team', 'E10 Übergabe: keine Knöpfe');
  e = await KR.entscheide('Gerade ruhig.', { key: 'k8', fensterOffen: false });
  ok(e.keine && e.grund === 'fenster_zu', 'E11 Fenster zu: keine Knöpfe');
  e = await KR.entscheide('Gerade ruhig.', { key: 'k9', team: true });
  ok(e.keine && e.klasse === 'team', 'E12 Team hat übernommen: keine Knöpfe');
  e = await KR.entscheide('Wie lautet dein Name?', { key: 'k10' });
  ok(e.keine && e.klasse === 'eingabe', 'E13 Freitext-Eingabe: keine Knöpfe');
  e = await KR.entscheide('Bestätigen?', { key: 'k11', options: [{ id: 'finn:ok:x', title: 'Ja, bestätigen' }, { id: 'finn:no:x', title: 'Abbrechen' }] });
  ok(e.keine, 'E14 Bestätigen/Abbrechen: kein Menü');

  // ── F) Einbau ownerReply (WhatsApp) ──
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ist es angenehm ruhig (etwa 38 % Auslastung).', 'Lena');
  ok(sent.length === 1 && ids(sent[0]).join() === MENUE_ID, 'F1 Abschluss-Antwort: „☰ Menü“ sofort (nicht erst jede 3.)');
  await WA.ownerReply(MEMBER.id, 'V1', 'Noch eine kurze Auskunft.', 'Lena');
  ok(sent.length === 2 && !sent[1].buttons, 'F2 zweite Antwort direkt danach: kein Menü (Doppel-Schutz)');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Alles klar, gute Besserung! Ich schreibe dir erstmal nicht.', 'System');
  ok(ids(sent[0]).join() === MENUE_ID, 'F3 „System“-Text bekommt das Menü');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Alles klar, dann lassen wir den Fragebogen.', 'Lena', { fest: 'kennenlernen' });
  ok(ids(sent[0]).join() === MENUE_ID, 'F4 fester Ablauf am Ende → Menü');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich verstehe deine Eingabe nicht. 😊', 'Lena');
  ok(ids(sent[0]).join() === 'menu:team,menu:open', 'F5 Fehlerantwort: Team + Menü');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Ich gebe dein Anliegen an das Team weiter. Jemand meldet sich bei dir.', 'Lena');
  ok(!sent[0].buttons, 'F6 Übergabe ans Team: keine Knöpfe');
  await reset('markus'); fenster = 'closed';
  await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ruhig.', 'Lena');
  ok(!sent[0].buttons, 'F7 Fenster zu: keine Knöpfe');
  await reset('markus'); takeover = { by: 'Gudrun' };
  await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ruhig.', 'Lena');
  ok(!sent[0].buttons, 'F8 nach Team-Übernahme (Lena aus): keine Knöpfe');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Hallo, hier ist Gudrun.', 'Team');
  ok(!sent[0].buttons, 'F9 Team-Antworten bleiben ohne Knöpfe');
  await reset('markus'); vPhone = ANDERE;
  await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ruhig.', 'Lena');
  ok(!sent[0].buttons, 'F10 andere Nummer (Regel nur Markus): unverändert');
  await reset('markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Wie lautet deine neue Telefonnummer?', 'Lena');
  ok(!sent[0].buttons, 'F11 Eingabe-Frage: keine Knöpfe');

  // ── G) Einbau ownerChoice: einheitliche Beschriftung ──
  await reset('markus');
  await WA.ownerChoice(MEMBER.id, 'V1', 'Passt dir das?', [{ id: 'opt_1', title: 'Ja, gerne' }, { id: 'opt_2', title: 'Nein danke' }], 'Passt dir das?\n\n1. Ja, gerne\n2. Nein danke', 'Lena', { geprueft: true });
  ok(titles(sent[0]).join('|') === 'Ja, gern|Nein, danke|☰ Menü' && KR.pruefe(sent[0].buttons.options).length === 0, 'G1 Titel einheitlich, Menü zuletzt');
  ok(/1\. Ja, gern\b/.test(sent[0].text) && !/Ja, gerne/.test(sent[0].text), 'G2 nummerierter Ersatztext trägt dieselben Titel');
  await reset('markus');
  await WA.ownerChoice(MEMBER.id, 'V1', 'Wie oft?', [{ id: 'kl:1', title: 'Oft' }, { id: 'kl:2', title: 'Selten' }], 'Wie oft?\n\n1. Oft\n2. Selten', 'Lena', { geprueft: true, fest: 'kennenlernen' });
  ok(ids(sent[0]).join() === 'kl:1,kl:2', 'G3 laufender Ablauf: nur die eigenen Knöpfe, kein Menü');
  await reset(null, 'markus');
  await WA.ownerChoice(MEMBER.id, 'V1', 'Passt dir das?', [{ id: 'opt_1', title: 'Ja, gerne' }, { id: 'opt_2', title: 'Nein danke' }], 'x', 'Lena', { geprueft: true });
  ok(titles(sent[0]).join('|') === 'Ja, gerne|Nein danke|☰ Menü', 'G4 ohne Regel: Titel bleiben wie vorher');

  // ── H) Regel aus = Verhalten wie vorher ──
  await reset(null, 'markus');
  await WA.ownerReply(MEMBER.id, 'V1', 'Erste Auskunft.', 'Lena');
  ok(ids(sent[0]).join() === MENUE_ID, 'H1 altes Verhalten: erste Antwort mit Menü');
  await WA.ownerReply(MEMBER.id, 'V1', 'Zweite Auskunft.', 'Lena');
  ok(!sent[1].buttons, 'H2 altes Verhalten: Takt – zweite ohne Menü');
  await WA.ownerReply(MEMBER.id, 'V1', 'Alles klar, gute Besserung! Ich schreibe dir erstmal nicht.', 'System');
  ok(!sent[2].buttons, 'H3 altes Verhalten: „System“-Text ohne Menü');
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Erste Auskunft.', 'Lena');
  ok(!sent[0].buttons, 'H4 alles aus: keine Knöpfe');

  // ── I) Website-Chat ──
  await reset(null, null);
  const Kanal = require('../lib/kanal');
  process.env.WA_KNOEPFE_REGEL_WEB = '1';
  const web = await Kanal.lauf({ kanal: 'web' }, async () => { await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ist es angenehm ruhig.', 'Lena'); });
  const ausgabe = (web && web.ausgabe) || (Kanal.aktuell() && Kanal.aktuell().ausgabe) || null;
  ok(sent.length >= 1 && ids(sent[sent.length - 1]).join() === MENUE_ID, 'I1 Website-Chat: gleiche Regel (Menü an der Antwort)');
  await reset(null, null);
  await Kanal.lauf({ kanal: 'web' }, async () => { await WA.ownerReply(MEMBER.id, 'V1', 'Gerade ist es angenehm ruhig.', 'Lena'); });
  ok(sent.length === 1 && !sent[0].buttons, 'I2 Website-Chat ohne Web-Schalter: unverändert');

  // ── J) Abgelaufene Knopf-Kennung ──
  await reset('markus');
  const vorher = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text: 'finn:q:7', id: 'j1', payload: '' }, vorgang: { id: 'V1', messages: [] } });
  const j = sent.slice(vorher);
  ok(j.length === 1 && /abgelaufen/.test(j[0].text) && ids(j[0]).join() === MENUE_ID && !/finn:q/.test(j[0].text), 'J1 rohe Kennung → freundliche Antwort + Menü, nie roh, nie „verstehe ich nicht“');
  ok(agentAufrufe.length === 0, 'J2 kein Modell-/Agentenaufruf nötig');
  await reset(null, 'markus');
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: PHONE, text: 'opt_3', id: 'j2', payload: '' }, vorgang: { id: 'V1', messages: [] } });
  ok(!sent.some((s) => /abgelaufen/.test(s.text)), 'J3 ohne Regel unverändert (alter Weg)');

  console.log('knopf-regel-a0515: ' + n + ' Prüfungen ✓');
})().catch((e) => { console.error(e); process.exit(1); });
