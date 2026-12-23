'use strict';

/**
 * A-0585 Jahresrückblick: erst der Code, dann der Rückblick (Seite /jahr).
 * -----------------------------------------------------------------------------
 * Wer das Kästchen für Körperanalyse/Kraftwerte ankreuzt, bekommt den Code sofort und gibt ihn auf /jahr ein. Erst danach entsteht und startet
 * der Rückblick – am Stück, ohne Code-Karte mittendrin. Ablauf der Seite:
 *   POST /api/rueckblick-anfrage { einw, vorab:true }  → codeSchritt: gesperrte Sitzung, Code unterwegs, noch kein Rückblick
 *   POST /api/member/rueckblick { code, vorab:true }   → rueckblickAnfrage.codePruefen (5 Versuche je Code, 5 Codes je Stunde, 10 Minuten gültig)
 *   POST /api/member/rueckblick { erstellen:true }     → vorbereiten; mit ohne:true ausdrücklich ohne Werte und ohne Code
 * Schalter RUECKBLICK_CODE_VORAB (Standard aus), wirkt nur mit RUECKBLICK_ANFRAGE_MODUS=code und RUECKBLICK_EINWILLIGUNG.
 */

const RBK = require('./waRueckblick');
const A = function () { return require('./rueckblickAnfrage'); };   // erst beim Aufruf (gegenseitiger Bezug); Abrufe laufen über A().D wie dort
const pipe = function (c) { return A().D.store().redisPipeline(c); };
const MERKER_TTL = 90 * 86400;

function an() { return RBK.einwAn() && A().modus() === 'code' && /^(1|an|ja|true)$/i.test(String(process.env.RUECKBLICK_CODE_VORAB || '').trim()); }

/** Gespeicherten Rückblick nehmen, wenn er frisch und vollständig ist, sonst neu berechnen. → { ok, rb } | { ok:false, grund, alt } */
async function aktuell(id, eo) {
  const D = A().D, RB = D.RB(); const rb = await D.SP().lesen(id);
  // A-0560: mit Schalter gilt nur ein vollständiger Rückblick (beide Quellen da) als frisch – ein lückenhafter oder älterer wird neu berechnet
  const taugt = !require('./trainingstage').on() || (rb && rb.abgleich === true && !rb.unvollstaendig);
  const werteFehlen = RBK.einwAn() && rb && !rb.minderj && !rb.werteDa && (await RB.gesundheitErlaubt(id));   // Einwilligung kam nach dem letzten Berechnen
  const werteAlt = rb && !rb.minderj && rb.werteDa === true && rb.werteStand !== RBK.WERTE_STAND;   // A-0593: Werte noch nach der alten Auswertung
  if (rb && taugt && !werteFehlen && !werteAlt && rb.erzeugt && (D.now() - Date.parse(rb.erzeugt)) < 12 * 3600 * 1000) return { ok: true, rb: rb };
  const r = await RB.erzeugen(id, eo || {});
  return r && r.ok ? { ok: true, rb: r.rb } : { ok: false, grund: r && r.grund, alt: rb };
}
/** Rückblick über die Seite geholt: Doppelversand-Schutz (A-0521) + Zähler. */
async function geholt(id) {
  await pipe([['SET', 'rueckblick:gesendet:' + id, 'seite', 'EX', String(MERKER_TTL)]]);
  try { await require('./opsStat').bump('rueckblick_anfrage_seite'); } catch (e) {}
}
/** Gesperrte Sitzung anlegen, Kreuz vormerken, Code schicken. Der Rückblick wird hier noch nicht berechnet. Klappt der Versand nicht, bleibt codeFehler für die Seite. */
async function codeSchritt(id, host) {
  const S = A(), sek = String(S.SESSION_SEC); const token = await S.D.M().createSession(id, S.SESSION_SEC, { scope: 'rueckblick' }); const h = S._intern.tokHash(token);
  await pipe([['SET', 'rbanf:sperre:' + h, '1', 'EX', sek], ['SET', 'rbanf:einw:' + h, RBK.EINW_VERSION, 'EX', sek]]);
  const c = await S.codeSenden(id, token, host).catch(function () { return { ok: false, error: 'nicht_zugestellt' }; });
  const body = { ok: true, schritt: 'code', token: token, ttlSec: S.SESSION_SEC, scope: 'rueckblick', go: 'home', codeNoetig: true };
  return { status: 200, body: Object.assign(body, c.ok ? { kanal: c.kanal, hint: c.hint } : { codeFehler: c.error }) };
}
/**
 * Letzter Schritt auf /jahr: Rückblick bereitstellen, bevor er startet. Nur nach richtigem Code – oder mit o.ohne (ausdrücklich ohne Werte,
 * gilt für die ganze Sitzung). Darf wiederholt werden. → { ok, werteFehlen? } | { ok:false, error }
 */
async function vorbereiten(sessId, token, o) {
  if (!an()) return { ok: false, error: 'aus' };
  const h = A()._intern.tokHash(token), bau = 'rbanf:bau:' + sessId;
  if (o && o.ohne === true) await pipe([['SET', 'rbanf:ohne:' + h, '1', 'EX', String(A().SESSION_SEC)], ['DEL', 'rbanf:einw:' + h, 'rbanf:ch:' + h]]);
  const s = await pipe([['GET', 'rbanf:ohne:' + h], ['GET', 'rbanf:frei:' + h]]);
  const ohne = s[0] != null;
  if (!ohne && s[1] == null) return { ok: false, error: 'code_noetig' };
  const n = await pipe([['INCR', bau], ['EXPIRE', bau, '3600']]); if (!(Number(n[0]) <= 10)) return { ok: false, error: 'zu_viele' };
  // A-0607: Ursache des Fehlers nach der Code-Bestätigung: api/member/rueckblick hatte kein Zeitlimit in vercel.json (Standard 10 s) → der Router antwortete
  // nach 10 s mit 504, die Berechnung mit Werten (Abruf bis ~60 s) lief ungesehen weiter. Jetzt 120 s; die Wiederholungen unten bleiben innerhalb davon.
  // A-0606: Nach der Code-Bestätigung scheiterte der erste Versuch oft nach ~10 s (Ursache nicht sichtbar, Fehler wurden verschluckt). Jetzt:
  // Ursache protokollieren (ohne Namen/IDs), einmal kurz wiederholen, zuletzt ohne Körper-/Kraftwerte – nie mit mehr Daten als erlaubt.
  const t0 = Date.now();
  let a = await versuch(sessId, 1, undefined);
  if (!a.ok && !endgueltig(a) && !a.alt && Date.now() - t0 < 30000) a = await versuch(sessId, 2, { ms: 20000 });
  let ohneWerteNotfall = false;
  if (!a.ok && !endgueltig(a) && !a.alt && !ohne && Date.now() - t0 < 50000) { a = await versuch(sessId, 3, { ms: 20000, health: false }); ohneWerteNotfall = a.ok; }
  const rb = a.ok ? a.rb : (!endgueltig(a) ? a.alt : null);   // Störung: lieber den gespeicherten zeigen
  if (!rb) return { ok: false, error: endgueltig(a) ? 'kein_rueckblick' : 'fehler' };
  await geholt(sessId);
  return ohneWerteNotfall || (!ohne && !rb.minderj && !rb.werteDa) ? { ok: true, werteFehlen: true } : { ok: true };
}
function endgueltig(a) { return !a.ok && (a.grund === 'zu_wenig' || a.grund === 'abgemeldet'); }
/** Ein Versuch; wirft nie. Fehlschläge landen im Protokoll und im Zähler rueckblick_fehler_<grund> (keine Personendaten). */
async function versuch(sessId, nr, eo) {
  const t = Date.now(); let a;
  try { a = await aktuell(sessId, eo); } catch (e) { a = { ok: false, grund: 'ausnahme', alt: null, name: String((e && (e.code || e.name)) || 'Error').slice(0, 30) }; }
  if (!a.ok && !endgueltig(a)) {
    const grund = String(a.grund || 'unbekannt').replace(/[^a-z_]/gi, '').slice(0, 30) || 'unbekannt';
    try { console.log('[rueckblick-fehler] ' + JSON.stringify({ grund: grund, versuch: nr, ms: Date.now() - t, name: a.name || null, altDa: !!a.alt })); } catch (e) {}
    try { await require('./opsStat').bump('rueckblick_fehler_' + grund); } catch (e) {}
  }
  return a;
}
module.exports = { an, aktuell, geholt, codeSchritt, vorbereiten, _intern: { versuch } };
