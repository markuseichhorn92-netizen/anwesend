'use strict';
/**
 * A-0457 · Plan-Worker: arbeitet die Aufträge aus lib/planAuftrag ab – ohne Modell, fest im Code.
 * -----------------------------------------------------------------------------
 * Jede Minute (start) bzw. auf Zuruf (tick, Wächter): fällige Aufträge nacheinander (der Dienst arbeitet ohnehin seriell).
 *   art „zuweisen“: Dienst erneut aufrufen (ersetzen wie im Auftrag) → bei ok Bestätigung über die Lese-Brücke
 *   art „pruefen“:  nur die Lese-Brücke fragen (Dienst hatte ok gemeldet, Brücke war z. B. im Tageslimit)
 * Bestätigt → EINE WhatsApp „ist jetzt in deiner Technogym-App ✅“ (die erste echte Erfolgsmeldung) + Gesprächsnotiz.
 * Endgültig gescheitert (3 Nachversuche / 30 Min) → ehrliche WhatsApp + Team-Notiz „Trainer bitte eintragen“ + Tageszähler zurück.
 * Nicht wiederholbare Fehler (Kontakt nicht gefunden/mehrdeutig/kein App-Konto/Plan unbekannt/Gewicht fehlt) → sofort Trainer.
 *
 * Der Wächter (outbox/plaene-zuverlaessig-a0457/waechter.sh, systemd-Timer 10 Min) ruft `waechter()` über docker exec:
 * überfällige Aufträge stößt er an, endgültig gescheiterte meldet er EINMAL an Markus (gemeldet=true).
 * Schalter: WA_PLAN_WARTESCHLANGE=0 → kein Worker, kein Auftrag (Ablauf wie vor A-0457).
 */

const PA = require('./planAuftrag');

const TICK_MS = 60000;
const RETRY_ERRORS = ['bridge_timeout', 'bridge_unreachable', 'verify_failed', 'mw_ui', 'mw_login', 'bridge_500', 'bridge_502', 'bridge_503', 'bridge_504', 'bridge_0', 'bridge_x', 'bridge_answer', 'bridge_429'];
const FINAL_ERRORS = ['not_found', 'ambiguous', 'no_app_account', 'unknown_plan', 'needs_weight', 'not_configured', 'bad_request', 'no_member'];

let timer = null;
let laeuft = false;

async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }
function log(ev, extra) { try { console.log('[plan-worker] ' + JSON.stringify(Object.assign({ ev: ev }, extra || {}))); } catch (e) {} }

async function nachricht(a, text, author) {
  if (!a || !a.vorgangId || !text) return false;
  try { const r = await require('./waAssistant').ownerReply(a.memberId, a.vorgangId, text, author || 'Lena'); return !!(r && r.ok !== false); } catch (e) { return false; }
}
async function notiz(a, text) {
  if (!a || !a.vorgangId) return;
  try { const Inbox = require('./inbox'); await Inbox.addNote(a.memberId, a.vorgangId, { author: 'Lena', text: text }); await Inbox.alertTeam(a.memberId, a.vorgangId, { code: 'plan', notiz: 'Trainingsplan eintragen' }); } catch (e) {}
}
async function gespraech(a, text) { try { await require('./waContext').note(a.memberId, 'plan', text); } catch (e) {} }

const TXT = {
  erfolg: (a) => require('./planHinweis').anhaengen('Dein Plan „' + a.name + '“ ist jetzt wirklich in deiner Technogym-App unter „Training“ ✅ Falls er noch nicht auftaucht: App einmal ganz schließen und neu öffnen. Viel Spaß beim Training! 💪'),   // A-0504
  aufgegeben: (a) => 'Ich habe es mehrfach versucht, aber „' + a.name + '“ ließ sich gerade nicht automatisch in deine Technogym-App legen. Ein Trainer hinterlegt ihn dir zeitnah – ich habe dem Team schon Bescheid gegeben. Entschuldige die Verzögerung! 🙏',
  trainer: (a, grund) => 'Für „' + a.name + '“ ' + ({
    needs_weight: 'fehlen in deinem Technogym-Konto noch Angaben (Gewicht). Ein Trainer hinterlegt dir den Plan zeitnah in der App – oder schick mir dein Gewicht in kg, dann versuche ich es gleich noch einmal.',
    no_app_account: 'finde ich zu deinem Mitgliedskonto noch kein Technogym-App-Konto. Ein Trainer hinterlegt dir den Plan zeitnah – melde dich gern im Studio, dann richten wir die App zusammen ein.',
  }[grund] || 'konnte ich das Technogym-Konto nicht eindeutig zuordnen. Ein Trainer hinterlegt dir den Plan zeitnah in der App – ich habe dem Team Bescheid gegeben.'),
};
function teamText(a, grund) {
  return 'Trainingsplan „' + a.name + '“ konnte NICHT automatisch in die Technogym-App gelegt werden (' + (grund || 'unbekannt') + ', ' + a.versuche + ' Versuch(e), ' + a.pruefungen + ' Prüfung(en) über ' + PA.alterMin(a) + ' Min). Mitglied wurde ehrlich informiert („Ein Trainer hinterlegt ihn zeitnah“) – bitte in MyWellness zuweisen' + (a.ersetzen ? ' (laufenden Plan ersetzen – Wunsch des Mitglieds)' : '') + '.';
}

async function erfolg(a, conf) {
  PA.merke(a, 'bruecke', 'bestaetigt');
  await PA.schliesse(a, 'bestaetigt');
  await require('./planVariation').merken(a.memberId, a.prog);   // A-0557: Verlauf erst nach Bestätigung
  await bump('wa_plan_auftrag_bestaetigt');
  const ok = await nachricht(a, a.quelle === 'app_konto' ? require('./planHinweis').anhaengen(require('./planAppKonto').TXT.erfolg(a.name)) : TXT.erfolg(a), 'Lena');   // A-0545: nach dem Warten aufs App-Konto: anmelden + Reiter „Coach“
  log('bestaetigt', { id: a.id, versuche: a.versuche, pruefungen: a.pruefungen, nachricht: ok });
  await gespraech(a, 'Trainingsplan „' + a.name + '“ ist in der Technogym-App des Mitglieds bestätigt (Lese-Brücke)' + (conf && conf.plan && conf.plan.gueltigBis ? ', gültig bis ' + conf.plan.gueltigBis : ''));
  return a;
}

async function aufgeben(a, grund, sofort) {
  // A-0545: nur das Mitglied kann es beheben (kein App-Konto/Gewicht) → nicht „Trainer hinterlegt ihn“, sondern Anleitung + Wartezustand
  if (sofort) { try { const PAK = require('./planAppKonto'); if (PAK.on() && PAK.GRUENDE.indexOf(grund) >= 0) { const w = await PAK.merke({ memberId: a.memberId, vorgangId: a.vorgangId, prog: a.prog, name: a.name, ersetzen: a.ersetzen, gewicht: a.gewicht, grund: grund, quelle: 'worker' }); if (w) {
    PA.merke(a, 'ende', grund); a.gemeldet = true;   // kein Wächter-Alarm an Markus: Mitglied ist am Zug, Team-Aufgabe kommt nach 48 h
    await PA.schliesse(a, 'aufgegeben', 'wartet_mitglied');
    await bump('wa_plan_auftrag_wartet_mitglied');
    try { await require('./waTrainingsplan').refundAssign(a.memberId); } catch (e) {}
    try { await require('./waAssistant').ownerReply(a.memberId, a.vorgangId, w.text, 'Lena', { fest: 'plan' }); } catch (e) {}
    log('wartet_mitglied', { id: a.id, grund: grund });
    return a;
  } } } catch (e) {} }
  PA.merke(a, 'ende', grund || 'aufgegeben');
  await PA.schliesse(a, 'aufgegeben', grund);
  await bump('wa_plan_auftrag_aufgegeben');
  try { await require('./waTrainingsplan').refundAssign(a.memberId); } catch (e) {}
  await notiz(a, teamText(a, grund));
  await nachricht(a, sofort ? TXT.trainer(a, grund) : TXT.aufgegeben(a), 'Lena');
  await gespraech(a, 'Trainingsplan „' + a.name + '“ konnte nicht automatisch eingetragen werden (' + (grund || 'unbekannt') + ') – Trainer übernimmt, Mitglied weiß Bescheid');
  log('aufgegeben', { id: a.id, grund: grund, versuche: a.versuche, pruefungen: a.pruefungen });
  return a;
}

/** Einen Auftrag einen Schritt weiterbringen. Liefert den Auftrag (gespeichert). */
async function bearbeite(a, opts) {
  opts = opts || {};
  const TP = require('./waTrainingsplan');
  if (!a || PA.FINAL.indexOf(a.status) >= 0) return a;
  if (!(await PA.sperre(a.id))) { log('gesperrt', { id: a.id }); return a; }
  try {
    a.status = 'laeuft'; await PA.speichere(a);
    let m = null; try { m = await require('./members').getMember(a.memberId); } catch (e) {}
    if (!m) return await aufgeben(a, 'no_member', true);

    if (a.art === 'zuweisen') {
      a.versuche++;
      const r = await TP.dienstAufruf({ member: m, prog: a.prog, gewicht: a.gewicht, ersetzen: a.ersetzen, timeoutMs: opts.timeoutMs });
      PA.merke(a, 'dienst', r.ok ? 'ok' : r.error);
      log('dienst', { id: a.id, versuch: a.versuche, ergebnis: r.ok ? 'ok' : r.error });
      if (r.ok || (r.error === 'has_plan' && r.plan && r.plan.gleich)) { a.art = 'pruefen'; a.status = 'pruefen'; }
      else if (FINAL_ERRORS.indexOf(r.error) >= 0) return await aufgeben(a, r.error, true);
      else if (r.error === 'has_plan') { a.ersetzen = true; }   // Wunsch des Mitglieds lag vor – nächster Versuch ersetzt ausdrücklich
      // überfällig (> 30 Min, Wächter): das war der letzte Nachversuch → aufgeben statt weiter einplanen
      if (a.art !== 'pruefen') { if (PA.ueberfaellig(a) || !(await PA.planeWeiter(a))) return await aufgeben(a, r.error || 'unbekannt', false); return a; }
    }
    // art pruefen: Lese-Brücke
    a.pruefungen++;
    const conf = await TP.bestaetigen(m, a.name, opts.bestaetigenMs);
    PA.merke(a, 'bruecke', conf.ok ? 'ok' : conf.status);
    log('bruecke', { id: a.id, pruefung: a.pruefungen, ergebnis: conf.ok ? 'ok' : conf.status });
    if (conf.ok || conf.status === 'nicht_eingerichtet') return await erfolg(a, conf);   // ohne Brücke zählt die Dienst-Prüfung
    // Brücke sieht KEINEN Plan/Kontakt (z. B. App-Konto an einem anderen MyWellness-Kontakt, Alias nur im Dienst – Markus' Testkonto):
    // kein Beleg für einen Fehler, der Dienst hat auf dem richtigen Kontakt geprüft → bis zu 3 Prüfungen, dann gilt die Dienst-Prüfung.
    if (conf.status === 'keiner' && a.pruefungen >= 3 && (a.verlauf || []).some((v) => v.art === 'dienst' && v.ergebnis === 'ok')) { await bump('wa_plan_bestaetigt_dienst_nach_bruecke'); return await erfolg(a, conf); }
    if (conf.status === 'anders' || conf.status === 'abgelaufen') {
      // Dienst sagte ok, aber in der App läuft ein anderer/kein Plan → noch einmal eintragen (im Rahmen der Nachversuche)
      a.art = 'zuweisen'; a.ersetzen = true;
      if (PA.ueberfaellig(a) || !(await PA.planeWeiter(a))) return await aufgeben(a, 'bruecke_' + conf.status, false);
      return a;
    }
    // Brücke nicht erreichbar/Limit → später noch einmal prüfen
    if (PA.ueberfaellig(a) || !(await PA.planeWeiter(a))) return await aufgeben(a, 'bruecke_' + (conf.status || 'x'), false);
    return a;
  } catch (e) {
    PA.merke(a, 'fehler', e && e.name);
    if (!(await PA.planeWeiter(a))) return await aufgeben(a, 'worker_fehler', false);
    return a;
  } finally { await PA.entsperre(a.id); }
}

/** Alle fälligen Aufträge abarbeiten. → { bearbeitet, offen } */
async function tick(opts) {
  opts = opts || {};
  if (!PA.on() || laeuft) return { bearbeitet: 0, offen: null, uebersprungen: true };
  laeuft = true;
  let n = 0;
  try {
    const alle = await PA.offene();
    for (const a of alle) {
      if (opts.alle !== true && !PA.faellig(a)) continue;
      await bearbeite(a, opts);
      n++;
    }
    // A-0545: Pläne, die auf das App-Konto des Mitglieds warten (alle 6 h, tagsüber, nur Prüfen bis das Konto da ist)
    let appKonto = null; try { appKonto = await require('./planAppKonto').tick(); } catch (e) { log('appkonto_fehler', { name: e && e.name }); }
    return { bearbeitet: n, offen: (await PA.offene()).length, appKonto: appKonto };
  } finally { laeuft = false; }
}

function start() {
  if (!PA.on() || timer) return false;
  timer = setInterval(function () { tick().catch(function (e) { log('tick_fehler', { name: e && e.name }); }); }, TICK_MS);
  if (timer.unref) timer.unref();
  log('start', { intervall_s: TICK_MS / 1000 });
  return true;
}
function stop() { if (timer) { clearInterval(timer); timer = null; } }

/**
 * Wächter (10-Min-Timer auf dem VPS): überfällige Aufträge sofort anstoßen, endgültig gescheiterte EINMAL melden.
 * → { offen:[…], ueberfaellig:[…], neuAufgegeben:[…] }  (nur Ids/Status/Zähler, keine Personendaten)
 */
async function waechter() {
  if (!PA.on()) return { aus: true, offen: [], ueberfaellig: [], neuAufgegeben: [] };
  const vorher = await PA.offene();
  const ueber = vorher.filter((a) => PA.ueberfaellig(a));
  const neuAufgegeben = [];
  for (const a of ueber) {
    const b = await bearbeite(a, {});
    if (b && b.status === 'aufgegeben' && !b.gemeldet) { neuAufgegeben.push(PA.zusammenfassung(b)); await PA.markiereGemeldet(b); }
  }
  await tick();
  const offen = await PA.offene();
  return { offen: offen.map(PA.zusammenfassung), ueberfaellig: ueber.map(PA.zusammenfassung), neuAufgegeben: neuAufgegeben };
}

module.exports = { tick, bearbeite, start, stop, waechter, TXT, teamText, RETRY_ERRORS, FINAL_ERRORS, TICK_MS };
