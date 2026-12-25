'use strict';
/**
 * A-0734 · Schalter für den Online-Abschluss (/mitglied-werden).
 *   ABSCHLUSS_LOOK=alt     alle sehen die bisherige Seite (auch wenn die Variable fehlt oder unbekannt ist)
 *   ABSCHLUSS_LOOK=markus  bisherige Seite für alle, neue nur mit Cookie. Gesetzt wird es über /mitglied-werden?look=markus,
 *                          gelöscht über ?look=alt. Der Link ist nirgends verlinkt, aber kein Zugangsschutz.
 *   ABSCHLUSS_LOOK=neu     alle sehen die neue Seite
 */
const COOKIE = 'fi_abschluss';
const modus = (env) => { const m = String((env || process.env).ABSCHLUSS_LOOK || '').trim().toLowerCase(); return m === 'neu' || m === 'markus' ? m : 'alt'; };
const hatCookie = (req) => String((req.headers && req.headers.cookie) || '').split(';').some((c) => c.trim() === COOKIE + '=neu');

/** → { seite: 'alt'|'neu', test: bool, cookie?: string, weiter?: string } ; weiter = Ziel der Weiterleitung ohne look-Angabe */
function entscheide(req, env) {
  const m = modus(env), u = new URL(req.url || '/', 'http://x'), look = u.searchParams.get('look');
  if (m === 'markus' && (look === 'markus' || look === 'alt')) {
    u.searchParams.delete('look');
    const q = u.searchParams.toString(), an = look === 'markus';
    return { seite: an ? 'neu' : 'alt', test: an, weiter: '/mitglied-werden' + (q ? '?' + q : ''),
      cookie: COOKIE + '=' + (an ? 'neu; Max-Age=2592000' : '; Max-Age=0') + '; Path=/mitglied-werden; HttpOnly; Secure; SameSite=Lax' };
  }
  if (m === 'neu') return { seite: 'neu', test: false };
  return m === 'markus' && hatCookie(req) ? { seite: 'neu', test: true } : { seite: 'alt', test: false };
}
module.exports = { entscheide, modus, COOKIE };
