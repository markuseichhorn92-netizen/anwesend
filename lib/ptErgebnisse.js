'use strict';

/**
 * A-0500: Kraftwerte nach dem ersten Probetraining (Entwurf, Schalter WA_PT_ERGEBNISSE, Standard AUS).
 * -----------------------------------------------------------------------------------------------
 * Ablauf (pro Interessent, höchstens einmal je Termin):
 *   1. Kandidat: Magicline-Termin „trial“, bookingStatus BOOKED + appointmentStatus COMPLETED (Termin vorbei, nicht abgesagt),
 *      Person noch PROSPECT, Ende 2 h bis 4 Tage her. (participantStatus bleibt in Magicline UNSET → kein No-Show-Merkmal;
 *      „hat stattgefunden“ gilt erst, wenn zusätzlich neue Biostrength-Werte vom Termintag da sind.)
 *   2. Werte: Biostrength-Tests aus MyWellness (Lese-Dienst, lib/mwWerte) mit Datum ≥ Termintag. Keine → nichts senden,
 *      später noch einmal prüfen; nach 4 Tagen aufgeben (kein Ersatztext).
 *   3. Einwilligung (Art. 9, Kraftwerte = Gesundheitsdaten): Nachweis `wa_pt_ergebnisse` (Id „wa<Nummer>“).
 *      Fehlt sie → NUR die Frage-Vorlage („Soll ich dir deine Ergebnisse schicken?“ Ja/Nein, enthält keine Werte).
 *      „Ja“ → Nachweis speichern, Werte-Nachricht senden (24-h-Fenster ist dann offen). „Nein“/STOP → nie wieder.
 *   4. Nachricht: feste Bausteine, nur gemessene Werte (nichts gerundet/erfunden), Datum der Messung, Hinweis „keine ärztliche
 *      Beratung / ersetzt keinen Trainer“, persönlicher Ergebnis-Link (7 Tage, mehrfach, Geburtsdatum jedes Mal).
 * Nichts wird gesendet, solange WA_PT_ERGEBNISSE != '1'. Gesundheitswerte erscheinen nie in Logs: `entscheide` liefert nur Gründe.
 */

const crypto = require('node:crypto');
const WB = require('./waBericht');
const BS = require('./berichtSpeicher');

const MIN_NACH_ENDE_MS = 2 * 3600e3;
const MAX_NACH_ENDE_MS = 4 * 86400e3;
const LINK_TAGE = 7, LINK_MAX_USES = 30, LINK_MAX_VERSUCHE = 5;

function on() { return process.env.WA_PT_ERGEBNISSE === '1'; }

const HINWEIS = 'Das sind Messwerte aus deinem Probetraining – keine ärztliche Beratung und kein Ersatz für deinen Trainer.';
// A-0509 (Muster A-0504): Gewichte nie als Trainingsgewicht missverstehen.
const GEWICHT_HINWEIS = 'Wichtig: Das sind Maximalwerte für eine einzelne Wiederholung, keine Trainingsgewichte. Starte beim Training bitte deutlich leichter – saubere Ausführung zählt mehr als schwer. Wenn du unsicher bist, frag gern einen Trainer im Studio.';
const TEXT = {
  frageVorlageBody: 'Hallo {{1}}, schön, dass du beim Probetraining dabei warst! 💪 Deine Kraftmessung ist ausgewertet. Soll ich dir deine Ergebnisse hier schicken?',
  frageKnoepfe: ['Ja, schick sie mir', 'Nein danke'],
  nein: 'Alles klar, ich schicke dir nichts. Wenn du es dir anders überlegst, schreib mir einfach „Meine Ergebnisse“. 🙂',
};

// ── Kandidaten ────────────────────────────────────────────────────────────────
/** Buchung aus Magicline (/appointments/booking) → darf geprüft werden? Gründe nur als Kürzel. */
function kandidat(b, kind, jetztMs) {
  if (!b || kind !== 'PROSPECT') return { ok: false, grund: 'kein_interessent' };
  if (String(b.category || '') !== 'trial') return { ok: false, grund: 'kein_probetraining' };
  if (b.bookingStatus !== 'BOOKED') return { ok: false, grund: 'abgesagt' };
  if (b.appointmentStatus !== 'COMPLETED') return { ok: false, grund: 'noch_nicht_vorbei' };
  const ende = Date.parse(b.endDateTime || b.startDateTime);
  if (!ende) return { ok: false, grund: 'ohne_zeit' };
  const seit = jetztMs - ende;
  if (seit < MIN_NACH_ENDE_MS) return { ok: false, grund: 'zu_frisch' };
  if (seit > MAX_NACH_ENDE_MS) return { ok: false, grund: 'zu_alt' };
  return { ok: true, terminTag: String(b.startDateTime).slice(0, 10) };
}

// ── Werte ─────────────────────────────────────────────────────────────────────
function isoAusDe(s) { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s || '')); return m ? m[3] + '-' + m[2] + '-' + m[1] : null; }

/** Nur Biostrength-Ergebnisse, die am/nach dem Termintag gemessen wurden (nie alte Werte als „neu“ ausgeben). */
function kraftFuerTermin(werte, terminTag) {
  const t = werte && werte.tests;
  if (!t || !Array.isArray(t.ergebnisse) || !terminTag) return [];
  const neu = t.ergebnisse.filter(function (e) { const d = isoAusDe(e.datum); return d && d >= terminTag; });
  return WB.kraftAus(null, { ergebnisse: neu }).filter(function (k) { return k.bis && Number.isFinite(k.bis.wert); });
}

function de(n) { return String(n).replace('.', ','); }

/**
 * Text der Werte-Nachricht. `kraft` = Ausgabe von kraftFuerTermin; Werte werden 1:1 übernommen.
 * Gibt '' zurück, wenn nichts da ist (dann wird NICHTS gesendet).
 */
function nachricht(o) {
  const kraft = (o && o.kraft) || [];
  if (!kraft.length || !o.url) return '';
  const vorname = String(o.vorname || '').trim();
  const zeilen = kraft.slice(0, 6).map(function (k) { return '• ' + k.name + ': ' + de(k.bis.wert) + ' ' + (k.einheit || 'kg') + (k.bewertung ? ' (' + k.bewertung + ')' : ''); });
  const datum = String(kraft[0].bis.datum || '');
  return (vorname ? 'Hi ' + vorname + ', hier' : 'Hier') + ' sind deine Kraftwerte vom Probetraining' + (datum ? ' am ' + datum : '') + ':\n\n'
    + zeilen.join('\n') + '\n\n'
    + 'Das ist die Kraft, die du bei einer einzelnen Wiederholung maximal bewegen kannst (Messung an den Technogym-Biostrength-Geräten). '
    + 'Dein Trainer ordnet sie im Studio gern mit dir ein und baut daraus deinen Plan.\n\n'
    + GEWICHT_HINWEIS + '\n\n'
    + 'Alle Werte in Ruhe ansehen: ' + o.url + '\nDer Link gilt ' + LINK_TAGE + ' Tage und fragt zur Sicherheit dein Geburtsdatum ab.\n\n'
    + HINWEIS + ' 💪';
}

// ── Entscheidung ──────────────────────────────────────────────────────────────
/**
 * Reine Entscheidung ohne Nebenwirkung. Eingabe: { kand, kraft, einwilligung:'ja'|'nein'|null, stop, schon:{frage,werte}, schalter }
 * Ausgabe: { aktion: 'nichts'|'warten'|'frage'|'werte', grund }
 */
function entscheide(o) {
  if (!o.schalter) return { aktion: 'nichts', grund: 'schalter_aus' };
  if (o.stop) return { aktion: 'nichts', grund: 'stop' };
  if (!o.kand || !o.kand.ok) return { aktion: 'nichts', grund: (o.kand && o.kand.grund) || 'kein_kandidat' };
  if (o.schon && o.schon.werte) return { aktion: 'nichts', grund: 'schon_gesendet' };
  if (o.einwilligung === 'nein') return { aktion: 'nichts', grund: 'abgelehnt' };
  if (!o.kraft || !o.kraft.length) return { aktion: 'warten', grund: 'keine_werte' };   // nie Ersatztext zu Werten
  if (o.einwilligung === 'ja') return { aktion: 'werte', grund: 'einwilligung_ok' };
  if (o.schon && o.schon.frage) return { aktion: 'warten', grund: 'frage_offen' };
  return { aktion: 'frage', grund: 'einwilligung_fehlt' };
}

// ── Persönlicher Ergebnis-Link (7 Tage, mehrfach, Geburtsdatum jedes Mal) ───────────────────
const key = function (t) { return 'ptergebnis:' + t; };
function store(deps) { return (deps && deps.store) || require('./store'); }
function restSek(rec) { return String(Math.max(60, Math.floor((rec.exp - Date.now()) / 1000))); }

async function linkErzeugen(person, basis, deps) {
  const S = store(deps);
  const rec = { nr: String(person.nr), geb: String(person.geburt || '').slice(0, 10), exp: Date.now() + LINK_TAGE * 86400e3, versuche: 0, nutzung: 0 };
  if (!rec.geb) return null;
  // A-0509: der Inhalt der Ergebnis-Seite (Messwerte) liegt VERSCHLÜSSELT im selben Eintrag, nie in der Adresse, nie im Klartext.
  if (person.daten) {
    const k = BS._intern.schluessel();
    if (!k) return null;   // ohne Schlüssel kein Link (fail closed)
    rec.d = BS._intern.verschluesseln(person.daten, k);
  }
  const token = crypto.randomBytes(24).toString('hex');
  await S.redisPipeline([['SET', key(token), JSON.stringify(rec), 'EX', String(LINK_TAGE * 86400)]]);
  return String(basis || process.env.PT_ERGEBNIS_BASE || 'https://wa.fit-inn-trier.de/e').replace(/\/+$/, '') + '/' + token;
}
/** Prüft Token + Geburtsdatum. → { ok, nr } | { ok:false, grund } */
async function linkPruefen(token, geburt, deps) {
  const S = store(deps);
  if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return { ok: false, grund: 'ungueltig' };
  let v = null; try { [v] = await S.redisPipeline([['GET', key(token)]]); } catch (e) {}
  let rec = null; try { rec = v ? JSON.parse(v) : null; } catch (e) {}
  if (!rec || rec.exp < Date.now()) return { ok: false, grund: 'abgelaufen' };
  if (rec.nutzung >= LINK_MAX_USES) return { ok: false, grund: 'zu_oft' };
  if (String(geburt || '').slice(0, 10) !== rec.geb) {
    rec.versuche++;
    if (rec.versuche >= LINK_MAX_VERSUCHE) await S.redisPipeline([['DEL', key(token)]]);
    else await S.redisPipeline([['SET', key(token), JSON.stringify(rec), 'EX', restSek(rec)]]);
    return { ok: false, grund: 'geburtsdatum' };
  }
  rec.nutzung++;
  await S.redisPipeline([['SET', key(token), JSON.stringify(rec), 'EX', restSek(rec)]]);
  return { ok: true, nr: rec.nr };
}

/** Seite öffnen: Token + Geburtsdatum prüfen und den Inhalt entschlüsselt liefern. → { ok, daten } | { ok:false, grund } */
async function linkLesen(token, geburt, deps) {
  const r = await linkPruefen(token, geburt, deps);
  if (!r.ok) return r;
  const S = store(deps);
  let v = null; try { [v] = await S.redisPipeline([['GET', key(token)]]); } catch (e) {}
  let rec = null; try { rec = v ? JSON.parse(v) : null; } catch (e) {}
  const k = BS._intern.schluessel();
  if (!rec || !rec.d || !k) return { ok: false, grund: 'ohne_inhalt' };
  try { return { ok: true, daten: BS._intern.entschluesseln(rec.d, k) }; } catch (e) { return { ok: false, grund: 'ohne_inhalt' }; }
}

module.exports = { on, kandidat, kraftFuerTermin, nachricht, entscheide, linkErzeugen, linkPruefen, linkLesen, TEXT, HINWEIS, GEWICHT_HINWEIS, LINK_TAGE, _intern: { isoAusDe } };
