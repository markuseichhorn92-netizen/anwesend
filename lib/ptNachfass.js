'use strict';

/**
 * A-0509 Nachbetreuung nach dem Probetraining auch bei Online-Buchung (Schalter PT_NACHFASS=1, Standard AUS).
 * -----------------------------------------------------------------------------------------------
 * Befund (A-0507): Online-Buchungen aus Magicline legen in der Zentrale keinen Lead mit Termin an, darum greift die Lead-Journey
 * („Danke“ 3 Std. nach dem Termin, „Angebot“ nach 2 Tagen, „Letzte Erinnerung“ nach 6 Tagen) nicht. Der Buchungs-Prüfer
 * (buchungsbestaetigung/pruefen.py) sieht jede Buchung ohnehin alle 5 Minuten und meldet sie signiert an POST /intern/pt-report.
 * Hier wird daraus (nur mit Einwilligung) ein Lead mit Termin; die vorhandene Journey „lead“ erledigt den Rest.
 *
 * Regeln (alle vor dem Anlegen):
 *   – Schalter an, Journey „lead“ an, Nummer gültig (Mobil), Termin nicht abgesagt.
 *   – Nur Termine, bei denen die Danke-Nachricht noch in der Zukunft liegt (kein rückwirkendes Nachholen, keine Welle an alte Leads).
 *   – Einwilligung (service oder marketing) und keine STOP-Sperre; Nummern mit Vermerk „kein WhatsApp“ (A-0505) nie.
 *   – Nummer gehört schon einem Mitglied oder der Lead ist „gewonnen“ → nichts.
 *   – Doppelte Leads: Zuordnung über Nummer bzw. Magicline-Nr (leadflow.recordLead); derselbe Termin wird nicht doppelt angelegt.
 *   – Die Vor-Termin-Nachrichten (24 h / 2 h) bleiben beim Bestätigungsdienst: bookedAt = Termin, damit die Journey sie nicht doppelt schickt.
 *   – Die drei Nachrichten sind Werbung (Meta: MARKETING) und gehen NUR bei Werbe-Einwilligung (marketing) raus – das prüft der Sender
 *     bei jedem Schritt; wer nur den Termin-Haken gesetzt hat, bekommt sie nicht (Grund „no_consent“ im Journey-Protokoll).
 * Keine Namen/Nummern/Mailadressen in Logs oder Antworten: nur Art, Zeit, Grund.
 */

const KV = require('./finn/kv');
const Phone = require('./phone');

const HOUR = 3600e3, DAY = 86400e3;
const DANKE_NACH_MS = 3 * HOUR;
const MARKER_TTL = 30 * 86400;
const TAGESLIMIT = 5;   // A-0642: höchstens 5 neu über die Magicline-Einwilligung angelegte Nachfass-Leads pro Tag
const MAGICLINE_QUELLE = 'magicline_interessent';

function an() { return process.env.PT_NACHFASS === '1'; }
function mobilOk(p) { return /^491[567]\d{8,9}$/.test(p) || (p.indexOf('49') !== 0 && p.length >= 10); }

// Schritte der Lead-Journey nach dem Termin (gleiche Zeiten und Gnadenfristen wie lib/journeys/defs.js, Test prüft das).
const SCHRITTE = [
  { id: 'after', tpl: 'fi_trial_after', art: 'Danke', nach: DANKE_NACH_MS, grace: 27 * HOUR },
  { id: 'offer_d2', tpl: 'fi_trial_offer', art: 'Angebot', nach: 2 * DAY, grace: 2 * DAY },
  { id: 'last_d6', tpl: 'fi_lead_last', art: 'Letzte Erinnerung', nach: 6 * DAY, grace: 3 * DAY },
];

/**
 * A-0647 Teil 3 (Markus 23.12.2026: „Magicline Check-in als auch MyWellness“): Erschienen, wenn EINE Quelle es belegt:
 * Magicline-Check-in rund um den Termin (checkin), MyWellness-Aktivität/Messwerte am Termintag (mywellness, werte) oder
 * Magicline-Termin „abgeschlossen“ (abgeschlossen). Dann entfällt das „Danke“ (fi_trial_after: „Falls es heute nicht geklappt hat …“).
 * Fehlt jeder Beleg (oder war keine Quelle lesbar), bleibt alles wie bisher – die Zentrale rät nie.
 */
function istErschienen(o) {
  o = o || {};
  return o.abgeschlossen === true || o.werte === true || o.checkin === true || o.mywellness === true;
}

/**
 * Reine Entscheidung ohne Nebenwirkung.
 * o: { schalter, trialAt (ms), jetzt (ms), consent:{service,marketing,suppressed}, vermerkt, mitglied, gewonnen, abgesagt, erschienen }
 * → { ok:true, schritte:[{id,tpl,art,at,gesendet:bool,grund?}] } | { ok:false, grund }
 */
function planen(o) {
  o = o || {};
  if (!o.schalter) return { ok: false, grund: 'schalter_aus' };
  const t = Number(o.trialAt);
  if (!isFinite(t) || t <= 0) return { ok: false, grund: 'ohne_termin' };
  if (o.abgesagt) return { ok: false, grund: 'abgesagt' };
  const jetzt = Number(o.jetzt) || Date.now();
  if (t + DANKE_NACH_MS <= jetzt) return { ok: false, grund: 'danke_schon_vorbei' };   // nie rückwirkend
  if (o.mitglied) return { ok: false, grund: 'mitglied' };
  if (o.gewonnen) return { ok: false, grund: 'schon_gewonnen' };
  const c = o.consent || {};
  if (c.suppressed) return { ok: false, grund: 'stop' };
  if (o.vermerkt) return { ok: false, grund: 'kein_whatsapp' };
  if (!(c.service || c.marketing)) return { ok: false, grund: 'keine_einwilligung' };
  const schritte = SCHRITTE.map((s) => {
    const at = t + s.nach;
    const r = { id: s.id, tpl: s.tpl, art: s.art, at: at, gesendet: false };
    if (at + s.grace <= jetzt) { r.grund = 'zu_spaet'; return r; }
    if (s.id === 'after' && o.erschienen) { r.grund = 'erschienen'; return r; }   // A-0647: Danke nur für No-Shows
    r.gesendet = !!c.marketing;
    if (!c.marketing) r.grund = 'keine_werbe_einwilligung';
    return r;
  });
  return { ok: true, schritte: schritte };
}

/**
 * Meldung des Buchungs-Prüfers: Lead mit Termin anlegen bzw. ergänzen.
 * o: { phone, vorname, email, customerId, trialAt (ms), bid, trocken, jetzt, wennEinwilligung (nur mit trocken) }
 * → { ok, status: 'angelegt'|'schon_erfasst'|'wuerde_anlegen'|'uebersprungen'|'aus', grund?, schritte? }   (nie Name/Nummer/Mail)
 */
async function verbuche(o) {
  o = o || {};
  if (!an()) return { ok: true, status: 'aus', grund: 'schalter_aus' };
  const Config = require('./journeys/config');
  const jetzt = Number(o.jetzt) || Date.now();
  const phone = Phone.canon(o.phone);
  if (!phone || !mobilOk(phone)) return { ok: true, status: 'uebersprungen', grund: 'keine_mobilnummer' };
  const trialAt = Number(o.trialAt);
  if (!isFinite(trialAt) || trialAt <= 0) return { ok: true, status: 'uebersprungen', grund: 'ohne_termin' };
  if (!Config.on() || !(await Config.journeyOn('lead'))) return { ok: true, status: 'uebersprungen', grund: 'journey_aus' };

  const Consent = require('./journeys/consent');
  const Store = require('./journeys/store');
  const LF = require('./leadflow');
  let consent = { service: false, marketing: false, suppressed: false }, vermerkt = false;
  try { consent = await Consent.get(phone, { lead: true }); } catch (e) { return { ok: false, grund: 'einwilligung_unlesbar' }; }
  // Nur Trockenlauf: „Was wäre, wenn die Einwilligung da wäre?“ (zeigt Art + Zeit der geplanten Nachrichten; schreibt nie)
  if (o.trocken && (o.wennEinwilligung === 'service' || o.wennEinwilligung === 'marketing') && !consent.suppressed) consent = { service: true, marketing: o.wennEinwilligung === 'marketing', suppressed: false };
  try { vermerkt = !!(await require('./keinWhatsapp').istVermerkt(phone, jetzt)); } catch (e) { vermerkt = false; }
  let mitglied = false;
  try { const subj = await Store.forPhone(phone); mitglied = !!(subj && Store.isMemberId(subj)); } catch (e) {}
  let lead = null;
  try { lead = await LF.getLeadByPhone(phone); } catch (e) { lead = null; }
  if (!lead && o.customerId != null) { try { lead = await LF.getLeadByCustomer(String(o.customerId)); } catch (e) { lead = null; } }
  const gewonnen = !!(lead && lead.status === 'gewonnen');

  // A-0642: Interessent aus Magicline (Kundennummer vorhanden), sonst ohne Einwilligung → Einwilligung „Magicline“ (Regel Markus 23.12.2026).
  // Erst nach allen anderen Prüfungen (STOP, Mitglied, Termin, kein WhatsApp) und nie im Trockenlauf geschrieben.
  const ausMagicline = process.env.PT_MAGICLINE === '1' && o.customerId != null && !consent.service && !consent.marketing && !consent.suppressed;
  if (ausMagicline) consent = { service: true, marketing: true, suppressed: false, magicline: true };
  let plan = planen({ schalter: true, trialAt: trialAt, jetzt: jetzt, consent: consent, vermerkt: vermerkt, mitglied: mitglied, gewonnen: gewonnen, erschienen: istErschienen(o) });
  if (!plan.ok) return { ok: true, status: 'uebersprungen', grund: plan.grund };
  const out = { ok: true, schritte: plan.schritte.map((s) => ({ art: s.art, at: s.at, gesendet: s.gesendet, grund: s.grund || null })) };
  if (o.trocken) return Object.assign(out, { status: 'wuerde_anlegen', neu: !lead });

  // Derselbe Termin schon erfasst? → nichts doppelt.
  const bid = o.bid != null ? String(o.bid) : '';
  const marker = bid ? await KV.getJSON('ptnf:' + bid).catch(() => null) : null;
  if (marker && marker.trialAt === trialAt) return Object.assign(out, { status: 'schon_erfasst' });
  if (ausMagicline) {
    const tag = new Date(jetzt).toISOString().slice(0, 10);
    const n = await KV.incr('ptnf:tag:' + tag, 2 * 86400).catch(() => null);
    if (n == null || Number(n) > TAGESLIMIT) return { ok: true, status: 'uebersprungen', grund: 'tageslimit' };
    await Consent.grant(phone, ['magicline'], { src: MAGICLINE_QUELLE, cid: o.customerId != null ? String(o.customerId) : undefined });
  }

  const name = String(o.vorname || '').trim().split(/\s+/)[0].slice(0, 40);
  const neu = !lead;
  lead = await LF.recordLead({ phone: phone, name: name || undefined, email: o.email || undefined, customerId: o.customerId != null ? String(o.customerId) : undefined,
    trialAt: trialAt, source: 'probetraining_online', status: 'probetraining' });
  if (!lead || !lead.id) return { ok: false, grund: 'lead_nicht_angelegt' };
  const Hooks = require('./journeys/hooks');
  const st = await Hooks.setTrial(lead.id, { phone: phone, firstName: name, customerId: o.customerId != null ? String(o.customerId) : undefined, trialAt: trialAt, bookedAt: trialAt, source: 'probetraining_online' });
  if (!st) return { ok: false, grund: 'ablauf_nicht_angelegt' };
  if (istErschienen(o) && !st.facts.showedAt) { st.facts.showedAt = jetzt; await Store.save(st); }   // A-0647
  if (bid) {
    await KV.set('jr:bk:' + bid, { subj: lead.id, k: 'trial' }, 120 * 86400).catch(() => {});   // Absage-Weg der Journey (Magicline-Ereignis)
    await KV.set('ptnf:' + bid, { subj: lead.id, trialAt: trialAt, at: jetzt }, MARKER_TTL).catch(() => {});
  }
  try { await require('./journeys/kpi').bump('lead', 'pt_nachfass_angelegt'); } catch (e) {}
  console.log('[pt-nachfass] ' + JSON.stringify({ ev: 'angelegt', neu: neu, marketing: !!consent.marketing, magicline: !!ausMagicline }));
  return Object.assign(out, { status: 'angelegt', neu: neu });
}

/** Termin abgesagt/verschoben (Prüfer sieht die Buchung nicht mehr offen): Nachbetreuung für diesen Termin stoppen. */
async function absage(o) {
  o = o || {};
  if (!an()) return { ok: true, status: 'aus' };
  const bid = o.bid != null ? String(o.bid) : '';
  if (!bid) return { ok: false, grund: 'ohne_buchung' };
  const m = await KV.getJSON('ptnf:' + bid).catch(() => null);
  if (!m || !m.subj) return { ok: true, status: 'unbekannt' };
  if (o.trocken) return { ok: true, status: 'wuerde_stoppen' };
  const Store = require('./journeys/store');
  const st = await Store.load(m.subj);
  if (!st) return { ok: true, status: 'kein_ablauf' };
  if (st.facts && st.facts.trialAt === m.trialAt) { st.facts.trialCancelledAt = Date.now(); await Store.save(st); }
  await KV.del('ptnf:' + bid).catch(() => {});
  return { ok: true, status: 'gestoppt' };
}

/** A-0642: Termin vorbei, aber nicht erschienen (Status ≠ COMPLETED): Nachfass stoppen, der Hunter (verpasstes Probetraining) übernimmt. */
async function verpasst(o) {
  const r = await absage(o);
  return r.status === 'gestoppt' ? { ok: true, status: 'verpasst_gestoppt' } : (r.status === 'wuerde_stoppen' ? { ok: true, status: 'wuerde_stoppen' } : r);
}


/**
 * A-0647: Termin ist vorbei und Magicline meldet „abgeschlossen“ mit Werten oder Check-in → das Danke („Falls es nicht geklappt hat …“) entfällt.
 * o: { bid, abgeschlossen, werte, checkin, trocken }.  No-Shows (nicht abgeschlossen / ohne Werte und Check-in) bleiben unverändert.
 */
async function erschienen(o) {
  o = o || {};
  if (!an()) return { ok: true, status: 'aus' };
  const bid = o.bid != null ? String(o.bid) : '';
  if (!bid) return { ok: false, grund: 'ohne_buchung' };
  if (!istErschienen(o)) return { ok: true, status: 'nicht_erschienen' };
  const m = await KV.getJSON('ptnf:' + bid).catch(() => null);
  if (!m || !m.subj) return { ok: true, status: 'unbekannt' };
  if (o.trocken) return { ok: true, status: 'wuerde_erschienen' };
  const Store = require('./journeys/store');
  const st = await Store.load(m.subj);
  if (!st) return { ok: true, status: 'kein_ablauf' };
  if (!(st.facts && st.facts.trialAt === m.trialAt)) return { ok: true, status: 'anderer_termin' };
  if (st.facts.showedAt) return { ok: true, status: 'schon_erschienen' };
  st.facts.showedAt = Number(o.jetzt) || Date.now();
  await Store.save(st);
  try { await require('./journeys/kpi').bump('lead', 'trial_showed'); } catch (e) {}
  return { ok: true, status: 'erschienen_vermerkt' };
}

module.exports = { an, planen, verbuche, absage, verpasst, erschienen, istErschienen, TAGESLIMIT, SCHRITTE, DANKE_NACH_MS };
