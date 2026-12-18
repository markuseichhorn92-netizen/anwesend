'use strict';

/**
 * Ein Lena für alle Chats (A-0446) · Kanal-Kontext.
 * -----------------------------------------------------------------------------
 * WhatsApp-Lena (lib/waAssistant + waAgent + finn) ist der EINE Lena-Kern. Website-, Portal- und später weitere Chats
 * rufen denselben Kern auf – nur die Oberfläche ist eine andere. Damit dabei NIE etwas per WhatsApp, Mail oder Push
 * an das Mitglied hinausgeht, läuft jeder Web-Aufruf in einem eigenen Kanal-Kontext (AsyncLocalStorage):
 *
 *   Kanal.lauf({ kanal: 'web' }, fn)   führt fn aus; alles, was der Kern „senden" würde, landet in ctx.ausgabe
 *   Kanal.web()                        true innerhalb eines Web-Laufs (Sende-Wege fragen das ab)
 *   Kanal.sammle(eintrag)              { text, optionen? } an die Antwort des Laufs hängen
 *
 * Abgefangen werden: lib/studioReply.applyOwnerReply (Antwortweg von ownerReply/ownerChoice), alle Sende-Funktionen
 * aus lib/whatsapp.js (Sicherheitsnetz) und Mails an Mitglieder (lib/mail.js, Team-Mails bleiben).
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();
const KANAELE = ['web', 'portal'];

function aktuell() { return als.getStore() || null; }
function web() { const c = aktuell(); return !!(c && KANAELE.indexOf(c.kanal) >= 0); }
function name() { const c = aktuell(); return c ? c.kanal : 'whatsapp'; }

function sammle(e) {
  const c = aktuell();
  if (!c) return false;
  const text = String((e && e.text) || '').trim();
  const optionen = Array.isArray(e && e.optionen) ? e.optionen
    .filter(function (o) { return o && String(o.title || '').trim(); })
    .slice(0, 10)
    .map(function (o) { return { id: String(o.id || '').slice(0, 80), title: String(o.title).trim().slice(0, 60) }; }) : [];
  if (!text && !optionen.length) return false;
  c.ausgabe.push(optionen.length ? { text: text, optionen: optionen } : { text: text });
  return true;
}

// ctx: { kanal: 'web'|'portal', ... } – ausgabe wird hier angelegt.
async function lauf(ctx, fn) {
  const c = Object.assign({}, ctx || {}, { ausgabe: [], blockiert: 0 });
  if (KANAELE.indexOf(c.kanal) < 0) throw new Error('kanal_unbekannt');
  await als.run(c, fn);
  return c;
}

// Zählt, was ein Sende-Weg im Web-Lauf NICHT nach außen geschickt hat (für Tests/Protokoll).
function blockiert() { const c = aktuell(); if (c) c.blockiert++; }

module.exports = { lauf, web, name, sammle, aktuell, blockiert, KANAELE };
