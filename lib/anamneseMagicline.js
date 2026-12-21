'use strict';

/**
 * A-0540 Anamnesebogen → Magicline-Kundenprofil: NUR Ampel + Datum + Trainer-Link in einem Zusatzfeld „Anamnese“.
 * Nie Krankengeschichte im Klartext. Das Feld legt Markus in Magicline an; seine Id kommt in ANAMNESE_ML_FELD_ID.
 *
 * Schalter: ANAMNESE_ML_FELD=1 UND ANAMNESE_ML_FELD_ID gesetzt (Standard AUS → on() = false, nichts wird geschrieben).
 * Schreibweg der Magicline-Schnittstelle für Zusatzfelder ist NICHT belegt (Lesen geht, Schreiben nie getestet):
 * Pfad/Methode einstellbar (ANAMNESE_ML_PFAD, ANAMNESE_ML_METHODE). Vor dem Einschalten: Schreibtest mit dem Testkunden
 * (ANAMNESE_ML_NUR = Kunden-Id → schreibt ausschließlich dort). Wirft nie.
 */

function on() { return process.env.ANAMNESE_ML_FELD === '1' && /^\d+$/.test(String(process.env.ANAMNESE_ML_FELD_ID || '')); }

/** Feldwert (max. 250 Zeichen): „🟡 Anamnese 21.12. · <Link>“. Farbe aus lib/anamnese.ampel(). */
function wert(farbe, at, url) {
  const z = { rot: '🔴', gelb: '🟡', gruen: '🟢', grau: '⚪' }[farbe] || '⚪';
  let d = '';
  try { d = new Date(Number(at)).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }); } catch (e) {}
  return (z + ' Anamnese ' + d + ' · ' + String(url || '')).slice(0, 250);
}

/** Feld setzen (leer = löschen). → { ok, status?, grund? } */
async function setzen(cid, text, fetchFn) {
  if (!on()) return { ok: false, grund: 'aus' };
  const id = String(cid || '').replace(/\D/g, '');
  if (!id) return { ok: false, grund: 'id' };
  const nur = String(process.env.ANAMNESE_ML_NUR || '');
  if (nur && nur !== id) return { ok: false, grund: 'nicht_testkunde' };
  const feld = Number(process.env.ANAMNESE_ML_FELD_ID);
  const pfad = String(process.env.ANAMNESE_ML_PFAD || '/customers/{id}/additional-information-field-assignments').replace('{id}', encodeURIComponent(id));
  const methode = String(process.env.ANAMNESE_ML_METHODE || 'PUT').toUpperCase();
  const body = [{ additionalInformationFieldId: feld, value: String(text || '') }];
  try {
    if (fetchFn) {
      const r = await fetchFn('magicline:' + methode + ' ' + pfad, { method: methode, body: JSON.stringify(body) });
      return { ok: !!(r && r.ok), status: r && r.status };
    }
    const M = require('./members');
    const r = await M.ml(methode, pfad, body);
    return { ok: r.status >= 200 && r.status < 300, status: r.status };
  } catch (e) { return { ok: false, grund: 'fehler' }; }
}

module.exports = { on, wert, setzen };
