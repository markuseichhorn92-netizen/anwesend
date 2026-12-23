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
  try {
    // WICHTIG (A-0610): PUT additional-information-field-assignments ERSETZT ALLE Zusatzfelder des Kunden → erst lesen, bestehende
    // Felder mitsenden, nur unser Feld ersetzen. Lesen schlägt fehl oder ist unlesbar → NICHT schreiben.
    const lesePfad = '/customers/' + encodeURIComponent(id);
    let kunde;
    if (fetchFn) { const r0 = await fetchFn('magicline:GET ' + lesePfad, { method: 'GET' }); if (!r0 || !r0.ok) return { ok: false, grund: 'lesen' }; kunde = r0.json; }
    else { const r0 = await require('./members').ml('GET', lesePfad); if (r0.status !== 200 || !r0.json) return { ok: false, grund: 'lesen' }; kunde = r0.json; }
    if (!kunde || typeof kunde !== 'object') return { ok: false, grund: 'lesen' };
    const alt = Array.isArray(kunde.additionalInformationFieldAssignments) ? kunde.additionalInformationFieldAssignments : [];
    const body = [];
    for (const a of alt) {
      if (!a || a.additionalInformationFieldId == null) return { ok: false, grund: 'unbekanntes_format' };   // lieber nichts schreiben als etwas verlieren
      if (Number(a.additionalInformationFieldId) === feld) continue;
      body.push({ additionalInformationFieldId: a.additionalInformationFieldId, value: a.value == null ? '' : String(a.value) });
    }
    body.push({ additionalInformationFieldId: feld, value: String(text || '') });   // leer = Feld leeren (wie bisher)
    if (fetchFn) {
      const r = await fetchFn('magicline:' + methode + ' ' + pfad, { method: methode, body: JSON.stringify(body) });
      return { ok: !!(r && r.ok), status: r && r.status };
    }
    const r = await require('./members').ml(methode, pfad, body);
    return { ok: r.status >= 200 && r.status < 300, status: r.status };
  } catch (e) { return { ok: false, grund: 'fehler' }; }
}

module.exports = { on, wert, setzen };
