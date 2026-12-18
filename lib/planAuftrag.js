'use strict';
/**
 * A-0457 · Trainingsplan-Aufträge (Warteschlange) – fester, nachvollziehbarer Zustand je Plan-Zuweisung.
 * -----------------------------------------------------------------------------
 * Markus 18.12.2026: „sorg bitte dafür, dass das mit den Trainingsplänen endlich mal klappt … sauber und zuverlässig“.
 * Befund (7 Tage): 8 „Plan ist fertig“-Zusagen von Lena, 0 davon mit echtem Eintrag; echte Einträge nur per Skript.
 *
 * Ab jetzt gibt es für jede Zuweisung einen AUFTRAG im Speicher (KV):
 *   tp:auftrag:<id>            { id, memberId, vorgangId, prog, name, ersetzen, gewicht, quelle, status, art,
 *                                versuche, pruefungen, erstellt, naechster, letzter, verlauf[], gemeldet }
 *   tp:auftraege:offen         Menge der offenen Auftrags-Ids (Worker + Wächter lesen nur diese)
 *   tp:auftrag:mitglied:<ml>   Id des offenen Auftrags eines Mitglieds (höchstens einer gleichzeitig)
 *
 * status: offen (wartet auf Nachversuch) · pruefen (Dienst sagte ok, Lese-Brücke hat noch nicht bestätigt) ·
 *         laeuft (Worker arbeitet gerade) · bestaetigt (Eintrag über Lese-Brücke bestätigt) · aufgegeben (Trainer übernimmt)
 * art:    zuweisen (Dienst muss noch/erneut eintragen) · pruefen (nur noch Bestätigung über die Lese-Brücke)
 *
 * Nachversuche: 3 binnen 30 Minuten (nach 5, 15 und 30 Min ab dem ersten Versuch), danach aufgegeben.
 * Keine Namen/Nummern im Log – nur Ids, Status, Fehlercodes. Wirft nie nach außen (Speicherfehler → null/false).
 */

const { redisPipeline, hasStore } = require('./store');

const TTL = 7 * 86400;                                   // Aufträge 7 Tage aufheben (Wächter, Auswertung)
const NACHVERSUCH_MIN = [5, 15, 30];                     // Minuten ab Erstellung: Versuch 2, 3, 4
const PRUEFUNG_MIN = [2, 6, 12, 20, 30];                 // Minuten ab Erstellung: erneute Brücken-Prüfung
const MAX_ALTER_MIN = 30;                                // nach 30 Min ohne Bestätigung → aufgeben
const SPERRE_S = 240;                                    // ein Worker je Auftrag (Dienst braucht ≤ 110 s + Prüfung)
const KEY = (id) => 'tp:auftrag:' + String(id);
const OFFEN = 'tp:auftraege:offen';
const MKEY = (m) => 'tp:auftrag:mitglied:' + String(m);
const LOCK = (id) => 'tp:auftrag:lock:' + String(id);
const FINAL = ['bestaetigt', 'aufgegeben'];

let clock = () => Date.now();
function _setClock(f) { clock = typeof f === 'function' ? f : (() => Date.now()); }
function jetzt() { return clock(); }

function on() { return process.env.WA_PLAN_WARTESCHLANGE !== '0' && hasStore; }
function rid() { return require('node:crypto').randomBytes(6).toString('hex'); }

async function kvGet(k) { try { const [v] = await redisPipeline([['GET', k]]); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
async function kvSet(k, v, ttl) { try { await redisPipeline([['SET', k, JSON.stringify(v), 'EX', String(ttl || TTL)]]); return true; } catch (e) { return false; } }

/** Neuen Auftrag anlegen. o = { memberId, vorgangId, prog, name, ersetzen, gewicht, quelle, art:'zuweisen'|'pruefen', kanal, versuche, letzter } */
async function neu(o) {
  if (!on()) return null;
  o = o || {};
  const t = jetzt();
  const a = {
    id: rid(), memberId: String(o.memberId), vorgangId: o.vorgangId || null, prog: String(o.prog || ''), name: String(o.name || '').slice(0, 120),
    ersetzen: o.ersetzen === true, gewicht: Number(o.gewicht) >= 30 && Number(o.gewicht) <= 250 ? Number(o.gewicht) : null,
    quelle: String(o.quelle || 'chat').slice(0, 30), kanal: String(o.kanal || 'whatsapp').slice(0, 20),
    status: o.art === 'pruefen' ? 'pruefen' : 'offen', art: o.art === 'pruefen' ? 'pruefen' : 'zuweisen',
    versuche: Number(o.versuche) || 0, pruefungen: Number(o.pruefungen) || 0,
    erstellt: t, naechster: 0, letzter: o.letzter || null, verlauf: (o.dienstOk ? [{ at: t, art: 'dienst', ergebnis: 'ok' }] : []).concat(o.letzter ? [o.letzter] : []), gemeldet: false,
  };
  a.naechster = naechsterZeitpunkt(a);
  if (!(await kvSet(KEY(a.id), a))) return null;
  try { await redisPipeline([['SADD', OFFEN, a.id], ['SET', MKEY(a.memberId), a.id, 'EX', String(TTL)]]); } catch (e) {}
  return a;
}

async function lade(id) { if (!/^[0-9a-f]{12}$/.test(String(id || ''))) return null; const a = await kvGet(KEY(id)); return a && typeof a === 'object' ? a : null; }
async function speichere(a) { if (!a || !a.id) return false; return kvSet(KEY(a.id), a); }

/** Offener Auftrag eines Mitglieds (oder null). Räumt verwaiste Zeiger auf. */
async function offenFuer(memberId) {
  if (!on()) return null;
  let id = null; try { const [v] = await redisPipeline([['GET', MKEY(memberId)]]); id = v || null; } catch (e) { return null; }
  if (!id) return null;
  const a = await lade(id);
  if (!a || FINAL.indexOf(a.status) >= 0) { try { await redisPipeline([['DEL', MKEY(memberId)]]); } catch (e) {} return null; }
  return a;
}

/** Alle offenen Aufträge (status nicht final), nach nächstem Zeitpunkt sortiert. */
async function offene() {
  if (!on()) return [];
  let ids = []; try { const [v] = await redisPipeline([['SMEMBERS', OFFEN]]); ids = Array.isArray(v) ? v : []; } catch (e) { return []; }
  const out = [];
  for (const id of ids) {
    const a = await lade(id);
    if (!a || FINAL.indexOf(a.status) >= 0) { try { await redisPipeline([['SREM', OFFEN, id]]); } catch (e) {} continue; }
    out.push(a);
  }
  return out.sort((x, y) => (x.naechster || 0) - (y.naechster || 0));
}

/** Nächster Zeitpunkt aus Versuchszahl/Prüfzahl (ab Erstellung). null = keiner mehr (aufgeben). */
function naechsterZeitpunkt(a) {
  const plan = a.art === 'pruefen' ? PRUEFUNG_MIN : NACHVERSUCH_MIN;
  const n = a.art === 'pruefen' ? a.pruefungen : Math.max(0, a.versuche - 1);   // Versuch 1 war der Aufruf im Chat
  if (n >= plan.length) return null;
  return a.erstellt + plan[n] * 60000;
}
function faellig(a, t) { t = t == null ? jetzt() : t; return !!a && FINAL.indexOf(a.status) < 0 && a.status !== 'laeuft' && a.naechster != null && a.naechster <= t; }
function ueberfaellig(a, t) { t = t == null ? jetzt() : t; return !!a && FINAL.indexOf(a.status) < 0 && t - a.erstellt > MAX_ALTER_MIN * 60000; }
function alterMin(a, t) { t = t == null ? jetzt() : t; return Math.round((t - ((a && a.erstellt) || t)) / 60000); }

/** Verlaufseintrag (ohne Personendaten). */
function merke(a, art, ergebnis, extra) {
  a.letzter = Object.assign({ at: jetzt(), art: String(art).slice(0, 12), ergebnis: String(ergebnis || '').slice(0, 30) }, extra || {});
  a.verlauf = (a.verlauf || []).concat([a.letzter]).slice(-20);
  return a;
}

/** Auftrag abschließen (bestaetigt | aufgegeben) und aus den Indizes nehmen. */
async function schliesse(a, status, grund) {
  if (!a) return null;
  a.status = FINAL.indexOf(status) >= 0 ? status : 'aufgegeben';
  a.beendet = jetzt(); if (grund) a.grund = String(grund).slice(0, 40);
  a.naechster = null;
  await speichere(a);
  try { await redisPipeline([['SREM', OFFEN, a.id], ['DEL', MKEY(a.memberId)]]); } catch (e) {}
  return a;
}

/** Nach einem Versuch neu einplanen; kein Zeitpunkt mehr → false (Aufrufer gibt auf). */
async function planeWeiter(a) {
  a.status = a.art === 'pruefen' ? 'pruefen' : 'offen';
  a.naechster = naechsterZeitpunkt(a);
  await speichere(a);
  return a.naechster != null;
}

async function sperre(id) { try { const [r] = await redisPipeline([['SET', LOCK(id), String(jetzt()), 'EX', String(SPERRE_S), 'NX']]); return r === 'OK' || r === true; } catch (e) { return false; } }
async function entsperre(id) { try { await redisPipeline([['DEL', LOCK(id)]]); } catch (e) {} }

async function markiereGemeldet(a) { if (!a) return; a.gemeldet = true; await speichere(a); }

function zusammenfassung(a) {
  if (!a) return null;
  return { id: a.id, status: a.status, art: a.art, versuche: a.versuche, pruefungen: a.pruefungen, alterMin: alterMin(a), quelle: a.quelle, letzter: a.letzter && a.letzter.ergebnis, grund: a.grund || null, gemeldet: !!a.gemeldet };
}

module.exports = {
  on, neu, lade, speichere, offene, offenFuer, schliesse, planeWeiter, merke, faellig, ueberfaellig, alterMin, naechsterZeitpunkt,
  sperre, entsperre, markiereGemeldet, zusammenfassung, jetzt, _setClock,
  TTL, NACHVERSUCH_MIN, PRUEFUNG_MIN, MAX_ALTER_MIN, KEY, OFFEN, MKEY, FINAL,
};
