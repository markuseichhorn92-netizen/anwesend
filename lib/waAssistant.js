'use strict';

/**
 * WhatsApp-KI-Assistent (für Mitglieder, die der Webhook an der Nummer erkannt hat).
 * -----------------------------------------------------------------------------
 * Antwortet einem erkannten Mitglied (lib/waIdentity) über WhatsApp mit demselben Lena-Coach
 * wie in der App – inkl. seiner Live-, Trainings- und Ernährungsdaten. Dazu wird
 * KEINE Logik dupliziert: der Assistent legt für den internen Aufruf eine sehr
 * kurzlebige Mitglieds-Session an und ruft den bestehenden /api/member/coach-
 * Endpunkt auf (gleiche Guardrails, Datenminimierung, Prompt-Injection-Schutz).
 *
 * „Automatisch + Eskalation": heikle bzw. nach außen wirkende Themen
 * (Kündigung/Widerruf, Beschwerde, Geld/Mahnung, Bankdaten ändern, Notfälle,
 * ausdrücklicher Wunsch nach einem Menschen) werden NICHT automatisch beantwortet,
 * sondern ans Team übergeben.
 */

const M = require('./members');
const Fmt = require('./waFormat');
const WAC = require('./waContext');
const EK = require('./waVerstehen');   // A-0463: freie Antworten in festen Abläufen verstehen

// Themen, die ein Mensch übernehmen soll (nicht die KI). Bewusst so gefasst, dass
// reine INFO-Fragen (z. B. „Kündigungsfrist", „Kündigungsdatum") NICHT eskalieren –
// nur echte Absichten/Aktionen und klar heikle Themen.
const SENSITIVE = [
  // Vertrag beenden – das VERB „kündigen"/„kündige" (Absicht), nicht das Substantiv
  // „Kündigung(sfrist)" (Infofrage). Plus klare Beenden-Formulierungen.
  /k[uü]ndigen/i, /\bk[uü]ndige\b/i, /hiermit\s+k[uü]ndig/i,
  /widerrufen/i, /\bich\s+widerrufe\b/i,
  /vertrag\s+(beenden|aufl[oö]sen)/i, /mitgliedschaft\s+(beenden|aufl[oö]sen)/i, /austreten/i,
  // Beschwerde / rechtlich
  /beschwer/i, /unzufrieden/i, /anwalt/i, /\bklage\b/i, /verklag/i, /betrug/i, /abzock/i,
  // Geld / Abrechnung (Streitfall)
  /r[uü]ck(erstatt|zahl)/i, /geld\s*zur[uü]ck/i, /mahnung/i, /inkasso/i, /r[uü]cklastschrift/i,
  /(doppelt|zu\s*viel|falsch)\s*(abgebucht|abgezogen)/i,
  // Bankdaten ändern
  /iban/i, /bankverbindung/i, /\bsepa\b/i, /kontonummer/i,
  // Notfall
  /todesfall/i, /verstorben/i, /\bunfall/i, /notfall/i, /suizid/i, /selbstmord/i,
  // Ausdrücklicher Wunsch nach einem Menschen
  /(mitarbeiter|mensch(en)?|kollege|jemand(en)?)\s*(sprechen|reden|erreichen)/i,
  /(ruf|ruft|rufen)\s+mich\b/i, /r[uü]ckruf/i, /zur[uü]ckrufen/i, /pers[oö]nlich\s*sprechen/i,
];

function needsEscalation(text) {
  const t = String(text || '');
  if (!t) return false;
  return SENSITIVE.some((re) => re.test(t));
}

function apiBaseFrom(req) {
  const host = (req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  const proto = (req && req.headers && req.headers['x-forwarded-proto']) || 'https';
  // A-0462: In der Zentrale kommt die Anfrage von der Weiche ohne Host-Kopfzeile von außen („lena-zentrale:8080“) –
  // „https://lena-zentrale:8080/api/member/…“ gibt es nicht (18.12.: Coach-Rückfall lief 13 s ins Leere). Dann die
  // öffentliche Mitglieder-API nehmen (gleicher Speicher, gleiche Sitzungen).
  const pub = String(process.env.MEMBER_API_BASE || process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (pub && (!host || !/\./.test(host.split(':')[0]))) return pub;
  return host ? (proto + '://' + host) : '';
}

// KI-Antwort für ein verifiziertes Mitglied holen. Bounded-Timeout, damit der
// Webhook nicht hängt; bei Fehler/Timeout -> {ok:false} (Aufrufer eskaliert dann).
// o: { req, memberId, question, history:[{role,text}], timeoutMs?, noHealth? }
async function answer(o) {
  o = o || {};
  const base = apiBaseFrom(o.req);
  const memberId = o.memberId;
  const question = String(o.question || '').trim();
  if (!base || memberId == null || !question) return { ok: false, error: 'bad_input' };

  // Sehr kurzlebige, rein serverseitige Session – wird nie an einen Client gegeben.
  let token = null;
  try { token = await M.createSession(memberId, 120); } catch (e) { token = null; }
  if (!token) return { ok: false, error: 'no_session' };

  const ctrl = new AbortController();
  const ms = Math.max(4000, Math.min(45000, Number(o.timeoutMs) || Number(process.env.WA_ANSWER_MS) || 13000));   // A-0462: bis 45 s
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, ms);
  try {
    const r = await fetch(base + '/api/member/coach', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ question: question, history: Array.isArray(o.history) ? o.history.slice(-HISTORY_MAX) : [], noHealth: o.noHealth === true, channel: 'whatsapp', convContext: o.convContext ? String(o.convContext).slice(0, 1800) : undefined }),
      signal: ctrl.signal,
    });
    const text = await r.text().catch(() => '');
    let j = null; try { j = JSON.parse(text); } catch (e) {}
    if (j && j.ok && j.answer) return { ok: true, text: String(j.answer) };
    return { ok: false, error: (j && j.error) || 'ai_failed' };
  } catch (e) {
    return { ok: false, error: 'timeout' };
  } finally {
    clearTimeout(timer);
    try { await M.destroySession(token); } catch (e) {}
  }
}

// Diagnose-Log OHNE Personenbezug: nur Entscheidungs-Pfad + Fehlerklasse.
// KEINE Telefonnummer, KEIN Nachrichtentext, keine Prompt-/Gesundheitsinhalte.
function waLog(path, extra) { try { console.log('[wa-assist]', JSON.stringify(Object.assign({ path: path }, extra || {}))); } catch (e) {} }

// A-0551 Wahrheits-Schutz: letzte Faktenprüfung frei formulierter Lena-Texte (nach Termin-Prüfung und Über-Lena). → { text, blocked }
async function wahrheit(memberId, vorgangId, text, wo) {
  try {
    const W = require('./wahrheitsSchutz');
    if (!W.on()) return { text: text, blocked: false };
    const r = await W.guard(memberId, text, { vorgangId: vorgangId, wo: wo });
    if (r.blocked) waLog('wahrheit', { wo: wo, n: (r.fehler || []).length });
    return r;
  } catch (e) { return { text: text, blocked: false }; }
}

// A-0550/A-0571 Terminprüfung für alle Versandwege. blocked → text + opts (fester Text, kurze offene Frage). Kann der Kalender nicht
// gelesen werden, wird das Team hier WIRKLICH benachrichtigt – der Text verspricht es. Wirft nie.
async function terminSchutz(memberId, vorgangId, text, wo) {
  try {
    const tg = await require('./terminPruefung').guard(memberId, text);
    if (!tg.blocked) return { blocked: false, text: text };
    waLog('termin_pruefung', { wo: wo, team: !!tg.team });
    if (tg.team && vorgangId != null) await teamAlert(memberId, { id: vorgangId }, 'Terminwunsch – bitte im Verlauf ansehen.', 'Kalender nicht lesbar, Terminwunsch bitte übernehmen', 'termin');
    return { blocked: true, text: tg.text, opts: { fest: 'termin', frage: tg.frage || '' } };
  } catch (e) { return { blocked: false, text: text }; }
}

// A-0571: Wunsch, einen BESTEHENDEN Termin zu verschieben/abzusagen, aber im System steht keiner (22.12.: „vielleicht noch gar nicht
// gebucht“ – der Termin am nächsten Tag blieb ungeklärt stehen). Lena sagt es ehrlich, das Team wird einmal je 12 h benachrichtigt.
const VERSCHIEB = /\b(?:verschieb\w*|verschob\w*|verleg\w*|umbuch\w*|umgebucht|absag\w*|abgesagt|stornier\w*|(?:nicht|nich)\s+(?:kommen|wahrnehmen|schaffen))\b/i;
const TERMIN_MEIN = /\b(?:termin\w*|analyse|einweisung|beratung|besprechung|trainingsplanung|check-?up)\b/i;
const FINDE_NICHT = /\bkeine?n?\s+(?:\S+\s+){0,2}termine?n?\b[^.!?\n]{0,60}(?:gebucht|eingetragen|gefunden|hinterlegt|bei\s+dir|für\s+dich)|\bkeine?n?\s+(?:gebuchte[nrs]?|anstehende[nrs]?|kommende[nrs]?|eingetragene[nrs]?)\s+termine?n?\b|\b(?:finde|sehe)\b[^.!?\n]{0,40}\bkeine?n?\s+(?!frei)(?:\S+\s+)?termine?n?\b(?![^.!?\n]{0,40}\bfrei)|\btermin\w*\b[^.!?\n]{0,40}\b(?:nicht\s+(?:finden|gefunden|gebucht)|finde\s+ich\s+nicht)\b/i;
const VERSCHIEB_TEXT = 'Deinen bisherigen Termin finde ich im System nicht. Ich habe es ans Team weitergegeben – jemand schaut nach und meldet sich hier bei dir. 🙏\n\nMöchtest du schon einen neuen Termin aussuchen? Dann nenn mir einfach Tag und Uhrzeit.';
function verschiebeWunsch(text, hist) {
  const eigene = (Array.isArray(hist) ? hist : []).filter(function (h) { return h && h.role === 'user'; }).slice(-3).map(function (h) { return String(h.text || ''); }).concat([String(text || '')]);
  return eigene.some(function (t) { return VERSCHIEB.test(t) && TERMIN_MEIN.test(t); });
}
async function verschiebeHilfe(memberId, v, frage, hist, antwort) {   // → Ersatztext | null
  try {
    if (!antwort || !require('./terminPruefung').on() || !require('./terminPruefung').terminFehlt(memberId) || !verschiebeWunsch(frage, hist) || !FINDE_NICHT.test(String(antwort).replace(/[*_]+/g, ''))) return null;
    const KV = require('./finn/kv'), k = 'tm:verschieb:' + String(memberId);
    if (await KV.getJSON(k)) return null;   // Team weiß es schon
    await KV.set(k, JSON.stringify({ t: Date.now() }), 12 * 3600);
    waLog('verschiebe_team');
    try { await require('./opsStat').bump('wa_verschiebe_team'); } catch (e) {}
    await teamAlert(memberId, v, frage, 'möchte einen Termin verschieben/absagen, im System steht keiner – bitte im Studio-Kalender prüfen', 'termin');
    return VERSCHIEB_TEXT;
  } catch (e) { return null; }
}

// A-0384: Unterbrach eine freie Frage einen offenen Ablauf, hängt ownerReply an Lenas Antwort das Angebot
// „Sollen wir bei … weitermachen?" (Knöpfe). Je Mitglied nur innerhalb EINES handleInbound-Laufs gesetzt.
const pendingResume = new Map();
// A-0463: kurzer Satz von Lena zur gedeuteten freien Antwort („Schichtdienst, verstehe – ich nehme ‚Geht so‘“), der vor der
// nächsten Nachricht des Ablaufs steht. Je Mitglied nur innerhalb EINES handleInbound-Laufs.
const pendingAck = new Map();
function takeAck(memberId) { const k = String(memberId); const a = pendingAck.get(k); if (a) pendingAck.delete(k); return a || ''; }

// Team-sichtbare Antwort in den Vorgang schreiben UND per WhatsApp zustellen (ein Weg).
// Lena-Antworten werden WhatsApp-gerecht bereinigt (*fett*, keine Überschriften/Tabellen) und enden sie in einer
// Nummernliste nach einer Frage, gehen sie als Knöpfe raus (A-0384).
// opts: { fest: 'kennenlernen'|'betreuung'|… } (F-1218 + A-0463) = fester Ablauftext → Über-Lena stoppt ihn nie, korrigiert höchstens
async function ownerReply(memberId, vorgangId, text, author, opts) {
  const SR = require('./studioReply');
  opts = opts || {};
  const lena = !author || author === 'Lena';
  let out = String(text == null ? '' : text);
  if (lena) { const ack = takeAck(memberId); if (ack) out = ack + '\n\n' + out; }   // A-0463
  // A-0456: „Plan ist fertig/in deiner App" ohne echten Eintrag in diesem Durchlauf → ehrliche Meldung + Team-Notiz
  if (lena) { try { out = (await require('./waPlanSchutz').guard(memberId, vorgangId, out)).text; } catch (e) {} }
  // A-0550: Terminzusage/-angebot nur mit stimmigem Wochentag, in den Öffnungszeiten und aus dem echten Kalender
  const terminFrei = lena && !opts.fest && !opts.ablauf;
  if (terminFrei) { const tg = await terminSchutz(memberId, vorgangId, out, 'reply'); if (tg.blocked) { out = tg.text; opts = Object.assign({}, opts, tg.opts); } }   // geprüfter fester Text → Über-Lena formuliert ihn nicht um
  let markerChoices = [];
  if (lena) { const mk = Fmt.takeMarkers(out); out = Fmt.toWhatsApp(mk.text); markerChoices = mk.choices; }
  // A-0471 Link-Schutz: nur echte Links (Token im Speicher, zum Mitglied) – vor der Über-Lena, damit sie den echten Link sieht
  if (author !== 'Team') { try { out = (await require('./linkSchutz').sichern(out, { memberId: memberId, wo: 'reply' })).text; } catch (e) {} }
  // A-0458 Über-Lena: Prüfung vor dem Versand (Lena immer, feste „System“-Texte nur Stichprobe); Schalter WA_UEBERLENA
  if (author !== 'Team') {
    try {
      const ul = await require('./ueberLena').pruefe({ memberId: memberId, vorgangId: vorgangId, text: out, author: author || 'Lena', fest: opts.fest || opts.ablauf || '', optionen: markerChoices.map(function (t) { return { title: t }; }) });
      if (ul.stopp) return (await regelAbschluss(memberId, vorgangId, ul.text, 'Lena', { fest: 'ueberlena' })) || sendeDirekt(memberId, vorgangId, ul.text, 'Lena');   // A-0515: Fehler/Übergabe nie ohne Weg
      if (ul.text !== out && terminFrei) { const tg2 = await terminSchutz(memberId, vorgangId, ul.text, 'reply_ueberlena'); if (tg2.blocked) { ul.text = tg2.text; markerChoices = []; opts = Object.assign({}, opts, tg2.opts); } }   // A-0550: 21.12. machte die Korrektur aus „ich buche“ ein „passt!“ mit falschem Datum
      if (ul.text !== out) { out = lena ? Fmt.toWhatsApp(ul.text) : ul.text; if (lena && markerChoices.length && await teamTextOhneKnoepfe(memberId, vorgangId, out)) { waLog('team_ohne_knoepfe', { wo: 'reply' }); if (lena && !opts.fest && !opts.ablauf) out = (await wahrheit(memberId, vorgangId, out, 'reply_team')).text; return sendeDirekt(memberId, vorgangId, out, author); } }   // A-0551   // A-0525
    } catch (e) {}
  }
  // A-0551 Wahrheits-Schutz: Wochentag/Datum, Öffnungs-/Feiertagszeiten, Preise, Angebote, Team-Zusagen … – zuletzt, damit auch
  // Korrekturen der Über-Lena geprüft sind (21.12.: aus „ich buche“ wurde „passt!“ mit falschem Wochentag)
  if (lena && !opts.fest && !opts.ablauf) { const ws = await wahrheit(memberId, vorgangId, out, 'reply'); if (ws.blocked) { out = Fmt.toWhatsApp(ws.text); if ((ws.fehler || []).some(function (f) { return f.team; })) markerChoices = []; } }
  if (lena) {
    const parked = pendingResume.get(String(memberId));
    if (parked) {
      pendingResume.delete(String(memberId));
      // A-0463: Zwischenfrage in einem Ablauf beantwortet → die offene Frage direkt wieder stellen (nicht nur anbieten)
      if (parked.direkt && parked.body) {
        const opts2 = (parked.options || []).map(function (t, i) { return { id: 'opt_' + (i + 1), title: String(t) }; });
        const body2 = out + '\n\n' + EK.TXT.zurueck + '\n' + parked.body;
        if (!opts2.length) return sendeDirekt(memberId, vorgangId, Fmt.toWhatsApp(body2), author);
        return ownerChoice(memberId, vorgangId, body2, opts2, Fmt.toWhatsApp(body2) + '\n\n' + opts2.map(function (o, i) { return (i + 1) + '. ' + o.title; }).join('\n'), author, { label: parked.ablauf || parked.label, free: parked.free, frage: parked.rein ? parked.body : '', geprueft: true, fest: EK.fest(parked.ablauf || parked.label) ? (parked.ablauf || parked.label) : '' });
      }
      const off = WAC.resumeOffer(parked);
      const body = out + '\n\n' + off.text;
      return ownerChoice(memberId, vorgangId, body, off.options.map(function (t, i) { return { id: 'wa:resume:' + (i ? 'no' : 'yes'), title: t }; }), Fmt.toWhatsApp(body) + '\n\n1. ' + off.options[0] + '\n2. ' + off.options[1], author, { resume: true, geprueft: true });
    }
    if (markerChoices.length >= 2 && markerChoices.every(function (t) { return t.length <= (markerChoices.length > 3 ? 24 : 20); })) {
      return ownerChoice(memberId, vorgangId, out, markerChoices.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }), out + '\n\n' + markerChoices.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), author, { geprueft: true });
    }
    const tc = Fmt.trailingChoices(out);
    if (tc) return ownerChoice(memberId, vorgangId, tc.body, tc.options, out, author, { geprueft: true, frage: opts.frage || '' });
    // A-0480: Link-/Ergebnis-Antwort ohne Rückfrage (auch feste Abläufe: Bericht, Selbstbedienungs-Link, Menü, Plan) →
    //         „Was möchtest du als Nächstes?“ + bis zu 2 Folge-Knöpfe + „☰ Menü“ (wenn das Menü für die Person an ist)
    { const lf = await linkFolge(memberId, vorgangId, out, author, opts); if (lf) return lf.r; }
    // A-0470: Rückfrage/Wahl ohne Knöpfe → passende Antwort-Knöpfe ergänzen (nicht bei festen Abläufen, die führen ihre Knöpfe selbst)
    if (!opts.fest && !opts.ablauf) {
      try {
        const K = require('./waKnoepfe');
        if (K.on()) {
          const k = (await fensterOffen(memberId, vorgangId)) ? await K.ergaenzen(out, {}) : { optionen: [] };   // Fenster zu → Text
          if (k.optionen.length >= 2) {
            waLog('knoepfe_ergaenzt', { quelle: k.quelle, art: k.art, n: k.optionen.length });
            try { await require('./opsStat').bump('wa_knoepfe_' + k.quelle); } catch (e) {}
            return ownerChoice(memberId, vorgangId, out, k.optionen.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }), out + '\n\n' + k.optionen.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), author, { geprueft: true });
          }
        }
      } catch (e) { waLog('knoepfe_error', { name: String(e && e.name) }); }
    }
    // A-0475 Lena-Menü: Antwort ohne Rückfrage → nur der Knopf „☰ Menü“ (höchstens jede 3. Antwort / nach 10 Min Pause)
    if (!opts.fest && !opts.ablauf && author === 'Lena') {
      try {
        const mk = await menueKontext(memberId, vorgangId);
        if (mk.an && !mk.regel) {   // A-0515: gilt die Knopf-Regel, entscheidet lib/knopfRegel (regelAbschluss unten)
          const mm = await require('./lenaMenue').anhaengen([], mk);
          if (mm) { waLog('menue_knopf', { art: mm.art }); return ownerChoice(memberId, vorgangId, out, mm.options, out, author, { geprueft: true, menueSchon: true, nurMenue: true }); }
        }
      } catch (e) { waLog('menue_error', { name: String(e && e.name) }); }
    }
  }
  // A-0515 Knopf-Regel: Abschluss-/Fehlerantwort (auch feste Abläufe am Ende und „System“-Texte) → „☰ Menü“ bzw. „Ans Team“ + Menü
  if (author !== 'Team') { const rk = await regelAbschluss(memberId, vorgangId, out, author, opts); if (rk) return rk; }
  return sendeDirekt(memberId, vorgangId, out, author);
}

// A-0515 Knopf-Regel für Antworten OHNE eigene Knöpfe (Entscheidung: lib/knopfRegel.entscheide). → null (nichts anhängen) | Ergebnis von ownerChoice
async function regelAbschluss(memberId, vorgangId, out, author, opts) {
  opts = opts || {};
  try {
    const mk = await menueKontext(memberId, vorgangId);
    if (!mk.regel) return null;
    const KR = require('./knopfRegel');
    const e = await KR.entscheide(out, { options: [], fest: opts.fest || opts.ablauf, fensterOffen: mk.an ? mk.fensterOffen : false, team: mk.team, key: mk.key });
    if (!e || e.keine || !e.options) { waLog('regel_keine', { grund: e && e.grund, klasse: e && e.klasse }); return null; }
    waLog('regel_knopf', { klasse: e.klasse, art: e.art });
    try { await require('./opsStat').bump('wa_regel_' + e.klasse); } catch (err) {}
    const nummeriert = e.klasse === 'fehler' ? out + '\n\nSchreib „Menü“ für eine Übersicht oder „Team“, wenn jemand aus dem Team helfen soll.' : out;
    return await ownerChoice(memberId, vorgangId, out, e.options, nummeriert, author, { geprueft: true, menueSchon: true, nurMenue: true, fest: opts.fest || opts.ablauf || undefined });
  } catch (e) { waLog('regel_error', { name: String(e && e.name) }); return null; }
}

// A-0480 Nach dem Link: Folge-Knöpfe + Menü (lib/linkFolge). → null (nicht zuständig) | { r } (gesendet)
async function linkFolge(memberId, vorgangId, out, author, opts) {
  opts = opts || {};
  try {
    const LF = require('./linkFolge');
    if (!LF.passt(out, { author: author || 'Lena', fest: opts.fest, ablauf: opts.ablauf })) return null;
    const th = LF.thema(out, opts.folgeThema);
    if (th === 'link' && opts.fest) return null;   // feste Texte mit allgemeinem Link (z. B. „schau auf der Website“) sind kein Ergebnis
    if (!(await fensterOffen(memberId, vorgangId))) return null;   // 24-h-Fenster zu → nur Text
    const mk = await menueKontext(memberId, vorgangId);
    if (mk.team) return null;   // Team hat übernommen
    const LM = require('./lenaMenue');
    let typ = null;
    if (mk.an) { try { typ = await LM.typ({ memberId: memberId }); } catch (e) { typ = null; } }
    let options = LF.knoepfe(th, { typ: typ });
    if (!options.length) return null;
    if (mk.an) { const mm = await LM.anhaengen(options, mk); if (mm) options = mm.options; }
    const body = LF.mitFrage(out);
    try { await WAC.clearOpen(memberId); } catch (e) {}   // eine ältere offene Frage gilt nach dem Ergebnis nicht mehr
    try { await require('./waKnoepfe').vergessen(memberId); } catch (e) {}
    await LF.merken(String(memberId), options);
    waLog('link_folge', { thema: th, n: options.length, menue: options.some(function (o) { return o.id === LM.KNOPF.id; }) });
    try { await require('./opsStat').bump('wa_link_folge'); } catch (e) {}
    const r = await ownerChoice(memberId, vorgangId, body, options, LF.nummeriert(body, options), author || 'Lena', { geprueft: true, menueSchon: true, menueListe: true, fest: opts.fest || 'link-folge' });
    return { r: r };
  } catch (e) { waLog('link_folge_error', { name: String(e && e.name) }); return null; }
}

// A-0475 Lena-Menü: gilt das Menü für dieses Gespräch? Nummer (Schalter WA_MENUE/WA_MENUE_NUR), keine Team-Übernahme,
// 24-h-Fenster offen. Lädt den Kundentyp im Hintergrund vor (damit ein Menü-Tipp sofort die passende Liste bekommt).
async function menueKontext(memberId, vorgangId) {
  const LM = require('./lenaMenue');
  if (!LM.on()) return { an: false };
  try {
    const v = await require('./inbox').get(memberId, vorgangId);
    const phone = v && (v.phone || (v.member && v.member.phone));
    const KR = require('./knopfRegel');   // A-0515
    if (require('./kanal').web()) return LM.webAn() && !(v && v.takeover && v.takeover.by) ? { an: true, key: String(memberId), fensterOffen: true, regel: KR.webAn() } : { an: false, regel: KR.webAn(), team: !!(v && v.takeover && v.takeover.by) };   // Website-Chat
    if (!phone || !LM.fuer(phone)) return { an: false };
    const regel = KR.fuer(phone);
    if (v.takeover && v.takeover.by) return { an: false, team: true, regel: regel };
    const offen = (await require('./journeys/window').state(phone)) !== 'closed';
    if (offen) LM.typ({ memberId: memberId }).catch(function () {});
    return { an: offen, key: String(memberId), fensterOffen: offen, regel: regel };
  } catch (e) { return { an: false }; }
}

// A-0470: Ist das 24-h-Fenster der Nummer zu? Dann keine Knöpfe nachgenerieren (studioReply schickt ohnehin Text).
// Unbekannt (keine Nummer/kein Speicher) gilt als offen – Lena antwortet hier fast immer direkt auf eine eingehende Nachricht.
async function fensterOffen(memberId, vorgangId) {
  try {
    const v = await require('./inbox').get(memberId, vorgangId);
    const phone = v && (v.phone || (v.member && v.member.phone));
    if (!phone) return true;
    return (await require('./journeys/window').state(phone)) !== 'closed';
  } catch (e) { return true; }
}

// A-0525 (Markus 19.12. 19:07): Schreibt die Über-Lena einen Entwurf zur Team-Übergabe um, dürfen die Knöpfe des ALTEN Entwurfs
// („Ja, gern“ / „Nein, danke“ + Menü) nicht mehr dran – nach einer Übergabe ans Team gibt es laut Knopf-Regel (A-0515) keine Knöpfe.
async function teamTextOhneKnoepfe(memberId, vorgangId, text) {
  try {
    const KR = require('./knopfRegel');
    if (KR.klasse(text, {}) !== 'team') return false;
    const mk = await menueKontext(memberId, vorgangId);
    return !!(mk && mk.regel);
  } catch (e) { return false; }
}

// Versand ohne weitere Aufbereitung (auch für die Über-Lena-Kurzantwort nach STOPP, A-0458).
async function sendeDirekt(memberId, vorgangId, out, author) {
  const SR = require('./studioReply');
  if (author !== 'Team') { try { out = (await require('./linkSchutz').sichern(out, { memberId: memberId, wo: 'senden' })).text; } catch (e) {} }   // A-0471: letzte Prüfung direkt vor dem Versand
  try {
    const r = await SR.applyOwnerReply(memberId, vorgangId, out, { author: author || 'Lena', channel: 'whatsapp' });
    waLog('reply', { ch: (r && r.channel) || null, ok: !!(r && r.ok) });
    return r;
  } catch (e) { waLog('reply_error', { name: String(e && e.name) }); return null; }
}

// Wie ownerReply, aber mit anklickbaren WhatsApp-Buttons (Quick-Reply). `numberedText`
// (Frage + nummerierte Optionen) wird ins Postfach geschrieben UND dient als Fallback,
// wenn der Anbieter keine Buttons kann (Twilio ohne Vorlage) – dann kann das Mitglied
// die Nummer tippen, was dank Verlaufs-Kontext genauso weiterläuft.
// meta (A-0384): { resume, free, label } – die Frage wird im Gesprächs-Zustand als „offen" gemerkt.
async function ownerChoice(memberId, vorgangId, body, options, numberedText, author, meta) {
  const SR = require('./studioReply');
  meta = meta || {};
  pendingResume.delete(String(memberId));   // eine neue Frage ersetzt das Weitermachen-Angebot
  if ((!author || author === 'Lena') && !meta.geprueft) { const ack = takeAck(memberId); if (ack) { body = ack + '\n\n' + String(body || ''); numberedText = numberedText ? ack + '\n\n' + String(numberedText) : numberedText; } }   // A-0463
  const fest = meta.fest || meta.ablauf || (EK.fest(meta.label) ? meta.label : '');   // F-1218/A-0463: fester Ablauf → Über-Lena stoppt nie
  if (!author || author === 'Lena') {   // A-0456: dieselbe Prüfung für Nachrichten mit Knöpfen
    try { const g = await require('./waPlanSchutz').guard(memberId, vorgangId, String(body || '') + '\n' + String(numberedText || '')); if (g.blocked) return ownerReply(memberId, vorgangId, g.text, author); } catch (e) {}
    // A-0550: angebotene Termin-Knöpfe nur aus dem echten Kalender (21.12.: „17–21 Uhr frei“ ohne Slot)
    if (!fest) { const tg = await terminSchutz(memberId, vorgangId, String(body || '') + '\n' + String(numberedText || (options || []).map(function (o, i) { return (i + 1) + '. ' + (o && o.title); }).join('\n')), 'choice'); if (tg.blocked) return ownerReply(memberId, vorgangId, tg.text, author, tg.opts); }
  }
  // A-0471 Link-Schutz: vor der Über-Lena (sie soll den echten Link sehen) und noch einmal direkt vor dem Versand
  if (author !== 'Team') { try { const LS = require('./linkSchutz'); body = (await LS.sichern(body, { memberId: memberId, wo: 'choice' })).text; if (numberedText) numberedText = (await LS.sichern(numberedText, { memberId: memberId, wo: 'choice' })).text; } catch (e) {} }
  // A-0458 Über-Lena: Nachrichtentext prüfen, die Knöpfe bleiben (bei STOPP nur die Kurzantwort ohne Knöpfe)
  if (!meta.geprueft && author !== 'Team') {
    try {
      const ul = await require('./ueberLena').pruefe({ memberId: memberId, vorgangId: vorgangId, text: Fmt.toWhatsApp(body), author: author || 'Lena', fest: fest, optionen: options || [] });
      if (ul.stopp) return (await regelAbschluss(memberId, vorgangId, ul.text, 'Lena', { fest: 'ueberlena' })) || sendeDirekt(memberId, vorgangId, ul.text, 'Lena');
      if (ul.text !== Fmt.toWhatsApp(body) && await teamTextOhneKnoepfe(memberId, vorgangId, ul.text)) { waLog('team_ohne_knoepfe', { wo: 'choice' }); try { await WAC.clearOpen(memberId); } catch (e) {} return sendeDirekt(memberId, vorgangId, ul.text, 'Lena'); }   // A-0525
      if (ul.text !== Fmt.toWhatsApp(body) && (!author || author === 'Lena') && !fest) { const tg2 = await terminSchutz(memberId, vorgangId, ul.text + '\n' + (options || []).map(function (o, i) { return (i + 1) + '. ' + (o && o.title); }).join('\n'), 'choice_ueberlena'); if (tg2.blocked) return ownerReply(memberId, vorgangId, tg2.text, author, tg2.opts); }
      if (ul.text !== Fmt.toWhatsApp(body)) { body = ul.text; numberedText = ul.text + '\n\n' + (options || []).map(function (o, i) { return (i + 1) + '. ' + (o && o.title); }).join('\n'); }
    } catch (e) {}
  }
  // A-0551 Wahrheits-Schutz: falsche/unbelegte Fakten im Fragetext → geprüfte Fassung ohne die alten Knöpfe
  if ((!author || author === 'Lena') && !fest && !meta.geprueft) {
    const ws = await wahrheit(memberId, vorgangId, String(body || '') + (numberedText ? '' : '\n' + (options || []).map(function (o, i) { return (i + 1) + '. ' + (o && o.title); }).join('\n')), 'choice');
    if (ws.blocked) return ownerReply(memberId, vorgangId, ws.text, author, { fest: 'wahrheit' });
  }
  // A-0515 Knopf-Regel: einheitliche Beschriftung („Ja, gern“, „Nein, danke“, „☰ Menü“), Titel in WhatsApp-Länge, keine doppelten Knöpfe
  try {
    const mk0 = require('./knopfRegel').an() ? await menueKontext(memberId, vorgangId) : null;
    if (mk0 && mk0.regel && Array.isArray(options) && options.length) {
      const neu = require('./knopfRegel').vereinheitlichen(options);
      if (neu.length >= 2 || (neu.length === 1 && neu[0].id === 'menu:open')) {
        if (numberedText) options.forEach(function (o, i) { const nt = neu.find(function (x) { return x.id === o.id; }); if (nt && nt.title !== o.title && o.title) numberedText = String(numberedText).split(o.title).join(nt.title); });
        options = neu;
      }
    }
  } catch (e) {}
  let b = Fmt.toWhatsApp(body);
  let numbered = numberedText ? Fmt.toWhatsApp(numberedText) : b;
  if (author !== 'Team') { try { const LS = require('./linkSchutz'); b = (await LS.sichern(b, { memberId: memberId, wo: 'senden' })).text; numbered = (await LS.sichern(numbered, { memberId: memberId, wo: 'senden' })).text; } catch (e) {} }   // A-0471
  // A-0475 Lena-Menü: an Lenas Fragen den Knopf „☰ Menü“ hängen (2 Optionen + Menü, 3–4 → Liste mit Menü zuletzt) –
  // nie in festen Abläufen, beim Weitermachen-Angebot, bei Bestätigen/Abbrechen, Team-Texten, Team-Übernahme oder Fenster zu.
  let sendOpts = options;
  if (!meta.menueSchon && !fest && !meta.resume && author !== 'Team') {
    try {
      const mk = await menueKontext(memberId, vorgangId);
      if (mk.an) { const mm = await require('./lenaMenue').anhaengen(options, mk); if (mm) { sendOpts = mm.options; waLog('menue_knopf', { art: mm.art }); } }
    } catch (e) { waLog('menue_error', { name: String(e && e.name) }); }
  }
  const eigene = (options || []).filter(function (o) { return !(o && /^menu:/.test(String(o.id || ''))); });   // Menü-Knopf ist keine Antwort auf die Frage
  try {
    const r = await SR.applyOwnerReply(memberId, vorgangId, numbered, { author: author || 'Lena', channel: 'whatsapp', buttons: { body: b, options: sendOpts, content: meta.content || undefined } });
    waLog('choice', { ch: (r && r.channel) || null, ok: !!(r && r.ok), n: (sendOpts || []).length });
    if (meta.nurMenue || meta.menueListe) return r;   // A-0475: Menü selbst ist keine offene Frage (eigene Text-/Nummer-Erkennung in lib/lenaMenue)
    try { await WAC.setOpen(memberId, b, eigene, meta); } catch (e) {}
    try { await require('./waKnoepfe').merken(memberId, b, eigene, { fest: fest, resume: meta.resume }); } catch (e) {}   // A-0470
    return r;
  } catch (e) { waLog('choice_error', { name: String(e && e.name) }); return null; }
}

// Vorgeschichte des WhatsApp-Threads als Chatverlauf (A-0384: letzte 20 statt 8 Nachrichten). Der Vorgang ist im
// Webhook VOR dem Protokollieren der neuen Nachricht geladen, in Tests/anderen Wegen enthält er sie schon:
// steht die aktuelle Nachricht am Ende, wird sie hier entfernt (sie geht separat als Frage ans Modell).
const HISTORY_MAX = 20;
function buildHistory(v, currentText, seit) {
  const ab = Number(seit) || 0;   // A-0446: nach „neu“ nur Nachrichten ab diesem Zeitpunkt
  const msgs = ((v && v.messages) || []).filter((m) => m && (m.from === 'member' || m.from === 'team') && m.text && !(ab && Number(m.at) && Number(m.at) <= ab));
  let h = msgs.map((m) => ({ role: m.from === 'member' ? 'user' : 'assistant', text: String(m.text).slice(0, 700) }));
  if (currentText != null) {
    const l = h[h.length - 1];
    if (l && l.role === 'user' && l.text.trim() === String(currentText).slice(0, 700).trim()) h = h.slice(0, -1);
  }
  return h.slice(-HISTORY_MAX);
}

function who(m) { m = m || {}; return ((((m.firstName || '') + ' ' + (m.lastName || '')).trim()) || 'Mitglied') + (m.customerNumber ? (' (' + m.customerNumber + ')') : ''); }

// Die auslösende Nachricht ist bereits STILL im Postfach (ohne Team-Alarm). Bei einer
// Übergabe an einen Menschen wird der Vorgang nun fürs Team markiert UND per E-Mail
// gemeldet – so bekommt das Team NUR bei Eskalation eine Benachrichtigung.
async function teamAlert(memberId, v, msgText, reason, code) {
  const Inbox = require('./inbox');
  const SR = require('./studioReply');
  const M = require('./members');
  try { await Inbox.alertTeam(memberId, v.id, { code: code || 'mensch', notiz: reason || null }); } catch (e) {}   // A-0424: Grund speichern
  try {
    let m = null; try { m = await M.getMember(memberId); } catch (e) {}
    const w = who(m);
    await SR.notifyStudio({
      member: m || { id: memberId }, vorgang: v,
      subject: '🚨 WhatsApp: Übergabe an Team – ' + w,
      text: 'Lena hat eine WhatsApp-Anfrage an das Team übergeben' + (reason ? (' (' + reason + ')') : '') + '.\n\n'
        + 'Mitglied: ' + w + (m && m.email ? (' · ' + m.email) : '')
        + '\nVorgang: ' + (v.subject || '—')
        + '\n\nNachricht des Mitglieds:\n' + String(msgText || ''),
    });
  } catch (e) {}
}

// A-0475 Lena-Menü im Eingang (Mitglied). → null (kein Menü) | { fertig: true } | { text, plan?, daten? } (fester Auslöser-Satz)
async function menueEingang(memberId, v, msg, text, verified) {
  const LM = require('./lenaMenue');
  if (!LM.on() || !LM.fuerGespraech(msg.from)) return null;
  const typ = await LM.typ({ memberId: memberId });
  const e = await LM.erkenne({ text: text, payload: msg.payload || '', phone: msg.from }, typ, String(memberId));
  if (!e) return null;
  waLog('menue', { punkt: e.punkt, wie: e.wie, typ: typ });
  try { await require('./opsStat').bump('wa_menue_' + e.punkt); } catch (e2) {}
  try { await require('./waKnoepfe').vergessen(memberId); } catch (e2) {}   // vorbereitete Antwort-Knöpfe gelten nicht mehr
  let geparkt = false;
  if (e.punkt === 'open') { try { const st = await WAC.load(memberId); if (WAC.offeneFrage(st)) geparkt = !!(await WAC.park(memberId)); } catch (e2) {} }   // Ablauf bleibt, „weiter“ holt ihn zurück
  const a = await LM.ausfuehren(e.punkt, { typ: typ, memberId: memberId, verified: verified, geparkt: geparkt, phone: msg.from });
  if (a.art === 'menue') {
    const n = a.nachricht;
    await ownerChoice(memberId, v.id, n.body, n.options, n.nummeriert, 'Lena', { fest: 'menue', menueSchon: true, menueListe: true, content: n.content, geprueft: true });
    await LM.gezeigtMerken(String(memberId), n.typ);
    return { fertig: true };
  }
  if (a.art === 'auswahl') {
    await ownerChoice(memberId, v.id, a.body, a.options, a.body + '\n\n' + a.options.map(function (o, i) { return (i + 1) + '. ' + o.title; }).join('\n'), 'Lena', { fest: 'menue', label: 'menue', menueSchon: true, menueListe: true });
    try { await LM.gezeigtMerken(String(memberId), typ); } catch (e2) {}
    return { fertig: true };
  }
  // A-0494: feste Folgeantworten im Menü tragen immer den Knopf „☰ Menü“ (nie ein Menü-Zweig ohne Weg zurück)
  const festMitMenue = async (autor) => { await ownerChoice(memberId, v.id, a.text, [LM.KNOPF], a.text, autor, { fest: 'menue', menueSchon: true, menueListe: true, geprueft: true }); await LM.gezeigtMerken(String(memberId), typ); };
  if (a.art === 'team') {
    try { await WAC.clearOpen(memberId); } catch (e2) {}
    await teamAlert(memberId, v, 'Menü: Mit dem Team sprechen', 'Menü „Mit dem Team sprechen“', 'mensch');
    await festMitMenue('System');
    return { fertig: true };
  }
  if (a.art === 'text') {
    if (a.link && typeof a.link === 'string') { try { require('./ueberLena').beleg(memberId, 'selbstservice_link', { thema: a.thema || 'menue' }, { ok: true, url: a.link }); } catch (e2) {} }
    // A-0524: Antworten mit Link bekommen Folge-Knöpfe + „☰ Menü“ aus der Link-Regel (A-0480/A-0515) – nur Text ohne Link trägt den Menü-Knopf hier
    let lfOk = false; try { const LFo = require('./linkFolge'); const th = a.link && LFo.on() ? LFo.thema(a.text) : null; lfOk = !!(th && th !== 'link' && LFo.passt(a.text, { author: 'Lena', fest: 'menue' }) && (LFo.knoepfe(th, { typ: typ }) || []).length); } catch (e2) {}
    if (lfOk) await ownerReply(memberId, v.id, a.text, 'Lena', { fest: 'menue' }); else await festMitMenue('Lena');
    return { fertig: true };
  }
  if (a.art === 'weiter' && a.text) { try { await LM.naechsteMitMenue(String(memberId)); } catch (e2) {} return { text: a.text, plan: !!a.plan, daten: !!a.daten }; }
  return null;
}

// Zentrale Behandlung einer eingehenden Nachricht eines BEKANNTEN Mitglieds –
// von BEIDEN WhatsApp-Webhooks (Meta + Twilio) genutzt, damit sie identisch sind.
// Protokolliert die Nachricht selbst: STILL (kein Team-Alarm), solange Lena sie
// erledigt – das Team wird NUR bei Eskalation benachrichtigt.
// o: { req, memberId, msg:{from,text,id}, vorgang }
async function handleInboundCore(o) {
  o = o || {};
  const req = o.req, memberId = o.memberId, msg = o.msg || {}, v = o.vorgang;
  if (!v || memberId == null) return;
  const WAAuth = require('./waAuth');
  const M = require('./members');
  const Inbox = require('./inbox');
  // A-0427: kam von einem angetippten Listeneintrag nur die ID an („finn:q:1“), gilt der Titel der offenen Frage („Morgen“).
  if (msg.text && WAC.CHOICE_ID.test(msg.text)) {
    try { const t = WAC.choiceTitle(msg.text, (await WAC.load(memberId)).open); if (t) { waLog('choice_id', { ok: true }); msg.text = t; } else waLog('choice_id', { ok: false }); } catch (e) {}
  }
  const memberText = msg.text || (msg.image ? '📷 Foto' : '');
  const quietLog = () => Inbox.reply(memberId, v.id, memberText, null, { notifyTeam: false, voice: !!msg.voice, media: msg.voice ? msg.media : undefined }).catch(function () {});

  if (msg.id && !(await WAAuth.firstSeen(msg.id))) { waLog('dup'); return; }   // Meta/Twilio-Retry
  const phone = msg.from;

  // KI-Transparenz: allererste Nachricht an diesen Kontakt ist der Hinweis, dass hier
  // zunächst eine KI antwortet (einmal je Kontakt, vor jeder inhaltlichen Antwort).
  try { const WAIntro = require('./waIntro'); if (await WAIntro.discloseOnce(phone, { member: true })) waLog('ai_disclosure'); } catch (e) {}
  // Nicht-personenbezogener Nutzungszähler (nur Anzahl) für den Ops-Überblick.
  try { await require('./opsStat').bump('wa_inbound'); } catch (e) {}

  // 1) Identität: Der Webhook hat die Nummer bereits EINDEUTIG einem Mitglied zugeordnet
  //    (lib/waIdentity: gemerkte Verknüpfung, genau ein Magicline-Kunde mit laufendem
  //    Vertrag, oder per Geburtsdatum gewählt). Das reicht für Vertrag, Termine und
  //    Besuche – ohne Bestätigungs-Link. „verified" (früherer Link: Geburtsdatum + E-Mail)
  //    bleibt gültig und bringt die Gesundheits-Einwilligung schon mit.
  //    NIE WAAuth.setVerified für die Nummern-Erkennung: die Telefon-Hotline liest das
  //    als zweiten Faktor (Anruferkennungen sind fälschbar).
  const ver = await WAAuth.getVerified(phone);
  const verified = !!(ver && String(ver.memberId) === String(memberId));
  if (ver && !verified) waLog('verify_mismatch');
  if (verified) await WAAuth.touch(phone);
  // A-0428: Trainingsplan direkt in die Technogym-App (nach „Ja"-Knopf) auch für per Nummer erkannte
  //         Mitglieder; nur Plan-Zuweisung, KEIN zweiter Faktor für Hotline/Gesundheit/Dokumente.
  //         Schalter WA_PLAN_NUR_BESTAETIGT=1 = alter Stand (nur nach Bestätigungs-Link).
  const planOk = verified || (process.env.WA_PLAN_NUR_BESTAETIGT !== '1' && !/^wa/i.test(String(memberId)));
  await quietLog();   // Nachricht still ins Postfach – Team wird nur bei Eskalation alarmiert.

  let text = String(msg.text || '').trim();

  // 1a-M) A-0475 Lena-Menü (Schalter WA_MENUE / WA_MENUE_NUR): Knopf „☰ Menü“, Stichwort „Menü“/„Hilfe“ oder ein Menüpunkt → fester,
  //       vorbereiteter Weg (feste Antwort, feste Unterauswahl, Link vom System, Team) ohne Deutung. „weiter“-Punkte geben einen festen
  //       Auslöser-Satz an die vorhandenen Abläufe weiter (Bericht, Fragebogen, Plan-Dialog, Termin-Weg).
  let menueDaten = false;
  // 1a-F) A-0480 Folge-Knopf nach einem Link („Werte erklären“, „Plan anpassen“ …) → fester Auslöser-Satz für den vorhandenen Weg;
  //       die Nummer des „☰ Menü“-Knopfs öffnet das Menü.
  let menueMsg = msg;
  if ((text || msg.payload) && !msg.image) {
    try {
      const f = await require('./linkFolge').eingang({ text: text, payload: msg.payload || '' }, String(memberId));
      if (f && f.menue) menueMsg = Object.assign({}, msg, { payload: 'menu:open' });
      else if (f && f.text) {
        waLog('link_folge_knopf', { k: f.schluessel });
        try { await require('./opsStat').bump('wa_link_folge_' + f.schluessel); } catch (e) {}
        text = f.text;
        if (f.plan) { try { await require('./waPlanSchutz').openDialog(memberId, 'folge'); } catch (e) {} }
      }
    } catch (e) { waLog('link_folge_error', { name: String(e && e.name) }); }
  }
  if ((text || msg.payload) && !msg.image) {
    try {
      const me = await menueEingang(memberId, v, menueMsg, text, verified);
      if (me && me.fertig) return;
      if (me && me.text) {
        text = me.text; menueDaten = !!me.daten;
        if (me.plan) { try { await require('./waPlanSchutz').openDialog(memberId, 'menue'); } catch (e) {} }
      }
    } catch (e) { waLog('menue_error', { name: String(e && e.name) }); }
  }

  // 1a-0) Plan abgelaufen (A-0419, Schalter WA_PLAN_ABLAUF=1): Knopf „Termin buchen" / „Neuer Plan von Lena"
  //       der Vorlage fi_plan_ablauf_v1 → als normale Nachricht weiter (Termin-Weg bzw. Plan-Dialog ohne Wer-Frage).
  if (text) {
    const PA = require('./waPlanAblauf').turn({ text: text, payload: msg.payload || '' });
    if (PA.question) { waLog('plan_ablauf', { knopf: PA.which }); try { await require('./opsStat').bump('wa_plan_ablauf_' + PA.which); } catch (e) {} text = PA.question; if (require('./waPlanIntent').detect(text)) await require('./waPlanSchutz').openDialog(memberId, 'plan-ablauf'); }   // A-0456
  }

  // 1a-0a) A-0463 „Echte KI“: Antwortet das Mitglied auf eine offene Knopf-Frage eines Ablaufs frei statt per Knopf, wird die
  //        Antwort gedeutet (lib/waVerstehen): passende Option → gilt als Knopf (+ kurzer Satz, + Notiz); eigene Zwischenfrage →
  //        normal beantworten, danach stellt das System die Frage wieder; Später/Stopp → respektieren; unklar → nachfragen.
  //        Der Kennenlern-Fragebogen deutet selbst (kennt den Schritt). Betreuung: erst der Dienst (eigene Regeln wie „krank → Pause“),
  //        Deutung nur, wenn er die Antwort nicht versteht (unten, 1a-0d). Modell-geführte Abläufe (Termine) verstehen Freitext ohnehin.
  // 1a-0k) A-0470 Antwort-Knöpfe: Hat die Person einen von Lena angebotenen Knopf gedrückt (ID, exakter Titel oder Nummer), gilt der
  //         vorbereitete Schritt – ohne Deutung: feste Antwort (z. B. „Nein, danke“ auf ein Angebot) bzw. Team-Übergabe sofort, sonst
  //         geht der Titel mit Hinweis + vorgeladenen Daten direkt an das Modell. Eigener Text → normaler Weg (Vorbereitung verworfen).
  let knopf = null;
  if (text || msg.payload) {
    try {
      const K = require('./waKnoepfe');
      if (K.on()) {
        knopf = await K.treffer(memberId, { text: text, payload: msg.payload || '' });
        if (knopf) {
          waLog('knopf', { art: knopf.schritt.art, wie: knopf.wie });
          try { await require('./opsStat').bump('wa_knopf_' + knopf.schritt.art); } catch (e) {}
          text = knopf.option.title;
          if (knopf.schritt.art === 'antwort') {
            try { await WAC.clearOpen(memberId); } catch (e) {}
            await ownerReply(memberId, v.id, knopf.schritt.text, 'Lena', { fest: 'knopf' });
            return;
          }
          if (knopf.schritt.art === 'team') {
            try { await WAC.clearOpen(memberId); } catch (e) {}
            await teamAlert(memberId, v, knopf.option.title, 'Knopf „' + knopf.option.title + '“', 'mensch');
            await ownerReply(memberId, v.id, 'Alles klar – da hole ich am besten einen Kollegen aus dem Team dazu. Jemand meldet sich hier bei dir. 🙌', 'System');
            return;
          }
        }
      }
    } catch (e) { waLog('knopf_error', { name: String(e && e.name) }); }
  }

  // A-0515 Knopf-Regel: abgelaufene Auswahl (nur die Kennung kam an, kein offener Schritt dazu) → nie roh als Text, nie „verstehe ich nicht“
  if (!knopf && text && /^\s*(?:finn:q:\d{1,2}|opt_\d{1,2})\s*$/i.test(text) && !msg.image) {
    try {
      const KR = require('./knopfRegel');
      if (KR.fuer(phone)) {
        waLog('knopf_abgelaufen', {});
        try { await require('./opsStat').bump('wa_knopf_abgelaufen'); } catch (e) {}
        await ownerChoice(memberId, v.id, KR.TXT.abgelaufen, [Object.assign({}, KR.MENUE)], KR.TXT.abgelaufen, 'Lena', { geprueft: true, menueSchon: true, nurMenue: true, fest: 'abgelaufen' });
        return;
      }
    } catch (e) { waLog('abgelaufen_error', { name: String(e && e.name) }); }
  }

  // A-0583: Trainingsplan steigern auf Wunsch (Schalter WA_PLAN_PROGRESSION) – fester Dialog in lib/planProgression.js, vor allen anderen
  //   Plan-Wegen. Angelegt und getauscht wird erst nach „Ja, übernehmen“.
  if (text && !msg.image && !knopf && !menueDaten && (planOk || verified)) {
    try {
      const PG = require('./planProgression');
      const e1 = PG.on(phone) ? await PG.eingang({ memberId: memberId, phone: phone, text: text, vorgangId: v.id, verified: verified, messages: v.messages }) : null;
      if (e1) {
        waLog('plan_progression', { art: e1.ausfuehren ? 'uebernehmen' : e1.options ? 'frage' : 'text' });
        try { await WAC.clearOpen(memberId); } catch (e) {}
        const out1 = e1.ausfuehren ? await e1.ausfuehren() : e1;
        if (out1.options) await ownerChoice(memberId, v.id, out1.text, out1.options.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }), out1.text + '\n\n' + out1.options.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), 'Lena', { fest: 'progression', free: true });
        else await ownerReply(memberId, v.id, out1.text, 'Lena', { fest: 'plan' });
        return;
      }
    } catch (e) { waLog('plan_progression_error', { name: String(e && e.name) }); }
  }

  // A-0789 (Markus 28.12.): „Ich möchte mit Markus sprechen“ → Lena fragt nach dem Anliegen, gibt es weiter, bestätigt ohne Zusagen;
  //   EINE Zusammenfassung pro Gespräch für Markus (lib/markusWeiterleiten, Schalter WA_MARKUS_WEITER aus|beobachten|an).
  if (text && !msg.image && !knopf && !menueDaten && process.env.WA_MARKUS_WEITER) {
    try {
      const MW = require('./markusWeiterleiten');
      const mw = await MW.eingang({ key: 'wa:' + String(phone || memberId), kanal: 'whatsapp', text: text, name: (v.member && v.member.name) || '', phone: phone, nr: (v.member && v.member.nr) || null, vorgang: { m: memberId, id: v.id }, ref: v.ref || null });
      if (mw && mw.text) {
        waLog('markus_weiter', { stufe: mw.stufe });
        try { await WAC.clearOpen(memberId); } catch (e) {}
        await ownerReply(memberId, v.id, mw.text, 'Lena', { fest: 'markus' });
        return;
      }
    } catch (e) { waLog('markus_weiter_error', { name: String(e && e.name) }); }
  }

  // A-0526 (Markus 19.12. 19:44 „Ich will in meinem Trainingsplan keine Cardioübungen haben. Mach die bitte raus.“ → wieder „ans Team“):
  //   Der Wunsch, den VORHANDENEN Plan zu ändern, wird ZUERST erkannt – unabhängig vom Dialogzustand. Vorher deutete die Echte KI den Satz
  //   als Knopf „Ja, gern“ der alten Team-Frage, und die Wortliste kannte „Cardioübungen“/„Kardio“ nicht. Erster Weg: Wortliste
  //   (waPlanAendern.detect), zweiter Weg: KI-Absicht (waPlanAendern.absicht, nur wenn der Satz vom Plan handelt und keine Antwort auf die
  //   offene Frage ist). Erkannt → keine Deutung, kein Kennenlernen/Plan-Dialog/Selbstbedienung dazwischen, offene Frage gilt als erledigt,
  //   Aktions-Agent mit erzwungenem plan_aendern (Vorschlag + „Ja, so einstellen · Ändern · Nein“). Nur mit Schalter und nur erkannte Nummer.
  let aendernWish = false;   // A-0525/A-0526
  if (text && !msg.image && !knopf && !menueDaten) {
    try {
      const AE = require('./waPlanAendern');
      if (AE.on(memberId, { phone: phone }) && (planOk || verified) && !require('./waMitgliedsdaten').zeigtPlan(text)) {
        const hist0 = buildHistory(v, msg.text || text);
        if (AE.detect(text, hist0)) { aendernWish = true; waLog('plan_aendern_wish', { quelle: 'regel' }); }
        else if (AE.bezug(text)) {
          const st0 = await WAC.load(memberId); const of0 = WAC.offeneFrage(st0);
          if (!(of0 && WAC.answersOpen(text, of0)) && await AE.absicht(text, hist0)) { aendernWish = true; waLog('plan_aendern_wish', { quelle: 'ki' }); }
        }
        if (aendernWish) { try { await require('./opsStat').bump('wa_plan_aendern_wish'); } catch (e) {} }
      }
    } catch (e) { waLog('plan_aendern_error', { name: String(e && e.name) }); }
  }

  // A-0545: Plan wartet auf das Mitglied (kein Technogym-App-Konto bzw. Gewicht fehlt) → „fertig“, „Ist mein Plan schon da?“,
  //   „Plan ersetzen“ und das Gewicht fest beantworten (Zwischenmeldung, Prüfung beim Dienst, ehrliche Antwort) – nie „ein Trainer macht das“.
  if (text && !msg.image && !knopf && !menueDaten && !aendernWish && (planOk || verified)) {
    try {
      const PAK = require('./planAppKonto');
      if (PAK.on()) {
        const e0 = await PAK.eingang(memberId, text, v.id);
        if (e0) {
          waLog('plan_appkonto', { art: e0.ausfuehren ? 'pruefen' : 'status' });
          if (e0.zwischen) await ownerReply(memberId, v.id, e0.zwischen, 'System');
          const out0 = e0.ausfuehren ? await e0.ausfuehren() : e0;
          await ownerReply(memberId, v.id, out0.text, 'Lena', { fest: 'plan' });
          return;
        }
      }
    } catch (e) { waLog('plan_appkonto_error', { name: String(e && e.name) }); }
  }

  let kiFrage = false, kiSt = null, kiOffen = null;
  const deuteOffeneFrage = async function (offen) {   // → { fertig } | { text } | { kiFrage } | {}
    const fest = EK.fest(offen.label);
    const d = EK.meldetSich(text, offen.options) ? { art: 'spaeter', quelle: 'meldet_sich' } : await EK.deuten({ ablauf: offen.label, frage: offen.body, optionen: offen.options, text: text, frei: !!offen.free, verlauf: buildHistory(v, msg.text || text, kiSt && kiSt.neu) });
    waLog('echte_ki', { art: d.art, quelle: d.quelle, fest: fest, ablauf: fest ? offen.label : undefined });
    try { await require('./opsStat').bump('wa_echte_ki_' + d.art); } catch (e) {}
    const nochmal = async function () {
      const op = (offen.options || []).map(function (t, i) { return { id: 'opt_' + (i + 1), title: String(t) }; });
      if (!op.length) { const r0 = await ownerReply(memberId, v.id, offen.body, 'Lena', { fest: fest ? offen.label : '' }); try { await WAC.setOpen(memberId, offen.body, [], { label: offen.label, free: offen.free }); } catch (e) {} return r0; }   // Rückfrage ohne Knöpfe (Code)
      return ownerChoice(memberId, v.id, offen.body, op, offen.body + '\n\n' + op.map(function (o, i) { return (i + 1) + '. ' + o.title; }).join('\n'), 'Lena', { label: offen.label, free: offen.free, fest: fest ? offen.label : '' });
    };
    if (d.art === 'option' && d.titel) {
      const satz = EK.bestaetigung(d); if (satz) pendingAck.set(String(memberId), satz);
      if (d.notiz) { try { await WAC.note(memberId, 'notiz', d.notiz); } catch (e) {} }
      return { text: d.titel };   // gilt ab hier wie der angetippte Knopf
    }
    if (d.art === 'frage') {
      const parked = await WAC.park(memberId);
      if (parked) pendingResume.set(String(memberId), Object.assign({}, parked, { direkt: true }));
      return { kiFrage: true };
    }
    if (EK.meldetSich(text, offen.options) && !fest) { await WAC.clearOpen(memberId); await ownerReply(memberId, v.id, EK.TXT.meldetSich, 'Lena', { fest: offen.label || 'pause' }); return { fertig: true }; }   // A-0571: Thema beendet, Frage nicht wiederholen
    if (d.art === 'spaeter') { await WAC.park(memberId); await WAC.clearOpen(memberId); await ownerReply(memberId, v.id, EK.TXT.spaeter, 'Lena', { fest: offen.label }); return { fertig: true }; }
    if (d.art === 'stopp') { await WAC.clearOpen(memberId); await ownerReply(memberId, v.id, EK.TXT.stopp, 'Lena', { fest: offen.label }); return { fertig: true }; }
    if (fest && (d.art === 'unklar' || d.art === 'dank')) { pendingAck.set(String(memberId), d.art === 'dank' ? EK.TXT.dank : (d.antwort || EK.TXT.unklar)); await nochmal(); return { fertig: true }; }
    return {};   // frei/unklar/dank bei Modell-geführten Abläufen: normal weiter – das Modell versteht freie Antworten selbst
  };
  // Lohnt sich die Deutung? Später/Stopp/Dank immer (answersOpen hält kurze Aussagen sonst pauschal für Antworten); bei festen
  // Abläufen alles, was nicht exakt ein Knopf/eine Nummer/ein Code ist; bei Modell-Abläufen nur, was keine Antwort zu sein scheint.
  const kiLohnt = function (offen) {
    if (EK.meldetSich(text, offen.options)) return true;   // A-0571
    const s0 = EK.schnell(text); if (s0 && ['spaeter', 'stopp', 'dank'].indexOf(s0.art) >= 0) return true;
    if (EK.fest(offen.label)) {
      const t = String(text).trim(), op = offen.options || [];
      if (op.some(function (x) { return EK.norm(x) === EK.norm(t); })) return false;
      if (/^\d{1,2}$/.test(t) && Number(t) >= 1 && Number(t) <= op.length) return false;
      if (offen.label === 'code' && (/^[\d.\s/-]{6,12}$/.test(t) || (t.split(/\s+/).length < 3 && !/\?/.test(t)))) return false;   // Code/Geburtsdatum bzw. „ok“, „moment“ → normaler Weg
      return true;
    }
    return !WAC.answersOpen(text, offen);
  };
  // A-0728: Eine Terminabsage wird nie gedeutet, weder der Wunsch (sonst als „Stopp“ des offenen Ablaufs) noch das Ja/Nein auf die Rückfrage
  let ohneDeutung = false;
  try { const A = require('./waAbsage'); if (text && A.on(A.ctxFuer({ memberId: memberId, phone: phone }))) { const o0 = (await WAC.load(memberId)).open; ohneDeutung = A.wunsch(text) || !!(o0 && o0.label === A.LABEL); } } catch (e) {}
  if (text && !msg.image && EK.on() && !knopf && !aendernWish && !ohneDeutung) {   // A-0470: Knopf = eindeutige Antwort, keine Deutung nötig; A-0526: Planwunsch geht fest weiter
    try {
      kiSt = await WAC.load(memberId);
      kiOffen = WAC.offeneFrage(kiSt);
      const weiterWort = /^(?:ja,?\s*)?weiter[.!]*$|^sp[aä]ter[.!]*$/i.test(text);
      if (kiOffen && !EK.nativ(kiOffen.label) && kiOffen.label !== 'betreuung' && !WAC.istNeu(text) && !(kiSt.parked && weiterWort) && kiLohnt(kiOffen)) {
        const r = await deuteOffeneFrage(kiOffen);
        if (r.fertig) return;
        if (r.text) text = r.text;
        if (r.kiFrage) kiFrage = true;
      }
    } catch (e) { waLog('echte_ki_error', { name: String(e && e.name) }); }
  }

  // 1a-0b) Empfehlungen (A-0421, Schalter WA_EMPFEHLUNG=1): Knopf „Freund einladen" / „Später" der Vorlage fi_empfehlung_v1
  //        → Dank + fertiger Weiterleitungs-Text mit persönlichem Einladungslink bzw. kurze Bestätigung.
  if (text) {
    const EM = await require('./waEmpfehlung').turn({ memberId: memberId, text: text, payload: msg.payload || '' });
    if (EM.handled) {
      waLog('empfehlung', { knopf: EM.which });
      try { await require('./opsStat').bump('wa_empfehlung_' + EM.which); } catch (e) {}
      for (const t of EM.texts) await ownerReply(memberId, v.id, t, 'Lena', { fest: 'empfehlung' });
      return;
    }
  }

  // 1a-0c) Google-Bewertung (A-0423, Schalter WA_BEWERTUNG=1): Knopf „Jetzt bewerten" / „Später" der Vorlage fi_bewertung_v1
  //        → Dank + direkter Google-Bewertungslink bzw. kurze Bestätigung.
  if (text) {
    const BW = await require('./waBewertung').turn({ memberId: memberId, text: text, payload: msg.payload || '' });
    if (BW.handled) {
      waLog('bewertung', { knopf: BW.which });
      try { await require('./opsStat').bump('wa_bewertung_' + BW.which); } catch (e) {}
      for (const t of BW.texts) await ownerReply(memberId, v.id, t, 'Lena', { fest: 'bewertung' });
      return;
    }
  }

  // 1a-0d) Betreuung (A-0385 Etappe 2, Schalter WA_BETREUUNG=1): Antworten auf Onboarding-/Ernährungs-/Pause-Nachrichten.
  //        Der VPS-Dienst entscheidet; Plan-/Termin-Wunsch geht als normale Nachricht weiter (A-0379), alles andere bleibt bei Lena.
  if (text) {
    let BT = await require('./waBetreuung').turn({ memberId: memberId, text: text, payload: msg.payload || '' });
    // A-0463: der Dienst versteht die Antwort nicht, aber eine Betreuungs-Frage ist offen → deuten, Option erneut an den Dienst
    if (!BT.handled && !BT.question && !aendernWish && kiOffen && kiOffen.label === 'betreuung' && EK.on() && !WAC.istNeu(text) && kiLohnt(kiOffen)) {
      try {
        const r = await deuteOffeneFrage(kiOffen);
        if (r.fertig) return;
        if (r.kiFrage) kiFrage = true;
        if (r.text) { text = r.text; BT = await require('./waBetreuung').turn({ memberId: memberId, text: text, payload: '' }); }
      } catch (e) { waLog('echte_ki_error', { name: String(e && e.name) }); }
    }
    if (BT.stumm) waLog('betreuung_stumm', { aktion: BT.aktion || null });   // A-0459: Dienst sagte „erledigt“ ohne Text → Lena übernimmt
    if (BT.handled) {
      waLog('betreuung', { aktion: BT.aktion });
      try { await require('./opsStat').bump('wa_betreuung_' + (BT.aktion || 'antwort')); } catch (e) {}
      if (BT.texts.length && BT.buttons.length) {
        const body = BT.texts[0];
        await ownerChoice(memberId, v.id, body, BT.buttons.map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }), body + '\n\n' + BT.buttons.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), 'Lena', { label: 'betreuung', fest: 'betreuung' });
      } else { for (const t of BT.texts) await ownerReply(memberId, v.id, t, 'Lena', { fest: 'betreuung' }); }
      return;
    }
    if (BT.question) {
      waLog('betreuung', { aktion: 'uebergabe' }); if (BT.prefix) await ownerReply(memberId, v.id, BT.prefix, 'Lena', { fest: 'betreuung' }); text = BT.question;
      // A-0456: „Plan von Lena" aus der Willkommens-Betreuung (Edina 18.12.) → Plan-Gespräch fest wie beim Kennenlernen
      if (require('./waPlanIntent').detect(text)) { await require('./waPlanSchutz').openDialog(memberId, 'betreuung'); waLog('plan_dialog', { von: 'betreuung' }); }
    }
  }

  // 1a) Kennenlern-Fragebogen (A-0413, Schalter WA_KENNENLERNEN=1): Knopf-Antworten und „Fragebogen", „Profil zeigen/löschen".
  //     Eine freie Frage mitten im Fragebogen geht normal weiter (Stand bleibt gemerkt).
  if (text && !aendernWish) {   // A-0526: Planänderungs-Wunsch geht nicht in den Fragebogen
    const KL = require('./waKennenlernen');
    if (KL.on()) {
      const kl = await KL.turn({ memberId: memberId, text: text, payload: msg.payload || '', verlauf: buildHistory(v, msg.text || text) });
      if (kl.handled && kl.reply) {
        waLog('kennenlernen');
        if (kl.reply.options && kl.reply.options.length) await ownerChoice(memberId, v.id, kl.reply.body, kl.reply.options, kl.reply.body + '\n\n' + kl.reply.options.map(function (o, i) { return (i + 1) + '. ' + o.title; }).join('\n'), 'Lena', { label: 'kennenlernen', fest: 'kennenlernen' });
        else await ownerReply(memberId, v.id, kl.reply.body, 'Lena', { fest: 'kennenlernen' });
        return;
      }
      // A-0463: eigene Frage mitten im Fragebogen → normal beantworten, danach stellt das System die offene Frage wieder
      if (kl.zwischenfrage && kl.frage) {
        kiFrage = true;
        pendingResume.set(String(memberId), { label: 'kennenlernen', body: kl.frage.body, options: (kl.frage.options || []).map(function (o) { return o.title; }), free: false, direkt: true, at: Date.now() });
        waLog('kennenlernen_zwischenfrage');
      }
      if (kl.question) {
        if (kl.prefix) await ownerReply(memberId, v.id, kl.prefix, 'Lena', { fest: 'kennenlernen' });
        text = kl.question;
        // A-0456: „Plan von Lena" → alle Folgeantworten (Passt so, Zeit …) gehen fest an den Plan-Weg, nie an den allgemeinen Chat
        if (kl.question === KL.TXT.plan) { await require('./waPlanSchutz').openDialog(memberId, 'kennenlernen'); waLog('plan_dialog', { von: 'kennenlernen' }); }
      }
    }
  }

  // 1b) Gesundheitsdaten nur nach „Ja" im Chat (bzw. früherer Link-Bestätigung).
  let health = verified;
  if (text) {
    const hc = await require('./waHealth').turn({ phone: phone, memberId: memberId, text: text, verified: verified });
    if (hc.reply) await ownerReply(memberId, v.id, hc.reply, 'System');
    if (hc.stop) { waLog('health_consent', { step: hc.health ? 'on' : 'ask_or_off' }); return; }
    text = hc.question || text;
    health = !!hc.health;
  }

  // 1b') A-0448 (Nachtrag Markus 18.12.): Antwort auf die Code-/Geburtsdatum-Rückfrage vor persönlichen Daten prüfen.
  //      Passt sie, wird danach die ursprüngliche Frage beantwortet. Nur mit WA_MITGLIEDSDATEN=1, nur Nummern-Erkennung.
  let mdOk = false;
  if (text && planOk && !verified) {
    try {
      if (require('./waMitgliedsdaten').on()) {
        const mc = await require('./waMdCode').turn({ phone: phone, memberId: memberId, text: text });
        if (mc.reply) await ownerReply(memberId, v.id, mc.reply, 'System');
        if (mc.stop) { waLog('md_code', { step: 'nochmal' }); return; }
        if (mc.bestaetigt) waLog('md_code', { step: 'ok' });
        text = mc.question || text;
        mdOk = !!mc.ok;
      }
    } catch (e) { waLog('md_code_error', { name: String(e && e.name) }); }
  }

  // 1b'') A-0456: läuft ein Plan-Gespräch (ab „Plan von Lena"/Plan-Frage, 30 Min) und kommt eine kurze Antwort,
  //        geht sie fest an den Plan-Weg – egal wie die letzte Frage formuliert war.
  let planDialog = false;
  try { const PS = require('./waPlanSchutz'); planDialog = !!text && !msg.image && !aendernWish && PS.kurzeAntwort(text) && await PS.dialogOpen(memberId); } catch (e) {}   // A-0526: Änderungswunsch ist keine Kurzantwort im Plan-Gespräch
  if (planDialog) waLog('plan_dialog', { von: 'offen' });

  // 1c) Gesprächs-Zustand (A-0384): offene Frage, zuletzt Gesendetes, Sprachnachricht – für ALLE Wege unten.
  //     „Ja, weiter" / „Später" beantworten ein Weitermachen-Angebot; eine freie Frage mitten im Ablauf wird
  //     zuerst beantwortet (ownerReply hängt danach das Angebot an), die offene Frage bleibt gemerkt.
  let cstate = null, convContext = '', interrupted = false, absageWeg = false, absageAn = false;
  try {
    cstate = await WAC.load(memberId);
    const t0 = String(text || '').trim();
    // A-0446: „neu“ / „neues Gespräch“ → frischer Start (offene Fragen + Verlauf fürs Modell vergessen, Postfach bleibt)
    if (WAC.istNeu(t0)) {
      await WAC.neuStart(memberId);
      try { await require('./waPlanSchutz').closeDialog(memberId); } catch (e) {}   // A-0456
      waLog('neu');
      try { await require('./opsStat').bump('wa_neu'); } catch (e) {}
      await ownerReply(memberId, v.id, 'Alles klar, wir fangen neu an. 🙂 Worum geht es?', 'Lena', { fest: 'neustart' });
      return;
    }
    if (cstate.parked && /^(?:ja,?\s*|ok(?:ay)?,?\s*)?weiter(?:\s*gehts?)?[.!]*$/i.test(t0)) {   // A-0463: auch „weiter“ / „okay weiter“
      const p = await WAC.takeParked(memberId);
      if (p) {
        waLog('resume_yes');
        await ownerChoice(memberId, v.id, p.body, (p.options || []).map(function (t, i) { return { id: 'opt_' + (i + 1), title: t }; }), p.body + '\n\n' + (p.options || []).map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'), 'Lena', { fest: 'weitermachen', label: p.ablauf || p.label, free: p.free });
        return;
      }
    }
    if (cstate.parked && /^sp[aä]ter[.!]*$/i.test(t0)) {
      await WAC.takeParked(memberId);
      waLog('resume_no');
      await ownerReply(memberId, v.id, 'Alles klar – sag einfach Bescheid, wenn wir weitermachen sollen. 🙂', 'Lena', { fest: 'weitermachen' });
      return;
    }
    interrupted = kiFrage || (!!text && !planDialog && !require('./waPlanIntent').detect(text) && WAC.isInterruption(cstate, text));   // A-0463: Zwischenfrage laut Deutung
    // A-0526: ein Änderungswunsch am Plan ersetzt eine offene Knopf-Frage (z. B. „Ja, gern / Nein, danke“ einer alten Team-Übergabe) – nicht parken,
    //         nicht nachher „Sollen wir bei deinem Trainingsplan weitermachen?“ anhängen; der Vorschlag stellt gleich seine eigene Frage.
    if (aendernWish) { interrupted = false; if (cstate && cstate.open) { cstate.open = null; cstate.parked = null; try { await WAC.clearOpen(memberId); } catch (e) {} waLog('plan_aendern_offen_geloescht'); } }
    convContext = WAC.render(cstate, { voice: !!msg.voice });
    try { const ub = require('./waUebergabe').kontext(v); if (ub) { convContext = convContext ? (convContext + '\n' + ub) : ('GESPRÄCHSZUSTAND (vom System geführt, verlässlicher als der Verlauf):\n' + ub); waLog('uebergabe_aktiv'); } } catch (e) {}   // A-0483: weitergeleitet ≠ übernommen – Lena bleibt da
    if (knopf) { const kz = require('./waKnoepfe').kontext(knopf); if (kz) convContext = convContext ? (convContext + '\n' + kz) : ('GESPRÄCHSZUSTAND (vom System geführt, verlässlicher als der Verlauf):\n' + kz); }   // A-0470
    // A-0728: Wer einen Termin absagen will, bekommt keine alte Nebenfrage angehängt (25.12.: Mitgliedschaftsbestätigung mitten in der Antwort)
    try {
      const A = require('./waAbsage');
      absageAn = A.on(A.ctxFuer({ memberId: memberId, phone: phone }));
      if (absageAn) {
        absageWeg = !msg.image && (A.wunsch(text) || /^finn:(?:ok|no):/.test(String(msg.payload || '')) || !!(cstate.open && cstate.open.label === A.LABEL && WAC.answersOpen(text, cstate.open)));
        if (absageWeg) { interrupted = false; pendingResume.delete(String(memberId)); if (cstate.open && cstate.open.label !== A.LABEL) await WAC.clearOpen(memberId); waLog('absage_weg'); }
      }
    } catch (e) {}
    if (interrupted) { if (!pendingResume.has(String(memberId))) { const parked = await WAC.park(memberId); if (parked) pendingResume.set(String(memberId), parked); } waLog('interrupt'); }
    else if (cstate.open && WAC.answersOpen(text, cstate.open)) await WAC.clearOpen(memberId);
    { const p = pendingResume.get(String(memberId)); if (p && absageAn) p.rein = true; }   // A-0728: nur die Frage selbst merken, sonst schachteln sich „Und zurück zu unserer Frage“-Texte
  } catch (e) { waLog('ctx_error', { name: String(e && e.name) }); }
  const hist = buildHistory(v, msg.text || text, cstate && cstate.neu);
  try { require('./ueberLena').kontext(memberId, { verlauf: hist, frage: text || msg.text }); } catch (e) {}   // A-0458

  // 1d) A-0454 (Schalter WA_BESCHWERDEN): Antwort auf Lenas Beschwerde-Vorschlag („Ja, hinterlegen“ / „Nein“) – fest, ohne
  //     Modell, vor Concierge und Team-Übergabe. Nur ein Ja auf GENAU diese Frage (letzte Lena-Nachricht, Verlauf ohne die
  //     aktuelle Nachricht) schreibt in MyWellness; Zwischenmeldung, weil der Dienst bis ~1 Minute braucht.
  let bsWish = false;
  if (text && !msg.image) {
    try {
      const BS = require('./waBeschwerden');
      if (BS.on()) {
        const bs = await BS.step({ memberId: memberId, text: text, history: hist, vorgangId: v.id, health: health, verified: verified, planOk: planOk, mdOk: mdOk, phone: phone, frage: text,
          say: function (t) { return ownerReply(memberId, v.id, t, 'System'); } });
        if (bs && bs.handled) {
          waLog('beschwerde', { schritt: 'antwort' });
          if (bs.buttons) await ownerChoice(memberId, v.id, bs.buttons.body, bs.buttons.options, bs.text, 'Lena');
          else await ownerReply(memberId, v.id, bs.text, 'Lena');
          return;
        }
        // Wunsch „Beschwerden hinterlegen/ändern/entfernen/lesen“ → Aktions-Agent (nicht Concierge, nicht Team-Übergabe wegen „beschwer“)
        bsWish = !aendernWish && (planOk || verified) && BS.detect(text);   // A-0526: „Cardio raus, Knie tut weh“ bleibt ein Planwunsch (Beschwerde geht ins Werkzeug)
        if (bsWish) waLog('beschwerde', { schritt: 'wunsch' });
      }
    } catch (e) { waLog('beschwerde_error', { name: String(e && e.name) }); }
  }

  // 1e) A-0484 (Schalter WA_FEEDBACK=1): Kunden-Feedback (Lob, Kritik, Idee, „Wo kann ich Feedback geben?“) nimmt Lena selbst auf –
  //     höchstens eine Rückfrage, Zusammenfassung, still ablegen (KEIN Team-Alarm, keine Übergabe, keine Push). Echte Beschwerden mit
  //     Schaden/Geld/Recht/Gesundheit/Vorfall und der Wunsch nach einem Menschen kommen hier als null zurück und gehen den alten Weg.
  if (text && !msg.image && !bsWish) {
    try {
      const FB = require('./waFeedback');
      if (FB.on()) {
        const fb = await FB.step({ key: 'm' + memberId, text: text, kanal: require('./kanal').name(), typ: 'mitglied', id: memberId, vorgangId: v.id });
        if (fb && fb.handled) {
          waLog('feedback', { schritt: fb.eintrag ? 'abgelegt' : 'dialog' });
          try { await require('./opsStat').bump(fb.eintrag ? 'wa_feedback_saved' : 'wa_feedback_dialog'); } catch (e) {}
          if (fb.buttons) await ownerChoice(memberId, v.id, fb.buttons.body, fb.buttons.options, fb.text, 'Lena', { fest: 'feedback' });
          else await ownerReply(memberId, v.id, fb.text, 'Lena', { fest: 'feedback' });
          return;
        }
        if (fb && fb.abgelegt) waLog('feedback', { schritt: 'abgelegt_weiter' });
      }
    } catch (e) { waLog('feedback_error', { name: String(e && e.name) }); }
  }

  // 2) Foto? -> Mahlzeit auswerten und ins Ernährungstagebuch eintragen.
  // A-0472 (Schalter WA_BILDER=1): Lena sieht sich jedes Foto (+ Bildunterschrift) an. Mahlzeit, Gerät/Übung, Screenshot,
  //   Rechnung/Vertrag/Mail, Sonstiges → Bildinhalt als Nachricht in den normalen Gesprächsweg unten (gleiche Rolle/Regeln);
  //   Messausdruck nur mit Gesundheits-Einwilligung; Attest → Ruhezeit-Link; Ausweis/Bank/Unpassendes → feste Antwort.
  //   Mehrere Fotos kurz hintereinander: nur der letzte Aufruf antwortet (für alle). Das Bild wird nirgends gespeichert.
  if (msg.image && require('./waBild').on()) {
    waLog('photo_in', { weg: 'bild' });
    if (!(await M.rateLimit('wa-photo:' + memberId, 20, 3600))) {
      await ownerReply(memberId, v.id, 'Das waren gerade viele Fotos – magst du es in ein paar Minuten nochmal versuchen? 🙏', 'System');
      return;
    }
    // Foto ohne Text: oben lief keine Einwilligungs-Prüfung (nur bei Text) → hier nachholen, sonst gälte „nicht erlaubt“
    let bildHealth = health;
    if (!bildHealth && !text) { try { bildHealth = await require('./waHealth').has(phone, memberId); } catch (e) {} }
    let br = null;
    try {
      br = await require('./waBild').schritt({
        memberId: memberId, msg: msg, health: !!bildHealth,
        say: function (t) { return ownerReply(memberId, v.id, t, 'System', { fest: 'bild' }); },
        selbst: function (action) { return require('./waSelfService').reply({ memberId: memberId, action: action, verified: verified }); },
      });
    } catch (e) { waLog('bild_error', { name: String(e && e.name) }); }
    if (br && br.still) return;
    if (!br) { await ownerReply(memberId, v.id, require('./waBild').TXT.fehler, 'System', { fest: 'bild' }); return; }
    if (br.antwort) {
      if (br.link && br.link.url) { try { require('./ueberLena').beleg(memberId, 'selbstservice_link', { thema: 'pause' }, { ok: true, url: br.link.url }); } catch (e) {} }
      await ownerReply(memberId, v.id, br.antwort, 'System', { fest: 'bild' });
      return;
    }
    if (br.einwilligung) {
      // wie waHealth: Rückfrage stellen, die Folge-Nachricht nach „Ja“ merken (30 Min). Das Foto selbst wird nicht gemerkt.
      try { await require('./finn/kv').set('wa:hcask:' + String(phone || '').replace(/[^\d]/g, ''), { memberId: String(memberId), q: 'Ja – ich schicke dir mein Foto vom Messausdruck gleich nochmal, damit du die Werte ablesen kannst.', at: Date.now() }, 30 * 60); } catch (e) {}
      await ownerReply(memberId, v.id, 'Auf deinem Foto sind Körper- bzw. Messwerte – die lese ich nur mit deinem Einverständnis aus. Wenn du zustimmst, schick mir das Foto danach einfach nochmal.\n\n' + require('./waHealth').CONSENT_TEXT, 'System', { fest: 'bild' });
      waLog('health_consent', { step: 'ask', von: 'bild' });
      return;
    }
    // A-0691: Foto eines Kündigungsschreibens. Lena kann daraus weder eine Kündigung ausführen noch bestätigen (im Test wurde
    // aus dem Foto „deine Mitgliedschaft ist gekündigt – das ist deine Kündigungsbestätigung“). Feste Antwort + Hinweis ans Team.
    if (br.text && require('./waBild').kuendigungsFoto && require('./waBild').kuendigungsFoto(br)) {
      waLog('bild_kuendigung', {});
      try { await Inbox.alertTeam(memberId, v.id, { code: 'kuendigung_foto', notiz: 'Foto eines Kündigungsschreibens im Chat (Bild wird nicht gespeichert) – bitte mit dem Mitglied klären' }); } catch (e) {}
      await ownerReply(memberId, v.id, require('./waBild').TXT.kuendigungsFoto, 'System', { fest: 'bild' });
      return;
    }
    if (br.text) {
      // Über-Lena: Bildinhalt ist Beleg (sonst hielte sie „Auf deinem Foto sehe ich …“ für erfunden)
      try { const UL = require('./ueberLena'); UL.kontext(memberId, { frage: br.text }); UL.beleg(memberId, 'foto_ansehen', { arten: br.arten }, { ok: true, inhalt: br.text }); } catch (e) {}
      text = br.text; health = !!bildHealth;   // weiter wie eine normale Nachricht (Selbstbedienung, Concierge, Werte-/Gesamtbild-Weg, Coach)
      try { await WAC.note(memberId, 'foto', 'Mitglied hat ' + (br.arten && br.arten.length > 1 ? br.arten.length + ' Fotos' : 'ein Foto') + ' geschickt (' + (br.arten || []).join(', ') + ')'); } catch (e) {}
    }
  } else if (msg.image) {
    waLog('photo_in');
    // Ohne sichtbares Ernährungsmodul wird nichts ins App-Tagebuch geschrieben –
    // das Mitglied könnte es nirgends sehen. Stattdessen den Partner nennen.
    if (!require('./features').ernOn()) {
      const EM = require('./ernModul');
      waLog('photo_ern_off');
      await ownerReply(memberId, v.id, 'Ein Ernährungstagebuch mit Fotos gibt es bei uns nicht. Für deinen persönlichen Ernährungsplan nutze das kostenlose Ernährungsmodul in der Fit-Inn-App – so geht\'s: ' + EM.SEITE + '. Bei allem anderen helfe ich dir hier gern weiter. 🙂', 'System');
      return;
    }
    if (!(await M.rateLimit('wa-photo:' + memberId, 20, 3600))) {
      await ownerReply(memberId, v.id, 'Das waren gerade viele Fotos – magst du es in ein paar Minuten nochmal versuchen? 🙏', 'System');
      return;
    }
    const WA = require('./whatsapp');
    let media = null; try { media = await WA.fetchMedia(msg.image); } catch (e) {}
    let done = null;
    if (media && media.base64) { try { const WAAgent = require('./waAgent'); done = await WAAgent.logFoodPhoto({ req: req, memberId: memberId, base64: media.base64, mediaType: media.mediaType }); } catch (e) {} }
    waLog(done && done.handled ? 'photo' : 'photo_failed');
    await ownerReply(memberId, v.id, (done && done.handled && done.text) ? done.text : 'Ich konnte das Foto leider nicht laden – magst du kurz beschreiben, was du gegessen hast? Dann trage ich es ein. 📷', 'Lena');
    return;
  }

  // 2a-0) Dokumente direkt im Chat (A-0395): Teilnahme-/Mitgliedschaftsbestätigung, Vertragskopie
  //       als WhatsApp-Dokument (Einmal-Link, 10 Min) statt Mail; „per Mail" bleibt auf Wunsch.
  //       Vor dem Selbst-Service, damit der Wunsch nicht nur einen Link bekommt. WA_DOC=0 = alter Weg.
  if (text && !aendernWish && !msg.image) {   // A-0691: nie aus einer Bildbeschreibung einen Dokument-Wunsch ableiten
    try {
      const WaDoc = require('./waDoc');
      const want = WaDoc.enabled() ? WaDoc.detect(text) : null;
      if (want) {
        // Vertragskopie nur mit frischer Bestätigung (≤ 24 h, A-0395 Teil 2); sonst geht sie wie bisher nur an die hinterlegte Adresse.
        const dr = await WaDoc.deliver({ memberId: memberId, phone: phone, kind: want.kind, range: want.range, year: want.year, mail: want.mail, verified: verified && require('./chatAuth').waFresh(ver) });
        waLog('doc', { kind: want.kind, ch: dr.channel, ok: !!dr.ok, why: dr.why || null });
        try { await require('./opsStat').bump('wa_doc_' + want.kind + '_' + dr.channel); } catch (e) {}
        if (dr.channel === 'whatsapp') {
          try { await Inbox.appendSend(memberId, v.id, { text: '📎 ' + WaDoc.KINDS[want.kind].label + ' (' + dr.summary + ') als WhatsApp-Dokument gesendet', author: 'Lena', sid: dr.sid || undefined }); } catch (e) {}
        } else if (dr.text) {
          await ownerReply(memberId, v.id, dr.text, 'Lena');
        }
        return;
      }
    } catch (e) { waLog('doc_error', { name: String(e && e.name) }); }
  }

  // 2a-1) Angemeldeter Link in den Mitgliederbereich (A-0395 Teil 2): einmalig, 30 Min, an dieses Mitglied gebunden.
  if (text && !aendernWish && process.env.WA_LINK_ONCE !== '0') {
    try {
      const CA = require('./chatAuth');
      if (CA.waLinkWant(text)) {
        const lr = await CA.waLinkReply(memberId);
        waLog('member_link', { ok: !!lr.ok });
        await ownerReply(memberId, v.id, lr.text, 'Lena');
        return;
      }
    } catch (e) { waLog('member_link_error', { name: String(e && e.name) }); }
  }

  // 2a) Selbst-Service (A-0337): Kündigung, Bankverbindung, Adresse/Kontakt, Ruhezeit,
  //     Unterlagen -> kurze Erklärung + persönlicher Link in den Mitgliederbereich
  //     (Geburtsdatum-gesichert, einmalig). Heikles bleibt beim Team (HARD hat Vorrang).
  //     Klappt der Link nicht (Limit, kein Speicher), läuft der bisherige Weg weiter.
  //     Abschaltbar ohne Code-Änderung: WA_SELFSERVICE=0 (+ Redeploy in Vercel).
  if (text && !aendernWish && process.env.WA_SELFSERVICE !== '0') {
    try {
      const SS = require('./waSelfService');
      let action = SS.detect(text), neu = false;
      // A-0468 (18.12. 22:05 „Brauche einen neuen Link“ → ans Team): Folgebitte → neuer Link zum zuletzt geschickten Thema
      if (!action && SS.folgeLink(text)) { action = await SS.letzte(memberId); neu = !!action; }
      if (action) {
        const ss = await SS.reply({ memberId: memberId, action: action, verified: verified, neu: neu });
        if (ss && ss.ok) {
          waLog('selfservice', { action: action, neu: neu || undefined });
          try { await require('./opsStat').bump('wa_selfservice_' + action); } catch (e) {}
          // A-0468 (18.12. 22:03): die Über-Lena hielt den echten Link für „erfunden“ und schrieb „ruf uns an“ → Link ist Beleg
          if (ss.url) { try { require('./ueberLena').beleg(memberId, 'selbstservice_link', { thema: action }, { ok: true, url: ss.url }); } catch (e) {} }
          await ownerReply(memberId, v.id, ss.text, 'Lena', { fest: 'Selbstbedienungs-Link' });
          try { await WAC.note(memberId, 'link', 'Persönlichen Link zum Thema „' + action + '“ geschickt (einmalig, Geburtsdatum-gesichert, 7 Tage gültig)'); } catch (e) {}
          return;
        }
        waLog('selfservice_failed', { action: action, err: (ss && ss.error) || null });
      }
    } catch (e) { waLog('selfservice_error', { name: String(e && e.name) }); }
  }

  // 2a'') A-0482 „Dein Fit-Inn-Jahr“ (Schalter WA_RUECKBLICK=markus|1): Jahresrückblick, „Keinen Rückblick mehr“, „Rückblick wieder an“ –
  //       fester Ablauf ohne Modell (Code-Schritt, Zwischenmeldung, Rückblick berechnen + verschlüsselt speichern, Link nur als fester Text).
  if (text) {
    try {
      const RB = require('./waRueckblick');
      if (RB.on() && !bsWish && !aendernWish && (verified || planOk) && (RB.detect(text) || RB.detectAus(text) || RB.detectAn(text))) {
        waLog('rueckblick_wish');
        const rr = await RB.eingang(memberId, text, { verified: verified, planOk: planOk, health: health === true, mdOk: mdOk, phone: phone, kanal: 'whatsapp', frage: text },
          async function (z) { await ownerReply(memberId, v.id, z, 'System'); });
        if (rr && rr.text) {
          if (rr.url) { try { require('./ueberLena').beleg(memberId, 'selbstservice_link', { thema: 'rueckblick' }, { ok: true, url: rr.url }); } catch (e) {} }
          await ownerReply(memberId, v.id, rr.text, rr.ok ? 'Lena' : 'System', { fest: rr.code ? 'Code' : (rr.url ? 'Rückblick' : 'Rückblick-Hinweis') });
          if (rr.ok && rr.url) { try { await WAC.note(memberId, 'link', 'Persönlichen Jahresrückblick als Link geschickt (7 Tage mehrfach nutzbar, Geburtsdatum-gesichert)'); } catch (e) {} }
          return;
        }
      }
    } catch (e) { waLog('rueckblick_error', { name: String(e && e.name) }); }
  }

  // 2a') A-0474 „Mein Fit-Inn-Bericht“ (Schalter WA_BERICHT): fester Ablauf ohne Modell – Code-Schritt, Zwischenmeldung,
  //      Bericht bauen + verschlüsselt speichern, Einmal-Link als fester Text (das Modell tippt ihn nie ab). Die
  //      Gesundheits-Einwilligung fragt lib/waHealth vorher; ohne sie entsteht der Bericht ohne Körperwerte/Beschwerden.
  if (text) {
    try {
      const WB = require('./waBericht');
      if (WB.on() && !bsWish && !aendernWish && WB.detect(text) && (verified || planOk)) {
        waLog('bericht_wish', { health: !!health });
        const rb = await WB.anfordern(memberId, { verified: verified, planOk: planOk, health: health === true, mdOk: mdOk, phone: phone, kanal: 'whatsapp', frage: text },
          async function (z) { await ownerReply(memberId, v.id, z, 'System'); });
        if (rb && rb.text) {
          if (rb.url) { try { require('./ueberLena').beleg(memberId, 'selbstservice_link', { thema: 'report' }, { ok: true, url: rb.url }); } catch (e) {} }
          await ownerReply(memberId, v.id, rb.text, rb.ok ? 'Lena' : 'System', { fest: rb.code ? 'Code' : 'Bericht' });
          if (rb.ok) { try { await WAC.note(memberId, 'link', 'Persönlichen Fit-Inn-Bericht als Link geschickt (7 Tage mehrfach nutzbar, Geburtsdatum-gesichert)'); } catch (e) {} }
          return;
        }
      }
    } catch (e) { waLog('bericht_error', { name: String(e && e.name) }); }
  }

  // 2b) Lena-Agenten (FINN_AGENTS=1): Routing, Werkzeuge mit Bestätigung per Button, Übergabe
  //     mit Kontext – im bestehenden Vorgang des Threads. Heikle Themen eskaliert der
  //     Orchestrator selbst. Antwortet er nicht (keine KI/Fehler), läuft der bisherige Weg.
  // A-0571: Im Gespräch wird gerade ein Termin gesucht und die Nachricht nennt Tag/Uhrzeit → Termin-Agent mit Kalender, nie der Werte-Weg
  // (22.12.: „… 9:30 Uhr wäre super“ landete über den App-Verweis bei den Mitgliedsdaten → „noch nicht im Kalender nachgeschaut“).
  let terminKontext = false;
  try {
    const davor = hist.slice(-4).map(function (h) { return String((h && h.text) || ''); }).join('\n');
    terminKontext = require('./terminPruefung').on() && require('./finn/router').isTerminAngabe(text) && (/\btermin|\bkalender\b|\bausgebucht\b/i.test(davor) || /\btermin/i.test(text));
  } catch (e) {}
  let dataWish = false;   // A-0448/A-0462: Frage nach EIGENEN Daten → Werte-Weg (Aktions-Agent), nie Concierge/Coach
  let ganzWish = null;   // A-0467: Thema, wenn Lena vor der Antwort das Gesamtbild laden soll
  try {
    const Channels = require('./finn/channels');
    // A-0371: Trainingsplan-Wunsch (und Folgeantworten) gehen an den Aktions-Agenten (plan_send), nicht an den Concierge.
    // A-0419: per Knopf umgeschriebener Plan-Wunsch (text ≠ Original) zählt auch – sonst landete er beim Concierge.
    const planWish = planDialog || require('./waPlanIntent').wanted(require('./waPlanIntent').prior(hist, msg.text || text), msg.text || text)
      || (text !== String(msg.text || '').trim() && require('./waPlanIntent').detect(text));
    // A-0525 (Markus 19.12. 19:07 „Nein, du sollst Cardio aus meinem Plan nehmen“ → „ans Team“): Wunsch, den VORHANDENEN Plan zu ändern
    // (Schalter WA_PLAN_AENDERN, nur erkannte Nummer) geht fest an den Aktions-Agenten (plan_aendern erzwungen) – nicht an Concierge/Werte-Weg.
    if (!aendernWish) { try { const AE = require('./waPlanAendern'); aendernWish = !!text && !msg.image && !bsWish && (planOk || verified) && AE.on(memberId, { phone: phone }) && AE.detect(msg.text || text, hist); if (aendernWish) waLog('plan_aendern_wish', { quelle: 'spaet' }); } catch (e) {} }
    if (aendernWish && bsWish) bsWish = false;   // A-0526: Planänderung hat Vorrang vor dem Beschwerden-Werkzeug (der Beschwerde-Hinweis kommt im Werkzeug selbst)
    // A-0425: Produktwunsch (Schalter WA_SHOP_EMPFEHLUNG) geht ebenfalls an den Aktions-Agenten (shop_products) –
    // der Concierge kennt keine Live-Preise/Kauf-Links.
    let shopWish = false;
    try { const SE = require('./waShopEmpfehlung'); shopWish = SE.on() && (SE.detect(text) || await SE.wanted(text, memberId)); } catch (e) {}   // A-0495: auch laufende Produktberatung
    if (shopWish) waLog('shop_wish');
    // A-0448: Frage nach EIGENEN Daten (Plan/Übungen, Erfolge, Körperanalyse, Vertrag …) → Aktions-Agent mit den
    // Mitgliedsdaten-Werkzeugen; der Concierge kennt sie nicht. Nur mit Schalter WA_MITGLIEDSDATEN=1 und sicher erkannt.
    // A-0462 (Markus 18.12. 20:11 „Schau bitte nochmal nach meinen Kraftwerten“ landete beim Concierge): auch gebeugte
    // Formen, „nochmal nachschauen“ und kurze Folgebitten nach einer Werte-Antwort zählen als Daten-Wunsch.
    try { const MD = require('./waMitgliedsdaten'); if (MD.on() && (planOk || verified)) { if (MD.detect(text)) dataWish = true; else if (MD.folgeWunsch(hist, text)) { dataWish = true; waLog('md_folge'); } } } catch (e) {}
    if (aendernWish) dataWish = false;   // A-0525: Planänderung ist kein Werte-Wunsch
    if (menueDaten && !dataWish && !aendernWish) { try { if (require('./waMitgliedsdaten').on() && (planOk || verified)) dataWish = true; } catch (e) {} }   // A-0475 „Plan ansehen“
    if (dataWish) waLog('md_wish');
    // A-0467 (Markus 18.12.: „immer das Große und Ganze sehen“): Frage zu Körper/Werten/Fortschritt/Training/Ernährung – oder die
    // Antwort auf Lenas Gesamtbild-Rückfrage – geht als Werte-Weg mit Gesamtbild an den Aktions-Agenten. Plan-Wunsch, Beschwerden
    // und ausdrückliche Produktwünsche behalten ihren eigenen Weg.
    try {
      const GZ = require('./waGanzheitlich'); const MD = require('./waMitgliedsdaten');
      if (GZ.on() && MD.on() && (planOk || verified) && !bsWish && !planWish && !aendernWish && !(shopWish && require('./waShopEmpfehlung').explicit(text))) {
        let th = GZ.detect(text);
        if (!th) { th = await GZ.offeneFrage(memberId, text); if (th) waLog('gz_folge'); }
        if (th) { ganzWish = th; dataWish = true; waLog('gz_wish', { thema: th }); }
      }
    } catch (e) {}
    // A-0454: Beschwerden-Wunsch (bsWish, oben) geht ebenfalls am Concierge vorbei.
    if (absageWeg) { bsWish = false; aendernWish = false; dataWish = false; ganzWish = null; shopWish = false; interrupted = true; terminKontext = true; }   // A-0728: fester Weg zum Termin-Bereich, auch neben einem offenen Plan-Gespräch
    if (!bsWish && !aendernWish && Channels.agentsOn() && (interrupted || !planWish) && !dataWish && !shopWish) {
      const fa = await Channels.whatsapp({ memberId: memberId, vorgang: v, text: text, phone: phone, history: hist, noHealth: !health, payload: msg.payload || '', convContext: convContext, terminKontext: terminKontext,
        live: knopf ? require('./waKnoepfe').vorgeladen(memberId) : null });   // A-0470: vorgeladene Mitgliedsdaten nach Knopf
      // A-0456: meldet der Concierge (ohne Plan-Werkzeug) „Plan fertig", geht die Nachricht NICHT raus – stattdessen der echte Plan-Weg.
      let umleiten = false;
      try { const PS = require('./waPlanSchutz'); umleiten = !!(fa && fa.handled && !fa.buttons && fa.text && PS.on() && PS.claims(fa.text) && !(await PS.okRecently(memberId))); } catch (e) {}
      // A-0462: verweist der Concierge (ohne Werte-Werkzeug) für eigene Werte/Plan auf die Technogym-/Fit-Inn-App oder gibt den
      // Marker [[werte]] aus, geht das NICHT raus – Lena liest die Werte selbst (Werte-Weg unten).
      let werteUmleiten = false;
      try { const MD = require('./waMitgliedsdaten'); werteUmleiten = !umleiten && !terminKontext && !!(fa && fa.handled && !fa.buttons && fa.text && MD.on() && (planOk || verified) && (/\[\[\s*werte\s*\]\]/i.test(fa.text) || MD.appVerweis(fa.text))); } catch (e) {}
      if (umleiten) { waLog('plan_claim_reroute'); try { await require('./opsStat').bump('wa_plan_claim_reroute'); } catch (e) {} planDialog = true; }
      else if (werteUmleiten) { waLog('md_app_reroute', { agent: fa.agent }); try { await require('./opsStat').bump('wa_md_app_reroute'); } catch (e) {} dataWish = true; }
      else if (fa && fa.handled) {
        try { await require('./opsStat').bump('wa_finn_' + (fa.buttons ? 'confirm' : 'answered')); } catch (e) {}
        if (fa.done && fa.tool && fa.text) { try { await WAC.note(memberId, String(fa.tool), String(fa.text).replace(/\s+/g, ' ')); } catch (e) {} }
        if (fa.fest === 'absage') {   // A-0728: geprüfter fester Text, unverändert und ohne Anhang
          waLog(fa.buttons ? 'absage_frage' : 'absage_antwort', { ok: !!fa.done });
          if (fa.buttons) await ownerChoice(memberId, v.id, fa.buttons.body, fa.buttons.options, fa.text, 'Lena', { fest: 'termin', label: require('./waAbsage').LABEL, geprueft: true });
          else { try { await WAC.clearOpen(memberId); } catch (e) {} await sendeDirekt(memberId, v.id, fa.text, 'Lena'); }
          return;
        }
        if (!fa.buttons && !fa.handoff) { const vh = await verschiebeHilfe(memberId, v, text, hist, fa.text); if (vh) { waLog('finn_answered', { agent: fa.agent }); await ownerReply(memberId, v.id, vh, 'Lena', { fest: 'termin' }); return; } }   // A-0571
        if (fa.buttons) { waLog('finn_confirm', { agent: fa.agent }); await ownerChoice(memberId, v.id, fa.buttons.body, fa.buttons.options, fa.text, 'Lena'); }
        else { waLog('finn_answered', { agent: fa.agent }); if (fa.text) await ownerReply(memberId, v.id, fa.text, 'Lena'); }
        return;
      }
      if (!umleiten) waLog('finn_passthrough', { err: (fa && fa.error) || null });
    }
  } catch (e) { waLog('finn_error', { name: String(e && e.name) }); }

  // 3) Verifiziert: heikle/nach außen wirkende Themen -> Übergabe an einen Menschen (E-Mail ans Team).
  if (!bsWish && needsEscalation(text)) {
    waLog('escalate');
    try { await require('./opsStat').bump('wa_escalate'); } catch (e) {}
    await teamAlert(memberId, v, text, 'heikles Thema', 'heikel');
    await ownerReply(memberId, v.id, 'Alles klar – da hole ich am besten einen Kollegen aus dem Team dazu. Jemand meldet sich hier bei dir. 🙌', 'System');
    return;
  }
  if (!(await M.rateLimit('wa-ai:' + memberId, 30, 3600))) {
    waLog('ai_ratelimited');
    await ownerReply(memberId, v.id, 'Ich hab gerade ganz schön viele Nachrichten von dir – magst du es in ein paar Minuten nochmal versuchen? 🙏', 'System');
    return;
  }
  // 2a) Erst eine echte App-AKTION versuchen (Essen/Wasser tracken, Termine, Gewicht, Training …).
  //     Der bisherige Thread-Verlauf geht als Kontext mit, damit mehrstufige Abläufe
  //     (z. B. Terminbuchung) über mehrere WhatsApp-Nachrichten hinweg funktionieren –
  //     eine kurze Folgeantwort wie „2" oder ein angetippter Button wird als Auswahl erkannt.
  // A-0462: Werte aus MyWellness brauchen kalt ~15 s → kurze Zwischenmeldung (nur wenn noch nichts gemerkt ist).
  if (dataWish) { try { const z = ganzWish ? await require('./waGanzheitlich').zwischenmeldung(memberId) : await require('./waMitgliedsdaten').zwischenmeldung(memberId, text); if (z) { waLog('md_zwischen'); await ownerReply(memberId, v.id, z, 'System'); } } catch (e) {} }
  let act = null;
  try {
    const WAAgent = require('./waAgent');
    act = await WAAgent.tryAction({ req: req, memberId: memberId, question: text, history: hist, health: health, verified: verified, planOk: planOk, mdOk: mdOk, vorgangId: v.id, phone: phone, convContext: convContext, interrupted: interrupted, planDialog: planDialog, dataWish: dataWish, ganzWish: !!ganzWish, aendernWish: aendernWish });
    if (dataWish) waLog('md_agent', { handled: !!(act && act.handled), err: (act && act.error) || null });
    if (act && act.handled && act.error) waLog('action_schluss', { err: act.error });   // A-0576: Antwort ohne bestätigten Abschluss (für die Fehler-Stelle)
    if (act && act.handled) {
      if (!act.fest && !(act.buttons && act.buttons.options && act.buttons.options.length)) { const vh = await verschiebeHilfe(memberId, v, text, hist, act.text); if (vh) { waLog('action'); await ownerReply(memberId, v.id, vh, 'Lena', { fest: 'termin' }); return; } }   // A-0571
      // A-0467: endet die Gesamtbild-Antwort mit einer Rückfrage, geht die Antwort des Mitglieds wieder an das Gesamtbild
      if (ganzWish) { try { const GZ = require('./waGanzheitlich'); if (/\?\s*\S{0,3}\s*$/.test(String(act.text || '').trim()) && !(act.buttons && act.buttons.options && act.buttons.options.length)) await GZ.merkeFrage(memberId, ganzWish); else await GZ.vergissFrage(memberId); } catch (e) {} }
      // A-0456: Plan-Gespräch offen halten, solange Lena noch etwas fragt; mit Antwort ohne Frage (bzw. Eintrag) endet es
      try {
        const PS = require('./waPlanSchutz');
        const pw = planDialog || require('./waPlanIntent').wanted(require('./waPlanIntent').prior(hist, msg.text || text), msg.text || text) || require('./waPlanIntent').detect(text);
        if (pw) { if ((act.buttons && act.buttons.options && act.buttons.options.length) || /\?\s*$/.test(String(act.text || '').trim())) await PS.openDialog(memberId, 'frage'); else await PS.closeDialog(memberId); }
      } catch (e) {}
      if (act.buttons && Array.isArray(act.buttons.options) && act.buttons.options.length) {
        waLog('action_choice');
        await ownerChoice(memberId, v.id, act.buttons.body, act.buttons.options, act.text, 'Lena', act.absage ? { fest: 'termin', label: require('./waAbsage').LABEL, geprueft: true } : act.fest ? { fest: act.fest } : undefined);
      } else {
        waLog('action');
        if (act.text) await ownerReply(memberId, v.id, act.text, 'Lena', act.fest ? { fest: act.fest } : undefined);
      }
      await sendPlanQr(phone, act.text);
      return;
    }
  } catch (e) { waLog('action_error', { name: String(e && e.name) }); }

  // A-0462: Eine Werte-Frage geht NIE in den werkzeuglosen Coach (18.12. 20:07: 13 s Leerlauf, dann „kann ich nicht sicher
  // beantworten“). Hat der Werte-Weg nicht geantwortet, sagt Lena ehrlich, dass sie gerade nicht an die Werte kommt.
  if (dataWish) {
    waLog('md_failed', { err: (act && act.error) || null });
    try { await require('./opsStat').bump('wa_md_failed'); } catch (e) {}
    await ownerReply(memberId, v.id, 'Ich komme gerade nicht an deine Werte. Bitte frag mich in ein paar Minuten noch einmal. 🙏', 'System');
    return;
  }

  let ans = await answer({ req: req, memberId: memberId, question: text, history: hist, noHealth: !health, convContext: convContext });
  // A-0468: vorübergehende Aussetzer (Zeitlimit, Drosselung) einmal nachversuchen, bevor Lena ans Team übergibt
  // A-0497: bei eingeschaltetem Sparen bis zu 2 Nachversuche (1. nach 0,8 s, 2. nach 2,5 s), erst danach Übergabe
  const nachversuche = require('./alarmSparen').on() ? 2 : 1;
  for (let i = 0; i < nachversuche && !(ans && ans.ok) && VORUEBERGEHEND.test(String((ans && ans.error) || '')); i++) {
    waLog('answer_retry', { err: String(ans && ans.error).slice(0, 40), n: i + 1 });
    await new Promise(function (res) { setTimeout(res, i === 0 ? 800 : 2500); });
    ans = await answer({ req: req, memberId: memberId, question: text, history: hist, noHealth: !health, convContext: convContext });
  }
  waLog(ans && ans.ok ? 'answered' : 'answer_failed', { err: (ans && ans.error) || null });
  try { await require('./opsStat').bump(ans && ans.ok ? 'wa_answered' : 'wa_unsure'); } catch (e) {}
  // A-0432: der Coach hat keine Werkzeuge → jeder Plan-Link in seiner Antwort ist ausgedacht → Nachricht blockieren.
  if (ans && ans.ok && ans.text) { await ownerReply(memberId, v.id, await require('./waAgent').guardModelText(ans.text, new Set(), memberId), 'Lena'); return; }
  // Lena konnte nicht sicher antworten -> an einen Menschen übergeben (E-Mail ans Team).
  await teamAlert(memberId, v, text, 'Lena unsicher', 'unsicher');
  await ownerReply(memberId, v.id, UNSICHER_TEXT, 'System');
}
// A-0468 (Markus 18.12. 20:08: „kann ich nicht sicher beantworten“ ohne Grund): ehrlich sagen, warum, und was jetzt passiert.
const UNSICHER_TEXT = 'Bei mir hakt es gerade technisch, deshalb kann ich dir das im Moment nicht sicher beantworten. Ich habe deine Frage ans Team weitergegeben – jemand meldet sich hier bei dir. Du kannst es auch in ein paar Minuten nochmal versuchen. 🙌';
const VORUEBERGEHEND = /throttl|429|too\s*many|\b5\d\d\b|econn|socket|network|unavailable|ai_failed/i;   // kein Nachversuch nach „timeout“ (sonst ~90 s Warten)

// A-0432: Enthält Lenas Antwort einen QR-Code-Link eines Katalog-Plans, kommt der QR-Code zusätzlich als Bild
// (Markus 18.12.: auf „QR“ kam nur ein Link). Klappt das Bild nicht, bleibt der Link in der Textnachricht.
async function sendPlanQr(phone, text) {
  try {
    const TP = require('./waTrainingsplan');
    if (!phone || !text || !TP.qrImageOn()) return null;
    const img = TP.qrImageFromText(text);
    if (!img) return null;
    const r = await require('./whatsapp').sendImage(phone, img);
    waLog('plan_qr_bild', { ok: !!(r && r.ok) });
    try { await require('./opsStat').bump(r && r.ok ? 'wa_plan_qr_bild' : 'wa_plan_qr_bild_fail'); } catch (e) {}
    return r;
  } catch (e) { waLog('plan_qr_bild_error', { name: String(e && e.name) }); return null; }
}

// A-0571 (22.12.: „Ja“ und 5 s später „10.02.“ liefen gleichzeitig → zwei widersprüchliche Antworten binnen 2 s): Nachrichten derselben
// Person werden nacheinander beantwortet. Die Warteschlange ist nur im Speicher (ein Prozess); nach WARTE_MAX_MS geht es trotzdem weiter,
// damit eine hängende Antwort nie das ganze Gespräch blockiert. Zustände je Durchlauf (pendingResume …) beginnen erst nach dem Warten.
const WARTE_MAX_MS = 45000;
const schlange = new Map();
async function handleInbound(o) {
  const mid = o && o.memberId;
  if (mid == null) return handleInboundEinzeln(o);
  const k = String(mid);
  const davor = schlange.get(k);
  let fertig; const ich = new Promise(function (res) { fertig = res; });
  // Fotos warten nicht: mehrere kurz hintereinander werden in EINER Antwort gebündelt (A-0472). Text danach wartet auf alle.
  const foto = !!(o.msg && o.msg.image);
  const alle = foto && davor ? Promise.all([davor, ich]) : ich;
  schlange.set(k, alle);
  try {
    if (davor && !foto) {
      const t0 = Date.now();
      let timer = null;
      await Promise.race([davor, new Promise(function (res) { timer = setTimeout(res, WARTE_MAX_MS); })]);
      if (timer) clearTimeout(timer);
      waLog('gewartet', { ms: Date.now() - t0 });
      // Verlauf neu laden: die Antwort auf die vorige Nachricht gehört jetzt dazu; hat inzwischen das Team übernommen, schweigt Lena
      try {
        const frisch = o.vorgang && o.vorgang.id != null ? await require('./inbox').get(mid, o.vorgang.id) : null;
        if (frisch) {
          o = Object.assign({}, o, { vorgang: frisch });
          if (frisch.takeover && frisch.takeover.by) {   // wie in api/whatsapp-twilio.js: Nachricht ablegen, Lena schweigt
            const m = o.msg || {};
            await require('./inbox').reply(mid, frisch.id, m.text || '', null, { media: m.media, voice: !!m.voice }); waLog('takeover', { wo: 'schlange' }); return;
          }
        }
      } catch (e) {}
    }
    return await handleInboundEinzeln(o);
  } finally { fertig(); alle.then(function () { if (schlange.get(k) === alle) schlange.delete(k); }); }   // ein schnelles Foto darf den noch laufenden Text nicht austragen
}
async function handleInboundEinzeln(o) {
  const mid = o && o.memberId;
  try { require('./waPlanSchutz').beginTurn(mid); } catch (e) {}   // A-0456: Dienst-ok gilt nur in diesem Durchlauf
  try { require('./ueberLena').beginTurn(mid, { frage: o && o.msg && o.msg.text, kanal: require('./kanal').name() }); } catch (e) {}   // A-0458: Belege nur aus diesem Durchlauf
  try { require('./linkSchutz').beginTurn(mid); } catch (e) {}   // A-0471: echte Links nur aus diesem Durchlauf
  try { require('./wahrheitsSchutz').vorladen(); } catch (e) {}   // A-0551: Öffnungs-Quelle für den Faktenblock im Prompt
  try { return await handleInboundCore(o); } finally { if (mid != null) { pendingResume.delete(String(mid)); pendingAck.delete(String(mid)); } try { require('./waPlanSchutz').endTurn(mid); } catch (e) {} try { require('./ueberLena').endTurn(mid); } catch (e) {} try { require('./linkSchutz').endTurn(mid); } catch (e) {} }
}

module.exports = { verschiebeWunsch, FINDE_NICHT, needsEscalation, answer, SENSITIVE, waLog, ownerReply, ownerChoice, buildHistory, handleInbound, teamAlert, sendPlanQr };
