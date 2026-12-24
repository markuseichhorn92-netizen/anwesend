'use strict';
/**
 * A-0670 Trainer-App – Daten (NUR LESEN): Heute, Suche, Kundenkarte, Meldungen.
 * Gleiche Logik, gleiche Schalter und gleiche Limits wie die WhatsApp-Trainer-Fragen (A-0667, lib/trainerFragen.js):
 *  - Gesundheit (Ampel, Anamnese, Beschwerden) nur mit WA_TRAINER_GESUNDHEIT=1, Freitext nur zusätzlich WA_TRAINER_DETAIL=1.
 *  - Keine Telefon/E-Mail/Adresse/IBAN. Namen nur als Kurzname („Max M.“).
 *  - Heute = ALLE Termine des Tages (Entscheidung Markus 24.12.), nicht nur die eigenen.
 *  - Keine Antworten werden gespeichert (nur Kurzname-Merker 6 h, damit die Kundenkarte den Namen kennt).
 *  - „Fragebogen-Link senden“ gibt es in V1 NICHT (wäre eine Nachricht an Dritte).
 * Demo (TRAINER_APP_DEMO=1, nur ohne echten Speicher): ausschließlich erfundene Daten.
 */
const KV = require('./finn/kv');
const TL = require('./trainerLink');
const TF = require('./trainerFragen');
const TA = require('./trainerApp');

const MAX_APP_STUNDE = 200;   // Heute/Meldungen (billig, laden sich selbst neu)
const NAME_TTL = 6 * 3600;

const gesundheit = () => TA.demo() || TF.gesundheitAn();
const detail = () => TA.demo() || TF.detailAn();
const cidOk = (c) => /^\d{1,12}$/.test(String(c || ''));
const ohneBullet = (s) => String(s || '').replace(/^•\s*/, '').replace(/\n {2}/g, '\n').trim();

// ── Demo-Daten (alles erfunden) ──
function demoTermine(jetzt) {
  const tag = TL._intern.berlinTag(jetzt);
  const at = (h, m) => TL.studioMs(tag + 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00');
  const mk = (id, h, m, titel, name, amp) => ({ bid: 'd' + id, cid: String(90000 + id), titel, start: at(h, m), end: at(h, m) + 3600000, name, demoAmpel: amp });
  return [mk(1, 9, 0, 'Trainingsplanung', 'Tina Beispiel', 'offen'), mk(2, 10, 0, 'Personal Training', 'Jonas Muster', 'gruen'), mk(3, 11, 30, 'Probetraining', 'Mia Probe', 'rot'),
    mk(4, 14, 0, 'Einführungstraining', 'Lukas Test', 'gelb'), mk(5, 16, 30, 'Check-up / InBody', 'Sarah Demo', 'gruen')];
}
const DEMO_KUNDEN = [{ id: '90002', name: 'Jonas Muster', nr: '90002' }, { id: '90017', name: 'Julia Muster', nr: '90017' }, { id: '90003', name: 'Mia Probe', nr: '90003' }];
function demoKarte(cid) {
  const k = DEMO_KUNDEN.concat([{ id: '90001', name: 'Tina Beispiel' }, { id: '90004', name: 'Lukas Test' }, { id: '90005', name: 'Sarah Demo' }]).find((x) => x.id === String(cid));
  const rot = String(cid) === '90003';
  return { name: TF.kurzName(k ? k.name : 'Demo Kunde'), ampel: rot ? 'rot' : 'gruen', abschnitte: [
    { id: 'vertrag', titel: 'Vertrag', text: 'Premium · 29,90 € / Monat\nLaufzeit: seit 2025-01-01\nnicht gekündigt' },
    { id: 'beitraege', titel: 'Beiträge', text: 'ausgeglichen, nichts offen.' },
    { id: 'besuche', titel: 'Besuche', text: '5x diesen Monat · 9x in 30 Tagen · zuletzt 23.12.2026' },
    { id: 'ziele', titel: 'Ziele', text: 'Muskelaufbau, Rücken stärken' },
    { id: 'training', titel: 'Training', text: 'Tests (letzter 01.12.2026):\n– Beinpresse: 120 kg' },
    { id: 'anamnese', titel: 'Anamnese', text: rot ? 'Ampel rot · Schulter rechts – vor dem Training ansprechen' : 'Ampel grün · keine Gesundheits-Hinweise' },
    { id: 'beschwerden', titel: 'Beschwerden', text: rot ? 'Schulter rechts, unterer Rücken (nur Stellen)' : 'keine angegeben' }] };
}

// ── Limits ──
async function appLimit(trainer, jetzt) {
  const tr = TA.trKey(trainer.name), std = TL._intern.berlinTag(jetzt) + 'T' + new Date(jetzt).toISOString().slice(11, 13);
  const n = await KV.incr('ta:h:' + tr + ':' + std, 2 * 3600);
  return n && n > MAX_APP_STUNDE ? 'stunde' : null;
}
const limitText = (l) => l === 'kunden' ? 'Das waren in dieser Stunde schon viele verschiedene Kunden. Bitte melde dich bei Markus, wenn du mehr brauchst.' : 'Für den Moment gab es schon viele Abfragen. Bitte melde dich bei Markus, wenn es dringend ist.';

// ── Tagesübersicht (gemeinsame Basis für Heute + Meldungen) ──
async function bogenFarbe(cid, deps) {
  const A = deps && deps.A ? deps.A : require('./anamnese');
  let e = null;
  try { e = await (deps && deps.bogen ? deps.bogen(cid) : A._intern.getEnc(A.K.bogen('c' + cid))); } catch (x) { e = null; }
  return e && e.bogen ? A.ampel(e.bogen).farbe : null;
}
async function tagesliste(jetzt, deps) {
  try { const A = deps && deps.A ? deps.A : require('./anamnese'); const von = jetzt - 12 * 3600000, bis = jetzt + 36 * 3600000;
    return await (deps && deps.tagesliste ? deps.tagesliste(von, bis) : A.tagesliste(von, bis)); } catch (e) { return []; }
}
async function tagesDaten(trainer, jetzt, deps) {
  deps = deps || {};
  const heute = TL._intern.berlinTag(jetzt);
  const roh = TA.demo() ? demoTermine(jetzt) : await (deps.termine ? deps.termine(jetzt) : TL.termineLaden(jetzt));
  const termine = roh.filter((t) => t.bid && t.cid && Number.isFinite(t.start) && TL.TRAINER_ART.test(t.titel) && TL._intern.berlinTag(t.start) === heute).sort((a, b) => a.start - b.start);
  const g = gesundheit();
  const liste = !TA.demo() ? await tagesliste(jetzt, deps) : [];
  const out = [];
  for (const t of termine) {
    let hat = false, farbe = null;
    if (t.demoAmpel) { hat = t.demoAmpel !== 'offen'; farbe = hat ? t.demoAmpel : null; }
    else {
      farbe = await bogenFarbe(t.cid, deps);
      if (!farbe) { const l = liste.find((x) => x && Math.abs(Number(x.termin) - t.start) < 60000 && x.ampel); if (l) farbe = l.ampel; }
      hat = !!farbe;
    }
    const kn = TF.kurzName(t.name || 'Kunde');
    out.push({ bid: t.bid, cid: t.cid, start: t.start, zeit: TL.berlinUhr(t.start), titel: String(t.titel).trim(), name: kn, hat, ampel: g ? (hat ? farbe : 'offen') : null,
      vorbei: (Number.isFinite(t.end) ? t.end : t.start + 3600000) < jetzt });
    try { await KV.set('ta:nm:' + t.cid, kn, NAME_TTL); } catch (e) {}
  }
  return out;
}
const zaehler = (l) => ({ rot: l.filter((x) => x.ampel === 'rot').length, gelb: l.filter((x) => x.ampel === 'gelb').length, gruen: l.filter((x) => x.ampel === 'gruen').length, offen: l.filter((x) => x.ampel === 'offen' || x.ampel === 'grau').length });

async function heute(trainer, jetzt, deps) {
  jetzt = jetzt || Date.now();
  if (await appLimit(trainer, jetzt)) return { ok: false, grund: 'limit', text: limitText('stunde') };
  let l; try { l = await tagesDaten(trainer, jetzt, deps); } catch (e) { return { ok: false, grund: 'fehler', text: 'Die Termine sind gerade nicht erreichbar. Bitte gleich nochmal.' }; }
  const g = gesundheit();
  const rot = g ? l.find((x) => x.ampel === 'rot' && !x.vorbei) : null;
  await TA.protokollieren({ ev: 'heute', ok: true, trainer: trainer.name, n: l.length });
  return { ok: true, datum: TL._intern.berlinTag(jetzt), gesundheit: g, zaehler: g ? zaehler(l) : null, hinweis: rot ? 'Bei Termin ' + rot.zeit + ' ist der Fragebogen rot. Bitte zuerst lesen.' : null, termine: l };
}

async function meldungen(trainer, jetzt, deps) {
  jetzt = jetzt || Date.now();
  if (await appLimit(trainer, jetzt)) return { ok: false, grund: 'limit', text: limitText('stunde') };
  let l; try { l = await tagesDaten(trainer, jetzt, deps); } catch (e) { return { ok: false, grund: 'fehler', text: 'Die Meldungen sind gerade nicht erreichbar.' }; }
  const g = gesundheit(), m = [], rang = { rot: 0, fehlt: 1, ok: 2 };
  for (const x of l) {
    if (x.vorbei) continue;
    const wo = x.name + ' · Termin ' + x.zeit;
    if (x.hat && g && x.ampel === 'rot') m.push({ id: 'rot:' + x.bid, art: 'rot', titel: 'Fragebogen rot', text: 'Bitte vor dem Termin die auffälligen Antworten ansehen.', wo, cid: x.cid, start: x.start });
    else if (x.hat) m.push({ id: 'ok:' + x.bid, art: 'ok', titel: 'Fragebogen ausgefüllt', text: '', wo, cid: x.cid, start: x.start });
    else m.push({ id: 'fehlt:' + x.bid, art: 'fehlt', titel: 'Fragebogen fehlt', text: 'Bitte vor Ort ansprechen. Einen Link verschicken kann die App noch nicht.', wo, cid: x.cid, start: x.start });
  }
  m.sort((a, b) => (rang[a.art] - rang[b.art]) || a.start - b.start);
  return { ok: true, meldungen: m };
}

// ── Suche ──
function sucheEingabe(q) {
  const t = String(q || '').replace(/[^\p{L}\p{N} .-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (t.length < 2) return null;
  if (/^\d{3,8}$/.test(t)) return { nr: t };
  const w = t.split(' ').filter((x) => x.length >= 2).slice(0, 3).map((x) => x.charAt(0).toUpperCase() + x.slice(1));
  return w.length ? { name: w } : null;
}
async function suche(trainer, q, jetzt, deps) {
  jetzt = jetzt || Date.now(); deps = deps || {};
  const kunde = sucheEingabe(q);
  if (!kunde) return { ok: false, grund: 'eingabe', text: 'Bitte Vor- und Nachname oder die Mitgliedsnummer eingeben.' };
  const lim = await TF._intern.limit(trainer, null, jetzt);
  if (lim) { await TA.protokollieren({ ev: 'suche', ok: false, grund: 'limit_' + lim, trainer: trainer.name }); return { ok: false, grund: 'limit', text: limitText(lim) }; }
  let l;
  try {
    if (TA.demo()) l = DEMO_KUNDEN.filter((k) => kunde.nr ? k.nr === kunde.nr : kunde.name.every((w) => TF._intern.norm(k.name).includes(TF._intern.norm(w))));
    else if (kunde.name) { l = []; for (const v of TF.varianten(kunde)) { l = TF.schlank(await TF._intern.sucheKunden({ name: v }, deps)).filter((k) => TF.passtZuName(k, { name: v })); if (l.length) break; } }
    else l = TF.schlank(await TF._intern.sucheKunden(kunde, deps));
  } catch (e) { return { ok: false, grund: 'fehler', text: 'Gerade komme ich nicht an die Kundenliste. Bitte in ein paar Minuten nochmal.' }; }
  if (kunde.nr) { const ex = l.filter((k) => k.nr && String(k.nr).replace(/\D/g, '') === kunde.nr); if (ex.length) l = ex; }
  await TA.protokollieren({ ev: 'suche', ok: true, trainer: trainer.name, n: l.length });   // nie der Suchbegriff
  if (l.length > 8) return { ok: true, zuViele: true, treffer: [], text: 'Das sind sehr viele Treffer. Bitte Vor- und Nachname oder die Mitgliedsnummer eingeben.' };
  const treffer = l.map((k) => ({ id: String(k.id).replace(/\D/g, ''), name: TF.kurzName(k.name), nr: k.nr ? String(k.nr).slice(0, 12) : null }));
  for (const k of treffer) { try { await KV.set('ta:nm:' + k.id, k.name, NAME_TTL); } catch (e) {} }
  return { ok: true, treffer };
}

// ── Kundenkarte ──
async function kunde(trainer, cid, jetzt, deps) {
  jetzt = jetzt || Date.now(); deps = deps || {};
  if (!cidOk(cid)) return { ok: false, grund: 'eingabe', text: 'Diesen Kunden gibt es nicht.' };
  cid = String(cid);
  const lim = await TF._intern.limit(trainer, cid, jetzt);
  if (lim) { await TA.protokollieren({ ev: 'kunde', ok: false, grund: 'limit_' + lim, trainer: trainer.name, cid }); return { ok: false, grund: 'limit', text: limitText(lim) }; }
  if (TA.demo()) { await TA.protokollieren({ ev: 'kunde', ok: true, trainer: trainer.name, cid, thema: 'ueberblick' }); return Object.assign({ ok: true, cid }, demoKarte(cid)); }
  const name = (await KV.get('ta:nm:' + cid).catch(() => null)) || 'Kunde';
  let r; try { r = await TF._intern.holen(cid, ['ueberblick'], deps); } catch (e) { r = null; }
  if (!r) { await TA.protokollieren({ ev: 'kunde', ok: false, grund: 'fehler', trainer: trainer.name, cid }); return { ok: false, grund: 'fehler', text: 'Das hat gerade nicht geklappt. Bitte gleich nochmal.' }; }
  const A = deps.A || require('./anamnese'), I = TF._intern, ov = I.teileAus(r.ov), g = gesundheit(), d = detail();
  const ab = [];
  const add = (id, titel, t) => { if (t) ab.push({ id, titel, text: ohneBullet(t).replace(/^[^:]{2,20}: /, '') }); };
  add('vertrag', 'Vertrag', I.fmtVertrag(r.vd));
  add('beitraege', 'Beiträge', I.fmtBeitraege(r.vd));
  add('besuche', 'Besuche', ov.besuche || I.fehlt('Besuche'));
  add('termine', 'Termine', ov.termine || I.fehlt('Termine'));
  add('ziele', 'Ziele', I.fmtZiele(r.bogen, A, r.ft));
  add('training', 'Training', I.fmtTraining(r.ft, r.tr) + (ov.plan ? '\n' + ov.plan : ''));
  let farbe = null;
  if (g) {
    add('anamnese', 'Anamnese', I.fmtAnamnese(r.bogen, A, d));
    add('beschwerden', 'Beschwerden', I.fmtBeschwerden(r.bogen, d));
    if (r.bogen && r.bogen.bogen) { try { farbe = A.ampel(r.bogen.bogen).farbe; } catch (e) {} }
  } else ab.push({ id: 'anamnese', titel: 'Gesundheit', text: 'Gesundheitsangaben gibt die App noch nicht heraus – bitte im Teambereich bzw. in MyWellness nachsehen.' });
  await TA.protokollieren({ ev: 'kunde', ok: true, trainer: trainer.name, cid, thema: 'ueberblick' });
  return { ok: true, cid, name, ampel: farbe, abschnitte: ab };
}

module.exports = { heute, meldungen, suche, kunde, tagesDaten, sucheEingabe, zaehler, gesundheit, detail, MAX_APP_STUNDE };
