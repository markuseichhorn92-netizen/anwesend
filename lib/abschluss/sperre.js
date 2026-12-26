'use strict';
/**
 * A-0734 · Schutz vor doppelten Verträgen: Die neue Seite schickt je Abschluss eine zufällige Kennung (abschlussId) mit.
 * Dieselbe Kennung legt nie zwei Verträge an. Nach Funkloch oder Zeitlimit fragt die Seite damit nur den Stand ab.
 * Gespeichert wird 24 h: Stand, Zeit, Mitgliedsnummer, bei Ablehnung Status und Fehlercode von Magicline (A-0737). Keine Namen, keine Bankdaten.
 */
const { redisPipeline, hasStore } = require('../store');
const EX = '86400', ALT_MS = 180000;   // nach 3 Min ohne Ergebnis gilt ein Lauf als unklar (Prozess weg)
const key = (id) => 'abschluss:' + id;
const gueltig = (id) => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);

/** Stand zu einer Kennung: laeuft | fertig | fehlgeschlagen | unklar | unbekannt */
async function stand(id) {
  if (!hasStore) return { stand: 'unklar' };
  try {
    const [v] = await redisPipeline([['GET', key(id)]]);
    if (!v) return { stand: 'unbekannt' };
    const o = JSON.parse(v);
    if (o.stand === 'laeuft' && Date.now() - o.zeit > ALT_MS) return { stand: 'unklar' };
    return { stand: o.stand, customerNumber: o.customerNumber || null, weiter: o.weiter || undefined };
  } catch (e) { return { stand: 'unklar' }; }
}
/** true = Kennung war frei und gehört jetzt diesem Aufruf. Ohne Speicher darf der Abschluss wie bisher laufen, Verwerfen aber nicht. */
async function belegen(id, st) {
  if (!hasStore) return !st;
  try { const [r] = await redisPipeline([['SET', key(id), JSON.stringify({ stand: st || 'laeuft', zeit: Date.now() }), 'EX', EX, 'NX']]); return !!r; }
  catch (e) { return !st; }
}
async function merken(id, st, customerNumber, grund, weiter) {
  if (!hasStore) return;
  try { await redisPipeline([['SET', key(id), JSON.stringify({ stand: st, zeit: Date.now(), customerNumber: customerNumber || undefined, grund: grund || undefined, weiter: weiter || undefined }), 'EX', EX]]); } catch (e) { /* Stand bleibt „laeuft“ und wird nach 3 Min unklar */ }
}
module.exports = { gueltig, stand, belegen, merken };
