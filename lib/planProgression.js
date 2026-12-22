'use strict';
/**
 * A-0583 (Folge A-0566) · Lena steigert den Trainingsplan auf Wunsch (Markus 22.12.2026 per Knopf „Progression bauen“, Weg A).
 * -----------------------------------------------------------------------------
 * Ablauf ohne Modell: Wunsch erkannt → Schutzprüfungen → kurze Fragen (sauber geschafft? Gewicht? noch 1–2 möglich?) → EIN kleiner
 * Schritt als Vorschlag → „Ja, übernehmen“ → erst dann neue Fassung anlegen und zuweisen (vorhandener Weg) → Trainer-Notiz.
 *   • Nur auf Wunsch des Mitglieds, nie von selbst. Ohne eindeutiges Ja wird nichts angelegt und nichts geändert.
 *   • Kein Steigern bei Beschwerden (Chat, Profil, Vorab-Angaben), nach/bei einer Pause, vor Ablauf der Frist, bei Trainer-Plänen.
 *   • Gewicht steht nie im Plan: Lena nennt den Schritt aus der Angabe des Mitglieds, eingestellt wird am Gerät.
 * Speicher: tpg:<Mitglied> (laufender Dialog, 2 h) und tpgz:<Mitglied> (Zähler/Zeitpunkte, 400 Tage) – keine Gesundheitsangaben, kein Name.
 * Schalter WA_PLAN_PROGRESSION: 0 = aus (Standard) · markus = nur Nummern aus WA_PLAN_PROGRESSION_NUR · 1 = alle.
 * Regeln: lib/planSteigern.js. eingang() wirft nie (Fehler → null = Nachricht geht den normalen Weg).
 */
const S = require('./planSteigern');
const KV = require('./finn/kv');
const JN = require('./jaNein');

const KEY = (id) => 'tpg:' + String(id);
const ZKEY = (id) => 'tpgz:' + String(id);
const LOCK = (id) => 'tpg:lock:' + String(id);
const TTL = 2 * 3600; const ZTTL = 400 * 86400; const TAG = 86400000; const WOCHE = 7 * TAG;
const PAUSE_TAGE = 14;                 // in den letzten 14 Tagen mindestens 2 Trainingstage, sonst erst wieder reinkommen
const ziffern = (x) => String(x == null ? '' : x).replace(/\D/g, '');

function stufe() { const s = String(process.env.WA_PLAN_PROGRESSION || '0').trim().toLowerCase(); return s === '1' || s === 'alle' ? 'alle' : (s === 'markus' || s === 'nur' ? 'nur' : 'aus'); }
function on(phone) {
  if (process.env.WA_PLAENE === '0') return false;
  const s = stufe(); if (s === 'alle') return true; if (s !== 'nur') return false;
  const n = ziffern(phone); return !!n && String(process.env.WA_PLAN_PROGRESSION_NUR || '').split(',').map(ziffern).filter(Boolean).indexOf(n) >= 0;
}
function log(o) { try { console.log('[progression] ' + JSON.stringify(o)); } catch (e) {} }   // nur Schritt-Namen, nie Texte oder Werte
async function bump(k) { try { await require('./opsStat').bump('wa_plan_prog_' + k); } catch (e) {} }

const OPT = { sauberJa: 'Ja, alle sauber', sauberNein: 'Nicht ganz', reserveJa: 'Ja, 1–2 gingen noch', reserveNein: 'Nein, war am Limit', kgWeiss: 'Weiß ich nicht',
  wocheJa: 'Ja, so lange schon', wocheNein: 'Noch nicht so lange', trainingJa: 'Ja, mindestens 2×', trainingNein: 'Nein', alle: 'Alle Übungen', ab: 'Abbrechen', ja: 'Ja, übernehmen', nein: 'Lieber so lassen' };
const TERMIN = 'schreib einfach „Termin Trainingsplanung“, dann suche ich dir einen freien Termin';
const WOCHEN_DE = { 2: 'zwei', 3: 'drei', 4: 'vier' };
const TXT = {
  beschwerden: 'Du hast Beschwerden erwähnt oder hinterlegt. Dann steigere ich deinen Plan lieber nicht. Am besten schaut ein Trainer direkt am Gerät mit dir drauf – ' + TERMIN + '. Dein Plan bleibt so lange, wie er ist.',
  unklar: 'Ich kann gerade nicht alles nachsehen, was ich vor einer Steigerung prüfen muss. Deshalb ändere ich nichts. Versuch es bitte später nochmal oder ' + TERMIN + '.',
  pause: 'Nach einer Pause steigern wir noch nicht. Trainiere erst wieder zwei Wochen mit deinem jetzigen Plan, gern etwas leichter. Wenn das gut läuft, schreib mir einfach nochmal. 💪',
  keinPlan: 'Deinen aktuellen Plan kann ich gerade nicht sehen, deshalb schlage ich keine Steigerung vor. Versuch es bitte später nochmal oder ' + TERMIN + '.',
  trainer: 'Diesen Plan kann ich nicht selbst steigern, ohne mehr zu verändern als gewollt. Ich habe deinen Wunsch ans Team weitergegeben. Wenn du magst, ' + TERMIN + '.',
  trainerOhne: 'Diesen Plan kann ich nicht selbst steigern, ohne mehr zu verändern als gewollt. Das macht am besten ein Trainer mit dir – ' + TERMIN + '.',
  limit: 'Dann ist dein Plan gerade genau richtig. Bleib noch bei diesen Werten, bis am Ende 1–2 Wiederholungen mehr drin wären. Dann schreib mir nochmal. 💪',
  nicht1: 'Kein Problem, dann bleibt dein Plan erst mal so. Nimm dir vor, alle Wiederholungen sauber zu schaffen, und schreib mir danach nochmal. 💪',
  ende: 'Alles klar, dein Plan bleibt, wie er ist. 👍',
  grenze: 'Hier bist du im Plan schon an der Obergrenze. Den nächsten Schritt plant am besten ein Trainer mit dir – ' + TERMIN + '.',
  grenzeKg: 'Bei dieser Übung ist als Nächstes das Gewicht dran. Dafür brauche ich dein aktuelles Gewicht am Gerät. Schau beim nächsten Training kurz drauf und schreib mir dann nochmal, zum Beispiel „mehr Gewicht bei der Beinpresse“.',
  pauseGrenze: 'Deine Pausen sind schon so kurz, wie ich sie planen darf. Kürzer mache ich sie nicht.',
  veraltet: 'Dieser Vorschlag gilt nicht mehr. Schreib mir einfach „Plan steigern“, dann schauen wir neu.',
  geaendert: 'Dein Plan hat sich in der Zwischenzeit geändert, deshalb übernehme ich den Vorschlag nicht. Schreib mir „Plan steigern“, dann schauen wir neu.',
  laeuft: 'Ich bin schon dabei – einen kleinen Moment noch.',
  fehler: 'Das hat gerade nicht geklappt. Versuch es bitte später nochmal oder ' + TERMIN + '.',
};

// ── Erkennen ──
const norm = (s) => JN.norm(s);
const TRAINING_W = /\b(?:plan\w*|trainingsplan\w*|training\w*|uebung\w*|geraet\w*|satz|saetze|wiederholung\w*|wdh|gewicht\w*|\w*presse|\w*curl\w*|latzug|rudern|crunch\w*|butterfly|kniebeuge\w*|bankdruecken|\w*druecken|bein\w*|brust\w*|kraft)\b/;
const STEIGERN = [
  ['saetze', /\b(?:mehr saetze|(?:noch )?(?:einen|ein|1|n|nen) (?:weiteren |zusaetzlichen |extra )?satz (?:mehr|dazu|extra)|(?:einen )?(?:weiteren|zusaetzlichen|extra) satz|saetze (?:erhoehen|steigern|hoch\w*)|(?:3|4|drei|vier) statt (?:2|3|zwei|drei) saetzen?)\b/],
  ['wdh', /\b(?:mehr (?:wiederholungen|wdh|wiederholung)|(?:wiederholungen|wdh|wiederholungszahl) (?:\w+ )?(?:erhoehen|steigern|hoch\w*|rauf\w*))\b/],
  ['gewicht', /\b(?:mehr (?:gewicht|kilos?|kg)|(?:gewichte?|kilos?) (?:\w+ ){0,2}(?:erhoehen|steigern|hoch\w*|rauf\w*|hoeher)|(?:hoeheres?|schwereres?|groesseres?) gewichte?|schwerer (?:trainieren|machen|stellen))\b/],
  ['pause', /\b(?:(?:kuerzere|weniger) (?:satz)?pausen?|(?:satz)?pausen? (?:\w+ )?(?:verkuerzen|kuerzen|kuerzer|reduzieren))\b/],
  ['offen', /\b(?:(?:plan|training|trainingsplan|uebung\w*|kraft|mich) (?:\w+ ){0,4}steiger\w*|steiger\w* (?:\w+ ){0,5}(?:plan|training|trainingsplan|uebung\w*)|zu (?:leicht|einfach)|unterfordert|naechste stufe|progression)\b/],
];
const NICHT = /\b(?:nicht|kein\w*|nie|ohne|weniger|zu schwer|waage|koerpergewicht|zugenommen|zunehmen|abnehmen|abzunehmen|abgenommen|verlier\w*|verloren|vertrag\w*|mitgliedschaft|ruhezeit|beitrag\w*|preis\w*|gesteigert|kuendig\w*)\b/;
const INFO = /^(?:wann|warum|wieso|weshalb|was|wer|wo|wie viel\w*|wie oft|wie lange|welche\w*|bringt|hilft|stimmt|ist es (?:gut|besser|sinnvoll|schlecht)|sollte man|soll man)\b/;
/** Will das Mitglied steigern? → 'offen'|'wdh'|'saetze'|'gewicht'|'pause'|null (nur Kurzes, keine Wissensfragen, keine Verneinung) */
function detect(text) {
  const t = norm(text); if (!t || t.length < 6 || t.length > 260 || INFO.test(t)) return null;
  const h = STEIGERN.find((x) => x[1].test(t)); if (!h || !(h[0] === 'pause' || TRAINING_W.test(t))) return null;
  if (h[0] === 'pause' && !/pausen\b|satzpause/.test(t) && !/\b(?:zwischen|satz|saetzen?|uebung\w*|plan|trainingsplan|training|geraet\w*)\b/.test(t)) return null;   // „meine Pause verkürzen“ = Ruhezeit im Vertrag
  const rest = t.replace(/\bnicht mehr (?:schwer|anstrengend)\b|\bfordert mich nicht\b/g, ' ').replace(h[1], ' ');
  return NICHT.test(rest) ? null : h[0];
}
const SCHMERZ = /schmerz|\bweh\b|wehtu|verletz|beschwerden|\bbeschwerde\b|zerrung|gezerrt|verspann|entzuend|bandscheib|arthro|impingement|operier|\bop\b|\breha\b|physio|\barzt|aerzt|schwanger|schwindel|gerissen|\briss\b|zwickt|ziept|sticht|\b(?:knie|ruecken|schulter|nacken|huefte?|ellenbogen|handgelenk|gelenk)\w*problem|\bproblem\w* (?:\w+ ){0,3}(?:knie|ruecken|schulter|nacken|huefte?|ellenbogen|handgelenk|gelenk)/;
const OHNE_SCHMERZ = /\b(?:keine?n?|ohne|null) (?:\w+ )?(?:schmerz\w*|beschwerden|probleme?)\b|schmerzfrei\w*|beschwerdefrei\w*|\bbeschwerde ueber\b/g;
const KOERPER = '(?:knie|ruecken|schulter|nacken|huefte?|ellenbogen|ellbogen|hand|handgelenk|gelenk|arm|bein|fuss|fuesse|wade|leiste|sprunggelenk|achillessehne|kreuz|wirbel)';
const SCHMERZ2 = new RegExp('hexenschuss|ischias|geschwollen|schwellung|blockade|\\bblockiert|\\bgebrochen|\\b(?:knochen|leisten|arm|bein|rippen|wirbel|finger|fuss|ermuedungs|band)bruch|bluthochdruck|hochdruck|verstauch|geprellt|prellung|\\w*(?:tennis|golfer|maus)(?:arm|ellenbogen|ellbogen)|umgeknickt|ausgekugelt|angeknackst|fersensporn|schleimbeutel|karpaltunnel|kalkschulter|skoliose|rheuma|osteopor|migraene|thrombose|embolie|schlaganfall|infarkt|diabet|epilep|\\boperation|\\bunfall|\\bkrebs|\\bherz(?!lich)|kreislauf|blutdruck|asthma|ohnmacht|ohnmaechtig|\\bkrampf|\\bkraempfe|ueberlast|bandage|beschwerdefrei|\\bsehnen?\\w*|\\bmeniskus|\\bkreuzband'
  + '|\\b' + KOERPER + '(?:s|e|en|n)? (?:\\w+ ){0,4}(?:problem\\w*|aerger|zicken|kaputt|steif|taub|instabil|streikt|spinnt)|\\b(?:problem\\w*|aerger) (?:\\w+ ){0,4}' + KOERPER + '(?:s|e|en|n)?\\b'
  + '|\\bhab\\w* (?:(?:es|was|etwas|gerade|wieder|im|am|an|mit|in|der|dem|den|so|seit|gestern|heute) ){0,4}(?:knie|ruecken|nacken|schulter|huefte|kreuz)\\b(?! (?:\\w+ ){0,2}(?:trainier\\w*|gemacht|geschafft|dran|gesteigert))');
function beschwerdeText(text) {
  let verneint = false;   // „nicht schmerzfrei“, „nicht ohne Schmerzen“ = Beschwerden
  const t = norm(text).replace(OHNE_SCHMERZ, (m, pos, ganz) => { if (/\b(?:nicht|nie|kaum|selten|noch nie)(?: (?:ganz|immer|mehr|komplett|voellig|wirklich))? $/.test(String(ganz).slice(0, pos))) verneint = true; return ' '; });
  return verneint || SCHMERZ.test(t) || SCHMERZ2.test(t);
}
/** Frage ans Studio („Bietet ihr Physio an?“, „Wie lange Pause habt ihr?“) statt Aussage über sich selbst */
function studioFrage(text) { const t = norm(text); return /\b(?:ihr|euch|eure\w*|gibt es)\b/.test(t) && !/\b(?:ich|mein\w*|mir|mich)\b/.test(t); }
const PAUSE_W = /\b(?:(?:lange|laengere|laengeren|trainings) ?pause|pause (?:gemacht|eingelegt|gehabt)|nach (?:der|einer|meiner) (?:\w+ )?pause|(?:war|bin|lag) (?:\w+ ){0,4}(?:krank|im urlaub|erkaeltet|verreist)|krankheit|grippe|corona|wieder (?:eingestiegen|angefangen|anfangen|einsteigen)|(?:wochen|monate?) (?:nicht|kein\w*) (?:\w+ )?(?:trainier\w*|training|da))\b/;
function pauseText(text) {   // „Wie lange Pause zwischen den Sätzen?“ meint die Satzpause, keine Trainingspause
  let t = norm(text).replace(/\bwie (?:lange?|viel) (?:\w+ ){0,3}pausen?\b/g, ' ');
  if (/\b(?:zwischen|satzpausen?|pro satz|nach (?:dem|jedem) satz)\b/.test(t)) t = t.replace(/\b(?:lange|laengere|laengeren) ?pausen?\b/g, ' ');
  return PAUSE_W.test(t);
}
/** Verlauf: eine Frage nach dem Angebot („Bietet ihr Physio an?“) ist keine Beschwerde, „Habt ihr was gegen Schulterschmerzen?“ schon */
function verlaufBeschwerde(text) { return beschwerdeText(studioFrage(text) ? norm(text).replace(/\b(?:physio\w*|reha\w*|arzt|aerzte?)\b/g, ' ') : text); }
function verlaufPause(text) { return !studioFrage(text) && pauseText(text); }

/** Übung aus dem Text – nur solche, die wirklich im Plan stehen → { key } | { mehrere } | {} */
function uebungAus(text, liste) {
  const t = ' ' + norm(text) + ' '; const U = require('./planIndividuell').UEB; const de = (k) => norm(U[k].de);
  const exakt = liste.filter((k) => t.indexOf(' ' + de(k) + ' ') >= 0);
  const max = Math.max.apply(null, [0].concat(exakt.map((k) => de(k).length)));   // „Brustdrücken Schrägbank“ schlägt „Brustdrücken“
  let l = exakt.filter((k) => de(k).length === max);
  if (!l.length) l = liste.filter((k) => { const wort = de(k).split(' ')[0]; const g = norm(U[k].geraet); return (wort.length >= 6 && t.indexOf(' ' + wort) >= 0) || (['kurzhanteln', 'langhantel', 'freie uebung'].indexOf(g) < 0 && t.indexOf(' ' + g + ' ') >= 0); });
  return l.length === 1 ? { key: l[0] } : l.length ? { mehrere: l } : {};
}
/** Gewicht aus „40 kg“, „so 42,5 kilo“ oder nur „40“ → Zahl | null (2–500) */
function kgAus(text) {
  const t = String(text || ''); const m = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:kg|kilo)/i.exec(t) || /^\D*(\d{1,3}(?:[.,]\d{1,2})?)\D*$/.exec(t);
  if (!m) return null; const n = Number(m[1].replace(',', '.')); return n >= 2 && n <= 500 ? n : null;
}

// ── Speicher ──
async function lade(id) { try { const s = await KV.getJSON(KEY(id)); return s && typeof s === 'object' ? s : null; } catch (e) { return null; } }
async function merke(id, s) { return (await KV.set(KEY(id), s, TTL)) === true; }
async function vergiss(id) { await KV.del(KEY(id)); }
async function zaehler(id) { try { return (await KV.getJSON(ZKEY(id))) || {}; } catch (e) { return {}; } }
async function zaehlerSetzen(id, z) { try { await KV.set(ZKEY(id), z, ZTTL); } catch (e) {} }

// ── Quellen (in Tests ersetzbar) ──
const D = {
  jetzt: () => Date.now(),
  /** laufender Plan → { name } | null */
  plan: async (id) => { const r = await require('./waAgent').trainingPlan(id); return r && r.plan && r.plan.name ? { name: r.plan.name } : null; },
  /** Trainingstage (JJJJ-MM-TT) der letzten Wochen; sicher=false: eine Quelle hat nicht geantwortet; null = gar keine Auskunft */
  tage: async (id) => { const g = await require('./waMitgliedsdaten').tageGemeinsam(id); return g && Array.isArray(g.tage) ? { tage: g.tage, sicher: !g.unvollstaendig } : null; },
  ruhezeit: async (id) => { const ML = require('./finn/magicline'); const c = await ML.contract.get(id); const cid = c && c.ok && c.data && c.data.contractId; if (cid == null) return false; const p = await ML.pause.list(cid); return !!(p && p.ok && require('./lenaMenue').laufendePause(p.data)); },
  /** gibt es irgendwo hinterlegte Beschwerden? Nur ja/nein, keine Inhalte. */
  beschwerden: async (id, phone) => {
    // Die Quellen schlucken Lesefehler selbst. Deshalb hier zuerst direkt lesen: Fehler wirft → „nicht prüfbar“ statt „keine Beschwerden“.
    const roh = await require('./store').redisPipeline([['GET', 'tpb:' + id], ['GET', 'bs:st:' + id], ['GET', 'pt:vorab:' + (ziffern(phone) || '-')], ['GET', 'member:profile:' + id]]);
    if (!Array.isArray(roh) || roh.length < 4 || roh.some((x) => x && typeof x === 'object' && x.error)) throw new Error('nicht_lesbar');
    const bs = roh[1] ? JSON.parse(roh[1]) : null; if (bs && Array.isArray(bs.l) && bs.l.length) return true;
    const PP = require('./waPlanProfil'); if (PP.known(await PP.load(id)).achten.length) return true;
    if (await require('./waPlanBeschwerden').lade(id)) return true;
    if ((await require('./waBeschwerden').gemerkt(id)).length) return true;
    const v = ziffern(phone) ? await KV.getJSON('pt:vorab:' + ziffern(phone)) : null;   // Vorab-Angaben nur mit Einwilligung
    return !!(v && v.einwilligung === 'ja' && ((v.gesundheit && !v.gesundheit.keine && (v.gesundheit.beschwerden || []).length) || (v.warn || []).length));
  },
};
const sicher = async (f, sonst) => { try { return await f(); } catch (e) { return sonst; } };

/** Laufender Plan → Eingabe-Form mit exakt denselben Übungen; null = nicht sicher nachbaubar (Trainer-Plan, unbekannt, Inhalt weicht ab) */
async function ausgang(planName) {
  const TP = require('./waTrainingsplan'); const PK = require('./planKatalog'); const AE = require('./waPlanAendern'); const PI = require('./planIndividuell');
  try { await PK.laden(); } catch (e) {}
  const n = String(planName || ''); if (n.indexOf('Fit-Inn') !== 0) return null;
  const alle = TP.KAT.basis.concat(TP.KAT.individuell, PK.liste());
  let l = alle.filter((e) => e.name === n); if (!l.length && n.length >= 60) l = alle.filter((e) => TP.gleicherPlan(e.name, n));   // die Lese-Brücke kürzt lange Namen
  if (l.length !== 1) return null;
  const e = l[0];
  if (!e.schluessel) { const id = S.basisId(e); return id ? { prog: e.prog, w: { basis: id } } : null; }
  const w = await AE.wunschFuer(e.schluessel); if (!w) return null;
  const input = AE.alsEingabe(w); if (input.schonend) return { prog: e.prog, schonend: true };
  const r = PI.erstellen(Object.assign({}, input, { katalogFehlt: true }));
  return r.ok && r.p && r.schluessel === e.schluessel ? { prog: e.prog, w: input } : null;   // nur, wenn wirklich derselbe Plan herauskommt
}
async function planSeit(id, prog) { const m = await require('./planVariation').merker(id); const e = m.liste.find((x) => x.prog === prog); return e && e.at ? Number(e.at) : null; }

// ── Fragen ──
function frage(st, vorab) {
  const u = st.key ? '„' + S.name(st.key) + '“' : null; const b = (t, o) => ({ text: (vorab ? vorab + '\n\n' : '') + t, options: o });
  if (st.schritt === 'uebung') return b('Bei welcher Übung möchtest du steigern? Schreib mir einfach den Namen. In deinem Plan stehen:\n' + st.keys.map((k) => '• ' + S.name(k)).join('\n'), (st.art === 'gewicht' || st.art === 'saetze' || st.nurEine ? [] : [OPT.alle]).concat([OPT.ab]));
  if (st.schritt === 'woche') return b('Trainierst du schon mindestens ' + WOCHEN_DE[st.frist] + ' Wochen mit deinem jetzigen Plan?', [OPT.wocheJa, OPT.wocheNein, OPT.ab]);
  if (st.schritt === 'training') return b('Hast du in den letzten zwei Wochen mindestens zweimal trainiert?', [OPT.trainingJa, OPT.trainingNein, OPT.ab]);
  if (st.schritt === 'sauber') return b('Hast du ' + (u ? 'bei ' + u : 'bei deinen Übungen') + ' in den letzten zwei Trainings alle Wiederholungen sauber geschafft?', [OPT.sauberJa, OPT.sauberNein, OPT.ab]);
  if (st.schritt === 'kg') return b('Mit welchem Gewicht trainierst du ' + u + ' gerade? Schreib mir einfach die Zahl, zum Beispiel „40 kg“.', [OPT.kgWeiss, OPT.ab]);
  if (st.schritt === 'reserve') return b('Hättest du am Ende noch 1–2 Wiederholungen mehr geschafft?', [OPT.reserveJa, OPT.reserveNein, OPT.ab]);
  return b(st.vorschlagText, [OPT.ja, OPT.nein]);
}
function naechster(st) {
  if (st.key === undefined) return 'uebung';
  if (st.woche !== true) return 'woche';
  if (st.training !== true) return 'training';
  if (st.sauber !== true) return 'sauber';
  if (st.kg === undefined && st.key && st.mitGewicht.indexOf(st.key) >= 0) return 'kg';
  if (st.reserve !== true) return 'reserve';
  return 'ja';
}
const kgText = (g) => 'Gewicht bei „' + g.uebung + '“: von ' + S.zahl(g.von) + ' kg auf höchstens ' + S.zahl(g.bis) + ' kg. Das stellst du selbst am Gerät ein. Ist die nächste Stufe dort größer, bleib beim jetzigen Gewicht.';
const HINWEIS = { erst_wdh: 'Wir steigern zuerst die Wiederholungen. Danach ist das Gewicht dran.', satz_passt_nicht: 'Ein weiterer Satz passt hier nicht mehr in deinen Plan. Deshalb schlage ich dir diesen Schritt vor:' };

/** Alle Antworten da → Vorschlag oder Ende */
async function vorschlagen(id, st) {
  const v = S.vorschlag({ w: st.w, key: st.key, art: st.art, kg: st.kg });
  if (v.typ === 'nein') {
    if (v.grund === 'eine_uebung' && !st.nurEine) { delete st.key; st.nurEine = true; st.schritt = 'uebung'; ['sauber', 'reserve', 'kg'].forEach((f) => { delete st[f]; }); await merke(id, st); return frage(st, 'Den nächsten Schritt plane ich hier nur für eine einzelne Übung.'); }
    return ende(id, v.grund === 'pause' ? TXT.pauseGrenze : (st.key && st.mitGewicht.indexOf(st.key) >= 0 && st.kg == null ? TXT.grenzeKg : TXT.grenze), 'grenze');
  }
  const z = await zaehler(id); const jetzt = D.jetzt(); const nach = S.LEICHT_WOCHEN[st.niveau];
  if (!z.leichtAb) z.leichtAb = st.seit || jetzt - st.frist * WOCHE;
  const leicht = nach && jetzt - z.leichtAb >= nach * WOCHE ? 'Tipp vorab: Nach so vielen Wochen tut eine leichtere Woche gut, also überall ein Satz weniger und etwa 10 % weniger Gewicht. Dein Plan bleibt dafür stehen.' : '';
  if (leicht) z.leichtAb = jetzt;
  if (v.typ === 'tipp') z.letzte = jetzt;   // nur das Gewicht am Gerät: der Plan bleibt unverändert
  await zaehlerSetzen(id, z);
  if (v.typ === 'tipp') return ende(id, [leicht, v.hinweis === 'satz_passt_nicht' ? HINWEIS.satz_passt_nicht : 'Stark, dann ist jetzt das Gewicht dran. 💪', kgText(v.kg), 'Die Wiederholungen bleiben gleich, an deinem Plan ändert sich nichts. Klappt es nicht sauber, geh wieder zurück.'].filter(Boolean).join('\n\n'), 'gewicht_tipp');
  st.neu = v.w; st.zeilen = v.zeilen; st.schritt = 'ja'; st.nv = 0;
  st.vorschlagText = [leicht, HINWEIS[v.hinweis] || 'Stark, dann gehen wir einen kleinen Schritt weiter:', v.zeilen.map((x) => '• ' + x).join('\n'), v.kg ? 'Dazu das ' + kgText(v.kg) : 'Alles andere bleibt gleich.',
    'Der neue Plan ersetzt deinen jetzigen in der Technogym-App. Hast du dort selbst Gewichte eingetragen, notier sie dir kurz, sie können dabei zurückgesetzt werden.', 'Soll ich das in deinen Plan übernehmen?'].filter(Boolean).join('\n\n');
  if (!(await merke(id, st))) return ende(id, TXT.fehler, 'fehler');
  await bump('vorschlag');
  return frage(st);
}
async function weiter(id, st) {
  const s = naechster(st); if (s === 'ja') return vorschlagen(id, st);
  st.schritt = s; st.nv = 0; return (await merke(id, st)) ? frage(st) : { text: TXT.fehler };
}
async function ende(id, text, zahl) { await vergiss(id); if (zahl) await bump(zahl); return { text: text }; }

// ── Start: Schutzprüfungen vor der ersten Frage ──
function chatHinweis(o, pruefer) {   // eigene Nachrichten der letzten 14 Tage
  const ab = D.jetzt() - 14 * TAG;
  return [o.text].concat((Array.isArray(o.messages) ? o.messages : []).filter((m) => m && m.from === 'member' && m.text && (!Number(m.at) || Number(m.at) >= ab)).slice(-25).map((m) => m.text)).some(pruefer);
}
/** Beschwerden bekannt? → Text zum Beenden oder null. Nicht lesbar = lieber nicht steigern (aber nichts behaupten). */
async function beschwerdeStopp(o) {
  if (chatHinweis(o, verlaufBeschwerde)) return TXT.beschwerden;
  const b = await sicher(() => D.beschwerden(o.memberId, o.phone), null);
  return b === true ? TXT.beschwerden : b === false ? null : TXT.unklar;
}
async function teamWunsch(o) {
  if (!o.vorgangId) return false;
  try { const I = require('./inbox'); await I.addNote(o.memberId, o.vorgangId, { author: 'Lena', text: 'Mitglied möchte im Trainingsplan steigern. Lena hat nichts geändert, weil sie diesen Plan nicht exakt nachbauen kann (z. B. persönlicher Plan vom Team). Bitte bei Gelegenheit mit dem Mitglied anschauen.' }); await I.alertTeam(o.memberId, o.vorgangId, { code: 'plan', notiz: 'Wunsch: Trainingsplan steigern' }); return true; } catch (e) { return false; }
}
const datum = (ms) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).format(new Date(ms));
function fristText(frist, ab, nachSchritt) { return (nachSchritt ? 'Dein letzter Schritt ist noch frisch. ' : 'Dein Plan ist noch recht frisch. ') + 'Damit sich dein Körper daran gewöhnt, steigern wir frühestens nach ' + WOCHEN_DE[frist] + ' Wochen, bei dir also ab dem ' + datum(ab) + '. Schreib mir dann einfach nochmal. 💪'; }
async function start(o, art) {
  const id = o.memberId; await vergiss(id); await bump('start');
  const bs = await beschwerdeStopp(o); if (bs) return ende(id, bs, 'stop_beschwerden');
  if (chatHinweis(o, verlaufPause)) return ende(id, TXT.pause, 'stop_pause');
  const [pl, tg, ruhe] = await Promise.all([sicher(() => D.plan(id), null), sicher(() => D.tage(id), null), sicher(() => D.ruhezeit(id), false)]);
  if (ruhe) return ende(id, TXT.pause, 'stop_pause');
  if (!pl) return ende(id, TXT.keinPlan, 'kein_plan');
  const a = await sicher(() => ausgang(pl.name), null);
  if (a && a.schonend) return ende(id, TXT.beschwerden, 'stop_beschwerden');
  if (!a) return ende(id, (await teamWunsch(o)) ? TXT.trainer : TXT.trainerOhne, 'trainer');
  const ab = new Date(D.jetzt() - PAUSE_TAGE * TAG).toISOString().slice(0, 10);
  const zahl = tg ? new Set(tg.tage.filter((d) => String(d) >= ab)).size : 0;
  if (tg && tg.sicher && zahl < 2) return ende(id, TXT.pause, 'stop_pause');
  const p = S.plan(a.w); const frist = S.FRIST_WOCHEN[p.niveau]; const z = await zaehler(id);
  const planAb = await sicher(() => planSeit(id, a.prog), null); const seit = Math.max(planAb || 0, Number(z.letzte) || 0) || null;
  if (seit && D.jetzt() - seit < frist * WOCHE) return ende(id, fristText(frist, seit + frist * WOCHE, !!z.letzte && z.letzte >= (planAb || 0)), 'stop_frist');
  const ue = S.uebungen(p); const st = { art: art, plan: pl.name, prog: a.prog, w: a.w, niveau: p.niveau, frist: frist, seit: seit, keys: ue.map((x) => x.key), mitGewicht: ue.filter((x) => x.last).map((x) => x.key), at: D.jetzt() };
  if (planAb) st.woche = true;   // nur wenn der Beginn DIESES Plans bekannt ist, sonst fragen
  if (zahl >= 2) st.training = true;
  const u = uebungAus(o.text, st.keys);
  if (u.key) st.key = u.key;
  else if (/\b(?:alle\w*|gesamte[nr]?|ganze[nrs]?|ueberall|insgesamt)\b/.test(norm(o.text)) && art !== 'gewicht' && art !== 'saetze') st.key = null;
  return weiter(id, st);
}

// ── Antwort deuten: Knopf, Nummer, klares Ja/Nein; sonst die gemeinsame KI-Deutung (nie beim letzten Ja) ──
/** Nur ein Ja ohne Einschränkung: „Ja, einmal“ oder „Ja, bis auf den letzten Satz“ fragt Lena nach. */
function reinesJa(t, schritt) {
  const w = t.split(' ').filter(Boolean); const mehr = schritt === 'reserve' ? ['1', '2', 'eine', 'zwei', 'ein', 'paar', 'mehr', 'drin'] : [];
  const ok = ['ja', 'jo', 'jep', 'jap', 'jup', 'yes', 'klar', 'na', 'genau', 'sicher', 'gern', 'gerne', 'immer', 'alle', 'alles', 'sauber', 'geschafft', 'habe', 'hab', 'ich', 'auf', 'jeden', 'fall', 'definitiv', 'bitte', 'danke', 'locker', 'problemlos', 'das', 'war', 'ging', 'gingen', 'noch', 'schon', 'laenger', 'stimmt', 'natuerlich', 'logisch'].concat(mehr);
  return w.length > 0 && w.every((x) => ok.indexOf(x) >= 0);
}
const ANDERES = /\b(?:termin\w*|trainer\w*|vertrag\w*|kuendig\w*|gekuendigt|mitgliedschaft|beitrag\w*|rechnung\w*|abbuch\w*|abgebucht|bezahl\w*|oeffnungszeit\w*|geoeffnet|kurse?|gutschein\w*|probetraining|adresse|iban|konto|chip|karte|ruhezeit|storn\w*|absag\w*|verschieb\w*)\b/;
async function wahl(st, text, f) {
  const t = norm(text); const i = f.options.findIndex((x) => norm(x) === t); if (i >= 0) return f.options[i];
  if (/^(?:abbrechen|abbruch|stopp?|vergiss es|egal|lass (?:es|mal|gut sein))$/.test(t)) return st.schritt === 'ja' ? OPT.nein : OPT.ab;
  const nr = /^(\d)[.)]?$/.exec(String(text).trim()); if (nr && f.options[Number(nr[1]) - 1]) return f.options[Number(nr[1]) - 1];
  if (st.schritt === 'ja') { const e = JN.einwilligung(text); return e === 'ja' ? OPT.ja : e === 'nein' ? OPT.nein : null; }
  if (st.schritt === 'uebung') return /\b(?:alle|allen|ueberall)\b/.test(t) && f.options.indexOf(OPT.alle) >= 0 ? OPT.alle : null;
  if (st.schritt === 'kg') return /\b(?:weiss|keine ahnung|unterschiedlich)\b/.test(t) && !/\d/.test(t) ? OPT.kgWeiss : null;
  if (st.schritt === 'reserve' && /\b(?:am limit|nichts mehr|mehr ging nicht|keine mehr|keine einzige)\b/.test(t)) return f.options[1];
  if (st.schritt === 'sauber' && /\b(?:nicht (?:ganz|alle|immer|sauber)|teilweise|manchmal|fast)\b/.test(t)) return f.options[1];
  const j = JN.deute(text); if (j === 'ja' && reinesJa(t, st.schritt)) return f.options[0]; if (j === 'nein') return f.options[1];
  try { const V = require('./waVerstehen'); if (V.on()) { const d = await V.deuten({ ablauf: 'plan_progression', frage: f.text, optionen: f.options, text: text }); if (d && d.art === 'option' && d.option > 0 && f.options[d.option] != null) return f.options[d.option]; if (d && d.art === 'stopp') return OPT.ab; } } catch (e) {}
  return null;
}
/** War unsere Frage wirklich das Letzte, was Lena geschrieben hat? Nicht nachsehbar = nein. */
function frageSteht(o, f) {
  const l = (Array.isArray(o.messages) ? o.messages : []).filter((m) => m && m.from === 'team' && m.text); if (!l.length) return false;
  return String(l[l.length - 1].text).indexOf(f.text.slice(-60).trim()) >= 0;
}
/** Knopftexte, die nur hier vorkommen – „Nein“ und „Abbrechen“ können auch zu einer anderen Frage gehören */
function eindeutigerKnopf(text, f) { const t = norm(text); return f.options.some((x) => norm(x) === t && x !== OPT.trainingNein && x !== OPT.ab); }
async function antwort(o, st) {
  const id = o.memberId; const text = String(o.text || '');
  const f = frage(st); const knopf = eindeutigerKnopf(text, f); const heikel = beschwerdeText(text) || pauseText(text);
  if (!knopf) {
    if (ANDERES.test(norm(text))) { await vergiss(id); return null; }   // anderes Anliegen (Termin, Vertrag …) geht immer vor
    if (!frageSteht(o, f) || /\?/.test(text)) { if (heikel && (verlaufBeschwerde(text) || verlaufPause(text))) await vergiss(id); return null; }   // dazwischen etwas anderes oder Zwischenfrage: ein „Ja“ gehört dann nicht zu uns
  }
  if (beschwerdeText(text)) return ende(id, TXT.beschwerden, 'stop_beschwerden');
  if (pauseText(text)) return ende(id, TXT.pause, 'stop_pause');
  const w = await wahl(st, text, f);
  if (w === OPT.ab || w === OPT.nein) return ende(id, TXT.ende, 'nein');
  if (st.schritt === 'ja') { if (w === OPT.ja) return bestaetigt(o, st); }
  else if (st.schritt === 'uebung') {
    if (w === OPT.alle) { st.key = null; return weiter(id, st); }
    const u = uebungAus(text, st.keys); if (u.key) { st.key = u.key; return weiter(id, st); }
    if (u.mehrere) return frage(st, 'Welche davon meinst du genau: ' + u.mehrere.map(S.name).join(' oder ') + '?');
  } else if (st.schritt === 'kg') {
    if (w === OPT.kgWeiss) { st.kg = null; return weiter(id, st); }
    const kg = kgAus(text); if (kg) { st.kg = kg; return weiter(id, st); }
  } else if (w) {
    if (w === f.options[0]) { st[st.schritt] = true; return weiter(id, st); }
    if (st.schritt === 'woche') return ende(id, 'Dann bleib noch etwas bei deinem jetzigen Plan. Wir steigern frühestens nach ' + WOCHEN_DE[st.frist] + ' Wochen. Schreib mir dann einfach nochmal. 💪', 'stop_frist');
    if (st.schritt === 'training') return ende(id, TXT.pause, 'stop_pause');
    if (st.schritt === 'reserve') return ende(id, TXT.limit, 'limit');
    return nichtGeschafft(id, st);
  }
  if (detect(text) || norm(text).split(' ').length > 8) return null;   // neuer Wunsch oder längerer Text: normaler Weg, die Frage bleibt offen
  st.nv = (st.nv || 0) + 1;
  if (st.nv >= 2) { await vergiss(id); return null; }
  await merke(id, st); return frage(st, 'Das habe ich nicht ganz verstanden.');
}
async function nichtGeschafft(id, st) {
  const z = await zaehler(id); const k = st.key || 'alle'; z.nicht = z.nicht || {}; const n = (z.nicht[k] || 0) + 1; z.nicht[k] = n >= 2 ? 0 : n; await zaehlerSetzen(id, z);
  if (n < 2) return ende(id, TXT.nicht1, 'nicht_geschafft');
  return ende(id, 'Dann machen wir es dir etwas leichter: Nimm ' + (st.key ? 'bei „' + S.name(st.key) + '“ ' : '') + '5–10 % weniger Gewicht, bis alle Wiederholungen sauber klappen. Dein Plan bleibt, wie er ist. 💪', 'leichter_tipp');
}

// ── Eindeutiges Ja → erst jetzt anlegen und zuweisen ──
async function bestaetigt(o, st) {
  const id = o.memberId;
  if ((await KV.set(LOCK(id), '1', 300, { nx: true })) !== true) return { text: TXT.laeuft };
  await vergiss(id);
  return { ausfuehren: async () => { try { return await uebernehmen(o, st); } catch (e) { log({ ev: 'fehler', name: String(e && e.name) }); await bump('fehler'); return { text: TXT.fehler }; } finally { await KV.del(LOCK(id)); } } };
}
function urPlan(basis) { const TP = require('./waTrainingsplan'); return TP.KAT.basis.concat(TP.KAT.individuell).find((x) => S.basisId(x) === basis) || null; }
async function uebernehmen(o, st) {
  const id = o.memberId; const TP = require('./waTrainingsplan');
  const bs = await beschwerdeStopp(o); if (bs) { await bump('stop_beschwerden'); return { text: bs }; }
  if (chatHinweis(o, verlaufPause)) { await bump('stop_pause'); return { text: TXT.pause }; }
  const jetzt = await sicher(() => D.plan(id), null); if (!jetzt) return { text: TXT.fehler }; if (jetzt.name !== st.plan) return { text: TXT.geaendert };
  const ur = st.neu.basis && !st.neu.progression ? urPlan(st.neu.basis) : null;   // alles zurück auf Start = der ursprüngliche Plan
  const r = ur ? { ok: true, prog: ur.prog, plan: ur.name } : await TP.planIndividuell({ memberId: id, vorgangId: o.vorgangId || null, input: st.neu, verified: true, direkt: true, aendern: true });
  if (!r || !r.ok || !r.prog) { await bump('fehler'); return { text: (r && (r.message || r.antwortText)) || TXT.fehler }; }
  const a = await require('./waAgent').planFlowStep({ memberId: id, vorgangId: o.vorgangId || null, verified: o.verified === true, planOk: true }, { kind: 'confirm', mode: 'direct', prog: r.prog, name: r.plan, still: r.neu === true });
  const ok = !!(a && a.ok === true);
  const z = await zaehler(id); z.nicht = {}; if (ok) z.letzte = D.jetzt(); await zaehlerSetzen(id, z);
  await notiz(o, st, r.plan, ok); await bump(ok ? 'uebernommen' : 'eintrag_offen');
  return { text: String((a && a.text) || TXT.fehler) + (ok ? '\n\nNeu: ' + st.zeilen.join(' · ') : '') };
}
// Trainer-Notiz: nur Plan-Inhalt, keine Gesundheitsangaben und keine genannten Gewichte
async function notiz(o, st, planNeu, ok) {
  if (!o.vorgangId) return;
  try { await require('./inbox').addNote(o.memberId, o.vorgangId, { author: 'Lena', text: 'Trainingsplan auf Wunsch gesteigert (Mitglied hat ausdrücklich Ja gesagt): ' + st.zeilen.join('; ') + '. Neue Fassung „' + planNeu + '“, vorher „' + st.plan + '“. ' + (ok ? 'Liegt in der Technogym-App.' : 'Der Eintrag in die App ist noch nicht bestätigt.') }); } catch (e) {}
}

/**
 * Eingang jeder Textnachricht (waAssistant, vor allen Plan-Wegen). o = { memberId, phone, text, vorgangId, verified, messages }
 * → null (nicht zuständig) | { text, options? } | { ausfuehren } (dauert, erst nach dem Ja). Wirft nie.
 */
async function eingang(o) {
  try {
    if (!o || o.memberId == null || !o.text || !on(o.phone)) return null;
    const TP = require('./waTrainingsplan'); if (TP.indivMode() !== 'direkt' || !TP.assignConfigured()) return null;
    const st = await lade(o.memberId); const art = detect(o.text);
    if (st) { const a = await antwort(o, st); if (a) return a; }
    else {
      const t = norm(o.text);
      if (t === norm(OPT.nein)) return { text: TXT.ende };
      if (t === norm(OPT.ja)) return { text: (await KV.get(LOCK(o.memberId))) ? TXT.laeuft : TXT.veraltet };   // alter Knopf: nie als Ja auf etwas anderes werten
    }
    return art ? await start(o, art) : null;
  } catch (e) { log({ ev: 'eingang_fehler', name: String(e && e.name) }); return null; }
}

module.exports = { on, stufe, detect, beschwerdeText, pauseText, uebungAus, kgAus, eingang, ausgang, KEY, ZKEY, LOCK, OPT, TXT, D };
