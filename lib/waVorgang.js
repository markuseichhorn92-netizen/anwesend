'use strict';

// Offener WhatsApp-Vorgang je (Pseudo-)Mitglied: finden oder anlegen. Gemeinsam für den Twilio-Webhook (Kunde schreibt)
// und api/team/wa-neu (A-0556: Team schreibt zuerst), damit die Antwort des Kunden im selben Gespräch landet.
// memberId ist die echte Magicline-ID ODER eine Pseudo-ID "wa<phone>" für Nicht-Mitglieder (Interessenten).

const Inbox = require('./inbox');

async function findOpen(memberId) {
  let list = [];
  try { list = await Inbox.list(memberId); } catch (e) {}
  return (list || []).find((v) => v.channel === 'whatsapp' && v.status !== 'abgeschlossen') || null;
}

// extra: z. B. { teamStatus, teamUnread } wenn das Team das Gespräch selbst beginnt.
function create(memberId, phone, name, snapshot, extra) {
  return Inbox.addVorgang(memberId, Object.assign({
    type: 'whatsapp', channel: 'whatsapp', phone: phone, member: snapshot || undefined,
    subject: 'WhatsApp' + (name ? (' · ' + name) : ''),
    systemText: 'WhatsApp-Konversation' + (name ? (' mit ' + name) : '') + ' gestartet.',
    // Nur das Gerüst – die Nachricht selbst folgt über Inbox.reply und löst dort den
    // Team-Push aus (wie beim Meta-Webhook). Sonst kam der Push doppelt.
    notifyTeam: false,
  }, extra || {}));
}

module.exports = { findOpen, create };
