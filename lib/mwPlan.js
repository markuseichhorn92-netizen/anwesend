'use strict';

/**
 * A-0337 Paket 3: persönlicher Trainingsplan eines Mitglieds aus MyWellness (nur lesen).
 * -----------------------------------------------------------------------------
 * Gleicher Lese-Dienst auf dem VPS wie die Trainingstage (lib/mwTrainingDays, A-0233),
 * zweiter Pfad: aus MW_BRIDGE_URL „…/trainingstage" wird „…/trainingsplan". Gleiche
 * Zuordnungsangaben (Magicline-ID, Name, Geburtsdatum, E-Mail); zurück kommen nur
 * Planname, Stufe, Einheiten pro Woche und Gültigkeit – keine Übungen, keine Gewichte,
 * keine Gesundheitsangaben. Nichts wird gespeichert oder geloggt.
 *
 * STAND 16.12.2026: Der Lese-Dienst kennt den Pfad noch NICHT (antwortet 404). Bis er
 * erweitert ist, liefert planFor { ok:false, error:'bridge_404' } und Lena verweist auf
 * die Technogym-App. Erweiterung des Dienstes = eigene Freigabe (läuft live auf dem VPS).
 *   -> { ok:true, found:false } | { ok:true, found:true, plan:{ name, stufe, proWoche, gueltigBis } } | { ok:false, error }
 */

const TIMEOUT_MS = 20000;

function planUrl() {
  const u = String(process.env.MW_BRIDGE_URL || '');
  if (!u) return '';
  if (/trainingstage\/?$/.test(u)) return u.replace(/trainingstage\/?$/, 'trainingsplan');
  return u.replace(/\/+$/, '') + '/trainingsplan';
}
function configured() { return !!(planUrl() && process.env.MW_BRIDGE_TOKEN) && process.env.WA_MW_PLAN !== '0'; }

function clean(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n || 80) || null; }

async function planFor(person, ms) {   // A-0457: ms = eigenes Zeitlimit (Worker darf länger warten als der Chat)
  if (!configured()) return { ok: false, error: 'not_configured' };
  const p = person || {};
  const body = {
    ml: p.id != null ? String(p.id) : '',
    vorname: String(p.firstName || ''), nachname: String(p.lastName || ''),
    geburt: String(p.dateOfBirth || '').slice(0, 10), email: String(p.email || ''),
  };
  if (!body.nachname && !body.ml) return { ok: false, error: 'no_person' };
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, Number(ms) > 0 ? Number(ms) : TIMEOUT_MS);
  try {
    const r = await fetch(planUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.MW_BRIDGE_TOKEN },
      body: JSON.stringify(body), signal: ctl.signal,
    });
    if (!r || r.status !== 200) return { ok: false, error: 'bridge_' + (r ? r.status : 'x') };
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!j || j.ok !== true) return { ok: false, error: (j && j.error) ? String(j.error).slice(0, 40) : 'bridge_answer' };
    if (!j.found || !j.plan) return { ok: true, found: false };
    const pl = j.plan;
    return { ok: true, found: true, plan: {
      name: clean(pl.name, 80), stufe: clean(pl.stufe || pl.level, 40),
      proWoche: Number.isFinite(Number(pl.proWoche)) ? Math.max(0, Math.min(14, Math.round(Number(pl.proWoche)))) : null,
      gueltigBis: /^\d{4}-\d{2}-\d{2}$/.test(String(pl.gueltigBis || '')) ? String(pl.gueltigBis) : null,
    } };
  } catch (e) {
    return { ok: false, error: 'bridge_unreachable' };
  } finally { clearTimeout(timer); }
}

module.exports = { configured, planFor, planUrl, TIMEOUT_MS };
