'use strict';

/**
 * A-0233: Trainingstage aus dem MyWellness-Kundenkalender (Ersatz, wenn Magicline
 * keine Check-ins hat). MyWellness lässt sich nur mit Browser-Anmeldung lesen –
 * das macht ein kleiner Lese-Dienst auf dem VPS (outbox/teilnahme-mywellness-a0233/bruecke).
 * Hier nur der Aufruf: POST MW_BRIDGE_URL mit Bearer MW_BRIDGE_TOKEN.
 * Gesendet werden nur die Angaben zur Zuordnung (Magicline-ID, Name, Geburtsdatum,
 * E-Mail) und der Zeitraum; zurück kommen nur Datumsangaben. Nichts wird gespeichert
 * oder geloggt. Ohne Konfiguration -> { ok:false, error:'not_configured' }.
 *   -> { ok:true, found:true|false, match:'externalId'|'name_geburt'|'email'|null, dates:['YYYY-MM-DD', …], teil? }
 *      teil:true (A-0560) = Studio-Besuche vollständig, die Zusatz-Abfrage „Aktivitäten“ hat MyWellness nicht rechtzeitig beantwortet
 *   -> { ok:false, error }
 */

const TIMEOUT_MS = 45000;

function configured() {
  return !!(process.env.MW_BRIDGE_URL && process.env.MW_BRIDGE_TOKEN);
}

async function fetchTrainingDays(person, from, to) {
  if (!configured()) return { ok: false, error: 'not_configured' };
  const p = person || {};
  const body = {
    ml: p.id != null ? String(p.id) : '',
    vorname: String(p.firstName || ''), nachname: String(p.lastName || ''),
    geburt: String(p.dateOfBirth || '').slice(0, 10), email: String(p.email || ''),
    from, to,
  };
  if (!body.nachname && !body.ml) return { ok: false, error: 'no_person' };
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  try {
    const r = await fetch(process.env.MW_BRIDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.MW_BRIDGE_TOKEN },
      body: JSON.stringify(body),
      signal: ctl ? ctl.signal : undefined,
    });
    if (!r || r.status !== 200) return { ok: false, error: 'bridge_' + (r ? r.status : 'x') };
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!j || j.ok !== true) return { ok: false, error: (j && j.error) ? String(j.error).slice(0, 40) : 'bridge_answer' };
    const out = { ok: true, found: !!j.found, match: j.match || null, dates: Array.isArray(j.dates) ? j.dates : [] };
    if (j.teil === true) out.teil = true;
    return out;
  } catch (e) {
    return { ok: false, error: 'bridge_unreachable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = { configured, fetchTrainingDays, TIMEOUT_MS };
