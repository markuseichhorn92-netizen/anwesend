'use strict';

/**
 * Aufbereitung von Vorgängen fürs Team-Backend (Mapping + Member-Snapshot).
 * Hält die API-Endpunkte schlank; Label-/Farb-Logik liegt im Frontend
 * (team-backend.html), hier nur die Datenform.
 */

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '–';
  const a = parts[0][0] || '';
  const b = parts.length > 1 ? (parts[parts.length - 1][0] || '') : '';
  return (a + b).toUpperCase();
}

// Aus einem Magicline-Kunden (getMember) einen schlanken Snapshot bauen.
function snapshotFromMember(m) {
  if (!m) return null;
  const name = ((m.firstName || '') + ' ' + (m.lastName || '')).trim();
  return {
    name: name || 'Mitglied',
    nr: m.customerNumber || null,
    initials: initials(name || 'Mitglied'),
    email: m.email || null,
    phone: m.phonePrivate || m.phoneMobile || m.phoneBusiness || null,
  };
}

// Anzeige-Member für einen Vorgang (Snapshot oder Fallback).
function memberOf(v) {
  if (v.member && v.member.name) return v.member;
  const phone = v.phone ? ('+' + String(v.phone).replace(/[^\d]/g, '')) : null;
  const name = phone || ('Mitglied ' + (v._memberId || ''));
  return { name, nr: null, initials: phone ? initials('') : 'M', email: null, phone: v.phone || null };
}

// Medien-Metadaten ohne URL: nur Art + Index (Abruf über /api/team/wa-media).
function mediaOf(m) {
  return ((m && m.media) || []).map((x, i) => ({ type: x.type, kind: x.type, mime: x.ct || null, i: i }));
}
// A-0424: offene Eskalation (Grund + Zeit) – null, wenn keine.
function escalationView(v) { const e = v && v.escalation; return e && e.at ? { code: e.code || 'neue_nachricht', notiz: e.notiz || null, at: e.at } : null; }
// A-0424: letzte automatisch gesendete Nachrichten (für „Läuft automatisch“), ohne Medien, kurz.
const AUTO_RECENT = 12;
function autoRecentOf(v, now) {
  const seit = (now || Date.now()) - 14 * 864e5;
  const out = [];
  const msgs = v.messages || [];
  for (let i = msgs.length - 1; i >= 0 && out.length < AUTO_RECENT; i--) {
    const m = msgs[i];
    if (!m || !m.auto || (m.at || 0) < seit) continue;
    out.push({ at: m.at || 0, trigger: m.trigger || null, st: m.st || null, err: m.err || null, text: String(m.text || '').slice(0, 160) });
  }
  return out;
}
// A-0424: seit wann wartet das Mitglied (älteste Mitglieds-Nachricht nach der letzten Team-/Lena-Antwort).
function waitingSinceOf(v) {
  const msgs = v.messages || []; let t = null;
  for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (!m) continue; if (m.from === 'member') t = m.at || t; else if (m.from === 'team') break; }
  return t;
}
function lastOutStatusOf(v) {
  const msgs = v.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (m && m.from === 'team') return m.st || null; }
  return null;
}
function takeoverOf(v) { return (v && v.takeover && v.takeover.by) ? { by: v.takeover.by, at: v.takeover.at || 0 } : null; }
// Fenster-Status (nur WhatsApp). Aufrufer reicht lastInbound (ms|null) mit; until = lastInbound + OPEN_MS.
function windowOf(lastInbound, now) {
  const W = require('./journeys/window');
  if (!lastInbound) return { state: 'unknown', until: null };
  const until = lastInbound + W.OPEN_MS;
  return { state: until > (now || Date.now()) ? 'open' : 'closed', until: until };
}
async function windowFor(v) {
  if (!v || v.channel !== 'whatsapp') return null;
  const ph = v.phone || (v.member && v.member.phone) || null;
  let t = null; try { t = ph ? await require('./journeys/window').lastInbound(ph) : null; } catch (e) {}
  return windowOf(t);
}

// Listeneintrag (leichtgewichtig, für die Konversationsliste).
function listItem(v) {
  const msgs = v.messages || [];
  const last = msgs[msgs.length - 1] || {};
  return {
    key: (v._memberId || '') + ':' + v.id,
    memberId: v._memberId || null,
    id: v.id,
    type: v.type || 'allgemein',
    subject: v.subject || 'Vorgang',
    ref: v.ref || '',
    channel: v.channel || 'portal',
    teamStatus: v.teamStatus || 'neu',
    priority: v.priority || 'mittel',
    assignee: v.assignee || null,
    teamUnread: !!v.teamUnread,
    updatedAt: v.updatedAt || 0,
    createdAt: v.createdAt || 0,
    member: memberOf(v),
    lastText: String(last.text || '').slice(0, 180),
    lastFrom: last.from || 'system',
    lastAuto: !!last.auto, lastTrigger: last.trigger || null,
    msgCount: msgs.length,
    takeover: takeoverOf(v),
    escalation: escalationView(v), waitingSince: waitingSinceOf(v), lastSt: lastOutStatusOf(v), autoRecent: autoRecentOf(v),   // A-0424
  };
}

// Voller Vorgang (für die Thread-Ansicht inkl. Nachrichten + Notizen).
function fullConversation(v, memberId, win) {
  return {
    key: (memberId != null ? memberId : v._memberId || '') + ':' + v.id,
    memberId: memberId != null ? String(memberId) : (v._memberId || null),
    id: v.id,
    type: v.type || 'allgemein',
    subject: v.subject || 'Vorgang',
    ref: v.ref || '',
    channel: v.channel || 'portal',
    teamStatus: v.teamStatus || 'neu',
    priority: v.priority || 'mittel',
    assignee: v.assignee || null,
    teamUnread: !!v.teamUnread,
    createdAt: v.createdAt || 0,
    updatedAt: v.updatedAt || 0,
    takeover: takeoverOf(v),
    escalation: escalationView(v), waitingSince: waitingSinceOf(v),   // A-0424
    window: win || null,
    member: memberOf(v),
    messages: (v.messages || []).map((m) => ({
      from: m.from, text: m.voice && m.text ? '🎤 abgeschrieben: ' + m.text : m.text, voice: !!m.voice, at: m.at || 0,
      author: m.author || null, mensch: !!m.mensch, needsAction: !!m.needsAction,
      st: m.st || null, ch: m.ch || null,   // Zustell-/Lesestatus + Kanal (nur Team-Nachrichten)
      auto: !!m.auto, trigger: m.trigger || null, err: m.err || null,   // A-0381: automatisch gesendet, Auslöser, Fehlercode
      media: mediaOf(m),
    })),
    notes: (v.notes || []).map((n) => ({ author: n.author || 'Team', text: n.text, at: n.at || 0 })),
  };
}

module.exports = { escalationView, autoRecentOf, waitingSinceOf, lastOutStatusOf, windowOf, windowFor, takeoverOf, initials, snapshotFromMember, memberOf, listItem, fullConversation };
