'use strict';

/**
 * A-0556 „Neue Nachricht“ aus der Lena-App: Nummer eingeben, Text schreiben, absenden (Markus 22.12.2026).
 * -----------------------------------------------------------------------------
 * Nutzt denselben strikten Sendeweg wie eine Antwort (lib/studioReply, strict): Fenster offen → Text direkt;
 * zu/nie geschrieben → Türöffner + Warteschlange (A-0553). Alle Prüfungen laufen VOR dem Anlegen eines Vorgangs.
 *
 * Schutz: Schalter WA_NEUE_NACHRICHT=1 (Standard aus). STOP/Sperrliste und „kein WhatsApp“ gelten auch bei offenem Fenster.
 * Doppelversand: Einmal-Sperre je client_id (24 h) und je Nummer+Text (2 Min). Keine Nummern oder Texte im Log.
 * Ob eine nie angeschriebene Nummer WhatsApp hat, weiß vorher niemand – Twilio meldet es erst nach dem Türöffner (63024).
 */

const crypto = require('crypto');
const KV = require('./finn/kv');
const Phone = require('./phone');

const TAG = 86400;
const MAX_TEXT = 4000;

function on() { return process.env.WA_NEUE_NACHRICHT === '1'; }
function log(o) { try { console.log('[wa-neu]', JSON.stringify(o)); } catch (e) {} }

/** Eingetippte Nummer → E.164-Ziffern (49176…) oder ''. Strenger als Phone.canon: Tippfehler nicht still deuten. */
function nummer(eingabe) {
  let s = String(eingabe == null ? '' : eingabe).normalize('NFKC').replace(/[​-‏‪-‮⁠-⁩﻿]/g, '').trim();
  if (!/^\+?[\d\s()\/.\-–]+$/.test(s)) return '';
  const international = /^(\+|00)/.test(s);
  s = s.replace(/\(0\)/, '');                                  // +49 (0)176 …
  let d = s.replace(/\D/g, '');
  if (d.indexOf('00') === 0) d = d.slice(2);
  else if (!international && d[0] === '0') d = '49' + d.slice(1);
  else if (!international && /^1[5-7]\d{8,9}$/.test(d)) d = '49' + d;   // 176… ohne führende 0
  else if (!international && d.indexOf('49') !== 0) return '';  // ohne Vorwahl nicht raten
  if (d.indexOf('490') === 0) d = '49' + d.slice(3);           // +49 0176 …
  if (d[0] === '0') return '';
  if (/^491[5-7]/.test(d)) return d.length >= 12 && d.length <= 13 ? d : '';
  return d.length >= 9 && d.length <= 15 ? d : '';
}

/** Deutsche Nummer, die keine Mobilnummer ist – erlaubt (WhatsApp Business geht auch auf Festnetz), aber ein Hinweis wert. */
function festnetz(p) { return /^49/.test(p) && !/^491[5-7]/.test(p); }

function nameOk(n) {
  const s = String(n == null ? '' : n).replace(/[\u0000-\u001F\u007F{}<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, 60).join('');
}
const nurNummer = (n) => !n || /^\+?\d+$/.test(String(n));

// Gemeinsamer lesender Teil: wer ist das, ist das Fenster offen, spricht etwas dagegen?
async function lage(p, name) {
  // Sperrliste zuerst; Speicherfehler → im Zweifel nicht senden.
  let stop = true; try { stop = await require('./journeys/consent').suppressed(p); } catch (e) { return { grund: 'speicher' }; }
  const who = await require('./waIdentity').resolve({ from: p, name: name || '' });
  const snapshot = Object.assign({}, who.snapshot || {});
  if (nurNummer(snapshot.name) && name) snapshot.name = name;
  const W = require('./journeys/window');
  const last = await W.lastInbound(p);
  const offen = (await W.state(p)) === 'open';
  let grund = null;
  if (stop) grund = 'stop';
  else if (await require('./keinWhatsapp').istVermerkt(p)) grund = 'kein_whatsapp';
  else if (!require('./whatsapp').hasWhatsApp) grund = 'no_whatsapp';
  else if (!offen) grund = await require('./waFreitext').hindernis(p);
  return { who, snapshot, offen, bis: offen && last ? last + W.OPEN_MS : null, grund };
}

/** Nur nachsehen (Vorschau im Blatt „Neue Nachricht“). Sendet und speichert nichts. */
async function pruefen(o) {
  if (!on()) return { ok: false, error: 'aus' };
  const p = nummer(o && o.phone);
  if (!p) return { ok: false, error: 'nummer' };
  const l = await lage(p, nameOk(o.name));
  if (l.grund === 'speicher') return { ok: false, error: 'speicher' };
  const v = await require('./waVorgang').findOpen(l.who.memberId);
  return {
    ok: true, nummer: '+' + p, name: nurNummer(l.snapshot.name) ? null : l.snapshot.name,
    mitglied: !l.who.isLead && l.who.via !== 'choose', gespraech: !!v,
    fenster: l.offen ? 'offen' : 'zu', fenster_bis: l.bis, festnetz: festnetz(p), hindernis: l.grund,
  };
}

/**
 * Senden. o: { phone, name, text, clientId, author }
 * -> { ok:true, memberId, id, mode:'direkt'|'warteschlange', doppelt? } | { ok:false, error }
 *    error: aus | nummer | empty | zu_lang | client_id | in_arbeit | doppelt | speicher | andere_person | send_failed
 *           | Gründe aus lib/waFreitext (stop, kein_whatsapp, zu_viele, tuer_kuerzlich, tuer_failed, keine_vorlage, …)
 */
async function senden(o) {
  o = o || {};
  if (!on()) return { ok: false, error: 'aus' };
  const p = nummer(o.phone);
  if (!p) return { ok: false, error: 'nummer' };
  const text = String(o.text == null ? '' : o.text).trim();
  if (!text) return { ok: false, error: 'empty' };
  if (text.length > MAX_TEXT) return { ok: false, error: 'zu_lang' };
  const cid = String(o.clientId || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(cid)) return { ok: false, error: 'client_id' };

  const kCid = 'wn:c:' + cid;
  const kText = 'wn:t:' + crypto.createHash('sha256').update(p + '\n' + text).digest('hex').slice(0, 32);
  const frei = await KV.set(kCid, { laeuft: 1 }, TAG, { nx: true });
  if (frei === false) {
    const alt = await KV.getJSON(kCid);
    return alt && alt.id ? { ok: true, doppelt: true, memberId: alt.m, id: alt.id, mode: alt.mode } : { ok: false, error: 'in_arbeit' };
  }
  if (frei !== true) return { ok: false, error: 'speicher' };
  if ((await KV.set(kText, '1', 120, { nx: true })) !== true) { await KV.del(kCid); return { ok: false, error: 'doppelt' }; }

  let r;
  try { r = await ausfuehren(p, nameOk(o.name), text, o.author || 'Team'); }
  // Unbekannter Ausgang (Ausnahme mitten im Senden): Sperren bewusst stehen lassen – lieber einmal zu wenig als doppelt.
  catch (e) { log({ ereignis: 'ausnahme', name: String(e && e.name) }); return { ok: false, error: 'send_failed' }; }
  if (r.ok) await KV.set(kCid, { m: r.memberId, id: r.id, mode: r.mode }, TAG);
  else { await KV.del(kCid); await KV.del(kText); }
  log({ ereignis: r.ok ? 'gesendet' : 'abgelehnt', mode: r.mode, grund: r.error });
  return r;
}

async function ausfuehren(p, name, text, author) {
  const l = await lage(p, name);
  if (l.grund) return { ok: false, error: l.grund };
  const Inbox = require('./inbox');
  const Vorgang = require('./waVorgang');
  const m = l.who.memberId;
  let v = await Vorgang.findOpen(m);
  const neu = !v;
  const vorher = (v && v.takeover) || null;
  if (vorher && vorher.by && vorher.by !== author) return { ok: false, error: 'andere_person', memberId: m, id: v.id };
  if (neu) {
    v = await Vorgang.create(m, p, nurNummer(l.snapshot.name) ? '' : l.snapshot.name, l.snapshot, { teamStatus: 'bearbeitung', teamUnread: false });
    if (!v) return { ok: false, error: 'speicher' };
  }
  // Wer von sich aus schreibt, führt das Gespräch: Lena schweigt, bis „Zurück an Lena“ gedrückt wird.
  if (!(vorher && vorher.by)) await Inbox.setTakeover(m, v.id, author);
  const r = await require('./studioReply').applyOwnerReply(m, v.id, text, { channel: 'whatsapp', author: author, strict: true });
  if (r && r.ok) return { ok: true, memberId: m, id: v.id, mode: r.mode === 'warteschlange' ? 'warteschlange' : 'direkt', vorgang: r.vorgang };
  // Nichts rausgegangen: Zustand wie vorher, kein leeres Gespräch im Posteingang. Escalation bleibt unberührt (deshalb nicht clearTakeover).
  const jetzt = await Inbox.get(m, v.id);
  if (jetzt && !(vorher && vorher.by)) { jetzt.takeover = null; await Inbox.save(m, jetzt); }
  if (neu) await Inbox.resolve(m, v.id);
  return { ok: false, error: (r && (r.grund || r.error)) || 'send_failed' };
}

module.exports = { on, nummer, festnetz, pruefen, senden, MAX_TEXT };
