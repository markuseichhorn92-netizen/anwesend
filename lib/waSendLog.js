'use strict';

/**
 * WhatsApp-Sendeprotokoll (A-0381): Nachrichten, die NICHT über das Postfach rausgingen
 * (Buchungsbestätigung/Erinnerung, Hunter, Handversand, Team-Chat-Antworten …), tragen
 * Lena-VPS-Dienste hier ein – dieselbe Gesprächsliste wie der Posteingang (A-0365), je Nummer ein Verlauf.
 *
 * Eintrag: { phone, text, sid, trigger, at?, status?, code?, name? }
 *  - trigger: bestaetigung | erinnerung | hunter | journey | lena | hand | team | team-chat | sonstige
 *    A-0424 zusätzlich: betreuung | begruessung | plan | empfehlung | bewertung (alle automatisch)
 *  - Doppelte werden erkannt: gleiche Twilio-SID (auch vom Postfach selbst via Receipts.track), oder gleicher Text
 *    im selben Gespräch ±5 min. Bei Doppelten wird nur der Zustellstatus nachgezogen.
 * Kein Team-Alarm, keine Mitglieder-Mitteilung, Team-Stati bleiben unverändert. Logs: nie Nummer/Text.
 */

const { redisPipeline, hasStore } = require('./store');
const Inbox = require('./inbox');
const Receipts = require('./receipts');

const TRIGGERS = ['bestaetigung', 'erinnerung', 'hunter', 'journey', 'lena', 'hand', 'team', 'team-chat', 'sonstige', 'betreuung', 'begruessung', 'plan', 'empfehlung', 'bewertung'];
const AUTO = { bestaetigung: 1, erinnerung: 1, hunter: 1, journey: 1, lena: 1, betreuung: 1, begruessung: 1, plan: 1, empfehlung: 1, bewertung: 1 };
const SLOG_TTL = 60 * 60 * 24 * 90;
const DUP_MS = 5 * 60 * 1000;
const slogKey = (sid) => 'wa:slog:' + String(sid);
const digitsOf = (p) => String(p == null ? '' : p).replace(/[^\d]/g, '');

function normStatus(s) {
  const t = String(s || '').toLowerCase();
  if (t === 'read') return 'read';
  if (t === 'delivered') return 'delivered';
  if (t === 'failed' || t === 'undelivered') return 'failed';
  if (t === 'sent' || t === 'queued' || t === 'accepted' || t === 'sending' || t === 'scheduled') return 'sent';
  return null;
}
const initialsOf = (n) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length ? ((p[0][0] || '') + (p.length > 1 ? (p[p.length - 1][0] || '') : '')).toUpperCase() : 'WA'; };

async function thread(memberId, phone, snapshot, name) {
  let list = [];
  try { list = await Inbox.list(memberId); } catch (e) {}
  const open = (list || []).find((v) => v.channel === 'whatsapp' && v.status !== 'abgeschlossen');
  if (open) return open;
  return Inbox.addVorgang(memberId, {
    type: 'whatsapp', channel: 'whatsapp', phone: phone, member: snapshot || undefined,
    subject: 'WhatsApp' + (name ? (' · ' + name) : ''),
    status: 'bearbeitung', teamStatus: 'wartet', teamUnread: false, notifyTeam: false,
  });
}

/** -> { ok, result: 'neu'|'bekannt'|'doppelt'|'ungueltig'|'fehler', status? } – wirft nie. */
async function record(e, cache) {
  cache = cache || {};
  try {
    if (!hasStore) return { ok: false, result: 'fehler' };
    const phone = digitsOf(e && e.phone);
    const text = String((e && e.text) || '').trim();
    const sid = String((e && e.sid) || '').trim();
    if (phone.length < 8 || phone.length > 15 || !text || !/^[A-Za-z0-9]{10,64}$/.test(sid)) return { ok: false, result: 'ungueltig' };
    const st = normStatus(e.status) || 'sent';
    const code = e.code ? String(e.code).replace(/[^0-9]/g, '').slice(0, 8) : '';

    // Schon bekannt (Postfach hat selbst gesendet und verfolgt es) oder schon protokolliert -> nur Status.
    let known = null;
    try { [known] = await redisPipeline([['GET', 'rcpt:' + sid]]); } catch (x) { known = null; }
    if (!known) { try { [known] = await redisPipeline([['GET', slogKey(sid)]]); } catch (x) { known = null; } }
    if (known) {
      if (e.status) await Receipts.applyStatus(sid, st === 'sent' ? 'sent' : st, { code });
      return { ok: true, result: 'bekannt', status: st };
    }

    // Wer? (gleiche Zuordnung wie eingehende Nachrichten -> derselbe Verlauf)
    if (!cache[phone]) {
      let who = null;
      try { who = await require('./waIdentity').resolve({ from: phone, name: e.name || '', provider: 'twilio' }); } catch (x) { who = null; }
      if (!who || !who.memberId) who = { memberId: 'wa' + phone, snapshot: { name: e.name || ('+' + phone), nr: null, initials: initialsOf(e.name), phone, lead: true } };
      cache[phone] = who;
    }
    const who = cache[phone];
    const v = await thread(who.memberId, phone, who.snapshot, who.snapshot && who.snapshot.name && !/^\+?\d/.test(who.snapshot.name) ? who.snapshot.name : '');
    if (!v) return { ok: false, result: 'fehler' };
    const at = Number(e.at) > 0 ? Number(e.at) : Date.now();

    // gleicher Text im selben Verlauf kurz davor/danach = vom Postfach selbst gesendet (ohne Verfolgung) -> nicht doppelt
    const dup = (v.messages || []).find((m) => m && m.from === 'team' && String(m.text || '').trim() === text && Math.abs((m.at || 0) - at) <= DUP_MS);
    // Sperre zuerst (wenn parallel zwei Läufe laufen, trägt nur einer ein)
    let got = null;
    try { [got] = await redisPipeline([['SET', slogKey(sid), '1', 'NX', 'EX', String(SLOG_TTL)]]); } catch (x) { got = null; }
    if (!got) return { ok: true, result: 'doppelt' };
    if (dup) {
      try { await Receipts.track(sid, { m: who.memberId, v: v.id, at: dup.at }); if (e.status) await Receipts.applyStatus(sid, st, { code }); } catch (x) {}
      return { ok: true, result: 'doppelt' };
    }

    const trigger = TRIGGERS.indexOf(e.trigger) >= 0 ? e.trigger : 'sonstige';
    const auto = !!AUTO[trigger];
    const saved = await Inbox.appendSend(who.memberId, v.id, {
      text, at, st, err: st === 'failed' ? code : '', sid, trigger, auto,
      slog: true, author: (auto || trigger === 'team-chat') ? 'Lena' : 'Team',
    });
    if (!saved) return { ok: false, result: 'fehler' };
    try { await Receipts.track(sid, { m: who.memberId, v: v.id, at: saved.at }); } catch (x) {}
    return { ok: true, result: 'neu', status: st };
  } catch (x) {
    return { ok: false, result: 'fehler' };
  }
}

/**
 * Rückweg: alles entfernen, was das Sendeprotokoll eingetragen hat (Nachrichten mit slog=true; Verläufe, die es selbst
 * angelegt hat und die danach leer sind, werden abgeschlossen). Sperren (wa:slog:) bleiben -> kein Wiedereintrag.
 * -> { nachrichten, verlaeufe }
 */
async function entfernen() {
  let n = 0, k = 0;
  const all = await Inbox.listAll({ limit: 1000 });
  for (const v of all) {
    if (v.channel !== 'whatsapp' || !Array.isArray(v.messages)) continue;
    const keep = v.messages.filter((m) => !(m && m.slog));
    if (keep.length === v.messages.length) continue;
    n += v.messages.length - keep.length;
    v.messages = keep;
    if (!keep.length) { v.status = 'abgeschlossen'; v.teamStatus = 'abgeschlossen'; v.teamUnread = false; k++; }
    await Inbox.save(v._memberId, v);
  }
  return { nachrichten: n, verlaeufe: k };
}

module.exports = { record, entfernen, normStatus, TRIGGERS };
