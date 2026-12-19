'use strict';

/**
 * A-0484: Lena nimmt Kunden-Feedback (Lob, Kritik, Wünsche, Vorschläge) selbst auf – ohne Team-Alarm, ohne Übergabe.
 * -----------------------------------------------------------------------------
 * Markus 19.12.2026: „Wenn ein Kunde nach Feedback fragt bzw. uns Feedback gibt, musst du das nicht an mich oder ans Team
 * eskalieren, sondern nimm das Feedback auf, leite es an uns weiter und sag dem Kunden, dass wir es weitergegeben haben und in
 * der nächsten Teambesprechung mitbesprechen.“
 *
 * Ablauf (fest, ohne Modell – jeder Fall ist als Beispiel getestet; Schalter WA_FEEDBACK=1):
 *   1. erkennen (detect): ausdrückliches Stichwort („Feedback“, „Verbesserungsvorschlag“ …) oder eine klare Wertung über das Studio.
 *      Echte Beschwerden mit Schaden/Geld/Recht/Gesundheit/Vorfall (HART) oder der Wunsch nach einem Menschen bleiben
 *      beim bisherigen Weg (CRM-Eintrag A-0454, Team-Übergabe) – hier kommt dann null zurück.
 *   2. höchstens EINE Rückfrage (nur wenn es zu vage ist), dann kurze Zusammenfassung → Kunde bestätigt oder ergänzt.
 *   3. still ablegen: KV kfb:all (Liste, 400 Tage) + interne Notiz im Chat-Vorgang OHNE Alarm. Kein alertTeam, keine Mail, keine Push.
 *   4. Kunde bekommt: „… ans Team weitergegeben … nächste Teambesprechung“ – sonst nichts versprochen.
 * Zustand je Person im KV kfb:s:<schlüssel> (2 Stunden). Wirft nie (Fehler → null = bisheriger Weg).
 * Sammelauswertung: wochenbericht() (Fr 16:00 per Host-Skript, standardmäßig nur vorbereitet).
 */

const ALL_KEY = 'kfb:all';
const ALL_TTL = 400 * 86400;
const ALL_CAP = 3000;
const ST_TTL = 2 * 3600;
const MAX_ZITAT = 600;

const OPT_PASST = 'Passt so ✓';
const OPT_ERGAENZEN = 'Ich ergänze';

function on() { return process.env.WA_FEEDBACK === '1'; }

// Abhängigkeiten (für Tests austauschbar).
const D = {
  KV: function () { return require('./finn/kv'); },
  inbox: function () { return require('./inbox'); },
  members: function () { return require('./members'); },
  now: function () { return new Date(); },
};

function norm(s) { return String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim(); }
function low(s) { return norm(s).toLowerCase(); }
function woerter(s) { return norm(s).split(/\s+/).filter(Boolean).length; }
function berlinTag(d) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d || D.now()); }

// ── Echte Beschwerde / Vorfall / Mensch gewünscht → bleibt beim bisherigen Weg ──
const HART = [
  // Recht und Geld
  /anwalt|\bklage\b|verklag|rechtsschutz|schadens?ersatz|schmerzensgeld|haftung|entsch[aä]digung/i,
  /betrug|betr[uü]g|abzock|abgezockt|\bgeprellt/i,
  /r[uü]ck(erstatt|zahl|buch)|geld\s*zur[uü]ck|erstatt(et|ung)|inkasso|mahnung|r[uü]cklastschrift/i,
  /(doppelt|zu\s*viel|falsch|zu\s*unrecht)\s*(abgebucht|abgezogen|berechnet|kassiert)|abgebucht|abbuchung|lastschrift/i,
  /rechnung\s*(falsch|stimmt\s*nicht)|zu\s*unrecht|ohne\s*(mein(e|er)?\s*)?(wissen|zustimmung|erlaubnis)/i,
  // Gesundheit und Vorfälle
  /verletz|unfall|gest[uü]rzt|\bsturz\b|ausgerutscht|notfall|krankenhaus|rettungs|ohnm[aä]cht|kollabiert|herzinfarkt|suizid|selbstmord/i,
  /gestohlen|diebstahl|geklaut|aufgebrochen|\bspind\b.{0,25}(auf|leer|weg)/i,
  /bel[aä]stig|angefasst|beleidigt|bedroh|angeschrien|gemobbt|diskriminier|rassis|sexis|hausverbot|polizei|handgreiflich|schl[aä]gerei/i,
  /fotografiert|gefilmt|heimlich\s*(gefilmt|fotografiert)|datenschutz(verletz|versto)/i,
  /ungeziefer|k[aä]fer|schimmel|ratte|kakerlak|l[aä]use|madige?n/i,
  /todesfall|verstorben/i,
  // Wunsch nach einem Menschen / Chef
  /(mitarbeiter|mensch(en)?|kollege|kollegin|jemand(en)?|chef|chefin|inhaber|leitung|gesch[aä]ftsf[uü]hr\w*)\s*(sprechen|reden|erreichen)/i,
  /mit\s+(dem|der|einem|einer)\s+(chef|chefin|inhaber|inhaberin|leitung|gesch[aä]ftsf[uü]hrer\w*|markus|harald)\b/i,
  /(ruf|ruft|rufen)\s+mich\b|r[uü]ckruf|zur[uü]ckrufen|pers[oö]nlich\s*sprechen|echte[rn]?\s+mensch/i,
  // Vertrag beenden ist kein Feedback, sondern ein eigener Ablauf
  /k[uü]ndigen|\bk[uü]ndige\b|hiermit\s+k[uü]ndig|widerruf|austreten|vertrag\s+(beenden|aufl[oö]sen)/i,
];
function hart(text) { const t = norm(text); return !!t && HART.some(function (re) { return re.test(t); }); }

// ── Ausdrückliche Feedback-Stichworte (auch ohne Wertung) ──
const MARKER = [
  /\bfeedback\b|\bfeed-back\b/i,
  /verbesserungs\w*|\banregung(en)?\b/i,
  /(ich|wir)\s+(habe|hab|h[aä]tte|haette)\s+(da\s+|hier\s+|noch\s+|auch\s+)*(einen|eine|ein|ne|nen)\s+(kleinen?\s+|kurzen?\s+)?(vorschlag|idee|wunsch|tipp|hinweis|anmerkung|r[uü]ckmeldung|kritik|lob)/i,
  /\b(vorschlag|idee|wunsch|anmerkung)\s+(f[uü]r|an)\s+(euch|das\s+studio|das\s+team|fit\s*-?\s*inn)/i,
  /r[uü]ckmeldung\s+(geben|machen|loswerden)|meinung\s+(sagen|loswerden|mitteilen)|loswerden/i,
  /(m[oö]chte|will|wollte)\s+(euch|dem\s+team|dem\s+studio|mal)\s*.{0,25}\b(loben|lob\s+aussprechen|danke\s+sagen|kritisieren|bedanken)/i,
  /\b(eine|noch\s+eine|ne)\s+(idee|anregung)\b|^\s*(idee|vorschlag|wunsch|lob|kritik)\s*[:,–-]/i,
  /\bein\s+lob\b|\blob\s+(an|f[uü]r)\b|\bkritik\b/i,
  /wo\s+(kann|darf|k[oö]nnte)\s+ich\s+.{0,40}(meinung|lob|kritik|wunsch|vorschlag)/i,
];
// ── Klare Wertung über Studio / Training / Team (nur ohne Frage und ohne anderen Wunsch) ──
const ZIEL = /(studio|training|trainer|trainerin|team|kurs|kurse|ger[aä]t|ger[aä]te|maschine|maschinen|atmosph[aä]re|stimmung|sauberkeit|sauna|umkleide|dusche|duschen|musik|lautst[aä]rke|service|betreuung|mitarbeiter|personal|lena|app|fit-?\s*inn|empfang|theke|parkplatz|preis|preise|[oö]ffnungszeit\w*|zeiten|klimaanlage|temperatur|luft|bereich|hantel\w*|cardio\w*)/i;
const POSITIV = /\b(super|toll|klasse|top|gro[sß]artig|genial|spitze|mega|perfekt|wunderbar|hervorragend|ausgezeichnet|fantastisch|prima|hammer|geil|best\w*|zufrieden|begeistert|gef[aä]llt\s+mir|gef[aä]llt\s+uns|freundlich|nett|sauber|gem[uü]tlich|angenehm|kompetent|empfehlen|empfehle|danke\s+f[uü]r|dankbar)\b/i;
const NEGATIV = /\b(schlecht|mies|blo[oö]d|bl[oö]d|schade|nervig|nervt|[aä]rgerlich|enttäuscht|entt[aä]uscht|nicht\s+(gut|sch[oö]n|sauber|in\s+ordnung|ok|okay|zufrieden)|unzufrieden|unfreundlich|dreckig|schmutzig|verdreckt|stinkt|muffig|zu\s+(laut|leise|kalt|warm|hei[sß]|voll|eng|klein|teuer|wenig|kurz|dunkel|hell)|ver[aä]rgert|st[oö]rt|st[oö]rend|unsauber|kaputt|defekt|funktioniert\s+nicht|fehlt|fehlen|mangelhaft|katastroph\w*|beschwer\w*|besser\s+w[aä]re)\b/i;
const IDEE = /(es\s+w[aä]re\s+(sch[oö]n|toll|super|gut|cool|n[uü]tzlich|hilfreich|praktisch|klasse|sinnvoll)|ich\s+w[uü]nsche\s+mir|ich\s+w[uü]rde\s+mir\s+w[uü]nschen|w[uü]nschen\s+w[uü]rde\s+ich|wunsch|k[oö]nntet\s+(ihr|sie)\s+(mal|doch|bitte)|ihr\s+solltet|ihr\s+k[oö]nntet|man\s+k[oö]nnte|w[uü]rde\s+ich\s+mir\s+w[uü]nschen|vorschlag|idee\b|anregung|mehr\s+\w+\s+(w[aä]re|w[uü]rde)|w[aä]re\s+gut,?\s+wenn|fehlt\s+mir|mir\s+fehlt|bitte\s+mehr|h[aä]ttet\s+ihr\s+(nicht\s+)?(lust|mal))/i;
const ANDERES = /\b(termin|buchen|buchung|stornier|absagen|k[uü]ndig|passwort|login|anmeld|einlog|trainingsplan|\bplan\b|rechnung|beitrag|vertrag|iban|probetraining|mitgliedsnummer|kursplan)\b/i;
const ANFRAGE_FEEDBACK = /wo\s+(kann|darf|k[oö]nnte|muss)\s+ich|wie\s+(kann|darf|k[oö]nnte)\s+ich|kann\s+ich\s+(euch|dir|ihnen|das\s+team)|darf\s+ich\s+(euch|dir|ihnen|das\s+team)|an\s+wen\s+(kann|muss|darf)|gibt\s+es\s+(eine|ein)\s+(m[oö]glichkeit|stelle|formular)/i;

// Thema (für die Sammlung und den Wochenbericht)
const THEMEN = [
  ['Geräte & Training', /ger[aä]t|maschine|hantel|cardio|laufband|crosstrainer|kabelzug|beinpresse|gewicht|trainingsfl[aä]che|matte|biostrength|technogym|\bplan\b|trainingsplan/i],
  ['Sauberkeit & Hygiene', /sauber|dreckig|schmutz|hygiene|stinkt|geruch|muffig|toilette|\bwc\b|desinfekt|putz|staub|handtuch/i],
  ['Trainer & Team', /trainer|trainerin|mitarbeiter|personal|team\b|empfang|theke|freundlich|betreuung|beratung|service|kompetent/i],
  ['Kurse & Angebot', /\bkurs\w*|angebot|programm|yoga|zumba|spinning|pilates|sauna|solarium|wellness|getr[aä]nk|shake|shop/i],
  ['Zeiten & Auslastung', /[oö]ffnungszeit|geschlossen|mittagspause|\bzeiten?\b|voll\b|\beng\b|auslastung|wartezeit|stoßzeit|stosszeit|parkplatz|parken/i],
  ['Preise & Vertrag', /\bpreis|teuer|g[uü]nstig|beitrag|tarif|vertrag|kosten|gutschein|rabatt|angebot/i],
  ['Atmosphäre & Musik', /musik|lautst[aä]rke|laut\b|atmosph[aä]re|stimmung|licht|temperatur|klimaanlage|\bluft\b|zu\s+(kalt|warm|hei[sß])|gem[uü]tlich|angenehm/i],
  ['Umkleide & Duschen', /umkleide|dusche|duschen|spind|schlie[sß]fach|f[oö]hn|sauna/i],
  ['App & Lena', /\bapp\b|\blena\b|whatsapp|website|chat|login|technogym-app|mywellness/i],
];
function thema(text) {
  const t = norm(text);
  for (let i = 0; i < THEMEN.length; i++) if (THEMEN[i][1].test(t)) return THEMEN[i][0];
  return 'Sonstiges';
}
function stimmung(text) {
  const t = norm(text);
  const p = POSITIV.test(t), n = NEGATIV.test(t);
  if (p && n) return 'gemischt';
  if (n) return 'negativ';
  if (p) return 'positiv';
  return 'neutral';
}
function art(text) {
  const t = norm(text);
  const p = POSITIV.test(t), n = NEGATIV.test(t), i = IDEE.test(t);
  if (i && !(p && !n)) return 'idee';
  if (n && !p) return 'kritik';
  if (p && !n) return 'lob';
  if (p && n) return 'gemischt';
  return i ? 'idee' : 'sonstiges';
}
const ART_LABEL = { lob: 'Lob', kritik: 'Kritik', idee: 'Idee', gemischt: 'Lob & Kritik', sonstiges: 'Feedback' };

/**
 * Ist das eine Feedback-Nachricht? → null | { art, thema, stimmung, ausdruecklich, leer }
 * leer = nur die Ankündigung („Ich habe Feedback“, „Wo kann ich Feedback geben?“) ohne Inhalt.
 */
function detect(text) {
  const t = norm(text);
  if (!t || t.length > 1500) return null;
  if (hart(t)) return null;
  const marker = MARKER.some(function (re) { return re.test(t); });
  const frage = /\?/.test(t) || ANFRAGE_FEEDBACK.test(t);
  let treffer = marker;
  if (!treffer) {
    // implizit: Wertung + Ziel, ohne Frage, ohne anderen Wunsch, mit etwas Inhalt
    if (frage || ANDERES.test(t) || woerter(t) < 4) return null;
    const wertung = POSITIV.test(t) || NEGATIV.test(t) || IDEE.test(t);
    if (!(wertung && ZIEL.test(t))) return null;
    // „super, danke“ / „ok super“ als Antwort auf Lena ist kein Feedback: Ziel muss ein echtes Nomen sein, nicht nur „hier“
    if (!/(studio|training|trainer|team|kurs|ger[aä]t|maschine|atmosph|sauber|sauna|umkleide|dusche|musik|lautst|service|betreuung|mitarbeiter|personal|lena|app|fit-?\s*inn|empfang|theke|parkplatz|preis|[oö]ffnungszeit|zeiten|klima|temperatur|luft|bereich|hantel|cardio)/i.test(t)) return null;
    treffer = true;
  }
  if (!treffer) return null;
  // Inhalt = der Text ohne die bloße Ankündigung
  const rest = t.replace(MARKER[0], ' ').replace(/[?!.,:;]+/g, ' ');
  const inhalt = woerter(rest.replace(/\b(ich|habe|hab|h[aä]tte|haette|ein|eine|einen|kurz|mal|noch|ihr|euch|wo|wie|kann|darf|k[oö]nnte|geben|machen|loswerden|zum|zur|f[uü]r|das|dem|die|der|den|studio|team|an|bitte|gern|gerne|hallo|hi|moin|guten|tag|abend|morgen|hey|liebes|liebe|lena|wollte|will|m[oö]chte|etwas|was|sagen|mitteilen|dir|dich|sie|du|und|oder|auch|vorschlag|idee|wunsch|anmerkung|lob|kritik|r[uü]ckmeldung|meinung|feedback|verbesserungs\w*|anregung\w*|aussprechen|loben|bedanken|abgeben|hinterlassen|mitteilen|loswerden|r[uü]ckmeldung|geben)\b/gi, ' '));
  return { art: art(t), thema: thema(t), stimmung: stimmung(t), ausdruecklich: marker, leer: inhalt < 1 };
}

// ── Texte ──
const TXT = {
  start: 'Sehr gern – ich nehme dein Feedback selbst auf und gebe es ans Team weiter. 🙌 Worum geht’s: Lob, Kritik oder eine Idee? Schreib einfach los.',
  startWo: 'Du kannst es mir direkt hier schreiben – ich nehme dein Feedback selbst auf und gebe es ans Team weiter. 🙌 Worum geht’s: Lob, Kritik oder eine Idee?',
  ergaenzen: 'Gern – was möchtest du ergänzen?',
  ende: 'Ich habe dein Feedback an das Team weitergegeben – wir besprechen es in der nächsten Teambesprechung. 🙌 Ich bin hier weiter für dich da, wenn du noch etwas brauchst.',
};
function rueckfrage(a) {
  if (a === 'lob') return 'Das freut mich zu hören! 🙏 Damit ich es dem Team gut weitergeben kann: Was hat dir besonders gefallen – und wo oder wann war das?';
  if (a === 'idee') return 'Danke für die Idee! 🙏 Damit ich sie dem Team gut weitergeben kann: Was genau wünschst du dir – und wo oder wann würde es dir helfen?';
  return 'Danke, dass du das ansprichst! 🙏 Damit ich es dem Team gut weitergeben kann: Was genau meinst du – und wo oder wann ist dir das aufgefallen?';
}
function kurz(s, n) { s = norm(s); return s.length > n ? (s.slice(0, n - 1).replace(/\s+\S*$/, '') + ' …') : s; }
function zusammenfassung(a, th, teile) {
  const zitat = kurz(teile.join(' '), 220);
  return 'Danke dir! 🙏 Ich halte fest (' + (ART_LABEL[a] || 'Feedback') + ' · ' + th + '): „' + zitat + '“\n\nPasst das so, oder möchtest du noch etwas ergänzen?';
}
function schluss(a) {
  const dank = a === 'kritik' ? 'Danke, dass du es uns so offen sagst. ' : (a === 'lob' ? 'Danke für das nette Feedback! ' : 'Danke dir! ');
  return dank + TXT.ende;
}

// ── Antwort-Erkennung ──
const JA = /^\s*(passt(\s*so)?|ja|jo|jep|jap|ok|okay|stimmt|genau|richtig|so\s*(passt|ist\s*gut|stimmt)|alles\s*klar|klar|gerne|danke|nein\s*danke|nichts\s*mehr|das\s*war(['’]?s|\s*es|\s*alles)|das\s*wars|reicht|mehr\s*nicht|fertig|passt\s*schon|sonst\s*nichts|nein)\b[\s!.👍🙏✓]*$/i;
const ERG = /^\s*(ich\s*erg[aä]nze|erg[aä]nzen|ich\s*m[oö]chte\s*(noch\s*)?(was\s*|etwas\s*)?erg[aä]nzen|noch\s*(was|etwas)|doch\s*noch|nicht\s*ganz|nicht\s*ganz\s*richtig)[\s!.]*$/i;
const NICHTS = /^\s*(nein|nichts|wei[sß]\s*(ich\s*)?nicht|keine\s*ahnung|nix|egal|das\s*wars|reicht\s*so)[\s!.]*$/i;
function normTitel(s) { return low(s).replace(/[✓✔️]/g, '').trim(); }

// ── Zustand und Ablage ──
const stKey = function (k) { return 'kfb:s:' + k; };
async function holeZustand(key) {
  try { const s = await D.KV().getJSON(stKey(key)); if (s && s.at && (D.now().getTime() - s.at) < ST_TTL * 1000) return s; } catch (e) {}
  return null;
}
async function setzeZustand(key, s) { try { await D.KV().set(stKey(key), JSON.stringify(Object.assign({}, s, { at: D.now().getTime() })), ST_TTL); } catch (e) {} }
async function loescheZustand(key) { try { await D.KV().del(stKey(key)); } catch (e) {} }

async function werInfo(o) {
  // intern: Mitgliedsnummer/Name nur für das Team – nie in Texten an den Kunden
  const w = { typ: o.typ || 'mitglied', id: o.id != null ? String(o.id) : null, nr: null, name: null };
  if (w.typ === 'mitglied' && w.id) {
    try { const m = await D.members().getMember(w.id); if (m) { w.nr = m.memberNumber || m.customerNumber || m.number || null; w.name = [m.firstName, m.lastName].filter(Boolean).join(' ') || null; } } catch (e) {}
  }
  return w;
}

/** Feedback ablegen. KEIN Alarm: kein alertTeam, keine Mail, keine Push. → Eintrag | null */
async function ablegen(o, s) {
  const teile = (s.teile || []).filter(Boolean);
  if (!teile.length) return null;
  const zitat = kurz(teile.join(' '), MAX_ZITAT);
  const jetzt = D.now();
  const a = s.art || art(zitat);
  const eintrag = {
    id: 'KF-' + jetzt.getTime().toString(36) + Math.random().toString(36).slice(2, 5),
    at: jetzt.toISOString(), tag: berlinTag(jetzt), kanal: String(o.kanal || 'whatsapp'),
    wer: await werInfo({ typ: o.typ, id: o.id }),
    art: a, thema: thema(zitat), stimmung: stimmung(zitat), zitat: zitat, rueckfrage: !!s.rueckfrage,
  };
  let gespeichert = false;
  try { gespeichert = await D.KV().lpush(ALL_KEY, eintrag, ALL_CAP, ALL_TTL); } catch (e) {}
  if (o.id != null && o.vorgangId != null && eintrag.wer.typ === 'mitglied') {
    try { await D.inbox().addNote(o.id, o.vorgangId, { author: 'Lena', text: '💬 Kunden-Feedback aufgenommen und still für die Teambesprechung abgelegt (' + (ART_LABEL[a] || 'Feedback') + ' · ' + eintrag.thema + ' · ' + eintrag.stimmung + ', ' + eintrag.id + '): „' + kurz(zitat, 400) + '“ – kein Handlungsbedarf.' }); } catch (e) {}
  }
  return gespeichert ? eintrag : Object.assign(eintrag, { nichtGespeichert: true });
}

/**
 * Ein Schritt im Feedback-Gespräch.
 * o: { key, text, kanal, typ:'mitglied'|'interessent', id, vorgangId }
 * → null (nicht zuständig, bisheriger Weg) | { handled:true, text, buttons?, eintrag? } | { handled:false, abgelegt:Eintrag } (abgelegt, Nachricht normal weiterverarbeiten)
 */
async function step(o) {
  try {
    if (!on()) return null;
    const text = norm(o && o.text);
    const key = String((o && o.key) || '');
    if (!text || !key) return null;
    const s = await holeZustand(key);

    // ── Laufendes Feedback-Gespräch ──
    if (s) {
      if (hart(text)) { await loescheZustand(key); if ((s.teile || []).length) await ablegen(o, s); return null; }   // echte Beschwerde: alter Weg (bisher Gesagtes bleibt erhalten)
      if (s.stage === 'start') {
        // Antwort auf „Worum geht’s?“
        if (NICHTS.test(text)) { await loescheZustand(key); return { handled: true, text: 'Alles gut – wenn dir etwas einfällt, schreib mir einfach. 🙂' }; }
        if (/\?\s*$/.test(text) && !MARKER.some(function (re) { return re.test(text); }) && !POSITIV.test(text) && !NEGATIV.test(text) && !IDEE.test(text)) { await loescheZustand(key); return null; }
        return await weiter(o, key, Object.assign({}, s, { teile: [text] }), text);
      }
      if (s.stage === 'rueckfrage') {
        if (NICHTS.test(text)) return await zusammen(o, key, s);
        if (/\?\s*$/.test(text) && ANDERES.test(text)) { await loescheZustand(key); await ablegen(o, s); return null; }
        return await zusammen(o, key, Object.assign({}, s, { teile: (s.teile || []).concat([text]) }));
      }
      if (s.stage === 'bestaetigen') {
        const tit = normTitel(text);
        if (ERG.test(text) || tit === normTitel(OPT_ERGAENZEN)) { await setzeZustand(key, Object.assign({}, s, { stage: 'ergaenzen' })); return { handled: true, text: TXT.ergaenzen }; }
        if (JA.test(text) || tit === normTitel(OPT_PASST)) return await fertig(o, key, s);
        if (/\?\s*$/.test(text) && ANDERES.test(text)) { const e = await ablegen(o, s); await loescheZustand(key); return { handled: false, abgelegt: e }; }
        // alles andere = Ergänzung
        return await fertig(o, key, Object.assign({}, s, { teile: (s.teile || []).concat([text]) }));
      }
      if (s.stage === 'ergaenzen') {
        if (NICHTS.test(text)) return await fertig(o, key, s);
        return await fertig(o, key, Object.assign({}, s, { teile: (s.teile || []).concat([text]) }));
      }
    }

    // ── Neues Feedback ──
    const d = detect(text);
    if (!d) return null;
    if (d.leer) {
      await setzeZustand(key, { stage: 'start', teile: [], art: d.art });
      return { handled: true, text: ANFRAGE_FEEDBACK.test(text) ? TXT.startWo : TXT.start };
    }
    return await weiter(o, key, { stage: 'start', teile: [text], art: d.art }, text);
  } catch (e) { return null; }
}

// Inhalt liegt vor: erst prüfen, ob EINE Rückfrage nötig ist, sonst zusammenfassen
async function weiter(o, key, s, text) {
  const gesamt = (s.teile || []).join(' ');
  const a = art(gesamt);
  s = Object.assign({}, s, { art: a });
  const orts = /\b(heute|gestern|vorgestern|letzte[nr]?\s+\w+|am\s+\w+tag|am\s+(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)|morgens|abends|mittags|vormittags|nachmittags|wochenende|seit\s+\w+|beim\s+\w+|im\s+(kraft|cardio|kurs|trainings|umkleide|sauna|dusch)\w*|an\s+der\s+(theke|rezeption)|\d{1,2}\s*(uhr|:)|\d{1,2}\.\d{1,2}\.)/i.test(gesamt);
  const vage = woerter(gesamt) < 6 || (thema(gesamt) === 'Sonstiges' && woerter(gesamt) < 12 && !orts);
  if (vage && !s.rueckfrage && !(a === 'lob' && woerter(gesamt) >= 4)) {
    await setzeZustand(key, Object.assign({}, s, { stage: 'rueckfrage', rueckfrage: true }));
    return { handled: true, text: rueckfrage(a) };
  }
  return await zusammen(o, key, s);
}

async function zusammen(o, key, s) {
  const gesamt = (s.teile || []).join(' ');
  const a = art(gesamt);
  const th = thema(gesamt);
  await setzeZustand(key, Object.assign({}, s, { stage: 'bestaetigen', art: a }));
  const t = zusammenfassung(a, th, s.teile || []);
  return { handled: true, text: t, buttons: { body: t, options: [{ id: 'fb:ok', title: OPT_PASST }, { id: 'fb:erg', title: OPT_ERGAENZEN }] } };
}

async function fertig(o, key, s) {
  const e = await ablegen(o, s);
  await loescheZustand(key);
  return { handled: true, text: schluss(s.art || (e && e.art)), eintrag: e };
}

// ── Sammelauswertung für die Teambesprechung ──
async function liste(tage, jetzt) {
  const alle = await D.KV().lrangeJSON(ALL_KEY, 0, ALL_CAP - 1);
  const ende = (jetzt || D.now()).getTime();
  const von = ende - (tage || 7) * 86400000;
  return alle.filter(function (e) { const t = Date.parse(e.at); return t >= von && t <= ende; });
}
function zaehle(arr, f) { const m = {}; arr.forEach(function (e) { const k = f(e); m[k] = (m[k] || 0) + 1; }); return m; }
function sortiert(m) { return Object.keys(m).map(function (k) { return [k, m[k]]; }).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }); }

/** Wochenbericht „Kunden-Feedback der Woche“ (Markdown, ohne Namen/Nummern) – nur lesen. */
async function wochenbericht(o) {
  o = o || {};
  const jetzt = o.jetzt || D.now();
  const diese = await liste(7, jetzt);
  const ids = {}; diese.forEach(function (e) { ids[e.id] = 1; });
  const vorher = (await liste(14, jetzt)).filter(function (e) { return !ids[e.id]; });
  const art7 = zaehle(diese, function (e) { return e.art; });
  const th7 = zaehle(diese, function (e) { return e.thema; });
  const st7 = zaehle(diese, function (e) { return e.stimmung; });
  const d = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' });
  const bis = d.format(jetzt), von = d.format(new Date(jetzt.getTime() - 6 * 86400000));
  const trend = diese.length === vorher.length ? 'gleich viel wie in der Vorwoche' : (diese.length > vorher.length ? ('mehr als in der Vorwoche (' + vorher.length + ')') : ('weniger als in der Vorwoche (' + vorher.length + ')'));
  const z = [];
  z.push('# Kunden-Feedback der Woche (' + von + '–' + bis + ')');
  z.push('');
  if (!diese.length) {
    z.push('> Diese Woche hat niemand Feedback hinterlassen – nichts für die Teambesprechung.');
    z.push('');
    z.push(':::hinweis empfehlung Was jetzt?');
    z.push('1. Nichts zu tun.');
    z.push(':::');
    return { n: 0, text: z.join('\n') + '\n', diese: diese };
  }
  z.push('> ' + diese.length + ' Rückmeldung' + (diese.length === 1 ? '' : 'en') + ' von Kundinnen und Kunden – ' + trend + '. Wichtigstes Thema: ' + sortiert(th7)[0][0] + '.');
  z.push('');
  z.push(':::hinweis empfehlung Was jetzt?');
  z.push('1. Team: Die Zitate unten in der Teambesprechung durchgehen (Kunden wurde gesagt: „wir besprechen es in der nächsten Teambesprechung“).');
  z.push('2. Du: Entscheiden, was umgesetzt wird – ich melde den Kunden nichts zurück, solange du es nicht sagst.');
  z.push(':::');
  z.push('');
  z.push('## Überblick');
  z.push('- Art: ' + sortiert(art7).map(function (p) { return (ART_LABEL[p[0]] || p[0]) + ' ' + p[1]; }).join(' · '));
  z.push('- Stimmung: ' + sortiert(st7).map(function (p) { return p[0] + ' ' + p[1]; }).join(' · '));
  z.push('- Themen: ' + sortiert(th7).map(function (p) { return p[0] + ' ' + p[1]; }).join(' · '));
  z.push('- Kanäle: ' + sortiert(zaehle(diese, function (e) { return e.kanal; })).map(function (p) { return p[0] + ' ' + p[1]; }).join(' · '));
  z.push('');
  z.push('## Zitate nach Thema');
  sortiert(th7).forEach(function (p) {
    z.push('### ' + p[0] + ' (' + p[1] + ')');
    diese.filter(function (e) { return e.thema === p[0]; }).slice(0, 8).forEach(function (e) { z.push('- ' + (ART_LABEL[e.art] || 'Feedback') + ' · ' + e.stimmung + ' · ' + e.tag + ': „' + kurz(e.zitat, 300) + '“'); });
    z.push('');
  });
  z.push('_Namen und Mitgliedsnummern stehen nur intern in der Sammlung, nicht in diesem Bericht._');
  return { n: diese.length, text: z.join('\n') + '\n', diese: diese };
}

module.exports = { on, step, detect, hart, art, thema, stimmung, ablegen, wochenbericht, liste, TXT, OPT_PASST, OPT_ERGAENZEN, ALL_KEY, HART, MARKER, D };
