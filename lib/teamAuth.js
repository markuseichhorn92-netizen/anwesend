'use strict';

/**
 * Team-Backend-Authentifizierung.
 * --------------------------------
 * Einfaches, sicheres Login fürs Studio-Team: ein gemeinsames Passwort
 * (Env-Var TEAM_PASSWORD) -> serverseitige Session (KV, wie bei Mitgliedern).
 * Token nur per Bearer-Header; Session in KV (revozierbar, Ablauf 12 h).
 *
 * Bewusst kein Passwort im Code/Repo (öffentlich!) — nur als Env-Var.
 * Wird später auf Einzel-Accounts erweitert; die Schnittstelle bleibt gleich.
 */

const crypto = require('node:crypto');
const { redisPipeline, hasStore } = require('./store');

const PASSWORD = process.env.TEAM_PASSWORD || '';
const TTL = parseInt(process.env.TEAM_SESSION_TTL || '', 10) || (60 * 60 * 12);   // 12 h

const hasTeamAuth = !!PASSWORD && hasStore;

function safeEqual(a, b) {
  try {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  } catch (e) { return false; }
}

function verifyPassword(pw) {
  return !!PASSWORD && safeEqual(pw, PASSWORD);
}

// user: Identitäts-Objekt ODER String (rückwärtskompatibel).
//   Objekt -> so speichern (plus at);  String -> { user:<string>, at } (wie bisher).
async function createSession(user, ttlSec) {
  if (!hasStore) return null;
  const token = crypto.randomBytes(32).toString('hex');
  const ttl = (ttlSec && ttlSec > 0) ? Math.floor(ttlSec) : TTL;
  const ident = (user && typeof user === 'object')
    ? Object.assign({}, user, { at: Date.now() })
    : { user: user || 'team', at: Date.now() };
  await redisPipeline([['SET', 'tsess:' + token, JSON.stringify(ident), 'EX', String(ttl)]]);
  return token;
}

async function getSession(token) {
  if (!token || !hasStore) return null;
  const [v] = await redisPipeline([['GET', 'tsess:' + token]]);
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}

async function destroySession(token) {
  if (!token || !hasStore) return;
  try { await redisPipeline([['DEL', 'tsess:' + token]]); } catch (e) {}
}

function bearer(req) {
  const a = req.headers['authorization'] || '';
  return a.replace(/^Bearer\s+/i, '').trim() || null;
}

// ── Lena-Zugang (A-0355) ──
// Eigener, fester Schlüssel für die Assistentin (Env LENA_TEAM_TOKEN, mind. 32
// Zeichen; ohne Variable ist der Weg aus). Rolle 'lena' = Admin-Rechte, aber:
//  - nicht auf LENA_DENY (Login/Logout, Login als Mitglied, Geräte-Push,
//    Mitarbeiterliste) – dort 401 wie ohne Anmeldung;
//  - jede schreibende Anfrage landet im Audit (finnaud, actorKind 'lena').
const LENA_TOKEN = process.env.LENA_TEAM_TOKEN || '';
const hasLenaToken = LENA_TOKEN.length >= 32;
const LENA_DENY = ['login', 'logout', 'impersonate', 'push', 'employees'];
const LENA_SESSION = Object.freeze({ user: 'Lena', name: 'Lena', role: 'lena', via: 'token' });

function teamPath(req) {
  try { return new URL(String((req && req.url) || ''), 'http://x').pathname.replace(/\/+$/, ''); } catch (e) { return ''; }
}

function lenaDenied(req) {
  const m = /^\/api\/team\/([a-z0-9-]+)$/.exec(teamPath(req));
  return !m || LENA_DENY.indexOf(m[1]) >= 0;
}

async function lenaAudit(req) {
  const method = String((req && req.method) || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const tool = teamPath(req).replace(/^\/api\/team\//, 'team/');
  try { console.log('[lena-team] ' + method + ' ' + tool + ' at=' + new Date().toISOString()); } catch (e) {}
  try {
    await require('./finn/audit').record({ agent: 'team-api', tool: tool, risk: 'team_write', channel: 'team-token',
      status: 'request', via: method, kind: 'lena_team', actor: { kind: 'lena', id: 'lena' } });
  } catch (e) {}
}

// Bequemer Guard: liefert die Team-Session oder null.
async function requireTeam(req) {
  const t = bearer(req);
  if (t && hasLenaToken && safeEqual(t, LENA_TOKEN)) {
    if (lenaDenied(req)) return null;
    await lenaAudit(req);
    return Object.assign({}, LENA_SESSION);
  }
  return getSession(t);
}

// Rolle einer Session bestimmen. Angestellte (Trainer-Login) tragen immer
// role:'trainer'; der Passwort-Login setzt role:'admin'. Alt-/Passwort-Sessions
// ohne role-Feld gelten bewusst als Admin (nur der Passwort-Weg konnte je
// role-lose Sessions erzeugen) – so verliert niemand mitten in der 12-h-Sitzung
// seine Rechte, während echte Trainer nie versehentlich Admin werden.
/**
 * Rolle einer Sitzung.
 *
 * Fiel frueher auf 'admin' zurueck – ein Uebergangswert fuer Sitzungen aus der
 * Zeit vor dem Rollenfeld. Der hat sich erledigt: Sitzungen laufen nach TTL
 * (12 h) ab, und es gibt genau zwei Wege, eine zu erzeugen (api/team/login),
 * beide setzen die Rolle ausdruecklich.
 *
 * Ein fehlendes Feld ist also kein Altbestand mehr, sondern ein Fehler – und
 * dann ist die kleinere Berechtigung die richtige Antwort. Ein Schreibfehler
 * beim Anlegen der Sitzung machte vorher aus einer Angestellten still eine
 * Administratorin.
 */
function roleOf(sess) {
  if (!sess) return null;
  return sess.role || 'trainer';
}
// Lena (fester Schlüssel) zählt als Admin – die Ausnahmen regelt requireTeam.
function isAdmin(sess) { const r = roleOf(sess); return r === 'admin' || r === 'lena'; }

module.exports = {
  hasTeamAuth, verifyPassword, createSession, getSession, destroySession,
  bearer, requireTeam, roleOf, isAdmin, TTL, hasLenaToken, LENA_DENY,
};
