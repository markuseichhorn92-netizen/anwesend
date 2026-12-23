'use strict';

/**
 * A-0596 Begleitperson zum Probetraining per persönlichem Link (Markus 22.12.2026: Wer jemanden mitbringt, bekommt von Lena einen Link,
 * über den sich der Trainingskumpel selbst eintragen kann). Seite: lena-webchat /b/<id>, Speichern über /intern/begleitung (api/begleitung-form.js).
 * -----------------------------------------------------------------------------------------------
 *   anfordern(o)   GENAU EIN Link je gebuchtem Probetraining und EINE Nachricht: im Chat als Antwort, sonst WhatsApp (offenes Fenster, oder
 *                  Einwilligung + genehmigte Vorlage), sonst E-Mail. Nie bei STOP, nie nach Terminbeginn.
 *   status(id) / speichern(id, daten)   Seite: Pflichtangaben, ab 18, eigene Handynummer, Einverständnis → Anmeldung im selben Termin
 *                  (companion.anmelden, A-0382). Link gilt bis Termin + 1 Tag und nur für EINE Anmeldung.
 *   erinnern()     höchstens EINE Erinnerung je Link (Zeitgeber), nur wenn noch niemand eingetragen ist.
 *
 * Schalter (lena-zentrale.env), fehlend = AUS:
 *   WA_BEGLEITUNG_LINK=1|markus        1 = alle, markus = nur Nummern in WA_BEGLEITUNG_LINK_NUR
 *   WA_BEGLEITUNG_LINK_SID=HX…         genehmigte Meta-Vorlage (Entwurf: VORLAGE unten, NICHT eingereicht); fehlt = außerhalb des Fensters E-Mail
 *   WA_BEGLEITUNG_DRY=1                Trockenlauf: nichts in Magicline
 * KV: begl:b:<Person>:<Termin> { id, url, weg, at, status, erinnert } · aw:k:<id> { kind:'begleitung', … } · begl:use:<id> · begl:offen (Termin je Link)
 * Logs ohne Namen, Nummern, Adressen und Links.
 */

const KV = require('../finn/kv');
const Phone = require('../phone');
const TB = require('../trialBooking');
const C = require('./companion');

const H = 3600e3, D = 86400e3;
const OFFEN = 'begl:offen';
const TEL = '0651 308524';
const ID_RE = /^[a-zA-Z0-9]{12}$/;
const VERSION = '2026-12-22.1';
const ERINNERN_FRUEHESTENS_NACH = 20 * H;    // nie direkt nach dem Link
const ERINNERN_VOR = [3 * H, 48 * H];        // Zeitraum vor dem Termin
const ERINNERN_STUNDEN = [9, 19];            // Berlin, 09:00–18:59

// Wortlaut auf der Seite (public/begleitung.js) – ein Test vergleicht beides.
const TEXTE = Object.freeze({
  selbst: 'Ich bin einverstanden, dass Fit-Inn Trier meine Angaben speichert und mich für dieses Probetraining anmeldet.',
  andere: 'Meine Begleitung weiß Bescheid und ist einverstanden, dass ich sie anmelde und Fit-Inn Trier ihre Angaben für dieses Probetraining speichert.',
  whatsapp: 'Fit-Inn darf mir zu diesem Termin per WhatsApp schreiben (freiwillig). Abmeldung jederzeit mit „STOP“.',
});

/** Entwurf für Meta – NICHT eingereicht. {{1}} Vorname, {{2}} Termin, {{3}} Link. */
const VORLAGE = Object.freeze({
  name: 'fi_begleitung_link_v1', category: 'UTILITY', language: 'de',
  body: 'Hallo {{1}}, du bringst jemanden zu deinem Probetraining am {{2}} Uhr mit. Hier kann sich deine Begleitung eintragen: {{3}} – der Link gilt für eine Person ab 18 Jahren. Kommt doch niemand mit? Dann ist nichts zu tun.',
  beispiel: { 1: 'Anna', 2: 'Mi, 7.1. 17:00', 3: 'https://lena.fit-inn-trier.de/b/…' },
});

function modus() { const v = String(process.env.WA_BEGLEITUNG_LINK || '').trim().toLowerCase(); return v === '1' ? '1' : v === 'markus' ? 'markus' : ''; }
function on() { return modus() !== ''; }
function nurListe() { return String(process.env.WA_BEGLEITUNG_LINK_NUR || '').split(/[,;\s]+/).map((x) => Phone.canon(x)).filter(Boolean); }
/** Gilt der Link-Weg für diese Nummer? Ohne Nummer (reine E-Mail-Buchung) nur im Vollbetrieb. */
function fuer(phone) { const m = modus(); if (m === '1') return true; if (m !== 'markus') return false; const p = Phone.canon(phone); return !!p && nurListe().indexOf(p) >= 0; }
function sid() { const s = String(process.env.WA_BEGLEITUNG_LINK_SID || '').trim(); return /^HX[0-9a-f]{32}$/i.test(s) ? s : ''; }
function log(o) { try { console.log('[begleitung-link] ' + JSON.stringify(o)); } catch (e) {} }
function vornameVon(n) { const f = String(n || '').trim().split(/\s+/)[0] || ''; return /^[\p{L}'’-]{2,30}$/u.test(f) ? f : ''; }
// Platzhalter-Adressen des Studios (Buchung ohne eigene E-Mail) sind kein Weg zur Person.
function mailOk(e) { e = String(e || '').trim(); return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !/@(?:[a-z0-9-]+\.)*fit-inn-trier\.de$/i.test(e) ? e : ''; }
function terminText(ms) { return TB.label(new Date(ms).toISOString()) + ' Uhr'; }
function berlinStunde(ms) { return parseInt(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms)), 10); }
function schluessel(o) {
  const p = Phone.canon(o.phone), c = String(o.cid || '').replace(/\D/g, ''), e = mailOk(o.email).toLowerCase();
  // Im Website-Chat ist die Telefonnummer freiwillig: dann zählt die E-Mail (nur als Prüfsumme gespeichert).
  const d = p || (c ? 'c' + c : e ? 'm' + require('crypto').createHash('sha256').update(e).digest('hex').slice(0, 24) : ''); const t = Number(o.trialAt);
  return d && t > 0 ? d + ':' + t : '';
}
const K = { b: (x) => 'begl:b:' + x, lock: (x) => 'begl:lock:' + x, use: (id) => 'begl:use:' + id, er: (x) => 'begl:er:' + x, aw: (id) => 'aw:k:' + id };

// ---------- Texte ----------
function textChat(o) {
  return 'Super, dass du jemanden mitbringst! 🙌 Über diesen Link kann sich deine Begleitung für euren Termin am ' + terminText(o.trialAt) + ' selbst eintragen – leite ihn einfach weiter oder füll ihn gemeinsam aus:\n'
    + o.url + '\n\nWichtig: Deine Begleitung muss mindestens 18 sein. Der Link gilt für eine Person.';
}
function textWa(o) { return 'Hi' + (o.vorname ? ' ' + o.vorname : '') + ', hier ist Lena von Fit-Inn. ' + textChat(o); }
function textErinnerung(o) {
  return 'Hi' + (o.vorname ? ' ' + o.vorname : '') + ', kurze Erinnerung: Deine Begleitung für das Probetraining am ' + terminText(o.trialAt) + ' ist noch nicht eingetragen. Das geht hier in einer Minute:\n'
    + o.url + '\n\nKommt doch niemand mit? Dann musst du nichts tun. Ich frage nicht noch einmal nach.';
}
function mail(o, erinnerung) {
  const wann = terminText(o.trialAt);
  const betreff = erinnerung ? 'Kommt deine Begleitung mit? Kurz eintragen' : 'Trag deine Begleitung fürs Probetraining ein';
  const m = require('../emailTemplate').renderEmail({
    preheader: 'Dein Probetraining am ' + wann, name: o.vorname || '', eyebrow: 'Dein Probetraining', headline: betreff,
    intro: erinnerung
      ? ['Deine Begleitung für das Probetraining am ' + wann + ' ist noch nicht eingetragen. Das dauert nur eine Minute.', 'Kommt doch niemand mit? Dann musst du nichts tun. Wir fragen nicht noch einmal nach.']
      : ['Schön, dass du jemanden zu deinem Probetraining am ' + wann + ' mitbringst! Über den Knopf kann sich deine Begleitung selbst eintragen. Leite die E-Mail einfach weiter oder füllt es gemeinsam aus.', 'Deine Begleitung muss mindestens 18 Jahre alt sein. Der Link gilt für eine Person.'],
    button: { label: 'Begleitung eintragen', href: o.url, full: true },
    note: 'Fragen? Ruf uns an: ' + TEL + '.', footer: 'probetraining',
  });
  const text = m.text.indexOf(o.url) >= 0 ? m.text : m.text + '\n\n' + o.url;
  return { betreff: betreff, fertig: { html: m.html, text: text } };
}

// ---------- Versand (genau ein Weg) ----------
async function sendeMail(o, erinnerung, deps) {
  const AW = (deps && deps.ausweich) || require('../ausweich');
  const an = mailOk(o.email);
  if (!an || !AW.mailAn()) return { ok: false };
  const m = mail(o, erinnerung);
  let r = null; try { r = await AW.sendMail({ to: an, vorname: o.vorname, anlass: erinnerung ? 'begleitung_erinnerung' : 'begleitung_link', betreff: m.betreff, fertig: m.fertig }); } catch (e) { r = null; }
  return { ok: !!(r && r.ok), weg: 'email' };
}
async function sendeWa(o, erinnerung, deps) {
  const phone = Phone.canon(o.phone);
  if (!phone || !C.mobile(phone)) return { ok: false };
  try { if (await require('../keinWhatsapp').istVermerkt(phone)) return { ok: false }; } catch (e) {}
  try { if ((await require('../ausweich').kanalFuer(phone)) !== 'wa') return { ok: false }; } catch (e) {}
  const WA = (deps && deps.whatsapp) || require('../whatsapp');
  if (!WA.hasWhatsApp) return { ok: false };
  let offen = false; try { offen = await require('./window').isOpen(phone); } catch (e) {}
  let r = null;
  if (offen) {
    try { r = await WA.sendText('+' + phone, require('../waFormat').toWhatsApp(erinnerung ? textErinnerung(o) : textWa(o))); } catch (e) { r = null; }
    return { ok: !!(r && r.ok !== false), weg: 'whatsapp' };
  }
  if (erinnerung || !sid() || !WA.hasTwilio) return { ok: false };        // Erinnerung nie als Vorlage
  let con = null; try { con = await require('./consent').get(phone); } catch (e) {}
  if (!con || !con.service) return { ok: false };
  try { r = await WA.twilioSendTemplate(phone, sid(), { 1: o.vorname || 'du', 2: TB.label(new Date(o.trialAt).toISOString()), 3: o.url }); } catch (e) { r = null; }
  return { ok: !!(r && r.ok !== false), weg: 'whatsapp_vorlage' };
}
async function gesperrt(phone) {
  const p = Phone.canon(phone); if (!p) return false;
  try { return !!(await require('./consent').get(p)).suppressed; } catch (e) { return true; }   // unlesbar = nicht senden
}

// Hat sich der Termin der einladenden Person geändert? (nur wenn die Zentrale ihn kennt)
async function terminWeg(phone, trialAt) {
  const p = Phone.canon(phone); if (!p) return false;
  try {
    const Store = require('./store'); const subj = await Store.forPhone(p);
    if (!subj || !Store.isLeadId(subj)) return false;
    const f = ((await Store.load(subj)) || {}).facts || {};
    if (!f.trialAt) return false;
    return !!f.trialCancelledAt || Number(new Date(f.trialAt)) !== Number(trialAt);
  } catch (e) { return false; }
}

/**
 * o: { phone?, cid?, email?, vorname?, trialAt (ms), quelle:'chat'|'formular', inboxId?, vorgangId?, test? }
 * chat: Der Aufrufer sendet `text` selbst als Antwort. test: nur Nummern aus WA_BEGLEITUNG_LINK_NUR, Anmeldung bleibt Trockenlauf.
 * → { ok, status:'gesendet'|'schon_gesendet'|'schon_genutzt'|'uebersprungen', weg?, grund?, text? }
 */
async function anfordern(o, deps) {
  o = o || {}; deps = deps || {};
  const chat = o.quelle === 'chat', jetzt = Date.now(), trialAt = Number(new Date(o.trialAt));
  const nein = (grund) => { log({ ev: 'anfordern', ok: false, grund: grund }); return { ok: false, status: 'uebersprungen', grund: grund }; };
  if (!fuer(o.phone)) return nein('aus');
  if (o.test && nurListe().indexOf(Phone.canon(o.phone)) < 0) return nein('test_nummer');
  if (!KV.available()) return nein('speicher');
  if (!(trialAt > jetzt)) return nein('ohne_termin');
  if (trialAt - jetzt > 58 * D) return nein('zu_weit');
  const bk = schluessel({ phone: o.phone, cid: o.cid, email: o.email, trialAt: trialAt });
  if (!bk) return nein('ohne_person');
  if (!chat && await gesperrt(o.phone)) return nein('stop');
  const vorname = vornameVon(o.vorname);

  const alt = await KV.getJSON(K.b(bk));
  if (alt && alt.status === 'genutzt') return { ok: true, status: 'schon_genutzt', text: 'Deine Begleitung ist schon eingetragen. 👍 Kommt noch jemand mit? Dann ruf uns kurz an: ' + TEL + '.' };
  if (alt) return Object.assign({ ok: true, status: 'schon_gesendet' }, chat && alt.url ? { text: textChat({ url: alt.url, trialAt: trialAt }) } : {});
  if ((await KV.set(K.lock(bk), '1', 120, { nx: true })) !== true) return { ok: true, status: 'schon_gesendet' };

  const frei = async (id) => { await KV.del(K.b(bk)); if (id) await KV.del(K.aw(id)); await KV.zrem(OFFEN, bk); await KV.del(K.lock(bk)); };
  const bis = trialAt + D, ttl = Math.ceil((bis - jetzt) / 1000) + 7 * 86400;
  const AW = deps.ausweich || require('../ausweich');
  const l = await AW.antwortLink({ anlass: 'begleitung', vorname: vorname, text: terminText(trialAt), kanal: 'mail', ref: AW.refFuer(o.email || o.phone || o.cid), gueltigBis: bis });
  if (!l || !l.ok || !l.id) { await frei(); return nein('link_fehlt'); }
  const url = String(l.url).replace('/a/' + l.id, '/b/' + l.id);
  const rec = { kind: 'begleitung', phone: Phone.canon(o.phone) || null, cid: o.cid ? String(o.cid) : null, email: mailOk(o.email) || null, vorname: vorname, trialAt: trialAt, bis: bis, bk: bk, m: o.inboxId || null, v: o.vorgangId || null, test: o.test === true, at: jetzt };
  const s1 = await KV.set(K.aw(l.id), rec, ttl);
  const s2 = await KV.set(K.b(bk), { id: l.id, url: url, at: jetzt, status: 'gesendet', weg: chat ? 'chat' : null }, ttl);
  if (!s1 || !s2) { await frei(l.id); return nein('speicher'); }

  const info = { url: url, vorname: vorname, trialAt: trialAt, phone: o.phone, email: o.email };
  let weg = 'chat', text;
  if (chat) text = textChat(info);
  else {
    let r = await sendeWa(info, false, deps);
    if (!r.ok) r = await sendeMail(info, false, deps);
    if (!r.ok) { await frei(l.id); return nein('kein_weg'); }
    weg = r.weg;
    await KV.set(K.b(bk), { id: l.id, url: url, at: jetzt, status: 'gesendet', weg: weg }, ttl);
  }
  if (!o.test) await KV.zadd(OFFEN, trialAt, bk);
  await KV.del(K.lock(bk));
  log({ ev: 'anfordern', ok: true, weg: weg, test: !!o.test });
  return { ok: true, status: 'gesendet', weg: weg, text: text, id: l.id };
}

/** Chat: Link konnte nicht zugestellt werden → alles zurück, damit ein neuer Versuch möglich ist. */
async function zuruecknehmen(o) {
  const bk = schluessel(o); if (!bk) return;
  const b = await KV.getJSON(K.b(bk)); if (!b || b.status !== 'gesendet') return;
  await KV.del(K.b(bk)); await KV.del(K.aw(b.id)); await KV.zrem(OFFEN, bk);
}

// ---------- Seite ----------
async function zuordnen(id) {
  if (!ID_RE.test(String(id || ''))) return { grund: 'unbekannt' };
  const rec = await KV.getJSON(K.aw(id));
  if (!rec || rec.kind !== 'begleitung') return { grund: 'unbekannt' };
  const jetzt = Date.now();
  if (Number(rec.bis) < jetzt) return { grund: 'abgelaufen' };
  if (await KV.get(K.use(id))) return { grund: 'benutzt' };
  if (Number(rec.trialAt) <= jetzt) return { grund: 'vorbei' };
  if (!rec.test && await terminWeg(rec.phone, rec.trialAt)) return { grund: 'abgesagt' };
  return { rec: rec };
}
async function status(id) {
  if (!on()) return { ok: false, grund: 'aus' };
  const z = await zuordnen(id);
  return z.rec ? { ok: true, test: z.rec.test || undefined } : { ok: false, grund: z.grund };
}

const NAME_RE = /^[\p{L}][\p{L}\p{M}'’ .-]{0,58}[\p{L}.]$/u;
/** → { felder: {feld: Hinweis} , daten } */
function pruefen(e, eigeneNummer) {
  e = e || {}; const f = {}, d = {};
  d.first = TB.clean(e.vorname, 60).replace(/\s+/g, ' '); d.last = TB.clean(e.nachname, 60).replace(/\s+/g, ' ');
  d.phone = C.mobile(TB.clean(e.handy, 40)); d.dob = echtesDatum(TB.birthDate(e.geburt));
  d.selbst = e.wer === 'selbst'; d.whatsapp = d.selbst && e.whatsapp === true;
  if (!NAME_RE.test(d.first)) f.vorname = 'Bitte den Vornamen eintragen.';
  if (!NAME_RE.test(d.last)) f.nachname = 'Bitte den Nachnamen eintragen.';
  if (!d.phone) f.handy = 'Bitte eine Handynummer eintragen, z. B. 0171 2345678.';
  else if (eigeneNummer && d.phone === Phone.canon(eigeneNummer)) f.handy = 'Das ist die Nummer der Person, die einlädt. Bitte die eigene Handynummer der Begleitung eintragen.';
  if (!d.dob) f.geburt = 'Bitte als TT.MM.JJJJ eintragen, z. B. 14.03.1985.';
  if (e.wer !== 'selbst' && e.wer !== 'andere') f.wer = 'Bitte kurz auswählen.';
  if (e.einverstanden !== true) f.einverstanden = 'Ohne Einverständnis können wir niemanden anmelden.';
  return { felder: f, daten: d };
}
function echtesDatum(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!m) return '';
  const x = new Date(iso + 'T12:00:00Z'); return x.getUTCDate() === Number(m[3]) && x.getUTCMonth() + 1 === Number(m[2]) ? iso : '';
}

/** Team-Vorgang der einladenden Person: aus dem Chat bekannt, sonst finden/anlegen. Kennen wir von ihr nur die E-Mail, läuft er unter der Begleitung (Nummer für Rückfragen). */
async function vorgang(rec, d) {
  if (rec.m && rec.v) return { inboxId: rec.m, vorgangId: rec.v };
  try {
    const Inbox = require('../inbox'); const cid = String(rec.cid || '').replace(/\D/g, ''), gast = !rec.phone && !cid;
    const m = rec.phone ? 'wa' + rec.phone : cid ? 'ptc' + cid : 'wa' + d.phone, name = gast ? d.first + ' ' + d.last : rec.vorname;
    const l = await Inbox.list(m).catch(() => []);
    let v = (l || []).find((x) => x.status !== 'abgeschlossen');
    if (!v) v = await Inbox.addVorgang(m, { type: 'allgemein', channel: 'portal', subject: 'Begleitung zum Probetraining' + (rec.vorname ? ' · ' + (gast ? 'eingeladen von ' : '') + rec.vorname : ''), systemText: 'Begleitperson über den persönlichen Link eingetragen.',
      member: name ? { name: name, nr: null, initials: name[0].toUpperCase() } : null });
    return v ? { inboxId: m, vorgangId: v.id } : {};
  } catch (e) { return {}; }
}

/** → { ok, status:'angemeldet'|'team', vorname, test? } | { ok:false, grund, felder? }   Der Link ist erst nach einem Ergebnis verbraucht. */
async function speichern(id, e) {
  if (!on()) return { ok: false, grund: 'aus' };
  const z = await zuordnen(id);
  if (!z.rec) return { ok: false, grund: z.grund };
  const rec = z.rec, p = pruefen(e, rec.phone), d = p.daten;
  if (Object.keys(p.felder).length) return { ok: false, grund: 'felder', felder: p.felder };
  const alter = C.ageOf(d.dob);
  if (alter == null || alter < 18) return { ok: false, grund: 'unter18' };
  if (alter > 110) return { ok: false, grund: 'felder', felder: { geburt: 'Bitte das Geburtsdatum prüfen.' } };
  const ttl = Math.max(3600, Math.ceil((rec.bis - Date.now()) / 1000) + 7 * 86400);
  if ((await KV.set(K.use(id), '1', ttl, { nx: true })) !== true) return { ok: false, grund: 'benutzt' };
  const frei = async () => { await KV.del(K.use(id)); };
  let r = null, fertig = false;
  try {
    const trocken = rec.test === true || C.dry();
    const zusatz = ' Eingetragen über den persönlichen Link ' + (d.selbst ? 'von der Begleitung selbst.' : 'von der einladenden Person.') + (d.whatsapp ? ' WhatsApp zum Termin: erlaubt.' : ' WhatsApp zum Termin: nicht erlaubt.');
    r = await C.anmelden({ ctx: await vorgang(rec, d), first: d.first, last: d.last, phone: d.phone, dob: d.dob, slot: new Date(rec.trialAt).toISOString(), byFirst: rec.vorname || 'einem Gast', dry: trocken, source: 'link',
      einverstanden: d.selbst ? 'Die Begleitung hat selbst zugestimmt.' : undefined, zusatz: zusatz.trim() });
    // „Das Team kümmert sich“ nur versprechen, wenn die Notiz wirklich gespeichert ist.
    if (!r.booked && !r.duplicate && !r.noted) { await frei(); log({ ev: 'speichern', ok: false, grund: 'notiz' }); return { ok: false, grund: 'fehler' }; }
    if (r.existing && !r.noted) { await frei(); return { ok: false, grund: 'fehler' }; }
    fertig = true;
  } catch (x) {
    // Unklar, ob Magicline schon angelegt hat → Link bleibt verbraucht, damit nie doppelt angelegt wird.
    log({ ev: 'speichern_fehler', name: String(x && x.name) });
    return { ok: false, grund: 'unklar' };
  } finally {
    if (fertig) {
      const b = (await KV.getJSON(K.b(rec.bk))) || {};
      await KV.set(K.b(rec.bk), Object.assign(b, { status: 'genutzt', genutztAt: Date.now() }), ttl);
      await KV.zrem(OFFEN, rec.bk);
    }
  }
  if (!r.dry) {
    try { await require('../privacy').recordConsent('wa' + d.phone, 'begleitung_link', true, { version: VERSION, source: d.selbst ? 'link-begleitung-selbst' : 'link-begleitung-andere' }); } catch (e2) {}
    if (d.whatsapp) { try { await require('./consent').grant(d.phone, ['service'], { src: 'begleitung_link' }); } catch (e2) {} }
    await leadMerken(rec.phone, d.first);
  }
  log({ ev: 'speichern', ok: true, booked: !!r.booked, dup: !!r.duplicate, team: !!r.teamTask, gemeinsam: !!r.gemeinsam, trocken: !!r.dry });
  return { ok: true, status: r.booked || (r.duplicate && !r.existing) ? 'angemeldet' : 'team', vorname: d.first, test: r.dry || undefined };
}
async function leadMerken(phone, first) {
  const p = Phone.canon(phone); if (!p) return;
  try {
    const Store = require('./store'); const subj = await Store.forPhone(p); if (!subj || !Store.isLeadId(subj)) return;
    const st = await Store.load(subj); if (!st || !st.facts) return;
    st.facts.companions = (st.facts.companions || []).concat([first]).slice(-3); await Store.save(st);
  } catch (e) {}
}

// ---------- Erinnerung (Zeitgeber, höchstens einmal je Link) ----------
async function erinnern(o, deps) {
  o = o || {}; const jetzt = Number(o.jetzt) || Date.now(); const z = { geprueft: 0, gesendet: 0, uebersprungen: 0 };
  if (!on() || !KV.available()) return Object.assign({ aus: true }, z);
  await KV.zremRangeByScore(OFFEN, '-inf', jetzt);
  const st = berlinStunde(jetzt); if (!require('./quiet').quietAus() && (st < ERINNERN_STUNDEN[0] || st >= ERINNERN_STUNDEN[1])) return Object.assign({ ruhezeit: true }, z);
  for (const bk of await KV.zrangeByScore(OFFEN, jetzt + ERINNERN_VOR[0], jetzt + ERINNERN_VOR[1], 200)) {
    z.geprueft++;
    const b = await KV.getJSON(K.b(bk));
    if (!b || b.status !== 'gesendet') { await KV.zrem(OFFEN, bk); continue; }
    if (jetzt - Number(b.at) < ERINNERN_FRUEHESTENS_NACH) continue;
    const rec = await KV.getJSON(K.aw(b.id));
    if (!rec || !fuer(rec.phone) || await gesperrt(rec.phone) || await terminWeg(rec.phone, rec.trialAt)) { z.uebersprungen++; await KV.zrem(OFFEN, bk); continue; }
    if (o.trocken) { z.gesendet++; continue; }
    if ((await KV.set(K.er(bk), '1', 70 * 86400, { nx: true })) !== true) { await KV.zrem(OFFEN, bk); continue; }   // Merker VOR dem Senden: nie zweimal
    await KV.zrem(OFFEN, bk);
    const info = { url: b.url, vorname: rec.vorname, trialAt: rec.trialAt, phone: rec.phone, email: rec.email };
    let r = await sendeWa(info, true, deps); if (!r.ok) r = await sendeMail(info, true, deps);
    if (r.ok) z.gesendet++; else z.uebersprungen++;
  }
  log({ ev: 'erinnern', geprueft: z.geprueft, gesendet: z.gesendet, uebersprungen: z.uebersprungen });
  return z;
}

// ---------- Chat: erkennen, dass jemand mitkommt ----------
const PERSON = '(?:jemand(?:en|em)?|begleit(?:ung|person)|freund(?:in)?|kumpel|kumpeline?|bekannten?|kolleg(?:e|en|in)|partner(?:in)?|mann|frau|schwester|bruder|mutter|mama|vater|papa|tochter|sohn|cousine?|nachbar(?:in)?|trainingspartner(?:in)?|(?:noch )?eine[nr]? (?:zweite |weitere )?person|zweite person)';
const MIT_RX = new RegExp('\\b' + PERSON + '\\b[^.!?]{0,40}\\b(?:mit|dabei|mitbringen|mitbringe|mitkommen|mitkommt|mitnehmen|mitnehme|anmelden|eintragen)\\b|\\bbring\\w*\\b[^.!?]{0,30}\\b' + PERSON + '\\b|\\b(?:wir (?:sind|kommen) (?:zu zweit|zu 2t|2|zwei))\\b|\\bkomm\\w* (?:wir )?zu zweit\\b', 'i');
const NICHT_RX = /\b(?:nicht|nichts|kein(?:e|en|er|em)?|niemand(?:en|em)?|ohne|allein(?:e)?|doch nur ich)\b/i;
/** Sagt oder fragt jemand von sich aus, dass eine zweite Person mitkommt? */
function willBegleitung(text) {
  const t = String(text || '').trim(); if (!t || t.length > 200) return false;
  if (/^(?:meine |die )?begleit(?:ung|person)(?: eintragen| anmelden)?[.! ]*$/i.test(t)) return true;
  return MIT_RX.test(t) && !NICHT_RX.test(t);
}
/** Antwort auf die feste Frage (Knopf, „1“, „ja“) → 'ja' | 'nein' | null. Nur solange die Frage offen ist (24 Std.). */
function antwort(msg, facts, jetzt) {
  facts = facts || {}; msg = msg || {}; const t = String(msg.text || '').trim(), LC = require('./leadchat');
  if (msg.payload === 'jr:comp:yes' || t === LC.COMPANION_YES) return 'ja';
  if (msg.payload === 'jr:comp:no') return 'nein';
  if (!facts.companionAsked || facts.companionAnswered || (jetzt || Date.now()) - facts.companionAsked > D) return null;
  if (t === LC.COMPANION_NO || /^2[).]?$/.test(t)) return 'nein';
  if (/^1[).]?$/.test(t)) return 'ja';
  const j = require('../jaNein').deute(t); return j === 'ja' || j === 'nein' ? j : null;
}

const REGEL = '\nBEGLEITUNG (Probetraining): Zum Probetraining darf man gern eine weitere Person mitbringen (auch sie mindestens 18, ohne Ausnahme) – das sagst du direkt zu. Die Begleitung trägt sich über einen persönlichen Link selbst ein. Den Link verschickt das System, nicht du: Erfinde nie einen Link und frage keine Daten der Begleitung ab. Ist das eigene Probetraining schon gebucht und jemand soll mitkommen, sag: „Schreib mir einfach das Wort Begleitung, dann bekommst du den Link.“ Ist noch nichts gebucht, buche zuerst das eigene Probetraining; danach fragt das System selbst nach der Begleitung.';

module.exports = { on, fuer, modus, anfordern, zuruecknehmen, status, speichern, erinnern, pruefen, willBegleitung, antwort, schluessel, mail, textChat, textWa, textErinnerung, TEXTE, VORLAGE, REGEL, VERSION };
