'use strict';

/**
 * A-0518 Report auf Anfrage: Interessenten / Probetraining-Kunden fordern ihren Report bei Lena an
 * (Markus 19.12.2026, „Ja“: sie sollen ihn anfordern können). Schalter WA_PT_ERGEBNIS_ANFRAGE = 1 (alle) | markus (nur WA_PT_ERGEBNIS_ANFRAGE_NUR) | 0 (Standard, aus).
 * -----------------------------------------------------------------------------------------------
 * Auslöser: Menü-Eintrag „📊 Meine Ergebnisse“ (menu:ergebnisse, nur WhatsApp, Menü für Interessenten/Gäste) oder Freitext
 *   („Kannst du mir meinen Report schicken?“, „Ich habe meine Ergebnisse nicht bekommen“, „Meine Werte vom Probetraining?“).
 * Ablauf (fester Weg, kein Modell, nichts erfunden):
 *   1. Zuordnung NUR über die Absender-Nummer: genau EIN Magicline-Kunde mit exakt dieser Nummer. Keine Auskunft an andere Nummern, keine bei geteilten Nummern.
 *   2. Mitglied → nicht hier (handled:false): der bisherige Weg „Mein Fit-Inn-Bericht“ / Werte-Antwort (keine Doppelwege).
 *   3. MyWellness (nur lesen): Kraft und/oder Körperanalyse der letzten 30 Tage. Nichts → ehrliche Antwort mit dem, was fehlt. Älter als 30 Tage → Datum nennen, kein Link.
 *   4. Persönlicher 7-Tage-Link (Geburtsdatum-Abfrage, Werte verschlüsselt im Link-Eintrag). Noch gültiger Link mit gleichem Messdatum wird erneut genannt (zählt nicht);
 *      sonst neuer Link. Höchstens 3 neue Links je Nummer und 24 h. Nachricht OHNE Messwerte, mit Datum + Alter der Messung. „Nein danke“ danach löscht den Link (lib/ptDirekt.turn).
 * Wer früher abgelehnt hat, bekommt den Report nur auf diese ausdrückliche neue Anfrage (Nachweis wa_pt_ergebnisse wird neu gesetzt, Quelle „Anfrage“).
 * Logs: nur Kürzel (Grund, Anzahl). Nie Name, Nummer, Adresse, Messwerte, Link.
 * KV: ptanf:n:<Nr> (neue Links/24 h), ptanf:q:<Nr> (Anfragen/24 h), ptanf:link:<Nr> { tok, datum, exp }.
 */

const KV = require('./finn/kv');
const Phone = require('./phone');
const PE = require('./ptErgebnisse');

const D = 86400e3;
const MAX_NEU = 3;          // neue Links je Nummer und 24 h
const MAX_ANFRAGEN = 12;    // Anfragen je Nummer und 24 h (Schutz vor Abfragen bei Magicline/MyWellness)
const MAX_ALTER_TAGE = 30;
const TTL = 24 * 3600;

const TXT = Object.freeze({
  limit: 'Für heute habe ich dir schon einige Links geschickt. Schau bitte noch einmal in deine bisherigen Nachrichten – oder frag im Studio an der Theke, dann helfen wir dir direkt. 🙂',
  zuviele: 'Für heute habe ich dir schon mehrmals geantwortet. Frag bitte im Studio an der Theke nach deinen Ergebnissen – dann helfen wir dir direkt. 🙂',
  nichtZugeordnet: 'Ich finde zu dieser Nummer gerade kein Probetraining bei uns. Vielleicht hast du dich mit einer anderen Nummer angemeldet – dann schreib mir bitte von dieser. Sonst frag gern im Studio an der Theke oder ruf uns an: 0651 308524.',
  geteilt: 'Zu dieser Nummer gibt es mehrere Einträge bei uns, deshalb kann ich dir hier keine Ergebnisse schicken. Frag bitte im Studio an der Theke – dann klären wir das direkt. 🙂',
  ohneGeburt: 'Für deinen persönlichen Link brauche ich dein Geburtsdatum in unserem System – das fehlt bei dir. Frag bitte im Studio an der Theke, dann tragen wir es nach.',
  ehemalig: 'Zu deiner Nummer finde ich kein aktuelles Probetraining. Frag bitte im Studio an der Theke oder ruf uns an: 0651 308524.',
  keineWerte: 'Zu deinem Probetraining liegen noch keine ausgewerteten Werte vor. Das dauert manchmal etwas – schreib mir später einfach noch einmal „Meine Ergebnisse“. Wenn du schon länger wartest, frag gern an der Theke nach. 🙂',
  nichtLesbar: 'Ich komme gerade nicht an deine Werte heran. Versuch es bitte später noch einmal – oder frag im Studio an der Theke. 🙂',
  fehler: 'Das hat gerade nicht geklappt. Versuch es bitte später noch einmal – oder frag im Studio an der Theke. 🙂',
});
const HINWEIS = 'Das sind Messwerte aus deinem Probetraining – keine ärztliche Beratung und kein Ersatz für deinen Trainer. '
  + 'Die Gewichte sind nur Schätzwerte für eine einzelne Wiederholung, keine Trainingsgewichte: Starte beim Training bitte deutlich leichter.';

const K = { n: (p) => 'ptanf:n:' + p, q: (p) => 'ptanf:q:' + p, link: (p) => 'ptanf:link:' + p };

// ── Schalter ──
function digits(p) { return Phone.canon(p) || ''; }
function nurListe() { return String(process.env.WA_PT_ERGEBNIS_ANFRAGE_NUR || '').split(/[,;\s]+/).map(digits).filter((x) => x.length >= 8); }
function stufe() { const s = String(process.env.WA_PT_ERGEBNIS_ANFRAGE || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function an() { return stufe() !== 'aus'; }
function fuer(phone) { const s = stufe(); if (s === 'alle') return true; if (s !== 'nur') return false; const p = digits(phone); return !!p && nurListe().indexOf(p) >= 0; }

// ── Erkennung ──
function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(); }
const GEGENSTAND = /\b(ergebnisse?|messwerte?|messungen?|messergebnisse?|auswertung(en)?|report|werte|kraftwerte|koerperanalyse|koerperwerte|testergebnisse?)\b/;
const NICHT = /\b(fit inn bericht|jahresrueckblick|rueckblick|trainingsplan|ernaehrungsplan|vertrag|rechnung|beitrag|kuendigen|kuendigung|gutschein|shop|oeffnungszeiten)\b/;
const BEZUG = /\b(mein|meine|meinen|meiner|meinem|ich|mir|mich|probetraining|probetrainings|schnuppertraining)\b/;
const BITTE = /\b(schick|schicken|schickst|sende|senden|sendest|geben|gib|zeig|zeigen|zeigst|bekommen|bekomme|bekam|erhalten|erhalte|erhielt|gekriegt|haben|hab|habe|hatte|fehlt|fehlen|warte|wo|wann|wie|kann|kannst|koennt|koennte|bitte|moechte|moechten|will|wuerde|anfordern|nachschicken|nochmal|erneut|link)\b/;
/** Ist das eine Anfrage nach den eigenen Werten vom Probetraining? msg: { text, payload } */
function erkenne(msg) {
  msg = msg || {};
  if (String(msg.payload || '').trim() === 'menu:ergebnisse') return { wie: 'menue' };
  const raw = String(msg.text || '').trim();
  if (!raw || raw.length > 200) return null;
  if (/^(?:📊\s*)?meine ergebnisse$/i.test(raw)) return { wie: 'menue' };   // Titel des Menü-Eintrags getippt
  const t = norm(raw);
  if (!t || NICHT.test(t) || !GEGENSTAND.test(t)) return null;
  if (/\bprobetraining\b/.test(t) && /\b(nichts|nicht|kein|keine|keinen|noch nicht)\b/.test(t) && /\b(bekommen|erhalten|gekriegt|geschickt|gesehen)\b/.test(t)) return { wie: 'text' };
  if (!BEZUG.test(t)) return null;
  const wortzahl = t.split(' ').length;
  if (BITTE.test(t) || wortzahl <= 4) return { wie: 'text' };
  return null;
}

// ── Hilfen ──
function log(o) { try { console.log('[pt-anfrage] ' + JSON.stringify(o)); } catch (e) {} }
function berlinTag(ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
function deDatum(tag) { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(tag || ''); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; }
function tageZwischen(vonTag, bisTag) { return Math.round((Date.parse(bisTag + 'T12:00:00Z') - Date.parse(vonTag + 'T12:00:00Z')) / D); }
function tokenAus(url) { const m = /\/([a-f0-9]{48})\/?$/.exec(String(url || '')); return m ? m[1] : ''; }
function alterText(tage) { return tage <= 0 ? 'heute' : (tage === 1 ? 'gestern' : 'vor ' + tage + ' Tagen'); }
const ISO = (s) => PE._intern.isoAusDe(s);

/** Standard-Zuordnung über die Absender-Nummer. → { art: 'mitglied'|'keine'|'mehrere'|'ehemalig'|'ok'|'fehler', person? } */
async function personZurNummer(phone) {
  try {
    const subj = await require('./journeys/store').forPhone(phone);
    if (subj && require('./journeys/store').isMemberId(subj)) return { art: 'mitglied' };
  } catch (e) {}
  let liste = null;
  try { liste = await require('./members').findAllByPhone('+' + phone); } catch (e) { return { art: 'fehler' }; }
  if (!Array.isArray(liste) || !liste.length) return { art: 'keine' };
  if (liste.length > 1) return { art: 'mehrere' };
  const c = liste[0] || {};
  const st = String(c.customerStatus || c.status || '').toUpperCase();
  if (st === 'MEMBER') return { art: 'mitglied' };
  if (st !== 'PROSPECT') return { art: 'ehemalig' };
  return { art: 'ok', person: { ml: String(c.id != null ? c.id : c.customerId), vn: String(c.firstName || '').trim().split(/\s+/)[0].slice(0, 40),
    nn: String(c.lastName || '').trim().slice(0, 60), em: String(c.email || '').trim().slice(0, 120), geb: String(c.dateOfBirth || '').slice(0, 10) } };
}

/** Werte aus MyWellness. → { ok, kraft, koerper, neuesteTag } (nur Werte der letzten 30 Tage) | { ok:false } */
async function holeWerte(p, heuteTag) {
  const MW = require('./mwWerte');
  const r = await MW.werteFor({ id: p.ml, firstName: p.vn, lastName: p.nn, dateOfBirth: p.geb, email: p.em });
  if (!r || r.ok !== true) return { ok: false };
  if (!r.found) return { ok: true, kraft: [], koerper: null, neuesteTag: '' };
  const alleKraft = PE.kraftFuerTermin(r.werte, '2000-01-01');
  const alleKoerper = PE.koerperFuerTermin(r.werte, '2000-01-01');
  let neueste = '';
  alleKraft.forEach((k) => { const d = ISO(k.bis && k.bis.datum); if (d && d > neueste) neueste = d; });
  if (alleKoerper) alleKoerper.werte.forEach((w) => { const d = ISO(w.datum); if (d && d > neueste) neueste = d; });
  const minTag = berlinTag(Date.parse(heuteTag + 'T12:00:00Z') - MAX_ALTER_TAGE * D);
  return { ok: true, kraft: PE.kraftFuerTermin(r.werte, minTag), koerper: PE.koerperFuerTermin(r.werte, minTag), neuesteTag: neueste };
}

async function sendeWa(phone, text) {
  const WA = require('./whatsapp');
  const r = await WA.sendText('+' + phone, require('./waFormat').toWhatsApp(text));
  return !!(r && r.ok !== false);
}

/** Noch gültiger Link mit gleichem Messdatum? → URL | '' (liest den Eintrag, zählt die Nutzung NICHT hoch) */
async function vorhandenerLink(phone, messTag, deps) {
  try {
    const m = await KV.getJSON(K.link(phone)); if (!m || m.datum !== messTag || !m.tok || m.exp < Date.now()) return '';
    const S = (deps && deps.store) || require('./store');
    const [v] = await S.redisPipeline([['GET', 'ptergebnis:' + m.tok]]);
    const rec = v ? JSON.parse(v) : null;
    if (!rec || rec.exp < Date.now() || rec.nutzung >= 30 || !rec.d) return '';
    return String(process.env.PT_ERGEBNIS_BASE || 'https://wa.fit-inn-trier.de/e').replace(/\/+$/, '') + '/' + m.tok;
  } catch (e) { return ''; }
}

function antwortMitLink(vorname, url, messTag, heuteTag, neu) {
  const tage = tageZwischen(messTag, heuteTag);
  return (vorname ? 'Hi ' + vorname + ', hier' : 'Hier') + ' ist dein persönlicher Link zu deinen Ergebnissen vom Probetraining 🙌\n'
    + 'Gemessen am ' + deDatum(messTag) + ' (' + alterText(tage) + ').\n\n' + url + '\n\n'
    + 'Der Link gilt ' + PE.LINK_TAGE + ' Tage' + (neu ? '' : ' (es ist derselbe wie zuvor)') + ' und fragt zur Sicherheit dein Geburtsdatum ab. Wenn du ihn nicht mehr möchtest, antworte einfach mit „Nein danke“.\n\n'
    + HINWEIS + ' 💪';
}
function antwortZuAlt(vorname, messTag, heuteTag) {
  return (vorname ? 'Hi ' + vorname + ', ' : '') + 'deine letzte Messung bei uns ist vom ' + deDatum(messTag) + ' (' + alterText(tageZwischen(messTag, heuteTag)) + ') – das ist länger als ' + MAX_ALTER_TAGE + ' Tage her, deshalb schicke ich dir dazu keinen Link. '
    + 'Frag bitte im Studio an der Theke, ob wir dir deine Werte noch einmal zeigen können. 🙂';
}

/**
 * Eingehende Nachricht → { handled, status? }. Antwort wird selbst verschickt. Nie Name/Nummer/Werte/Link im Rückgabewert.
 * o: { phone, text, payload, memberId, vorgangId, jetzt? } · deps (Tests): person, holeWerte, senden, store
 */
async function turn(o, deps) {
  o = o || {}; deps = deps || {};
  if (!an()) return { handled: false };
  const phone = Phone.canon(o.phone); if (!phone) return { handled: false };
  if (!fuer(phone)) return { handled: false };
  const wie = erkenne({ text: o.text, payload: o.payload }); if (!wie) return { handled: false };
  const senden = deps.senden || sendeWa;
  const jetzt = Number(o.jetzt) || Date.now();
  const heute = berlinTag(jetzt);
  const antwort = async (text, status, extra) => {
    try { if (o.memberId != null && o.vorgangId) await require('./inbox').reply(o.memberId, o.vorgangId, String(o.text || ''), null, { notifyTeam: false }); } catch (e) {}
    let ok = false; try { ok = await senden(phone, text); } catch (e) { ok = false; }
    log(Object.assign({ ev: status, wie: wie.wie, gesendet: ok }, extra || {}));
    return { handled: true, status: status, gesendet: ok };
  };
  try {
    // Schutz: zu viele Anfragen je Nummer/24 h → kurze Antwort, keine Abfrage bei Magicline/MyWellness
    const q = await KV.incr(K.q(phone), TTL).catch(() => 0);
    if (Number(q) > MAX_ANFRAGEN) return await antwort(TXT.zuviele, 'zuviele');

    const z = await (deps.person || personZurNummer)(phone);
    if (!z || z.art === 'mitglied') return { handled: false, status: 'mitglied' };   // bisheriger Weg: „Mein Fit-Inn-Bericht“ / Werte-Antwort
    if (z.art === 'fehler') return await antwort(TXT.fehler, 'person_fehler');
    if (z.art === 'keine') return await antwort(TXT.nichtZugeordnet, 'nicht_zugeordnet');
    if (z.art === 'mehrere') return await antwort(TXT.geteilt, 'geteilte_nummer');
    if (z.art === 'ehemalig') return await antwort(TXT.ehemalig, 'kein_interessent');
    const p = z.person || {};
    if (!p.ml) return await antwort(TXT.nichtZugeordnet, 'nicht_zugeordnet');
    if (!p.geb) return await antwort(TXT.ohneGeburt, 'ohne_geburtsdatum');

    const w = await (deps.holeWerte || holeWerte)(p, heute);
    if (!w || !w.ok) return await antwort(TXT.nichtLesbar, 'werte_nicht_lesbar');
    const hatWerte = (w.kraft && w.kraft.length) || (w.koerper && w.koerper.werte && w.koerper.werte.length);
    if (!hatWerte) {
      if (w.neuesteTag && tageZwischen(w.neuesteTag, heute) > MAX_ALTER_TAGE) return await antwort(antwortZuAlt(p.vn, w.neuesteTag, heute), 'zu_alt');
      return await antwort(TXT.keineWerte, 'keine_werte');
    }
    // jüngstes Messdatum der gezeigten Werte
    let messTag = '';
    (w.kraft || []).forEach((k) => { const d = ISO(k.bis && k.bis.datum); if (d && d > messTag) messTag = d; });
    if (w.koerper) w.koerper.werte.forEach((x) => { const d = ISO(x.datum); if (d && d > messTag) messTag = d; });
    if (!messTag) return await antwort(TXT.keineWerte, 'keine_werte');

    let url = await vorhandenerLink(phone, messTag, deps);
    let neu = false;
    if (!url) {
      const n = await KV.incr(K.n(phone), TTL).catch(() => 0);
      if (Number(n) > MAX_NEU) return await antwort(TXT.limit, 'limit');
      const daten = PE.seitenDaten({ vorname: p.vn, termin: deDatum(messTag), kraft: w.kraft, koerper: w.koerper });
      url = await PE.linkErzeugen({ nr: p.ml, geburt: p.geb, daten: daten }, process.env.PT_ERGEBNIS_BASE, deps.store ? { store: deps.store } : undefined);
      if (!url) return await antwort(TXT.fehler, 'link_fehlt');
      neu = true;
      await KV.set(K.link(phone), { tok: tokenAus(url), datum: messTag, exp: Date.now() + PE.LINK_TAGE * D - 3600e3 }, PE.LINK_TAGE * 86400).catch(() => {});
    }
    const r = await antwort(antwortMitLink(p.vn, url, messTag, heute, neu), 'link_gesendet', { neu: neu, kraft: (w.kraft || []).length, koerper: w.koerper ? w.koerper.werte.length : 0 });
    if (r.gesendet) {
      // „Nein danke“ danach löscht den Link (gleicher Weg wie beim Direktversand, lib/ptDirekt.turn)
      try { const bid = 'anf-' + phone; await KV.set('ptdir:' + bid, { stage: 'gesendet', weg: 'anfrage', at: Date.now(), tok: tokenAus(url) }, 10 * 86400); await KV.set('ptdir:ph:' + phone, bid, 10 * 86400); } catch (e) {}
      try { await require('./privacy').recordConsent('wa' + phone, 'wa_pt_ergebnisse', true, { source: 'Anfrage per WhatsApp (A-0518)', at: Date.now() }); } catch (e) {}
      try { await require('./journeys/kpi').bump('lead', 'pt_ergebnis_anfrage'); } catch (e) {}
    }
    return r;
  } catch (e) { log({ ev: 'fehler' }); return { handled: false, status: 'fehler' }; }
}

module.exports = { an, fuer, stufe, erkenne, turn, personZurNummer, TXT, HINWEIS, MAX_NEU, MAX_ANFRAGEN, MAX_ALTER_TAGE, K, _intern: { norm, tokenAus, antwortMitLink, antwortZuAlt } };
