'use strict';

/**
 * A-0560 Abgleich-Lauf „Magicline-Check-ins gegen MyWellness-Trainingstage“ (nur lesen, nichts wird gespeichert oder gesendet).
 * -----------------------------------------------------------------------------
 *   docker exec -w /srv/app lena-zentrale node lib/trainingstageAbgleich.js --alle | --nur 123,456 [--pause 4000] [--max 50] [--stichprobe 60]
 *   --stichprobe N  N Mitglieder gleichmäßig aus der ganzen Liste (statt der ersten N)
 *   --von/--bis     Zeitraum JJJJ-MM-TT (Standard: 1. Januar des Rückblick-Jahres bis heute)
 * Ein Mitglied nach dem anderen; 5 MyWellness-Fehler in Folge → Abbruch (Brücke schonen, Sperr-Risiko).
 * Protokoll: nur Mitglieds-IDs mit Abweichung und Zähler – keine Namen, keine Datumsangaben, keine Gesundheitswerte.
 */

const TT = require('./trainingstage');
const FEHLER_STOPP = 5;

const D = {
  M: function () { return require('./members'); },
  mwTage: function () { return require('./mwTrainingDays'); },
  ids: function (M) { return require('./rueckblickLauf').mitgliederIds(M); },
  now: function () { return new Date(); },
};
function warte(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function ymd(v) { const d = v ? new Date(v) : null; return d && !isNaN(d.getTime()) ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d) : null; }
function prozent(a, b) { return b ? Math.round(1000 * a / b) / 10 : null; }

/** Warum gibt es kein MyWellness-Konto zum Mitglied? (nur was hier sicher erkennbar ist) */
function grundOhneKonto(m) {
  if (!m.dateOfBirth && !m.email) return 'ohne_geburtsdatum_und_email';
  if (!m.email) return 'kein_treffer_ohne_email';
  return 'kein_treffer';
}

/** Ein Mitglied → { id, stand:'ok'|'ohne_konto'|'magicline_fehler'|'mywellness_fehler', … Zähler } */
async function einer(id, von, bis) {
  const M = D.M();
  const m = await M.getMember(id).catch(function () { return null; });
  if (!m) return { id: id, stand: 'magicline_fehler' };
  const cin = await M.checkinHistory(id, { fromDate: von }).catch(function () { return null; });
  if (!Array.isArray(cin)) return { id: id, stand: 'magicline_fehler' };
  const ml = cin.map(function (c) { return ymd(c && c.in); }).filter(function (d) { return d && d >= von && d <= bis; });
  const r = await D.mwTage().fetchTrainingDays({ id: id, firstName: m.firstName, lastName: m.lastName, dateOfBirth: m.dateOfBirth, email: m.email }, von, bis).catch(function () { return null; });
  if (!r || !r.ok) return { id: id, stand: 'mywellness_fehler' };
  if (!r.found) return { id: id, stand: 'ohne_konto', grund: grundOhneKonto(m), ml: new Set(ml).size };
  const v = TT.vergleiche(ml, r.dates);
  return { id: id, stand: 'ok', ml: v.ml, mw: v.mw, beide: v.beide, nurMl: v.nurMl, nurMw: v.nurMw, zusammen: v.tage.length, teil: r.teil === true };
}

/** Lauf über alle/ausgewählte Mitglieder → Bericht (nur Zahlen + IDs). */
async function lauf(o) {
  o = o || {};
  const log = typeof o.log === 'function' ? o.log : function () {};
  const heute = ymd(D.now());
  const jahr = parseInt(process.env.RUECKBLICK_JAHR, 10) >= 2020 ? parseInt(process.env.RUECKBLICK_JAHR, 10) : 2026;
  const von = o.von || (jahr + '-01-01');
  const bis = o.bis || (heute < jahr + '-12-31' ? heute : jahr + '-12-31');
  let ids = o.ids && o.ids.length ? o.ids.map(String) : (o.alle ? await D.ids(D.M()) : []);
  const alleN = ids.length;
  if (o.stichprobe > 0 && o.stichprobe < ids.length) { const s = ids.length / o.stichprobe; ids = Array.from({ length: o.stichprobe }, function (_, i) { return ids[Math.floor(i * s)]; }); }
  if (o.max > 0) ids = ids.slice(0, o.max);
  const b = { von: von, bis: bis, mitglieder: alleN, geprueft: 0, mitKonto: 0, abweichend: 0, mehrDurchMyWellness: 0, ml: 0, mw: 0, beide: 0, nurMl: 0, nurMw: 0, zusammen: 0, ohneGeraeteAktivitaeten: 0, magiclineFehler: 0, mywellnessFehler: 0, abgebrochen: false, ohneKonto: [] };
  let folge = 0;
  for (let i = 0; i < ids.length; i++) {
    const r = await einer(ids[i], von, bis);
    b.geprueft++;
    if (r.stand === 'mywellness_fehler') { b.mywellnessFehler++; folge++; }
    else if (r.stand === 'magicline_fehler') b.magiclineFehler++;
    else folge = 0;
    if (r.stand === 'ohne_konto') b.ohneKonto.push({ id: r.id, grund: r.grund, ml: r.ml });
    if (r.stand === 'ok') {
      b.mitKonto++;
      ['ml', 'mw', 'beide', 'nurMl', 'nurMw', 'zusammen'].forEach(function (f) { b[f] += r[f]; });
      if (r.teil) b.ohneGeraeteAktivitaeten++;
      if (r.nurMw) b.mehrDurchMyWellness++;
      if (r.nurMl || r.nurMw) { b.abweichend++; log(r.id + ' Magicline ' + r.ml + ', MyWellness ' + r.mw + ', beide ' + r.beide + ', nur Magicline ' + r.nurMl + ', nur MyWellness ' + r.nurMw); }
    }
    if (folge >= FEHLER_STOPP) { b.abgebrochen = true; log('MyWellness ' + FEHLER_STOPP + '× in Folge ohne Antwort – Lauf beendet'); break; }
    if (i < ids.length - 1 && o.pause > 0) await warte(o.pause);
  }
  b.quoteMyWellnessOhneCheckin = prozent(b.nurMw, b.mw);
  b.quoteCheckinOhneMyWellness = prozent(b.nurMl, b.ml);
  return b;
}

function argsLesen(argv) {
  const o = { ids: [], alle: false, pause: 4000, max: 0, stichprobe: 0 };
  const tag = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? String(x) : undefined; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--alle') o.alle = true;
    else if (a === '--nur') o.ids = String(argv[++i] || '').split(/[,;\s]+/).filter(function (x) { return /^\d{1,12}$/.test(x); });
    else if (a === '--pause') o.pause = Math.max(0, parseInt(argv[++i], 10) || 0);
    else if (a === '--max') o.max = Math.max(0, parseInt(argv[++i], 10) || 0);
    else if (a === '--stichprobe') { o.stichprobe = Math.max(0, parseInt(argv[++i], 10) || 0); o.alle = true; }
    else if (a === '--von') o.von = tag(argv[++i]);
    else if (a === '--bis') o.bis = tag(argv[++i]);
  }
  return o;
}

async function main(argv) {
  const o = argsLesen(argv || process.argv.slice(2));
  if (!o.alle && !o.ids.length) { console.log('Nichts zu tun: --alle, --stichprobe <n> oder --nur <ids>'); return 2; }
  if (!D.mwTage().configured()) { console.log('MyWellness-Dienst nicht eingerichtet'); return 2; }
  o.log = function (t) { console.log('[trainingstage-abgleich] ' + t); };
  const b = await lauf(o);
  console.log('[trainingstage-abgleich] BERICHT ' + JSON.stringify(b));
  return b.abgebrochen ? 1 : 0;
}

module.exports = { D, einer, lauf, argsLesen, grundOhneKonto, main };
if (require.main === module) main().then(function (c) { process.exit(c); }).catch(function (e) { console.error('[trainingstage-abgleich] FEHLER ' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
