'use strict';

/**
 * Stoffwechselanalyse: Vorbereitung + uVida-App per WhatsApp (A-0481).
 * -----------------------------------------------------------------------------
 * Markus 19.12.2026: „Wenn jemand eine Stoffwechselanalyse bucht, schau bitte, dass der auch über WhatsApp die Infos aus dem
 * Hilfe-Center zugeschickt bekommt. Auch den Download-Link zur App, dass er sich dort registriert und schon mal auf die
 * Analyse vorbereitet wird.“
 *
 * Woher die Buchung kommt:
 *   • Magicline/Online/Theke → Buchungs-Prüfer (buchungsbestaetigung/pruefen.py, Timer) erkennt die Terminart
 *     („Beratung Stoffwechsel-Coaching“ u. ä.), schickt die genehmigte Bestätigungs-Vorlage und meldet die Buchung
 *     signiert an POST /intern/stoffwechsel (api/stoffwechsel-intern.js) → buchung().
 *   • Buchung im WhatsApp-Chat (Werkzeug book_appointment) → nachChatBuchung() – Fenster offen, Paket sofort.
 * Außerhalb des 24-h-Fensters darf nur eine Vorlage raus. Das Infopaket kommt dann, sobald der Kunde antwortet
 * (Antwort auf die Bestätigung, Knopf der späteren eigenen Vorlage oder Stichwort „Stoffwechsel“).
 * Vortag: Erinnerungs-Vorlage (pruefen.py) → erinnert() → auf die Antwort folgt die Checkliste.
 *
 * Alle Texte und Links sind FEST (Hilfe-Center-Artikel „Stoffwechselanalyse / Coaching“, Stand 19.12.2026) – nie vom
 * Modell formuliert oder abgetippt. Knöpfe: „Frage Vorbereitung“, „Termin verschieben“ (+ „☰ Menü“, wenn das Menü für die
 * Nummer an ist). „Termin verschieben“ geht als Termin-Wunsch an Lenas normalen Termin-Weg.
 *
 * Ablage (KV): sw:<Nummer> { bid, at, vorname, art, status: offen|gesendet, gesendetAt, erinnert, checkliste, quelle } bis Termin + 2 Tage.
 * Schalter: WA_STOFFWECHSEL = 0 (aus, Standard) | markus (nur Nummern aus WA_STOFFWECHSEL_NUR) | 1 (alle). Wirft nie.
 */

const KV = require('./finn/kv');

const VERSION = 'wa-stoffwechsel-2026-12';
const K = { st: (d) => 'sw:' + d };
const NACH_TERMIN_TTL = 2 * 86400;
const ANTWORT_FRIST_MS = 72 * 3600 * 1000;   // so lange gilt eine Antwort als „Antwort auf die Vorlage“

const LINKS = Object.freeze({
  artikel: 'https://hilfe.fit-inn-trier.de/artikel/stoffwechselanalyse-coaching',
  uvida: 'https://my.uvida.app/#/register/ceef9ed1-f553-4a30-b0e4-ef2c50eceb7d',
});

const KNOEPFE = Object.freeze({
  frage: { id: 'sw:frage', title: 'Frage Vorbereitung' },
  verschieben: { id: 'sw:verschieben', title: 'Termin verschieben' },
});

const VORBEREITUNG = [
  'mind. 2 Stunden vorher nichts essen',
  'keine süßen Getränke und kein Koffein – Wasser ist erlaubt',
  'ausgeruht kommen, kein intensives Training direkt davor',
];

const TXT = {
  info: 'Hi{name}, schön, dass du deine Stoffwechselanalyse gebucht hast! 🙌 Dein Termin{termin} im Fit-Inn Trier, Auf Hirtenberg 8.\n\n'
    + '*So bereitest du dich vor:*\n' + VORBEREITUNG.map((x) => '• ' + x).join('\n') + '\n\n'
    + '*Wichtig: uVida-App*\nDamit wir die Analyse durchführen können, registriere dich bitte vorher in der uVida-App. '
    + 'Über diesen Link registrierst du dich und lädst die App:\n' + LINKS.uvida + '\n\n'
    + 'Alle Infos zum Nachlesen: ' + LINKS.artikel,
  checkliste: 'Hi{name}, deine Stoffwechselanalyse ist{termin}. Kurze Checkliste:\n\n'
    + VORBEREITUNG.map((x) => '☐ ' + x).join('\n') + '\n☐ in der uVida-App registriert? Falls noch nicht: ' + LINKS.uvida + '\n\n'
    + 'Alle Infos: ' + LINKS.artikel,
  frage: 'Klar, frag einfach! 🙂 Schreib mir deine Frage zur Vorbereitung oder zur uVida-App – ich antworte dir direkt.',
  keineBuchung: 'Hier die wichtigsten Infos zur Stoffwechselanalyse:\n\n' + VORBEREITUNG.map((x) => '• ' + x).join('\n')
    + '\n\nVorher bitte in der uVida-App registrieren: ' + LINKS.uvida + '\n\nAlle Infos: ' + LINKS.artikel,
};

const RX = {
  art: /stoffwechsel|uvida|atemgas/i,
  stichwort: /^(stoffwechsel|stoffwechselanalyse|stoffwechsel ?vorbereitung|vorbereitung|checkliste|uvida|uvida ?app)$/,
  danke: /^(danke|danke dir|dankeschön|danke schön|vielen dank|ok|okay|super|top|perfekt|alles klar|gut|passt|prima|klasse|👍|🙏|😊|🙂|ja|jo|cool)( (danke|dir|euch|schön|super|👍|🙏|😊|🙂))*$/u,
};

function stufe() { const s = String(process.env.WA_STOFFWECHSEL || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function digits(p) { let d = String(p == null ? '' : p).replace(/[^\d]/g, ''); if (d.indexOf('00') === 0) d = d.slice(2); if (d.indexOf('0') === 0) d = '49' + d.slice(1); return d; }
function nurListe() { return String(process.env.WA_STOFFWECHSEL_NUR || '').split(/[,;\s]+/).map(digits).filter((x) => x.length >= 8); }
function on() { return stufe() !== 'aus'; }
/** Für diese Nummer an? */
function fuer(phone) {
  const s = stufe();
  if (s === 'alle') return !!digits(phone);
  if (s !== 'nur') return false;
  return nurListe().indexOf(digits(phone)) >= 0;
}
function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}\p{Extended_Pictographic} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
function log(o) { try { console.log('[stoffwechsel] ' + JSON.stringify(o)); } catch (e) {} }
/** Ist diese Terminart eine Stoffwechselanalyse/-Coaching? (nur am Titel, nie an der Kategorie allein) */
function istStoffwechsel(titel) { return RX.art.test(String(titel || '')); }
function vorname(n) { const v = String(n || '').trim().split(/\s+/)[0] || ''; return /^[\p{L}][\p{L}'-]{0,29}$/u.test(v) ? v : ''; }

const TAGE = { Mon: 'Mo', Tue: 'Di', Wed: 'Mi', Thu: 'Do', Fri: 'Fr', Sat: 'Sa', Sun: 'So' };
/** ms → { tag: 'Sa', datum: '20.12.', uhr: '17:00' } in Berliner Zeit */
function teile(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
  return { tag: TAGE[p.weekday] || '', datum: p.day + '.' + p.month + '.', uhr: p.hour + ':' + p.minute };
}
/** ms → „ am Sa, 20.12. um 17:00 Uhr“ (Berlin), leer ohne Zeit */
function terminText(ms) {
  if (!ms || !isFinite(ms)) return '';
  const t = teile(ms);
  return ' am ' + t.tag + ', ' + t.datum + ' um ' + t.uhr + ' Uhr';
}

function knoepfe(phone) {
  const o = [KNOEPFE.frage, KNOEPFE.verschieben];
  try { const M = require('./lenaMenue'); if (M.fuer(phone)) o.push(M.KNOPF); } catch (e) {}
  return o;
}
function name(st) { return st && st.vorname ? ' ' + st.vorname : ''; }
function infoReply(st, phone) { return { body: TXT.info.replace('{name}', name(st)).replace('{termin}', st && st.at ? terminText(st.at) : ' ist eingetragen'), options: knoepfe(phone) }; }
function checkReply(st, phone) {
  const wann = st && st.at ? ' morgen um ' + teile(st.at).uhr + ' Uhr' : ' bald';
  return { body: TXT.checkliste.replace('{name}', name(st)).replace('{termin}', wann), options: knoepfe(phone) };
}

async function load(d) { return (await KV.getJSON(K.st(d)).catch(() => null)) || null; }
async function store(d, st) {
  const ttl = Math.max(86400, Math.round(((Number(st.at) || Date.now()) - Date.now()) / 1000) + NACH_TERMIN_TTL);
  st.v = VERSION;
  await KV.set(K.st(d), st, ttl).catch(() => {});
}

/**
 * Neue Buchung merken (und im offenen 24-h-Fenster sofort das Paket schicken).
 * h: { phone, vorname, at (ms), bid, titel, quelle, fensterOffen, send (Testhaken), trocken } → { ok, status | grund }
 */
async function buchung(h) {
  h = h || {};
  const d = digits(h.phone);
  if (!d) return { ok: false, grund: 'keine_nummer' };
  if (!fuer(d)) return { ok: false, grund: 'aus' };
  if (h.titel && !istStoffwechsel(h.titel)) return { ok: false, grund: 'andere_terminart' };
  const alt = await load(d);
  if (alt && h.bid && String(alt.bid) === String(h.bid) && alt.status === 'gesendet') return { ok: true, status: 'schon_gesendet' };
  const st = { bid: h.bid != null ? String(h.bid) : '', at: Number(h.at) || null, vorname: vorname(h.vorname), art: String(h.titel || '').slice(0, 60),
    quelle: String(h.quelle || 'magicline').slice(0, 20), status: 'offen', gemeldet: Date.now() };
  let reply = null;
  if (h.fensterOffen) {
    reply = infoReply(st, d);
    const ok = await senden(d, reply, h);
    st.status = ok ? 'gesendet' : 'offen'; if (ok) st.gesendetAt = Date.now();
  }
  await store(d, st);
  log({ ev: 'buchung', quelle: st.quelle, status: st.status });
  return h.trocken ? { ok: true, status: st.status, reply: reply || infoReply(st, d) } : { ok: true, status: st.status };
}

/** Vortags-Erinnerung (Vorlage) ist raus → auf die nächste Antwort folgt die Checkliste. */
async function erinnert(h) {
  h = h || {};
  const d = digits(h.phone);
  if (!d) return { ok: false, grund: 'keine_nummer' };
  if (!fuer(d)) return { ok: false, grund: 'aus' };
  const st = (await load(d)) || { bid: String(h.bid || ''), at: Number(h.at) || null, vorname: vorname(h.vorname), status: 'offen', gemeldet: 0 };
  st.erinnert = Date.now(); st.checkliste = false;
  if (h.fensterOffen) { const ok = await senden(d, checkReply(st, d), h); if (ok) st.checkliste = true; }
  await store(d, st);
  return h.trocken ? { ok: true, status: st.checkliste ? 'checkliste_gesendet' : 'wartet', reply: checkReply(st, d) } : { ok: true, status: st.checkliste ? 'checkliste_gesendet' : 'wartet' };
}

/** Buchung im WhatsApp-Chat (Fenster offen): Paket direkt nach Lenas Bestätigung. */
async function nachChatBuchung(ctx, a, r) {
  try {
    if (!ctx || ctx.channel !== 'whatsapp' || !ctx.phone || !a || !istStoffwechsel(a.title)) return null;
    if (!r || r.ok === false) return null;
    return await buchung({ phone: ctx.phone, vorname: ctx.firstName || '', at: Date.parse(a.start) || null, titel: a.title, quelle: 'whatsapp', fensterOffen: true });
  } catch (e) { return null; }
}

function verschiebenSatz(st) { return 'Ich möchte meinen Termin zur Stoffwechselanalyse' + (st && st.at ? terminText(st.at) : '') + ' verschieben.'; }

/**
 * Eingehende Nachricht. → { handled:true, reply } | { handled:false, vorab?: reply, question?: Text für Lenas normalen Weg }
 */
async function turn(o) {
  o = o || {};
  if (!on()) return { handled: false };
  const d = digits(o.phone); if (!d || !fuer(d)) return { handled: false };
  const payload = String(o.payload || '');
  const t = norm(o.text);
  try {
    const st = await load(d);
    if (payload === KNOEPFE.frage.id) return { handled: true, reply: { body: TXT.frage } };
    if (payload === KNOEPFE.verschieben.id) return { handled: false, question: verschiebenSatz(st) };
    // Knöpfe der eigenen Vorlagen (Entwurf fi_stoffwechsel_v1 / fi_stoffwechsel_24h_v1: 1 „Infos & App-Link“, 2 „Termin verschieben“) bzw. Stichwort
    const tp = /^fi_stoffwechsel(?:_24h)?_v\d+_([12])$/.exec(payload);
    if (tp && tp[1] === '2') return { handled: false, question: verschiebenSatz(st) };
    if ((tp && tp[1] === '1') || payload === 'sw:paket' || (!payload && RX.stichwort.test(t))) {
      if (!st) return { handled: true, reply: { body: TXT.keineBuchung, options: knoepfe(d) } };
      const erinnerungOffen = !!(st.erinnert && !st.checkliste);
      const r = erinnerungOffen ? checkReply(st, d) : infoReply(st, d);
      await markieren(d, st, erinnerungOffen);
      return { handled: true, reply: r };
    }
    if (!st) return { handled: false };
    // Erste Antwort nach der Vorlage (Bestätigung bzw. Erinnerung): Paket/Checkliste kommt jetzt.
    const now = Date.now();
    const infoFaellig = st.status === 'offen' && now - Number(st.gemeldet || 0) < ANTWORT_FRIST_MS;
    const checkFaellig = !!(st.erinnert && !st.checkliste && now - Number(st.erinnert) < ANTWORT_FRIST_MS);
    if (!infoFaellig && !checkFaellig) return { handled: false };
    const r = checkFaellig ? checkReply(st, d) : infoReply(st, d);
    await markieren(d, st, checkFaellig);
    // Nur „Danke/OK“ → damit ist alles beantwortet. Sonst: Paket vorab, die eigentliche Nachricht beantwortet Lena normal.
    if (!payload && RX.danke.test(t)) return { handled: true, reply: r };
    return { handled: false, vorab: r };
  } catch (e) { log({ ev: 'fehler', m: String(e && e.message).slice(0, 80) }); return { handled: false }; }
}

async function markieren(d, st, checkliste) {
  if (checkliste) st.checkliste = true; else { st.status = 'gesendet'; st.gesendetAt = Date.now(); }
  await store(d, st);
}

/** Antwort schicken (Knöpfe, sonst nummeriert) und im Posteingang-Vorgang festhalten. */
async function answer(memberId, vorgangId, phone, inText, reply) {
  const Inbox = require('./inbox');
  const WA = require('./whatsapp');
  const body = require('./waFormat').toWhatsApp(String((reply && reply.body) || ''));
  const options = (reply && Array.isArray(reply.options)) ? reply.options : [];
  const numbered = options.length ? body + '\n\n' + options.map((x, i) => (i + 1) + '. ' + x.title).join('\n') : body;
  if (inText != null) { try { await Inbox.reply(memberId, vorgangId, inText || '', null, { notifyTeam: false }); } catch (e) {} }
  let r = null;
  if (options.length >= 2 && WA.hasWaButtons) { try { r = await WA.sendButtons(phone, { body: body, options: options }); } catch (e) { r = null; } }
  if (!r || r.ok === false) { try { r = await WA.sendText(phone, numbered); } catch (e) { r = null; } }
  try {
    const v = memberId != null && vorgangId ? await Inbox.get(memberId, vorgangId) : null;
    if (v) {
      const at = Date.now();
      v.messages = v.messages || [];
      v.messages.push({ from: 'team', text: numbered.slice(0, 4000), at: at, author: 'Lena', ch: 'whatsapp', st: r && r.ok !== false ? 'sent' : 'failed' });
      v.updatedAt = at;
      await Inbox.save(memberId, v);
    }
  } catch (e) {}
  return !!(r && r.ok !== false);
}

/** Senden ohne Posteingang-Vorgang (Buchungsmeldung im offenen Fenster). h.send = Testhaken, h.trocken = nie senden. */
async function senden(d, reply, h) {
  if (h && typeof h.send === 'function') { try { return !!(await h.send('+' + d, reply)); } catch (e) { return false; } }
  if (h && h.trocken) return true;
  return answer(null, null, '+' + d, null, reply);
}

module.exports = { on, fuer, stufe, istStoffwechsel, terminText, teile, buchung, erinnert, nachChatBuchung, turn, answer, infoReply, checkReply, verschiebenSatz, load, LINKS, KNOEPFE, TXT, RX, K, VERSION, digits };
