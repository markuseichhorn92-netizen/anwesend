'use strict';
require('./_ohne-kv');   // A-0699: nie der echte Speicher
// A-0494 Lena-Menü: Ernährungstipps (Markus 19.12.2026 ~11:51: „Was mir im Menü noch fehlt, sind Ernährungsberatung-Tipps“) + Nachtrag
// („Hier fehlt als Beispiel auch noch mal der Menüpunkt“: JEDE Unterauswahl/feste Folgeantwort im Menü trägt „☰ Menü“).
// Geprüft: Menü-Aufbau je Kundentyp (Mitglied 10 Plätze: Studio-Infos fasst Öffnungszeiten/Auslastung/Anfahrt zusammen), jeder
// Ernährungs-Punkt liefert seine feste Antwort ohne Modell (Hinweis „keine ärztliche Beratung“, nur belegte Preise, kein UpFit/Anbietername),
// Folge-Knöpfe + Menü, KEIN Menü-Zweig ohne Menü-Knopf (WhatsApp Mitglied, Interessent, Website-Gast), Schalter aus = unverändert. Kein Netz.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_SCHUTZ', 'WA_MITGLIEDSDATEN', 'WA_UEBERLENA', 'WA_ECHTE_KI', 'WA_STORNO_NACHFASSEN', 'WA_BETREUUNG', 'WA_PLAN_ABLAUF',
  'WA_EMPFEHLUNG', 'WA_BEWERTUNG', 'WA_SHOP_EMPFEHLUNG', 'WA_BESCHWERDEN', 'WA_KENNENLERNEN', 'WA_ANTWORT_KNOEPFE', 'WA_BERICHT', 'WA_BILDER',
  'WA_MENUE', 'WA_MENUE_NUR', 'WA_MENUE_TAKT', 'WA_MENUE_WEB', 'TWILIO_WA_QR1_SID', 'TWILIO_WA_MENUE_MITGLIED_SID', 'TWILIO_WA_MENUE_LEAD_SID'].forEach((k) => { delete process.env[k]; });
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
const KERN = require('../lib/lenaKern');
const fest = (s) => (s.text || (s.buttons && s.buttons.body) || '');
const ERN_IDS = ['menu:ern_abnehmen', 'menu:ern_muskel', 'menu:ern_training', 'menu:ern_eiweiss', 'menu:ern_rezepte', 'menu:ern_plan', 'menu:ern_beratung'];
(async function () {
  // ── A) Aufbau ──
  await reset();
  const mi = LM.MENUES.mitglied;
  ok(mi.length === 10 && mi.indexOf('studio') >= 0 && mi.indexOf('ernaehrung') >= 0 && mi.indexOf('zeiten') < 0 && mi.indexOf('voll') < 0, 'A1 Mitglieder-Menü: 10 Plätze, Studio-Infos + Ernährungstipps statt Zeiten/Auslastung');
  ['pause', 'kuendigung', 'lead'].forEach((t) => ok(LM.MENUES[t].indexOf('ernaehrung') >= 0 && LM.MENUES[t].length <= 10, 'A2 Ernährungstipps im Menü ' + t));
  ok(LM.MENUES.gast.indexOf('ernaehrung') < 0, 'A3 Probetraining-Gast: eigenes kurzes Menü ohne Ernährung');
  const st = LM.UNTER.studio.options.map((o) => o.id).join();
  ok(st === 'menu:zeiten,menu:voll,menu:anfahrt', 'A4 Studio-Infos enthält Öffnungszeiten, Auslastung, Anfahrt – nichts Wichtiges verloren');
  ok(LM.P.ernaehrung.title.length <= 24 && LM.P.ernaehrung.beschreibung.length <= 72 && LM.P.studio.title.length <= 24 && LM.P.studio.beschreibung.length <= 72, 'A5 Titel ≤ 24, Beschreibung ≤ 72');
  ok(LM.UNTER.ernaehrung.options.map((o) => o.id).join() === ERN_IDS.join() && LM.UNTER.ernaehrung.options.length + 1 <= 10, 'A6 7 Ernährungs-Punkte + Menü ≤ 10');
  ok(LM.UNTER.ernaehrungLead.options.length === 6 && !LM.UNTER.ernaehrungLead.options.some((o) => o.id === 'menu:ern_plan'), 'A7 Interessent: ohne „Mein Ernährungsplan“ (nur für Mitglieder)');
  ok(LM.vorlagenInhalt('mitglied').friendly_name === 'fi_wa_menue_mitglied_v2' && LM.vorlagenInhalt('gast').friendly_name === 'fi_wa_menue_gast_v1', 'A8 geänderte Menüs bekommen neue Twilio-Vorlagen (v2), Gast bleibt v1');
  ok(LM.vorlagenInhalt('mitglied').types['twilio/list-picker'].items.length === 10, 'A9 Vorlage Mitglied: 10 Einträge');
  ok(LM.vorlagenInhalt('mitglied').types['twilio/list-picker'].items.every((x) => x.item.length <= 24 && x.description.length <= 72), 'A10 Vorlage: WhatsApp-Längen');

  // ── B) Mitglied: jeder Ernährungs-Punkt per Knopf, fest, ohne Modell ──
  let o = await inbound('x', 'menu:ernaehrung');
  ok(ids(o[0]).join() === ERN_IDS.concat(['menu:open']).join() && /keine ärztliche/.test(o[0].buttons.body), 'B1 Unterliste: 7 Punkte + „☰ Menü“, Hinweis keine ärztliche Beratung');
  ok(agentAufrufe.length === 0 && modellAufrufe === 0 && stats.indexOf('wa_menue_ernaehrung') >= 0, 'B2 ohne Modell, Zähler');
  const erw = {
    'menu:ern_abnehmen': (t) => /Abnehmen/.test(t) && /Energiedefizit/.test(t) && /30 g Ballaststoffe/.test(t),
    'menu:ern_muskel': (t) => /Muskelaufbau/.test(t) && /1,4 bis 2,0 g/.test(t) && /Nierenerkrankungen/.test(t),
    'menu:ern_training': (t) => /Nach dem Training/.test(t) && /1,5 Liter/.test(t),
    'menu:ern_rezepte': (t) => /angebot\.fit-inn-trier\.de\/rezepte/.test(t),
    'menu:ern_plan': (t) => /Ernährungsmodul/.test(t) && /Ernährungsplan erstellen/.test(t) && /fit-inn-trier\.de\/ernaehrungsplan-trier/.test(t) && /angebot\.fit-inn-trier\.de\/app\/fitinn/.test(t) && /kostenlos/.test(t),
    'menu:ern_beratung': (t) => /Stoffwechselanalyse[^\n]*99 €/.test(t) && /Stoffwechsel-Coaching[^\n]*199 €/.test(t) && /Soll sich jemand bei dir melden/.test(t),
    'menu:ern_eiweiss': (t) => /shop\.fit-inn-trier\.de/.test(t) && /ersetzt keine abwechslungsreiche Ernährung/.test(t),
  };
  for (const id of ERN_IDS) {
    await reset();
    o = await inbound('x', id);
    const t = fest(o[0]);
    ok(erw[id](t), 'B3 fester Inhalt ' + id + ' → ' + t.slice(0, 50));
    ok(agentAufrufe.length === 0 && modellAufrufe === 0, 'B4 ohne Modell ' + id);
    ok(ids(o[0]).length >= 2 && ids(o[0]).length <= 3 && ids(o[0])[ids(o[0]).length - 1] === 'menu:open', 'B5 Folge-Knöpfe + „☰ Menü“ zuletzt (WhatsApp-Maximum 3) ' + id + ' → ' + ids(o[0]).join());
    ok(!/upfit|satisfeat|garantier|heilt|Diagnose/i.test(t), 'B6 keine verbotenen Wörter ' + id);
    if (/Abnehmen|Muskelaufbau|Nach dem Training/.test(t.split('\n')[0] + t)) ok(/keine ärztliche oder ernährungsmedizinische Beratung/.test(t), 'B7 Hinweis keine ärztliche Beratung ' + id);
    ok(!/\d+[,.]\d{2}\s*€/.test(t.replace(/4,90 €/, '')) , 'B8 keine erfundenen Preise ' + id);
  }
  // Folgeknöpfe führen weiter (Mehr Tipps → Unterliste, Ja bitte melden → Team)
  await reset(); o = await inbound('x', 'menu:ern_abnehmen');
  ok(ids(o[0]).join() === 'menu:ernaehrung,menu:ern_plan,menu:open', 'B9 Abnehmen → Mehr Tipps / Mein Ernährungsplan / Menü');
  o = await inbound('x', 'menu:ernaehrung'); ok(ids(o[0]).length === 8, 'B10 „Mehr Tipps“ öffnet die Unterliste');
  await reset(); o = await inbound('x', 'menu:ern_beratung');
  ok(ids(o[0]).join() === 'menu:team,menu:nein,menu:open', 'B11 Beratung → „Ja, bitte melden“ / „Nein“ / Menü');
  o = await inbound('x', 'menu:team');
  ok(alerts.length === 1 && /Team weiter/.test(fest(o[0])) && ids(o[0]).join() === 'menu:open', 'B12 „Ja, bitte melden“ → Team bekommt es, Antwort mit Menü');
  // Eiweiß & Supplements mit eingeschalteter Shop-Empfehlung (A-0425): fester Auslöser-Satz an die Shop-Weiche, nie freie Empfehlung durchs Menü
  await reset(); process.env.WA_SHOP_EMPFEHLUNG = '1';
  const SE = require('../lib/waShopEmpfehlung');
  ok(SE.explicit(LM.WEITER.ern_eiweiss) && !SE.gesundheit(LM.WEITER.ern_eiweiss), 'B13 Auslöser-Satz wird von der Shop-Weiche als ausdrücklicher Wunsch erkannt');
  { const logs = []; const orig = console.log; console.log = (...x) => { logs.push(x.join(' ')); };
    try { await inbound('x', 'menu:ern_eiweiss'); } finally { console.log = orig; }
    ok(agentAufrufe.length === 0 && logs.some((l) => /"path":"shop_wish"/.test(l)), 'B14 Eiweiß & Supplements → Shop-Weiche (A-0425), nie der Concierge'); }
  delete process.env.WA_SHOP_EMPFEHLUNG;
  // Getippt / Nummer
  await reset(); await inbound('Menü');
  o = await inbound('9'); ok(ids(o[0]).length === 8 && /Ernährungstipps/.test(fest(o[0])), 'B15 Nummer 9 im Mitglieder-Menü → Ernährungstipps');
  o = await inbound('Rezepte'); ok(/rezepte/.test(fest(o[0])) && agentAufrufe.length === 0, 'B16 getippter Titel „Rezepte“ nach der Unterliste');
  await reset(); await inbound('Menü'); o = await inbound('🥗 Ernährungstipps'); ok(ids(o[0]).length === 8, 'B17 Titel mit Emoji');
  // Studio-Infos
  await reset(); o = await inbound('x', 'menu:studio');
  ok(ids(o[0]).join() === 'menu:zeiten,menu:voll,menu:anfahrt,menu:open', 'C1 Studio-Infos: 3 Punkte + Menü');
  for (const [id, re] of [['menu:zeiten', /Öffnungszeiten/], ['menu:voll', /angenehm ruhig/], ['menu:anfahrt', /Auf Hirtenberg 8/]]) {
    o = await inbound('x', id); ok(re.test(fest(o[0])) && ids(o[0]).join() === 'menu:open' && agentAufrufe.length === 0, 'C2 ' + id + ' → feste Antwort mit Menü');
  }

  // ── D) Nachtrag: KEIN Menü-Zweig ohne Menü-Knopf ──
  const regel = (r) => r.art === 'menue' || r.art === 'weiter' || (r.art === 'auswahl' && r.options[r.options.length - 1].id === 'menu:open' && r.options.length <= 10) || ((r.art === 'text' || r.art === 'team') && r.menue === true);
  let geprueft = 0;
  for (const typ of LM.TYPEN) {
    const alle = new Set(LM.MENUES[typ].map((k) => LM.P[k].id));
    LM.IDS.forEach((id) => alle.add(id));
    for (const id of alle) {
      const r = await LM.ausfuehren(id.slice(5), { typ: typ, memberId: MEMBER.id, gast: { at: Date.parse('2026-12-23T17:00:00Z') } });
      ok(regel(r), 'D1 Menü-Regel ' + typ + ' · ' + id + ' → ' + r.art);
      geprueft++;
    }
  }
  ok(geprueft > 150, 'D2 alle Zweige aller Typen geprüft (' + geprueft + ')');
  // …und im echten WhatsApp-Weg (Mitglied): jede Kennung, die nicht in einen Ablauf führt, endet mit „☰ Menü“
  for (const id of LM.IDS) {
    await reset(); pausen = { current: [{ startDate: '2026-12-01', endDate: '2027-01-31', state: 'ACCEPTED' }] };
    if ((await LM.ausfuehren(id.slice(5), { typ: 'mitglied', memberId: MEMBER.id })).art === 'weiter') continue;   // geht in einen Ablauf (D4)
    o = await inbound('x', id);
    ok(agentAufrufe.length === 1 || o.length >= 1 && (ids(o[o.length - 1]).indexOf('menu:open') >= 0 || !!(o[o.length - 1].buttons && o[o.length - 1].buttons.content)), 'D3 WhatsApp-Weg endet mit „☰ Menü“: ' + id);
  }
  // Ablauf nach Menü-Weg: die nächste Info-Antwort trägt den Menü-Knopf (nicht erst jede 3.)
  await reset(); o = await inbound('x', 'menu:termin_buchen');
  ok(agentAufrufe.length === 1 && ids(o[0]).join() === 'menu:open', 'D4 Antwort auf „Termin buchen“ trägt „☰ Menü“ (nicht erst jede 3.)');
  await reset(); await inbound('Wie lange habt ihr heute auf?'); o = await inbound('x', 'menu:bericht');
  ok(ids(o[0]).join() === 'menu:open', 'D5 auch kurz nach einer Menü-Antwort: Weg in einen Ablauf zeigt „☰ Menü“');

  // ── E) Interessent (WhatsApp-Lead) und Website-Gast ──
  const g1 = await LM.ausfuehren('ernaehrung', { typ: 'lead' });
  ok(g1.options.length === 7 && g1.options[6].id === 'menu:open', 'E1 Interessent: 6 Punkte + Menü');
  const ge = await LM.ausfuehren('ern_eiweiss', { typ: 'lead' });
  ok(ge.art === 'auswahl' && /shop\.fit-inn-trier\.de/.test(ge.body) && !ge.options.some((x) => x.id === 'menu:ern_plan'), 'E2 Interessent: Eiweiß = fester Shop-Link, nie Modell');
  process.env.WA_MENUE_WEB = '1'; process.env.LENA_KERN = '1';
  let g = await KERN.gast({ text: 'Menü' });
  ok(g.ok && g.nachrichten[0].optionen.some((x) => x.id === 'menu:ernaehrung'), 'E3 Website-Gast: Menü hat Ernährungstipps');
  g = await KERN.gast({ text: '🥗 Ernährungstipps' });
  ok(g.ok && g.nachrichten[0].optionen.length === 7 && g.nachrichten[0].optionen[6].id === 'menu:open' && /keine ärztliche/.test(g.nachrichten[0].text), 'E4 Website-Gast: Unterliste mit Menü');
  for (const id of LM.UNTER.ernaehrungLead.options.map((x) => x.id)) {
    g = await KERN.gast({ text: 'x', payload: id });
    ok(g.ok && g.nachrichten[0].optionen.some((x) => x.id === 'menu:open') && g.nachrichten[0].text, 'E5 Website-Gast ' + id + ' mit Menü');
  }
  g = await KERN.gast({ text: 'x', payload: 'menu:ern_beratung' });
  g = await KERN.gast({ text: 'x', payload: 'menu:team' });
  ok(g.ok && /0651 308524/.test(g.nachrichten[0].text) && g.nachrichten[0].optionen[0].id === 'menu:open', 'E6 Website-Gast: Team-Antwort mit Menü');
  g = await KERN.gast({ text: 'x', payload: 'menu:zeiten' });
  ok(g.ok && g.nachrichten[0].optionen[0].id === 'menu:open', 'E7 Website-Gast: feste Textantwort mit Menü');
  // Website-Gäste schicken beim Antippen nur den TITEL (ohne Kennung): jeder Knopf der Ernährungs-Zweige muss so erkannt werden
  const titel = LM.UNTER.ernaehrungLead.options.concat(LM.UNTER.ernMehr.options, LM.UNTER.ernBeratung.options, LM.UNTER.ernFolge.options);
  for (const t of titel) {
    g = await KERN.gast({ text: t.title });
    ok(g.ok && g.nachrichten[0].text && g.nachrichten[0].optionen.some((x) => x.id === 'menu:open'), 'E8 Gast tippt Titel „' + t.title + '“ → feste Antwort mit Menü');
  }
  ok(modellAufrufe === 0, 'E9 Website-Gast: nie das Modell');
  delete process.env.WA_MENUE_WEB;

  // ── F) Schalter aus / andere Nummer = unverändert ──
  await reset('aus');
  o = await inbound('x', 'menu:ernaehrung');
  ok(agentAufrufe.length === 1 && !o[0].buttons, 'F1 WA_MENUE aus: Ernährungstipps-Kennung ohne Wirkung, normal an Lena');
  await reset();
  vPhone = ANDERE; o = await inbound('x', 'menu:ernaehrung', ANDERE);
  ok(agentAufrufe.length === 1 && !o[0].buttons, 'F2 andere Nummer: unverändert');

  console.log('lena-menue-ernaehrung-a0494: ' + n + ' Prüfungen ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
