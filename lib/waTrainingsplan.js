'use strict';

/**
 * A-0339: WhatsApp-Lena – Trainingspläne schicken (Stufe 1), zuweisen (Stufe 2) und
 * mit Trainer-Freigabe erstellen (Stufe 3).
 * -----------------------------------------------------------------------------
 * Quelle: unsere eigenen MyWellness-Programme (für Mitglieder sichtbar), Liste in
 * lib/data/trainingsplaene.json – 54 Ziel-Pläne (A-0039: Ziel × Niveau × 30/45/60 Min)
 * und 284 „Mein Plan"-Varianten (A-0100, Regeln lib/planRegeln.js wie am Infoterminal).
 *
 * Stufe 1 (planSend): fertigen Plan nach Ziel/Niveau/Zeit + QR-Bild + Anleitung.
 *   BEFUND 16.12.2026: Der Plan-Link s.technogym.com/t/ltp/<id> leitet serverseitig auf
 *   tgapp-link.mywellness.com/live um – die Plan-Nummer geht dabei verloren. Antippen in
 *   WhatsApp öffnet also höchstens die Technogym-App, lädt aber NICHT den Plan. Der Plan
 *   kommt nur über den QR-Scanner IN der Technogym-App (wie Nachtrag 4, 21.11.). Deshalb
 *   schickt Lena das QR-Bild und eine kurze Anleitung, nicht den nackten Link.
 * Stufe 2 (planAssign): Lena legt den Plan direkt ins MyWellness-Konto – über einen
 *   Dienst auf dem VPS (MW_ASSIGN_URL + MW_ASSIGN_TOKEN, outbox/lena-trainingsplan-a0339/dienst).
 *   Nur für per Link/Geburtsdatum bestätigte Nummern (verified), nur nach „Ja" im Chat,
 *   max. 1 Zuweisung je Mitglied und Tag. Ohne Dienst → Stufe 1.
 * Stufe 3 (planPropose/decide): Plan nach unseren Regeln (nie Artis für Anfänger, Cardio
 *   außer „Reine Kraft"), IMMER Trainer-Freigabe, bevor er beim Mitglied landet. Bei
 *   Beschwerden/Verletzungen/Krankheit kein Automatik-Plan → Übergabe an Trainer. Die
 *   Beschwerden selbst werden NICHT gespeichert (nur „ja → Trainer").
 *   A-0466 (WA_PLAN_BESCHWERDEN=1): statt Übergabe Angebot mit Hinweis, nach „Ja“ schonender Plan
 *   (lib/waPlanBeschwerden); die Übergabe bleibt für „Lieber mit Trainer“ (uebergabe).
 *
 * Protokoll: nur Zähler (opsStat), keine Inhalte, keine Namen.
 */

const { redisPipeline, hasStore } = require('./store');
const R = require('./planRegeln');
const KAT = require('./data/trainingsplaene.json');
const PK = require('./planKatalog');   // A-0433: von Lena erstellte Pläne (Katalog-Erweiterung, Quelle = Dienst auf dem VPS)

const BASE = 'https://mitglieder.fit-inn-trier.de';
const ZIEL_DE = { muskelaufbau: 'Muskelaufbau', abnehmen: 'Abnehmen', fit: 'Fit & gesund', ruecken: 'Rücken stärken', kraft: 'Reine Kraft', cardio: 'Reines Cardio' };
const NIV_DE = { a: 'Anfänger', f: 'Fortgeschritten', p: 'Profi' };
const FOKUS_DE = { rund: 'Ganzkörper', ober: 'Oberkörper', beine: 'Beine & Po', rumpf: 'Bauch & Rücken' };
const CARDIO_DE = { bike: 'Fahrrad', run: 'Laufband', recline: 'Liegerad', vario: 'Crosstrainer', skillrow: 'Rudergerät', climb: 'Climb', skillup: 'Skill Up' };
// A-0457: 3 Zuweisungen je Mitglied und Tag (vorher 1 – Christopher bekam am 18.12. nach einem GESCHEITERTEN Versuch „heute schon zugewiesen“);
//         Nachversuche des Workers zählen nicht (lib/planWorker ruft dienstAufruf direkt). WA_PLAN_PRO_TAG überschreibt.
const ASSIGN_PER_DAY = Math.max(1, Number(process.env.WA_PLAN_PRO_TAG) || 3);
const PROPOSAL_TTL = 14 * 86400;

const PROG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function qrUrl(prog) {
  if (!PROG_RE.test(String(prog))) return null;
  if (PK.istProg(prog) && !KNOWN_PROGS.has(String(prog).toLowerCase())) return PK.qrUrl(prog);   // A-0433: Lena-Plan → QR vom Dienst
  return BASE + '/assets/plan-qr/' + prog + '.png';
}
function ltpUrl(prog) { return KAT.link.replace('{prog}', prog); }
// A-0428: Plan-Links/QR-Codes nur aus dem Katalog. Erfundene IDs (Modell-Freitext) werden entfernt –
// am 18.12. schickte Lena Christopher zwei ausgedachte „QR-Codes" (b8g3d2c4-…), die es nicht gibt.
const KNOWN_PROGS = new Set(KAT.basis.concat(KAT.individuell).map(function (p) { return String(p.prog).toLowerCase(); }));
// A-0433: bekannt = fester Katalog ODER von Lena erstellter Plan (planKatalog, vorher laden()).
function bekannt(id) { const x = String(id || '').toLowerCase(); return KNOWN_PROGS.has(x) || PK.istProg(x); }
// Gesamter Katalog (fest + Lena-Pläne) in der Form von trainingsplaene.json – für Namenssuche im Verlauf (waPlanFlow.route).
function katAlle() { return { link: KAT.link, basis: KAT.basis, individuell: KAT.individuell.concat(PK.liste()) }; }
function indivMode() { const m = String(process.env.WA_PLAN_INDIVIDUELL || ''); return m === 'direkt' || m === 'trainer' ? m : null; }
const PLAN_LINK_RE = /(?:mitglieder\.fit-inn-trier\.de\/assets\/plan-qr\/|s\.technogym\.com\/t\/ltp\/)([0-9a-z-]+)/gi;
function scrubPlanLinks(text) {
  const t = String(text == null ? '' : text);
  if (!/plan-qr\/|\/t\/ltp\//i.test(t)) return { text: t, removed: 0 };
  let removed = 0;
  const lines = t.split('\n').filter(function (line) {
    let bad = false; PLAN_LINK_RE.lastIndex = 0; let m;
    while ((m = PLAN_LINK_RE.exec(line))) { if (!bekannt(m[1])) bad = true; }
    if (bad) removed++;
    return !bad;
  });
  if (!removed) return { text: t, removed: 0 };
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n\n' + (indivMode() ? 'Einen eigenen Plan (z. B. eigener Split oder nur Langhantel) baue ich dir gern – schreib mir einfach, was du dir wünschst.' : FAKE_LINK_HINWEIS), removed: removed };
}
// A-0432 (18.12.): Das Modell darf Plan-Links/QR-Codes/Plan-IDs NIE selbst schreiben. Erlaubt sind nur IDs, die in
// DIESEM Durchlauf aus einem Werkzeug-Ergebnis kamen (allowed) UND im Katalog stehen. Sonst wird die GANZE Nachricht
// blockiert (nicht nur die Zeile – am 18.12. blieb sonst „Hier sind deine zwei Pläne: Plan 1 … Plan 2 …“ stehen).
// Erkannt werden auch relative Pfade, andere Hosts und kaputte IDs (z. B. b8g3d2c4-0f5e-53g9-…).
const ANY_PLAN_LINK_RE = /(?:plan-qr\/|\/t\/ltp\/)([0-9a-z][0-9a-z._~-]*)/gi;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const BLOCK_TEXT = 'Fertige Pläne aus unserer Fit-Inn-Bibliothek lege ich dir gern direkt in deine Technogym-App – sag mir dafür einfach Ziel, Niveau und Zeit pro Training. ' +
  'Einen ganz eigenen Plan (z. B. eigener Split oder nur bestimmte Übungen) stellt dir ein Trainer zusammen – frag mich einfach nach einem Termin „Trainingsplanung".';
function guardOn() { return process.env.WA_PLAN_LINK_GUARD !== '0'; }
// A-0433: Mit individuellen Plänen baut Lena eigene Pläne selbst – der Hinweis verweist dann darauf statt nur auf den Trainer.
const BLOCK_TEXT_INDIV = 'Fertige Pläne aus unserer Fit-Inn-Bibliothek lege ich dir gern direkt in deine Technogym-App – sag mir dafür einfach Ziel, Niveau und Zeit pro Training. ' +
  'Einen eigenen Plan (z. B. Ober-/Unterkörper-Split oder nur Langhantel) baue ich dir auch – schreib mir einfach, was du dir wünschst.';
function blockText() { return indivMode() ? BLOCK_TEXT_INDIV : BLOCK_TEXT; }
// Alle Plan-IDs (UUID) aus einem Werkzeug-Ergebnis (beliebiges Objekt/Text).
function progsIn(x) {
  let t = ''; try { t = typeof x === 'string' ? x : JSON.stringify(x); } catch (e) { t = ''; }
  const out = new Set(); let m; UUID_RE.lastIndex = 0;
  while ((m = UUID_RE.exec(t || ''))) out.add(m[0].toLowerCase());
  return out;
}
function planLinkGuard(text, allowed) {
  const t = String(text == null ? '' : text);
  if (!guardOn()) return { text: t, blocked: false };
  // A-0436: ohne QR-Weg sind Plan-Links nie erlaubt – auch nicht für Pläne aus einem Werkzeug-Ergebnis.
  const ok = !qrImageOn() ? new Set() : allowed instanceof Set ? allowed : new Set(Array.isArray(allowed) ? allowed.map(function (x) { return String(x).toLowerCase(); }) : []);
  const bad = []; let m; ANY_PLAN_LINK_RE.lastIndex = 0;
  while ((m = ANY_PLAN_LINK_RE.exec(t))) {
    const id = m[1].replace(/\.png$/i, '').toLowerCase();
    if (!(PROG_RE.test(id) && bekannt(id) && ok.has(id))) bad.push(id.slice(0, 12));
  }
  if (!bad.length) return { text: t, blocked: false };
  return { text: blockText(), blocked: true, bad: bad.length };
}
// A-0432: QR-Code als BILD (WhatsApp-Medium) statt nur als Link. Nur für Katalog-Pläne.
function qrImageFromText(text) {
  const t = String(text == null ? '' : text); let m;
  const re = /(?:mitglieder\.fit-inn-trier\.de\/assets|\/intern-api\/mw)[\/-]plan-qr\/([0-9a-f-]{36})\.png/gi;   // A-0433: auch QR-Bilder der Lena-Pläne
  while ((m = re.exec(t))) {
    const prog = m[1].toLowerCase();
    if (!bekannt(prog)) continue;
    const p = katAlle().basis.concat(katAlle().individuell).find(function (x) { return String(x.prog).toLowerCase() === prog; });
    return { url: qrUrl(prog), prog: prog, caption: 'QR-Code' + (p ? ' für „' + p.name + '"' : '') + ' – in der Technogym-App mit dem QR-Scanner scannen 📲' };
  }
  return null;
}
// A-0436: QR-Bild ist aus (Markus 18.12.: „das funktioniert ja nicht"). WA_PLAN_QR_BILD=1 holt es nur zurück, wenn ein Text noch einen QR-Link enthält.
function qrImageOn() { return process.env.WA_PLAN_QR_BILD === '1'; }
const FAKE_LINK_HINWEIS = 'Einen ganz eigenen Plan (z. B. mit eigenem Split oder nur bestimmten Übungen) stellt dir ein Trainer zusammen – frag mich einfach nach einem Termin „Trainingsplanung".';
async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }

// ── Stufe 1: fertiger Plan ──
function stufe(min) { const m = Number(min); return m < 38 ? 30 : (m < 53 ? 45 : 60); }
function findBasis(ziel, niveau, minuten) {
  return KAT.basis.find(function (p) { return p.ziel === ziel && p.niveau === niveau && p.min === stufe(minuten); }) || null;
}
// A-0436: kein QR-Code und kein Plan-Link mehr. Kann Lena den Plan nicht selbst eintragen, hinterlegt ihn ein Trainer
// (Team-Notiz schreibt der Aufrufer, z. B. waAgent.teamPlanNote). Name bleibt „anleitung", weil mehrere Wege ihn nutzen.
function anleitung(name) {
  return 'Ein Trainer hinterlegt dir „' + name + '" zeitnah in deiner Technogym-App – du findest ihn dann unter „Training". Ich habe dem Team schon Bescheid gegeben.';
}
function planSend(input) {
  input = input || {};
  const ziel = String(input.ziel || ''), niveau = String(input.niveau || ''), min = Number(input.minuten);
  if (!ZIEL_DE[ziel] || !NIV_DE[niveau] || !(min >= 20 && min <= 90)) return { ok: false, message: 'Mir fehlt noch Ziel, Niveau oder Zeit (30/45/60 Min).' };
  const p = findBasis(ziel, niveau, min);
  if (!p) return { ok: false, message: 'Dazu habe ich keinen fertigen Plan – ein Trainer stellt dir gern einen zusammen.' };
  bump('wa_plan_send');
  return { ok: true, plan: p.name, prog: p.prog, zielDe: ZIEL_DE[ziel], niveauDe: NIV_DE[niveau], min: p.min, antwortText: 'Passt: ' + p.name + ' 💪\n\n' + anleitung(p.name, p.prog) };
}

// ── Stufe 2: direkt zuweisen (Dienst auf dem VPS) ──
function assignConfigured() { return !!(process.env.MW_ASSIGN_URL && process.env.MW_ASSIGN_TOKEN) && process.env.WA_PLAN_ASSIGN !== '0'; }
// A-0457: Name eines Katalog-/Lena-Plans (für Auftrag + Brücken-Vergleich)
function planName(prog) {
  const p = String(prog || '').toLowerCase();
  const k = KAT.basis.concat(KAT.individuell).find(function (x) { return String(x.prog).toLowerCase() === p; });
  if (k) return k.name;
  const l = PK.nachProg(p);
  return l ? l.name : null;
}
function knownProg(prog) {
  return KAT.basis.some(function (p) { return p.prog === prog; }) || KAT.individuell.some(function (p) { return p.prog === prog; }) || PK.istProg(prog);
}
// Ein gescheiterter Versuch (z. B. „Gewicht fehlt") verbraucht die Tages-Zuweisung nicht.
async function refundAssign(memberId) {
  try { await redisPipeline([['DECR', 'mrl:wa-planassign:' + memberId]]); } catch (e) {}
}
// A-0429: laufender Plan aus der Dienst-Antwort – nur Name (≤ 80, ohne Steuerzeichen), Datum JJJJ-MM-TT, gleich-Merker.
function curPlan(p) {
  p = p && typeof p === 'object' ? p : {};
  const name = String(p.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) || null;
  const bis = /^\d{4}-\d{2}-\d{2}$/.test(String(p.bis || '')) ? String(p.bis) : null;
  return { name: name, bis: bis, gleich: p.gleich === true };
}
function assignTimeoutDefault() { return process.env.VERCEL ? 48000 : 110000; }
// A-0457: Zeitbudget im Chat (Zentrale-Kette: Weiche 170 s > Zentrale 150 s > Lena 110 s + Prüfung) – was nicht reinpasst, prüft der Worker.
function assignBudgetMs() { return Number(process.env.MW_ASSIGN_BUDGET_MS) || (process.env.VERCEL ? 50000 : 125000); }
function normName(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[„“"”]/g, '').replace(/\s+/g, ' ').trim(); }
/** Plannamen vergleichen – die Lese-Brücke liefert Namen abgeschnitten (~60 Zeichen) → Präfix in beide Richtungen (A-0449-Lehre). */
function gleicherPlan(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  const k = Math.min(x.length, y.length);
  if (k < 12) return x === y;
  return x.slice(0, k) === y.slice(0, k);
}
/**
 * A-0457: Nur der Dienst-Aufruf (ohne Tageszähler/Auftrag) – für den ersten Versuch im Chat und die Nachversuche des Workers.
 * o = { member, prog, gewicht, ersetzen, timeoutMs } → { ok:true[, ersetzt] } | { ok:false, error[, plan] }
 */
async function dienstAufruf(o) {
  o = o || {};
  const m = o.member || {};
  const prog = String(o.prog || '');
  if (!knownProg(prog)) return { ok: false, error: 'unknown_plan' };
  if (!assignConfigured()) return { ok: false, error: 'not_configured' };
  const ctl = new AbortController();
  // Der Webhook läuft auf Vercel höchstens 60 s (vercel.json) – dort bleibt das Zeitlimit knapp darunter.
  // A-0432: In der Lena-Zentrale (kein Vercel) gilt 110 s: Ersetzen dauert mit Anmeldung ~50–60 s; am 18.12. kam
  // die Dienst-Antwort 1 s nach den 48 s → Mitglied bekam „dauert länger“ statt der echten Meldung.
  // A-0445: o.timeoutMs = Restzeit, wenn vorher schon ein eigener Plan gebaut wurde (Bauen + Zuweisen in EINER Anfrage, Zentrale 150 s)
  const timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, Number(o.timeoutMs) || Number(process.env.MW_ASSIGN_TIMEOUT_MS) || assignTimeoutDefault());
  const kg = Number(o.gewicht);
  const gewicht = kg >= 30 && kg <= 250 ? kg : null;   // nur ein vom Mitglied genanntes Gewicht, nie ein erfundenes
  try {
    const r = await fetch(process.env.MW_ASSIGN_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.MW_ASSIGN_TOKEN },
      // A-0429: ersetzen:true NUR mit Zustimmung des Mitglieds (planFlowStep: eigener Plan-Wunsch [A-0445], Ja auf Vorschlag oder „Ja, ersetzen") – sonst meldet der Dienst has_plan + laufenden Plan.
      body: JSON.stringify(Object.assign({ ml: String(m.id != null ? m.id : o.memberId), vorname: String(m.firstName || ''), nachname: String(m.lastName || ''), geburt: String(m.dateOfBirth || '').slice(0, 10), prog: prog }, gewicht != null ? { gewicht: gewicht } : {}, o.ersetzen === true ? { ersetzen: true } : {})),
    });
    let j = null; try { j = await r.json(); } catch (e) {}
    await bump(j && j.ok ? 'wa_plan_assign_ok' : 'wa_plan_assign_fail');
    if (j && j.ok) { const alt = j.ersetzt ? curPlan(j.ersetzt) : null; return alt && alt.name ? { ok: true, ersetzt: { name: alt.name, abgelaufen: j.ersetzt.abgelaufen === true } } : { ok: true }; }   // A-0445: welcher Plan abgelöst wurde
    const out = { ok: false, error: (j && j.error) ? String(j.error).slice(0, 30) : 'bridge_' + r.status };
    if (out.error === 'has_plan') out.plan = curPlan(j && j.plan);   // A-0429: laufender Plan für die Rückfrage
    return out;
  } catch (e) {
    await bump('wa_plan_assign_fail');
    return { ok: false, error: e && e.name === 'AbortError' ? 'bridge_timeout' : 'bridge_unreachable' };   // Zeitüberschreitung: Zuweisung könnte durchgelaufen sein → Auftrag prüft nach
  } finally { clearTimeout(timer); }
}
/**
 * A-0457: Eintrag über die Lese-Brücke (lib/mwPlan, Dienst mw-trainingstage) bestätigen – unabhängig vom Zuweisungs-Dienst.
 * → { ok:true, plan } | { ok:false, status:'anders'|'keiner'|'abgelaufen'|'nicht_erreichbar'|'nicht_eingerichtet', plan? }
 */
async function bestaetigen(member, name, ms) {
  const MP = require('./mwPlan');
  if (!MP.configured()) return { ok: false, status: 'nicht_eingerichtet' };
  const r = await MP.planFor(member, ms);
  if (!r || !r.ok) { await bump('wa_plan_bruecke_' + ((r && r.error) || 'x')); return { ok: false, status: 'nicht_erreichbar', error: r && r.error }; }
  if (!r.found || !r.plan || !r.plan.name) return { ok: false, status: 'keiner' };
  if (!gleicherPlan(r.plan.name, name)) return { ok: false, status: 'anders', plan: r.plan };
  const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  if (r.plan.gueltigBis && r.plan.gueltigBis < heute) return { ok: false, status: 'abgelaufen', plan: r.plan };
  return { ok: true, plan: r.plan };
}
/**
 * Plan in die Technogym-App legen – fester Ablauf (A-0457):
 *   1) höchstens ein offener Auftrag je Mitglied (sonst „ich bin noch dran“), Tageszähler
 *   2) Dienst aufrufen (Versuch 1)
 *   3) ok → Lese-Brücke bestätigt den Eintrag; erst dann { ok:true } (= Erfolgsmeldung an das Mitglied)
 *      Brücke nicht erreichbar/noch nicht sichtbar → Auftrag „pruefen“ (Worker prüft nach) → error 'pending_verify'
 *   4) vorübergehender Fehler/Zeitüberschreitung → Auftrag „zuweisen“ (3 Nachversuche binnen 30 Min) → error 'queued'
 *      Endgültige Fehler (Kontakt/Plan/Gewicht) kommen wie bisher sofort zurück (Rückfrage bzw. Trainer-Hinweis).
 * Ohne WA_PLAN_WARTESCHLANGE (=0) verhält sich alles wie vor A-0457 (Dienst-ok = Erfolg).
 */
async function planAssign(o) {
  o = o || {};
  const M = require('./members');
  const PA = require('./planAuftrag');
  const prog = String(o.prog || '');
  if (!knownProg(prog)) return { ok: false, error: 'unknown_plan' };
  if (!o.verified) return { ok: false, error: 'not_verified' };
  if (!assignConfigured()) return { ok: false, error: 'not_configured' };
  const t0 = Date.now();
  const offen = PA.on() ? await PA.offenFuer(o.memberId) : null;
  if (offen) { await bump('wa_plan_auftrag_offen'); return { ok: false, error: 'queued_open', auftrag: PA.zusammenfassung(offen), name: offen.name }; }
  let allowed = true;
  try { allowed = await M.rateLimit('wa-planassign:' + o.memberId, ASSIGN_PER_DAY, 86400); } catch (e) { allowed = false; }
  if (!allowed) return { ok: false, error: 'rate_limited' };
  let m = null; try { m = await M.getMember(o.memberId); } catch (e) {}
  if (!m) return { ok: false, error: 'no_member' };
  const name = planName(prog) || '';
  const r = await dienstAufruf({ member: m, prog: prog, gewicht: o.gewicht, ersetzen: o.ersetzen === true, timeoutMs: o.timeoutMs });
  if (!PA.on()) { if (!r.ok) await refundAssign(o.memberId); else await PVar().merken(o.memberId, prog); return r; }   // alter Ablauf (Schalter aus)
  const grund = { memberId: o.memberId, vorgangId: o.vorgangId || null, prog: prog, name: name, ersetzen: o.ersetzen === true, gewicht: o.gewicht, quelle: o.quelle || 'chat', versuche: 1 };
  if (r.ok || (r.error === 'has_plan' && r.plan && r.plan.gleich)) {
    if (r.error === 'has_plan') return r;   // gleicher Plan läuft schon – nichts geändert, Lena sagt das (planFlowStep)
    // Bestätigung über die Lese-Brücke – nur im verbleibenden Zeitbudget, sonst prüft der Worker nach
    const rest = assignBudgetMs() - (Date.now() - t0);
    const conf = rest > 8000 ? await bestaetigen(m, name, Math.min(rest, Number(process.env.WA_PLAN_BESTAETIGEN_MS) || 30000)) : { ok: false, status: 'kein_budget' };
    if (conf.ok) { await bump('wa_plan_bestaetigt_sofort'); await PVar().merken(o.memberId, prog); return r; }
    // Ohne Lese-Brücke (nicht eingerichtet) gilt die Prüfung des Dienstes selbst (TrainingProgramSummary) – wie vor A-0457
    if (conf.status === 'nicht_eingerichtet') { await bump('wa_plan_bestaetigt_dienst'); await PVar().merken(o.memberId, prog); return r; }
    const a = await PA.neu(Object.assign(grund, { art: 'pruefen', letzter: { at: Date.now(), art: 'bruecke', ergebnis: conf.status }, dienstOk: true }));
    await bump('wa_plan_auftrag_pruefen');
    return { ok: false, error: 'pending_verify', auftrag: PA.zusammenfassung(a), ersetzt: r.ersetzt || null };
  }
  const PW = require('./planWorker');
  if (PW.RETRY_ERRORS.indexOf(r.error) >= 0 || /^bridge_/.test(String(r.error))) {
    const a = await PA.neu(Object.assign(grund, { art: 'zuweisen', letzter: { at: Date.now(), art: 'dienst', ergebnis: r.error } }));
    await bump('wa_plan_auftrag_neu');
    return { ok: false, error: 'queued', auftrag: PA.zusammenfassung(a), grund: r.error };
  }
  await refundAssign(o.memberId);   // endgültig (has_plan → Rückfrage, needs_weight, not_found …) – kein Auftrag, Chat-Ablauf wie bisher
  return r;
}
const ASSIGN_TEXT = {
  has_plan: 'Du hast schon einen aktiven Plan – den ersetze ich nicht einfach. Ein Trainer schaut kurz drauf und hinterlegt den neuen zeitnah in deiner App.',
  needs_weight: 'Für die direkte Zuweisung fehlen in deinem Technogym-Konto noch Angaben. Ein Trainer hinterlegt den Plan zeitnah in deiner App.',
  bridge_timeout: 'Das Anlegen dauert länger als gewöhnlich. Schau in ein paar Minuten in deiner Technogym-App unter „Training" nach – ist der Plan dann noch nicht da, hinterlegt ihn dir ein Trainer zeitnah.',
  rate_limited: 'Heute habe ich dir schon mehrere Pläne zugewiesen – ein weiterer geht morgen wieder. Passt einer nicht? Dann schreib mir, was anders sein soll.',
  // A-0457: ehrliche Zwischenmeldungen – Erfolg sagt Lena erst nach bestätigtem Eintrag (Lese-Brücke)
  pending_verify: 'Ich habe den Plan eingetragen und prüfe gerade noch, ob er wirklich in deiner Technogym-App angekommen ist – ich melde mich in ein paar Minuten kurz. Du musst nichts tun.',
  queued: 'Das Eintragen in deine Technogym-App hat gerade nicht geklappt – ich versuche es in den nächsten Minuten automatisch noch einmal und melde mich, sobald der Plan wirklich drin ist. Klappt es gar nicht, hinterlegt ihn dir ein Trainer.',
  queued_open: 'Ich bin noch dabei, deinen Plan in deine Technogym-App zu legen – ich melde mich, sobald er wirklich drin ist. 🙂',
  not_verified: 'Direkt zuweisen kann ich nur, wenn deine Nummer bestätigt ist. Ein Trainer hinterlegt ihn dir zeitnah in der App.',
};
// A-0445: kurzer Hinweis, welcher Plan ersetzt wurde (Name aus TrainingProgramSummary, „persönlich" = ohne Namen).
function ersetztText(e) {
  if (!e || !e.name) return '';
  const n = e.name !== 'persönlich' ? ' „' + e.name + '"' : '';
  return ' Er ersetzt deinen ' + (e.abgelaufen ? 'abgelaufenen' : 'bisherigen') + ' Plan' + n + '.';
}
// A-0436: nach erfolgreicher Zuweisung kein Plan-Link/QR mehr (der Link lädt den Plan nicht, der QR-Weg „funktioniert ja nicht").
function assignReply(r, prog, name) {
  if (r && r.ok) return require('./planHinweis').anhaengen('Dein Plan „' + name + '" ist jetzt in deiner Technogym-App unter „Training" ✅' + ersetztText(r.ersetzt) + ' Falls er noch nicht auftaucht: App einmal ganz schließen und neu öffnen.');   // A-0504: Gewichte nur Schätzwerte
  const e = r && r.error;
  // A-0379: Hauptweg = direkt hinterlegen. Bei Fehler KEIN Link/QR als Lösung, sondern Trainer-Hinweis (Team-Notiz kommt aus planFlowStep).
  // A-0457: mit Warteschlange ist eine Zeitüberschreitung ein Auftrag (Worker prüft nach); ohne bleibt der alte Text („dauert länger … Trainer“)
  if (e === 'bridge_timeout') return 'Plan „' + name + '": ' + ASSIGN_TEXT[require('./planAuftrag').on() ? 'queued' : 'bridge_timeout'];
  if (e === 'queued' || e === 'pending_verify') return 'Plan „' + name + '": ' + ASSIGN_TEXT[e];
  if (e === 'queued_open') return ASSIGN_TEXT.queued_open;
  return ASSIGN_TEXT[e] || ('Dein Plan „' + name + '" konnte gerade nicht direkt in die App gelegt werden. Ein Trainer hinterlegt ihn dir zeitnah in der App.');
}

// ── Stufe 3: individueller Plan mit Trainer-Freigabe ──
// Antworten → Code wie am Terminal (Fragen mit nur einer Antwort fallen weg).
function codeFrom(a) {
  a = a || {};
  const map = { ziel: a.ziel, niveau: a.niveau, tage: a.tage, zeit: String(stufe(a.minuten)), art: a.art, fokus: a.fokus };
  const teile = [];
  let r = R.lesen('');
  while (r && r.frage) {
    const opt = R.optionen(r.frage, r.a);
    let v = String(map[r.frage] == null ? '' : map[r.frage]);
    if (r.frage === 'tage' && opt.indexOf(v) < 0) v = Number(a.tage) >= 4 && opt.indexOf('4') >= 0 ? '4' : '2';
    if (r.frage === 'zeit' && opt.indexOf(v) < 0) v = opt[0];
    if (r.frage === 'fokus' && opt.indexOf(v) < 0) v = opt[0];
    if (opt.indexOf(v) < 0) return null;
    teile.push(v);
    r = R.lesen(teile.join('.'));
  }
  return r ? teile.join('.') : null;
}
function planPreview(code) {
  const r = R.lesen(code);
  if (!r || r.frage) return null;
  const p = R.planBauen(r.a);
  const fehler = R.pruefen(p);
  if (fehler.length) return null;
  const kat = KAT.individuell.find(function (x) { return x.code === code; });
  if (!kat) return null;
  return {
    code: code, name: kat.name, prog: kat.prog,
    ziel: ZIEL_DE[r.a.ziel], niveau: NIV_DE[r.a.niveau], minuten: p.zeit, tage: r.a.tage === '4' ? '4 (2er-Split)' : '2–3',
    art: r.a.art === 'kraft' ? 'nur Kraft' : 'Kraft + Cardio', fokus: FOKUS_DE[r.a.fokus],
    einheiten: p.einheiten.map(function (e) {
      return {
        tag: e.tag, minuten: e.min + '–' + e.max, cardio: e.cardioMin ? (CARDIO_DE[p.cardio] + ' ' + e.cardioMin + ' Min') : null,
        uebungen: e.uebungen.map(function (x) { const u = R.UEBUNGEN[x.key]; return u.de + ' (' + u.geraet + ') ' + x.saetze + '×' + x.wdh + (x.last ? (', ' + x.last + ' %') : '') + ', Pause ' + x.pause + ' s'; }),
      };
    }),
  };
}
function previewText(p) {
  const l = [p.name, p.ziel + ' · ' + p.niveau + ' · ' + p.minuten + ' Min · ' + p.tage + ' Tage/Woche · ' + p.art + ' · ' + p.fokus];
  p.einheiten.forEach(function (e) {
    l.push('', 'Einheit ' + e.tag + ' (' + e.minuten + ' Min): 5 Min Aufwärmen' + (e.cardio ? (', danach ' + e.cardio + ' Cardio') : ''));
    e.uebungen.forEach(function (u, i) { l.push((i + 1) + '. ' + u); });
  });
  return l.join('\n');
}
function rid() { return require('node:crypto').randomBytes(9).toString('base64url'); }
async function kvGet(k) { try { const [v] = await redisPipeline([['GET', k]]); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
async function kvSet(k, v, ttl) { await redisPipeline([['SET', k, JSON.stringify(v), 'EX', String(ttl || PROPOSAL_TTL)]]); }

// o: { memberId, vorgangId, input:{ziel,niveau,tage,minuten,art,fokus,beschwerden}, verified }
async function planPropose(o) {
  o = o || {};
  const a = Object.assign({}, o.input || {});
  // Beschwerden/Verletzungen/Krankheit: kein Automatik-Plan, Übergabe. Inhalt wird nicht gespeichert.
  // A-0466: mit WA_PLAN_BESCHWERDEN erst Angebot mit Hinweis; nach „Ja“ normaler Vorschlag (Trainer gibt hier ohnehin frei).
  if (a.beschwerden === true) {
    const PB = require('./waPlanBeschwerden');
    if (PB.on()) {
      if (!(await PB.zugestimmt(o.memberId))) return PB.angebot(o.memberId, a, { health: o.health === true });
      a.beschwerden = false;
    } else return uebergabe(o);
  }
  if (!hasStore) return { ok: false, message: 'Das klappt gerade nicht – ein Trainer meldet sich bei dir.' };
  return planProposeKern(o, a);
}
// Übergabe an einen Trainer (vorher fester Teil von planPropose; A-0466: auch für „Lieber mit Trainer“).
async function uebergabe(o) {
  await bump('wa_plan_custom_handoff');
  // A-0464 (18.12. 19:32–19:48: dreimal derselbe Text, zuletzt auf „Nö“): Übergabe nur einmal je 2 h melden, danach kurz.
  const hk = 'tph:' + String(o.memberId || '');
  const schon = hasStore ? await kvGet(hk) : null;
  if (schon) return { ok: true, uebergabe: true, wiederholt: true, antwortText: 'Wie eben gesagt: Bei Beschwerden macht ein Trainer den Plan persönlich mit dir – das Team weiß Bescheid. Wenn du einen Termin „Trainingsplanung“ möchtest, schreib einfach „Termin“; sonst bin ich für alles andere da. 🙂' };
  if (hasStore) { try { await kvSet(hk, { at: Date.now() }, 2 * 3600); } catch (e) {} }
  if (o.vorgangId) {
    try { const Inbox = require('./inbox'); await Inbox.addNote(o.memberId, o.vorgangId, { author: 'Lena', text: 'Mitglied möchte einen Trainingsplan und hat Beschwerden/Verletzungen erwähnt – kein Automatik-Plan. Bitte persönlich melden (Termin Trainingsplanung).' }); await Inbox.alertTeam(o.memberId, o.vorgangId, { code: 'plan', notiz: 'Trainingsplan-Wunsch mit Beschwerden' }); } catch (e) {}
  }
  return { ok: true, uebergabe: true, antwortText: 'Danke, dass du das sagst. Bei Beschwerden baue ich keinen Plan automatisch – das macht ein Trainer persönlich mit dir, damit alles passt. Ich gebe es ans Team weiter; buch dir gern direkt einen Termin „Trainingsplanung".' };
}
async function planProposeKern(o, a) {
  if (a.ziel === 'kraft') { a.ziel = 'muskelaufbau'; a.art = 'kraft'; }
  if (!ZIEL_DE[a.ziel] || a.ziel === 'cardio' || !NIV_DE[a.niveau] || !(Number(a.minuten) >= 20)) return { ok: false, message: 'Mir fehlen noch Ziel, Niveau oder Zeit.' };
  if (a.art !== 'kraft') a.art = 'mix';   // jeder Ziel-Plan mit Cardio, außer ausdrücklich „nur Kraft"
  const code = codeFrom(a);
  const p = code && planPreview(code);
  if (!p) return { ok: false, message: 'Dazu finde ich keinen passenden Plan – ein Trainer hilft dir gern.' };
  if (PVar().on() && PVar().letzter(await PVar().verlauf(o.memberId), Object.assign({ prog: p.prog }, await PVar().inhaltVon(p.prog)))) { await bump('wa_plan_variation_keine'); return { ok: true, keineVariation: true, antwortText: PVar().TXT.keine, fest: { text: PVar().TXT.keine } }; }   // A-0557
  const id = rid();
  const rec = { id: id, memberId: String(o.memberId), vorgangId: o.vorgangId || null, code: code, name: p.name, prog: p.prog, status: 'offen', at: Date.now(), verified: !!o.verified };
  await kvSet('tpv:' + id, rec);
  await notifyTrainer(rec, p);
  await bump('wa_plan_custom_proposed');
  return { ok: true, vorschlag: id, antwortText: 'Super, ich habe dir einen Plan zusammengestellt: ' + p.ziel + ', ' + p.niveau + ', ' + p.minuten + ' Min, ' + p.art + '.\nEin Trainer schaut ihn sich kurz an und gibt ihn frei – dann schicke ich ihn dir hier. Hast du Beschwerden oder Verletzungen, sag es bitte, dann plant der Trainer persönlich mit dir.' };
}

function freigabeLink(id) { return BASE + '/team-plan.html?id=' + encodeURIComponent(id); }
async function notifyTrainer(rec, p) {
  const text = 'Lena: Plan-Vorschlag für dieses Mitglied (WhatsApp) – bitte prüfen und freigeben, erst dann geht er raus.\n\n' + previewText(p) + '\n\nFreigeben/ablehnen: ' + freigabeLink(rec.id);
  if (rec.vorgangId) {
    try { const Inbox = require('./inbox'); await Inbox.addNote(rec.memberId, rec.vorgangId, { author: 'Lena', text: text }); await Inbox.alertTeam(rec.memberId, rec.vorgangId, { code: 'plan', notiz: 'Plan-Vorschlag freigeben' }); } catch (e) {}
  }
  try {
    const SR = require('./studioReply');
    await SR.notifyStudio({ member: { id: rec.memberId }, vorgang: { id: rec.vorgangId }, subject: 'Trainingsplan freigeben (WhatsApp-Lena)', text: text });
  } catch (e) {}
}

async function getProposal(id) {
  if (!/^[A-Za-z0-9_-]{8,20}$/.test(String(id || ''))) return null;
  const rec = await kvGet('tpv:' + id);
  if (!rec) return null;
  if (rec.indiv) return Object.assign({}, rec, { vorschau: rec.indiv.trainerVorschau });   // A-0433
  return Object.assign({}, rec, { vorschau: planPreview(rec.code) });
}

// Trainer entscheidet. frei → Plan geht per WhatsApp (bzw. Mail, wenn das Fenster zu ist) ans Mitglied;
// mit „direkt" zusätzlich Zuweisung (Stufe 2), falls der Dienst läuft und die Nummer bestätigt war.
async function decide(o) {
  o = o || {};
  if (!/^[A-Za-z0-9_-]{8,20}$/.test(String(o.id || ''))) return { ok: false, error: 'not_found' };
  const rec = await kvGet('tpv:' + o.id);
  if (!rec) return { ok: false, error: 'not_found' };
  if (rec.status !== 'offen') return { ok: false, error: 'already_' + rec.status };
  const by = String(o.by || 'Trainer').slice(0, 60);
  if (o.entscheidung === 'ab') {
    rec.status = 'abgelehnt'; rec.by = by; rec.decidedAt = Date.now();
    await kvSet('tpv:' + rec.id, rec);
    if (rec.vorgangId) { try { await require('./inbox').addNote(rec.memberId, rec.vorgangId, { author: by, text: 'Plan-Vorschlag abgelehnt – bitte persönlich mit dem Mitglied klären.' }); } catch (e) {} }
    await bump('wa_plan_custom_rejected');
    return { ok: true, status: 'abgelehnt' };
  }
  if (o.entscheidung !== 'frei') return { ok: false, error: 'bad_decision' };
  if (rec.indiv) return decideIndiv(rec, by);   // A-0433 Variante B: erst nach Trainer-Ok anlegen, dann Mitglied fragen
  rec.status = 'freigegeben'; rec.by = by; rec.decidedAt = Date.now();
  await kvSet('tpv:' + rec.id, rec);
  let text = 'Dein Trainingsplan ist von unserem Trainer freigegeben ✅ (' + rec.name + ')';
  let assigned = null;
  if (o.direkt) {
    assigned = await planAssign({ memberId: rec.memberId, prog: rec.prog, verified: rec.verified });
    text += '\n\n' + assignReply(assigned, rec.prog, rec.name);
  } else {
    text += '\n\n' + anleitung(rec.name);
    if (rec.vorgangId) { try { await require('./inbox').addNote(rec.memberId, rec.vorgangId, { author: 'Lena', text: 'Freigegebener Plan „' + rec.name + '" – bitte in MyWellness zuweisen (Lena verschickt keine QR-Codes mehr).' }); } catch (e) {} }
  }
  text = require('./planHinweis').anhaengen(text);   // A-0504 (bei direkt schon aus assignReply, nie doppelt)
  let sent = null;
  if (rec.vorgangId) {
    try { sent = await require('./studioReply').applyOwnerReply(rec.memberId, rec.vorgangId, text, { author: by, channel: 'whatsapp' }); } catch (e) { sent = null; }
  }
  await bump('wa_plan_custom_approved');
  return { ok: true, status: 'freigegeben', zugestellt: sent && sent.ok ? (sent.channel || null) : null, zugewiesen: assigned ? !!assigned.ok : null };
}

// ── A-0433: individueller Plan von Lena (WA_PLAN_INDIVIDUELL=direkt|trainer) ──
// Kundenwunsch → Plan aus vorhandenen Bausteinen (lib/planIndividuell.js) → Doppelte vermeiden (gleicher Inhalt = vorhandener
// Plan) → in MyWellness als Bibliotheks-Programm anlegen und in den Katalog aufnehmen (Dienst, lib/planKatalog.js) →
// Mitglied bekommt den Vorschlag mit „Ja"-Knopf (Zuweisen/Ersetzen-Rückfrage wie A-0379/A-0429, planFlowStep).
//   direkt:  Lena legt an, Trainer bekommt einen Hinweis zum Nachsehen (Posteingang-Notiz + Mail).
//   trainer: erst Trainer-Freigabe (team-plan.html), dann anlegen + Mitglied fragen (decideIndiv).
// Höchstens BAU_PER_DAY neue Pläne je Mitglied und Tag (vorhandene Pläne zählen nicht).
const BAU_PER_DAY = 2;
const NIV_KURZ = { a: 'Anfänger', f: 'Fortgeschritten', p: 'Profi' };
function trainerVorschau(r) {
  return {
    ziel: r.vorschau.ziel, niveau: r.vorschau.niveau, minuten: r.vorschau.minuten,
    tage: r.w.split === 'ober-unter' ? String(r.w.tage) + ' (A/B im Wechsel)' : '2–3',
    art: r.w.art === 'kraft' ? 'nur Kraft' : 'Kraft + Cardio', fokus: require('./planIndividuell').besonderheit(r.w) || 'Ganzkörper',
    einheiten: r.vorschau.einheiten,
  };
}
async function teamHinweis(memberId, vorgangId, text, notiz) {
  if (vorgangId) {
    try { const Inbox = require('./inbox'); await Inbox.addNote(memberId, vorgangId, { author: 'Lena', text: text }); await Inbox.alertTeam(memberId, vorgangId, { code: 'plan', notiz: notiz }); } catch (e) {}
  }
  // A-0497: reine Info („Neuer Lena-Plan zum Nachsehen“ u. ä.) bleibt eine stille Notiz, keine Mail ans Team
  if (require('./alarmSparen').klasse({ code: 'plan', notiz: notiz, text: text }, null) === 'still') return;
  try { await require('./studioReply').notifyStudio({ member: { id: memberId }, vorgang: { id: vorgangId }, subject: notiz + ' (WhatsApp-Lena)', text: text }); } catch (e) {}
}
// o: { memberId, vorgangId, input, verified }  → wie planSend: { ok, plan, prog, details?, hinweis?, neu? } | { ok, antwortText } | { ok:false, message }
// A-0519: Plan-Inhalt je Plan-Schlüssel merken (Basis für spätere Änderungen; keine Personendaten). Wirkt nur mit WA_PLAN_AENDERN. Wirft nie.
const PVar = () => require('./planVariation');   // A-0557
async function wunschMerken(r) { try { const AE = require('./waPlanAendern'); if ((AE.anyOn() || PVar().on()) && r && r.schluessel) await AE.merke(r.schluessel, r.w); } catch (e) {} }
async function planIndividuell(o) {
  o = o || {};
  const a = Object.assign({}, o.input || {});
  if (a.beschwerden === true) return planPropose(o);   // Übergabe an Trainer bzw. A-0466 Angebot mit Hinweis, keine Inhalte gespeichert
  const PI = require('./planIndividuell');
  let r = PI.erstellen(a);
  if (!r.ok) { await bump('wa_plan_indiv_nein_' + (r.grund || 'x')); return { ok: false, message: r.text }; }
  // A-0557: erst den Verlauf ansehen – nie zweimal hintereinander derselbe Plan (Planänderung A-0519 ist ein eigener Wunsch)
  const vl = PVar().on() && !o.aendern ? await PVar().verlauf(o.memberId) : null;
  const vText = vl && !vl.gelesen && !vl.liste.length ? PVar().TXT.ungelesen : null;
  // Ohne Sonderwunsch (Geräte-Mix, Ganzkörper/Terminal-Split) gibt es den Plan schon im Katalog → vorhandenen nehmen.
  if (r.katalog) {
    const code = codeFrom(Object.assign({}, a, { minuten: r.w.zeit, art: r.w.art, fokus: r.w.fokus }));   // A-0435: normierte Werte (art fehlt sonst → kein Treffer)
    // A-0435: Split-Wunsch nie still durch einen Ganzkörper-Katalogplan ersetzen (codeFrom fällt bei „Abnehmen" auf 2 Tage zurück)
    const splitPasst = !require('./planVorlieben').on() || r.w.split !== 'ober-unter' || (code && R.lesen(code) && R.lesen(code).a.tage === '4');
    const kat = code && splitPasst && KAT.individuell.find(function (x) { return x.code === code; });
    const katAlt = !!(kat && vl) && PVar().kennt(vl, Object.assign({ prog: kat.prog }, await PVar().inhaltVon(kat.prog)));   // A-0557
    if (kat && !katAlt) { await bump('wa_plan_indiv_katalog'); return { ok: true, plan: kat.name, prog: kat.prog, vorhanden: true, hinweis: vText || undefined, min: r.w.zeit, niveauDe: NIV_KURZ[r.w.niveau] }; }
    // A-0435: mit erfragten Vorlieben gibt es für Kombinationen ohne Katalog-Gegenstück (z. B. Split zum Abnehmen) einen eigenen Plan
    if (!katAlt && !require('./planVorlieben').on()) return { ok: false, message: 'Dazu finde ich keinen passenden Plan – ein Trainer hilft dir gern.' };
    r = PI.erstellen(Object.assign({}, a, { katalogFehlt: true }));
    if (!r.ok) { await bump('wa_plan_indiv_nein_' + (r.grund || 'x')); return { ok: false, message: r.text }; }
  }
  await PK.laden();
  if (vl) {   // A-0557
    const v = PVar().variieren(a, r, vl);
    if (!v.ok) { await bump('wa_plan_variation_keine'); return { ok: true, keineVariation: true, antwortText: PVar().TXT.keine, fest: { text: PVar().TXT.keine } }; }
    if (v.geaendert) await bump('wa_plan_variation');
    r = Object.assign({}, v.r, { hinweis: [v.r.hinweis, v.hinweis || vText].filter(Boolean).join('\n\n') || null });
  }
  const da = PK.nachSchluessel(r.schluessel);
  const details = PI.kurzText(r.vorschau);
  if (da) { await bump('wa_plan_indiv_vorhanden'); await wunschMerken(r); return { ok: true, plan: da.name, prog: da.prog, vorhanden: true, details: details, hinweis: r.hinweis, w: r.w }; }
  const mode = indivMode();
  if (mode === 'trainer') {
    if (!hasStore) return { ok: false, message: 'Das klappt gerade nicht – ein Trainer meldet sich bei dir.' };
    const id = rid();
    const rec = { id: id, memberId: String(o.memberId), vorgangId: o.vorgangId || null, name: r.name, status: 'offen', at: Date.now(), verified: !!o.verified,
      indiv: { schluessel: r.schluessel, name: r.name, ziel: r.w.ziel, niveau: r.w.niveau, min: r.w.zeit, body: r.body, details: details, trainerVorschau: trainerVorschau(r) } };
    await kvSet('tpv:' + id, rec);
    if (PVar().on()) await wunschMerken(r);   // A-0557: sonst kennt der Verlauf später die Übungen nicht
    await teamHinweis(rec.memberId, rec.vorgangId, 'Lena: individueller Plan-Vorschlag (WhatsApp) – bitte prüfen und freigeben. Erst danach lege ich ihn in MyWellness an und frage das Mitglied.\n\n' + PI.vorschauText(r.vorschau) + '\n\nFreigeben/ablehnen: ' + freigabeLink(id), 'Individuellen Plan freigeben');
    await bump('wa_plan_indiv_vorschlag');
    return { ok: true, antwortText: 'Super, ich habe dir einen eigenen Plan gebaut: ' + r.name + '\n\n' + details + (r.hinweis ? '\n\n' + r.hinweis : '') + '\n\nEin Trainer schaut ihn sich kurz an – danach lege ich ihn dir auf Wunsch direkt in deine Technogym-App. Ich melde mich hier.' };
  }
  // direkt: anlegen (Dienst), Trainer bekommt Hinweis zum Nachsehen
  const M = require('./members');
  let erlaubt = true; try { erlaubt = await M.rateLimit('wa-planbau:' + o.memberId, BAU_PER_DAY, 86400); } catch (e) { erlaubt = false; }
  if (!erlaubt) return { ok: false, message: 'Heute habe ich dir schon zwei eigene Pläne gebaut – ein weiterer geht morgen wieder. Einer davon passt nicht? Dann schreib mir, was ich ändern soll.' };
  if (o.vorgangId && process.env.WA_PLAN_WARTEN !== '0') { try { await require('./waAssistant').ownerReply(o.memberId, o.vorgangId, 'Alles klar 👍 Ich baue dir jetzt „' + r.name + '“ aus unseren Übungen' + (o.direkt ? ' und lege ihn dann in deine Technogym-App – das dauert ein bis zwei Minuten.' : ' – das dauert etwa eine Minute.') + ' Ich melde mich gleich.', 'System'); } catch (e) {} }   // A-0445: direkt = eine Zwischenmeldung für Bauen + Eintragen
  const res = await PK.anlegen({ schluessel: r.schluessel, name: r.name, ziel: r.w.ziel, niveau: r.w.niveau, min: r.w.zeit, body: r.body });
  if (!res.ok) {
    await bump('wa_plan_indiv_fehler');
    await teamHinweis(o.memberId, o.vorgangId, 'Lena wollte einen individuellen Plan anlegen, das hat nicht geklappt (' + res.error + '). Mitglied weiß Bescheid („Ein Trainer stellt ihn dir zusammen“). Wunsch:\n\n' + PI.vorschauText(r.vorschau), 'Individueller Plan – bitte übernehmen');
    return { ok: true, antwortText: 'Deinen Plan „' + r.name + '“ konnte ich gerade nicht in unserer Bibliothek anlegen. Ein Trainer stellt ihn dir zeitnah zusammen und legt ihn in deine App – du musst nichts weiter tun.' };
  }
  await bump(res.neu ? 'wa_plan_indiv_neu' : 'wa_plan_indiv_vorhanden');
  if (res.neu) await teamHinweis(o.memberId, o.vorgangId, 'Lena hat einen individuellen Plan erstellt und in MyWellness angelegt (Bibliothek, für Mitglieder sichtbar, jetzt im Fit-Inn-Katalog). Bitte bei Gelegenheit kurz nachsehen – ändern geht direkt in MyWellness.\n\n' + PI.vorschauText(r.vorschau), 'Neuer Lena-Plan zum Nachsehen');
  await wunschMerken(r);
  return { ok: true, plan: res.eintrag.name, prog: res.eintrag.prog, neu: res.neu, details: details, hinweis: r.hinweis, w: r.w };
}
// Variante B: Trainer hat freigegeben → anlegen → Mitglied fragen (Text mit 1./2. – die Antwort läuft über waPlanFlow.route).
async function decideIndiv(rec, by) {
  rec.status = 'freigegeben'; rec.by = by; rec.decidedAt = Date.now();
  await kvSet('tpv:' + rec.id, rec);
  const res = await PK.anlegen(rec.indiv);
  let text;
  if (res.ok) {
    const PF = require('./waPlanFlow');
    text = 'Dein Plan ist von unserem Trainer freigegeben ✅\n\n' + PF.confirmChoice({ name: res.eintrag.name, details: rec.indiv.details }).text;
  } else {
    text = 'Dein Plan „' + rec.name + '“ ist von unserem Trainer freigegeben ✅ Er wird dir zeitnah in deine Technogym-App gelegt – du musst nichts weiter tun.';
    if (rec.vorgangId) { try { await require('./inbox').addNote(rec.memberId, rec.vorgangId, { author: 'Lena', text: 'Freigegebener Plan „' + rec.name + '“ konnte nicht automatisch in MyWellness angelegt werden (' + res.error + ') – bitte manuell anlegen und zuweisen.' }); } catch (e) {} }
  }
  if (!res.ok) text = require('./planHinweis').anhaengen(text);   // A-0504: Trainer legt ihn später ab; bei Erfolg kommt der Hinweis mit der Ja-Bestätigung (assignReply)
  let sent = null;
  if (rec.vorgangId) { try { sent = await require('./studioReply').applyOwnerReply(rec.memberId, rec.vorgangId, text, { author: by, channel: 'whatsapp' }); } catch (e) { sent = null; } }
  await bump('wa_plan_indiv_freigegeben');
  return { ok: true, status: 'freigegeben', angelegt: !!res.ok, zugestellt: sent && sent.ok ? (sent.channel || null) : null };
}

module.exports = {
  KAT, ZIEL_DE, NIV_DE, qrUrl, ltpUrl, findBasis, planSend, anleitung, scrubPlanLinks,
  planLinkGuard, progsIn, qrImageFromText, qrImageOn, assignTimeoutDefault, BLOCK_TEXT,
  assignConfigured, planAssign, assignReply, codeFrom, planPreview, previewText,
  dienstAufruf, bestaetigen, gleicherPlan, refundAssign, assignBudgetMs, planName,   // A-0457
  planPropose, uebergabe, getProposal, decide, freigabeLink, ASSIGN_PER_DAY,
  bekannt, katAlle, indivMode, planIndividuell, decideIndiv, BAU_PER_DAY, BLOCK_TEXT_INDIV, blockText,
};
