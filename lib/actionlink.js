'use strict';

/**
 * Aktions-Links (Team → Mitglied): geburtsdatum-gesicherter Auto-Login-Deeplink.
 * ------------------------------------------------------------------------------
 * Das Team erzeugt für ein Mitglied einen Link zu einer konkreten Selbst-Service-
 * Aktion (Zahlungsdaten, Adresse, Vertrag, Pause, Kündigung, Dokumente). Öffnet
 * das Mitglied den Link, fragt das Portal EINMAL das Geburtsdatum ab; stimmt es,
 * wird eine echte Mitglieder-Sitzung geprägt und direkt zur Aktion navigiert.
 *
 * Sicherheit:
 *  - Token = crypto.randomBytes(24) hex (48 Zeichen, hohe Entropie).
 *  - Geburtsdatum als zweiter Faktor: der Link allein reicht nicht.
 *  - Max. MAX_ATTEMPTS Fehlversuche pro Token, danach wird er gelöscht.
 *  - Einmal-Nutzung: nach erfolgreichem Login wird der Token verbraucht (DEL).
 *    Ausnahme A-0480 (Markus 19.12.2026: „Link soll länger gültig sein, nicht nur einmal“): reine
 *    Ansichts-Links (MEHRFACH: Bericht, Anwesenheit, Werbe-Code – Scopes ohne Schreibrechte) sind
 *    MEHRFACH_TAGE (7) lang mehrfach nutzbar; jedes Öffnen verlangt wieder das Geburtsdatum, höchstens
 *    MAX_USES Öffnungen. Aktions-Links (Pause, Kündigung, Bank, Adresse, Vertrag, Unterlagen) bleiben einmalig.
 *  - Einzelseiten-Modus: die Sitzung gilt nur für die Aufgabe des Links und 30 Min
 *    (lib/linkScope, serverseitig in M.getSession durchgesetzt).
 *  - Ablauf nach ACTION_LINK_TTL_DAYS (Redis EX + expliziter exp-Check).
 *  - Bewusst getrennt vom bestehenden `?mlt=`-Flow (login-magic.js), der ohne
 *    Geburtsdatum auto-einloggt und von ~18 E-Mail-Flows genutzt wird.
 *
 * KV-Key:  alink:<token>  ->  { id, action, screen, sub, exp, attempts, createdAt, createdBy }
 * Grundsatz wie im Bestand: wirft nie nach außen; ohne Store keine Persistenz.
 */

const crypto = require('node:crypto');
const M = require('./members');
const LinkScope = require('./linkScope');
const { redisPipeline, hasStore } = require('./store');

const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || 'https://mitglieder.fit-inn-trier.de').replace(/\/+$/, '');
const TTL_DAYS = Math.max(1, parseInt(process.env.ACTION_LINK_TTL_DAYS, 10) || 7);
const TTL_SEC = TTL_DAYS * 86400;
const MAX_ATTEMPTS = 5;
// A-0480: reine Ansichts-Links – mehrfach nutzbar, an die Person gebunden, jedes Mal Geburtsdatum.
const MEHRFACH = new Set(['report', 'attendance', 'referral', 'rueckblick']);
const MEHRFACH_TAGE = Math.max(1, Math.min(14, parseInt(process.env.ACTION_LINK_VIEW_DAYS, 10) || 7));
const MAX_USES = 30;
function mehrfach(a) { return process.env.ACTION_LINK_MEHRFACH !== '0' && MEHRFACH.has(String(a || '')); }

// Aktion → Ziel-Screen im Portal (+ optionaler Sub-Flow, den der Boot-Code öffnet).
const ACTIONS = {
  payment:   { label: 'Zahlungsdaten & Bankverbindung ändern', screen: 'data',     sub: 'iban' },
  address:   { label: 'Adresse & Kontaktdaten ändern',         screen: 'data',     sub: '' },
  contract:  { label: 'Vertrag ansehen',                       screen: 'contract', sub: '' },
  pause:     { label: 'Mitgliedschaft pausieren',              screen: 'contract', sub: 'pause' },
  cancel:    { label: 'Mitgliedschaft kündigen',               screen: 'contract', sub: 'cancel' },
  documents: { label: 'Dokumente ansehen & hochladen',         screen: 'contract', sub: 'docs' },
  // A-0337 Paket 2 (WhatsApp-Lena): nur Ansichten, kein Sub-Flow.
  attendance: { label: 'Anwesenheitsbestätigung (Check-in-Verlauf)', screen: 'checkins', sub: '' },
  referral:  { label: 'Freunde werben (dein Code)',             screen: 'referral', sub: '' },
  // A-0474: „Mein Fit-Inn-Bericht“ (Lena stellt ihn zusammen, lib/waBericht) – nur Ansicht.
  report:    { label: 'Dein Fit-Inn-Bericht',                   screen: 'report',   sub: '' },
  // A-0482: „Dein Fit-Inn-Jahr 2026“ (Jahresrückblick, lib/waRueckblick) – nur Ansicht.
  rueckblick: { label: 'Dein Fit-Inn-Jahr',                     screen: 'rueckblick', sub: '' },
};
function actionMeta(a) { return ACTIONS[a] || null; }

const key = (t) => 'alink:' + t;

async function save(token, rec, ttlSec) {
  try { await redisPipeline([['SET', key(token), JSON.stringify(rec), 'EX', String(Math.max(1, Math.floor(ttlSec)))]]); return true; }
  catch (e) { return false; }
}
async function get(token) {
  if (!token || !hasStore) return null;
  let v = null; try { [v] = await redisPipeline([['GET', key(token)]]); } catch (e) {}
  if (!v) return null; try { return JSON.parse(v); } catch (e) { return null; }
}
async function del(token) { if (hasStore) { try { await redisPipeline([['DEL', key(token)]]); } catch (e) {} } }

// Team erzeugt einen Link. Liefert { ok, token, url, action, label, expiresAt }.
async function create(opts) {
  opts = opts || {};
  const meta = actionMeta(opts.action);
  if (!meta) return { ok: false, error: 'bad_action' };
  const id = String(opts.memberId || '').trim();
  if (!id) return { ok: false, error: 'no_member' };
  if (!hasStore) return { ok: false, error: 'no_store' };
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const multi = mehrfach(opts.action);
  const ttl = multi ? MEHRFACH_TAGE * 86400 : TTL_SEC;
  const rec = {
    id: id, action: opts.action, screen: meta.screen, sub: meta.sub,
    exp: now + ttl * 1000, attempts: 0,
    createdAt: now, createdBy: String(opts.createdBy || '').slice(0, 80),
  };
  if (multi) { rec.mehrfach = true; rec.uses = 0; }
  if (opts.code === true) rec.code = true;   // A-0584: Rückblick-Mail – Körper-/Kraftwerte erst nach dem E-Mail-Code
  if (!(await save(token, rec, ttl))) return { ok: false, error: 'store_failed' };
  try { require('./linkSchutz').merke(id, PUBLIC_BASE + '/mitglieder?alt=' + token); } catch (e) {}   // A-0471: echter Link dieses Zugs
  return { ok: true, token: token, url: PUBLIC_BASE + '/mitglieder?alt=' + token, action: opts.action, label: meta.label, expiresAt: rec.exp, mehrfach: multi, tage: multi ? MEHRFACH_TAGE : TTL_DAYS };
}

// Öffentliche Vorschau (kein PII): nur ob gültig + welche Aktion, für die Bestätigungsseite.
async function peek(token) {
  const rec = await get(token);
  if (!rec) return { ok: false, error: 'not_found' };
  if (rec.exp && Date.now() > rec.exp) { await del(token); return { ok: false, error: 'expired' }; }
  const meta = actionMeta(rec.action) || {};
  return { ok: true, action: rec.action, label: meta.label || '', mehrfach: !!rec.mehrfach };
}

// Geburtsdatum prüfen und – bei Treffer – eine Mitglieder-Sitzung prägen.
// Liefert { ok, token(session), screen, sub, memberId } | { ok:false, error, attemptsLeft }.
async function verify(token, birthdate) {
  const rec = await get(token);
  if (!rec) return { ok: false, error: 'not_found' };
  if (rec.exp && Date.now() > rec.exp) { await del(token); return { ok: false, error: 'expired' }; }
  if ((rec.attempts || 0) >= MAX_ATTEMPTS) { await del(token); return { ok: false, error: 'locked', attemptsLeft: 0 }; }

  let member = null; try { member = await M.getMember(rec.id); } catch (e) {}
  const want = member ? M.isoDate(member.dateOfBirth) : '';
  const got = M.isoDate(birthdate);
  if (!want || !got || want !== got) {
    rec.attempts = (rec.attempts || 0) + 1;
    if (rec.attempts >= MAX_ATTEMPTS) { await del(token); return { ok: false, error: 'locked', attemptsLeft: 0 }; }
    const ttl = Math.max(1, Math.floor((rec.exp - Date.now()) / 1000));
    await save(token, rec, ttl);   // Restlaufzeit beibehalten
    return { ok: false, error: 'birthdate', attemptsLeft: Math.max(0, MAX_ATTEMPTS - rec.attempts) };
  }

  if (rec.mehrfach) {                                     // A-0480: Ansichts-Link bleibt (Restlaufzeit), Zähler statt Verbrauch
    rec.uses = (rec.uses || 0) + 1; rec.attempts = 0; rec.lastAt = Date.now();
    if (rec.uses >= MAX_USES) await del(token);
    else await save(token, rec, Math.max(1, Math.floor((rec.exp - Date.now()) / 1000)));
  } else {
    await del(token);                                     // Einmal-Nutzung: Token verbrauchen
  }
  // Einzelseiten-Modus (A-0337 Teil 3): KEIN Vollzugang mehr. Die Sitzung ist an die
  // eine Aufgabe des Links gebunden (scope) und läuft nach LinkScope.SCOPE_TTL_SEC ab.
  // Gilt auch für Links, die vor der Umstellung verschickt wurden (Aktion steht im Datensatz).
  const scope = LinkScope.isScope(rec.action) ? rec.action : '';
  if (!scope) return { ok: false, error: 'bad_action' };
  let session = null;
  try { session = await M.createSession(rec.id, LinkScope.SCOPE_TTL_SEC, { scope: scope }); } catch (e) {}
  if (!session) return { ok: false, error: 'session_failed' };
  if (rec.code && scope === 'rueckblick') {
    let zu = false; try { zu = await require('./rueckblickAnfrage').sperren(session); } catch (e) { zu = false; }
    if (!zu) return { ok: false, error: 'session_failed' };   // ohne Sperre keine Sitzung – sonst wären die Werte ohne Code sichtbar
  }
  const meta = actionMeta(rec.action) || {};
  return { ok: true, token: session, memberId: rec.id, scope: scope, ttlSec: LinkScope.SCOPE_TTL_SEC, label: meta.label || '', screen: rec.screen || meta.screen || 'home', sub: rec.sub || meta.sub || '' };
}

module.exports = {
  create, peek, verify, actionMeta, ACTIONS, get,   // get: A-0471 Link-Schutz prüft Token vor dem Versand (nur lesen)
  TTL_DAYS, MAX_ATTEMPTS, PUBLIC_BASE, hasStore,
  mehrfach, MEHRFACH, MEHRFACH_TAGE, MAX_USES,   // A-0480
};
