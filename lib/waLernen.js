'use strict';
// A-0464: Auswertung der WhatsApp-Verläufe (reine Logik, keine Netzzugriffe) – Grundlage für den täglichen Lernlauf
// (lib/lernlauf.js) und für Regressionstests aus echten, anonymisierten Gesprächen.
//
// Eingabe: Vorgänge wie aus lib/inbox (messages[] mit from/author/trigger/text/at/st). Ausgabe: anonymisierte
// Befunde ohne Namen, Nummern, E-Mail-Adressen oder Gesundheitsangaben in den Notizen (nur Zähler + kurze Zitate
// aus Lenas eigenen Texten, nie aus Mitglieder-Texten mit Gesundheitsbezug).

const TAG_MS = 24 * 3600 * 1000;

// ── Anonymisieren ──
function nameRegex(names) {
  const list = Array.from(new Set((names || []).map(function (n) { return String(n || '').trim(); }).filter(function (n) { return n.length > 2; })));
  if (!list.length) return null;
  return new RegExp('\\b(' + list.map(function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')\\b', 'gi');
}
function anonymisieren(text, re) {
  let t = String(text == null ? '' : text);
  if (re) t = t.replace(re, '[Name]');
  t = t.replace(/\+?\d[\d \-\/]{6,}\d/g, '[Nummer]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[E-Mail]');
  t = t.replace(/\b(M|K|W|C|T)-\d{3,5}\b/g, '[Kennung]');
  return t;
}
function namenAus(v) {
  const out = [];
  const n = (v && v.member && v.member.name) || String((v && v.subject) || '').replace(/^WhatsApp\s*·\s*/, '');
  String(n || '').split(/\s+/).forEach(function (p) { if (p.length > 2) out.push(p); });
  return out;
}
const GESUNDHEIT = /schmerz|verletz|bandscheib|operation|\bop\b|diagnos|krank|arzt|ärzt|therap|reha|impingement|arthro|sklerose|herz|blutdruck|diabet|schwanger|depress|allerg|asthma|rücken|knie|schulter|hüfte|nacken/i;
function gesundheit(text) { return GESUNDHEIT.test(String(text || '')); }

// ── Muster ──
const AUSWEICH = [
  { key: 'team_klaert', re: /kläre das (kurz )?mit dem team|ein kollege schaut|kollegen? (aus dem team )?dazu|jemand (aus dem team )?meldet sich|das team (hilft|kann) dir/i, label: 'ans Team verwiesen / „kläre das mit dem Team“' },
  { key: 'nicht_sicher', re: /kann ich (dir )?(gerade |leider )?nicht (sicher )?(beantworten|sehen|machen|abrufen|anpassen)|nicht die richtige ansprechperson|habe? (keinen|wirklich keinen) zugriff/i, label: '„kann ich nicht“ / „kein Zugriff“' },
  { key: 'app_verweis', re: /(findest|siehst|schau) (du )?(dir )?(das |alles |es |sie |ihn )?(direkt |einfach )?in (der|deiner) (technogym|fit-inn|mywellness)[- ]app/i, label: 'nur auf die App verwiesen' },
  { key: 'nicht_verstanden', re: /verstehe (deine eingabe|die nachricht|dich) (leider )?nicht|erkenne deine eingabe nicht|nicht ganz verstanden/i, label: '„verstehe ich nicht“' },
  { key: 'trainer_statt_lena', re: /(trainer|team) (im studio )?(erstell|macht|machen|erstellen)\w* (dir |dich |einen |deinen )*(individuellen |persönlichen )?(trainings)?plan|bin dein vertragsassistent|keine trainerin/i, label: 'Plan-Wunsch ans Team/Trainer abgegeben' },
  { key: 'komme_nicht_weiter', re: /komme ich gerade nicht weiter|klappt so leider nicht/i, label: '„komme nicht weiter“' },
];
const ROH_ID = /^(finn:q:\d+|opt_\d+|kl:[a-z]+:\d+|wa:[a-z:]+|lena-[a-z0-9]{4}\b.*)$/i;
const FRUST = /\b(nochmal|noch mal|schon wieder|wieder nicht|falsch|stimmt nicht|das sind keine|hab ich doch|doch ich bin|schau du|bitte höre|versteh\w* (du )?nicht|hallo\?|\?\?)\b/i;
const UNVOLL = /^(ja|nein|nö|ok|okay|danke|dankeschön|vielen dank|viel dank|hallo|hi|hey|stop|start|weiter|später|los geht's|kein interesse)[.!\s]*$/i;

const ACK = /^(?:[\s\W]|alles klar|ok(?:ay)?|super|top|perfekt|prima|cool|passt|gut|sehr|vielen|viel|besten|herzlichen|dank\w*|danke|👍|🙏)+$/i;   // reine Dankes-/Bestätigungsnachricht braucht keine Antwort
function istLena(m) { return m && m.from === 'team' && (!m.author || m.author === 'Lena' || m.author === 'System'); }
function istMensch(m) {
  if (!m || m.from !== 'team') return false;
  const a = String(m.author || '');
  return a !== '' && a !== 'Lena' && a !== 'System' && a !== 'Team' && !/journey|finn|auto-pilot|über-lena/i.test(a);
}
function istVorlage(m) { return m && m.from === 'team' && (m.auto || !!m.trigger); }
// A-0783: Hilfen gegen Fehlalarme der Wochenauswertung (21.–27.12.: 5 „Plan behauptet“, 3 „unbeantwortet“, 1 „spät“ waren echt/erklärbar)
const PLAN_BELEG = /plan[^.]{0,200}(eingetragen|angelegt|in mywellness|erstellt)|(eingetragen|angelegt)[^.]{0,120}plan/i;
const PLAN_VORBEHALT = /noch nicht|aber erst|sobald|nicht geklappt|prüfe noch/i;
const TAG_H = 3600 * 1000;
function planBelegt(v, m, text) {
  if (PLAN_VORBEHALT.test(text)) return true;
  return (v && v.notes || []).some(function (n) { const d = m.at - (n && n.at || 0); return n && /lena/i.test(String(n.author || '')) && d >= -2 * 60000 && d <= 20 * 60000 && PLAN_BELEG.test(String(n.text || '')); });
}
// War die letzte Team-Nachricht (≤ 24 h) von einem Menschen (Übernahme)? Dann ist Lenas Schweigen/Verzögerung gewollt.
function menschDavor(ms, at) {
  const vor = ms.filter(function (x) { return x.from === 'team' && x.at < at; }).pop();   // letzte Team-Nachricht davor: von einem Menschen = Übernahme läuft
  return !!vor && istMensch(vor) && at - vor.at <= 24 * TAG_H;
}
function gekuerzt(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n) + ' […]' : t; }
function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

/** Einen Vorgang auswerten → { g, befunde[], zaehler{} } (anonymisiert). */
function auswerten(v, opts) {
  opts = opts || {};
  const von = Number(opts.von) || 0, bis = Number(opts.bis) || Infinity;
  const re = nameRegex(namenAus(v).concat(opts.namen || []));
  const ms = (v && v.messages || []).filter(function (m) { return m && m.at >= von && m.at < bis; }).slice().sort(function (a, b) { return a.at - b.at; });
  const befunde = [];
  const z = { mitglied: 0, lena: 0, mensch: 0, vorlagen: 0, sprach: 0, fehlgeschlagen: 0 };
  let planSchutz = null; try { planSchutz = require('./waPlanSchutz'); } catch (e) {}
  const add = function (art, m, extra) {
    const b = Object.assign({ art: art, at: m ? m.at : null, zitat: m && istLena(m) ? anonymisieren(String(m.text || '').slice(0, 160), re) : '' }, extra || {});
    befunde.push(b);
  };
  let letzteLena = null;
  ms.forEach(function (m, i) {
    const t = String(m.text || '');
    if (m.from === 'member') {
      z.mitglied++;
      if (m.voice) z.sprach++;
      if (ROH_ID.test(t.trim())) {
        // Knopf-Kennung kam als Text – nur ein Fehler, wenn Lena sie danach nicht verstanden hat
        const nxt = ms.slice(i + 1).find(function (x) { return x.from !== 'member'; });
        if (nxt && AUSWEICH[3].re.test(String(nxt.text || ''))) add('rohe_kennung', nxt, { kennung: t.trim().replace(/\d+/g, 'N') });
      } else if (FRUST.test(t) && !UNVOLL.test(t)) {
        add('frust', null, { hinweis: gesundheit(t) ? '(Mitgliedstext mit Gesundheitsbezug, nicht zitiert)' : 'Mitglied schrieb: ' + anonymisieren(gekuerzt(t, 100), re) });
      }
      // unbeantwortet: keine Antwort (Lena/Mensch) in 30 Min und nichts danach im Fenster
      const nxt = ms.slice(i + 1).find(function (x) { return x.from !== 'member'; });
      if (!nxt) { if (!UNVOLL.test(t) && !ACK.test(t) && !menschDavor(ms, m.at) && (bis === Infinity ? Date.now() : bis) - m.at > 30 * 60 * 1000) add('unbeantwortet', null, { hinweis: gesundheit(t) ? '(Gesundheitsbezug)' : 'Mitglied schrieb: ' + anonymisieren(gekuerzt(t, 100), re) }); }
      else if (nxt.at - m.at > 30 * 60 * 1000 && !istVorlage(nxt) && !menschDavor(ms, nxt.at)) add('spaet', nxt, { minuten: Math.round((nxt.at - m.at) / 60000) });
      return;
    }
    if (m.st === 'failed') { z.fehlgeschlagen++; add('zustellung', null, { code: m.err || '' }); }
    if (istMensch(m)) { z.mensch++; add('team_hand', null, { autor: 'Mensch', zitat: anonymisieren(t.slice(0, 200), re) }); return; }
    if (istVorlage(m) || !istLena(m)) { z.vorlagen++; return; }   // Vorlagen/Dienst-Sendungen (Begrüßung, Meilenstein, Code …) sind keine Lena-Antworten
    z.lena++;
    AUSWEICH.forEach(function (p) { if (p.re.test(t)) add('ausweich_' + p.key, m, { label: p.label }); });
    if (planSchutz && planSchutz.claims(t) && !planBelegt(v, m, t)) add('plan_behauptung', m);
    if (letzteLena && norm(letzteLena.text) === norm(t) && t.length > 40 && !istVorlage(m)) add('wiederholung', m);
    letzteLena = m;
  });
  (v && v.notes || []).forEach(function (n) {
    const nt = String(n && n.text || '');
    if (n && n.at >= von && n.at < bis && /gestoppt/i.test(nt) && /über-lena/i.test(String(n.author || ''))) befunde.push({ art: 'ueberlena_stopp', at: n.at, zitat: anonymisieren(nt.slice(0, 160), re) });
  });
  return { g: (v && (v.ref || v.id)) ? String(v.ref || v.id) : '?', befunde: befunde, zaehler: z };
}

/** Viele Vorgänge → Zusammenfassung { verlaeufe, dialoge, zaehler, arten{art:n}, beispiele{art:[...]}, themen{} } */
function zusammenfassen(vorgaenge, opts) {
  opts = opts || {};
  const arten = {}, beispiele = {}, themen = {};
  const sum = { mitglied: 0, lena: 0, mensch: 0, vorlagen: 0, sprach: 0, fehlgeschlagen: 0 };
  let dialoge = 0, verlaeufe = 0;
  const THEMEN = [
    ['Trainingsplan', /trainingsplan|\bplan\b|split|übung/i], ['Termin', /termin|probetraining|buchen|stornier|absag/i], ['Vertrag/Kündigung', /vertrag|kündig|laufzeit|frist/i],
    ['Bank/Adresse/Daten', /iban|bank|adresse|anschrift|e-?mail ändern/i], ['Bescheinigung/Dokument', /bescheinigung|bestätigung|vertragskopie|krankenkasse|pdf/i],
    ['Öffnungszeiten/Auslastung', /öffnungszeit|geöffnet|offen|wie lange|viel los|voll/i], ['Werte/Messungen', /kraftwert|muskelmasse|inbody|messung|werte/i],
    ['Ernährung/Supplements', /ernährung|supplement|protein|kreatin|rezept|essen/i], ['Beschwerden/Gesundheit', GESUNDHEIT], ['Shop/Bestellung', /shop|bestellung|paket|lieferung/i],
    ['Freunde werben', /werben|freund/i], ['Kennenlernen/Fragebogen', /los geht|fragebogen|profil/i], ['Abmeldung (STOP)', /^\s*stop\s*$/i], ['Kein Interesse/Später', /kein interesse|^später$/i],
  ];
  (vorgaenge || []).forEach(function (v) {
    verlaeufe++;
    const r = auswerten(v, opts);
    const ms = (v.messages || []).filter(function (m) { return m && m.at >= (Number(opts.von) || 0) && m.at < (Number(opts.bis) || Infinity); });
    if (ms.some(function (m) { return m.from === 'member'; })) dialoge++;
    Object.keys(sum).forEach(function (k) { sum[k] += r.zaehler[k] || 0; });
    r.befunde.forEach(function (b) {
      arten[b.art] = (arten[b.art] || 0) + 1;
      beispiele[b.art] = beispiele[b.art] || [];
      if (beispiele[b.art].length < 5) beispiele[b.art].push(Object.assign({ g: r.g }, b));
    });
    ms.forEach(function (m) {
      if (m.from !== 'member') return;
      const t = String(m.text || '');
      THEMEN.forEach(function (p) { if (p[1].test(t)) themen[p[0]] = (themen[p[0]] || 0) + 1; });
    });
  });
  return { verlaeufe: verlaeufe, dialoge: dialoge, zaehler: sum, arten: arten, beispiele: beispiele, themen: themen };
}

/** Testfall-Vorschläge aus Befunden: jede Art → { art, eingabe (Lena-Text), erwartet } für Regressionstests. */
function testfaelle(zf) {
  const out = [];
  const B = (zf && zf.beispiele) || {};
  (B.plan_behauptung || []).forEach(function (b) { if (b.zitat) out.push({ art: 'plan_behauptung', text: b.zitat, erwartet: 'waPlanSchutz.claims === true' }); });
  Object.keys(B).filter(function (k) { return k.indexOf('ausweich_') === 0; }).forEach(function (k) {
    (B[k] || []).forEach(function (b) { if (b.zitat) out.push({ art: k, text: b.zitat, erwartet: 'waLernen erkennt Ausweichmuster ' + k }); });
  });
  (B.wiederholung || []).forEach(function (b) { if (b.zitat) out.push({ art: 'wiederholung', text: b.zitat, erwartet: 'nicht zweimal hintereinander senden' }); });
  return out;
}

function ausweichMuster(text) { return AUSWEICH.filter(function (p) { return p.re.test(String(text || '')); }).map(function (p) { return p.key; }); }

module.exports = { auswerten, zusammenfassen, testfaelle, anonymisieren, nameRegex, namenAus, gesundheit, ausweichMuster, istLena, istMensch, istVorlage, AUSWEICH, ROH_ID, FRUST, TAG_MS };
