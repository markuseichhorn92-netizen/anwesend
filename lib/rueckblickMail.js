'use strict';

/**
 * A-0521/A-0584 Jahresrückblick per E-MAIL (kein WhatsApp): (A) nach dem Training, (B) am 30.12. an alle, die ihn noch nicht haben.
 * -----------------------------------------------------------------------------
 * Alles aus, bis ein Schalter es einschaltet. In der Mail stehen KEINE Messwerte – nur ein Link auf /jahr (Anmeldung mit E-Mail-Adresse und Geburtsdatum).
 *
 * Schalter (Umgebung der Zentrale):
 *   RUECKBLICK_MAIL_BESUCH   0 (Standard) | markus (nur RUECKBLICK_MAIL_NUR) | 1 (alle Besucher)
 *   RUECKBLICK_MAIL_START    erster Tag für Besuchs-Mails (Standard 2026-12-21)
 *   RUECKBLICK_MAIL_MAX      höchstens so viele Besuchs-Mails je Tag (Standard 150)
 *   RUECKBLICK_MAIL_MAX_ALLE höchstens so viele Mails beim Versand an alle (Standard 950)
 *   RUECKBLICK_MAIL_NUR      Mitglieds-ID für den Markus-Modus
 *   Versand an alle: kein Umgebungsschalter, sondern Scharfstellung mit Termin (Redis rueckblick:mail:alle, gesetzt von live.sh A-0584).
 * A-0584: Besucher kommen direkt aus den Magicline-Check-ins (der Webhook-Merker kannte am 21.12. nur 26 von 119), frühestens 90 Min.
 * nach dem Check-in; wer abends kommt, bekommt die Mail am nächsten Morgen (Lauf „--gestern“). Wer in Magicline Werbe-E-Mails
 * (NEWSLETTER/EMAIL) abgeschaltet hat, bekommt keine. Der Merker wird VOR dem Senden gesetzt (SET NX): im Zweifel keine statt zwei Mails.
 * Doppelversand-Schutz: Merker rueckblick:gesendet:<id> (derselbe wie beim WhatsApp-Versand und der Anfrage-Seite A-0522).
 * Wer die Seite selbst angefordert hat, bekommt Merker rueckblick:gesendet:<id> = 'seite' (markiereAngefordert) und keine Mail.
 * Absender: RUECKBLICK_MAIL_FROM (Standard lena@mitglieder.fit-inn-trier.de – Ruf der Hauptdomain schützen), Antwort-an wie beim Ausweichweg.
 * Nur in den Werbezeiten (lib/journeys/quiet „marketing“: 9–19:30, nicht sonn-/feiertags) und nicht 24.–27.12.; Abgemeldete (Rückblick-Abmeldung ODER Mail-Abmeldung), Gesperrte,
 * unter 18 und Adressen ohne gültige Form werden übersprungen. Protokolle nur mit Zahlen.
 */

const SP = require('./rueckblickSpeicher');

const TAG = 86400;
const MERKER_TTL = 90 * TAG;
const JAHR_URL = 'https://mitglieder.fit-inn-trier.de/jahr?utm_source=rueckblick&utm_medium=email&utm_campaign=jahresrueckblick';
const PAUSE = { von: '20261224', bis: '20261227' };   // Weihnachten: keine Rückblick-Mails
const NACH_CHECKIN_MS = 90 * 60000;                    // „nach dem Training“: frühestens 90 Min. nach dem Check-in
const MIN_RUECKBLICKE = 300;                           // weniger gespeicherte Rückblicke = Auswertung fehlgeschlagen → nicht an alle senden
const MAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function warte(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
const D = {
  store: function () { return require('./store'); },
  M: function () { return require('./members'); },
  RB: function () { return require('./waRueckblick'); },
  SP: function () { return SP; },
  AL: function () { return require('./actionlink'); },
  AW: function () { return require('./ausweich'); },
  mail: function () { return require('./mail'); },
  Quiet: function () { return require('./journeys/quiet'); },
  CP: function () { return require('./mlComm'); },
  now: function () { return Date.now(); },
};

function ymdBerlin(ts) { return D.Quiet().parts(ts).ymd; }
function imFenster(ts) { const t = ymdBerlin(ts); return D.Quiet().allowed(ts, 'marketing') && ((D.Quiet().quietAus && D.Quiet().quietAus()) || !(t >= PAUSE.von && t <= PAUSE.bis)); }
function tagDavor(ymd) { return new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) - 1)).toISOString().slice(0, 10).replace(/-/g, ''); }
function strich(ymd) { return ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8); }

function konfig(env) {
  env = env || process.env;
  const m = String(env.RUECKBLICK_MAIL_BESUCH || '0');
  return {
    modus: m === '1' ? 'alle' : (m === 'markus' ? 'markus' : 'aus'),
    start: String(env.RUECKBLICK_MAIL_START || '2026-12-21').replace(/-/g, ''),
    max: Math.max(1, parseInt(env.RUECKBLICK_MAIL_MAX, 10) || 150),
    maxAlle: Math.max(1, parseInt(env.RUECKBLICK_MAIL_MAX_ALLE, 10) || 950),
    nur: String(env.RUECKBLICK_MAIL_NUR || ''),
  };
}

// ---- Redis-Helfer (Fehler = „weiß ich nicht“ → lieber nicht senden) ----
async function lesen(key) { try { const r = await D.store().redisPipeline([['GET', key]]); return r && r[0] != null ? r[0] : null; } catch (e) { return undefined; } }
async function setzen(key, wert, ttl) { try { await D.store().redisPipeline([['SET', key, String(wert), 'EX', String(ttl)]]); return true; } catch (e) { return false; } }
async function schonGesendet(id) { const v = await lesen('rueckblick:gesendet:' + id); return v === undefined ? true : v != null; }
async function merken(id, wie) { return setzen('rueckblick:gesendet:' + id, wie || 'mail', MERKER_TTL); }
/** Merker VOR dem Senden belegen → true nur, wenn ihn sonst niemand hat (zwei Läufe gleichzeitig, Absturz: höchstens eine Mail). */
async function belegen(id) { try { const r = await D.store().redisPipeline([['SET', 'rueckblick:gesendet:' + id, 'mail-laeuft', 'EX', String(MERKER_TTL), 'NX']]); return !!(r && r[0] === 'OK'); } catch (e) { return false; } }
async function freigeben(id) { try { await D.store().redisPipeline([['DEL', 'rueckblick:gesendet:' + id]]); } catch (e) {} }
/** Für die Anfrage-Seite (A-0522): wer den Rückblick selbst angefordert hat, bekommt keine Mail. */
async function markiereAngefordert(id) { return merken(id, 'seite'); }

/** Aus dem Check-in-Webhook (lib/journeys/hooks): Mitglied hat heute das Studio besucht. */
async function merkeBesuch(cid, at) {
  if (!/^[0-9]{1,12}$/.test(String(cid || ''))) return false;
  const k = 'rueckblick:besuch:' + ymdBerlin(at || D.now());
  try { await D.store().redisPipeline([['SADD', k, String(cid)], ['EXPIRE', k, String(4 * TAG)]]); return true; } catch (e) { return false; }
}
async function besucherVon(ymd) { try { const r = await D.store().redisPipeline([['SMEMBERS', 'rueckblick:besuch:' + ymd]]); return Array.isArray(r && r[0]) ? r[0].map(String) : []; } catch (e) { return []; } }

/** Mitglieder mit Check-in an diesem Berliner Tag, direkt aus Magicline. → { ok, besuche: [{ id, at (letzter Check-in, ms) }], fehler } */
async function besucheMagicline(ymd, o) {
  o = o || {};
  const M = D.M(); const ids = o.ids || await alleMitglieder(); const besuche = []; let fehler = 0; let i = 0;
  const bis = strich(ymdBerlin(Date.parse(strich(ymd) + 'T12:00:00Z') + TAG * 1000));
  async function einer() {
    while (i < ids.length) {
      const id = String(ids[i++]); let r = null;
      for (let v = 0; v < 3; v++) {
        try { r = await M.ml('GET', '/customers/' + encodeURIComponent(id) + '/activities/checkins?sliceSize=50&fromDate=' + strich(ymd) + '&toDate=' + bis); } catch (e) { r = null; }
        if (r && r.status !== 429 && r.status < 500) break;
        await warte(o.warte != null ? o.warte : 2000 * (v + 1));
      }
      if (!r || r.status !== 200 || !r.json) { fehler++; continue; }
      const zeiten = (Array.isArray(r.json.result) ? r.json.result : []).map(function (c) { return Date.parse(c && c.checkInDateTime); }).filter(function (t) { return isFinite(t) && ymdBerlin(t) === ymd; });
      if (zeiten.length) besuche.push({ id: id, at: Math.max.apply(null, zeiten) });
    }
  }
  await Promise.all([1, 2, 3, 4, 5, 6].map(einer));
  return { ok: ids.length > 0 && fehler <= ids.length * 0.1, besuche: besuche.sort(function (a, b) { return a.at - b.at; }), fehler: fehler };
}

// ---- Mailtext (keine Messwerte, keine Zahlen aus dem Rückblick) ----
function mailInhalt(o) {
  const { renderEmail } = require('./emailTemplate');
  const jahr = o.jahr || 2026;
  const silvester = o.anlass === 'silvester';
  const abfrage = o.persoenlich ? 'Zur Sicherheit fragt die Seite zuerst dein Geburtsdatum ab.' : 'Melde dich auf der Seite kurz mit dieser E-Mail-Adresse und deinem Geburtsdatum an.';
  const intro = silvester
    ? ['Das Jahr ist fast vorbei – und du warst dabei. Wir haben dein Fit-Inn-Jahr ' + jahr + ' für dich zusammengestellt.',
       'Zum Durchwischen auf dem Handy, nur für dich. ' + abfrage]
    : ['Schön, dass du ' + (o.gestern ? 'gestern' : 'heute') + ' bei uns warst! Wir haben dein Fit-Inn-Jahr ' + jahr + ' für dich zusammengestellt.',
       'Zum Durchwischen auf dem Handy, nur für dich. ' + abfrage];
  const m = renderEmail({
    preheader: silvester ? 'Dein Fit-Inn-Jahr ' + jahr + ' – nur für dich.' : (o.gestern ? 'Gestern' : 'Heute') + ' im Studio gewesen? Dein Fit-Inn-Jahr ' + jahr + ' ist da.',
    name: o.vorname || '',
    eyebrow: 'Dein Fit-Inn-Jahr ' + jahr,
    headline: silvester ? 'Dein Jahr bei Fit-Inn' : 'Dein Fit-Inn-Jahr ist da',
    intro: intro,
    button: { label: 'Mein Jahr bei Fit-Inn', href: o.url, full: true },
    note: (o.persoenlich ? 'Der Link gilt 7 Tage. ' : '') + 'Du möchtest keinen Rückblick? Hier abmelden: ' + o.abmelden,
    footer: 'member',
  });
  let text = m.text;
  if (text.indexOf(o.abmelden) < 0) text += '\n\nAbmelden: ' + o.abmelden;
  return { html: m.html, text: text };
}
function betreff(anlass, jahr, gestern) { return anlass === 'silvester' ? 'Dein Fit-Inn-Jahr ' + (jahr || 2026) + ' ist da' : 'Dein Fit-Inn-Jahr ' + (jahr || 2026) + ' – schön, dass du ' + (gestern ? 'gestern' : 'heute') + ' da warst'; }

/**
 * Eine Mail an ein Mitglied. o: { anlass:'besuch'|'silvester' (= Versand an alle), gestern, angefordert (selbst über die Seite gewünscht), trocken, aufAdresse? (nur Probe an Markus) }
 * → { status:'gesendet'|'trocken'|'uebersprungen', grund? }
 */
async function sendeEine(id, o) {
  o = o || {};
  if (!o.probe && await schonGesendet(id)) return { status: 'uebersprungen', grund: 'schon_gesendet' };
  if (await SP.istAbgemeldet(id)) return { status: 'uebersprungen', grund: 'abgemeldet' };
  const M = D.M();
  let member = null; try { member = await M.getMember(id); } catch (e) { member = null; }
  if (!member) return { status: 'uebersprungen', grund: 'kein_mitglied' };
  if (member.status && String(member.status).toUpperCase() !== 'MEMBER') return { status: 'uebersprungen', grund: 'kein_mitglied' };
  if (member.locked || member.blocked || member.contractStatus === 'LOCKED') return { status: 'uebersprungen', grund: 'gesperrt' };
  const email = String(o.aufAdresse || member.email || '').trim().toLowerCase();
  if (!MAIL_RE.test(email)) return { status: 'uebersprungen', grund: 'ohne_mail' };
  if (unter18(member.dateOfBirth)) return { status: 'uebersprungen', grund: 'minderj' };
  // A-0584: Werbe-E-Mails in Magicline abgeschaltet (Theke oder Mitgliederbereich) → keine Mail; nicht lesbar → lieber nicht senden
  if (!o.probe && !o.angefordert) {
    let cp = null; try { cp = await D.CP().getCommPrefs(id); } catch (e) { cp = null; }
    if (!cp || !cp.available || typeof cp.prefs.email !== 'boolean') return { status: 'uebersprungen', grund: 'werbung_unklar' };
    if (!cp.prefs.email) return { status: 'uebersprungen', grund: 'werbung_aus' };
  }
  const AW = D.AW();
  const ref = AW.refFuer(email);
  const ab = await AW.abgemeldet(ref);
  if (ab !== false) return { status: 'uebersprungen', grund: ab ? 'mail_abgemeldet' : 'abmeldung_unklar' };
  // Rückblick: am Besuchstag frisch berechnen (ein Mitglied); beim Versand an alle nur den vom Nachtlauf gespeicherten nehmen
  // (Berechnen dauert ~20 s je Mitglied – in einer Welle nicht machbar). Kein Rückblick (zu wenige Besuche, abgemeldet) → keine Mail.
  let rb = null;
  if (o.anlass === 'silvester') {
    rb = await D.SP().lesen(id);
    if (!rb) return { status: 'uebersprungen', grund: 'kein_rueckblick' };
  } else {
    let r = null; try { r = await D.RB().erzeugen(id, o.trocken ? { nichtSpeichern: true } : {}); } catch (e) { r = null; }
    if (!r || !r.ok) return { status: 'uebersprungen', grund: r && r.grund === 'zu_wenig' ? 'zu_wenig' : (r && r.grund === 'abgemeldet' ? 'abgemeldet' : 'rueckblick_fehler') };
    rb = Object.assign({}, r.rb, { minderj: !!(r.minderj || (r.rb && r.rb.minderj)) });
  }
  if (rb.minderj) return { status: 'uebersprungen', grund: 'minderj' };
  if (o.trocken) return { status: 'trocken' };
  if (!o.probe && !(await belegen(id))) return { status: 'uebersprungen', grund: 'schon_gesendet' };
  const zurueck = async function (grund) { if (!o.probe) await freigeben(id); return { status: 'uebersprungen', grund: grund }; };
  // Der Knopf führt auf /jahr (Anmeldung, Kästchen, Code). Nur wer dort schon war und sich den Link schicken lässt, bekommt einen
  // persönlichen Link; code:true → Körper-/Kraftwerte darüber erst nach dem E-Mail-Code.
  let url = JAHR_URL;
  if (o.angefordert) {
    const link = await D.AL().create({ memberId: id, action: 'rueckblick', createdBy: 'Lena (Rückblick-Mail)', code: true });
    if (!link || !link.ok) return zurueck('link_fehler');
    url = link.url;
  }
  const al = await AW.antwortLink({ anlass: 'betreuung', vorname: member.firstName || '', text: 'Rückblick', kanal: 'mail', ref: ref, cid: id, email: email });
  if (!al || !al.ok || !al.abmelden) return zurueck('kein_abmeldelink');
  const inh = mailInhalt({ vorname: member.firstName || '', url: url, persoenlich: !!o.angefordert, abmelden: al.abmelden, anlass: o.anlass, gestern: o.gestern, jahr: rb.jahr });
  // Absender: Unterdomäne „mitglieder.“ (seit Juni bei Resend verifiziert) – so bleibt der Ruf der Hauptdomain bei einer Massen-Mail geschützt; Antworten gehen an Lena/Team (Antwort-an).
  const von = process.env.RUECKBLICK_MAIL_FROM || 'Lena von Fit-Inn <lena@mitglieder.fit-inn-trier.de>';
  const res = await D.mail().sendMailRaw({ idempotenz: o.probe ? undefined : 'rueckblick-' + rb.jahr + '-' + id, to: email, subject: (o.probe ? '[TEST] ' : '') + betreff(o.anlass, rb.jahr, o.gestern), text: inh.text, html: inh.html, from: von, replyTo: AW.mailAdresse(), headers: { 'List-Unsubscribe': '<' + al.abmelden + '>' } });
  if (!res || !res.ok) {
    // Klare Absage (4xx) → nichts verschickt, Merker weg. Zeitüberschreitung/5xx → könnte draußen sein, Merker bleibt (nie zwei Mails).
    // 409 = dieser Schlüssel wurde schon verschickt (Resend) → ebenfalls Merker behalten.
    if (res && res.status >= 400 && res.status < 500 && res.status !== 409) return zurueck('sendefehler');
    if (!o.probe) await merken(id, 'mail-unklar');
    return { status: 'uebersprungen', grund: 'sende_unklar' };
  }
  if (o.probe) return { status: 'gesendet', probe: true };   // Probe: kein Merker, zählt nicht
  await merken(id, o.anlass === 'silvester' ? 'mail-silvester' : 'mail-besuch');
  try { await require('./opsStat').bump('rueckblick_mail_' + (o.anlass || 'besuch')); } catch (e) {}
  return { status: 'gesendet' };
}

/** true nur, wenn das Geburtsdatum bekannt und die Person heute unter 18 ist (unbekannt regelt rb.minderj). */
function unter18(dob) {
  const g = String(dob || '').slice(0, 10).replace(/-/g, ''); if (!/^\d{8}$/.test(g)) return false;
  return Number(ymdBerlin(D.now())) - Number(g) < 180000;
}

function leer() { return { geprueft: 0, gesendet: 0, trocken: 0, uebersprungen: {} }; }
function zaehle(erg, s) {
  erg.geprueft++;
  if (s.status === 'gesendet') erg.gesendet++; else if (s.status === 'trocken') erg.trocken++;
  else erg.uebersprungen[s.grund] = (erg.uebersprungen[s.grund] || 0) + 1;
}

/**
 * (A) Lauf nach dem Training (mehrmals am Tag): wer heute eingecheckt hat und seit mind. 90 Min. da ist/war.
 * o.gestern: Nachzügler vom Vortag (Check-in am späten Nachmittag/Abend) am nächsten Morgen. o: { gestern, trocken, jetzt, pause, konfig }
 */
async function besuchsLauf(o) {
  o = o || {};
  const uhr = function () { return o.jetzt != null ? o.jetzt : D.now(); };
  const jetzt = uhr();
  const k = o.konfig || konfig();
  const erg = leer();
  if (k.modus === 'aus') { erg.grund = 'schalter_aus'; return erg; }
  const heute = ymdBerlin(jetzt); const tag = o.gestern ? tagDavor(heute) : heute;
  if (tag < k.start) { erg.grund = 'vor_start'; return erg; }
  if (!imFenster(jetzt)) { erg.grund = 'ruhezeit'; return erg; }
  const b = await besucheMagicline(tag, { ids: k.modus === 'markus' ? (k.nur ? [k.nur] : []) : undefined });
  erg.besucher = b.besuche.length; erg.lesefehler = b.fehler;
  if (!b.ok) { erg.grund = 'magicline'; return erg; }   // der nächste Lauf holt es nach
  const faellig = b.besuche.filter(function (x) { return jetzt - x.at >= NACH_CHECKIN_MS; });
  erg.nochImTraining = b.besuche.length - faellig.length;
  const tagKey = 'rueckblick:mail:n:' + heute;
  const stand = await lesen(tagKey);
  if (stand === undefined) { erg.grund = 'speicher'; return erg; }
  let rest = k.max - (parseInt(stand, 10) || 0);
  for (const x of faellig) {
    if (rest <= 0) { erg.grund = 'tageslimit'; break; }
    if (!imFenster(uhr())) { erg.grund = 'werbezeit_ende'; break; }
    const s = await sendeEine(x.id, { anlass: 'besuch', gestern: !!o.gestern, trocken: o.trocken });
    zaehle(erg, s);
    if (s.status === 'gesendet') { rest--; await setzen(tagKey, k.max - rest, 2 * TAG); await warte(o.pause != null ? o.pause : 700); }
  }
  return erg;
}

// ---- (B) Versand an alle (30.12.): Zahlen, Scharfstellen, Wellen ----
async function alleMitglieder() { return require('./rueckblickLauf').mitgliederIds(D.M()); }

/** Zahlen-Karte vorab (nur Zahlen). Prüft jedes Mitglied ohne zu senden. */
async function zahlen(o) {
  o = o || {};
  const ids = o.ids || await alleMitglieder();
  const z = { mitglieder: ids.length, empfaenger: 0, ohneMail: 0, hattenEs: 0, abgemeldet: 0, werbungAus: 0, minderj: 0, zuWenig: 0, sonstige: 0 };
  for (const id of ids) {
    if (await schonGesendet(id)) { z.hattenEs++; continue; }
    const s = await sendeEine(id, { anlass: 'silvester', trocken: true });
    if (s.status === 'trocken') z.empfaenger++;
    else if (s.grund === 'ohne_mail') z.ohneMail++;
    else if (s.grund === 'abgemeldet' || s.grund === 'mail_abgemeldet') z.abgemeldet++;
    else if (s.grund === 'werbung_aus') z.werbungAus++;
    else if (s.grund === 'minderj') z.minderj++;
    else if (s.grund === 'zu_wenig' || s.grund === 'kein_rueckblick') z.zuWenig++;
    else z.sonstige++;
  }
  return z;
}

function berlinOffset(termin) { const m = Number(String(termin).slice(5, 7)); return m >= 4 && m <= 10 ? '+02:00' : '+01:00'; }
function terminMs(termin) { return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(termin) ? termin : termin + berlinOffset(termin)); }

/** Stellt SCHARF (sendet nichts). termin = Berliner Zeit, z. B. 2026-12-30T10:00 */
async function scharfStellen(termin, o) {
  o = o || {};
  if (!isFinite(terminMs(termin))) return { ok: false, grund: 'termin' };
  return { ok: await setzen('rueckblick:mail:alle', JSON.stringify({ termin: termin, at: D.now(), pro: o.pro || 30 }), 14 * TAG) };
}
async function abbrechen() { try { await D.store().redisPipeline([['DEL', 'rueckblick:mail:alle']]); return true; } catch (e) { return false; } }
async function scharfStand() { const v = await lesen('rueckblick:mail:alle'); try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }

// Vorübergehende Gründe: kommen in eine zweite Runde; 5 davon in Folge = Störung → Welle endet, nächste Minute geht es dort weiter.
const NOCHMAL = ['speicher', 'kein_mitglied', 'werbung_unklar', 'abmeldung_unklar', 'link_fehler', 'kein_abmeldelink', 'sendefehler', 'sende_unklar'];
const STOERUNG_FOLGE = 5;

/**
 * Minuten-Timer am Versandtag: je Aufruf eine Welle (höchstens „pro“ Mails), der Stand liegt in rueckblick:mail:pos.
 * o: { jetzt, trocken, pro, pause, ids, konfig, minRueckblicke } → { gesendet, …, grund?, abgeschlossen?, gesamt? }
 */
async function silvesterWelle(o) {
  o = o || {};
  const uhr = function () { return o.jetzt != null ? o.jetzt : D.now(); };
  const jetzt = uhr();
  const erg = leer(); const k = o.konfig || konfig();
  const st = await scharfStand();
  if (!st) { erg.grund = 'nicht_scharf'; return erg; }
  if (jetzt < terminMs(st.termin)) { erg.grund = 'vor_termin'; return erg; }
  if (ymdBerlin(jetzt) !== ymdBerlin(terminMs(st.termin))) { erg.grund = 'termin_vorbei'; return erg; }
  if (!imFenster(jetzt)) { erg.grund = 'ruhezeit'; return erg; }
  let v; try { v = await D.store().redisPipeline([['GET', 'rueckblick:mail:fertig'], ['GET', 'rueckblick:mail:pos'], ['GET', 'rueckblick:mail:runde'], ['GET', 'rueckblick:ids'], ['GET', 'rueckblick:mail:alle:n']]); } catch (e) { v = null; }
  if (!v) { erg.grund = 'speicher'; return erg; }
  if (v[0] != null) { erg.grund = 'fertig'; return erg; }
  // Ohne frische Nachtauswertung würden fast alle als „kein Rückblick“ übersprungen und der Versand gälte als erledigt.
  let ausw = null; try { ausw = JSON.parse(v[3]); } catch (e) { ausw = null; }
  const anz = ausw && Array.isArray(ausw.ids) ? ausw.ids.length : 0;
  if (anz < (o.minRueckblicke != null ? o.minRueckblicke : MIN_RUECKBLICKE) || jetzt - ausw.at > 2 * TAG * 1000) { erg.grund = 'auswertung_fehlt'; return erg; }
  const runde2 = v[2] != null;
  let ids = o.ids || await alleMitglieder();
  if (ids.length < anz * 0.9) { erg.grund = 'mitgliederliste'; return erg; }
  if (runde2) { const n = await D.store().redisPipeline([['SMEMBERS', 'rueckblick:mail:nochmal']]); const drin = new Set((n && n[0]) || []); ids = ids.filter(function (i) { return drin.has(String(i)); }); }
  let pos = Number(v[1]) || 0; let gesamt = parseInt(v[4], 10) || 0;
  ids = ids.map(Number).filter(function (i) { return i > pos; }).sort(function (a, b) { return a - b; });
  const pro = Math.max(1, Math.min(200, o.pro || st.pro || 30));
  let folge = 0, vorFolge = pos, i = 0;
  for (; i < ids.length; i++) {
    if (erg.gesendet + erg.trocken >= pro) break;
    if (gesamt >= k.maxAlle) { erg.grund = 'obergrenze'; break; }
    if (!imFenster(uhr())) { erg.grund = 'werbezeit_ende'; break; }
    const id = String(ids[i]);
    const g = await lesen('rueckblick:gesendet:' + id);   // undefined = Speicher gerade nicht erreichbar → später noch einmal
    const s = g !== null ? { status: 'uebersprungen', grund: g === undefined ? 'speicher' : 'schon_gesendet' } : await sendeEine(id, { anlass: 'silvester', trocken: o.trocken });
    zaehle(erg, s);
    const wackelt = NOCHMAL.indexOf(s.grund) >= 0;
    if (wackelt) { if (!folge) vorFolge = pos; folge++; if (!o.trocken) try { await D.store().redisPipeline([['SADD', 'rueckblick:mail:nochmal', id], ['EXPIRE', 'rueckblick:mail:nochmal', String(14 * TAG)]]); } catch (e) {} } else folge = 0;
    pos = ids[i];
    if (folge >= STOERUNG_FOLGE) { pos = vorFolge; erg.grund = 'stoerung'; }
    if (!o.trocken) await setzen('rueckblick:mail:pos', pos, 14 * TAG);
    if (erg.grund) break;
    if (s.status === 'gesendet') { gesamt++; await setzen('rueckblick:mail:alle:n', gesamt, 14 * TAG); await warte(o.pause != null ? o.pause : 250); }
  }
  erg.offen = ids.length - i; erg.gesamt = gesamt;
  if (erg.grund || erg.offen > 0 || o.trocken) return erg;
  if (!runde2) { await D.store().redisPipeline([['SET', 'rueckblick:mail:runde', '2', 'EX', String(14 * TAG)], ['DEL', 'rueckblick:mail:pos']]); erg.runde2 = true; return erg; }
  await setzen('rueckblick:mail:fertig', String(jetzt), 14 * TAG);
  erg.abgeschlossen = true;
  return erg;
}

/** Zustellbericht (nur Zahlen): zählt die Rückblick-Mails der letzten Tage nach dem Resend-Status (delivered / bounced / complained …). */
async function bericht(o) {
  o = o || {};
  const f = o.fetch || fetch; const key = process.env.RESEND_API_KEY;
  const erg = { gepruefte: 0, status: {}, seiten: 0 };
  if (!key) { erg.grund = 'kein_schluessel'; return erg; }
  let after = null;
  for (let i = 0; i < (o.seiten || 12); i++) {
    let j = null;
    try { const r = await f('https://api.resend.com/emails?limit=100' + (after ? '&after=' + encodeURIComponent(after) : ''), { headers: { Authorization: 'Bearer ' + key, 'User-Agent': 'fitinn-lena/1.0' } }); j = await r.json(); } catch (e) { erg.grund = 'abruf'; break; }
    const liste = j && Array.isArray(j.data) ? j.data : [];
    erg.seiten++;
    for (const m of liste) {
      if (!/^(\[TEST\] )?Dein Fit-Inn-Jahr/.test(String(m.subject || ''))) continue;
      erg.gepruefte++; const st = String(m.last_event || 'unbekannt'); erg.status[st] = (erg.status[st] || 0) + 1;
    }
    if (!j || !j.has_more || !liste.length) break;
    after = liste[liste.length - 1].id;
  }
  return erg;
}

async function main(argv) {
  argv = argv || process.argv.slice(2);
  const trocken = argv.indexOf('--trocken') >= 0;
  const cmd = argv[0];
  let e;
  if (cmd === 'besuch') e = await besuchsLauf({ trocken: trocken, gestern: argv.indexOf('--gestern') >= 0 });
  else if (cmd === 'welle') e = await silvesterWelle({ trocken: trocken });
  else if (cmd === 'probe') e = await sendeEine(argv[1], { anlass: argv[3] === 'silvester' ? 'silvester' : 'besuch', probe: true, aufAdresse: argv[2] });
  else if (cmd === 'zahlen') e = await zahlen();
  else if (cmd === 'bericht') e = await bericht();
  else if (cmd === 'scharf') e = await scharfStellen(argv[1] || '2026-12-30T10:00');
  else if (cmd === 'abbrechen') e = { ok: await abbrechen() };
  else { console.log('Aufruf: besuch [--gestern]|welle|zahlen|scharf <termin>|abbrechen|probe <id> <adresse> [silvester]|bericht [--trocken]'); return 2; }
  console.log('[rueckblick-mail] ' + cmd + ' ' + JSON.stringify(e) + (trocken ? ' (trocken)' : ''));
  return 0;
}

module.exports = { konfig, merkeBesuch, besucherVon, markiereAngefordert, mailInhalt, betreff, sendeEine, besuchsLauf, besucheMagicline, zahlen, scharfStellen, abbrechen, scharfStand, bericht, silvesterWelle, imFenster, main, D };
if (require.main === module) main().then(function (c) { process.exit(c); }).catch(function (e) { console.error('[rueckblick-mail] FEHLER ' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
