'use strict';

/**
 * Gesundheits- und Vorab-Angaben auch dort löschen, wo sie als Text liegen (A-0576).
 * -----------------------------------------------------------------------------
 * Die Vorab-Fragen zum Probetraining schreiben ihr Ergebnis als Trainer-Notiz in den Posteingang, und
 * Fragen/Antworten stehen im Chatverlauf. „Angaben löschen“ und die Löschung der App-Daten entfernen
 * diese Texte hier: Notizen verschwinden, Chat-Antworten werden durch einen neutralen Hinweis ersetzt
 * (der Verlauf bleibt lesbar). Keine Inhalte in Logs. Wirft nie; ok:false = nicht vollständig.
 */

const ERSATZ = '[Angabe auf Wunsch gelöscht]';
// Notizen: Vorab-Zusammenfassung und Beschwerde-Vermerke (nur automatische Lena-Notizen, nie Notizen von Menschen)
const NOTIZ_VORAB = /^Probetraining – Vorab-Angaben /;
const NOTIZ_BESCHW = /^Lena (?:hat auf Wunsch von .{0,120}? eine Beschwerde|konnte eine Beschwerde)/;

function nurText(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }
/** Erkennungsstücke der Vorab-Texte (aus einer Quelle: waPtVorab.TXT). */
function marken() {
  const T = require('./waPtVorab').TXT;
  const frage = [T.ziele, T.erfahrung, T.beschwerden, T.beschreibung, T.herz, T.medis, T.medisText, T.schwanger, 'Noch etwas? Sonst tippe auf „Fertig“', String(T.seite).split('{')[0]].map(nurText).filter((x) => x.length >= 15);
  return { frage, zusammenfassung: nurText('Das habe ich für deinen Trainer notiert:') };
}

/** Reine Logik: Vorgang bereinigen → Anzahl geänderter Stellen. */
function bereinigen(v, opts) {
  opts = opts || {}; let n = 0;
  if (!v) return 0;
  const weg = (t) => NOTIZ_VORAB.test(t) || (opts.beschwerden && NOTIZ_BESCHW.test(t));
  if (Array.isArray(v.notes)) { const vor = v.notes.length; v.notes = v.notes.filter((x) => !(x && x.author === 'Lena' && weg(String(x.text || '')))); n += vor - v.notes.length; }
  const M = marken(); let offen = false;
  (Array.isArray(v.messages) ? v.messages : []).forEach((m) => {
    if (!m || typeof m.text !== 'string') return;
    if (m.from === 'member') { if (offen && m.text !== ERSATZ) { m.text = ERSATZ; n++; } return; }
    const t = nurText(m.text);
    offen = M.frage.some((f) => t.indexOf(f) >= 0);
    // Lenas Zusammenfassung und „Notiert: …“ enthalten die Angaben selbst
    if (t.indexOf(M.zusammenfassung) >= 0 || (offen && t.indexOf('notiert') >= 0)) { m.text = ERSATZ; n++; }
  });
  return n;
}

/** Posteingang aller Kennungen einer Person bereinigen. → { ok, n } */
async function posteingang(ids, opts) {
  const Inbox = require('./inbox'); let n = 0, ok = true;
  const eindeutig = (Array.isArray(ids) ? ids : [ids]).filter((x) => x != null && String(x)).map(String).filter((x, i, a) => a.indexOf(x) === i);
  for (const id of eindeutig) {
    try {
      for (const v of await Inbox.list(id)) {
        const k = bereinigen(v, opts); if (!k) continue;
        await Inbox.save(id, v);
        const neu = await Inbox.get(id, v.id);
        if (!neu || bereinigen(neu, opts) > 0) ok = false; else n += k;   // nachlesen: wirklich weg?
      }
    } catch (e) { ok = false; }
  }
  return { ok, n };
}

module.exports = { ERSATZ, bereinigen, posteingang };
