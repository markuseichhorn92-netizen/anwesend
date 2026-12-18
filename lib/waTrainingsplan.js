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
 *
 * Protokoll: nur Zähler (opsStat), keine Inhalte, keine Namen.
 */

const { redisPipeline, hasStore } = require('./store');
const R = require('./planRegeln');
const KAT = require('./data/trainingsplaene.json');

const BASE = 'https://mitglieder.fit-inn-trier.de';
const APP_LINK = 'https://angebot.fit-inn-trier.de/app/technogym';
const ZIEL_DE = { muskelaufbau: 'Muskelaufbau', abnehmen: 'Abnehmen', fit: 'Fit & gesund', ruecken: 'Rücken stärken', kraft: 'Reine Kraft', cardio: 'Reines Cardio' };
const NIV_DE = { a: 'Anfänger', f: 'Fortgeschritten', p: 'Profi' };
const FOKUS_DE = { rund: 'Ganzkörper', ober: 'Oberkörper', beine: 'Beine & Po', rumpf: 'Bauch & Rücken' };
const CARDIO_DE = { bike: 'Fahrrad', run: 'Laufband', recline: 'Liegerad', vario: 'Crosstrainer', skillrow: 'Rudergerät', climb: 'Climb', skillup: 'Skill Up' };
const ASSIGN_PER_DAY = 1;
const PROPOSAL_TTL = 14 * 86400;

const PROG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function qrUrl(prog) { return PROG_RE.test(String(prog)) ? (BASE + '/assets/plan-qr/' + prog + '.png') : null; }
function ltpUrl(prog) { return KAT.link.replace('{prog}', prog); }
// A-0428: Plan-Links/QR-Codes nur aus dem Katalog. Erfundene IDs (Modell-Freitext) werden entfernt –
// am 18.12. schickte Lena Christopher zwei ausgedachte „QR-Codes" (b8g3d2c4-…), die es nicht gibt.
const KNOWN_PROGS = new Set(KAT.basis.concat(KAT.individuell).map(function (p) { return String(p.prog).toLowerCase(); }));
const PLAN_LINK_RE = /(?:mitglieder\.fit-inn-trier\.de\/assets\/plan-qr\/|s\.technogym\.com\/t\/ltp\/)([0-9a-z-]+)/gi;
function scrubPlanLinks(text) {
  const t = String(text == null ? '' : text);
  if (!/plan-qr\/|\/t\/ltp\//i.test(t)) return { text: t, removed: 0 };
  let removed = 0;
  const lines = t.split('\n').filter(function (line) {
    let bad = false; PLAN_LINK_RE.lastIndex = 0; let m;
    while ((m = PLAN_LINK_RE.exec(line))) { if (!KNOWN_PROGS.has(m[1].toLowerCase())) bad = true; }
    if (bad) removed++;
    return !bad;
  });
  if (!removed) return { text: t, removed: 0 };
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n\n' + FAKE_LINK_HINWEIS, removed: removed };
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
  const ok = allowed instanceof Set ? allowed : new Set(Array.isArray(allowed) ? allowed.map(function (x) { return String(x).toLowerCase(); }) : []);
  const bad = []; let m; ANY_PLAN_LINK_RE.lastIndex = 0;
  while ((m = ANY_PLAN_LINK_RE.exec(t))) {
    const id = m[1].replace(/\.png$/i, '').toLowerCase();
    if (!(PROG_RE.test(id) && KNOWN_PROGS.has(id) && ok.has(id))) bad.push(id.slice(0, 12));
  }
  if (!bad.length) return { text: t, blocked: false };
  return { text: BLOCK_TEXT, blocked: true, bad: bad.length };
}
// A-0432: QR-Code als BILD (WhatsApp-Medium) statt nur als Link. Nur für Katalog-Pläne.
function qrImageFromText(text) {
  const t = String(text == null ? '' : text); let m;
  const re = /mitglieder\.fit-inn-trier\.de\/assets\/plan-qr\/([0-9a-f-]{36})\.png/gi;
  while ((m = re.exec(t))) {
    const prog = m[1].toLowerCase();
    if (!KNOWN_PROGS.has(prog)) continue;
    const p = KAT.basis.concat(KAT.individuell).find(function (x) { return String(x.prog).toLowerCase() === prog; });
    return { url: qrUrl(prog), prog: prog, caption: 'QR-Code' + (p ? ' für „' + p.name + '"' : '') + ' – in der Technogym-App mit dem QR-Scanner scannen 📲' };
  }
  return null;
}
function qrImageOn() { return process.env.WA_PLAN_QR_BILD !== '0'; }
const FAKE_LINK_HINWEIS = 'Einen ganz eigenen Plan (z. B. mit eigenem Split oder nur bestimmten Übungen) stellt dir ein Trainer zusammen – frag mich einfach nach einem Termin „Trainingsplanung".';
async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }

// ── Stufe 1: fertiger Plan ──
function stufe(min) { const m = Number(min); return m < 38 ? 30 : (m < 53 ? 45 : 60); }
function findBasis(ziel, niveau, minuten) {
  return KAT.basis.find(function (p) { return p.ziel === ziel && p.niveau === niveau && p.min === stufe(minuten); }) || null;
}
function anleitung(name, prog) {
  return [
    'So kommt „' + name + '" in deine Technogym-App:',
    '1. Technogym-App öffnen und anmelden (noch nicht installiert? ' + APP_LINK + ').',
    (qrImageOn() ? '2. In der App den QR-Scanner öffnen und den QR-Code scannen – er kommt gleich hier als Bild (falls nicht: ' + qrUrl(prog) + ').' : '2. In der App den QR-Scanner öffnen und diesen Code scannen: ' + qrUrl(prog)),
    '   Tipp: Code am Computer/Tablet öffnen – oder im Studio am Infoterminal unter „Training" scannen.',
    'Wichtig: Antippen allein lädt den Plan nicht, er kommt nur über den Scanner in der App.',
  ].join('\n');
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
function knownProg(prog) {
  return KAT.basis.some(function (p) { return p.prog === prog; }) || KAT.individuell.some(function (p) { return p.prog === prog; });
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
async function planAssign(o) {
  o = o || {};
  const M = require('./members');
  const prog = String(o.prog || '');
  if (!knownProg(prog)) return { ok: false, error: 'unknown_plan' };
  if (!o.verified) return { ok: false, error: 'not_verified' };
  if (!assignConfigured()) return { ok: false, error: 'not_configured' };
  let allowed = true;
  try { allowed = await M.rateLimit('wa-planassign:' + o.memberId, ASSIGN_PER_DAY, 86400); } catch (e) { allowed = false; }
  if (!allowed) return { ok: false, error: 'rate_limited' };
  let m = null; try { m = await M.getMember(o.memberId); } catch (e) {}
  if (!m) return { ok: false, error: 'no_member' };
  const ctl = new AbortController();
  // Der Webhook läuft auf Vercel höchstens 60 s (vercel.json) – dort bleibt das Zeitlimit knapp darunter.
  // A-0432: In der Lena-Zentrale (kein Vercel) gilt 110 s: Ersetzen dauert mit Anmeldung ~50–60 s; am 18.12. kam
  // die Dienst-Antwort 1 s nach den 48 s → Mitglied bekam „dauert länger“ statt der echten Meldung.
  const timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, Number(process.env.MW_ASSIGN_TIMEOUT_MS) || assignTimeoutDefault());
  const kg = Number(o.gewicht);
  const gewicht = kg >= 30 && kg <= 250 ? kg : null;   // nur ein vom Mitglied genanntes Gewicht, nie ein erfundenes
  try {
    const r = await fetch(process.env.MW_ASSIGN_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.MW_ASSIGN_TOKEN },
      // A-0429: ersetzen:true NUR nach „Ja, ersetzen" des Mitglieds (planFlowStep) – sonst meldet der Dienst has_plan + laufenden Plan.
      body: JSON.stringify(Object.assign({ ml: String(m.id != null ? m.id : o.memberId), vorname: String(m.firstName || ''), nachname: String(m.lastName || ''), geburt: String(m.dateOfBirth || '').slice(0, 10), prog: prog }, gewicht != null ? { gewicht: gewicht } : {}, o.ersetzen === true ? { ersetzen: true } : {})),
    });
    let j = null; try { j = await r.json(); } catch (e) {}
    await bump(j && j.ok ? 'wa_plan_assign_ok' : 'wa_plan_assign_fail');
    if (j && j.ok) return { ok: true };
    await refundAssign(o.memberId);
    const out = { ok: false, error: (j && j.error) ? String(j.error).slice(0, 30) : 'bridge_' + r.status };
    if (out.error === 'has_plan') out.plan = curPlan(j && j.plan);   // A-0429: laufender Plan für die Rückfrage
    return out;
  } catch (e) {
    await bump('wa_plan_assign_fail');
    return { ok: false, error: e && e.name === 'AbortError' ? 'bridge_timeout' : 'bridge_unreachable' };   // Zeitüberschreitung: Tageszähler bleibt (Zuweisung könnte durchgelaufen sein)
  } finally { clearTimeout(timer); }
}
const ASSIGN_TEXT = {
  has_plan: 'Du hast schon einen aktiven Plan – den ersetze ich nicht einfach. Ein Trainer schaut kurz drauf und hinterlegt den neuen zeitnah in deiner App.',
  needs_weight: 'Für die direkte Zuweisung fehlen in deinem Technogym-Konto noch Angaben. Ein Trainer hinterlegt den Plan zeitnah in deiner App.',
  bridge_timeout: 'Das Anlegen dauert länger als gewöhnlich. Schau in ein paar Minuten in deiner Technogym-App unter „Training" nach – ist der Plan dort noch nicht, schreib mir einfach „QR", dann schicke ich dir den Code.',
  rate_limited: 'Heute habe ich dir schon einen Plan zugewiesen – ein weiterer geht morgen wieder.',
  not_verified: 'Direkt zuweisen kann ich nur, wenn deine Nummer bestätigt ist. Ein Trainer hinterlegt ihn dir zeitnah in der App.',
};
// A-0379 (Markus 17.12.): Plan-Link + QR gehören immer dazu – auch wenn die Zuweisung geklappt hat.
function linkBlock(name, prog) {
  const l = ltpUrl(prog), q = qrUrl(prog);
  return 'Plan „' + name + '": ' + l + (q ? '\nQR-Code: ' + q : '') + '\n(In der Technogym-App den QR-Scanner öffnen und den Code scannen – ein reines Antippen des Links lädt den Plan nicht.)';
}
function assignReply(r, prog, name) {
  if (r && r.ok) return 'Dein Plan ist jetzt in deiner Technogym-App unter „Training" ✅ Falls er noch nicht auftaucht (App einmal schließen und neu öffnen): Über diesen Link bzw. QR-Code kommt er in die App.\n\n' + linkBlock(name, prog);
  const e = r && r.error;
  // A-0379: Hauptweg = direkt hinterlegen. Bei Fehler KEIN Link/QR als Lösung, sondern Trainer-Hinweis (Team-Notiz kommt aus planFlowStep).
  if (e === 'bridge_timeout') return 'Plan „' + name + '": ' + ASSIGN_TEXT[e];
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
  if (a.beschwerden === true) {
    await bump('wa_plan_custom_handoff');
    if (o.vorgangId) {
      try { const Inbox = require('./inbox'); await Inbox.addNote(o.memberId, o.vorgangId, { author: 'Lena', text: 'Mitglied möchte einen Trainingsplan und hat Beschwerden/Verletzungen erwähnt – kein Automatik-Plan. Bitte persönlich melden (Termin Trainingsplanung).' }); await Inbox.alertTeam(o.memberId, o.vorgangId, { code: 'plan', notiz: 'Trainingsplan-Wunsch mit Beschwerden' }); } catch (e) {}
    }
    return { ok: true, uebergabe: true, antwortText: 'Danke, dass du das sagst. Bei Beschwerden baue ich keinen Plan automatisch – das macht ein Trainer persönlich mit dir, damit alles passt. Ich gebe es ans Team weiter; buch dir gern direkt einen Termin „Trainingsplanung".' };
  }
  if (!hasStore) return { ok: false, message: 'Das klappt gerade nicht – ein Trainer meldet sich bei dir.' };
  if (a.ziel === 'kraft') { a.ziel = 'muskelaufbau'; a.art = 'kraft'; }
  if (!ZIEL_DE[a.ziel] || a.ziel === 'cardio' || !NIV_DE[a.niveau] || !(Number(a.minuten) >= 20)) return { ok: false, message: 'Mir fehlen noch Ziel, Niveau oder Zeit.' };
  if (a.art !== 'kraft') a.art = 'mix';   // jeder Ziel-Plan mit Cardio, außer ausdrücklich „nur Kraft"
  const code = codeFrom(a);
  const p = code && planPreview(code);
  if (!p) return { ok: false, message: 'Dazu finde ich keinen passenden Plan – ein Trainer hilft dir gern.' };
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
  rec.status = 'freigegeben'; rec.by = by; rec.decidedAt = Date.now();
  await kvSet('tpv:' + rec.id, rec);
  let text = 'Dein Trainingsplan ist von unserem Trainer freigegeben ✅ (' + rec.name + ')';
  let assigned = null;
  if (o.direkt) {
    assigned = await planAssign({ memberId: rec.memberId, prog: rec.prog, verified: rec.verified });
    text += '\n\n' + assignReply(assigned, rec.prog, rec.name);
  } else text += '\n\n' + anleitung(rec.name, rec.prog);
  let sent = null;
  if (rec.vorgangId) {
    try { sent = await require('./studioReply').applyOwnerReply(rec.memberId, rec.vorgangId, text, { author: by, channel: 'whatsapp' }); } catch (e) { sent = null; }
  }
  await bump('wa_plan_custom_approved');
  return { ok: true, status: 'freigegeben', zugestellt: sent && sent.ok ? (sent.channel || null) : null, zugewiesen: assigned ? !!assigned.ok : null };
}

module.exports = {
  KAT, ZIEL_DE, NIV_DE, qrUrl, ltpUrl, findBasis, planSend, anleitung, scrubPlanLinks,
  planLinkGuard, progsIn, qrImageFromText, qrImageOn, assignTimeoutDefault, BLOCK_TEXT,
  assignConfigured, planAssign, assignReply, codeFrom, planPreview, previewText,
  planPropose, getProposal, decide, freigabeLink, ASSIGN_PER_DAY,
};
