'use strict';
// A-0545 (21.12.2026): Mitglied „N.“ wählte „Plan von Lena“, der Dienst meldete no_app_account (kein Technogym-App-Konto).
// Lena schrieb „Ein Trainer hinterlegt ihn zeitnah“ – es lag aber nur eine stille Notiz, der Auftrag war verworfen.
// Neu (Schalter WA_PLAN_APP_KONTO=1): Anleitung mit festem Link, Wartezustand, „fertig“ holt nach, Hintergrund alle 6 h (tagsüber,
// max. 7 Tage, ersetzt nie still einen laufenden Plan), Team-Aufgabe nach 48 h, ehrliche Antwort auf „Ist mein Plan schon da?“,
// Erfolg mit „melde dich an … Reiter Coach“ (Markus). Alles mit Ersatz-Diensten – nichts geht nach außen.
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL',
  'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_WARTEN', 'WA_PLAN_WARTESCHLANGE', 'WA_PLAN_PRO_TAG', 'WA_MW_PLAN', 'WA_PLAN_NUR_BESTAETIGT', 'MW_BAU_URL'].forEach((k) => { delete process.env[k]; });
process.env.WA_PLAN_APP_KONTO = '1';
process.env.MW_ASSIGN_URL = 'https://test.invalid/intern-api/mw-zuweisen';
process.env.MW_ASSIGN_TOKEN = 't'.repeat(40);
process.env.MW_BRIDGE_URL = 'https://test.invalid/intern-api/mw-trainingstage';
process.env.MW_BRIDGE_TOKEN = 'b'.repeat(40);
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1217000001, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 't@example.invalid' };
inject('lib/members.js', {
  rateLimit: async (k, max) => { const [n] = await MR.store.redisPipeline([['INCR', 'mrl:' + k]]); return Number(n) <= max; },
  createSession: async () => 'tok', destroySession: async () => {}, getMember: async (id) => (String(id) === String(MEMBER.id) ? MEMBER : null),
});
const stats = [];
inject('lib/opsStat.js', { bump: async (k) => { stats.push(k); } });
inject('lib/features.js', { ernOn: () => false, trainOn: () => false, upfitUrl: () => '' });
const notes = []; const alarme = [];
inject('lib/inbox.js', { addNote: async (m, v, o) => { notes.push(o.text); return {}; }, alertTeam: async (m, v, g) => { alarme.push(g); return {}; } });
inject('lib/studioReply.js', { notifyStudio: async () => ({ ok: true }), applyOwnerReply: async () => ({ ok: true }) });
const gesendet = [];
inject('lib/waAssistant.js', { ownerReply: async (m, v, t, a, o) => { gesendet.push({ m: String(m), v, t, a, fest: o && o.fest }); return { ok: true }; } });
const kontext = [];
inject('lib/waContext.js', { note: async (m, k, t) => { kontext.push(t); }, load: async () => ({}) });

const AI = require('../lib/ai');
const TP = require('../lib/waTrainingsplan');
const PA = require('../lib/planAuftrag');
const PW = require('../lib/planWorker');
const PF = require('../lib/waPlanFlow');
const PS = require('../lib/waPlanSchutz');
const PAK = require('../lib/planAppKonto');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Ersatz für Zuweisungs-Dienst + Lese-Brücke
const svc = []; let dienst = []; let bruecke = [];
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-zuweisen$/.test(u)) { svc.push(JSON.parse(o.body)); const a = dienst.shift() || { ok: false, error: 'no_app_account' }; return { status: 200, json: async () => a }; }
  if (/trainingsplan$/.test(u)) { const b = bruecke.shift() || { ok: true, found: false }; return { status: 200, json: async () => b }; }
  throw new Error('unerwartet ' + u);
};
const H = 3600000;
const T0 = Date.UTC(2026, 11, 20, 13, 45, 0);   // So 14:45 Berlin
let now = T0;
PA._setClock(() => now); PAK._setClock(() => now);
const PLAN = TP.KAT.basis.find((p) => p.ziel === 'muskelaufbau' && p.niveau === 'f' && p.min === 45);
const reset = async () => {
  svc.length = 0; dienst = []; bruecke = []; notes.length = 0; alarme.length = 0; stats.length = 0; gesendet.length = 0; kontext.length = 0;
  for (const a of await PA.offene()) await PA.schliesse(a, 'aufgegeben', 'test');
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', PA.MKEY(MEMBER.id)], ['DEL', PA.OFFEN], ['DEL', PAK.KEY(MEMBER.id)], ['DEL', PAK.OFFEN], ['DEL', 'tp:appkonto:lock:' + MEMBER.id]]);
  now = T0;
};
const warte = () => PAK.merke({ memberId: MEMBER.id, vorgangId: 7, prog: PLAN.prog, name: PLAN.name, ersetzen: true, grund: 'no_app_account' });
const toolUse = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] });
const req = { headers: { host: 'x.test' } };
const TRAINER = /trainer\s+(hinterlegt|macht|trägt)/i;

(async () => {
  // ── A) Erkennung ──
  for (const s of ['fertig', 'Fertig!', 'bin fertig', 'So, fertig 👍', 'erledigt', 'Habe mich jetzt registriert', 'bin angemeldet', 'App ist installiert']) ok(PAK.istFertig(s), 'A fertig: ' + s);
  for (const s of ['Ich bin nicht registriert', 'Wie registriere ich mich?', 'Wann bin ich fertig mit dem Training?', '']) ok(!PAK.istFertig(s), 'A nicht fertig: ' + s);
  for (const s of ['Ist mein Plan schon in der App ?', 'Wo ist mein Trainingsplan?', 'Wann kommt mein Plan', 'Ich sehe meinen Plan nicht']) ok(PAK.fragtStatus(s), 'A Status: ' + s);
  for (const s of ['Ich möchte einen anderen Plan', 'Kannst du mir einen neuen Plan erstellen?', 'Nimm das Cardio aus dem Plan raus', 'Hallo']) ok(!PAK.fragtStatus(s), 'A kein Status: ' + s);
  ok(PAK.gewichtAus('72 kg') === 72 && PAK.gewichtAus('ich wiege 80,5') === 80.5 && PAK.gewichtAus('85') === 85 && PAK.gewichtAus('Ich komme um 18 Uhr') === null && PAK.gewichtAus('500 kg') === null, 'A Gewicht');
  ok(PAK.istErsetzen('Plan ersetzen') && PAK.istErsetzen('ja, ersetzen') && !PAK.istErsetzen('nicht ersetzen bitte'), 'A ersetzen');

  // ── B) Texte: kurz, Link nur aus der Konfiguration, keine Trainer-Zusage, keine „Plan fertig“-Behauptung (A-0456-Filter) ──
  const r0 = { name: PLAN.name, grund: 'no_app_account' };
  const alle = [PAK.TXT.anleitung(PLAN.name), PAK.TXT.gewicht(PLAN.name), PAK.TXT.status(r0), PAK.TXT.status({ name: PLAN.name, grund: 'needs_weight', teamGemeldet: true }), PAK.TXT.schaue, PAK.TXT.gefunden(PLAN.name), PAK.TXT.nochNicht, PAK.TXT.nochNichtTeam, PAK.TXT.spaeter, PAK.TXT.zuOft, PAK.TXT.team, PAK.TXT.hatPlan(PLAN.name, { name: 'Alt' })];
  alle.forEach((t, i) => { ok(!PS.claims(t), 'B kein Plan-fertig-Claim #' + i); ok(!TRAINER.test(t), 'B keine Trainer-Zusage #' + i); ok(!/mywellness|no_app_account|konto-id|externe/i.test(t), 'B keine Fachwörter #' + i); });
  ok(PAK.TXT.anleitung(PLAN.name).indexOf(WAG.STUDIO_LINKS.technogym.url) > 0 && (PAK.TXT.anleitung(PLAN.name).match(/https?:\/\//g) || []).length === 1, 'B genau ein Link = fester Technogym-Link');
  ok(/E-Mail-Adresse/.test(PAK.TXT.anleitung(PLAN.name)) && /„fertig“/.test(PAK.TXT.anleitung(PLAN.name)), 'B Anleitung: Studio-E-Mail + „fertig“');
  ok(/Reiter „Coach“/.test(PAK.TXT.erfolg(PLAN.name)) && /ganz normal an/.test(PAK.TXT.erfolg(PLAN.name)), 'B Erfolg: anmelden + Coach (Markus)');

  // ── C) Fall N.: Chat „Lena erstellt Plan“ → no_app_account → Anleitung statt Trainer-Zusage, Wartezustand, stille Notiz ──
  await reset();
  dienst = [{ ok: false, error: 'no_app_account' }];
  AI.hasAI = true;
  const script = [toolUse('plan_send', { ziel: 'muskelaufbau', niveau: 'f', minuten: 45 })];
  AI.messagesRaw = async () => { const x = script.shift(); if (!x) throw new Error('Modell darf hier nicht gefragt werden'); return x; };
  const hist = [{ role: 'user', text: 'Kannst du mir einen Trainingsplan erstellen?' }, { role: 'assistant', text: PF.whoChoice().text }];
  let r = await WAG.tryAction({ req, memberId: MEMBER.id, question: 'Lena erstellt Plan', history: hist, health: false, vorgangId: 7, verified: false, planOk: true });
  ok(svc.length === 1 && svc[0].ml === String(MEMBER.id) && svc[0].ersetzen === true, 'C Dienst einmal, über ML-ID, Wunsch = ersetzen');
  ok(r && r.handled && r.text.indexOf('Ich habe „' + PLAN.name + '“ für dich ausgesucht') === 0, 'C Anleitung: ' + ((r && r.text) || '').slice(0, 60));
  ok(!TRAINER.test(r.text) && r.text.indexOf(WAG.STUDIO_LINKS.technogym.url) > 0, 'C kein „Trainer hinterlegt“, fester Link');
  const w = await PAK.fuer(MEMBER.id);
  ok(w && w.status === 'wartet' && w.prog === PLAN.prog && w.ersetzen === true && w.naechste === T0 + 6 * H, 'C Wartezustand, nächste Prüfung in 6 h');
  ok(notes.length === 1 && /wartet auf das Mitglied/.test(notes[0]) && /Kein Trainer beauftragt/.test(notes[0]) && alarme.length === 0, 'C genau eine stille Team-Notiz, kein Alarm');
  ok(kontext.some((k) => /KEIN Trainer ist beauftragt/.test(k)), 'C Gesprächsnotiz verbietet Trainer-Zusage');
  ok((await PA.offene()).length === 0, 'C kein 30-Min-Auftrag');
  ok(stats.indexOf('wa_plan_appkonto_wartet') >= 0, 'C Zähler');

  // ── D) „Ist mein Plan schon in der App?“ → ehrlicher Grund, kein Dienst-Aufruf ──
  svc.length = 0;
  let e = await PAK.eingang(MEMBER.id, 'Ist mein Plan schon in der App ?', 7);
  ok(e && !e.ausfuehren && /^Noch nicht/.test(e.text) && /kein Konto von dir in der Technogym-App/.test(e.text) && !TRAINER.test(e.text), 'D Status ehrlich');
  ok(svc.length === 0, 'D keine Prüfung beim Dienst');
  ok((await PAK.eingang(MEMBER.id, 'Hallo, wann habt ihr morgen offen?', 7)) === null, 'D andere Fragen → normaler Weg');
  const tp = await WAG.trainingPlan(MEMBER.id);
  ok(tp && tp.wartetAufMitglied === true && /noch kein Konto/.test(tp.grund) && /Kein Trainer ist beauftragt/.test(tp.regel), 'D training_plan-Werkzeug mit Grund');

  // ── E) „fertig“ ohne Konto → Hinweis Studio-E-Mail; 2. Mal → Team-Aufgabe ──
  svc.length = 0; notes.length = 0;
  dienst = [{ ok: false, error: 'no_app_account' }];
  e = await PAK.eingang(MEMBER.id, 'fertig', 7);
  ok(e && e.zwischen === PAK.TXT.schaue && typeof e.ausfuehren === 'function', 'E Zwischenmeldung + Prüfung');
  let out = await e.ausfuehren();
  ok(out.ergebnis === 'wartet' && out.text === PAK.TXT.nochNicht && svc.length === 1 && svc[0].ersetzen === true, 'E noch kein Konto (Wunsch-Ersetzen bleibt)');
  ok(alarme.length === 0, 'E noch keine Team-Aufgabe');
  dienst = [{ ok: false, error: 'no_app_account' }];
  out = await (await PAK.eingang(MEMBER.id, 'Bin registriert!', 7)).ausfuehren();
  ok(out.text === PAK.TXT.nochNichtTeam && alarme.length === 1 && alarme[0].code === 'plan' && /App-Anmeldung/.test(alarme[0].notiz), 'E 2. „fertig“ → Team-Aufgabe');
  ok((await PAK.fuer(MEMBER.id)).teamGemeldet === true, 'E gemerkt');
  e = await PAK.eingang(MEMBER.id, 'Wo ist mein Plan?', 7);
  ok(/Das Team weiß Bescheid/.test(e.text), 'E Status nennt Team (wirklich informiert)');

  // ── F) „fertig“ mit Konto → eingetragen, Auftrag „app_konto“, Worker bestätigt → Erfolg mit „Coach“ ──
  await reset(); await warte(); gesendet.length = 0;
  dienst = [{ ok: true }];
  out = await (await PAK.eingang(MEMBER.id, 'fertig', 7)).ausfuehren();
  ok(out.ergebnis === 'zugewiesen' && out.text === PAK.TXT.gefunden(PLAN.name) && svc[0].ersetzen === true, 'F eingetragen (Wunsch = ersetzen)');
  ok((await PAK.fuer(MEMBER.id)) === null, 'F Wartezustand beendet');
  const offen = await PA.offene();
  ok(offen.length === 1 && offen[0].quelle === 'app_konto' && offen[0].art === 'pruefen', 'F Bestätigungs-Auftrag');
  now += 2 * 60000 + 1; bruecke = [{ ok: true, found: true, plan: { name: PLAN.name, stufe: 'x', proWoche: 3, gueltigBis: '2027-03-01' } }];
  await PW.tick();
  ok(gesendet.length === 1 && /Reiter „Coach“/.test(gesendet[0].t) && /✅/.test(gesendet[0].t), 'F Erfolgsmeldung mit Coach');
  ok((await PA.offene()).length === 0, 'F Auftrag geschlossen');

  // ── G) Hintergrund: nachts nichts, tagsüber alle 6 h, ersetzt nie still, 48 h → Team-Aufgabe (einmal), 7 Tage → Ende ──
  await reset(); await warte(); gesendet.length = 0; notes.length = 0;
  now = T0 + 6 * H + 1;   // 20:45 Berlin → Nachtruhe
  let tk = await PAK.tick(); ok(tk.geprueft === 0 && tk.nacht === true && svc.length === 0, 'G 20:45 keine Prüfung');
  now = Date.UTC(2026, 11, 21, 8, 0, 0);   // Mo 09:00
  tk = await PAK.tick(); ok(tk.geprueft === 1 && svc.length === 1 && svc[0].ersetzen === undefined, 'G Prüfung 09:00 ohne Ersetzen');
  ok(gesendet.length === 0 && alarme.length === 0, 'G im Hintergrund keine Nachricht, kein Alarm (< 48 h)');
  tk = await PAK.tick(); ok(tk.geprueft === 0, 'G nicht doppelt');
  now = T0 + 48 * H + 60000;   // Di 14:46
  tk = await PAK.tick(); ok(tk.geprueft === 1 && alarme.length === 1 && notes.some((x) => /über 2 Tagen/.test(x)), 'G 48 h → Team-Aufgabe');
  now += 6 * H + 1; await PAK.tick();
  ok(alarme.length === 1, 'G Team-Aufgabe nur einmal');
  now = T0 + 7 * 24 * H + 60000; await PAK.tick();
  ok((await PAK.fuer(MEMBER.id)) === null && (await PAK.lade(MEMBER.id)).status === 'abgelaufen' && /nach 7 Tagen/.test(notes[notes.length - 1]), 'G nach 7 Tagen Ende mit Notiz');
  const vor = svc.length; now += 6 * H; await PAK.tick(); ok(svc.length === vor, 'G danach keine Prüfung mehr');
  ok(gesendet.length === 0, 'G Mitglied bekam im Hintergrund nichts');

  // ── H) Hintergrund: Konto ist inzwischen da → eintragen + Nachricht ──
  await reset(); await warte(); gesendet.length = 0;
  now = Date.UTC(2026, 11, 21, 9, 0, 0); dienst = [{ ok: true }];
  await PAK.tick();
  ok(svc.length === 1 && gesendet.length === 1 && gesendet[0].t === PAK.TXT.gefunden(PLAN.name) && gesendet[0].fest === 'plan', 'H Konto da → Nachricht');
  ok((await PA.offene()).some((a) => a.quelle === 'app_konto'), 'H Bestätigung läuft');

  // ── I) Hintergrund: inzwischen läuft ein anderer Plan (z. B. vom Trainer) → fragen, nie still ersetzen; „Plan ersetzen“ → ersetzen ──
  await reset(); await warte(); gesendet.length = 0;
  now = Date.UTC(2026, 11, 21, 9, 0, 0); dienst = [{ ok: false, error: 'has_plan', plan: { name: 'Trainerplan', bis: '2027-02-01', gleich: false } }];
  await PAK.tick();
  ok(svc[0].ersetzen === undefined && gesendet.length === 1 && /Plan ersetzen/.test(gesendet[0].t) && /Trainerplan/.test(gesendet[0].t), 'I Frage statt Ersetzen');
  ok((await PAK.fuer(MEMBER.id)).status === 'frage' && (await PAK.offene()).length === 0, 'I kein weiterer Hintergrund-Lauf');
  ok((await PAK.eingang(MEMBER.id, 'Danke', 7)) === null, 'I andere Antworten → normaler Weg');
  dienst = [{ ok: true, ersetzt: { name: 'Trainerplan' } }];
  out = await (await PAK.eingang(MEMBER.id, 'Plan ersetzen', 7)).ausfuehren();
  ok(out.ergebnis === 'zugewiesen' && svc[1].ersetzen === true, 'I erst nach „Plan ersetzen“ ersetzt');

  // ── J) Hintergrund: Konto nicht eindeutig (z. B. mehrere gleichen Namens) → nie raten, Team ──
  await reset(); await warte(); gesendet.length = 0;
  now = Date.UTC(2026, 11, 21, 9, 0, 0); dienst = [{ ok: false, error: 'ambiguous' }];
  await PAK.tick();
  ok(alarme.length === 1 && alarme[0].notiz === 'Trainingsplan eintragen' && gesendet.length === 1 && gesendet[0].t === PAK.TXT.team, 'J ambiguous → Team + ehrliche Nachricht');
  ok((await PAK.fuer(MEMBER.id)) === null && (await PAK.lade(MEMBER.id)).status === 'team', 'J beendet');

  // ── K) Dienst kurz weg → 30 Min später erneut ──
  await reset(); await warte();
  now = Date.UTC(2026, 11, 21, 9, 0, 0); dienst = [{ ok: false, error: 'mw_login' }];
  await PAK.tick();
  ok((await PAK.fuer(MEMBER.id)).naechste === now + 30 * 60000, 'K Nachversuch in 30 Min');

  // ── L) Konto da, aber Gewicht fehlt → einmal fragen; „72 kg“ → mit Gewicht eintragen ──
  await reset(); await warte(); gesendet.length = 0;
  now = Date.UTC(2026, 11, 21, 9, 0, 0); dienst = [{ ok: false, error: 'needs_weight' }];
  await PAK.tick();
  ok(gesendet.length === 1 && gesendet[0].t === PAK.TXT.gewicht(PLAN.name) && (await PAK.fuer(MEMBER.id)).grund === 'needs_weight', 'L Gewicht-Frage einmal');
  e = await PAK.eingang(MEMBER.id, 'Ist mein Plan schon da?', 7); ok(/Körpergewicht/.test(e.text), 'L Status nennt Gewicht');
  dienst = [{ ok: true }];
  out = await (await PAK.eingang(MEMBER.id, '72 kg', 7)).ausfuehren();
  ok(out.ergebnis === 'zugewiesen' && svc[svc.length - 1].gewicht === 72, 'L mit Gewicht eingetragen');

  // ── M) „fertig“ höchstens 4× am Tag (jede Prüfung = Anmeldung beim Dienst) ──
  await reset(); await warte();
  for (let i = 0; i < 4; i++) { dienst = [{ ok: false, error: 'no_app_account' }]; await (await PAK.eingang(MEMBER.id, 'fertig', 7)).ausfuehren(); }
  const vorM = svc.length;
  out = await (await PAK.eingang(MEMBER.id, 'fertig', 7)).ausfuehren();
  ok(out.ergebnis === 'zu_oft' && out.text === PAK.TXT.zuOft && svc.length === vorM, 'M 5. Mal ohne Dienst-Aufruf');

  // ── N) Plan-Worker: Nachversuch endet mit no_app_account → Wartezustand statt „Trainer“, kein Wächter-Alarm ──
  await reset(); gesendet.length = 0;
  now = Date.UTC(2026, 11, 21, 9, 0, 0);
  dienst = [{ ok: false, error: 'mw_ui' }];
  r = await TP.planAssign({ memberId: MEMBER.id, prog: PLAN.prog, verified: true, ersetzen: true, vorgangId: 7 });
  ok(r.error === 'queued', 'N erst vorübergehend → Auftrag');
  now += 5 * 60000 + 1; dienst = [{ ok: false, error: 'no_app_account' }];
  await PW.tick();
  ok(gesendet.length === 1 && gesendet[0].t === PAK.TXT.anleitung(PLAN.name) && gesendet[0].fest === 'plan', 'N Anleitung statt Trainer-Text');
  ok((await PAK.fuer(MEMBER.id)) && (await PAK.fuer(MEMBER.id)).quelle === 'worker', 'N Wartezustand');
  const wa = await PW.waechter();
  ok(wa.neuAufgegeben.length === 0 && wa.offen.length === 0, 'N Wächter meldet nichts an Markus');

  // ── O) Schalter aus → alter Ablauf (Rückweg) ──
  await reset();
  process.env.WA_PLAN_APP_KONTO = '0';
  r = await TP.planAssign({ memberId: MEMBER.id, prog: PLAN.prog, verified: true, ersetzen: true, vorgangId: 7 });
  ok(r.error === 'no_app_account' && (await PAK.merke({ memberId: MEMBER.id, prog: PLAN.prog })) === null && (await PAK.eingang(MEMBER.id, 'fertig', 7)) === null, 'O aus: nichts gemerkt, kein Eingriff');
  ok((await PAK.tick()).aus === true, 'O aus: kein Hintergrund');
  process.env.WA_PLAN_APP_KONTO = '1';

  // ── P) Einbau: Eingang in waAssistant VOR der Deutung/Concierge, nur erkannte Mitglieder ──
  const src = require('fs').readFileSync(path.join(ROOT, 'lib/waAssistant.js'), 'utf8');
  const iP = src.indexOf('PAK.eingang(memberId, text, v.id)'), iK = src.indexOf('let kiFrage = false, kiSt = null, kiOffen = null;');
  ok(iP > 0 && iK > iP && /\(planOk \|\| verified\)\) \{\n\s+try \{\n\s+const PAK = require\('\.\/planAppKonto'\)/.test(src), 'P Eingang vor der Deutung, nur planOk/verified');

  console.log('wa-plan-app-konto-a0545: ' + n + ' Prüfungen ✓');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
