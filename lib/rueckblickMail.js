'use strict';

/**
 * A-0521 Jahresrückblick per E-MAIL (kein WhatsApp): (A) am Besuchstag, (B) am 31.12. an alle, die ihn noch nicht haben.
 * -----------------------------------------------------------------------------
 * Alles aus, bis ein Schalter es einschaltet. In der Mail stehen KEINE Messwerte – nur ein Link (Geburtsdatum-Abfrage).
 *
 * Schalter (Umgebung der Zentrale):
 *   RUECKBLICK_MAIL_BESUCH   0 (Standard) | markus (nur RUECKBLICK_MAIL_NUR) | 1 (alle Besucher)
 *   RUECKBLICK_MAIL_START    erster Tag für Besuchs-Mails (Standard 2026-12-21)
 *   RUECKBLICK_MAIL_MAX      höchstens so viele Besuchs-Mails je Tag (Standard 150)
 *   RUECKBLICK_MAIL_NUR      Mitglieds-ID für den Markus-Modus
 *   Versand an alle (31.12.): kein Umgebungsschalter, sondern Scharfstellung durch Markus’ Knopf (Redis rueckblick:mail:alle).
 * Doppelversand-Schutz: Merker rueckblick:gesendet:<id> (derselbe wie beim WhatsApp-Versand und der Anfrage-Seite A-0522).
 * Wer die Seite selbst angefordert hat, bekommt Merker rueckblick:gesendet:<id> = 'seite' (markiereAngefordert) und keine Mail.
 * Absender: RUECKBLICK_MAIL_FROM (Standard lena@mitglieder.fit-inn-trier.de – Ruf der Hauptdomain schützen), Antwort-an wie beim Ausweichweg.
 * Ruhe: nur 09:00–21:00 Berlin (kein Versand nachts); Abgemeldete (Rückblick-Abmeldung ODER Mail-Abmeldung), Gesperrte,
 * unter 18 und Adressen ohne gültige Form werden übersprungen. Protokolle nur mit Zahlen.
 */

const SP = require('./rueckblickSpeicher');

const TAG = 86400;
const MERKER_TTL = 90 * TAG;
const ABSCHNITT = { von: 9 * 60, bis: 21 * 60 };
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
  now: function () { return Date.now(); },
};

function ymdBerlin(ts) { return D.Quiet().parts(ts).ymd; }
function minutenBerlin(ts) { const p = D.Quiet().parts(ts); return p.hh * 60 + p.mm; }
function imFenster(ts) { const m = minutenBerlin(ts); return m >= ABSCHNITT.von && m < ABSCHNITT.bis; }

function konfig(env) {
  env = env || process.env;
  const m = String(env.RUECKBLICK_MAIL_BESUCH || '0');
  return {
    modus: m === '1' ? 'alle' : (m === 'markus' ? 'markus' : 'aus'),
    start: String(env.RUECKBLICK_MAIL_START || '2026-12-21').replace(/-/g, ''),
    max: Math.max(1, parseInt(env.RUECKBLICK_MAIL_MAX, 10) || 150),
    nur: String(env.RUECKBLICK_MAIL_NUR || ''),
  };
}

// ---- Redis-Helfer (Fehler = „weiß ich nicht“ → lieber nicht senden) ----
async function lesen(key) { try { const r = await D.store().redisPipeline([['GET', key]]); return r && r[0] != null ? r[0] : null; } catch (e) { return undefined; } }
async function setzen(key, wert, ttl) { try { await D.store().redisPipeline([['SET', key, String(wert), 'EX', String(ttl)]]); return true; } catch (e) { return false; } }
async function schonGesendet(id) { const v = await lesen('rueckblick:gesendet:' + id); return v === undefined ? true : v != null; }
async function merken(id, wie) { return setzen('rueckblick:gesendet:' + id, wie || 'mail', MERKER_TTL); }
/** Für die Anfrage-Seite (A-0522): wer den Rückblick selbst angefordert hat, bekommt keine Mail. */
async function markiereAngefordert(id) { return merken(id, 'seite'); }

/** Aus dem Check-in-Webhook (lib/journeys/hooks): Mitglied hat heute das Studio besucht. */
async function merkeBesuch(cid, at) {
  if (!/^[0-9]{1,12}$/.test(String(cid || ''))) return false;
  const k = 'rueckblick:besuch:' + ymdBerlin(at || D.now());
  try { await D.store().redisPipeline([['SADD', k, String(cid)], ['EXPIRE', k, String(4 * TAG)]]); return true; } catch (e) { return false; }
}
async function besucherVon(ymd) { try { const r = await D.store().redisPipeline([['SMEMBERS', 'rueckblick:besuch:' + ymd]]); return Array.isArray(r && r[0]) ? r[0].map(String) : []; } catch (e) { return []; } }

// ---- Mailtext (keine Messwerte, keine Zahlen aus dem Rückblick) ----
function mailInhalt(o) {
  const { renderEmail } = require('./emailTemplate');
  const jahr = o.jahr || 2026;
  const silvester = o.anlass === 'silvester';
  const intro = silvester
    ? ['Das Jahr ist fast vorbei – und du warst dabei. Wir haben dein Fit-Inn-Jahr ' + jahr + ' für dich zusammengestellt.',
       'Zum Durchwischen auf dem Handy, nur für dich. Zur Sicherheit fragt die Seite zuerst dein Geburtsdatum ab.']
    : ['Schön, dass du heute bei uns warst! Wir haben dein Fit-Inn-Jahr ' + jahr + ' für dich zusammengestellt.',
       'Zum Durchwischen auf dem Handy, nur für dich. Zur Sicherheit fragt die Seite zuerst dein Geburtsdatum ab.'];
  const m = renderEmail({
    preheader: silvester ? 'Dein Fit-Inn-Jahr ' + jahr + ' – nur für dich.' : 'Heute im Studio gewesen? Dein Fit-Inn-Jahr ' + jahr + ' ist da.',
    name: o.vorname || '',
    eyebrow: 'Dein Fit-Inn-Jahr ' + jahr,
    headline: silvester ? 'Dein Jahr bei Fit-Inn' : 'Dein Fit-Inn-Jahr ist da',
    intro: intro,
    button: { label: 'Mein Jahr bei Fit-Inn', href: o.url, full: true },
    note: 'Der Link gilt 7 Tage. Du möchtest keinen Rückblick? Hier abmelden: ' + o.abmelden,
    footer: 'member',
  });
  let text = m.text;
  if (text.indexOf(o.abmelden) < 0) text += '\n\nAbmelden: ' + o.abmelden;
  return { html: m.html, text: text };
}
function betreff(anlass, jahr) { return anlass === 'silvester' ? 'Dein Fit-Inn-Jahr ' + (jahr || 2026) + ' ist da' : 'Dein Fit-Inn-Jahr ' + (jahr || 2026) + ' – schön, dass du heute da warst'; }

/**
 * Eine Mail an ein Mitglied. o: { anlass:'besuch'|'silvester', trocken, aufAdresse? (nur Probe an Markus) }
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
  const AW = D.AW();
  const ref = AW.refFuer(email);
  const ab = await AW.abgemeldet(ref);
  if (ab !== false) return { status: 'uebersprungen', grund: ab ? 'mail_abgemeldet' : 'abmeldung_unklar' };
  // Rückblick: am Besuchstag frisch berechnen (ein Mitglied); am 31.12. nur den vom Nachtlauf gespeicherten nehmen
  // (Berechnen dauert ~20 s je Mitglied – in einer Welle nicht machbar). Kein Rückblick (zu wenige Besuche, abgemeldet) → keine Mail.
  let rb = null;
  if (o.anlass === 'silvester') {
    rb = await D.SP().lesen(id);
    if (!rb) return { status: 'uebersprungen', grund: 'kein_rueckblick' };
  } else {
    let r = null; try { r = await D.RB().erzeugen(id, {}); } catch (e) { r = null; }
    if (!r || !r.ok) return { status: 'uebersprungen', grund: r && r.grund === 'zu_wenig' ? 'zu_wenig' : (r && r.grund === 'abgemeldet' ? 'abgemeldet' : 'rueckblick_fehler') };
    rb = Object.assign({}, r.rb, { minderj: !!(r.minderj || (r.rb && r.rb.minderj)) });
  }
  if (rb.minderj) return { status: 'uebersprungen', grund: 'minderj' };
  if (o.trocken) return { status: 'trocken' };
  const link = await D.AL().create({ memberId: id, action: 'rueckblick', createdBy: 'Lena (Rückblick-Mail)' });
  if (!link || !link.ok) return { status: 'uebersprungen', grund: 'link_fehler' };
  const al = await AW.antwortLink({ anlass: 'betreuung', vorname: member.firstName || '', text: 'Rückblick', kanal: 'mail', ref: ref, cid: id, email: email });
  if (!al || !al.ok || !al.abmelden) return { status: 'uebersprungen', grund: 'kein_abmeldelink' };
  const inh = mailInhalt({ vorname: member.firstName || '', url: link.url, abmelden: al.abmelden, anlass: o.anlass, jahr: rb.jahr });
  // Absender: Unterdomäne „mitglieder.“ (seit Juni bei Resend verifiziert) – so bleibt der Ruf der Hauptdomain bei einer Massen-Mail geschützt; Antworten gehen an Lena/Team (Antwort-an).
  const von = process.env.RUECKBLICK_MAIL_FROM || 'Lena von Fit-Inn <lena@mitglieder.fit-inn-trier.de>';
  const res = await D.mail().sendMailRaw({ to: email, subject: (o.probe ? '[TEST] ' : '') + betreff(o.anlass, rb.jahr), text: inh.text, html: inh.html, from: von, replyTo: AW.mailAdresse(), headers: { 'List-Unsubscribe': '<' + al.abmelden + '>' } });
  if (!res || !res.ok) return { status: 'uebersprungen', grund: 'sendefehler' };
  if (o.probe) return { status: 'gesendet', probe: true };   // Probe: kein Merker, zählt nicht
  await merken(id, o.anlass === 'silvester' ? 'mail-silvester' : 'mail-besuch');
  try { await require('./opsStat').bump('rueckblick_mail_' + (o.anlass || 'besuch')); } catch (e) {}
  return { status: 'gesendet' };
}

function leer() { return { geprueft: 0, gesendet: 0, trocken: 0, uebersprungen: {} }; }
function zaehle(erg, s) {
  erg.geprueft++;
  if (s.status === 'gesendet') erg.gesendet++; else if (s.status === 'trocken') erg.trocken++;
  else erg.uebersprungen[s.grund] = (erg.uebersprungen[s.grund] || 0) + 1;
}

/** (A) Abendlauf (z. B. 19:30): Besucher von heute. o: { trocken, jetzt, pause } */
async function besuchsLauf(o) {
  o = o || {};
  const jetzt = o.jetzt != null ? o.jetzt : D.now();
  const k = o.konfig || konfig();
  const erg = leer();
  if (k.modus === 'aus') { erg.grund = 'schalter_aus'; return erg; }
  const heute = ymdBerlin(jetzt);
  if (heute < k.start) { erg.grund = 'vor_start'; return erg; }
  if (!imFenster(jetzt)) { erg.grund = 'ruhezeit'; return erg; }
  let ids = await besucherVon(heute);
  erg.besucher = ids.length;
  if (k.modus === 'markus') ids = ids.filter(function (i) { return k.nur && i === k.nur; });
  const tagKey = 'rueckblick:mail:n:' + heute;
  const schonHeute = parseInt(await lesen(tagKey), 10) || 0;
  let rest = k.max - schonHeute;
  for (const id of ids) {
    if (rest <= 0) { erg.grund = 'tageslimit'; break; }
    const s = await sendeEine(id, { anlass: 'besuch', trocken: o.trocken });
    zaehle(erg, s);
    if (s.status === 'gesendet') { rest--; await setzen(tagKey, k.max - rest, 2 * TAG); await warte(o.pause != null ? o.pause : 700); }
  }
  return erg;
}

// ---- (B) 31.12.: Zahlen, Scharfstellen, Wellen ----
async function alleMitglieder() { return require('./rueckblickLauf').mitgliederIds(D.M()); }

/** Zahlen-Karte vorab (nur Zahlen). Prüft jedes Mitglied ohne zu senden. */
async function zahlen(o) {
  o = o || {};
  const ids = o.ids || await alleMitglieder();
  const z = { mitglieder: ids.length, empfaenger: 0, ohneMail: 0, hattenEs: 0, abgemeldet: 0, minderj: 0, zuWenig: 0, sonstige: 0 };
  for (const id of ids) {
    if (await schonGesendet(id)) { z.hattenEs++; continue; }
    const s = await sendeEine(id, { anlass: 'silvester', trocken: true });
    if (s.status === 'trocken') z.empfaenger++;
    else if (s.grund === 'ohne_mail') z.ohneMail++;
    else if (s.grund === 'abgemeldet' || s.grund === 'mail_abgemeldet') z.abgemeldet++;
    else if (s.grund === 'minderj') z.minderj++;
    else if (s.grund === 'zu_wenig' || s.grund === 'kein_rueckblick') z.zuWenig++;
    else z.sonstige++;
  }
  return z;
}

function berlinOffset(termin) { const m = Number(String(termin).slice(5, 7)); return m >= 4 && m <= 10 ? '+02:00' : '+01:00'; }
function terminMs(termin) { return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(termin) ? termin : termin + berlinOffset(termin)); }

/** Knopf „Rückblick an alle senden“: stellt SCHARF (sendet nichts). termin = Berliner Zeit, z. B. 2026-12-31T10:00 */
async function scharfStellen(termin, o) {
  o = o || {};
  if (!isFinite(terminMs(termin))) return { ok: false, grund: 'termin' };
  return { ok: await setzen('rueckblick:mail:alle', JSON.stringify({ termin: termin, at: D.now(), pro: o.pro || 100 }), 14 * TAG) };
}
async function abbrechen() { try { await D.store().redisPipeline([['DEL', 'rueckblick:mail:alle']]); return true; } catch (e) { return false; } }
async function scharfStand() { const v = await lesen('rueckblick:mail:alle'); try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }

/** Minuten-Timer am 31.12. o: { jetzt, trocken, pro, pause, ids } – je Aufruf eine Welle, ohne Warten. */
async function silvesterWelle(o) {
  o = o || {};
  const jetzt = o.jetzt != null ? o.jetzt : D.now();
  const erg = leer();
  const st = await scharfStand();
  if (!st) { erg.grund = 'nicht_scharf'; return erg; }
  if (jetzt < terminMs(st.termin)) { erg.grund = 'vor_termin'; return erg; }
  if (!imFenster(jetzt)) { erg.grund = 'ruhezeit'; return erg; }
  if ((await lesen('rueckblick:mail:fertig')) != null) { erg.grund = 'fertig'; return erg; }
  const pro = Math.max(1, Math.min(200, o.pro || st.pro || 100));
  const ids = o.ids || await alleMitglieder();
  let offen = 0;
  for (const id of ids) {
    if (erg.gesendet + erg.trocken >= pro) { offen++; continue; }
    if (await schonGesendet(id)) continue;
    const s = await sendeEine(id, { anlass: 'silvester', trocken: o.trocken });
    zaehle(erg, s);
    if (s.status === 'gesendet') await warte(o.pause != null ? o.pause : 120);
  }
  erg.offen = offen;
  if (!offen && !o.trocken) await setzen('rueckblick:mail:fertig', String(jetzt), 14 * TAG);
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
  if (cmd === 'besuch') e = await besuchsLauf({ trocken: trocken });
  else if (cmd === 'welle') e = await silvesterWelle({ trocken: trocken });
  else if (cmd === 'probe') e = await sendeEine(argv[1], { anlass: argv[3] === 'silvester' ? 'silvester' : 'besuch', probe: true, aufAdresse: argv[2] });
  else if (cmd === 'zahlen') e = await zahlen();
  else if (cmd === 'bericht') e = await bericht();
  else if (cmd === 'scharf') e = await scharfStellen(argv[1] || '2026-12-31T10:00');
  else if (cmd === 'abbrechen') e = { ok: await abbrechen() };
  else { console.log('Aufruf: besuch|welle|zahlen|scharf <termin>|abbrechen|probe <id> <adresse> [silvester]|bericht [--trocken]'); return 2; }
  console.log('[rueckblick-mail] ' + cmd + ' ' + JSON.stringify(e) + (trocken ? ' (trocken)' : ''));
  return 0;
}

module.exports = { konfig, merkeBesuch, besucherVon, markiereAngefordert, mailInhalt, betreff, sendeEine, besuchsLauf, zahlen, scharfStellen, abbrechen, scharfStand, bericht, silvesterWelle, imFenster, main, D };
if (require.main === module) main().then(function (c) { process.exit(c); }).catch(function (e) { console.error('[rueckblick-mail] FEHLER ' + String(e && e.message || e).slice(0, 200)); process.exit(1); });
