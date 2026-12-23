'use strict';

/**
 * A-0482 Tageslauf „Dein Fit-Inn-Jahr“ – berechnet die Rückblicke aller Mitglieder (nachts, gestaffelt).
 * -----------------------------------------------------------------------------
 * Aufruf im Zentrale-Container (kein Webserver nötig):
 *   docker exec -w /srv/app lena-zentrale node lib/rueckblickLauf.js [--nur 123,456] [--alle] [--pause 4000] [--max 50] [--trocken]
 *   --nur   nur diese Mitglieds-IDs (z. B. Markus für den Probelauf), kein Vergleich nötig (Rang aus gespeicherter Verteilung)
 *   --alle  alle Mitglieder (Status MEMBER): erst berechnen, dann „Top X %“ aus der Verteilung aller Erwachsenen ≥ 90 Tage
 *   --pause Wartezeit zwischen zwei Mitgliedern in ms (Standard 4000 – MyWellness-Brücke schonen, Sperr-Risiko)
 *   --loeschen  Rückweg: alle gespeicherten Rückblicke + Verteilung löschen (Abmeldungen bleiben)
 *   --trocken  nichts speichern, nur zählen
 *   --pop-datei <json>  Probelauf: „Top X %“ aus dieser Verteilung (nichts wird gespeichert)
 * Last: ein Mitglied nach dem anderen (nie parallel). 5 MyWellness-Fehler in Folge → die Brücke wird für den Rest des Laufs
 * nicht mehr gefragt (Rückblicke dann nur aus Check-ins, Rang als „vorläufig“ markiert) und das Ergebnis meldet das.
 * Nur Zahlen im Protokoll – keine Namen, keine Werte.
 */

const RB = require('./waRueckblick');
const SP = require('./rueckblickSpeicher');

const FEHLER_STOPP = 5;
const SPERR_TAGE = 14;

function warte(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listOf(j) { return Array.isArray(j) ? j : (j && Array.isArray(j.result) ? j.result : []); }

/** Alle Mitglieds-IDs (Magicline, Status MEMBER), seitenweise. → [id,…] */
async function mitgliederIds(M, o) {
  const ids = []; let offset = null; let seiten = 0;
  for (;;) {
    const r = await M.ml('GET', '/customers?sliceSize=100&customerStatus=MEMBER' + (offset != null ? '&offset=' + encodeURIComponent(offset) : ''));
    if (!r || r.status !== 200) { if (r && r.status === 429) await warte(5000); if (++seiten > 40) break; continue; }
    listOf(r.json).forEach(function (c) { if (c && c.id != null) ids.push(String(c.id)); });
    seiten++;
    if (!(r.json && r.json.hasNext && r.json.offset != null) || seiten > 60) break;
    offset = r.json.offset;
    await warte((o && o.seitenPause) || 300);
  }
  return Array.from(new Set(ids));
}

/**
 * Lauf. o: { ids, alle, pause, max, trocken, log(fn) } → { gesamt, ok, zuWenig, abgemeldet, fehler, mwAus, minderj, popN }
 */
async function lauf(o) {
  o = o || {};
  const log = typeof o.log === 'function' ? o.log : function () {};
  const M = require('./members');
  const pause = o.pause != null ? o.pause : 4000;
  let ids = o.ids && o.ids.length ? o.ids.map(String) : (o.alle ? await mitgliederIds(M) : []);
  if (o.max > 0) ids = ids.slice(0, o.max);
  const erg = { gesamt: ids.length, ok: 0, zuWenig: 0, abgemeldet: 0, fehler: 0, mwAus: false, minderj: 0, popN: 0 };
  const sammel = [];   // { id, res } der erfolgreich berechneten (ohne Rang)
  let mwFolge = 0, mwSkip = false;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    let r = null;
    try { r = await RB.erzeugen(id, { nichtSpeichern: true, pop: null, mwSkip: mwSkip }); } catch (e) { r = null; }
    if (r && r.mwFehler) { mwFolge++; if (mwFolge >= FEHLER_STOPP && !mwSkip) { mwSkip = true; erg.mwAus = true; log('MyWellness-Brücke ' + FEHLER_STOPP + '× in Folge ohne Antwort – ab jetzt nur Check-ins'); } } else if (r && (r.ok || r.grund === 'zu_wenig')) mwFolge = 0;
    if (!r) erg.fehler++;
    else if (r.ok) { erg.ok++; if (r.minderj) erg.minderj++; sammel.push({ id: id, r: r }); }
    else if (r.grund === 'zu_wenig') erg.zuWenig++;
    else if (r.grund === 'abgemeldet') erg.abgemeldet++;
    else erg.fehler++;
    if ((i + 1) % 25 === 0) log('… ' + (i + 1) + '/' + ids.length);
    if (i < ids.length - 1 && pause > 0) await warte(pause);
  }
  // Verteilung (nur Erwachsene ≥ 90 Tage Mitgliedschaft; nur Zahlen) – bei „--alle“ neu, sonst die gespeicherte
  let pop = null;
  if (o.alle) {
    const z = sammel.filter(function (x) { return !x.r.minderj && x.r.seit90; }).map(function (x) { return x.r.tage; });
    // Mitglieder ohne ein einziges Trainingstag zählen als 0 mit – sonst wäre „Top X %“ zu großzügig
    const nullen = Math.max(0, erg.gesamt - sammel.length - erg.abgemeldet - erg.fehler);
    for (let i = 0; i < nullen; i++) z.push(0);
    erg.popN = z.length;
    if (!o.trocken) await SP.popSpeichern(z);
    pop = { z: z.slice().sort(function (a, b) { return a - b; }) };
  } else if (o.popDatei) {   // nur für Probeläufe: Verteilung aus einer Datei {"z":[Zahlen]} bzw. {"zaehlungen":[…]} (nichts wird gespeichert)
    let z = []; try { const j = JSON.parse(require('fs').readFileSync(o.popDatei, 'utf8')); z = (j.z || j.zaehlungen || []).map(Number).filter(function (x) { return isFinite(x) && x >= 0; }); } catch (e) { z = []; }
    pop = { z: z.sort(function (a, b) { return a - b; }) };
  } else pop = await SP.popLesen();
  // Rang eintragen + speichern
  const gespeichert = [];
  for (const x of sammel) {
    const rb = x.r.rb;
    if (!rb.minderj) {
      const rang = RB.rangProzent(rb.tage, pop);
      rb.rang = rang; rb.rangVorlaeufig = rang != null && (x.r.mwOk === false);
    }
    if (o.trocken) continue;
    // A-0562: zwischen Berechnung und Speichern können Stunden liegen – Widerruf in der Zeit beachten
    if (await SP.speichern(x.id, await RB.vorSpeichern(x.id, rb))) gespeichert.push(x.id); else { erg.fehler++; erg.ok--; }
  }
  if (!o.trocken && o.alle) {
    try { await require('./store').redisPipeline([['SET', 'rueckblick:ids', JSON.stringify({ at: Date.now(), ids: gespeichert }), 'EX', String(SPERR_TAGE * 4 * 86400)]]); } catch (e) {}
  }
  return erg;
}

function argsLesen(argv) {
  const o = { ids: [], alle: false, pause: 4000, max: 0, trocken: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--alle') o.alle = true;
    else if (a === '--trocken') o.trocken = true;
    else if (a === '--nur') o.ids = String(argv[++i] || '').split(/[,;\s]+/).filter(function (x) { return /^\d{1,12}$/.test(x); });
    else if (a === '--pause') o.pause = Math.max(0, parseInt(argv[++i], 10) || 0);
    else if (a === '--max') o.max = Math.max(0, parseInt(argv[++i], 10) || 0);
    else if (a === '--pop-datei') o.popDatei = String(argv[++i] || '');
  }
  return o;
}

async function main(argv) {
  const o = argsLesen(argv || process.argv.slice(2));
  if ((argv || process.argv.slice(2)).indexOf('--loeschen') >= 0) { const n = await SP.alleLoeschen(); console.log('[rueckblick-lauf] GELÖSCHT ' + n + ' Einträge (Abmeldungen und gesendet-Merker bleiben)'); return 0; }
  if (!o.alle && !o.ids.length) { console.log('Nichts zu tun: --alle oder --nur <ids>'); return 2; }
  const t0 = Date.now();
  o.log = function (t) { console.log('[rueckblick-lauf] ' + t); };
  const e = await lauf(o);
  console.log('[rueckblick-lauf] FERTIG ' + JSON.stringify(e) + ' in ' + Math.round((Date.now() - t0) / 1000) + ' s' + (o.trocken ? ' (trocken, nichts gespeichert)' : ''));
  return e.fehler > Math.max(3, e.gesamt * 0.1) ? 1 : 0;
}

module.exports = { lauf, mitgliederIds, argsLesen, main };
if (require.main === module) main().then(function (c) { process.exit(c); }).catch(function (e) { console.error('[rueckblick-lauf] FEHLER ' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
