'use strict';
// A-0457 (Markus 18.12.2026: „sorg bitte dafür, dass das mit den Trainingsplänen endlich mal klappt … sauber und zuverlässig"):
// Plan-Zuweisung als fester Ablauf mit Auftrag (Warteschlange), Nachversuchen (3 binnen 30 Min), Bestätigung über die
// Lese-Brücke und ehrlichen Zwischenmeldungen. Nachgestellt werden die Fälle vom 18.12.: Christopher (verify_failed,
// Tageslimit, „heute schon zugewiesen" nach gescheitertem Versuch), Edina („Vielen Dank" → Code-Abfrage), abgeschnittene
// Plannamen der Lese-Brücke (A-0449), Tageslimit der Brücke (16:01–16:41).
process.env.MAGICLINE_MODE = 'mock';
['WA_PLAENE', 'WA_PLAN_WHO', 'WA_PLAN_CONFIRM', 'WA_PLAN_WEIGHT_ASK', 'WA_PLAN_CUSTOM', 'WA_PLAN_ASSIGN', 'WA_PLAN_ERSETZEN', 'WA_PLAN_PROFIL',
  'WA_PLAN_INDIVIDUELL', 'WA_PLAN_VORLIEBEN', 'WA_PLAN_DIREKT', 'WA_PLAN_WARTEN', 'WA_PLAN_WARTESCHLANGE', 'WA_PLAN_PRO_TAG', 'WA_MW_PLAN', 'WA_MD_CODE'].forEach((k) => { delete process.env[k]; });
process.env.MW_ASSIGN_URL = 'https://test.invalid/intern-api/mw-zuweisen';
process.env.MW_ASSIGN_TOKEN = 't'.repeat(40);
process.env.MW_BRIDGE_URL = 'https://test.invalid/intern-api/mw-trainingstage';
process.env.MW_BRIDGE_TOKEN = 'b'.repeat(40);
process.env.WA_MITGLIEDSDATEN = '1';
process.env.WA_MD_CODE_ALLE = '1';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const inject = (rel, exports) => { const p = path.resolve(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

const MR = require('./_memredis').create();
inject('lib/store.js', MR.store);
const MEMBER = { id: 1219792680, firstName: 'Test', lastName: 'Muster', dateOfBirth: '1990-01-01', email: 't@example.invalid' };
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
inject('lib/waAssistant.js', { ownerReply: async (m, v, t, a) => { gesendet.push({ m: String(m), v, t, a }); return { ok: true }; } });
const kontext = [];
inject('lib/waContext.js', { note: async (m, k, t) => { kontext.push(t); } });
const codeStarts = [];
inject('lib/waMdCode.js', { on: () => true, ok: async () => false, start: async (o) => { codeStarts.push(o); return { text: 'CODE?' }; }, turn: async () => ({}) });

const TP = require('../lib/waTrainingsplan');
const PA = require('../lib/planAuftrag');
const PW = require('../lib/planWorker');
const WAG = require('../lib/waAgent');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// Ersatz für Dienst (mw-zuweisen) + Lese-Brücke (mw-trainingstage/trainingsplan) – nichts geht nach außen.
const svc = []; let dienst = []; let bruecke = []; const brueckeAufrufe = [];
global.fetch = async (u, o) => {
  u = String(u);
  if (/mw-zuweisen$/.test(u)) { svc.push(JSON.parse(o.body)); const a = dienst.shift() || { ok: true }; if (a.__timeout) { const e = new Error('abort'); e.name = 'AbortError'; throw e; } return { status: a.__status || 200, json: async () => a }; }
  if (/trainingsplan$/.test(u)) { brueckeAufrufe.push(JSON.parse(o.body)); const b = bruecke.shift() || { ok: true, found: false }; if (b.__timeout) { const e = new Error('abort'); e.name = 'AbortError'; throw e; } return { status: b.__status || 200, json: async () => b }; }
  throw new Error('unerwartet ' + u);
};
const P1 = TP.KAT.basis[0];               // „Fit-Inn · … · 30 Min"
const P2 = TP.KAT.basis.find((p) => p.name !== P1.name && p.ziel === P1.ziel) || TP.KAT.basis[1];
let now = Date.UTC(2026, 11, 18, 17, 0, 0);
PA._setClock(() => now);
const reset = async () => {
  svc.length = 0; dienst = []; bruecke = []; brueckeAufrufe.length = 0; notes.length = 0; alarme.length = 0; stats.length = 0; gesendet.length = 0; kontext.length = 0; codeStarts.length = 0;
  for (const a of await PA.offene()) await PA.schliesse(a, 'aufgegeben', 'test');
  await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id], ['DEL', PA.MKEY(MEMBER.id)], ['DEL', PA.OFFEN]]);
  now = Date.UTC(2026, 11, 18, 17, 0, 0);
};
const assign = (o) => TP.planAssign(Object.assign({ memberId: MEMBER.id, prog: P1.prog, verified: true, ersetzen: true, vorgangId: 7 }, o || {}));
const bridgeOk = (name, bis) => ({ ok: true, found: true, plan: { name: name, stufe: 'x', proWoche: 2, gueltigBis: bis || '2027-02-01' } });

(async () => {
  // ── A) Namensvergleich (abgeschnittene Brückennamen, A-0449) ──
  ok(TP.gleicherPlan('Fit-Inn · Muskelaufbau · Fortgeschritten · Nur Langhantel, Ober-/Unterkörper-Split', 'Fit-Inn · Muskelaufbau · Fortgeschritten · Nur Langhantel, Ober-/Unterkörper-Split, Nur Kraft · 60 Min'), 'A1 Präfix (Brücke kürzt)');
  ok(TP.gleicherPlan('Fit-Inn · Abnehmen · Anfänger · 45 Min', 'Fit-Inn · Abnehmen · Anfänger · 45 Min'), 'A2 gleich');
  ok(!TP.gleicherPlan('Fit-Inn · Abnehmen · Anfänger · 45 Min', 'Fit-Inn · Abnehmen · Anfänger · 30 Min'), 'A3 andere Dauer ≠');
  ok(!TP.gleicherPlan('', 'Fit-Inn · Abnehmen · Anfänger · 45 Min'), 'A4 leer ≠');
  ok(!TP.gleicherPlan('Fit-Inn', 'Fit-Inn · Abnehmen · Anfänger · 45 Min'), 'A5 zu kurzer Präfix ≠');

  // ── B) Dienst ok + Brücke bestätigt sofort → Erfolg wie bisher, kein Auftrag ──
  await reset();
  dienst = [{ ok: true }]; bruecke = [bridgeOk(P1.name)];
  let r = await assign();
  ok(r.ok === true, 'B1 Erfolg');
  ok((await PA.offene()).length === 0, 'B2 kein Auftrag');
  ok(stats.indexOf('wa_plan_bestaetigt_sofort') >= 0, 'B3 Zähler sofort bestätigt');
  ok(/ist jetzt in deiner Technogym-App unter „Training" ✅/.test(TP.assignReply(r, P1.prog, P1.name)), 'B4 Erfolgstext');
  ok(svc[0].ersetzen === true && svc[0].ml === String(MEMBER.id), 'B5 Dienst-Aufruf mit ersetzen + ML-Id');

  // ── C) Dienst ok, Brücke im Tageslimit (mw_login) → ehrliche Zwischenmeldung, Auftrag „pruefen", Worker bestätigt später ──
  await reset();
  dienst = [{ ok: true }]; bruecke = [{ ok: false, error: 'mw_login' }];
  r = await assign();
  ok(r.ok === false && r.error === 'pending_verify', 'C1 pending_verify');
  let t = TP.assignReply(r, P1.prog, P1.name);
  ok(/prüfe gerade noch/.test(t) && !/✅/.test(t), 'C2 Zwischenmeldung ohne Haken');
  let offen = await PA.offene();
  ok(offen.length === 1 && offen[0].art === 'pruefen' && offen[0].status === 'pruefen' && offen[0].versuche === 1, 'C3 Auftrag pruefen');
  ok(offen[0].naechster === offen[0].erstellt + 2 * 60000, 'C4 nächste Prüfung in 2 Min');
  let tk = await PW.tick(); ok(tk.bearbeitet === 0, 'C5 noch nicht fällig');
  now += 2 * 60000 + 1; bruecke = [{ ok: false, error: 'mw_login' }];
  tk = await PW.tick(); ok(tk.bearbeitet === 1 && gesendet.length === 0, 'C6 Prüfung 1: Brücke weiter zu → keine Meldung');
  offen = await PA.offene(); ok(offen.length === 1 && offen[0].pruefungen === 1 && offen[0].naechster === offen[0].erstellt + 6 * 60000, 'C7 nächste Prüfung in 6 Min');
  now += 4 * 60000 + 1; bruecke = [bridgeOk(P1.name.slice(0, 20))];   // Brücke kürzt den Namen
  tk = await PW.tick(); ok(tk.bearbeitet === 1, 'C8 Prüfung 2 lief');
  ok(gesendet.length === 1 && /ist jetzt wirklich in deiner Technogym-App/.test(gesendet[0].t) && gesendet[0].a === 'Lena' && gesendet[0].v === 7, 'C9 EINE echte Erfolgsmeldung an das Mitglied');
  ok((await PA.offene()).length === 0, 'C10 Auftrag geschlossen');
  ok(stats.indexOf('wa_plan_auftrag_bestaetigt') >= 0 && svc.length === 1, 'C11 bestätigt, Dienst nicht erneut gerufen');
  ok(notes.length === 0, 'C12 keine Trainer-Notiz');

  // ── D) Christopher 14:29: Dienst verify_failed → Auftrag „zuweisen", 3 Nachversuche (5/15/30 Min), 3. klappt ──
  await reset();
  dienst = [{ ok: false, error: 'verify_failed' }];
  r = await assign();
  ok(r.error === 'queued' && r.grund === 'verify_failed', 'D1 queued');
  t = TP.assignReply(r, P1.prog, P1.name);
  ok(/automatisch noch einmal/.test(t) && !/✅/.test(t) && !/QR/i.test(t), 'D2 ehrliche Meldung, kein Erfolg, kein QR');
  offen = await PA.offene(); ok(offen.length === 1 && offen[0].art === 'zuweisen' && offen[0].naechster === offen[0].erstellt + 5 * 60000, 'D3 Nachversuch in 5 Min');
  // zweiter Wunsch desselben Mitglieds währenddessen → kein zweiter Auftrag, kein „heute schon zugewiesen"
  r = await assign({ prog: P2.prog });
  ok(r.error === 'queued_open' && /noch dabei/.test(TP.assignReply(r, P2.prog, P2.name)), 'D4 offener Auftrag → „noch dabei"');
  ok(svc.length === 1 && (await PA.offene()).length === 1, 'D5 kein zweiter Dienst-Aufruf');
  now += 5 * 60000 + 1; dienst = [{ ok: false, error: 'mw_ui' }];
  tk = await PW.tick(); ok(tk.bearbeitet === 1 && svc.length === 2, 'D6 Nachversuch 1 (mw_ui)');
  offen = await PA.offene(); ok(offen[0].versuche === 2 && offen[0].naechster === offen[0].erstellt + 15 * 60000, 'D7 Nachversuch 2 in 15 Min');
  now += 10 * 60000 + 1; dienst = [{ __timeout: true }];
  tk = await PW.tick(); ok(svc.length === 3, 'D8 Nachversuch 2 (Zeitüberschreitung)');
  offen = await PA.offene(); ok(offen[0].versuche === 3 && offen[0].naechster === offen[0].erstellt + 30 * 60000, 'D9 Nachversuch 3 in 30 Min');
  now += 15 * 60000 + 1; dienst = [{ ok: true, ersetzt: { name: 'Alt', abgelaufen: false } }]; bruecke = [bridgeOk(P1.name)];
  tk = await PW.tick(); ok(svc.length === 4 && gesendet.length === 1 && /✅/.test(gesendet[0].t), 'D10 Nachversuch 3 ok + Brücke → Erfolgsmeldung');
  ok((await PA.offene()).length === 0 && notes.length === 0, 'D11 fertig, keine Trainer-Notiz');
  ok(svc.every((b) => b.ersetzen === true), 'D12 alle Versuche mit ersetzen (Wunsch des Mitglieds)');

  // ── E) Alle Nachversuche scheitern → aufgegeben: Trainer-Notiz + Alarm + ehrliche WhatsApp + Tageszähler zurück ──
  await reset();
  dienst = [{ ok: false, error: 'bridge_unreachable' }];
  r = await assign(); ok(r.error === 'queued', 'E1 queued');
  for (const [min, err] of [[5, 'mw_login'], [15, 'verify_failed'], [30, 'mw_ui']]) { now = Date.UTC(2026, 11, 18, 17, 0, 0) + min * 60000 + 1; dienst = [{ ok: false, error: err }]; await PW.tick(); }
  ok((await PA.offene()).length === 0, 'E2 Auftrag geschlossen');
  ok(notes.length === 1 && /NICHT automatisch/.test(notes[0]) && /4 Versuch/.test(notes[0]) && alarme.length === 1, 'E3 Team-Notiz + Alarm (Trainer-Aufgabe)');
  ok(gesendet.length === 1 && /mehrfach versucht/.test(gesendet[0].t) && /Trainer/.test(gesendet[0].t) && !/✅/.test(gesendet[0].t), 'E4 ehrliche Meldung an Mitglied');
  const [z] = await MR.store.redisPipeline([['GET', 'mrl:wa-planassign:' + MEMBER.id]]); ok(Number(z) === 0, 'E5 Tageszähler zurückgegeben');
  ok(stats.indexOf('wa_plan_auftrag_aufgegeben') >= 0, 'E6 Zähler');
  r = await assign(); ok(r.error === 'queued' || r.ok === true || r.error === 'pending_verify', 'E7 danach wieder neuer Versuch möglich (kein queued_open)');

  // ── F) Endgültige Fehler → kein Auftrag, Chat-Ablauf wie bisher ──
  await reset();
  dienst = [{ ok: false, error: 'has_plan', plan: { name: 'X', bis: '2027-01-28', gleich: false } }];
  r = await assign({ ersetzen: false });
  ok(r.error === 'has_plan' && r.plan && r.plan.name === 'X' && (await PA.offene()).length === 0, 'F1 has_plan → Rückfrage, kein Auftrag');
  dienst = [{ ok: false, error: 'needs_weight' }]; await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);
  r = await assign(); ok(r.error === 'needs_weight' && (await PA.offene()).length === 0, 'F2 needs_weight → Gewichtsfrage, kein Auftrag');
  dienst = [{ ok: false, error: 'has_plan', plan: { name: P1.name, bis: '2027-01-28', gleich: true } }]; await MR.store.redisPipeline([['DEL', 'mrl:wa-planassign:' + MEMBER.id]]);
  r = await assign(); ok(r.error === 'has_plan' && r.plan.gleich === true && (await PA.offene()).length === 0, 'F3 gleicher Plan → „hast du schon", kein Auftrag');
  // Worker: endgültiger Fehler beim Nachversuch → sofort Trainer
  await reset(); dienst = [{ ok: false, error: 'verify_failed' }]; await assign();
  now += 5 * 60000 + 1; dienst = [{ ok: false, error: 'no_app_account' }]; await PW.tick();
  ok((await PA.offene()).length === 0 && notes.length === 1 && gesendet.length === 1 && /App-Konto/.test(gesendet[0].t), 'F4 kein App-Konto → sofort Trainer + Hinweis');

  // ── G) Brücke meldet anderen Plan nach Dienst-ok → noch einmal eintragen ──
  await reset();
  dienst = [{ ok: true }]; bruecke = [bridgeOk('Fit-Inn · Irgendwas · 60 Min')];
  r = await assign(); ok(r.error === 'pending_verify', 'G1 anderer Plan → pending');
  offen = await PA.offene(); ok(offen[0].art === 'zuweisen' || offen[0].art === 'pruefen', 'G2 Auftrag da');
  now += 2 * 60000 + 1; bruecke = [bridgeOk('Fit-Inn · Irgendwas · 60 Min')]; await PW.tick();
  offen = await PA.offene(); ok(offen.length === 1 && offen[0].art === 'zuweisen', 'G3 wieder zuweisen');
  now = Date.UTC(2026, 11, 18, 17, 0, 0) + 5 * 60000 + 1; dienst = [{ ok: true }]; bruecke = [bridgeOk(P1.name)]; await PW.tick();
  ok((await PA.offene()).length === 0 && gesendet.length === 1 && /✅/.test(gesendet[0].t), 'G4 zweiter Eintrag bestätigt');

  // ── H) Tageszähler: 3 je Tag statt 1 (Christopher 16:59 „heute schon zugewiesen" nach GESCHEITERTEM Versuch) ──
  await reset();
  ok(TP.ASSIGN_PER_DAY === 3, 'H1 3 je Tag');
  for (let i = 0; i < 3; i++) { dienst = [{ ok: true }]; bruecke = [bridgeOk(P1.name)]; r = await assign(); ok(r.ok === true, 'H2.' + i + ' ok'); }
  r = await assign(); ok(r.error === 'rate_limited' && /mehrere Pläne/.test(TP.assignReply(r, P1.prog, P1.name)), 'H3 vierter → rate_limited');

  // ── I) Wächter: überfälliger Auftrag wird angestoßen, Aufgegebenes EINMAL gemeldet ──
  await reset();
  dienst = [{ ok: false, error: 'verify_failed' }]; await assign();
  now += 31 * 60000; dienst = [{ ok: false, error: 'verify_failed' }];
  let w = await PW.waechter();
  ok(w.ueberfaellig.length === 1 && w.neuAufgegeben.length === 1 && w.offen.length === 0, 'I1 Wächter: überfällig → bearbeitet → aufgegeben gemeldet');
  w = await PW.waechter(); ok(w.neuAufgegeben.length === 0, 'I2 nicht doppelt gemeldet');

  // ── J) Schalter aus → alter Ablauf (Dienst-ok = Erfolg, kein Auftrag) ──
  await reset(); process.env.WA_PLAN_WARTESCHLANGE = '0';
  dienst = [{ ok: false, error: 'verify_failed' }]; r = await assign();
  ok(r.error === 'verify_failed' && (await PA.offene()).length === 0 && brueckeAufrufe.length === 0, 'J1 aus: Fehler direkt, keine Brücke, kein Auftrag');
  ok(!PA.on() && (await PW.tick()).uebersprungen === true, 'J2 Worker aus');
  delete process.env.WA_PLAN_WARTESCHLANGE;

  // ── K) Ohne Lese-Brücke eingerichtet → Dienst-Prüfung zählt (Testumgebungen, Rückfall) ──
  await reset(); const bu = process.env.MW_BRIDGE_URL; delete process.env.MW_BRIDGE_URL;
  dienst = [{ ok: true }]; r = await assign(); ok(r.ok === true && (await PA.offene()).length === 0, 'K1 ohne Brücke: Dienst-ok = Erfolg');
  process.env.MW_BRIDGE_URL = bu;

  // ── K2) Brücke sieht KEINEN Plan (Alias-Konto wie Markus): kein blindes Neu-Eintragen – nach 3 Prüfungen gilt die Dienst-Prüfung ──
  await reset();
  dienst = [{ ok: true }]; bruecke = [{ ok: true, found: false }];
  r = await assign(); ok(r.error === 'pending_verify', 'K2.1 pending');
  for (const min of [2, 6, 12]) { now = Date.UTC(2026, 11, 18, 17, 0, 0) + min * 60000 + 1; bruecke = [{ ok: true, found: false }]; await PW.tick(); }
  ok(svc.length === 1, 'K2.2 Dienst nicht erneut gerufen (kein Beleg für Fehler)');
  ok((await PA.offene()).length === 0 && gesendet.length === 1 && /✅/.test(gesendet[0].t), 'K2.3 nach 3 Prüfungen: Dienst-Prüfung gilt → Erfolgsmeldung');
  ok(stats.indexOf('wa_plan_bestaetigt_dienst_nach_bruecke') >= 0 && notes.length === 0, 'K2.4 Zähler, keine Trainer-Notiz');

  // ── L) Edina: „Vielen Dank" → kein Daten-Werkzeug, kein Code; echte Frage → Code-Schritt wie A-0448 ──
  await reset();
  let out = await WAG.execInfoTool(MEMBER.id, 'training_plan', {}, { frage: 'Viel Dank', planOk: true, phone: '+491511234567', vorgangId: 7 });
  ok(out && out.error === 'kein_anlass' && codeStarts.length === 0, 'L1 „Viel Dank" → kein Werkzeug, kein Code');
  for (const s of ['Vielen Dank!', 'Danke dir Lena 🙏', 'Super, danke', 'Ok 👍', 'Perfekt, danke schön!', 'Alles klar, bis dann', 'Danke, ich schau mal rein']) {
    out = await WAG.execInfoTool(MEMBER.id, 'trainingsplan_details', {}, { frage: s, planOk: true, phone: '+491511234567' });
    ok(out && out.error === 'kein_anlass', 'L2 Dank: ' + s);
  }
  out = await WAG.execInfoTool(MEMBER.id, 'training_plan', {}, { frage: 'Danke! Und welche Übungen sind in meinem Plan?', planOk: true, phone: '+491511234567' });
  ok(!(out && out.error === 'kein_anlass'), 'L3 Dank + echte Frage → normal (Code-Schritt/Werkzeug)');
  ok(codeStarts.length === 1, 'L4 echte Frage ohne Code → Code-Schritt gestartet (A-0448 unverändert)');

  // ── M) Protokoll ohne Personendaten ──
  await reset(); dienst = [{ ok: false, error: 'verify_failed' }]; await assign();
  const a = (await PA.offene())[0]; const z2 = PA.zusammenfassung(a);
  ok(!JSON.stringify(z2).includes('Muster') && !JSON.stringify(z2).includes(String(MEMBER.id)), 'M1 Zusammenfassung ohne Name/Id');
  ok(/4 Versuch|1 Versuch/.test(PW.teamText(a, 'x')) && PW.teamText(a, 'x').includes(P1.name), 'M2 Team-Notiz nennt Plan + Versuche');

  console.log('wa-plan-zuverlaessig-a0457: ' + n + ' Prüfungen ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
