'use strict';
/**
 * A-0671 Termin-Auskunft für Trainer per WhatsApp: „Wer hat am 30.12. um 15 Uhr einen Termin?“ / „Termin 30.12 15 Uhr“.
 *
 * Nur lesen, nur für Nummern aus der Trainer-Liste (Hash-Vergleich wie trainerLink), nie für Kunden/Unbekannte.
 * Antwort ist fester Text ohne Sprachmodell: Uhrzeit · Art (Probetraining / Beratung & Trainer / Stoffwechsel / Sonstiges) · Name (Kurzform aus Magicline).
 * Keine Telefonnummer, E-Mail, Adresse, Gesundheitsdaten. Antwort wird nicht gespeichert, Protokoll nur „Trainer · Datum · Anzahl“.
 *
 * Abgrenzung zum Fragebogen-Link (trainerLink): Sobald der Text „Fragebogen/Anamnese/Bogen/Link/Vorab“ enthält, bleibt es beim Link-Weg.
 * Greift nur bei ausdrücklichem Datum (30.12., 30. Dezember, übermorgen, Montag) oder bei einer Wer/Welche-Frage mit Tag. „Termin heute 14 Uhr“ bleibt Link-Weg.
 * Schalter: WA_TRAINER_TERMINE=1 (Standard AUS).
 */
const TL = require('./trainerLink');

const TZ = 'Europe/Berlin';
const MAX_ZEILEN = 12;
const MAX_TAGE_ZURUECK = 14, MAX_TAGE_VORAUS = 120;
const LINK_WORT = /(fragebogen|anamnese|\bbogen\b|gesundheit|vorab|\blink\b)/;
const ABSICHT = /(termin|\bwer\b|wann|welche|belegt|\bfrei\b|probetraining|beratung|trainer|steht|kommt|geplant|anstehen|\bhat\b)/;
const FRAGE = /(\bwer\b|welche)/;
const MONATE = { januar: 1, jan: 1, februar: 2, feb: 2, maerz: 3, mrz: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6, juli: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };
const WOCHE = { montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonntag: 0 };
const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function an() { return process.env.WA_TRAINER_TERMINE === '1'; }
function log(o) { try { console.log('[termin-auskunft] ' + JSON.stringify(o)); } catch (e) {} }

const pad = (n) => (n < 10 ? '0' : '') + n;
const tagMs = (tag) => { const [y, m, d] = tag.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const tagDiff = (a, b) => Math.round((tagMs(a) - tagMs(b)) / 86400000);
const tagPlus = (tag, n) => new Date(tagMs(tag) + n * 86400000).toISOString().slice(0, 10);
const gueltigesDatum = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const iso = (y, m, d) => y + '-' + pad(m) + '-' + pad(d);
const wochentagVon = (tag) => new Date(tagMs(tag)).getUTCDay();
const uhr = (ms) => new Date(ms).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const stdMin = (ms) => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms)); return [Number(p.find((x) => x.type === 'hour').value) % 24, Number(p.find((x) => x.type === 'minute').value)]; };
const tagAnzeige = (tag) => WT[wochentagVon(tag)] + ' ' + tag.slice(8, 10) + '.' + tag.slice(5, 7) + '.' + tag.slice(0, 4);

/**
 * Datum + Uhrzeit aus dem Text. → { tag:'YYYY-MM-DD'|null, ausdruecklich:boolean, zeiten:[[h,m|null]], n }
 * ausdruecklich = Datum steht im Text (nicht nur „heute/morgen“).
 */
function lesen(text, jetzt) {
  const n = TL._intern.norm(text);
  const heute = TL._intern.berlinTag(jetzt);
  const jahr = Number(heute.slice(0, 4));
  let rest = n, tag = null, ausdruecklich = false;
  // 30.12. / 30.12.2026 / 30.12.26 – nicht „15.30 Uhr“ (Uhrzeit) und nicht „9.15“ (Monat > 12)
  const m = /(?:^|\s)(\d{1,2})\.(\d{1,2})\.?(?:(\d{4}|\d{2}))?(?=\s|$)(?!\s*uhr)/.exec(rest);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
    let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : jahr;
    if (!m[3] && gueltigesDatum(y, +m[2], +m[1]) && tagDiff(iso(y, +m[2], +m[1]), heute) < -MAX_TAGE_ZURUECK) y += 1;   // 03.01. im Dezember = nächstes Jahr
    if (gueltigesDatum(y, +m[2], +m[1])) { tag = iso(y, +m[2], +m[1]); ausdruecklich = true; rest = rest.replace(m[0], ' '); }
  }
  if (!tag) {
    const rm = /(?:^|\s)(\d{1,2})\.?\s+([a-z]{3,9})\.?(?:\s+(\d{4}))?(?=\s|$)/.exec(rest);
    if (rm && MONATE[rm[2]] && +rm[1] >= 1 && +rm[1] <= 31) {
      let y = rm[3] ? +rm[3] : jahr;
      if (!rm[3] && gueltigesDatum(y, MONATE[rm[2]], +rm[1]) && tagDiff(iso(y, MONATE[rm[2]], +rm[1]), heute) < -MAX_TAGE_ZURUECK) y += 1;
      if (gueltigesDatum(y, MONATE[rm[2]], +rm[1])) { tag = iso(y, MONATE[rm[2]], +rm[1]); ausdruecklich = true; rest = rest.replace(rm[0], ' '); }
    }
  }
  if (!tag && /(^|\s)uebermorgen(\s|$)/.test(rest)) { tag = tagPlus(heute, 2); ausdruecklich = true; }
  if (!tag) {
    const wm = /(?:^|\s)(?:am\s+)?(naechsten\s+|kommenden\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)(?=\s|$)/.exec(rest);
    // A-0691: „nächsten Donnerstag“ an einem Donnerstag meint die nächste Woche, nicht heute
    if (wm) { const diff = (WOCHE[wm[2]] - wochentagVon(heute) + 7) % 7; tag = tagPlus(heute, diff === 0 && wm[1] ? 7 : diff); ausdruecklich = true; }
  }
  if (!tag) {
    if (/(^|\s)morgen(\s|$)/.test(rest)) tag = tagPlus(heute, 1);
    else if (/(^|\s)heute(\s|$)/.test(rest)) tag = heute;
  }
  return { tag, ausdruecklich, zeiten: TL._intern.zeitenAus(rest), n };
}

/** Art-Gruppe aus dem Titel. */
function art(titel) {
  const t = String(titel || '').toLowerCase();
  if (/stoffwechsel/.test(t)) return { k: 'stoffwechsel', label: 'Stoffwechsel' };
  if (/probetraining/.test(t)) return { k: 'probe', label: /ohne trainer/.test(t) ? 'Probetraining (ohne Trainer)' : 'Probetraining' };
  if (/(beratung|trainingsplanung|einf[üu]hrung|einweisung|personal ?training|check-?up|inbody|besprechung)/.test(t)) return { k: 'beratung', label: String(titel).trim().slice(0, 40) };
  return { k: 'sonst', label: String(titel || 'Termin').trim().slice(0, 40) };
}

async function laden(tag) {
  const MlEvents = require('./mlEvents'); const B = require('./mlBooking');
  if (!MlEvents.hasStore) throw Object.assign(new Error('kein_speicher'), { code: 'kein_speicher' });
  let liste = await MlEvents.listAppointmentsSpan(tag, 1);
  const offen = liste.filter((a) => !a.detailAt || !Array.isArray(a.instructorIds) || !a.memberName).slice(0, 25);
  if (offen.length) { try { const neu = await B.enrichMany(offen, 25, 4); liste = liste.map((a) => neu.get(String(a.bookingId)) || a); } catch (e) {} }
  return liste.filter((a) => !B.isCancelled(a)).map((a) => ({ bid: String(a.bookingId), titel: a.title || '', start: TL.studioMs(a.start), end: TL.studioMs(a.end),
    name: String(a.memberName || '').trim(), instructorIds: Array.isArray(a.instructorIds) ? a.instructorIds.map(String) : [] }))
    .filter((t) => Number.isFinite(t.start) && TL._intern.berlinTag(t.start) === tag).sort((a, b) => a.start - b.start);
}
/** Mit einer Wiederholung: ein kurzer Aussetzer (z. B. Neustart der Zentrale) darf nicht gleich „Kalender nicht erreichbar“ heißen. */
async function ladenSicher(tag, jetzt, deps) {
  const f = (deps && deps.termine) || laden;
  try { return await f(tag, jetzt); } catch (e) {
    await new Promise((r) => setTimeout(r, deps && deps.wartenMs != null ? deps.wartenMs : 700));
    return await f(tag, jetzt);
  }
}

function zeile(t, trainerNamen) {
  const a = art(t.titel);
  const tr = (t.instructorIds || []).map((i) => trainerNamen[i]).filter(Boolean);
  return '• ' + uhr(t.start) + ' · ' + a.label + (t.name ? ' · ' + t.name : '') + (tr.length ? ' · bei ' + tr.join(', ') : '');
}
function gruppenText(liste) {
  const z = { probe: 0, beratung: 0, stoffwechsel: 0, sonst: 0 }; liste.forEach((t) => { z[art(t.titel).k]++; });
  const teile = [];
  if (z.probe) teile.push(z.probe + ' Probetraining' + (z.probe > 1 ? 's' : ''));
  if (z.beratung) teile.push(z.beratung + ' Beratung/Trainer');
  if (z.stoffwechsel) teile.push(z.stoffwechsel + ' Stoffwechsel');
  if (z.sonst) teile.push(z.sonst + ' andere');
  return teile.join(', ');
}

/** Soll diese Nachricht hier behandelt werden? → gelesene Angaben | null */
function betrifft(text, jetzt) {
  const r = lesen(text, jetzt);
  if (LINK_WORT.test(r.n) || !ABSICHT.test(r.n) || !r.tag) return null;
  if (!r.ausdruecklich && !FRAGE.test(r.n)) return null;   // „Termin heute 14 Uhr“ bleibt Fragebogen-Link
  return r;
}

/**
 * Eingehende WhatsApp-Nachricht prüfen. → { handled:false } | { handled:true, grund }
 * deps (nur Tests): termine(tag, jetzt), senden(to, text), jetzt, wartenMs
 */
async function turn(msg, deps) {
  deps = deps || {};
  if (!an()) return { handled: false };
  const trainer = TL.trainerAus(msg && msg.from);
  if (!trainer) return { handled: false };
  const text = String((msg && msg.text) || '').trim();
  if (!text || msg.payload || msg.voice || (msg.media && msg.media.length) || msg.image || text.length > 300) return { handled: false };
  if (/^\s*(?:stop+|stopp|abmelden|abbestellen|abmeldung|unsubscribe|keine\s+nachrichten(?:\s+mehr)?)\s*[.!]*\s*$/i.test(text)) return { handled: false };
  const jetzt = deps.jetzt || Date.now();
  const r = betrifft(text, jetzt);
  if (!r) return { handled: false };
  const senden = deps.senden || ((to, t) => require('./whatsapp').sendText(to, t));
  const diff = tagDiff(r.tag, TL._intern.berlinTag(jetzt));
  if (diff < -MAX_TAGE_ZURUECK || diff > MAX_TAGE_VORAUS) {
    await senden(msg.from, 'Dieses Datum (' + tagAnzeige(r.tag) + ') kann ich nicht nachsehen. Ich schaue ' + MAX_TAGE_ZURUECK + ' Tage zurück und ' + MAX_TAGE_VORAUS + ' Tage voraus.');
    return { handled: true, grund: 'datum' };
  }
  let liste;
  try { liste = await ladenSicher(r.tag, jetzt, deps); }
  catch (e) {
    log({ ev: 'fehler', code: String((e && e.code) || (e && e.name) || 'x') });
    await senden(msg.from, 'Gerade komme ich nicht an den Terminkalender. Bitte versuch es in ein paar Minuten nochmal.');
    return { handled: true, grund: 'kalender' };
  }
  const namen = {}; try { TL.listeLesen().forEach((t) => { if (t.employeeId) namen[t.employeeId] = t.name; }); } catch (e) {}
  const kopf = tagAnzeige(r.tag);
  let treffer = liste, zeitTxt = '';
  if (r.zeiten.length) {
    treffer = liste.filter((t) => { const [h, m] = stdMin(t.start); return r.zeiten.some((z) => z[0] === h && (z[1] == null || z[1] === m)); });
    zeitTxt = ' um ' + r.zeiten.map((z) => z[0] + (z[1] != null ? ':' + pad(z[1]) : '') + ' Uhr').join(' / ');
  }
  let antwort;
  if (!liste.length) antwort = kopf + ': Ich sehe keine Termine im Kalender.';
  else if (!treffer.length) antwort = kopf + zeitTxt + ': kein Termin.\nAn dem Tag gibt es (' + gruppenText(liste) + '):\n' + liste.slice(0, MAX_ZEILEN).map((t) => zeile(t, namen)).join('\n');
  else {
    antwort = kopf + zeitTxt + ' – ' + treffer.length + (treffer.length === 1 ? ' Termin' : ' Termine') + ':\n' + treffer.slice(0, MAX_ZEILEN).map((t) => zeile(t, namen)).join('\n');
    if (treffer.length > MAX_ZEILEN) antwort += '\n… und ' + (treffer.length - MAX_ZEILEN) + ' weitere.';
    if (!zeitTxt && liste.length > 1) antwort += '\n(' + gruppenText(liste) + ')';
  }
  await senden(msg.from, antwort);
  log({ ev: 'auskunft', trainer: trainer.name, tag: r.tag, treffer: treffer.length, gesamt: liste.length });
  return { handled: true, grund: 'auskunft', n: treffer.length };
}

module.exports = { an, turn, lesen, betrifft, art, ladenSicher, laden };
