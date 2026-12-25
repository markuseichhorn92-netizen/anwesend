'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0475 Lena-Menü (Markus 19.12.2026: „immer eine Art Menü mitschicken“ – „Standardantworten, da kann nicht viel schiefgehen“ –
// Nachtrag: eigene Menüs für Probetrainings-Gäste, Mitglieder in Pause und mit laufender Kündigung). Geprüft: Schalter (aus/nur
// Markus/alle/Web), Stichwort, Titel-Längen, Menü-Knopf an Antworten (1/2/3/Liste, Takt, nie fest/Team/Fenster zu/Bestätigung),
// Twilio-Vorlagen (Ein-Knopf, Menü-Liste je Typ), Eingang per Knopf/Titel/Nummer, JEDER Menüpunkt jedes Typs liefert seine feste
// Antwort ohne Modell, Typ-Erkennung aus Vertrag/Pause/Probetraining. Kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_ECHTE_KI', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF',
  'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER',
  'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID'].forEach((k) => { delete process.env[k]; });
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

// Magicline-Daten als Attrappe (für jeden Typ umschaltbar)
let vertrag, pausen;
const termine = [{ bookingId: 1, title: 'Trainingsplanung', start: '2026-12-22T16:00:00Z' }];
let stunden = 'offen';   // 'offen' = rund um die Uhr (Tests unabhängig von der Uhrzeit), 'echt' = Studiozeiten, 'zu' = nie offen
const OFFEN = { openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '00:00:00', timeTo: '23:59:59' }], closingHours: [] };
const ZU = { openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '00:00:00', timeTo: '00:00:00' }], closingHours: [] };
LM._setDeps({
  hours: async () => (stunden === 'offen' ? OFFEN : stunden === 'zu' ? ZU : { openingHours: [{ dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'FRIDAY', timeFrom: '09:30:00', timeTo: '13:00:00' }, { dayOfWeekFrom: 'MONDAY', dayOfWeekTo: 'FRIDAY', timeFrom: '15:00:00', timeTo: '21:30:00' }, { dayOfWeekFrom: 'SUNDAY', dayOfWeekTo: 'SUNDAY', timeFrom: '09:00:00', timeTo: '15:00:00' }],
    closingHours: [{ reason: 'Neujahr', dateTimeFrom: '2099-01-01T00:00:00', dateTimeTo: '2099-01-02T00:00:00' }] }),
  utilization: async () => ({ count: 30, max: 120, percent: 25, status: 'low' }),
  termine: async () => termine,
  vertrag: async () => vertrag,
  pausen: async () => pausen,
  mitgliederLink: async () => ({ ok: true, text: 'Hier ist dein persönlicher Link in den Mitgliederbereich: https://mitglieder.fit-inn-trier.de/l/TEST' }),
  selbst: async (mid, action) => (action === 'shop' ? { ok: true, text: 'Deine letzte Shop-Bestellung: …' } : { ok: true, text: 'Link ' + action + ': https://mitglieder.fit-inn-trier.de/a/TEST', url: 'https://mitglieder.fit-inn-trier.de/a/TEST' }),
  berichtAn: () => true,
  kennenlernenAn: () => true,
});

const req = { headers: { host: 'x.test' } };
const V1 = { id: 'V1', messages: [] };
async function reset(stufe) {
  sent.length = 0; alerts.length = 0; stats.length = 0; agentAufrufe.length = 0; modellAufrufe = 0;
  concierge = 'Alles klar.'; V1.messages = []; fenster = 'open'; vPhone = PHONE; takeover = null; stunden = 'offen';
  vertrag = { contractId: 77, rateName: 'Basic 52', cancelled: false, endDate: '31.12.2027' }; pausen = { current: [] };
  const keys = await MR.store.redisPipeline([['KEYS', '*']]);
  for (const k of (keys[0] || [])) await MR.store.redisPipeline([['DEL', k]]);
  delete process.env.WA_MENUE_TAKT; delete process.env.WA_MENUE_WEB;
  if (stufe === 'aus') { delete process.env.WA_MENUE; delete process.env.WA_MENUE_NUR; }
  else { process.env.WA_MENUE = stufe || 'markus'; process.env.WA_MENUE_NUR = '+49 151 00000000'; }
}
async function inbound(text, payload, from) {
  const before = sent.length;
  await WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: from || PHONE, text, id: 'm' + Math.random(), payload: payload || '' }, vorgang: { id: V1.id, messages: V1.messages.slice() } });
  V1.messages.push({ from: 'member', text, at: Date.now() });
  sent.slice(before).forEach((s) => V1.messages.push({ from: 'team', text: s.text, at: Date.now() }));
  return sent.slice(before);
}
const ids = (s) => (s && s.buttons ? s.buttons.options.map((o) => o.id) : []);

(async function () {
  // ── A) Schalter, Stichwort, Längen (rein) ──
  await reset('aus');
  ok(!LM.on() && !LM.fuer(PHONE), 'A1 Standard: aus');
  process.env.WA_MENUE = 'markus'; process.env.WA_MENUE_NUR = '0151 00000000';
  ok(LM.fuer(PHONE) && !LM.fuer(ANDERE), 'A2 nur Markus: andere Nummern nicht');
  process.env.WA_MENUE = '1'; ok(LM.fuer(ANDERE), 'A3 alle');
  process.env.WA_MENUE = '0'; process.env.WA_MENUE_WEB = '1'; ok(LM.on() && !LM.fuer(PHONE) && LM.webAn(), 'A4 Web-Schalter getrennt');
  ['Menü', 'menü', 'Menue', 'MENU', 'Hilfe', 'Hilfe?', '☰ Menü', 'Was kannst du?', 'was kannst du alles'].forEach((t) => ok(LM.stichwort(t), 'A5 Stichwort ' + t));
  ['Start', 'START', 'Ich brauche Hilfe beim Rücken', 'Kann ich das Menü sehen und dann noch was anderes fragen'].forEach((t) => ok(!LM.stichwort(t), 'A6 kein Stichwort: ' + t));
  LM.TYPEN.forEach((t) => {
    const p = LM.punkte(t);
    ok(p.length >= 5 && p.length <= 10, 'A7 Menü ' + t + ' hat 5–10 Punkte');
    p.forEach((x) => ok(x.title.length <= 24 && x.beschreibung.length <= 72 && /^menu:[a-z_]+$/.test(x.id), 'A8 Länge/Kennung ' + x.title));
    ok(p.some((x) => x.id === 'menu:team'), 'A9 Team in jedem Menü (' + t + ')');
  });
  Object.keys(LM.UNTER).forEach((k) => (LM.UNTER[k].options || []).forEach((o) => ok(o.title.length <= (/^ernaehrung/.test(k) ? 24 : 20), 'A10 Knopf ≤ 20 (Liste ≤ 24): ' + o.title)));

  // ── B) Menü-Knopf anhängen (rein) ──
  await reset();
  let a = await LM.anhaengen([{ id: 'opt_1', title: 'Ja' }, { id: 'opt_2', title: 'Nein' }], { key: 'k1' });
  ok(a.art === 'qr' && a.options.length === 3 && a.options[2].id === 'menu:open', 'B1 2 Optionen + Menü = 3 Knöpfe');
  a = await LM.anhaengen([{ id: 'opt_1', title: 'A' }, { id: 'opt_2', title: 'B' }, { id: 'opt_3', title: 'C' }], { key: 'k1' });
  ok(a.art === 'liste' && a.options.length === 4 && a.options[3].title === '☰ Menü', 'B2 3 Optionen → Liste mit Menü zuletzt');
  ok((await LM.anhaengen([{ id: 'opt_1', title: 'A' }, { id: 'opt_2', title: 'B' }], { fest: 'kennenlernen' })) === null, 'B3 fester Ablauf: kein Menü');
  ok((await LM.anhaengen([], { fensterOffen: false })) === null, 'B4 Fenster zu: kein Menü');
  ok((await LM.anhaengen([], { team: true })) === null, 'B5 Team: kein Menü');
  ok((await LM.anhaengen([{ id: 'finn:ok:x', title: 'Ja, bestätigen' }, { id: 'finn:no:x', title: 'Abbrechen' }], {})) === null, 'B6 Bestätigen/Abbrechen: kein Menü');
  ok((await LM.anhaengen([{ id: 'wa:resume:yes', title: 'Ja, weiter' }, { id: 'wa:resume:no', title: 'Später' }], {})) === null, 'B7 Weitermachen: kein Menü');
  const t0 = Date.now();
  const takt = [];
  for (let i = 0; i < 7; i++) takt.push(!!(await LM.anhaengen([], { key: 'takt', jetzt: t0 + i * 1000 })));
  ok(takt.join() === 'true,false,false,true,false,false,true', 'B8 ohne Rückfrage höchstens jede 3. Antwort: ' + takt.join());
  ok(!(await LM.anhaengen([], { key: 'takt', jetzt: t0 + 7000 })), 'B9a danach wieder Pause');
  ok(!!(await LM.anhaengen([], { key: 'takt', jetzt: t0 + 6000 + 11 * 60000 })), 'B9b nach 10 Min Pause wieder');

  // ── C) Twilio-Vorlagen ──
  const q1 = W.twilioButtonVars({ body: 'Text', options: [LM.KNOPF] });
  ok(q1 && q1.sid === 'HXabd8155a682235e779f43e2c3c454f56' && q1.vars[2] === '☰ Menü' && q1.vars[3] === 'menu:open', 'C1 Ein-Knopf-Vorlage');
  ok(W.twilioButtonVars({ body: 'x', options: [{ id: 'opt_1', title: 'Ja' }] }) === null, 'C2 ein normaler Knopf allein: nein');
  ['MITGLIED', 'PAUSE', 'KUENDIGUNG', 'LEAD'].forEach((t) => { process.env['TWILIO_WA_MENUE_' + t + '_SID'] = 'HXtest' + t; });   // A-0494: v2-Vorlagen (live.sh trägt die echten Kennungen ein)
  LM.TYPEN.forEach((t) => {
    const nm = LM.nachricht(t);
    const tv = W.twilioButtonVars({ body: nm.body, options: nm.options, content: nm.content });
    ok(tv && /^HX/.test(tv.sid) && Object.keys(tv.vars).length === 1, 'C3 Menü-Vorlage ' + t);
  });
  const fremd = W.twilioButtonVars({ body: 'x', options: LM.nachricht('lead').options, content: 'menue_mitglied' });
  ok(fremd && fremd.sid !== 'HXtestMITGLIED' && fremd.vars[3], 'C4 Einträge passen nicht zur Vorlage → allgemeine Liste');
  const mi = W.metaInteractive({ body: 'x', options: LM.nachricht('mitglied').options });
  ok(mi.type === 'list' && mi.action.sections[0].rows[0].description, 'C5 Meta-Liste mit Beschreibung');

  // ── D) Eingang Mitglied: Stichwort, Knopf, jeder Menüpunkt fest ──
  await reset();
  let out = await inbound('Menü');
  ok(out.length === 1 && out[0].buttons.content === 'menue_mitglied' && out[0].buttons.options.length === 10, 'D1 „Menü“ → Mitglieder-Liste');
  ok(agentAufrufe.length === 0 && modellAufrufe === 0, 'D2 Menü ohne Modell');
  ok(stats.indexOf('wa_menue_open') >= 0, 'D3 Zähler');
  out = await inbound('☰ Menü', 'menu:open');
  ok(out[0].buttons.content === 'menue_mitglied', 'D4 Knopf „☰ Menü“');
  out = await inbound('Wie voll ist es?');   // ohne Emoji, Menü wurde gerade gezeigt → Menüpunkt
  ok(/angenehm ruhig/.test(out[0].text) && agentAufrufe.length === 0, 'D5 getippter Titel nach Menü');
  stunden = 'echt';
  out = await inbound('8');
  ok(ids(out[0]).join() === 'menu:zeiten,menu:voll,menu:anfahrt,menu:open', 'D6a Nummer 8 → Studio-Infos mit Menü');
  out = await inbound('Öffnungszeiten');
  ok(/Öffnungszeiten/.test(out[0].text) && /Mo–Fr: 09:30–13:00 und 15:00–21:30 Uhr/.test(out[0].text) && /Neujahr/.test(out[0].text), 'D6 Studio-Infos → Öffnungszeiten');

  stunden = 'zu';
  out = await inbound('x', 'menu:voll');
  ok(/Gerade ist das Studio geschlossen/.test(out[0].text) && !/%/.test(out[0].text), 'D6b Studio zu → „geschlossen“ statt „0 % ruhig“');
  const endeOhne = LM.endeText({ rateName: 'Basic', cancelled: false, endDate: '01.01.2028', nextCancellationDate: '01.01.2028' });
  ok(/keine Kündigung eingetragen/.test(endeOhne) && !/gekündigt/.test(endeOhne), 'D6c Vertragsende ohne Kündigung: nichts behauptet');

  // Jeder Punkt der Mitglieder-Menüs (Mitglied/Pause/Kündigung) per Knopf: feste Antwort, kein Modell
  const erwartet = {
    bereich: (o) => /mitglieder\.fit-inn-trier\.de\/l\/TEST/.test(o[0].text),
    bericht: () => agentAufrufe.length === 1 && agentAufrufe[0].text === LM.WEITER.bericht,
    profil: (o) => ids(o[0]).join() === 'menu:profil_zeigen,menu:fragebogen,menu:open',
    termine: (o) => /Trainingsplanung/.test(o[0].text) && ids(o[0]).join() === 'menu:termin_buchen,menu:termin_absagen,menu:open',
    voll: (o) => /angenehm ruhig \(etwa 25 %/.test(o[0].text),
    plan: (o) => ids(o[0]).join() === 'menu:plan_zeigen,menu:plan_neu,menu:open',
    shop: (o) => ids(o[0]).join() === 'menu:shop_bestellungen,menu:shop_oeffnen,menu:open',
    vertrag: (o) => ids(o[0]).length === 6 && ids(o[0])[5] === 'menu:open',
    studio: (o) => ids(o[0]).join() === 'menu:zeiten,menu:voll,menu:anfahrt,menu:open',
    ernaehrung: (o) => ids(o[0]).length === 8 && ids(o[0])[7] === 'menu:open' && /keine ärztliche/.test(o[0].text),
    zeiten: (o) => /Öffnungszeiten/.test(o[0].text),
    team: (o) => alerts.length === 1 && /Team weiter/.test(o[0].text),
    p_zeigen: (o) => /Ruhezeit läuft seit 01\.12\.2026 bis 31\.01\.2027/.test(o[0].text),
    p_aendern: (o) => /Link pause/.test(o[0].text),
    k_ende: (o) => /gekündigt und läuft bis zum 31\.03\.2027/.test(o[0].text),
    k_bleiben: (o) => ids(o[0]).join() === 'menu:team,menu:nein,menu:open' && !/Rabatt|gratis|€/.test(o[0].text),
  };
  const typDaten = {
    mitglied: () => {},
    pause: () => { pausen = { current: [{ startDate: '2026-12-01', endDate: '2027-01-31', state: 'ACCEPTED' }] }; },
    kuendigung: () => { vertrag = { contractId: 77, rateName: 'Basic 52', cancelled: true, cancellationDate: '31.03.2027', endDate: '31.03.2027' }; },
  };
  for (const typ of ['mitglied', 'pause', 'kuendigung']) {
    await reset(); typDaten[typ]();
    const o0 = await inbound('Menü');
    ok(o0[0].buttons.content === 'menue_' + typ, 'D7 Typ erkannt: ' + typ);
    for (const p of LM.punkte(typ)) {
      await reset(); typDaten[typ]();
      const o = await inbound(p.title, p.id);
      const k = p.id.slice(5);
      ok(erwartet[k](o), 'D8 ' + typ + ' · ' + p.title + ' → ' + JSON.stringify(o.map((x) => x.text.slice(0, 60))));
      if (k !== 'bericht') ok(agentAufrufe.length === 0 && modellAufrufe === 0, 'D9 ohne Modell: ' + typ + ' · ' + p.title);
    }
  }
  // Unterpunkte mit fester Antwort
  const unter = {
    v_pause: (o) => /Link pause/.test(o[0].text), v_cancel: (o) => /Link cancel/.test(o[0].text), v_payment: (o) => /Link payment/.test(o[0].text),
    v_address: (o) => /Link address/.test(o[0].text), v_documents: (o) => /Link documents/.test(o[0].text),
    shop_oeffnen: (o) => /shop\.fit-inn-trier\.de/.test(o[0].text), shop_bestellungen: (o) => /Shop-Bestellung/.test(o[0].text),
    nein: (o) => /Bescheid/.test(o[0].text),
  };
  for (const k of Object.keys(unter)) {
    await reset();
    const o = await inbound('x', 'menu:' + k);
    ok(unter[k](o) && agentAufrufe.length === 0 && modellAufrufe === 0, 'D10 Unterpunkt ' + k);
  }
  // Unterpunkte, die einen vorhandenen Ablauf mit festem Satz starten
  for (const k of ['termin_buchen', 'termin_absagen']) {
    await reset();
    await inbound('x', 'menu:' + k);
    ok(agentAufrufe.length === 1 && agentAufrufe[0].text === LM.WEITER[k], 'D11 ' + k + ' → fester Satz an den Termin-/Werte-Weg');
  }

  // „Plan ansehen“ (live: WA_MITGLIEDSDATEN=1) → Werte-Weg mit den Mitgliedsdaten-Werkzeugen, nie der Concierge
  await reset(); process.env.WA_MITGLIEDSDATEN = '1';
  { const logs = []; const orig = console.log; console.log = (...x) => { logs.push(x.join(' ')); };
    try { await inbound('x', 'menu:plan_zeigen'); } finally { console.log = orig; }
    ok(agentAufrufe.length === 0 && logs.some((l) => /"path":"md_wish"/.test(l)), 'D12 „Plan ansehen“ → Werte-Weg'); }
  delete process.env.WA_MITGLIEDSDATEN;

  // ── E) Menü-Knopf an Lenas Antworten ──
  await reset();
  out = await inbound('Wie lange habt ihr heute auf?');
  ok(ids(out[0]).join() === 'menu:open', 'E1 Antwort ohne Rückfrage → nur „☰ Menü“');
  out = await inbound('Danke'); ok(!out[0].buttons, 'E2 Takt: nächste Antwort ohne Menü');
  out = await inbound('Und am Sonntag?'); ok(!out[0].buttons, 'E3 Takt: übernächste ohne Menü');
  out = await inbound('Super'); ok(ids(out[0]).join() === 'menu:open', 'E4 jede 3. wieder mit Menü');
  concierge = 'Möchtest du einen Termin? [[antworten: Ja, gerne | Nein, danke]]';
  out = await inbound('Ich will was buchen');
  ok(ids(out[0]).join() === 'opt_1,opt_2,menu:open', 'E5 Frage mit 2 Knöpfen + Menü');
  concierge = 'Welcher Tag? [[antworten: Heute | Morgen | Diese Woche]]';
  out = await inbound('Termin');
  ok(ids(out[0]).length === 4 && ids(out[0])[3] === 'menu:open', 'E6 3 Optionen → Liste mit Menü');
  const WAC = require('../lib/waContext');
  const st = await WAC.load(MEMBER.id);
  ok(st.open && st.open.options.indexOf('☰ Menü') < 0, 'E7 Menü-Knopf nicht als Antwort-Option gemerkt');
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Frage 2/8: Wie oft trainierst du?', 'Lena', { fest: 'kennenlernen' });
  ok(!sent[0].buttons, 'E8 fester Ablauf: kein Menü');
  await reset(); fenster = 'closed';
  await WA.ownerReply(MEMBER.id, 'V1', 'Gern geschehen!', 'Lena');
  ok(!sent[0].buttons, 'E9 Fenster zu: kein Menü');
  await reset(); takeover = { by: 'Gudrun' };
  await WA.ownerChoice(MEMBER.id, 'V1', 'Passt das?', [{ id: 'opt_1', title: 'Ja' }, { id: 'opt_2', title: 'Nein' }], 'Passt das?', 'Lena');
  ok(ids(sent[0]).length === 2, 'E10 Team-Übernahme: kein Menü');
  await reset();
  await WA.ownerReply(MEMBER.id, 'V1', 'Hallo, hier ist Gudrun.', 'Team');
  ok(!sent[0].buttons, 'E11 Team-Text: kein Menü');

  // ── F) Andere Nummer / Schalter aus: alles wie vorher ──
  await reset(); vPhone = ANDERE;
  out = await inbound('Menü', '', ANDERE);
  ok(agentAufrufe.length === 1 && !out[0].buttons, 'F1 andere Nummer: „Menü“ normal an Lena, kein Knopf');
  await reset('aus');
  out = await inbound('Menü');
  ok(agentAufrufe.length === 1 && !out[0].buttons, 'F2 Schalter aus: unverändert');
  await inbound('x', 'menu:open');
  ok(agentAufrufe.length === 2, 'F3 Schalter aus: Menü-Kennung ohne Wirkung');

  // ── G) Interessent / Probetraining-Gast (fester Weg je Punkt) ──
  ok((await LM.typ({ lead: true })) === 'lead', 'G1 Interessent ohne Termin');
  ok((await LM.typ({ lead: true, gast: { at: Date.now() + 86400000 } })) === 'gast', 'G2 Probetraining gebucht → Gast');
  ok((await LM.typ({ lead: true, gast: { at: Date.now() - 86400000 } })) === 'lead', 'G3 Probetraining vorbei → Interessent');
  const leadErw = {
    probe: (r) => r.art === 'auswahl' && /angebot\.fit-inn-trier\.de\/konfigurator/.test(r.body) && r.options[0].id === 'menu:probe_chat',
    preise: (r) => r.art === 'text' && /fit-inn-trier\.de\/preise/.test(r.text) && !/\d+[,.]\d{2}\s*€/.test(r.text),
    mitglied: (r) => r.art === 'text' && /mitglied-werden/.test(r.text),
    zeiten: (r) => r.art === 'text' && /Öffnungszeiten/.test(r.text),
    voll: (r) => r.art === 'text' && /Auslastung/.test(r.text),
    anfahrt: (r) => r.art === 'text' && /Auf Hirtenberg 8, 54296 Trier/.test(r.text),
    ernaehrung: (r) => r.art === 'auswahl' && r.options.length === 7 && r.options[6].id === 'menu:open' && !r.options.some((x) => x.id === 'menu:ern_plan'),
    team: (r) => r.art === 'team',
    g_termin: (r) => r.art === 'auswahl' && /Dein Probetraining ist am/.test(r.body),
    g_aendern: (r) => r.art === 'weiter' && r.text === LM.WEITER.g_aendern,
    g_mitbringen: (r) => r.art === 'text' && /Handtuch/.test(r.text) && /Hallenschuhe/.test(r.text),
  };
  for (const typ of ['lead', 'gast']) {
    for (const p of LM.punkte(typ)) {
      const r = await LM.ausfuehren(p.id.slice(5), { typ: typ, gast: typ === 'gast' ? { at: Date.parse('2026-12-23T17:00:00Z') } : null });
      ok(leadErw[p.id.slice(5)](r), 'G4 ' + typ + ' · ' + p.title + ' → ' + JSON.stringify(r).slice(0, 100));
    }
  }
  ok((await LM.ausfuehren('probe_chat', { typ: 'lead' })).text === LM.WEITER.probe_chat, 'G5 „Hier im Chat buchen“ → fester Satz an den Lead-Agenten');
  ok((await LM.ausfuehren('bereich', { typ: 'lead' })).art === 'menue', 'G6 Mitglieder-Punkt bei Interessent → eigenes Menü');
  ok((await LM.ausfuehren('g_termin', { typ: 'gast' })).body === LM.TXT.gastOhneTermin, 'G7 Gast ohne Termin-Daten → nichts erfunden');
  ok((await LM.erkenne({ text: '🎟 Probetraining buchen' }, 'lead', 'p' + PHONE)).punkt === 'probe', 'G8 Titel mit Emoji ohne Kennung');
  ok((await LM.erkenne({ text: 'Probetraining buchen' }, 'lead', 'pXYZ')) === null, 'G9 Titel ohne Emoji ohne gezeigtes Menü → normal');

  // ── H) Web-Kanal: eigener Schalter ──
  await reset('aus'); process.env.WA_MENUE_WEB = '1';
  const Kanal = require('../lib/kanal');
  await Kanal.lauf({ kanal: 'web' }, () => WA.handleInbound({ req, memberId: MEMBER.id, msg: { from: 'web:1', text: 'Menü', id: 'w1', payload: '' }, vorgang: { id: 'V1', messages: [] } }));
  ok(sent.length === 1 && sent[0].buttons && sent[0].buttons.options.length === 10, 'H1 Website-Chat: Menü mit WA_MENUE_WEB=1');

  ok(/Wähl einfach aus/.test(sent[0].buttons.body), 'H2 Website-Text ohne „Auswählen“');
  // Gäste im Website-Chat: Interessenten-Menü über den Kern, feste Antworten
  process.env.LENA_KERN = '1';
  const Kern = require('../lib/lenaKern');
  let g = await Kern.gast({ text: 'Menü' });
  ok(g.ok && g.nachrichten[0].optionen.length === 8 && g.nachrichten[0].optionen[0].id === 'menu:probe', 'H3 Gast: Interessenten-Menü');
  g = await Kern.gast({ text: '📍 Anfahrt' });
  ok(g.ok && /Auf Hirtenberg 8/.test(g.nachrichten[0].text), 'H4 Gast: Menü-Knopf (Titel) → feste Antwort');
  g = await Kern.gast({ text: '🙋 Mit dem Team sprechen' });
  ok(g.ok && /0651 308524/.test(g.nachrichten[0].text), 'H5 Gast: Team-Weg im Website-Chat');
  delete process.env.WA_MENUE_WEB;
  g = await Kern.gast({ text: 'Menü' });
  ok(!g.ok, 'H6 Gast: Schalter aus → wie vorher');

  console.log('lena-menue-a0475: ' + n + ' Prüfungen ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
