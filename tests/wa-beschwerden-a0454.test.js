'use strict';
// A-0454: Lena hinterlegt/ändert/entfernt/liest körperliche Beschwerden in der MyWellness-Anamnese – nur für das erkannte
// Mitglied, nur nach E-Mail-Code (Web: Sitzung) + Gesundheits-Einwilligung, nur nach ausdrücklichem „Ja“ auf den Vorschlag.
// Echter Webhook-Weg (lib/waAssistant.handleInbound): Vorgang wird VOR der neuen Nachricht geladen (Lehre A-0371/A-0384).
// Modell geskriptet, Schreib-Dienst und Mail ersetzt – keine Netzaufrufe, nichts wird gesendet.
process.env.MAGICLINE_MODE = 'mock';
for (const k of ['WA_BESCHWERDEN', 'MW_BESCHWERDE_URL', 'MW_BESCHWERDE_TOKEN', 'WA_BESCHWERDEN_WARTEN', 'WA_MD_CODE', 'WA_MD_CODE_ALLE', 'WA_MW_WERTE', 'MW_BRIDGE_URL', 'MW_BRIDGE_TOKEN',
  'WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_DIREKT', 'WA_PLAN_PROFIL', 'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_CUSTOM', 'MW_ASSIGN_URL', 'MW_ASSIGN_TOKEN', 'WA_SHOP_EMPFEHLUNG', 'WA_KENNENLERNEN', 'FINN_AGENTS']) delete process.env[k];
process.env.WA_MITGLIEDSDATEN = '1';

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1212753500, firstName: 'Christopher', lastName: 'Test', dateOfBirth: '1990-01-01', email: 'c@example.invalid' };
inject('lib/members.js', { rateLimit: async () => true, createSession: async () => 'tok', destroySession: async () => {}, getMember: async () => MEMBER });
inject('lib/opsStat.js', { bump: async () => {} });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = []; const alerts = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async (m, v, g) => { alerts.push(g); return {}; }, reply: async () => ({}), appendSend: async () => ({}) });
const sent = [];
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async (m, v, text, o) => { sent.push({ text, buttons: o && o.buttons ? o.buttons : null, author: o && o.author }); return { ok: true, channel: 'whatsapp' }; } });
inject('lib/waAuth.js', { firstSeen: async () => true, getVerified: async () => null, touch: async () => {} });
inject('lib/waIntro.js', { discloseOnce: async () => false });
let agentsOn = false; const concierge = [];
inject('lib/finn/channels.js', { agentsOn: () => agentsOn, whatsapp: async (o) => { concierge.push(o.text); return { handled: true, text: 'Ich gebe das an das Team weiter (#C-1001).', agent: 'concierge' }; } });

const AI = require('../lib/ai');
const WAA = require('../lib/waAssistant');
const WAAgent = require('../lib/waAgent');
const BS = require('../lib/waBeschwerden');
const MD = require('../lib/waMitgliedsdaten');
const MDC = require('../lib/waMdCode');
const H = require('../lib/waHealth');
const KV = require('../lib/finn/kv');
const MWW = require('../lib/mwWerte');
const Kanal = require('../lib/kanal');

const CHRIS = 'Kannst du in meinem Profil Beschwerden hinterlegen? Ich habe an der rechten Schulter ein Impingement-Syndrom seit August 2024.';
const VERMERK = 'Impingement-Syndrom an der rechten Schulter seit August 2024';
const URL = 'https://bridge.example.invalid/intern-api/mw-beschwerde';
const HEUTE = new Date('2026-12-18T10:00:00Z');
BS.D.now = () => HEUTE;
const ML = { customer: { get: async () => ({ ok: true, data: { firstName: MEMBER.firstName, lastName: MEMBER.lastName, dateOfBirth: MEMBER.dateOfBirth, email: MEMBER.email } }) } };
BS.D.ML = () => ML; MDC.D.ML = () => ML;
const mails = [];
MDC.D.code = () => '123456';
MDC.D.mail = () => ({ hasMail: true, sendMailRaw: async (o) => { mails.push(o); return { ok: true }; } });
const LOG = [];
MD.D.store = () => ({ hasStore: true, redisPipeline: async (cmds) => { cmds.forEach((c) => { if (c[0] === 'RPUSH') LOG.push(c[2]); }); return []; } });
let vergessen = 0; const altForget = MWW.forget; MWW.forget = (id) => { vergessen++; return altForget(id); };

// ── Modell-Skript ──
let script = []; const calls = [];
AI.hasAI = true;
AI.messagesRaw = async (o) => { calls.push(o); const r = script.shift(); return r || { ok: true, content: [{ type: 'text', text: 'Keine Aktion' }] }; };
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const say = (text) => ({ ok: true, content: [{ type: 'text', text }] });

// ── Schreib-Dienst + Coach (fetch) ──
const dienst = []; let ANTWORT = null;
global.fetch = async (url, opt) => {
  if (url === URL) { dienst.push({ body: JSON.parse(opt.body), auth: opt.headers.Authorization }); const a = typeof ANTWORT === 'function' ? ANTWORT(JSON.parse(opt.body)) : ANTWORT; return { status: 200, json: async () => a }; }
  return { status: 200, text: async () => JSON.stringify({ ok: true, answer: 'Coach-Antwort' }), json: async () => ({ ok: true, answer: 'Coach-Antwort' }) };
};

const req = { headers: { host: 'x.test' } };
const PHONE = '4915100000000';
const V = { id: 'V1', messages: [] };
async function inbound(text, o) {
  o = o || {};
  const v = { id: V.id, messages: V.messages.slice() };   // Vorgang VOR dem Protokollieren der neuen Nachricht
  const before = sent.length;
  const lauf = () => WAA.handleInbound({ req, memberId: MEMBER.id, msg: { from: o.phone || PHONE, text, id: 'm' + Math.random() }, vorgang: v });
  if (o.web) await Kanal.lauf({ kanal: 'web', memberId: String(MEMBER.id) }, lauf); else await lauf();
  V.messages.push({ from: 'member', text });
  sent.slice(before).forEach((s) => V.messages.push({ from: 'team', text: s.text }));
  return sent.slice(before);
}
const last = () => sent[sent.length - 1];
const titles = (s) => (s && s.buttons && s.buttons.options ? s.buttons.options.map((x) => x.title) : []);
const vorschlag = (extra) => toolUse('beschwerde_vorschlagen', Object.assign({ aktion: 'setzen', art: 'gelenk', stelle: 'ShoulderRight', vermerk: VERMERK }, extra || {}));
const anVorschlag = (s) => !!(s && /Stelle: Rechte Schulter/.test(s.text));

(async () => {
  let pass = true; const ok = (l, c, extra) => { if (!c) pass = false; console.log((c ? 'OK  ' : 'FAIL') + ' ' + l + (c ? '' : ' -- ' + (extra || ''))); };

  // ════ 1) Schalter AUS = alter Stand ════
  ok('1. Schalter aus: keine Beschwerden-Werkzeuge', BS.tools({ planOk: true, health: true }).length === 0 && !WAAgent.activeTools({ planOk: true, health: true }).some((t) => /beschwerde/.test(t.name)));
  agentsOn = true;
  let out = await inbound(CHRIS);
  ok('1a. Schalter aus: Christophers Satz landet wie bisher beim Concierge (keine Einwilligungsfrage, kein Modell, kein Dienst)', concierge.length === 1 && calls.length === 0 && dienst.length === 0 && /#C-1001/.test(out.map((s) => s.text).join('\n')), JSON.stringify(out));
  agentsOn = false;
  out = await inbound(CHRIS);
  ok('1b. Schalter aus, ohne Agenten: wie bisher Übergabe ans Team (beschwer → heikel)', alerts.length === 1 && /Kollegen aus dem Team/.test(last().text) && dienst.length === 0);
  process.env.WA_BESCHWERDEN = '1';
  ok('1c. WA_BESCHWERDEN=1 ohne MW_BESCHWERDE_URL bleibt aus', BS.on() === false && !H.HEALTH_RE.test(CHRIS));
  process.env.MW_BESCHWERDE_URL = URL; process.env.MW_BESCHWERDE_TOKEN = 'x'.repeat(40);
  ok('1d. Schalter + Dienst → an', BS.on() === true);
  agentsOn = true; concierge.length = 0; alerts.length = 0; V.messages = [];

  // ════ 2) Ohne Einwilligung / ohne Code: nichts ════
  out = await inbound(CHRIS);
  ok('2. Einwilligung fehlt → feste Rückfrage, kein Modell, kein Dienst, kein Concierge', last().text === H.CONSENT_TEXT && calls.length === 0 && dienst.length === 0 && concierge.length === 0, JSON.stringify(out));
  out = await inbound('Nein');
  ok('2a. „Nein“ zur Einwilligung → ehrlicher Hinweis, nichts eingetragen, kein Vorschlag', /Ohne deine Zustimmung/.test(last().text) && dienst.length === 0 && !(await KV.getJSON(BS.vsKey(MEMBER.id))) && concierge.length === 0, JSON.stringify(out));
  await inbound(CHRIS);
  script = [vorschlag()];
  out = await inbound('Ja');
  ok('2b. Einwilligung „Ja“ → Christophers Satz erreicht das Werkzeug (Modell mit beschwerde_vorschlagen, nicht Concierge/Team)', calls.length === 1 && calls[0].tools.some((t) => t.name === 'beschwerde_vorschlagen') && concierge.length === 0 && alerts.length === 0 && /Aktuelle Nachricht des Mitglieds: Kannst du in meinem Profil Beschwerden/.test(JSON.stringify(calls[0].messages)), JSON.stringify(out));
  ok('2c. Ohne E-Mail-Code: Code-Mail statt Vorschlag, nichts gemerkt, kein Dienst', mails.length === 1 && /6-stelligen Code/.test(last().text) && !last().buttons && !(await KV.getJSON(BS.vsKey(MEMBER.id))) && dienst.length === 0, JSON.stringify(last()));
  ok('2d. Systemtext: keine Diagnose, Muskel nur ausdrücklich, Seite nachfragen, kein Team-Verweis', /keine Diagnose/.test(calls[0].system) && /art muskel nur/.test(calls[0].system) && /Seite unklar/.test(calls[0].system) && /NICHT ans Team/.test(calls[0].system));
  ok('2e. Beschwerden-Wunsch erzwingt ein Werkzeug im ersten Schritt', calls[0].tool_choice && calls[0].tool_choice.type === 'any');

  // ════ 3) Code → Vorschlag mit Knöpfen ════
  script = [vorschlag()];
  out = await inbound('123456');
  const vs = last();
  ok('3. Code richtig → ursprüngliche Frage → Vorschlag mit [Ja, hinterlegen] [Nein]', /Danke, passt/.test(out[0].text) && titles(vs).join('|') === 'Ja, hinterlegen|Nein', JSON.stringify(out));
  ok('3a. Vorschlag zeigt Bereich, Stelle, Vermerk-Wortlaut mit Präfix und die Frage', /Bereich: Knochen- und Gelenkprobleme/.test(vs.text) && /Stelle: Rechte Schulter/.test(vs.text)
    && vs.text.indexOf('Vermerk: „Laut Mitglied (WhatsApp, 18.12.2026): ' + VERMERK + '“') >= 0 && vs.text.indexOf('Soll ich das so in deinem Profil hinterlegen? Deine Trainer sehen es dann.') >= 0, vs.text);
  ok('3b. Vorschlag allein schreibt nichts (Dienst nicht gerufen), Vorschlag im KV', dienst.length === 0 && (await KV.getJSON(BS.vsKey(MEMBER.id))).stelle === 'ShoulderRight');

  // ════ 4) Nein schreibt nicht ════
  out = await inbound('Nein');
  ok('4. „Nein“ → nichts eingetragen, Vorschlag verworfen', /trage ich nichts ein/.test(last().text) && dienst.length === 0 && !(await KV.getJSON(BS.vsKey(MEMBER.id))), JSON.stringify(out));

  // ════ 5) Nur Ja schreibt ════
  script = [vorschlag()];
  await inbound(CHRIS);
  ANTWORT = (b) => ({ ok: true, eintraege: [{ art: 'gelenk', stelle: 'ShoulderRight', name: 'Rechte Schulter', vermerk: b.vermerk }] });
  notes.length = 0; vergessen = 0;
  out = await inbound('Ja, hinterlegen');
  const d0 = dienst[0];
  ok('5. „Ja, hinterlegen“ → Dienst genau einmal, Daten vom Server, Bearer', dienst.length === 1 && d0.auth === 'Bearer ' + 'x'.repeat(40) && d0.body.ml === String(MEMBER.id) && d0.body.vorname === 'Christopher' && d0.body.nachname === 'Test'
    && d0.body.aktion === 'setzen' && d0.body.art === 'gelenk' && d0.body.stelle === 'ShoulderRight' && d0.body.vermerk === 'Laut Mitglied (WhatsApp, 18.12.2026): ' + VERMERK, JSON.stringify(d0));
  ok('5a. Zwischenmeldung vor dem Dienst, danach Bestätigung', out.length === 2 && out[0].text === 'Ich trage das gerade ein – dauert etwa eine Minute.' && /^Ist hinterlegt ✅/.test(out[1].text) && /Deine Trainer sehen es in deinem Profil\./.test(out[1].text), JSON.stringify(out));
  ok('5b. Team-Notiz ohne Vermerktext', notes.length === 1 && /Lena hat auf Wunsch von Christopher Test eine Beschwerde in MyWellness hinterlegt: Rechte Schulter/.test(notes[0]) && !/Impingement|August/.test(notes[0]), notes.join('|'));
  ok('5c. Werte-Speicher verworfen, Stellen ohne Vermerk gemerkt', vergessen === 1 && JSON.stringify((await KV.getJSON(BS.stKey(MEMBER.id))).l) === JSON.stringify([{ art: 'gelenk', stelle: 'ShoulderRight', name: 'Rechte Schulter' }]));
  await inbound('Ja');
  ok('5d. Vorschlag nur einmal einlösbar (zweites Ja schreibt nichts)', dienst.length === 1);
  await KV.set(BS.vsKey(MEMBER.id), { aktion: 'setzen', art: 'gelenk', stelle: 'KneeLeft', name: 'Linkes Knie', vermerk: 'x', rest: [] }, 600);
  await inbound('Ja, hinterlegen');
  ok('5e. Ja ohne die Vorschlagsfrage davor (nur KV-Rest) schreibt nichts', dienst.length === 1);
  await KV.del(BS.vsKey(MEMBER.id));

  // ════ 6) Modell kann nicht direkt schreiben ════
  const namen = WAAgent.ACTION_TOOLS.map((t) => t.name).filter((n) => /beschwer/.test(n));
  ok('6. Modell-Werkzeuge: nur vorschlagen + lesen', namen.join('|') === 'beschwerde_vorschlagen|beschwerden_lesen', namen.join('|'));
  const props = BS.TOOLS.map((t) => Object.keys(t.input_schema.properties)).flat();
  ok('6a. Kein Werkzeug nimmt Mitglieds-ID/Name vom Modell', !props.some((p) => /^(ml|id|member|kunde|vorname|nachname|name)$/i.test(p)), props.join(','));
  script = [toolUse('beschwerde_setzen', { art: 'gelenk', stelle: 'ShoulderRight', vermerk: 'x' }), say('Ok.')];
  await inbound('Bitte trag bei mir Knieprobleme links ein');
  ok('6b. Erfundenes Schreib-Werkzeug → not_allowed, kein Dienst', dienst.length === 1 && /not_allowed/.test(JSON.stringify(calls[calls.length - 1].messages)));
  ok('6c. Alle Werkzeug-Ergebnisse ohne Dienstaufruf (Vorschlag schreibt nie)', (await BS.run(MEMBER.id, 'beschwerde_vorschlagen', { aktion: 'setzen', art: 'gelenk', stelle: 'KneeLeft', vermerk: 'Knieprobleme links' }, { planOk: true, health: true, mdOk: true })).fest && dienst.length === 1);
  await KV.del(BS.vsKey(MEMBER.id));

  // ════ 7) Ändern / Entfernen ════
  script = [vorschlag({ vermerk: 'Impingement-Syndrom rechte Schulter seit August 2024, inzwischen operiert' })];
  await inbound('Bitte ändere den Vermerk an der rechten Schulter: inzwischen operiert');
  ok('7. Ändern = Vorschlag setzen mit neuem Vermerk', anVorschlag(last()) && /inzwischen operiert/.test(last().text) && titles(last())[0] === 'Ja, hinterlegen');
  await inbound('Ja');
  ok('7a. Ja → setzen mit neuem Vermerk (ersetzt nur diese Stelle)', dienst.length === 2 && dienst[1].body.aktion === 'setzen' && /inzwischen operiert$/.test(dienst[1].body.vermerk) && dienst[1].body.stelle === 'ShoulderRight');
  script = [toolUse('beschwerde_vorschlagen', { aktion: 'entfernen', art: 'gelenk', stelle: 'ShoulderRight' })];
  ANTWORT = { ok: true, eintraege: [{ art: 'gelenk', stelle: 'KneeLeft', name: 'Linkes Knie', vermerk: 'vom Trainer' }] };
  await inbound('Bitte entferne die Beschwerde an der rechten Schulter');
  ok('7b. Entfernen-Vorschlag: [Ja, entfernen] [Nein], kein Vermerk', titles(last()).join('|') === 'Ja, entfernen|Nein' && /Soll ich das so aus deinem Profil entfernen\?/.test(last().text) && !/Vermerk:/.test(last().text) && /Andere Einträge/.test(last().text));
  out = await inbound('Ja, entfernen');
  ok('7c. Ja → aktion entfernen nur für diese Stelle, Bestätigung', dienst.length === 3 && dienst[2].body.aktion === 'entfernen' && dienst[2].body.stelle === 'ShoulderRight' && dienst[2].body.vermerk === undefined && /^Ist entfernt ✅/.test(last().text) && /Alles andere bleibt/.test(last().text), JSON.stringify(out));
  ok('7d. Gemerkter Stand = Dienst-Stand (Trainer-Eintrag bleibt)', (await BS.gemerkt(MEMBER.id)).map((e) => e.stelle).join() === 'KneeLeft');

  // ════ 8) Fehler → ehrlich + Team ════
  ANTWORT = { ok: false, error: 'mw_ui' }; notes.length = 0; alerts.length = 0;
  script = [vorschlag({ stelle: 'KneeLeft', vermerk: 'Knieprobleme links' })];
  await inbound('Ich habe Knieprobleme links, kannst du das vermerken?');
  out = await inbound('Ja, hinterlegen');
  ok('8. Dienst-Fehler → „Das hat gerade nicht geklappt – ich gebe es an das Team weiter, ein Trainer trägt es ein.“', last().text === BS.FEHLER_TEXT, JSON.stringify(out));
  ok('8a. Team-Notiz mit Bitte zum Eintragen + Vorgang fürs Team markiert, ohne Vermerk', notes.length === 1 && /NICHT in MyWellness eintragen/.test(notes[0]) && /bitte in MyWellness/.test(notes[0]) && !/Knieprobleme links/.test(notes[0]) && alerts.length === 1 && alerts[0].code === 'fehler', notes.join('|'));
  ANTWORT = { ok: true, eintraege: [{ art: 'gelenk', stelle: 'KneeLeft', name: 'Linkes Knie', vermerk: 'x' }, { art: 'muskel', stelle: 'RotatorCuffRight', name: 'Rechte Rotatorenmanschette', vermerk: 'y' }] };

  // ════ 9) Mehrere Stellen nacheinander ════
  script = [vorschlag({ stelle: 'KneeLeft', vermerk: 'Knieprobleme beidseitig', weitere: [{ art: 'gelenk', stelle: 'KneeRight', vermerk: 'Knieprobleme beidseitig' }] })];
  await inbound('Ich habe an beiden Knien Probleme, bitte hinterlegen');
  ok('9. Mehrere Stellen: erst Linkes Knie', /Stelle: Linkes Knie/.test(last().text));
  const n0 = dienst.length;
  await inbound('Ja, hinterlegen');
  ok('9a. Nach Ja: eingetragen + gleich der nächste Vorschlag (Rechtes Knie) mit Knöpfen', dienst.length === n0 + 1 && /Ist hinterlegt/.test(last().text) && /Stelle: Rechtes Knie/.test(last().text) && titles(last())[0] === 'Ja, hinterlegen');
  await inbound('Nein');
  ok('9b. „Nein“ auf den zweiten → nichts mehr geschrieben', dienst.length === n0 + 1 && /trage ich nichts ein/.test(last().text));

  // ════ 10) Lesen ════
  script = [toolUse('beschwerden_lesen', {}), say('Hinterlegt sind: Linkes Knie (x) und Rechte Rotatorenmanschette (y).')];
  out = await inbound('Welche Beschwerden sind bei mir hinterlegt?');
  ok('10. Lesen über den Dienst (aktion lesen) mit Zwischenmeldung, Antwort vom Modell', dienst[dienst.length - 1].body.aktion === 'lesen' && /schau kurz in deinem Profil/.test(out[0].text) && /Rotatorenmanschette/.test(last().text), JSON.stringify(out));

  // ════ 11) Plan-Vorschlag erwähnt Beschwerde ════
  await KV.set(BS.stKey(MEMBER.id), { l: [{ art: 'gelenk', stelle: 'ShoulderRight', name: 'Rechte Schulter' }] }, 600);
  let p = await WAAgent.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'fit', niveau: 'a', minuten: 45 }, { health: true, planOk: true });
  ok('11. plan_send (ohne Dienst): Hinweis auf hinterlegte Beschwerde + Trainer', p.ok && /Beschwerden hinterlegt \(Rechte Schulter\)/.test(p.antwortText) && /mit einem Trainer durch/.test(p.antwortText), JSON.stringify(p).slice(0, 300));
  process.env.MW_ASSIGN_URL = 'https://bridge.example.invalid/intern-api/mw-zuweisen'; process.env.MW_ASSIGN_TOKEN = 'x'.repeat(40);
  p = await WAAgent.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'fit', niveau: 'a', minuten: 45 }, { health: true, planOk: true });
  ok('11a. Plan-Vorschlag mit Knopf: Satz im Text und über den Knöpfen', p.choice && /Rechte Schulter/.test(p.choice.text) && /Rechte Schulter/.test(p.choice.buttons.body) && /^Mein Vorschlag|Mein Vorschlag/.test(p.choice.text), JSON.stringify(p).slice(0, 300));
  p = await WAAgent.execInfoTool(MEMBER.id, 'plan_send', { ziel: 'fit', niveau: 'a', minuten: 45 }, { health: false, planOk: true });
  ok('11b. Ohne Gesundheits-Einwilligung kein Beschwerden-Hinweis', p.choice && !/Rechte Schulter/.test(p.choice.text));
  delete process.env.MW_ASSIGN_URL; delete process.env.MW_ASSIGN_TOKEN;

  // ════ 12) Web-Kanal (angemeldet): kein zweiter Code, Präfix nennt den Chat ════
  const WEB = '999' + MEMBER.id;
  await KV.set('wa:hc:' + WEB, { memberId: String(MEMBER.id), v: H.VERSION, at: Date.now() }, 600);
  const mailsVor = mails.length;
  V.messages = [];
  script = [vorschlag()];
  await inbound(CHRIS, { web: true, phone: WEB });
  ok('12. Web: Vorschlag ohne E-Mail-Code, Präfix „Website-Chat“', mails.length === mailsVor && last().text.indexOf('Laut Mitglied (Website-Chat, 18.12.2026): ' + VERMERK) >= 0 && titles(last())[0] === 'Ja, hinterlegen', last().text);
  ANTWORT = { ok: true, eintraege: [] };
  await inbound('Ja, hinterlegen', { web: true, phone: WEB });
  ok('12a. Web: Ja schreibt mit Web-Präfix', /^Laut Mitglied \(Website-Chat/.test(dienst[dienst.length - 1].body.vermerk) && /Ist hinterlegt/.test(last().text));

  // ════ 13) Protokoll ohne Gesundheitsinhalt ════
  const alle = LOG.join('\n');
  const eint = LOG.map((x) => JSON.parse(x));
  ok('13. Protokoll: Aktionen mit ok, nur Felder t/m/w/k/ok', eint.some((e) => e.w === 'beschwerde_setzen' && e.ok === true) && eint.some((e) => e.w === 'beschwerde_entfernen') && eint.some((e) => e.w === 'beschwerde_setzen' && e.ok === false) && eint.every((e) => Object.keys(e).sort().join() === 'k,m,ok,t,w'), alle.slice(0, 400));
  ok('13a. Keine Stelle, kein Vermerk im Protokoll', !/Schulter|Knie|Impingement|Shoulder|Knee|Rotator|operiert/i.test(alle));
  ok('13b. Web-Kanal im Protokoll', eint.some((e) => e.k === 'web'));

  // ════ 14) Reine Logik ════
  ok('14. Absicht: Beispiele erkannt, echte Beschwerde/Plan/Offen nicht', BS.detect(CHRIS) && BS.detect('ich habe Knieprobleme, kannst du das vermerken') && BS.detect('Beschwerde entfernen') && BS.detect('was ist bei mir hinterlegt')
    && !BS.detect('Ich möchte mich über den Trainer beschweren') && !BS.detect('Ich habe eine Beschwerde über die Abbuchung') && !BS.detect('Wann habt ihr offen?') && !BS.detect('Erstell mir einen Plan')
    && !BS.detect('Trag bitte meine neue Handynummer ein') && !BS.detect('Ich habe Probleme mit der App, bitte vermerken') && BS.detect('Bitte trag bei mir Knieprobleme links ein'));
  ok('14a. Katalog: Schlüssel und deutscher Name, falscher Bereich abgelehnt', BS.stelleAus('gelenk', 'ShoulderRight').name === 'Rechte Schulter' && BS.stelleAus(null, 'Rechte Rotatorenmanschette').art === 'muskel' && BS.stelleAus('gelenk', 'RotatorCuffRight') === null);
  const r14 = await BS.run(MEMBER.id, 'beschwerde_vorschlagen', { aktion: 'setzen', art: 'herz', stelle: 'Heart', vermerk: 'x' }, { planOk: true, health: true, mdOk: true });
  ok('14b. Herz/Sonstiges nicht eintragbar (Bereich nur gelenk/muskel)', r14.ok === false && BS.TOOLS[0].input_schema.properties.art.enum.join() === 'gelenk,muskel');
  ok('14c. Vermerk: Präfix nicht doppelt, max. 1000 Zeichen', BS.vermerkAus('Laut Mitglied (WhatsApp, 01.01.2026): Knie').split('Laut Mitglied').length === 2 && BS.vermerkAus('a'.repeat(2000)).length <= 1000);
  ok('14d. Ohne Einwilligung bzw. nicht erkannt: Werkzeuge unsichtbar und Lauf verweigert', BS.tools({ planOk: true, health: false }).length === 0 && BS.tools({ health: true }).length === 0
    && (await BS.run(MEMBER.id, 'beschwerde_vorschlagen', { aktion: 'setzen', art: 'gelenk', stelle: 'KneeLeft', vermerk: 'x' }, { planOk: true, health: false })).ok === false);

  // ════ 15) Schalter wieder aus → altes Verhalten ════
  delete process.env.WA_BESCHWERDEN;
  concierge.length = 0; calls.length = 0; const d15 = dienst.length;
  await inbound(CHRIS);
  ok('15. Schalter aus: wieder Concierge, kein Werkzeug, kein Dienst', concierge.length === 1 && calls.length === 0 && dienst.length === d15 && BS.tools({ planOk: true, health: true }).length === 0);

  console.log(pass ? 'ALLE OK' : 'FEHLER');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
