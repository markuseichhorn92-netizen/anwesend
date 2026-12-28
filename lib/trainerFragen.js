'use strict';
/**
 * A-0667 Trainer fragen Lena zu Kunden (WhatsApp, nur lesen, feste Antworten OHNE Sprachmodell).
 *
 * Ein Trainer (Nummer in der Trainer-Liste aus A-0657/A-0663, nur Hash-Vergleich) schreibt z. B. „Beiträge von Max Muster“,
 * „Anamnese Nr 2451“ oder „Ziele Anna K.“ → Lena sucht den Kunden, fragt bei mehreren Treffern nach und antwortet mit einem festen Text
 * aus den vorhandenen Lese-Werkzeugen (waMitgliedsdaten, Anamnese). Es wird NIE etwas geschrieben.
 *
 * Datenschutz (alle Regeln mit Tests):
 *  - Erkennung NUR über die Trainer-Liste. Kunden/Unbekannte: nie (handled:false, alles läuft wie bisher).
 *  - Antworten gehen direkt per WhatsApp an den Trainer – kein Sprachmodell, kein Gesprächsverlauf, kein Speichern von Inhalten.
 *  - Gesundheitsthemen (Anamnese, Beschwerden) nur mit Schalter WA_TRAINER_GESUNDHEIT=1; Details/Freitext nur zusätzlich mit WA_TRAINER_DETAIL=1.
 *  - Keine Kontaktdaten (Telefon, E-Mail, Adresse), keine Bankdaten; Beiträge nur Betrag/Status.
 *  - Protokoll: nur „Trainer X · Kunde-ID Y · Thema“ (KV tf:log + Konsole) – nie Name des Kunden, nie Inhalte.
 *  - Mehrdeutige Namen: nachfragen (Liste mit Nummer), nie raten. Mehr als 6 Treffer: genauer fragen.
 *  - Rate-Limit je Trainer: Anfragen/Stunde, verschiedene Kunden/Stunde, Anfragen/Tag.
 * Schalter: WA_TRAINER_FRAGEN=1 (Standard AUS). Zusätzlich braucht die Zentrale WA_MITGLIEDSDATEN=1 (und WA_MW_WERTE=1 für MyWellness-Werte).
 */
const crypto = require('node:crypto');
const KV = require('./finn/kv');
const TL = require('./trainerLink');

const MAX_PRO_STUNDE = Number(process.env.TRAINER_FRAGEN_MAX_STUNDE) || 40;
const MAX_KUNDEN_STUNDE = Number(process.env.TRAINER_FRAGEN_MAX_KUNDEN) || 12;
const MAX_PRO_TAG = Number(process.env.TRAINER_FRAGEN_MAX_TAG) || 150;
const MAX_TREFFER = 6;
const WAHL_TTL = 10 * 60;
const KONTEXT_TTL = 15 * 60;
const LOG_TTL = 120 * 86400;

function an() { return process.env.WA_TRAINER_FRAGEN === '1'; }
function gesundheitAn() { return process.env.WA_TRAINER_GESUNDHEIT === '1'; }
function detailAn() { return gesundheitAn() && process.env.WA_TRAINER_DETAIL === '1'; }
function log(o) { try { console.log('[trainer-fragen] ' + JSON.stringify(o)); } catch (e) {} }

// ── Themen ──
const THEMEN = [
  { id: 'beitraege', re: /\b(beitr(?:a|ä|ae)ge?|beitrag|offen\w*|zahlung\w*|rueckl\w*|rückl\w*|mahnung|schulden|bezahlt)\b/i },
  { id: 'vertrag', re: /\b(vertrag|tarif|laufzeit|kuendig\w*|kündig\w*|ruhezeit|mitgliedschaft)\b/i },
  { id: 'anamnese', re: /\b(anamnese\w*|fragebogen|gesundheitsbogen|gesundheits\w*|ampel)\b/i },
  { id: 'beschwerden', re: /\b(beschwerde\w*|verletzung\w*|schmerz\w*|einschr(?:a|ä|ae)nk\w*)\b/i },
  { id: 'ziele', re: /\b(ziele?|zielsetzung|erfahrung|trainingsziel\w*)\b/i },
  { id: 'training', re: /\b(kraftwerte?|kraft|tests?|ergebnis\w*|rekord\w*|fortschritt\w*|leistung\w*|trainingsplan|plan|training)\b/i },
  { id: 'termine', re: /\b(termine?|buchung\w*|naechste[nrms]?|nächste[nrms]?)\b/i },
  { id: 'besuche', re: /\b(besuch\w*|check-?ins?|anwesen\w*|wie oft)\b/i },
  { id: 'ueberblick', re: /\b(ueberblick|überblick|alles|zusammenfassung|steckbrief|infos?|status)\b/i },
];
const FRAGE_WORT = /\b(was|wie|wer|wann|zeig\w*|sag\w*|info\w*|frage|kunden?|kundin(?:nen)?|mitglied)\b/i;
// Gehört dem Fragebogen-Link (A-0657): Uhrzeit / heute / morgen / Link / vorab → nicht hier behandeln.
const LINK_WUNSCH = /(\b\d{1,2}\s*[:.]\s*\d{2}\b|\b\d{1,2}\s*uhr\b|\bheute\b|\bmorgen\b|\blink\b|\bvorab\b)/i;
const STOP_RE = /^\s*(?:stop+|stopp|abmelden|abbestellen|abmeldung|unsubscribe|keine\s+nachrichten(?:\s+mehr)?)\s*[.!]*\s*$/i;
const FUELL = new Set(('was ist mit von zu ueber über bei fuer für dem der die das den ein eine kunde kundin mitglied nr nummer bitte mir sag sage zeig zeige gib gibt es hat hast du ich wie sieht aus alles infos info und oder noch auch lena hallo hi hey moin danke frage habe brauche wissen wann wer er sie seine ihre seiner ihrer sein ihr offene offenen offener offenes beitraege beitrag ziele ziel termin termine besuche vertrag anamnese fragebogen beschwerden training kraftwerte ergebnisse plan ampel steckbrief ueberblick überblick status naechster nächster naechste nächste nächsten naechsten tarif laufzeit rekorde tests test welche welcher welches kunden kundinnen kundschaft mitglieder zur zum im am vom an auf aus nach mal kannst kann koennen können sagen erzaehlen erzählen zeigen geben dir dich uns dein deine deiner deinem gesagt wissen weisst weißt moechte möchte will wuerde würde gerne mehr genaue genau details detail angaben daten akte kundenakte sind eure euer euren unsere unser wir gehen oeffnungszeiten öffnungszeiten preis preise probetraining spaeter später')
  .split(' '));

function norm(t) { return String(t || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function themenAus(text) { const t = norm(text); return THEMEN.filter((x) => x.re.test(t)).map((x) => x.id); }

/** Wer ist gemeint? → { nr } | { name:[Wörter] } | null.  Namen nur aus großgeschriebenen Wörtern, nie Füllwörter/Themen. */
const MARKER = new Set(['kunde', 'kunden', 'kundin', 'kundinnen', 'mitglied', 'mitglieder']);
const wortOk = (w) => /^[A-Za-zÄÖÜäöüß-]{3,}$/.test(w) && !FUELL.has(norm(w)) && !THEMEN.some((x) => x.re.test(norm(w)));
const gross = (w) => w.charAt(0).toUpperCase() + w.slice(1);
function kundeAus(text) {
  const t = String(text || '');
  const m = /(?:\bm-?\s?|\bnr\.?\s*|\bnummer\s*|\bmitgliedsnummer\s*|#\s*)(\d{3,8})\b/i.exec(t) || /(?:^|\s)(\d{4,8})(?=\s|$|[?!.,])/.exec(t);
  if (m) return { nr: m[1] };
  const toks = t.replace(/[?!.,;:()„“"']/g, ' ').split(/\s+/).filter(Boolean);
  const istGross = (w) => /^[A-ZÄÖÜ][a-zäöüß-]+\.?$/.test(w) && !FUELL.has(norm(w)) && !THEMEN.some((x) => x.re.test(norm(w)));
  const klein = (w) => /^[a-zäöüß-]{3,}$/.test(w) && wortOk(w);
  const idx = []; toks.forEach((w, i) => { if (istGross(w)) idx.push(i); });
  let ord = [];
  if (idx.length) {
    // klein geschriebene Nachbarn eines Namens („Kathrin weidner“) als Kandidaten – ob sie stimmen, zeigt erst die Suche
    const set = new Set(idx);
    const vor = idx[0] - 1, nach = idx[idx.length - 1] + 1;
    if (vor >= 0 && klein(toks[vor])) set.add(vor);
    if (nach < toks.length && klein(toks[nach])) set.add(nach);
    ord = [...set].sort((a, b) => a - b);
  } else {
    // ganz klein geschrieben: nur direkt nach „Kunde/Kundin/Mitglied“
    const k = toks.findIndex((w) => MARKER.has(norm(w)));
    // nur wenn der Satz mit 1–2 solchen Wörtern endet („zur kundin kathrin weidner“)
    if (k >= 0 && toks.length - (k + 1) >= 1 && toks.length - (k + 1) <= 2) { const rest = toks.slice(k + 1); if (rest.every(klein)) ord = rest.map((_, j) => k + 1 + j); }
  }
  if (!ord.length) return null;
  const alle = ord.slice(0, 3).map((i) => ({ w: gross(toks[i].replace(/\.$/, '')), s: istGross(toks[i]) }));
  const out = { name: alle.map((x) => x.w) };
  const sicher = alle.filter((x) => x.s).map((x) => x.w);
  if (sicher.length && sicher.length < alle.length) out.sicher = sicher;
  return out;
}
/** Suchwörter-Reihenfolge: alle Namenswörter → nur sichere → Paare → einzelne Wörter (sichere zuerst). */
function varianten(kunde) {
  if (!kunde || !kunde.name) return [];
  const v = [], seen = new Set();
  const add = (a) => { const k = a.join(' ').toLowerCase(); if (a.length && !seen.has(k)) { seen.add(k); v.push(a); } };
  add(kunde.name);
  if (kunde.sicher) add(kunde.sicher);
  for (let i = 0; i + 1 < kunde.name.length; i++) add([kunde.name[i], kunde.name[i + 1]]);
  const einz = (kunde.sicher || []).concat(kunde.name);
  if (kunde.name.length > 1) einz.forEach((w) => { if (w.length >= 3) add([w]); });
  return v;
}

/** Erkennung. → { themen, kunde, ausKontext? } | null.  Streng: sonst läuft alles wie bisher. */
function erkenne(text, kontext) {
  const t = String(text || '').trim();
  if (!t || t.length > 300) return null;
  const themen = themenAus(t);
  const kunde = kundeAus(t);
  if (kunde) {
    if (!themen.length) return FRAGE_WORT.test(t) ? { themen: ['ueberblick'], kunde } : null;
    if (LINK_WUNSCH.test(t) && themen.every((x) => x === 'anamnese' || x === 'termine')) return null;   // Fragebogen-Link-Wunsch (A-0657)
    return { themen, kunde };
  }
  if (kontext && themen.length && t.length <= 80 && !LINK_WUNSCH.test(t)) return { themen, kunde: null, ausKontext: true };   // „und die Beiträge?“
  return null;
}

// ── Kunde finden ──
function kurzName(n) { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0].toUpperCase() + '.' : (p[0] || 'Kunde'); }

async function sucheKunden(kunde, deps) {
  if (deps && deps.suche) return deps.suche(kunde);
  const D = require('./finn/directory');
  const q = kunde.nr ? String(kunde.nr) : kunde.name.join(' ');
  let l = await D.KnownCustomerProvider.search(q).catch(() => []);
  if (!l.length && kunde.name && kunde.name.length === 1) {   // einzelnes Wort: als Nachname leer → als Vorname versuchen
    try { const M = require('./members'); const r = await M.ml('POST', '/customers/search', { firstName: kunde.name[0] }); l = (Array.isArray(r.json) ? r.json : []).slice(0, 10).map(D.mapSearch); } catch (e) {}
  }
  return l;
}
/** nur harmlose Felder behalten: id, Name, Mitgliedsnummer – nie E-Mail/Telefon */
function schlank(l) {
  return (Array.isArray(l) ? l : []).filter((x) => x && x.id != null && String(x.id).replace(/[^0-9]/g, ''))
    .map((x) => ({ id: String(x.id).replace(/[^0-9]/g, ''), name: String(x.name || 'Kunde').slice(0, 60), nr: x.nr ? String(x.nr).replace(/[^0-9A-Za-z-]/g, '').slice(0, 12) : null }));
}
function passtZuName(k, kunde) {
  if (!kunde.name) return true;
  const hay = norm(k.name).split(' ');
  return kunde.name.every((w) => { const n = norm(w); return n.length >= 2 && hay.some((h) => h === n || (n.length >= 3 && h.startsWith(n))); });
}

// ── Formatierung (fest, ohne Modell) ──
const e0 = (s) => (s == null || s === '' ? null : String(s));
function wert(o, keys) { for (const k of keys) { if (o && o[k] != null && o[k] !== '') return o[k]; } return null; }
function zeileAus(o) {
  if (o == null) return null;
  if (typeof o !== 'object') return String(o).slice(0, 120);
  const teile = ['art', 'name', 'test', 'rekord', 'titel', 'bereich', 'stelle'].map((k) => o[k]).filter((x) => x != null && x !== '').map(String);
  const wr = wert(o, ['wert', 'ergebnis', 'resultat', 'value']);
  const einh = wert(o, ['einheit', 'unit']);
  const dat = wert(o, ['datum', 'wann', 'am']);
  return (teile.join(' – ') + (wr != null ? ': ' + wr + (einh ? ' ' + einh : '') : '') + (dat ? ' (' + dat + ')' : '')).slice(0, 140) || null;
}
const fehlt = (was) => '• ' + was + ': gerade nicht abrufbar.';
function datumDe(ms) { try { return new Date(Number(ms)).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }); } catch (e) { return '?'; } }

function fmtBeitraege(vd) {
  if (!(vd && vd.ok !== false)) return fehlt('Beiträge');
  const k = vd.beitragskonto;
  if (!k) return '• Beiträge: Beitragskonto nicht abrufbar.';
  if (k.ausgeglichen) return '• Beiträge: ausgeglichen, nichts offen.';
  return '• Beiträge: offen ' + (k.offenerBetrag || '?') + (k.offenePosten ? ' (' + k.offenePosten + ' Posten)' : '') + (k.hinweis ? '\n  Zahlungserinnerung läuft – Einzelheiten nur beim Team/Markus.' : '');
}
function fmtVertrag(vd) {
  if (!(vd && vd.ok !== false && vd.vertrag)) return fehlt('Vertrag');
  const v = vd.vertrag, z = [];
  z.push('• Vertrag: ' + ([v.tarif, v.beitrag].filter(Boolean).join(' · ') || 'vorhanden'));
  const lf = [v.beginn ? 'seit ' + v.beginn : null, v.ende ? 'bis ' + v.ende : null].filter(Boolean);
  if (lf.length) z.push('  Laufzeit: ' + lf.join(' · '));
  z.push('  ' + (v.gekuendigt ? 'GEKÜNDIGT zum ' + (v.gekuendigtZum || '?') : 'nicht gekündigt'));
  const ru = vd.ruhezeiten && vd.ruhezeiten.laufend;
  if (ru && ru.length) z.push('  Ruhezeit läuft: ' + ru.map((r) => (r.von || '?') + '–' + (r.bis || '?')).join(', '));
  return z.join('\n');
}
function teileAus(ov) {
  const out = {};
  if (!(ov && ov.ok !== false)) return out;
  if (ov.besuche) { const b = ov.besuche; out.besuche = '• Besuche: ' + ([b.diesenMonat != null ? b.diesenMonat + 'x diesen Monat' : null, b.letzte30Tage != null ? b.letzte30Tage + 'x in 30 Tagen' : null, b.schnittProWoche90Tage != null ? '~' + b.schnittProWoche90Tage + '/Woche (90 Tage)' : null, b.letzterBesuch ? 'zuletzt ' + b.letzterBesuch : null].filter(Boolean).join(' · ') || 'keine Daten'); }
  if (ov.termine) { const t = ov.termine; out.termine = '• Termine: ' + (t.naechster ? 'nächster ' + [t.naechster.titel, t.naechster.beginn].filter(Boolean).join(' · ') : 'kein kommender Termin') + (t.anzahlKommend > 1 ? ' (+' + (t.anzahlKommend - 1) + ' weitere)' : ''); }
  if (ov.trainingsplan) { const p = ov.trainingsplan; out.plan = '• Plan: ' + (typeof p === 'string' ? p : (zeileAus(p) || 'vorhanden')); }
  return out;
}
function fmtTraining(ft, tr) {
  const z = [];
  if (ft && ft.ok !== false && Array.isArray(ft.ergebnisse) && ft.ergebnisse.length) {
    z.push('• Tests' + (ft.letzterTest ? ' (letzter ' + ft.letzterTest + ')' : '') + ':'); ft.ergebnisse.slice(0, 5).forEach((e) => { const s = zeileAus(e); if (s) z.push('  – ' + s); });
  } else if (ft && ft.ok !== false) z.push('• Tests: noch keine Ergebnisse.');
  else z.push(fehlt('Tests'));
  if (tr && tr.ok !== false) {
    if (tr.letzteEinheit) z.push('• Letzte aufgezeichnete Einheit: ' + tr.letzteEinheit);
    if (Array.isArray(tr.rekorde) && tr.rekorde.length) { z.push('• Rekorde:'); tr.rekorde.slice(0, 4).forEach((r) => { const s = zeileAus(r); if (s) z.push('  – ' + s); }); }
  } else z.push(fehlt('Einheiten'));
  return z.join('\n');
}
function fmtAnamnese(e, A, detail) {
  if (!e) return '• Anamnese: noch kein Fragebogen ausgefüllt.';
  const z = ['• Anamnese (' + datumDe(e.at) + '): ' + A.kurzvermerk(e.bogen)];
  if (detail) { try { A.trainerZeilen(e.bogen).forEach((r) => z.push('  ' + r[0] + ': ' + String(r[1]).slice(0, 200))); } catch (x) {} }
  return z.join('\n');
}
function fmtZiele(e, A, ft) {
  const z = [];
  if (e && e.bogen) {
    let zeilen = []; try { zeilen = A.trainerZeilen(e.bogen); } catch (x) {}
    const nimm = zeilen.filter((r) => /^(Ziele|Wie oft trainieren|Erfahrung|Sport aktuell)$/.test(r[0]));
    if (nimm.length) z.push('• Ziele & Erfahrung (Fragebogen ' + datumDe(e.at) + '):\n' + nimm.map((r) => '  ' + r[0] + ': ' + String(r[1]).slice(0, 200)).join('\n'));
  }
  const tz = ft && ft.ok !== false && ft.trainingsziel ? (zeileAus(ft.trainingsziel) || e0(ft.trainingsziel.ziel)) : null;
  if (tz) z.push('• Trainingsziel (MyWellness): ' + tz);
  return z.length ? z.join('\n') : '• Ziele: nicht angegeben (kein Fragebogen, kein Ziel in MyWellness).';
}
function fmtBeschwerden(e, detail) {
  if (!e || !e.bogen) return '• Beschwerden: kein Fragebogen vorhanden (MyWellness-Karte im Studio prüfen).';
  if (e.bogen.einwilligung !== 'ja') return '• Beschwerden: Kunde hat Gesundheitsangaben nicht freigegeben – vor Ort fragen.';
  const g = e.bogen.gesundheit || {};
  const st = (x) => x.name + (x.seite === 'l' ? ' links' : x.seite === 'r' ? ' rechts' : x.seite === 'b' ? ' beidseitig' : '');
  const z = ['• Beschwerden (Fragebogen ' + datumDe(e.at) + '): ' + (g.keine ? 'keine angegeben' : (((g.beschwerden || []).map(st).join(', ') || 'siehe Ampel') + (g.op12 === 'ja' ? ' · OP/Verletzung letzte 12 Monate' : '') + (g.gelenkersatz === 'ja' ? ' · künstliches Gelenk' : '')))];
  if (detail && g.beschreibung) z.push('  Beschreibung: „' + String(g.beschreibung).slice(0, 300) + '“');
  if (detail && g.opText) z.push('  OP/Verletzung: „' + String(g.opText).slice(0, 200) + '“');
  return z.join('\n');
}

// ── Daten holen (nur lesen) ──
function mdOpts() { return { verified: true, health: false, kanal: 'wa-trainer' }; }
async function holen(cid, themen, deps) {
  const MD = deps && deps.MD ? deps.MD : require('./waMitgliedsdaten');
  const A = deps && deps.A ? deps.A : require('./anamnese');
  const alle = themen.includes('ueberblick'); const T = (id) => alle || themen.includes(id);
  const r = {}; const jobs = [];
  const run = (name) => MD.run(cid, name, {}, mdOpts()).catch(() => null);
  if (T('beitraege') || T('vertrag')) jobs.push(run('vertrag_details').then((x) => { r.vd = x; }));
  if (T('besuche') || T('termine') || T('training')) jobs.push(run('mitglied_ueberblick').then((x) => { r.ov = x; }));
  if (T('training') || T('ziele')) jobs.push(run('fitnesstests').then((x) => { r.ft = x; }));
  if (T('training')) jobs.push(run('trainingsergebnisse').then((x) => { r.tr = x; }));
  if (gesundheitAn() && (T('anamnese') || T('beschwerden')) || T('ziele')) {
    jobs.push((async () => { try { r.bogen = await (deps && deps.bogen ? deps.bogen(cid) : A._intern.getEnc(A.K.bogen('c' + cid))); } catch (e) { r.bogen = null; } })());
  }
  await Promise.all(jobs);
  return r;
}
function antwort(name, themen, r, deps) {
  const A = deps && deps.A ? deps.A : require('./anamnese');
  const g = gesundheitAn(), d = detailAn();
  const ov = teileAus(r.ov);
  const alle = themen.includes('ueberblick'); const T = (id) => alle || themen.includes(id);
  const z = ['*' + name + '*'];
  if (T('vertrag')) z.push(fmtVertrag(r.vd));
  if (T('beitraege')) z.push(fmtBeitraege(r.vd));
  if (T('besuche')) z.push(ov.besuche || fehlt('Besuche'));
  if (T('termine')) z.push(ov.termine || fehlt('Termine'));
  if (T('training')) { z.push(fmtTraining(r.ft, r.tr)); if (ov.plan) z.push(ov.plan); }
  if (T('ziele')) z.push(fmtZiele(r.bogen, A, r.ft));
  if (T('anamnese') || T('beschwerden')) {
    if (!g) z.push('• Anamnese/Beschwerden gebe ich per WhatsApp noch nicht heraus – bitte im Teambereich bzw. in MyWellness nachsehen.');
    else {
      if (T('anamnese')) z.push(fmtAnamnese(r.bogen, A, d));
      if (T('beschwerden') && !(T('anamnese') && d)) z.push(fmtBeschwerden(r.bogen, d));
    }
  }
  z.push('\nNur lesen – ändern kann ich hier nichts. Bitte nicht weiterleiten.');
  return z.join('\n');
}

// ── Limits ──
async function limit(trainer, cid, jetzt) {
  const tr = String(trainer.name).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'x';
  const tag = TL._intern.berlinTag(jetzt);
  const std = tag + 'T' + new Date(jetzt).toISOString().slice(11, 13);
  const nS = await KV.incr('tf:s:' + tr + ':' + std, 2 * 3600);
  if (nS && nS > MAX_PRO_STUNDE) return 'stunde';
  const nT = await KV.incr('tf:t:' + tr + ':' + tag, 2 * 86400);
  if (nT && nT > MAX_PRO_TAG) return 'tag';
  if (cid) {
    const key = 'tf:k:' + tr + ':' + std;
    const bekannt = await KV.get(key + ':' + cid);
    if (!bekannt) { const nK = await KV.incr(key, 2 * 3600); if (nK && nK > MAX_KUNDEN_STUNDE) return 'kunden'; await KV.set(key + ':' + cid, '1', 2 * 3600); }
  }
  return null;
}
async function protokollieren(o) { const e = Object.assign({ at: Date.now() }, o); log(e); try { await KV.lpush('tf:log', JSON.stringify(e), 2000, LOG_TTL); } catch (x) {} }

/**
 * Eine eingehende WhatsApp-Nachricht prüfen. → { handled:false } (alles läuft wie bisher) | { handled:true, grund }
 * deps (nur Tests): suche(kunde), senden(to, text), jetzt, MD, A, bogen(cid)
 */
async function turn(msg, deps) {
  deps = deps || {};
  if (!an()) return { handled: false };
  const trainer = TL.trainerAus(msg && msg.from);
  if (!trainer) return { handled: false };               // Kunden/Unbekannte: nie
  const text = String((msg && msg.text) || '').trim();
  if (!text || msg.payload || msg.voice || (msg.media && msg.media.length) || msg.image || STOP_RE.test(text) || text.length > 300) return { handled: false };
  const jetzt = deps.jetzt || Date.now();
  const senden = deps.senden || ((to, t) => require('./whatsapp').sendText(to, t));
  const h = crypto.createHash('sha256').update('tf:' + TL.kanon(msg.from)).digest('hex').slice(0, 24);
  const wahlKey = 'tf:w:' + h, ctxKey = 'tf:c:' + h;
  let wahl = null, ctx = null;
  try { wahl = await KV.getJSON(wahlKey); } catch (e) {}
  try { ctx = await KV.getJSON(ctxKey); } catch (e) {}
  const wahlAktiv = !!(wahl && Array.isArray(wahl.kunden) && wahl.bis > jetzt);
  const ctxAktiv = !!(ctx && ctx.cid && ctx.bis > jetzt);
  const n = norm(text);

  let kunde = null, themen = [];
  if (wahlAktiv && /^\d{1,2}$/.test(n)) {                // Antwort auf die Auswahlliste
    kunde = wahl.kunden[Number(n) - 1];
    if (!kunde) { await senden(msg.from, 'Diese Nummer gibt es nicht. Bitte eine Nummer aus der Liste, oder frag neu.'); return { handled: true, grund: 'nummer' }; }
    themen = wahl.themen;
    try { await KV.del(wahlKey); } catch (e) {}
  } else {
    const e = erkenne(text, ctxAktiv);
    if (!e) return { handled: false };                    // kein Kunden-Anliegen → alles läuft wie bisher
    themen = e.themen;
    if (e.ausKontext) kunde = { id: ctx.cid, name: ctx.name };
    else {
      let l;
      try {
        if (e.kunde.name) { l = []; for (const v of varianten(e.kunde)) { l = schlank(await sucheKunden({ name: v }, deps)).filter((k) => passtZuName(k, { name: v })); if (l.length) break; } }
        else l = schlank(await sucheKunden(e.kunde, deps));
      } catch (err) { l = null; }
      if (l === null) { await senden(msg.from, 'Gerade komme ich nicht an die Kundenliste. Bitte versuch es in ein paar Minuten nochmal.'); return { handled: true, grund: 'suche_fehler' }; }
      if (e.kunde.nr) { const exakt = l.filter((k) => k.nr && String(k.nr).replace(/\D/g, '') === e.kunde.nr); if (exakt.length) l = exakt; }
      if (!l.length) { await senden(msg.from, 'Dazu finde ich keinen Kunden. Bitte Vor- und Nachname oder die Mitgliedsnummer schreiben.'); await protokollieren({ ev: 'frage', ok: false, grund: 'kein_treffer', trainer: trainer.name }); return { handled: true, grund: 'kein_treffer' }; }
      if (l.length > MAX_TREFFER) { await senden(msg.from, 'Das sind mehr als ' + MAX_TREFFER + ' Treffer. Bitte Vor- und Nachname oder die Mitgliedsnummer schreiben.'); return { handled: true, grund: 'zu_viele' }; }
      if (l.length > 1) {
        try { await KV.set(wahlKey, JSON.stringify({ kunden: l.map((k) => ({ id: k.id, name: kurzName(k.name) })), themen, bis: jetzt + WAHL_TTL * 1000 }), WAHL_TTL); } catch (err) {}
        await senden(msg.from, 'Wen meinst du?\n' + l.map((k, i) => (i + 1) + ') ' + kurzName(k.name) + (k.nr ? ' (Nr ' + k.nr + ')' : '')).join('\n') + '\n\nAntworte mit der Nummer.');
        return { handled: true, grund: 'auswahl', n: l.length };
      }
      kunde = { id: l[0].id, name: kurzName(l[0].name) };
    }
  }

  const lim = await limit(trainer, kunde.id, jetzt);
  if (lim) {
    await protokollieren({ ev: 'frage', ok: false, grund: 'limit_' + lim, trainer: trainer.name });
    await senden(msg.from, lim === 'kunden' ? 'Das waren in dieser Stunde schon viele verschiedene Kunden. Bitte melde dich bei Markus, wenn du mehr brauchst.' : 'Für den Moment habe ich dir schon viele Auskünfte gegeben. Bitte melde dich bei Markus, wenn es dringend ist.');
    return { handled: true, grund: 'limit' };
  }
  let r;
  try { r = await holen(kunde.id, themen, deps); } catch (e) { r = null; }
  if (!r) { await senden(msg.from, 'Das hat gerade nicht geklappt. Bitte versuch es gleich nochmal.'); await protokollieren({ ev: 'frage', ok: false, grund: 'fehler', trainer: trainer.name, cid: kunde.id }); return { handled: true, grund: 'fehler' }; }
  await senden(msg.from, antwort(kunde.name, themen, r, deps));
  try { await KV.set(ctxKey, JSON.stringify({ cid: kunde.id, name: kunde.name, bis: jetzt + KONTEXT_TTL * 1000 }), KONTEXT_TTL); } catch (e) {}
  await protokollieren({ ev: 'frage', ok: true, trainer: trainer.name, cid: kunde.id, thema: themen.join('+') });
  return { handled: true, grund: 'antwort' };
}

module.exports = { an, gesundheitAn, detailAn, turn, erkenne, kundeAus, varianten, themenAus, antwort, schlank, passtZuName, kurzName, THEMEN, _intern: { limit, norm, holen, teileAus, fmtVertrag, fmtBeitraege, fmtTraining, fmtZiele, fmtAnamnese, fmtBeschwerden, sucheKunden, fehlt, protokollieren } };
