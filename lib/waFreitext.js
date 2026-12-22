'use strict';
// A-0553: Freitext an Kunden auch nach Ablauf des 24-Stunden-Fensters (Weg 1, Markus 22.12.2026).
//
// Markus schreibt in der Lena-App einen Freitext. Ist das Fenster offen, geht er wie bisher direkt raus
// (lib/studioReply.strictWhatsAppReply). Ist es zu, schickt dieses Modul stattdessen eine kurze, neutrale
// Türöffner-Vorlage („Hallo {{1}}, das Fit-Inn-Team hat eine Nachricht für dich. Tippe auf den Knopf, um sie zu lesen.“
// mit Knopf „Nachricht anzeigen“) und hält den Freitext zurück. Sobald der Kunde auf den Knopf tippt oder irgendetwas
// schreibt (Fenster dann offen), geht der gespeicherte Text automatisch raus. Antwortet er nicht binnen 72 Stunden,
// verfällt der Text; das Team bekommt EINE kurze Meldung und den Hinweis, dass E-Mail/SMS als Ausweichweg möglich ist
// (nur Vorschlag, es wird nichts automatisch gesendet).
//
// Schutz: Schalter WA_FREITEXT_FENSTER=1 (Standard aus) + Türöffner-Vorlage WA_FREITEXT_TUER_SID (HX…, erst nach Metas Ok).
// STOP/Sperrliste gewinnt immer (beim Einreihen und beim Ausliefern); Nummern ohne WhatsApp (A-0505) bekommen nichts.
// Höchstens ein Türöffner je Nummer und 24 h, höchstens 3 wartende Texte je Nummer, Auslieferung je Text genau einmal (Claim).
// Speicher (KV): ft:q:<Nummer> {items:[…]} 4 Tage, ft:idx (Sortierte Menge: Nummer → Ablaufzeit), ft:tuer:<Nummer> 24 h,
// ft:claim:<id> / ft:meld:<id> (Einmal-Sperren). Keine Nummern oder Texte im Log.

const crypto = require('crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');

const TAG = 86400;
const VERFALL_MS = 72 * 3600 * 1000;
const MAX_WARTEND = 3;
const MAX_TEXT = 1500;                       // Freitext der Mitarbeiter; die Zustellung teilt lange Texte selbst (WA.teile)
const TUER_PAYLOAD = /^fi_freitext_tuer_v\d+_1$/;
const TUER_TITEL = 'Nachricht anzeigen';
const TUER_TEXT = 'Hallo {{1}}, das Fit-Inn-Team hat eine Nachricht für dich. Tippe auf den Knopf, um sie zu lesen.';

function on() { return process.env.WA_FREITEXT_FENSTER === '1'; }
function tuerSid() { const s = String(process.env.WA_FREITEXT_TUER_SID || ''); return /^HX[0-9a-fA-F]{32}$/.test(s) ? s : ''; }
function log(o) { try { console.log('[freitext-fenster]', JSON.stringify(o)); } catch (e) {} }
function bump(n) { try { Promise.resolve(require('./opsStat').bump('wa_freitext_' + n)).catch(() => {}); } catch (e) {} }
const qKey = (p) => 'ft:q:' + p;
const IDX = 'ft:idx';
function hash(t) { return crypto.createHash('sha256').update(String(t).trim()).digest('hex').slice(0, 16); }
function vornameOf(n) {
  const w = String(n || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}][\p{L}'-]{0,30}$/u.test(w) ? w : 'zusammen';
}

async function laden(p) {
  const q = await KV.getJSON(qKey(p));
  return q && Array.isArray(q.items) ? q : { items: [] };
}
async function speichern(p, q) {
  if (!q.items.length) { await KV.del(qKey(p)); await KV.zrem(IDX, p); return; }
  await KV.set(qKey(p), q, 4 * TAG);
  await KV.zadd(IDX, Math.min.apply(null, q.items.map((i) => i.exp)), p);
}

// Nachricht im Posteingang auf einen Zustand setzen ('queued'|'sent'|'failed'). Wirft nie.
async function nachrichtSetzen(it, st) {
  try {
    const Inbox = require('./inbox');
    const v = await Inbox.get(it.m, it.v);
    if (!v) return null;
    const mm = (v.messages || []).find((x) => x && x.fq === it.id);
    if (mm) { mm.st = st; await Inbox.save(it.m, v); }
    return v;
  } catch (e) { return null; }
}
async function notiz(it, text) { try { await require('./inbox').addNote(it.m, it.v, { author: 'Lena', text: text }); } catch (e) {} }

/**
 * Freitext zurückhalten + Türöffner senden (Fenster nicht offen).
 * o: { memberId, vorgangId, phone, text, author, name, now }
 * -> { ok:true, mode:'warteschlange', vorgang, channel:'whatsapp', doppelt? } | { ok:false, error }
 *    error: aus | keine_vorlage | empty | no_whatsapp | stop | kein_whatsapp | zu_viele | tuer_failed | tuer_kuerzlich | not_found
 * Nichts wird gespeichert, wenn die Türöffner-Vorlage nicht rausgeht.
 */
async function einreihen(o) {
  o = o || {};
  if (!on()) return { ok: false, error: 'aus' };
  const text = String(o.text || '').trim().slice(0, MAX_TEXT);
  if (!text) return { ok: false, error: 'empty' };
  const p = Phone.canon(o.phone);
  if (!p) return { ok: false, error: 'no_whatsapp' };
  const WA = require('./whatsapp');
  if (!WA.hasTwilio) return { ok: false, error: 'no_whatsapp' };
  const sid = tuerSid(); if (!sid) return { ok: false, error: 'keine_vorlage' };
  try { if (await require('./journeys/consent').suppressed(p)) { bump('stop'); return { ok: false, error: 'stop' }; } } catch (e) { return { ok: false, error: 'stop' }; }   // im Zweifel nicht senden
  try { if (await require('./keinWhatsapp').istVermerkt(p)) return { ok: false, error: 'kein_whatsapp' }; } catch (e) {}
  const now = o.now || Date.now();
  const Inbox = require('./inbox');
  const q = await laden(p);
  q.items = q.items.filter((i) => i.exp > now);
  const h = hash(text);
  if (q.items.some((i) => i.h === h)) return { ok: true, mode: 'warteschlange', doppelt: true, channel: 'whatsapp', vorgang: await Inbox.get(o.memberId, o.vorgangId) };
  if (q.items.length >= MAX_WARTEND) return { ok: false, error: 'zu_viele' };
  if (!(await Inbox.get(o.memberId, o.vorgangId))) return { ok: false, error: 'not_found' };

  // Türöffner: höchstens einer je Nummer und 24 h. Wartet schon ein Text auf die Antwort, reicht der bereits geschickte.
  let tuerNeu = false;
  const frei = await KV.set('ft:tuer:' + p, String(now), TAG, { nx: true });
  if (frei === true) {
    let r = null; try { r = await WA.sendContentTemplate(p, sid, { 1: vornameOf(o.name) }); } catch (e) { r = null; }
    if (!(r && r.ok !== false)) { await KV.del('ft:tuer:' + p); bump('tuer_fehler'); return { ok: false, error: 'tuer_failed' }; }
    tuerNeu = true;
    if (r.id) { try { await require('./receipts').track(r.id, { m: o.memberId, v: o.vorgangId, at: now }); } catch (e) {} }
  } else if (frei !== false) {
    return { ok: false, error: 'tuer_failed' };            // Speicher nicht erreichbar → lieber nichts tun als doppelt senden
  } else if (!q.items.length) {
    // Türöffner ging in den letzten 24 h schon raus, aber nichts wartet mehr (Text ausgeliefert/verfallen):
    // nicht noch einmal anklopfen, ehrlich ablehnen.
    return { ok: false, error: 'tuer_kuerzlich' };
  }

  const id = crypto.randomBytes(8).toString('hex');
  const v = await Inbox.teamReply(o.memberId, o.vorgangId, text, { author: o.author });
  if (!v) return { ok: false, error: 'not_found' };
  const mm = (v.messages || []).slice().reverse().find((x) => x && x.from === 'team');
  const at = mm ? mm.at : now;
  if (mm) { mm.ch = 'whatsapp'; mm.st = 'queued'; mm.fq = id; await Inbox.save(o.memberId, v); }
  q.items.push({ id: id, m: String(o.memberId), v: String(o.vorgangId), text: text, h: h, author: String(o.author || 'Team').slice(0, 80), at: at, exp: now + VERFALL_MS, versuche: 0 });
  await speichern(p, q);
  bump(tuerNeu ? 'eingereiht' : 'eingereiht_ohne_tuer');
  log({ ereignis: 'eingereiht', tuer: tuerNeu, wartend: q.items.length });
  return { ok: true, mode: 'warteschlange', vorgang: v, channel: 'whatsapp' };
}

/** Ist das die Antwort auf unseren Türöffner (Knopf „Nachricht anzeigen“)? Nur über die Knopf-ID. */
function istTuerKnopf(msg) { return TUER_PAYLOAD.test(String((msg && msg.payload) || '')); }

/**
 * Kunde hat geschrieben (Fenster ist jetzt offen) → wartende Texte ausliefern. Nach Journeys.onInbound aufrufen.
 * o: { phone, now } -> { delivered, expired, failed, verworfen }
 */
async function zustellen(o) {
  o = o || {};
  const out = { delivered: 0, expired: 0, failed: 0, verworfen: 0 };
  if (!on()) return out;
  const p = Phone.canon(o.phone); if (!p) return out;
  const now = o.now || Date.now();
  const q = await laden(p);
  if (!q.items.length) return out;
  let sup = true; try { sup = await require('./journeys/consent').suppressed(p); } catch (e) { sup = true; }
  if (sup) { const v = await verwerfen(p, 'stop'); out.verworfen = v.verworfen; return out; }
  const WA = require('./whatsapp');
  const rest = [];
  for (const it of q.items) {
    if (it.exp <= now) { out.expired++; await verfallen(it); continue; }
    // Jeder Text genau einmal: Claim; parallele Webhooks (Doppelklick, Retry) überspringen ihn.
    if ((await KV.set('ft:claim:' + it.id, String(now), 7 * TAG, { nx: true })) !== true) continue;
    let r = null; try { r = await WA.sendText(p, it.text); } catch (e) { r = null; }
    if (r && r.ok !== false) {
      out.delivered++;
      await nachrichtSetzen(it, 'sent');
      if (r.id) { try { await require('./receipts').track(r.id, { m: it.m, v: it.v, at: it.at }); } catch (e) {} }
      bump('zugestellt');
    } else {
      // Fehlschlag: einmal beim nächsten Kundenzeichen erneut versuchen, danach aufgeben + melden.
      await KV.del('ft:claim:' + it.id);
      it.versuche = (it.versuche || 0) + 1;
      if (it.versuche >= 2) { out.failed++; await nachrichtSetzen(it, 'failed'); await notiz(it, 'Nachricht konnte nicht zugestellt werden (technischer Fehler beim Senden). Bitte per E-Mail oder SMS melden.'); bump('fehler'); }
      else rest.push(it);
    }
  }
  q.items = rest;
  await speichern(p, q);
  if (out.delivered || out.failed || out.expired) log({ ereignis: 'zugestellt', ok: out.delivered, fehler: out.failed, verfallen: out.expired });
  return out;
}

async function verfallen(it) {
  await nachrichtSetzen(it, 'failed');
  // EINE Meldung je Text (Einmal-Sperre), auch wenn Zeitgeber und Kunden-Nachricht gleichzeitig laufen.
  if ((await KV.set('ft:meld:' + it.id, '1', 30 * TAG, { nx: true })) !== true) return false;
  await notiz(it, 'Deine Nachricht wurde nicht zugestellt: Der Kunde hat innerhalb von 72 Stunden nicht auf die Anfrage reagiert. Vorschlag: per E-Mail oder SMS melden (wird nicht automatisch gesendet).');
  try {
    const Inbox = require('./inbox');
    const v = await Inbox.get(it.m, it.v);
    if (v) { v.teamUnread = true; v.teamStatus = 'neu'; v.updatedAt = Date.now(); await Inbox.save(it.m, v); }
  } catch (e) {}
  try {
    const Push = require('./push');
    if (Push.hasPush) await Push.sendToTeam({ title: 'Nachricht nicht zugestellt', body: 'Der Kunde hat 72 h nicht geantwortet. Per E-Mail oder SMS melden?', url: 'https://mitglieder.fit-inn-trier.de/team', data: { kind: 'freitext_verfallen' } });
  } catch (e) {}
  bump('verfallen');
  return true;
}

/** STOP o. ä.: alles Wartende für die Nummer verwerfen (kein Versand). */
async function verwerfen(phone, grund) {
  const p = Phone.canon(phone); const out = { verworfen: 0 };
  if (!p) return out;
  const q = await laden(p);
  for (const it of q.items) {
    out.verworfen++;
    await nachrichtSetzen(it, 'failed');
    await KV.set('ft:claim:' + it.id, 'verworfen', 7 * TAG, { nx: true });
    await notiz(it, 'Nachricht nicht zugestellt: Der Kunde hat sich per WhatsApp abgemeldet (STOP). Es wird nichts mehr gesendet.');
  }
  q.items = []; await speichern(p, q);
  if (out.verworfen) { bump('verworfen'); log({ ereignis: 'verworfen', grund: grund, n: out.verworfen }); }
  return out;
}

/** Zeitgeber (alle ~15 Min): abgelaufene Texte verfallen lassen + je Text eine Meldung. -> { nummern, verfallen } */
async function aufraeumen(now) {
  now = now || Date.now();
  const out = { nummern: 0, verfallen: 0 };
  if (!on()) return out;
  const faellig = await KV.zrangeByScore(IDX, '-inf', now, 200);
  for (const p of faellig) {
    out.nummern++;
    const q = await laden(p);
    const bleibt = [];
    for (const it of q.items) { if (it.exp <= now) { if (await verfallen(it)) out.verfallen++; } else bleibt.push(it); }
    q.items = bleibt; await speichern(p, q);
  }
  return out;
}

async function wartend(phone) { const p = Phone.canon(phone); return p ? (await laden(p)).items.length : 0; }

module.exports = { on, tuerSid, einreihen, zustellen, verwerfen, aufraeumen, wartend, istTuerKnopf, vornameOf, TUER_TEXT, TUER_TITEL, TUER_PAYLOAD, VERFALL_MS, MAX_WARTEND };
