'use strict';
/**
 * A-0545 · Plan wartet auf das Mitglied (z. B. kein Technogym-App-Konto) – nicht verwerfen, ehrlich sagen, nachholen.
 * -----------------------------------------------------------------------------
 * Anlass 20./21.12.2026: Mitglied „N.“ wählte „Plan von Lena“, der Zuweisungs-Dienst meldete no_app_account (ihr
 * Kontakt hat kein Technogym-App-Konto). Lena schrieb „Ein Trainer hinterlegt ihn dir zeitnah“, obwohl nur eine stille
 * Notiz im Vorgang lag (kein Team-Alarm) und der Auftrag verworfen war. Auf „Ist mein Plan schon in der App?“ kam wieder
 * „Das ist normal – ein Trainer hinterlegt ihn“.
 *
 * Markus 21.12.2026: Ist der Kunde nicht registriert → Registrierungslink schicken, sagen, dass er sich erst registrieren
 * muss; Plan nicht verwerfen, nachholen, sobald registriert. Ist er registriert → normal in der App anmelden, Plan unter
 * dem Reiter „Coach“. Prüfen dauerhaft im Hintergrund, nur lesend.
 *
 * Ablauf (fest im Code, ohne Modell):
 *   1) Dienst meldet no_app_account (Chat oder Plan-Worker) → merke(): Eintrag „wartet“ (KV tp:appkonto:<ml>, 8 Tage),
 *      Mitglied bekommt sofort die Anleitung (fester Link aus der Konfiguration), Team eine stille Notiz (keine Zusage „Trainer“).
 *   2) Mitglied schreibt „fertig“ (o. ä.) → pruefen() sofort. Hintergrund: tick() alle 6 h zwischen 8 und 20 Uhr, max. 7 Tage.
 *      pruefen() ruft den Zuweisungs-Dienst: solange kein App-Konto da ist, endet er beim Schritt „kontakt“ OHNE zu schreiben
 *      (= reine Prüfung). Ist das Konto da, trägt er den Plan ein → Bestätigung über die Lese-Brücke im Plan-Worker
 *      (Auftrag quelle „app_konto“, Erfolgstext mit „Coach“).
 *      Hintergrund-Prüfung ersetzt NIE einen laufenden Plan (ersetzen:false): läuft inzwischen einer (z. B. vom Trainer),
 *      fragt Lena und ersetzt nur nach „Plan ersetzen“ des Mitglieds.
 *   3) Nach 48 h ohne Konto → Team-Aufgabe im Posteingang (alertTeam „Plan wartet auf App-Anmeldung“), einmal.
 *      Nach 7 Tagen hört Lena auf nachzusehen (Notiz), keine weitere Nachricht ans Mitglied.
 *   4) „Ist mein Plan schon da?“ → ehrliche Antwort mit Grund (TXT.status), nie „Trainer macht das“.
 * Zuordnung bleibt wie im Dienst: nur über die Magicline-ID (Externe ID) – bei mehreren/keinen Treffern nie raten → Team.
 * Schalter: WA_PLAN_APP_KONTO=1 (Standard aus → Verhalten wie vor A-0545). Keine Namen/Nummern im Log.
 */

const { redisPipeline, hasStore } = require('./store');

const TTL = 8 * 86400;
const PRUEF_H = 6;                        // Hintergrund-Prüfung alle 6 h
const TEAM_NACH_H = 48;                   // danach Team-Aufgabe
const MAX_TAGE = 7;                       // danach nicht mehr nachsehen
const SPAETER_MIN = 30;                   // Dienst kurz nicht erreichbar → in 30 Min noch einmal
const FERTIG_PRO_TAG = 4;                 // „fertig“-Prüfungen je Mitglied und Tag (jede kostet eine Anmeldung beim Dienst)
const PRO_TICK = 3;                       // höchstens 3 Hintergrund-Prüfungen je Minute
const STUNDEN = [8, 20];                  // Hintergrund nur 8–20 Uhr (keine Nachricht nachts)
const KEY = (m) => 'tp:appkonto:' + String(m);
const OFFEN = 'tp:appkonto:offen';
const LOCK = (m) => 'tp:appkonto:lock:' + String(m);
const GRUENDE = ['no_app_account', 'needs_weight'];   // nur das Mitglied kann es beheben
const WARTEND = ['wartet', 'frage'];
const APP_LINK = 'https://angebot.fit-inn-trier.de/app/technogym';   // = waAgent.STUDIO_LINKS.technogym (in linkSchutz erlaubt)

let clock = () => Date.now();
function _setClock(f) { clock = typeof f === 'function' ? f : (() => Date.now()); }
function jetzt() { return clock(); }
function on() { return process.env.WA_PLAN_APP_KONTO === '1' && hasStore; }
function appLink() { try { const L = require('./waAgent').STUDIO_LINKS; if (L && L.technogym && L.technogym.url) return L.technogym.url; } catch (e) {} return APP_LINK; }

async function kvGet(k) { try { const [v] = await redisPipeline([['GET', k]]); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
async function kvSet(k, v) { try { await redisPipeline([['SET', k, JSON.stringify(v), 'EX', String(TTL)]]); return true; } catch (e) { return false; } }
async function bump(k) { try { await require('./opsStat').bump(k); } catch (e) {} }
function log(ev, extra) { try { console.log('[plan-appkonto] ' + JSON.stringify(Object.assign({ ev: ev }, extra || {}))); } catch (e) {} }
function berlinStunde(t) { return Number(new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false })) % 24; }
function berlinTag(t) { return new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }

// ── Texte (Duzen, kurz, ohne Fachwörter; Link nur aus der Konfiguration) ──
const TXT = {
  anleitung: (name) => 'Ich habe „' + name + '“ für dich ausgesucht 💪 In deine Technogym-App legen kann ich ihn aber erst, wenn du dort ein Konto hast – das fehlt noch.\n\n' +
    'So geht’s:\n1. Technogym-App laden: ' + appLink() + '\n2. Mit der E-Mail-Adresse registrieren, die du bei uns im Studio angegeben hast.\n3. Schreib mir danach hier „fertig“.\n\n' +
    'Dann lege ich dir den Plan direkt rein. Ich schaue zwischendurch auch selbst nach.',
  gewicht: (name) => 'Dein App-Konto ist da 👍 Für deinen Plan „' + name + '“ fehlt nur noch dein Körpergewicht. Schick mir einfach dein Gewicht in kg (z. B. „72 kg“), dann lege ich ihn dir direkt in die App.',
  status: (r) => (r.grund === 'needs_weight'
    ? 'Noch nicht – für deinen Plan „' + r.name + '“ fehlt noch dein Körpergewicht. Schick mir einfach dein Gewicht in kg, dann lege ich ihn dir direkt in die App.'
    : 'Noch nicht – ich habe „' + r.name + '“ für dich ausgesucht, aber ich finde noch kein Konto von dir in der Technogym-App. Registrier dich dort mit der E-Mail-Adresse aus dem Studio (' + appLink() + ') und schreib mir dann „fertig“ – dann lege ich ihn dir sofort rein.') +
    (r.teamGemeldet ? ' Das Team weiß Bescheid und hilft dir auch gern im Studio.' : ''),
  schaue: 'Super, ich schaue kurz nach … ⏳',
  gefunden: (name) => 'Dein App-Konto ist da 🎉 Ich habe „' + name + '“ eingetragen und prüfe noch kurz, ob er angekommen ist – ich melde mich gleich.',
  nochNicht: 'Ich finde leider noch kein Konto von dir in der Technogym-App. Wichtig: Registrier dich mit genau der E-Mail-Adresse, die du bei uns im Studio angegeben hast – dann klappt die Verbindung. Danach schreib mir einfach nochmal „fertig“.',
  nochNichtTeam: 'Ich finde leider noch kein Konto von dir in der Technogym-App, das zu deiner Mitgliedschaft passt. Vielleicht wurde eine andere E-Mail-Adresse benutzt – ich habe dem Team Bescheid gegeben, jemand schaut sich das an und meldet sich bei dir.',
  spaeter: 'Ich komme gerade nicht an die App-Daten – ich versuche es in ein paar Minuten automatisch nochmal und melde mich.',
  zuOft: 'Ich habe heute schon ein paarmal nachgesehen – ich schaue später automatisch wieder nach und melde mich, sobald dein Plan drin ist.',
  team: 'Ich kann deinen Plan gerade nicht automatisch in die App legen – ich habe dem Team Bescheid gegeben, jemand kümmert sich darum und meldet sich bei dir.',
  hatPlan: (name, cur) => 'Dein App-Konto ist da 👍 Dort ist inzwischen schon ein Trainingsplan hinterlegt' + (cur && cur.name && cur.name !== 'persönlich' ? ' („' + cur.name + '“)' : '') +
    ' – den lasse ich so. Möchtest du stattdessen „' + name + '“? Dann schreib mir „Plan ersetzen“.',
  // Erfolg nach dem Warten (Plan-Worker, Auftrag quelle „app_konto“) – Markus: normal anmelden, Plan unter „Coach“
  erfolg: (name) => 'Dein Plan „' + name + '“ ist jetzt in deiner Technogym-App ✅ Melde dich dort ganz normal an (falls noch nicht geschehen) – du findest ihn unter dem Reiter „Coach“. Viel Spaß beim Training! 💪',
};

// ── Erkennung (nur wenn ein Eintrag wartet) ──
function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
/** „fertig“, „bin registriert“, „hab mich angemeldet“, „App ist installiert“ … (kurz, keine Verneinung) */
function istFertig(text) {
  const t = norm(text);
  if (!t || t.length > 90) return false;
  if (/^(ich bin |bin |ist |jetzt |so,? |ok,? |okay,? )?(jetzt )?(fertig|erledigt|done|geschafft)\b/.test(t)) return true;
  return /\b(registriert|angemeldet|eingeloggt|konto (?:ist )?(erstellt|angelegt|gemacht|eingerichtet)|app (?:ist |habe ich |hab ich )?(geladen|installiert|runtergeladen|heruntergeladen))\b/.test(t) && !/\b(nicht|kein|keine|wie)\b/.test(t);
}
/** „Ist mein Plan schon in der App?“, „Wo ist mein Plan?“, „Wann kommt mein Trainingsplan?“ – keine Wünsche nach neuem/anderem Plan */
function fragtStatus(text) {
  const t = norm(text);
  if (!t || t.length > 160 || !/plan/.test(t)) return false;
  if (/(ander|neu|änder|aender|erstell|wechsel|tausch|raus|ersetz)/.test(t)) return false;
  return /(schon|noch nicht|angekommen|drin\b|\bda\b|\bwo\b|wann|sehe|finde|hinterlegt|in der app|in meiner app|gekommen|kommt)/.test(t);
}
function istErsetzen(text) { return /\bplan ersetzen\b|^\s*ja,? ersetzen\b/i.test(String(text || '')); }
/** Gewicht aus einer kurzen Antwort („72 kg“, „ich wiege 80“) – nur 30–250 kg */
function gewichtAus(text) {
  const t = norm(text);
  if (!t || t.length > 60) return null;
  const m = /(\d{2,3}(?:[.,]\d)?)\s*(kg|kilo)?/.exec(t);
  if (!m || (!m[2] && !/wieg|gewicht|^\d/.test(t))) return null;
  const kg = Number(m[1].replace(',', '.'));
  return kg >= 30 && kg <= 250 ? kg : null;
}

// ── Speicher ──
async function lade(memberId) { const r = await kvGet(KEY(memberId)); return r && typeof r === 'object' ? r : null; }
async function fuer(memberId) {
  if (!on()) return null;
  const r = await lade(memberId);
  return r && WARTEND.indexOf(r.status) >= 0 ? r : null;
}
async function speichere(r) { return kvSet(KEY(r.memberId), r); }
async function ausIndex(r) { try { await redisPipeline([['SREM', OFFEN, String(r.memberId)]]); } catch (e) {} }
async function beende(r, status, grund) {
  r.status = status; r.beendet = jetzt(); if (grund) r.ende = String(grund).slice(0, 40); r.naechste = null;
  await speichere(r); await ausIndex(r);
  return r;
}
async function offene() {
  if (!on()) return [];
  let ids = []; try { const [v] = await redisPipeline([['SMEMBERS', OFFEN]]); ids = Array.isArray(v) ? v : []; } catch (e) { return []; }
  const out = [];
  for (const id of ids) {
    const r = await lade(id);
    if (!r || r.status !== 'wartet') { try { await redisPipeline([['SREM', OFFEN, id]]); } catch (e) {} continue; }
    out.push(r);
  }
  return out.sort((a, b) => (a.naechste || 0) - (b.naechste || 0));
}
async function sperre(m) { try { const [r] = await redisPipeline([['SET', LOCK(m), '1', 'EX', '240', 'NX']]); return r === 'OK' || r === true; } catch (e) { return false; } }
async function entsperre(m) { try { await redisPipeline([['DEL', LOCK(m)]]); } catch (e) {} }

// ── Team + Gesprächsnotiz + Nachricht ──
async function notiz(r, text) { if (!r.vorgangId) return; try { await require('./inbox').addNote(r.memberId, r.vorgangId, { author: 'Lena', text: text }); } catch (e) {} }
async function teamAufgabe(r, text, notizKurz) {
  await notiz(r, text);
  if (r.vorgangId) { try { await require('./inbox').alertTeam(r.memberId, r.vorgangId, { code: 'plan', notiz: notizKurz || 'Plan wartet auf App-Anmeldung' }); } catch (e) {} }
  r.teamGemeldet = true;
  await bump('wa_plan_appkonto_team');
}
async function gespraech(r, text) { try { await require('./waContext').note(r.memberId, 'plan', text); } catch (e) {} }
async function nachricht(r, text) {
  if (!r.vorgangId || !text) return false;
  try { const x = await require('./waAssistant').ownerReply(r.memberId, r.vorgangId, text, 'Lena', { fest: 'plan' }); return !!(x && x.ok !== false); } catch (e) { return false; }
}

/**
 * Plan wartet ab jetzt auf das Mitglied. o = { memberId, vorgangId, prog, name, ersetzen, gewicht, grund, quelle }
 * Schreibt stille Team-Notiz + Gesprächsnotiz und liefert { eintrag, text } (Aufrufer sendet den Text ans Mitglied).
 */
async function merke(o) {
  if (!on() || !o || !o.memberId || !o.prog) return null;
  const t = jetzt();
  const alt = await lade(o.memberId);
  const gleich = !!(alt && alt.status === 'wartet' && alt.prog === String(o.prog));
  const r = {
    memberId: String(o.memberId), vorgangId: o.vorgangId || null, prog: String(o.prog), name: String(o.name || '').slice(0, 120),
    ersetzen: o.ersetzen === true, gewicht: Number(o.gewicht) >= 30 && Number(o.gewicht) <= 250 ? Number(o.gewicht) : null,
    grund: GRUENDE.indexOf(o.grund) >= 0 ? o.grund : 'no_app_account', quelle: String(o.quelle || 'chat').slice(0, 20),
    status: 'wartet', seit: gleich ? alt.seit : t, naechste: t + PRUEF_H * 3600000, pruefungen: 0,
    fertig: { tag: '', n: 0 }, fertigFehl: 0, teamGemeldet: gleich && !!alt.teamGemeldet,
  };
  if (!(await speichere(r))) return null;
  try { await redisPipeline([['SADD', OFFEN, r.memberId]]); } catch (e) {}
  await bump('wa_plan_appkonto_wartet');
  log('wartet', { grund: r.grund, quelle: r.quelle });
  await notiz(r, 'Trainingsplan „' + r.name + '“ wartet auf das Mitglied: ' + (r.grund === 'needs_weight' ? 'Körpergewicht fehlt' : 'noch kein Technogym-App-Konto') +
    '. Lena hat die Anleitung geschickt (App laden, mit Studio-E-Mail registrieren, „fertig“ schreiben), prüft selbst alle 6 Stunden nach und legt den Plan dann ein. Kein Trainer beauftragt – nach 2 Tagen ohne Konto kommt hier eine Aufgabe.');
  await gespraech(r, 'Plan „' + r.name + '“ ist fertig, wartet aber auf das Mitglied: ' + (r.grund === 'needs_weight' ? 'Körpergewicht in kg fehlt (Mitglied soll es schicken)' : 'es hat noch KEIN Konto in der Technogym-App (App laden, mit der E-Mail-Adresse aus dem Studio registrieren, dann „fertig“ schreiben)') +
    '. Lena legt den Plan danach selbst ein. KEIN Trainer ist beauftragt – nie „ein Trainer hinterlegt ihn“ sagen.');
  return { eintrag: r, text: r.grund === 'needs_weight' ? TXT.gewicht(r.name) : TXT.anleitung(r.name) };
}

/**
 * Jetzt prüfen bzw. eintragen. opts = { quelle:'fertig'|'hintergrund'|'ersetzen'|'gewicht', timeoutMs }
 * → { ergebnis:'zugewiesen'|'wartet'|'gewicht'|'hat_plan'|'team'|'spaeter'|'zu_oft'|'gesperrt', text }
 * Bei aktiven Quellen (Mitglied hat geschrieben) sendet der Aufrufer text; im Hintergrund sendet pruefen() selbst – nur bei Änderung.
 */
async function pruefen(r, opts) {
  opts = opts || {};
  if (!r) return { ergebnis: 'team', text: TXT.team };
  const aktiv = opts.quelle === 'fertig' || opts.quelle === 'ersetzen' || opts.quelle === 'gewicht';
  if (aktiv) {
    const tag = berlinTag(jetzt());
    if (!r.fertig || r.fertig.tag !== tag) r.fertig = { tag: tag, n: 0 };
    if (r.fertig.n >= FERTIG_PRO_TAG) { await bump('wa_plan_appkonto_zu_oft'); return { ergebnis: 'zu_oft', text: TXT.zuOft }; }
    r.fertig.n++;
  }
  if (!(await sperre(r.memberId))) return { ergebnis: 'gesperrt', text: TXT.spaeter };
  try {
    const TP = require('./waTrainingsplan');
    let m = null; try { m = await require('./members').getMember(r.memberId); } catch (e) {}
    r.pruefungen = (r.pruefungen || 0) + 1; r.letzte = jetzt();
    if (!m) { await teamAufgabe(r, 'Plan „' + r.name + '“: Mitglied nicht mehr in Magicline gefunden – bitte prüfen.', 'Trainingsplan prüfen'); await beende(r, 'team', 'no_member'); return { ergebnis: 'team', text: TXT.team }; }
    // Hintergrund ersetzt nie einen laufenden Plan; „fertig“/Gewicht = Wunsch des Mitglieds wie beim ersten Versuch; „Plan ersetzen“ ausdrücklich.
    const ersetzen = opts.quelle === 'ersetzen' ? true : (aktiv ? r.ersetzen === true : false);
    const res = await TP.dienstAufruf({ member: m, prog: r.prog, gewicht: r.gewicht, ersetzen: ersetzen, timeoutMs: opts.timeoutMs });
    const e = res.ok ? 'ok' : String(res.error || 'x');
    log('pruefung', { quelle: opts.quelle || 'hintergrund', ergebnis: e, nr: r.pruefungen });
    await bump('wa_plan_appkonto_pruefung_' + e.slice(0, 20));

    if (res.ok || (res.error === 'has_plan' && res.plan && res.plan.gleich)) {
      await beende(r, 'zugewiesen', e);
      try { await require('./waPlanSchutz').markOk(r.memberId); } catch (e2) {}   // echter Dienst-Erfolg (A-0456-Filter)
      const PA = require('./planAuftrag');
      const a = PA.on() ? await PA.neu({ memberId: r.memberId, vorgangId: r.vorgangId, prog: r.prog, name: r.name, ersetzen: ersetzen, gewicht: r.gewicht, quelle: 'app_konto', art: 'pruefen', dienstOk: true, versuche: 1 }) : null;
      await gespraech(r, 'App-Konto des Mitglieds ist jetzt da – Plan „' + r.name + '“ wurde eingetragen' + (a ? ' (Bestätigung läuft, Lena meldet sich)' : ''));
      await notiz(r, 'Plan „' + r.name + '“: App-Konto jetzt vorhanden, Lena hat den Plan eingetragen' + (r.teamGemeldet ? ' – die Aufgabe hat sich erledigt.' : '.'));
      if (a) {
        const text = TXT.gefunden(r.name);
        if (!aktiv) await nachricht(r, text);
        return { ergebnis: 'zugewiesen', text: text };
      }
      await require('./planVariation').merken(r.memberId, r.prog);   // A-0557
      const text = require('./planHinweis').anhaengen(TXT.erfolg(r.name));   // ohne Warteschlange gilt die Prüfung des Dienstes
      if (!aktiv) await nachricht(r, text);
      return { ergebnis: 'zugewiesen', text: text };
    }

    if (res.error === 'no_app_account' || res.error === 'needs_weight') {
      const wechsel = res.error !== r.grund; r.grund = res.error;
      const t = jetzt();
      if (!r.teamGemeldet && t - r.seit >= TEAM_NACH_H * 3600000) {
        await teamAufgabe(r, 'Trainingsplan „' + r.name + '“ wartet seit über 2 Tagen auf das Mitglied (' + (r.grund === 'needs_weight' ? 'Körpergewicht fehlt' : 'kein Konto in der Technogym-App') + '). Bitte kurz ansprechen oder beim nächsten Besuch helfen – Lena legt den Plan automatisch ein, sobald es klappt.');
      }
      if (t - r.seit >= MAX_TAGE * 86400000) {
        await notiz(r, 'Plan „' + r.name + '“: Lena hat nach 7 Tagen aufgehört nachzusehen (weiter ' + (r.grund === 'needs_weight' ? 'kein Gewicht' : 'kein App-Konto') + '). Bei Bedarf bitte von Hand zuweisen.');
        await beende(r, 'abgelaufen', r.grund);
        return { ergebnis: 'wartet', text: TXT.nochNicht };
      }
      r.naechste = t + PRUEF_H * 3600000;
      let text = r.grund === 'needs_weight' ? TXT.gewicht(r.name) : TXT.nochNicht;
      // Mitglied sagt zum 2. Mal „fertig“, aber weiter kein Konto → vermutlich andere E-Mail-Adresse: Team jetzt holen
      if (opts.quelle === 'fertig' && r.grund === 'no_app_account') {
        r.fertigFehl = (r.fertigFehl || 0) + 1;
        if (r.fertigFehl >= 2) {
          if (!r.teamGemeldet) await teamAufgabe(r, 'Trainingsplan „' + r.name + '“: Mitglied sagt, es sei in der Technogym-App registriert, aber zu seiner Mitgliedschaft gibt es weiter kein App-Konto (evtl. andere E-Mail-Adresse). Bitte helfen – Lena legt den Plan automatisch ein, sobald es passt.');
          text = TXT.nochNichtTeam;
        }
      }
      await speichere(r);
      if (!aktiv && wechsel && r.grund === 'needs_weight') await nachricht(r, TXT.gewicht(r.name));   // Konto jetzt da, aber Gewicht fehlt → einmal sagen
      return { ergebnis: r.grund === 'needs_weight' ? 'gewicht' : 'wartet', text: text };
    }

    if (res.error === 'has_plan') {
      r.status = 'frage'; r.naechste = null; r.laufend = res.plan || null;
      await speichere(r); await ausIndex(r);
      await gespraech(r, 'App-Konto ist jetzt da, aber dort läuft schon ein anderer Plan – Lena hat gefragt, ob „' + r.name + '“ ihn ersetzen soll (nur nach „Plan ersetzen“)');
      const text = TXT.hatPlan(r.name, r.laufend);
      if (!aktiv) await nachricht(r, text);
      return { ergebnis: 'hat_plan', text: text };
    }

    const PW = require('./planWorker');
    if (PW.RETRY_ERRORS.indexOf(res.error) >= 0 || /^bridge_/.test(e)) {
      r.naechste = jetzt() + SPAETER_MIN * 60000;
      await speichere(r);
      return { ergebnis: 'spaeter', text: TXT.spaeter };
    }

    // not_found / ambiguous / unknown_plan / not_configured … – nie raten, Team übernimmt
    await teamAufgabe(r, 'Trainingsplan „' + r.name + '“ ließ sich nicht automatisch eintragen (' + e + ', z. B. Konto nicht eindeutig zuzuordnen). Bitte in MyWellness prüfen und von Hand zuweisen.', 'Trainingsplan eintragen');
    await beende(r, 'team', e);
    if (!aktiv) await nachricht(r, TXT.team);
    return { ergebnis: 'team', text: TXT.team };
  } finally { await entsperre(r.memberId); }
}

/** Hintergrund (Plan-Worker, jede Minute): fällige Einträge prüfen – nur 8–20 Uhr, höchstens PRO_TICK je Lauf. */
async function tick(opts) {
  opts = opts || {};
  if (!on()) return { geprueft: 0, aus: true };
  const t = jetzt();
  const h = berlinStunde(t);
  if (!opts.immer && !require('./journeys/quiet').quietAus() && (h < STUNDEN[0] || h >= STUNDEN[1])) return { geprueft: 0, nacht: true };
  let n = 0;
  for (const r of await offene()) {
    if (n >= PRO_TICK) break;
    if (!r.naechste || r.naechste > t) continue;
    await pruefen(r, { quelle: 'hintergrund' });
    n++;
  }
  return { geprueft: n };
}

/**
 * Eingehende Nachricht, während ein Plan wartet (waAssistant, vor Deutung/Concierge).
 * → null (nicht zuständig) | { text } (feste Antwort) | { zwischen, ausfuehren } (Zwischenmeldung senden, dann ausfuehren() → { text })
 */
async function eingang(memberId, text, vorgangId) {
  if (!on() || !text) return null;
  const r = await fuer(memberId);
  if (!r) return null;
  if (vorgangId && r.vorgangId !== vorgangId) { r.vorgangId = vorgangId; await speichere(r); }
  if (r.status === 'frage') {
    if (istErsetzen(text)) { await bump('wa_plan_appkonto_ersetzen'); return { zwischen: TXT.schaue, ausfuehren: () => pruefen(r, { quelle: 'ersetzen' }) }; }
    return fragtStatus(text) ? { text: TXT.hatPlan(r.name, r.laufend) } : null;
  }
  if (r.grund === 'needs_weight') {
    const kg = gewichtAus(text);
    if (kg) {
      r.gewicht = kg; await speichere(r);
      try { await require('./waPlanProfil').rememberWeight(memberId, kg); } catch (e) {}
      return { zwischen: TXT.schaue, ausfuehren: () => pruefen(r, { quelle: 'gewicht' }) };
    }
  }
  if (istFertig(text)) { await bump('wa_plan_appkonto_fertig'); return { zwischen: TXT.schaue, ausfuehren: () => pruefen(r, { quelle: 'fertig' }) }; }
  if (fragtStatus(text)) { await bump('wa_plan_appkonto_status'); return { text: TXT.status(r) }; }
  return null;
}

/** Für Werkzeuge (Trainingsplan-Abfrage, Mitgliedsdaten): Hinweis, wenn ein Plan auf das Mitglied wartet. */
async function hinweis(memberId) {
  const r = await fuer(memberId);
  if (!r) return null;
  return { wartetAufMitglied: true, plan: r.name, grund: r.grund === 'needs_weight' ? 'Körpergewicht fehlt' : 'noch kein Konto in der Technogym-App',
    sagDemMitglied: r.status === 'frage' ? TXT.hatPlan(r.name, r.laufend) : TXT.status(r),
    regel: 'Kein Trainer ist beauftragt – nie „ein Trainer hinterlegt ihn“ sagen. Den Text aus sagDemMitglied sinngemäß verwenden.' };
}

module.exports = {
  on, merke, fuer, lade, pruefen, tick, eingang, hinweis, offene, istFertig, fragtStatus, istErsetzen, gewichtAus, appLink, TXT, GRUENDE,
  _setClock, KEY, OFFEN, PRUEF_H, TEAM_NACH_H, MAX_TAGE, FERTIG_PRO_TAG,
};
