'use strict';

/**
 * A-0450: alle Mess-/Testwerte eines Mitglieds aus dem MyWellness-CRM (nur lesen).
 * -----------------------------------------------------------------------------
 * Gleicher Lese-Dienst auf dem VPS wie Trainingstage/Trainingsplan (lib/mwTrainingDays, lib/mwPlan), dritter Pfad:
 * aus MW_BRIDGE_URL „…/trainingstage“ wird „…/werte“. Gleiche Zuordnungsangaben (Magicline-ID, Name, Geburtsdatum,
 * E-Mail). Zurück kommen (Form: outbox/mywellness-werte-a0450/bruecke/werte.cjs):
 *   koerper    biometrische Werte je Kategorie (Körperzusammensetzung, Körpermessungen, Herz-Kreislauf, Beweglichkeit,
 *              Balance, Geist/kognitiv, Regeneration, Leistung …) mit Datum, Bewertung, Idealbereich, Vorher, Verlauf
 *   tests      Kraft-/Ausdauer-/Funktionstests (Ergebnis, Bewertung, Durchführung), offene verordnete Tests, Biostrength
 *   ziel       Trainingsziel aus MyWellness
 *   gesundheit Anamnese-Angaben (PAR-Q, Medikamente, Muskel/Gelenk/Herz …), Hinweis ja/nein, Fragebögen (Anzahl)
 *   plan       aktueller Plan mit Einheiten, Übungen, Sätzen (Wdh., Gewicht, Pause) – auch frei erstellte Trainer-Pläne
 *   einheiten  durchgeführte Trainingseinheiten (Datum, Minuten, kcal, MOVEs)
 *   rekorde    persönliche Rekorde
 * Nichts wird gespeichert oder geloggt; im Prozess 30 Min gemerkt (der Dienst meldet sich sonst bei jeder Frage an).
 *   -> { ok:true, found:false } | { ok:true, found:true, werte } | { ok:false, error }
 * Schalter: WA_MW_WERTE=1 (zusätzlich zu WA_MITGLIEDSDATEN=1).
 */

const TIMEOUT_MS = 60000;   // Probe 18.12.: Anmeldung + 12 Lese-Abfragen 14–15 s, mit warmer Sitzung wenige Sekunden
const CACHE_MS = 30 * 60000;

function on() { return process.env.WA_MW_WERTE === '1'; }
function werteUrl() {
  const u = String(process.env.MW_BRIDGE_URL || '');
  if (!u) return '';
  if (/trainingstage\/?$/.test(u)) return u.replace(/trainingstage\/?$/, 'werte');
  return u.replace(/\/+$/, '') + '/werte';
}
function configured() { return on() && !!(werteUrl() && process.env.MW_BRIDGE_TOKEN); }

const cache = new Map();
const laufend = new Map();
async function werteFor(person) {
  if (!configured()) return { ok: false, error: 'not_configured' };
  const p = person || {};
  const body = {
    ml: p.id != null ? String(p.id) : '',
    vorname: String(p.firstName || ''), nachname: String(p.lastName || ''),
    geburt: String(p.dateOfBirth || '').slice(0, 10), email: String(p.email || ''),
  };
  if (!body.nachname && !body.ml) return { ok: false, error: 'no_person' };
  const key = body.ml || (body.nachname + '|' + body.geburt);
  const c = cache.get(key);
  if (c && Date.now() - c.t < CACHE_MS) return c.r;
  if (laufend.has(key)) return laufend.get(key);   // zwei Werkzeuge in einer Antwort → eine Anfrage
  const pr = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, TIMEOUT_MS);
    try {
      const r = await fetch(werteUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.MW_BRIDGE_TOKEN },
        body: JSON.stringify(body), signal: ctl.signal,
      });
      if (!r || r.status !== 200) return { ok: false, error: 'bridge_' + (r ? r.status : 'x') };
      let j = null; try { j = await r.json(); } catch (e) { j = null; }
      if (!j || j.ok !== true) return { ok: false, error: (j && j.error) ? String(j.error).slice(0, 40) : 'bridge_answer' };
      const out = (!j.found || !j.werte || typeof j.werte !== 'object') ? { ok: true, found: false } : { ok: true, found: true, werte: j.werte };
      if (j.teil === true && out.found) out.teil = true;   // A-0560: eine Körper-/Kraft-Abfrage hat nicht geantwortet → nur 5 Min merken
      cache.set(key, { t: Date.now() - (out.teil ? CACHE_MS - 5 * 60000 : 0), r: out });
      return out;
    } catch (e) {
      return { ok: false, error: 'bridge_unreachable' };
    } finally { clearTimeout(timer); laufend.delete(key); }
  })();
  laufend.set(key, pr);
  return pr;
}

// A-0454: nach einer Änderung in MyWellness (Beschwerde hinterlegt/entfernt) den gemerkten Stand dieses Mitglieds verwerfen.
function forget(ml) { if (ml != null) cache.delete(String(ml)); }
// A-0462: liegt der Stand dieses Mitglieds schon vor (dann keine Zwischenmeldung nötig)?
function cached(ml) { const c = ml != null ? cache.get(String(ml)) : null; return !!(c && Date.now() - c.t < CACHE_MS); }
function _reset() { cache.clear(); laufend.clear(); }
module.exports = { on, configured, werteFor, werteUrl, forget, cached, TIMEOUT_MS, CACHE_MS, _reset };
