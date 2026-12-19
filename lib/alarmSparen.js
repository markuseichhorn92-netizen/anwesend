'use strict';
// A-0497 (Markus 19.12.2026, Knopf „Weniger Übergaben umsetzen“): weniger Team-Alarme, ohne echte Fälle zu verzögern.
// Schalter WA_ALARM_SPAREN=1 (Standard 0 = alter Weg, jede Übergabe sofort per Push + Mail).
//   sofort : heikel / Gesundheit / Beschwerde / Geld / Recht / Schaden, Plan-Freigabe fürs Trainerteam, Über-Lena „Team übernimmt“
//   still  : reine Info (z. B. „Neuer Lena-Plan zum Nachsehen“) → nur Notiz im Vorgang, kein Push, keine Mail
//   sammel : Info-Fälle (Wunsch ans Team, Technik hakt nach 2 Nachversuchen, Über-Lena-Stopp, Zuordnung …) → Vorgang bleibt im
//            Postfach sichtbar, Eintrag in der Tagesliste, EINE Zusammenfassung (Mail + 1 Push) um 17:30 (scripts/alarm-sammel.js)
//   keiner : Markus' eigene Test-Nachrichten (WA_ALARM_TESTNUMMERN) lösen nichts aus
// Der Vorgang selbst bleibt immer erhalten (escalation, Notiz); nur Push/Mail werden gespart.

const KEY = 'sa:';           // sa:<Tag> = Liste der Sammel-Einträge
const TTL = 3 * 86400;
const CAP = 200;

function on() { return String(process.env.WA_ALARM_SPAREN || '0') === '1'; }

function berlinTag(d) { return new Date(d || Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }
function digits(s) { return String(s || '').replace(/\D+/g, ''); }

/** Markus' eigene Test-Nummern (Komma-Liste, letzte 9 Ziffern zählen). */
function istTest(v) {
  const liste = String(process.env.WA_ALARM_TESTNUMMERN || '').split(',').map(digits).filter((x) => x.length >= 7);
  if (!liste.length || !v) return false;
  const tel = digits(v.phone || (v.member && v.member.phone) || '');
  if (tel.length < 7) return false;
  return liste.some((n) => tel.slice(-9) === n.slice(-9));
}

// Wörter, die einen Fall zum echten Fall machen (Gesundheit, Beschwerde mit Schaden, Geld, Recht).
const ECHT = /beschwer|verletz|schmerz|krank|gesundheit|arzt|notfall|unfall|gestürzt|schaden|kaputt|erstatt|geld ?zurück|rückerstattung|abgebucht|rechnung|iban|lastschrift|kündig|vertrag|anwalt|rechts|klage|datenschutz|diskriminier|belästig|betrug|storno/i;

/**
 * grund: { code, notiz, text } (text = Nachricht des Mitglieds, optional)
 * → 'sofort' | 'still' | 'sammel' | 'keiner'
 */
function klasse(grund, v) {
  const g = typeof grund === 'string' ? { code: grund } : (grund || {});
  if (!on()) return 'sofort';
  if (istTest(v)) return 'keiner';
  const code = String(g.code || 'mensch');
  const notiz = String(g.notiz || '');
  const alles = notiz + ' ' + String(g.text || '');
  if (code === 'heikel') return 'sofort';
  if (code === 'plan') {
    if (/beschwerde|verletz|schmerz|krank/i.test(alles)) return 'sofort';   // Gesundheit bleibt sofort
    if (/zum nachsehen/i.test(notiz)) return 'still';   // reine Info an das Team („Neuer Lena-Plan zum Nachsehen“)
    return 'sofort';   // Plan-Vorschlag freigeben / Trainingsplan eintragen: hier wartet ein Mitglied auf den Trainer
  }
  if (code === 'ueberlena') return /übernimmt|uebernimmt/i.test(notiz) ? 'sofort' : 'sammel';   // Stopp: Mitglied hat Ersatzantwort, Team nur Info
  if (ECHT.test(alles)) return 'sofort';
  return 'sammel';   // mensch, unsicher, zuordnung, neu_kontakt, fehler …
}

/** Eintrag für die Tages-Sammelmeldung merken (nie Fehler nach außen). */
async function merke(memberId, v, grund, member) {
  try {
    const KV = require('./finn/kv');
    const g = typeof grund === 'string' ? { code: grund } : (grund || {});
    const m = member || (v && v.member) || {};
    const name = ((m.name || ((m.firstName || '') + ' ' + (m.lastName || ''))) + '').trim() || 'Mitglied';
    const e = {
      at: Date.now(), tag: berlinTag(), code: String(g.code || 'mensch'), notiz: String(g.notiz || '').slice(0, 140),
      memberId: String(memberId), vorgangId: v && v.id != null ? String(v.id) : null,
      wer: name + (m.customerNumber ? (' (' + m.customerNumber + ')') : ''),
      kanal: (v && v.channel) || 'whatsapp', betreff: String((v && v.subject) || '').slice(0, 80),
    };
    await KV.lpush(KEY + e.tag, e, CAP, TTL);
    return e;
  } catch (err) { return null; }
}

const LABEL = {
  mensch: 'Wunsch ans Team / Rückmeldung', unsicher: 'Technik hakte, Lena konnte nicht sicher antworten', ueberlena: 'Prüfung hat eine Antwort gestoppt (Kunde hat Ersatzantwort)',
  zuordnung: 'Nummer nicht eindeutig zugeordnet', neu_kontakt: 'Neuer Kontakt', fehler: 'Fehler', heikel: 'Heikles Thema', plan: 'Trainingsplan',
};

/** Text der Tages-Sammelmeldung. */
function text(eintraege, tag) {
  const L = (eintraege || []).slice().sort((a, b) => a.at - b.at);
  const zeit = (t) => new Date(t).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const zeilen = L.map((e) => '• ' + zeit(e.at) + ' · ' + e.wer + ' · ' + (LABEL[e.code] || e.code) + (e.notiz ? (' – ' + e.notiz) : '') + (e.vorgangId ? (' · Vorgang ' + e.vorgangId) : ''));
  return 'Tageszusammenfassung WhatsApp-Lena (' + tag + '): ' + L.length + ' Fall' + (L.length === 1 ? '' : 'e') + ', die kein Sofort-Alarm waren.\n'
    + 'Alles steht auch im Team-Postfach (Übergabe sichtbar, Lena bleibt im Gespräch). Echte Fälle (Gesundheit, Beschwerde, Geld, Recht) kommen weiterhin sofort.\n\n'
    + zeilen.join('\n');
}

/** Tages-Sammelmeldung senden (Mail + 1 Push). Leer → nichts. → { n, gesendet } */
async function senden(tag, opts) {
  opts = opts || {};
  tag = tag || berlinTag();
  const KV = require('./finn/kv');
  const L = (await KV.lrangeJSON(KEY + tag, 0, -1)) || [];
  if (!L.length) return { n: 0, gesendet: false };
  const t = text(L, tag);
  if (opts.trocken) return { n: L.length, gesendet: false, text: t };
  let ok = false;
  try { const Mail = require('./mail'); const r = await Mail.sendMail('📋 WhatsApp-Lena: Tageszusammenfassung (' + L.length + ')', t); ok = !(r && r.ok === false); } catch (e) {}
  try {
    const Push = require('./push');
    if (Push.hasPush) await Push.sendToTeam({ title: 'WhatsApp-Lena · Tageszusammenfassung', body: L.length + ' Fall' + (L.length === 1 ? '' : 'e') + ' ohne Sofort-Alarm – Details per Mail', url: 'https://mitglieder.fit-inn-trier.de/team', data: { kind: 'sammel' } });
  } catch (e) {}
  if (ok) { try { await KV.del(KEY + tag); } catch (e) {} }
  return { n: L.length, gesendet: ok };
}

module.exports = { on, klasse, istTest, merke, text, senden, berlinTag, ECHT, KEY };
