'use strict';

/**
 * A-0482 Versand „Dein Fit-Inn-Jahr ist da“ – NUR nach ausdrücklicher Freigabe (live-alle.sh, Silvester ab 17 Uhr).
 * -----------------------------------------------------------------------------
 * Eine Nachricht je Mitglied mit der von Meta genehmigten Vorlage fi_rueckblick_v1 (Twilio-Content-SID in WA_RUECKBLICK_SID;
 * ohne SID passiert NICHTS). Drei Antwort-Knöpfe: „Ansehen“ / „Mit Lena sprechen“ / „Keinen Rückblick mehr“ (Payload
 * fi_rueckblick_v1_1…3 → lib/waRueckblick.knopfText). Der Link entsteht erst beim Antippen von „Ansehen“ (Geburtsdatum-gesichert).
 * Regeln: nur mit WhatsApp-Werbe-Einwilligung der Nummer (lib/journeys/consent, „Fortschritt aus Check-ins“) und ohne STOP-Sperre;
 * nur zu den Zeiten für Werbung (lib/journeys/quiet: 9–19:30 Uhr, nicht sonntags/feiertags); nie an Abgemeldete; nie an unter 18
 * (sie können ihren Rückblick bei Lena selbst abrufen); höchstens eine Nachricht je Mitglied (gesendet-Merker 90 Tage).
 * Gestaffelt: je Aufruf höchstens `pro` Nachrichten (Standard 10), 2 s Abstand. Ein Timer ruft alle 10 Minuten auf.
 * Aufruf: docker exec -w /srv/app lena-zentrale node lib/rueckblickVersand.js [--trocken] [--pro 10]
 */

const SP = require('./rueckblickSpeicher');

const MERKER_TTL = 90 * 86400;

function warte(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
const D = {
  M: function () { return require('./members'); },
  WA: function () { return require('./whatsapp'); },
  Consent: function () { return require('./journeys/consent'); },
  Quiet: function () { return require('./journeys/quiet'); },
  Phone: function () { return require('./phone'); },
  store: function () { return require('./store'); },
  now: function () { return Date.now(); },
};

async function liste() {
  try { const [v] = await D.store().redisPipeline([['GET', 'rueckblick:ids']]); const j = v ? JSON.parse(v) : null; return j && Array.isArray(j.ids) ? j.ids : []; } catch (e) { return []; }
}
async function schonGesendet(id) { try { const [v] = await D.store().redisPipeline([['GET', 'rueckblick:gesendet:' + id]]); return v != null; } catch (e) { return false; } }
async function merken(id) { try { await D.store().redisPipeline([['SET', 'rueckblick:gesendet:' + id, '1', 'EX', String(MERKER_TTL)]]); } catch (e) {} }

/** Telefonnummer für WhatsApp (Mobil vor Privat), kanonisch, oder ''. */
function nummerVon(member) {
  const P = D.Phone();
  const kand = [member && member.phoneMobile, member && member.phonePrivate, member && member.phonePrivateMobile].filter(Boolean);
  for (const k of kand) { const c = P.canon(k); if (c && /^491[567]\d{8,9}$/.test(c)) return c; }
  return '';
}

/** o: { trocken, pro, sid, jetzt } → { geprueft, gesendet, uebersprungen:{…}, grund? } */
async function versenden(o) {
  o = o || {};
  const sid = o.sid || process.env.WA_RUECKBLICK_SID || '';
  const erg = { geprueft: 0, gesendet: 0, uebersprungen: { abgemeldet: 0, minderj: 0, ohneRueckblick: 0, ohneNummer: 0, ohneEinwilligung: 0, schonGesendet: 0, keinWhatsapp: 0, fehler: 0 } };
  if (!sid && !o.trocken) { erg.grund = 'keine_vorlage'; return erg; }
  const jetzt = o.jetzt != null ? o.jetzt : D.now();
  if (!D.Quiet().allowed(jetzt, 'marketing')) { erg.grund = 'ruhezeit'; return erg; }
  const pro = Math.max(1, Math.min(60, o.pro || 10));
  const ids = await liste();
  const M = D.M(), Con = D.Consent();
  for (const id of ids) {
    if (erg.gesendet >= pro) break;
    erg.geprueft++;
    if (await schonGesendet(id)) { erg.uebersprungen.schonGesendet++; continue; }
    if (await SP.istAbgemeldet(id)) { erg.uebersprungen.abgemeldet++; continue; }
    const rb = await SP.lesen(id);
    if (!rb) { erg.uebersprungen.ohneRueckblick++; continue; }
    if (rb.minderj) { erg.uebersprungen.minderj++; continue; }
    let member = null; try { member = await M.getMember(id); } catch (e) { member = null; }
    const nr = nummerVon(member);
    if (!nr) { erg.uebersprungen.ohneNummer++; continue; }
    let c = null; try { c = await Con.get(nr); } catch (e) { c = null; }
    if (!c || !c.marketing || c.suppressed) { erg.uebersprungen.ohneEinwilligung++; continue; }
    // A-0505: Nummer mit Fehler 63024 vermerkt (kein WhatsApp) -> nicht per WhatsApp anschreiben
    try { if (await require('./keinWhatsapp').istVermerkt(nr)) { erg.uebersprungen.keinWhatsapp++; continue; } } catch (e) {}
    if (o.trocken) { erg.gesendet++; continue; }
    let r = null;
    try { r = await D.WA().sendContentTemplate(nr, sid, { 1: String(rb.name || 'du').slice(0, 40) }); } catch (e) { r = null; }
    if (r && r.ok) { erg.gesendet++; await merken(id); try { await require('./opsStat').bump('wa_rueckblick_versand'); } catch (e) {} }
    else { erg.uebersprungen.fehler++; try { await require('./opsStat').bump('wa_rueckblick_versand_fehler'); } catch (e) {} }
    await warte(o.abstand != null ? o.abstand : 2000);
  }
  return erg;
}

async function main(argv) {
  argv = argv || process.argv.slice(2);
  const o = { trocken: argv.indexOf('--trocken') >= 0, pro: 10 };
  const i = argv.indexOf('--pro'); if (i >= 0) o.pro = parseInt(argv[i + 1], 10) || 10;
  const e = await versenden(o);
  console.log('[rueckblick-versand] ' + JSON.stringify(e) + (o.trocken ? ' (trocken)' : ''));
  return e.grund === 'keine_vorlage' ? 3 : 0;
}

module.exports = { versenden, nummerVon, liste, main, D };
if (require.main === module) main().then(function (c) { process.exit(c); }).catch(function (e) { console.error('[rueckblick-versand] FEHLER ' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
