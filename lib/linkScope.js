'use strict';

/**
 * Einzelseiten-Modus für Aktions-Links (A-0337 Teil 3).
 * ------------------------------------------------------------------------------
 * Wer über einen Lena-/Team-Link (lib/actionlink, ?alt=…) in den Mitgliederbereich
 * kommt, bekommt KEINE volle Sitzung mehr, sondern eine kurze Sitzung, die an
 * GENAU EINE Aufgabe gebunden ist (scope = Aktion des Links). Durchgesetzt wird
 * das serverseitig in M.getSession(token, { ep }):
 *   - Sitzung ohne scope (normale Anmeldung)  -> unverändert, alles erlaubt.
 *   - Sitzung mit scope                       -> nur die Endpunkte aus SCOPES[scope].eps
 *                                                (+ ALWAYS); sonst wie „nicht angemeldet".
 *   - Aufruf ohne ep (Altcode, neue Endpunkte) -> gesperrt (fail closed).
 * Feinere Grenzen innerhalb eines Endpunkts (z. B. update: nur „payment") stehen
 * in SCOPES[scope].update und werden im Endpunkt selbst geprüft.
 *
 * Die Liste ist im Frontend (mitglieder.html, TASK_EPS) gespiegelt – nur damit
 * die Oberfläche keine gesperrten Aufrufe absetzt. Der Test vergleicht beide.
 */

const SCOPE_TTL_SEC = Math.max(300, parseInt(process.env.ACTION_LINK_SESSION_SEC, 10) || 1800);   // 30 Min

const ALWAYS = ['logout', 'client-error'];

const SCOPES = {
  payment:    { eps: ['me', 'update'], update: ['payment'] },
  address:    { eps: ['me', 'update'], update: ['address', 'contact'] },
  contract:   { eps: ['me', 'contract-copy', 'membership-pdf'] },
  pause:      { eps: ['me', 'pause-info', 'pause', 'pause-attest'] },
  // Kündigung: die Beitragspause ist im Kündigungsablauf das Rückhol-Angebot.
  cancel:     { eps: ['me', 'cancel', 'pause-info', 'pause', 'pause-attest'] },
  documents:  { eps: ['me', 'documents', 'contract-copy'] },
  attendance: { eps: ['me', 'checkins', 'checkin-pdf'] },
  referral:   { eps: ['me'] },
  report:     { eps: ['me', 'report'] },   // A-0474: nur den eigenen Bericht lesen
  rueckblick: { eps: ['me', 'rueckblick'] },   // A-0482: nur den eigenen Jahresrückblick lesen (+ „Keinen Rückblick mehr“)
};

function isScope(s) { return Object.prototype.hasOwnProperty.call(SCOPES, String(s || '')); }

function allows(scope, ep) {
  if (!scope) return true;                        // normale Sitzung
  if (!isScope(scope) || !ep) return false;       // unbekannt / ohne Angabe -> zu
  ep = String(ep);
  return ALWAYS.indexOf(ep) >= 0 || SCOPES[scope].eps.indexOf(ep) >= 0;
}

function allowsUpdate(scope, type) {
  if (!scope) return true;
  const s = SCOPES[scope];
  return !!(s && s.update && s.update.indexOf(String(type || '')) >= 0);
}

module.exports = { SCOPES, ALWAYS, SCOPE_TTL_SEC, isScope, allows, allowsUpdate };
