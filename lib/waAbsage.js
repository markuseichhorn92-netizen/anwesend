'use strict';
/**
 * A-0728 · Lena sagt Termine auf Wunsch ab (Markus 25.12.2026: „Muss den Termin stornieren“ → Übergabe ans Team).
 * -----------------------------------------------------------------------------
 * Ein Absage-Werkzeug gab es schon (cancel_appointment, DELETE /appointments/booking/{id}). Es fand den Termin nur nicht:
 *   1. Magicline listet je Kunde nur ±2 Wochen (steht so in der Schnittstellen-Beschreibung).
 *   2. Ein Probetraining hängt an einem eigenen Kundensatz, auch wenn es mit derselben Handynummer gebucht wurde.
 * Mit Schalter gelten zusätzlich:
 *   • Suche in Magicline-Liste + Termin-Speicher (mlx:, aus den Magicline-Ereignissen); jeder Treffer aus dem Speicher wird einzeln
 *     in Magicline nachgelesen (Status, Kunde, Zeit).
 *   • Absagbar sind nur eigene Termine und Probetrainings, deren Kundensatz genau diese WhatsApp-Nummer trägt.
 *   • Passt der Wunsch auf mehrere Termine, fragt Lena mit festem Text nach. Nie mehrere auf einmal, nie raten.
 *   • Genau eine Rückfrage mit Datum, Uhrzeit und Art; danach wird alles noch einmal frisch geprüft, abgesagt und nachgelesen.
 * Kurse liefert dieser Magicline-Weg nicht, Lena sagt sie also nie ab.
 *
 * Schalter WA_ABSAGE: 0 = aus (Standard, alles wie bisher) · markus = nur Nummern aus WA_ABSAGE_NUR · 1 = alle. Nur WhatsApp.
 * WA_ABSAGE_MIN_STUNDEN (Standard 0): so viele Stunden vor Beginn sagt Lena nicht mehr selbst ab.
 * Keine Namen, Nummern oder Texte im Log.
 */
const Phone = require('./phone');
const U = require('./finn/util');

const LABEL = 'der Terminabsage';
const TAGE = 120, MAX_PROBE = 40, MAX_WAHL = 10;
const WT = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
const MON = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const ARTEN = [/probe\s?training/i, /trainingsplan/i, /in\s?body|check-?\s?up|körperanalyse/i, /bio\s?circuit/i, /stoffwechsel/i, /einführung/i, /personal\s?training/i];

function stufe() { const s = String(process.env.WA_ABSAGE || '0').trim().toLowerCase(); return s === '1' ? 'alle' : (s === 'markus' ? 'nur' : 'aus'); }
function on(ctx) {
  const st = stufe();
  if (st === 'aus' || !ctx || ctx.channel !== 'whatsapp' || ctx.readOnly) return false;
  if (!ctx.actor || (ctx.actor.kind !== 'member' && ctx.actor.kind !== 'lead')) return false;
  const p = Phone.canon(ctx.phone); if (!p) return false;
  return st === 'alle' || String(process.env.WA_ABSAGE_NUR || '').split(',').map((x) => Phone.canon(x)).filter(Boolean).indexOf(p) >= 0;
}
function ctxFuer(o) { return { actor: { kind: 'member', id: String(o.memberId) }, channel: 'whatsapp', securityScope: 'member', phone: o.phone || null, vorgangId: o.vorgangId != null ? String(o.vorgangId) : null, agent: 'appointment' }; }

// ── Wunsch erkennen (fester Weg zum Termin-Bereich, nicht zu Plan/Werten/Shop) ──
const ABSAGEN = /\babsagen?\b|\babzusagen\b|\bstorn(?:o|ieren?|iere)\b|\bcanceln?\b|\bsag\w*\b[^.!?\n]{0,60}\bab\b(?=\s*(?:[.!?,]|$|bitte|und\b|weil|da\b))/i;
const TERMIN = /\btermine?n?s?\b|probe\s?training|trainingsplanung|in\s?body|check-?\s?up|bio\s?circuit|stoffwechsel|einweisung|einführung|beratung/i;
const ANDERES = /vertrag|mitgliedschaft|abo\b|modul|bestell|kündig|pause|beitrag|lieferung|kurs/i;
function wunsch(text) { const t = String(text || ''); return t.length <= 400 && ABSAGEN.test(t) && TERMIN.test(t) && !ANDERES.test(t); }

// ── Welcher Termin ist gemeint? ──
function teile(iso) {
  const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(U.parseTime(iso)).forEach((x) => { p[x.type] = x.value; });
  const y = +p.year, m = +p.month, d = +p.day;
  return { y, m, d, wt: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), min: +p.hour * 60 + +p.minute };
}
function merkmale(text, jetzt) {
  let t = ' ' + String(text || '').toLowerCase() + ' ';
  const f = { tage: [], wt: [], zeiten: [], arten: [] };
  t = t.replace(/(\d{1,2})[:.](\d{2})\s*uhr|(\d{1,2}):(\d{2})|(\d{1,2})\s*uhr(?:\s*(\d{2}))?/g, (m, a, b, c, d, e, g) => { f.zeiten.push(+(a || c || e) * 60 + +(b || d || g || 0)); return ' '; });
  t = t.replace(new RegExp('([0-3]?\\d)\\.?\\s*(' + MON.join('|') + ')', 'g'), (m, d, mo) => { f.tage.push({ d: +d, m: MON.indexOf(mo) + 1 }); return ' '; });
  t = t.replace(/(^|[^\d.])([0-3]?\d)\.\s?([01]?\d)(?!\d)\.?/g, (m, v, d, mo) => { if (+mo >= 1 && +mo <= 12) f.tage.push({ d: +d, m: +mo }); return ' '; });
  t = t.replace(/(^|[^\d.])([0-3]?\d)\.(?!\d)/g, (m, v, d) => { if (+d >= 1 && +d <= 31) f.tage.push({ d: +d }); return ' '; });
  const rel = /übermorgen/.test(t) ? 2 : (/\bmorgen\b/.test(t) ? 1 : (/\bheute\b/.test(t) ? 0 : null));
  if (rel != null) { const h = teile(new Date(jetzt || Date.now()).toISOString()); const x = new Date(Date.UTC(h.y, h.m - 1, h.d + rel)); f.tage.push({ d: x.getUTCDate(), m: x.getUTCMonth() + 1 }); }
  WT.forEach((w, i) => { if (new RegExp('\\b(?:' + w + 's?|' + w.slice(0, 2) + '\\.?(?=\\s*\\d))').test(String(text || '').toLowerCase())) f.wt.push(i); });
  ARTEN.forEach((re, i) => { if (re.test(t)) f.arten.push(i); });
  return f;
}
const leer = (f) => !f.tage.length && !f.wt.length && !f.zeiten.length && !f.arten.length;
function passt(f, a) {
  const z = teile(a.start);
  if (f.tage.length && !f.tage.some((x) => x.d === z.d && (!x.m || x.m === z.m))) return false;
  if (f.wt.length && f.wt.indexOf(z.wt) < 0) return false;
  if (f.zeiten.length && !f.zeiten.some((m) => m === z.min || (m < 720 && m + 720 === z.min))) return false;   // „um 3 Uhr“ = 15 Uhr
  if (f.arten.length && !f.arten.some((i) => ARTEN[i].test(a.title))) return false;
  return true;
}
/** Termine, auf die der Wunsch passt. Nennt die Nachricht nichts Bestimmtes, zählt, was Lena zuletzt EINZELN genannt hat. */
function gemeint(text, davor, list, jetzt) {
  const f = merkmale(text, jetzt);
  if (!leer(f)) return list.filter((a) => passt(f, a));
  if (list.length > 1 && davor && !wunsch(text)) {
    const n = list.filter((a) => { const z = teile(a.start), g = merkmale(davor, jetzt); return g.tage.some((x) => x.d === z.d && x.m === z.m) && g.zeiten.indexOf(z.min) >= 0; });
    if (n.length === 1) return n;
  }
  return list;
}

// ── Lesen ──
function traegtNummer(m, phone) { const p = Phone.canon(phone); return !!(p && m && [m.phonePrivateMobile, m.phonePrivate, m.phoneBusinessMobile, m.phoneBusiness].some((x) => x && Phone.canon(x) === p)); }
const istProbe = (a) => /probe\s?training/i.test(String(a.title || '')) || /trial/i.test(String(a.category || ''));
async function parallel(list, n, fn) { const out = new Array(list.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; try { out[k] = await fn(list[k]); } catch (e) { out[k] = null; } } })); return out.filter(Boolean); }

/** Alle künftigen Termine, die diese Person absagen darf. → Magicline-Format, data = [{ bookingId, title, start, end, status, name? }] */
async function kandidaten(ctx) {
  const ML = require('./finn/magicline'), B = require('./mlBooking'), ME = require('./mlEvents'), M = require('./members');
  const jetzt = Date.now(), kommt = (a) => a && a.start && U.parseTime(a.start).getTime() > jetzt;
  const id = ctx.actor.kind === 'member' ? String(ctx.actor.id) : null;
  let list = [];
  if (id) { const r = await ML.appointments.mine(id); if (!r.ok) return r; list = r.data.filter(kommt); }
  let feed = [];
  try { feed = (await ME.listAppointmentsSpan(U.todayYMD(), TAGE)).filter((a) => kommt(a) && !B.isCancelled(a) && a.customerId); } catch (e) {}
  const da = new Set(list.map((a) => String(a.bookingId)));
  const frisch = async (a) => { const d = await B.bookingDetail(a.bookingId); return d.ok && !B.isCancelled(d.data) && kommt(d.data) && String(d.data.customerId) === String(a.customerId) ? { bookingId: d.data.bookingId, title: d.data.title || 'Termin', start: d.data.start, end: d.data.end, status: d.data.bookingStatus } : null; };
  const eigene = await parallel(feed.filter((a) => id && String(a.customerId) === id && !da.has(String(a.bookingId))), 4, frisch);
  const probe = await parallel(feed.filter((a) => istProbe(a) && String(a.customerId) !== id).slice(0, MAX_PROBE), 4, async (a) => {
    const m = await M.getMember(a.customerId); if (!traegtNummer(m, ctx.phone)) return null;
    const x = await frisch(a); return x ? Object.assign(x, { name: String(m.firstName || '').trim().split(/\s+/)[0].slice(0, 30) || undefined }) : null;
  });
  list = list.concat(eigene, probe).sort((a, b) => U.parseTime(a.start) - U.parseTime(b.start));
  return ML.ok(list, 'APPOINTMENTS_READ');
}

// ── Texte (fest, nie vom Modell) ──
const was = (a) => (a.title || 'Termin') + (a.name ? ' (' + a.name + ')' : '') + ' am ' + U.fmtDT(a.start);
const PREFIX = 'Termin absagen: ';
const vorschau = (a) => PREFIX + was(a);
const frage = (a) => 'Soll ich diesen Termin absagen?\n\n' + was(a);
const KNOEPFE = ['Ja, absagen', 'Nein, behalten'];
function knopf(a) { const z = teile(a.start), p = (n) => String(n).padStart(2, '0'); return WT[z.wt].slice(0, 1).toUpperCase() + WT[z.wt].slice(1, 2) + ' ' + p(z.d) + '.' + p(z.m) + '. ' + p(Math.floor(z.min / 60)) + ':' + p(z.min % 60) + ' Uhr'; }
/** Nachfrage bei mehreren Terminen; null, wenn die Knöpfe nicht eindeutig wären. */
function auswahl(list, keinTreffer) {
  const l = list.slice(0, MAX_WAHL), k = l.map(knopf);
  if (!l.length || new Set(k).size !== k.length) return null;
  return { text: (keinTreffer ? 'Zu dieser Angabe finde ich keinen Termin. Diese sehe ich:' : 'Welchen Termin soll ich absagen?') + '\n\n' + l.map((a) => '• ' + was(a)).join('\n') + (keinTreffer ? '\n\nSoll ich davon einen absagen?' : ''), choices: k.length > 1 ? k.map((x) => ({ label: x })) : [{ label: k[0] }, { label: 'Nein, danke' }] };
}
function ergebnis(c) {
  const t = String(c.preview || '').replace(PREFIX, '');
  if (c.ok) return 'Erledigt ✓ Abgesagt ist: ' + t + '.' + (c.validated && c.validated.ok ? '' : '\nMagicline hat die Absage angenommen, nur nachsehen konnte ich gerade nicht.') + '\n\nMöchtest du einen neuen Termin? Dann schreib mir einfach, wann es dir passt.';
  if (c.error === 'schon_abgesagt') return 'Dieser Termin ist schon abgesagt: ' + t + '. Du musst nichts mehr tun.';
  if (c.error === 'zu_spaet') return 'So kurz vorher kann ich den Termin nicht mehr selbst absagen: ' + t + '. Ruf bitte kurz im Studio an: 0651 308524.';
  if (c.error === 'confirm_expired' || c.error === 'confirm_mismatch') return 'Die Rückfrage ist abgelaufen, ich habe nichts abgesagt. Schreib mir einfach noch einmal, welchen Termin du absagen möchtest.';
  return 'Das hat gerade nicht geklappt. Ich konnte die Absage nicht bestätigen: ' + t + '. Versuch es bitte gleich noch einmal oder ruf kurz im Studio an: 0651 308524.';
}
const BEHALTEN = 'Alles klar, ich habe nichts abgesagt. Dein Termin bleibt bestehen.';
const KEINER = 'Es ist kein künftiger Termin zu finden, auch kein Probetraining auf diese Nummer. Einzelne Termine können fehlen, sag also nie „du hast keinen Termin“, sondern dass du ihn nicht findest. Übergib dann mit handoff_to_team.';
const REGEL = 'TERMIN ABSAGEN: Das machst du hier selbst. Rufe list_appointments auf (zeigt alle künftigen Termine, auch ein Probetraining, das auf diese Handynummer gebucht ist) und danach sofort cancel_appointment. Das System fragt mit Ja/Nein nach und fragt bei mehreren Terminen selbst, welcher gemeint ist. Stell diese Fragen nicht selbst. Immer nur ein Termin auf einmal. '
  + 'Übergib eine Absage nur dann ans Team, wenn kein Termin zu finden ist oder das Werkzeug einen Fehler meldet. Kurse siehst du hier nicht, die sagt das Team ab. Bleib bei der Absage: Greif keine andere offene Frage aus dem Verlauf auf und schick keinen Link dazu.';

// ── Werkzeug (lib/finn/tools: cancel_appointment) ──
async function aufloesen(ctx, a) {
  const ML = require('./finn/magicline');
  const r = await kandidaten(ctx); if (!r.ok) return r;
  if (!r.data.length) { const e = ML.fail('no_appointments', { status: 404 }); e.detail = KEINER; return e; }
  const g = gemeint(ctx.userText, ctx.letzteAntwort, r.data);
  if (g.length !== 1) { const e = ML.fail('ambiguous', { status: 409 }); e.auswahl = auswahl(g.length ? g : r.data, !g.length); e.detail = 'Nicht eindeutig, welcher Termin gemeint ist. Übergib mit handoff_to_team.'; return e; }
  const h = g[0];
  return { args: Object.assign({}, a, { bookingId: String(h.bookingId), title: h.title + (h.name ? ' (' + h.name + ')' : ''), start: h.start }) };
}
/** Frisch aus Magicline: gehört der Termin dieser Person, steht er noch, ist er noch absagbar? */
async function pruefen(ctx, bookingId) {
  const B = require('./mlBooking'), M = require('./members');
  const d = await B.bookingDetail(bookingId);
  if (!d.ok) return { error: d.status === 404 ? 'not_your_booking' : 'verify_failed', status: d.status };
  const x = d.data;
  let mein = ctx.actor.kind === 'member' && x.customerId != null && String(x.customerId) === String(ctx.actor.id);
  if (!mein && istProbe(x) && x.customerId) { try { mein = traegtNummer(await M.getMember(x.customerId), ctx.phone); } catch (e) { return { error: 'verify_failed', status: 0 }; } }
  if (!mein) return { error: 'not_your_booking', status: 404 };
  if (B.isCancelled(x)) return { error: 'schon_abgesagt', status: 409 };
  const vor = Math.max(0, Number(process.env.WA_ABSAGE_MIN_STUNDEN) || 0) * 3600000, s = U.parseTime(x.start).getTime();
  if (!(s - Date.now() > vor)) return { error: 'zu_spaet', status: 409 };
  return { ok: true, data: x };
}
async function absagen(ctx, bookingId) {
  const ML = require('./finn/magicline'), KV = require('./finn/kv'), B = require('./mlBooking'), M = require('./members'), scope = 'APPOINTMENTS_WRITE';
  const p = await pruefen(ctx, bookingId); if (!p.ok) return ML.fail(p.error, { status: p.status }, scope);
  // A-0717: Merker VOR der Absage, damit der Bestätigungsdienst nicht zusätzlich zu Lenas Antwort schreibt. Klappt es nicht
  // sicher, kommt er wieder weg: Dann meldet der Dienst eine doch erfolgte Absage.
  const k = 'sn:quelle:' + String(bookingId);
  await KV.set(k, 'lena', 86400);
  let r; try { r = await M.ml('DELETE', '/appointments/booking/' + encodeURIComponent(bookingId)); } catch (e) { r = { status: 0 }; }
  const gut = r && r.status >= 200 && r.status < 300;
  const n = await B.bookingDetail(bookingId), weg = n.ok ? B.isCancelled(n.data) : (gut && n.status === 404);
  if (weg || (gut && !n.ok)) return Object.assign(ML.ok({ cancelled: true, geprueft: !!weg }, scope));
  await KV.del(k);
  return ML.fail(gut ? 'nicht_bestaetigt' : null, r || { status: 0 }, scope);
}

// ── Fester Ablauf ohne Sprachmodell (lib/finn/orchestrator) ──
// Verneintes („nicht absagen“), Verschieben, Vergangenes und allgemeine Fragen („Wie/Kann man … absagen?“) bleiben beim Modell.
const UNKLAR = /\b(?:nicht|kein\w*|statt|verschieb\w*|verleg\w*|umbuch\w*|ohne|falls|wenn|ob)\b|\b(?:wie|bis wann|kann man|muss man|darf man|kostet)\b/i;
const FRAGT = /\b(?:soll|möchtest|willst|darf|wirklich|sicher)\b[^?]{0,160}\b(?:absag|stornier|ab\s?zu\s?sag|cancel)\w*[^?]{0,40}\?/i;
/**
 * wie: 'wunsch' = klarer Absagewunsch · 'wahl' = Antwort auf Lenas Auswahl · 'modell' = das Modell hat selbst gefragt (davor = sein Text).
 * → { confirm } | { auswahl } | { keiner: true } | null (nicht zuständig oder Magicline-Fehler: weiter wie bisher)
 */
async function direkt(ctx, message, davor, wie) {
  if (!on(ctx) || (wie === 'wunsch' && (!wunsch(message) || UNKLAR.test(message))) || (wie === 'modell' && !FRAGT.test(davor))) return null;
  if (wie === 'wahl' && leer(merkmale(message)) && !/\b(?:alle|beide)\b/i.test(message)) return null;
  ctx.agent = ctx.actor.kind === 'lead' ? 'lead' : 'appointment'; ctx.userText = message; ctx.letzteAntwort = davor || '';
  const res = await require('./finn/tools').execute(ctx, 'cancel_appointment', { bookingId: '0' }, {});
  if (res.auswahl) return { auswahl: /\b(?:alle|beide)\b/i.test(message) ? Object.assign({}, res.auswahl, { text: 'Ich sage immer nur einen Termin auf einmal ab, den nächsten danach gern auch.\n\n' + res.auswahl.text }) : res.auswahl };
  if (res.error === 'no_appointments' && wie !== 'modell') return { keiner: true };
  if (!res.needsConfirm) return null;
  const p = await require('./finn/confirm').propose(ctx, res.tool, res.args, res.preview, res.risk);
  return p.ok ? { confirm: { id: p.id, preview: p.preview, risk: p.risk, tool: p.tool, expiresAt: p.expiresAt, frage: frage(res.args), knoepfe: KNOEPFE } } : null;
}
const NICHT_GEFUNDEN = 'Ich finde auf deiner Nummer keinen künftigen Termin und habe deshalb nichts abgesagt. Das heißt nicht sicher, dass es keinen gibt. Ich habe deinen Wunsch ans Team weitergegeben, jemand meldet sich hier bei dir.';

/** Aktions-Agent (lib/waAgent): dieselbe Rückfrage statt direkter Absage. → { handled, absage, text, buttons? } | null */
async function ausAgent(o) {
  const ctx = ctxFuer(o); ctx.userText = o.question; ctx.letzteAntwort = letzte(o.history);
  const res = await require('./finn/tools').execute(ctx, 'cancel_appointment', { bookingId: String((o.input && o.input.bookingId) || '0') }, {});
  const mitKnoepfen = (text, opts) => ({ handled: true, absage: true, fest: 'termin', text: text + '\n\n' + opts.map((x, i) => (i + 1) + ') ' + x.title).join('\n'), buttons: { body: text, options: opts } });
  if (res.auswahl) return mitKnoepfen(res.auswahl.text, res.auswahl.choices.map((c, i) => ({ id: 'opt_' + (i + 1), title: c.label })));
  if (!res.needsConfirm) return null;
  const p = await require('./finn/confirm').propose(ctx, res.tool, res.args, res.preview, res.risk); if (!p.ok) return null;
  await require('./finn/memory').set('whatsapp', 'wa:' + (o.vorgangId != null ? o.vorgangId : o.memberId), { agent: 'appointment', pending: p.id });
  return mitKnoepfen(frage(res.args), [{ id: 'finn:ok:' + p.id, title: KNOEPFE[0] }, { id: 'finn:no:' + p.id, title: KNOEPFE[1] }]);
}
function letzte(h) { const l = (Array.isArray(h) ? h : []).filter((x) => x && x.role === 'assistant' && x.text); return l.length ? String(l[l.length - 1].text) : ''; }

module.exports = { on, stufe, ctxFuer, wunsch, gemeint, merkmale, kandidaten, aufloesen, pruefen, absagen, direkt, NICHT_GEFUNDEN, ausAgent, auswahl, letzte, vorschau, frage, ergebnis, LABEL, KNOEPFE, BEHALTEN, KEINER, REGEL };
