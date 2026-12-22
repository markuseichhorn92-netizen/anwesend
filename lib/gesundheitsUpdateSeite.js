'use strict';
/**
 * A-0588 persönliche Seite vor der Trainingsplanung (/g/<Code>, ausgeliefert von api/gesundheits-update.js).
 * Exportiert die fertige Seite als Text. Sie ist für jeden Link gleich und enthält keine Daten. Alles ist eingebettet (CSP nicht lockern).
 * Aussehen und Körperfigur nach der freigegebenen Vorlage des Vorab-Fragebogens (A-0567/A-0569, Variante A).
 */
const { LOGO_PFAD } = require('./ptErgebnisBilder');
const { definition } = require('./privacy');
const { EINW_VERSION, EINW_TYP, NEU } = require('./waGesundheitsUpdate');

const CSS = `
:root{color-scheme:light;--petrol:#0B3341;--tk:#0e6a7d;--tint:#e3f3f6;--ink:#15222a;--sek:#4a5f67;--linie:#b7c9ce;--grund:#f4f8f9;--koralle:#C8432F}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--grund);color:var(--ink);font:400 1.125rem/1.45 Outfit,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;-webkit-tap-highlight-color:transparent;overflow-wrap:break-word}
button,textarea,input{font:inherit;color:inherit}button{cursor:pointer;touch-action:manipulation}
:focus-visible{outline:3px solid var(--koralle);outline-offset:3px}h1:focus,main:focus{outline:none}[hidden]{display:none!important}
.app{max-width:540px;margin:0 auto;min-height:100dvh;display:flex;flex-direction:column}
header{background:var(--petrol);padding:14px 20px;min-height:56px;display:flex;align-items:center}header svg{height:26px;width:auto;display:block}
main{flex:1;padding:24px 20px 28px}
h1{font-size:1.7rem;line-height:1.18;font-weight:650;letter-spacing:-.01em;margin:0 0 10px;text-wrap:balance}
h2{font-size:1.2rem;font-weight:600;margin:28px 0 10px}p{margin:0 0 14px}.hilfe,.klein{color:var(--sek)}.klein{font-size:1rem}
.info{background:var(--tint);border-radius:14px;padding:16px 18px;margin:0 0 20px}.info p:last-child{margin:0}
.hinweis{background:#fff3df;border-radius:14px;padding:16px 18px;margin:20px 0}.hinweis p:last-child{margin:0}
.fehler{background:#fdeae7;color:#8c2718;border-radius:14px;padding:14px 18px;margin:18px 0 0}
.stapel{display:grid;gap:12px;margin-top:22px}
.vor,.zur{width:100%;min-height:58px;padding:10px 18px;border-radius:14px;font-weight:600;border:2px solid var(--koralle)}
.vor{background:var(--koralle);color:#fff}.vor:active{background:#a93625}.zur{background:#fff;border-color:var(--linie)}.zur:active{background:var(--tint)}
button[disabled]{background:#dfe8eb;border-color:#dfe8eb;color:#4a5f67;cursor:default}
.link{background:none;border:0;color:var(--tk);font-weight:600;text-decoration:underline;text-underline-offset:4px;min-height:48px;padding:0 6px}.weg{color:#a83222}
label{font-weight:600;display:block;margin:16px 0 6px}
input[type=text],textarea{width:100%;min-height:58px;border:2px solid var(--linie);border-radius:14px;background:#fff;padding:14px 16px}textarea{min-height:92px;resize:vertical}
input:focus,textarea:focus{border-color:var(--tk);outline:2px solid var(--tk);outline-offset:0}
.code{font-size:1.6rem;letter-spacing:.3em;font-variant-numeric:tabular-nums}
.kreuz{display:flex;gap:14px;align-items:flex-start;width:100%;text-align:left;background:#fff;border:2px solid var(--linie);border-radius:14px;padding:16px;font-weight:400}
.kreuz i{flex:none;width:28px;height:28px;border:2px solid #78929a;border-radius:8px;display:grid;place-items:center}.kreuz svg{width:18px;opacity:0}
.kreuz[aria-checked=true]{background:var(--tint);border-color:var(--tk)}.kreuz[aria-checked=true] i{background:var(--tk);border-color:var(--tk)}.kreuz[aria-checked=true] svg{opacity:1}
.karte{background:#fff;border:2px solid var(--linie);border-radius:14px;padding:14px 16px;margin:0 0 12px}.karte b{font-weight:600}.karte p{margin:2px 0 0}
.karte.neu{border-color:var(--koralle)}.karte.raus b{text-decoration:line-through}
.chips{display:grid;grid-template-columns:repeat(auto-fit,minmax(6.4rem,1fr));gap:8px;margin-top:12px}
.chip{min-height:50px;padding:6px 8px;background:#fff;border:2px solid var(--linie);border-radius:12px;font-weight:500;font-size:1rem;line-height:1.2}
.chip[aria-pressed=true]{background:var(--tint);border-color:var(--tk);font-weight:600}
.um{display:grid;grid-template-columns:1fr 1fr;background:#dcebee;border-radius:14px;padding:4px;margin-bottom:6px}
.um button{min-height:50px;border:0;border-radius:11px;background:none;font-weight:550}.um [aria-pressed=true]{background:#fff;box-shadow:0 1px 4px #0b334130}
.fig{display:block;width:100%;max-width:400px;margin:0 auto 12px;height:auto;user-select:none;-webkit-user-select:none}.fig.tipp{cursor:pointer;touch-action:manipulation}
.fig .haut{fill:#c5dde3}.fig .seite{font-size:15px;fill:var(--sek)}
.fig .p{fill:#fff;stroke:var(--tk);stroke-width:2.5}.fig .an .p{fill:var(--koralle);stroke:#fff}.fig .alt .p{fill:var(--tk);stroke:#fff}.fig .aus .p{fill:#fff;stroke:#78929a;stroke-dasharray:4 3}
.fig .z{outline:none}.fig .z:focus-visible .p{stroke:var(--koralle);stroke-width:5}
.fig .z text{font-size:14px;font-weight:550;fill:var(--petrol);text-anchor:middle}.fig .an text,.fig .alt text{fill:#fff}
.fig .l{font-size:15.5px;font-weight:500;fill:var(--ink)}.fig line{stroke:#5f8390;stroke-width:1.2}
.leg{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:1rem;color:var(--sek);margin:0 0 16px}.leg span::before{content:"";display:inline-block;width:13px;height:13px;border-radius:50%;margin-right:7px;background:var(--tk);vertical-align:-1px}.leg .n::before{background:var(--koralle)}
dl{margin:0}.zeile{padding:12px 0;border-bottom:1px solid #cfdde1}.zeile dt{color:var(--sek);font-size:1rem}.zeile dd{margin:2px 0 0;font-weight:500}
details{margin:20px 0 0;font-size:1rem}summary{color:var(--tk);font-weight:600;min-height:48px;display:flex;align-items:center;cursor:pointer}
.lauf{height:6px;border-radius:9px;background:#d5e3e7;overflow:hidden;margin:18px 0}.lauf i{display:block;height:100%;width:35%;background:var(--tk);border-radius:9px;animation:lauf 1.6s ease-in-out infinite alternate}@keyframes lauf{to{transform:translateX(186%)}}
.fuss{font-size:.94rem;color:var(--sek);text-align:center;padding:10px 20px 18px;margin:0}.fuss a{color:var(--tk);display:inline-block;padding:6px 2px}
.nurleser{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`.trim();

/* eslint-disable no-undef */
/** Läuft im Browser. W = { einwText, einwVersion, namen } */
function start(W) {
  const $ = (id) => document.getElementById(id), haupt = $('haupt');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TEL = '<a href="tel:+49651308524">0651 308524</a>';
  let wer = {}, sitzung = '', mail = '', bestaetigt = false, st = null, abrufbar = false, seite = '', fehler = '', laeuft = false, ansicht = 'hinten', kreuz = false, antwort = null, ausCode = false;
  let d = leer();
  function leer() { return { punkte: {}, andere: '', herz: '', medis: '', medisText: '', schwanger: '', op: '', frei: '' }; }
  const alt = () => (st && st.stellen) || [];

  const GRUND = {
    datum: 'Bitte gib dein Geburtsdatum so ein: Tag, Monat, Jahr, zum Beispiel 24.03.1975.', geburtsdatum: 'Das Geburtsdatum passt nicht zu diesem Link. Bitte prüfe es noch einmal.',
    code_format: 'Der Code hat 6 Ziffern.', code_falsch: 'Der Code stimmt nicht. Bitte prüfe ihn noch einmal.', code_abgelaufen: 'Der Code ist abgelaufen. Lass dir bitte einen neuen schicken.',
    code_zu_oft: 'Das waren zu viele Versuche. Lass dir bitte einen neuen Code schicken.', zu_viele_codes: 'Wir haben dir schon mehrere Codes geschickt. Bitte versuche es in einer Stunde noch einmal.',
    code_versand: 'Der Code konnte gerade nicht verschickt werden.', einwilligung: 'Bitte setze zuerst das Häkchen.', leer: 'Es ist noch nichts ausgefüllt.', loeschen: 'Das Löschen hat gerade nicht geklappt. Bitte versuche es gleich noch einmal.',
    schon: 'Zu diesem Termin liegen schon Angaben vor. Wenn du sie ändern möchtest, geh auf „Ansehen oder ändern“.',
  };
  const ENDE = {
    abgelaufen: ['Dieser Link ist abgelaufen', 'Sag deinem Trainer einfach vor Ort Bescheid, wenn sich etwas geändert hat.'], abgesagt: ['Dieser Termin ist nicht mehr eingetragen', 'Zu einem neuen Termin bekommst du einen neuen Link.'],
    unbekannt: ['Diesen Link kennen wir nicht', 'Bitte öffne den Link direkt aus deiner Termin-Nachricht.'], aus: ['Die Seite ist gerade nicht verfügbar', 'Sag deinem Trainer einfach vor Ort Bescheid, wenn sich etwas geändert hat.'],
    zu_oft: ['Das waren sehr viele Aufrufe', 'Bitte versuche es in einer Stunde noch einmal.'], gesperrt: ['Zu viele Versuche', 'Zu deinem Schutz geht es hier erst morgen weiter. Sag deinem Trainer sonst einfach vor Ort Bescheid.'],
    unter18: ['Das besprechen wir vor Ort', 'Dein Trainer geht die Fragen beim Termin mit dir durch.'], sitzung: ['Die Seite war zu lange offen', 'Zu deinem Schutz melden wir dich nach 30 Minuten ab. Bitte fang noch einmal an.'],
  };
  function post(aktion, mehr) {
    return fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ aktion, sitzung }, mehr)), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then((r) => r.json()).catch(() => ({ ok: false, grund: 'netz' }));
  }
  /** Anfrage mit gesperrten Knöpfen; Fehler landen auf der Seite. */
  async function tun(aktion, mehr) {
    if (laeuft) return { ok: false, still: true };
    laeuft = true; fehler = ''; haupt.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const r = await post(aktion, mehr); laeuft = false;
    if (!r.ok && ENDE[r.grund]) { ende(r.grund); return { ok: false, still: true }; }
    if (!r.ok) fehler = GRUND[r.grund] || 'Das hat gerade nicht geklappt. Bitte versuche es noch einmal.';
    return r;
  }
  function ende(g) { const e = ENDE[g]; tafel = [e[0], '<p>' + e[1] + '</p><p>Fragen? Ruf uns an: ' + TEL + '</p>' + (g === 'sitzung' ? '<div class="stapel"><button type="button" class="vor" data-x="neuladen">Neu anfangen</button></div>' : '')]; zeig('tafel'); }
  let tafel = ['', ''];

  // ── Körperfigur: eine Hälfte gezeichnet, andere gespiegelt (Vorlage A-0567) ──
  const HALB = 'M119.5 58H132C132 74 134 80 143 84C159 89 172 92 179 104C189 118 195 140 200 160C206 182 215 206 220 226C226 236 229 248 226 257C222 266 214 264 212 256C210 247 207 240 205 232C197 210 188 192 182 174C176 158 169 144 165 134C163 152 158 168 157 184C156 200 163 214 165 232C167 262 163 296 157 326C160 350 159 374 154 402C151 420 149 434 149 446C152 456 160 462 162 468C162 475 141 475 135 470C132 462 134 452 134 444C130 412 129 380 132 352C133 338 132 330 131 322C129 296 125 272 121 252H119.5Z';
  const PKT = { Shoulder: [171, 108], Elbow: [190, 170], Wrist: [212, 232], Hip: [147, 238], Knee: [144, 336], Ankle: [141, 444] };
  const MITTE = { 'gelenk:CervicalVertebra': [120, 74], 'gelenk:ThoracicVertebra': [120, 126], 'muskel:LowerBack': [120, 186] };
  const LAB = { Nacken: [62, 120, 74, 1], Schulter: [108, 171, 108], Ellbogen: [170, 190, 170], Handgelenk: [232, 212, 232], 'Hüfte': [290, 147, 238], Knie: [336, 144, 336], Sprunggelenk: [444, 141, 444] };
  // Weitere MyWellness-Stellen (nur Anzeige vorhandener Einträge): [x, y, v = vorn / h = hinten]; Seiten werden gespiegelt
  const MEHR = { Arm: [180, 146, 'v'], Pelvis: [120, 232, 'v'], Forearm: [201, 202, 'v'], Femur: [147, 285, 'v'], RibCage: [120, 140, 'v'], Hand: [220, 254, 'v'], Heel: [142, 464, 'h'], TibiaFibula: [144, 392, 'v'], Mandible: [120, 56, 'v'], Foot: [151, 466, 'v'],
    LumbarVertebra: [120, 200, 'h'], SacralVertebra: [120, 222, 'h'], Scapula: [148, 122, 'h'], Clavicle: [143, 92, 'v'], Skull: [120, 18, 'v'], Trapezius: [138, 88, 'h'], Deltoid: [176, 118, 'v'], Paravertebral: [132, 158, 'h'], Tricep: [183, 148, 'h'], UpperBack: [148, 148, 'h'],
    Gluteus: [140, 246, 'h'], Hamstring: [146, 295, 'h'], Calf: [146, 378, 'h'], AchillesTendon: [142, 424, 'h'], RotatorCuff: [160, 102, 'h'], Pectoral: [143, 122, 'v'], Bicep: [181, 148, 'v'], Oblique: [145, 190, 'v'], Abdominals: [120, 186, 'v'], Quadricep: [146, 285, 'v'],
    Adductor: [131, 268, 'v'], Peroneus: [151, 392, 'v'], Iliopsoas: [138, 222, 'v'], TibialisAnterior: [143, 376, 'v'] };
  function zonen() {
    const z = [], h = ansicht === 'hinten';
    if (h) for (const id in MITTE) z.push({ id, x: MITTE[id][0], y: MITTE[id][1], feld: id !== 'gelenk:CervicalVertebra' });
    for (const k in PKT) { const p = PKT[k]; z.push({ id: 'gelenk:' + k + (h ? 'Right' : 'Left'), x: p[0], y: p[1] }, { id: 'gelenk:' + k + (h ? 'Left' : 'Right'), x: 240 - p[0], y: p[1] }); }
    return z;
  }
  /** Weitere Einträge, die keine antippbare Stelle haben: Punkt an der passenden Körperstelle. */
  function punkte() {
    const h = ansicht === 'hinten', out = [];
    alt().forEach((e) => {
      if (W.namen[e.id]) return;
      const m = /^(?:gelenk|muskel):(.+?)(Left|Right)?$/.exec(e.id), p = m && MEHR[m[1]];
      if (!p || (p[2] === 'h') !== h) return;
      out.push({ id: e.id, x: m[2] && (m[2] === 'Right') !== h ? 240 - p[0] : p[0], y: p[1] });
    });
    return out;
  }
  const istAlt = (id) => alt().some((e) => e.id === id);
  const farbe = (id) => { const p = d.punkte[id]; return istAlt(id) ? (p && p.was === 'weg' ? 'aus' : p ? 'an' : 'alt') : p ? 'an' : ''; };
  const name = (id) => { const e = alt().find((x) => x.id === id); return e ? e.name : W.namen[id] || ''; };
  function figur(tipp) {
    const h = ansicht === 'hinten';
    let s = '<svg class="fig' + (tipp ? ' tipp' : '') + '" viewBox="0 0 356 484" role="group" aria-label="Körperfigur von ' + ansicht + '"><g class="haut"><ellipse cx="120" cy="36" rx="21" ry="27"/><path d="' + HALB + '"/><path d="' + HALB + '" transform="translate(240 0) scale(-1 1)"/></g>'
      + (h ? '<path d="M99 36C98 2 142 2 141 36C139 54 101 54 99 36Z" fill="#9fc3cc"/>' : '<path d="M99 32C99 2 141 2 141 32C132 20 108 20 99 32Z" fill="#9fc3cc"/><g fill="#4f7885"><circle cx="112" cy="37" r="2"/><circle cx="128" cy="37" r="2"/></g><path d="M113 49Q120 54 127 49" fill="none" stroke="#4f7885" stroke-width="2" stroke-linecap="round"/>')
      + '<text class="seite" x="6" y="34">' + (h ? 'links' : 'rechts') + '</text><text class="seite" x="186" y="34">' + (h ? 'rechts' : 'links') + '</text>';
    for (const k in LAB) { const l = LAB[k]; if (l[3] && !h) continue; s += '<line x1="' + l[1] + '" y1="' + l[2] + '" x2="256" y2="' + l[0] + '"/><text class="l" x="262" y="' + (l[0] + 5) + '">' + k + '</text>'; }
    zonen().forEach((z) => {
      const f = farbe(z.id), attr = tipp ? ' role="button" tabindex="0" data-zone="' + z.id + '" aria-pressed="' + !!f + '" aria-label="' + esc(name(z.id)) + '"' : '';
      if (!tipp && !f) return;
      s += '<g class="z ' + f + '"' + attr + '>' + (z.feld ? '<rect class="p" x="' + (z.x - 31) + '" y="' + (z.y - 24) + '" width="62" height="48" rx="14"/><text x="' + z.x + '" y="' + (z.y - 3) + '">Rücken</text><text x="' + z.x + '" y="' + (z.y + 14) + '">' + (z.id === 'muskel:LowerBack' ? 'unten' : 'oben') + '</text>'
        : '<circle class="p" cx="' + z.x + '" cy="' + z.y + '" r="' + (z.x === 120 ? 13 : 15) + '"/>') + '</g>';
    });
    punkte().forEach((p) => { s += '<g class="' + farbe(p.id) + '"><circle class="p" cx="' + p.x + '" cy="' + p.y + '" r="9"/></g>'; });
    return s + '</svg>';
  }
  const seitenwahl = () => '<div class="um"><button type="button" data-an="vorn" aria-pressed="' + (ansicht === 'vorn') + '">Von vorn</button><button type="button" data-an="hinten" aria-pressed="' + (ansicht === 'hinten') + '">Von hinten</button></div>';

  // ── Bausteine ──
  const kopf = (h, p) => '<h1 tabindex="-1">' + h + '</h1>' + (p ? '<p class="hilfe">' + p + '</p>' : '');
  const box = () => (fehler ? '<p class="fehler" role="alert">' + esc(fehler) + '</p>' : '');
  const knopf = (x, t, k) => '<button type="button" class="' + (k || 'vor') + '" data-x="' + x + '">' + t + '</button>';
  const chip = (id, f, w, t, an) => '<button type="button" class="chip" data-p="' + esc(id) + '" data-f="' + f + '" data-w="' + w + '" aria-pressed="' + !!an + '">' + t + '</button>';
  const JN = { ja: 'Ja', nein: 'Nein' };
  const zeile = (t, w) => '<div class="zeile"><dt>' + t + '</dt><dd>' + w + '</dd></div>';
  const hat = (x) => (!x || x.hat == null ? 'Noch nichts hinterlegt' : (x.hat ? 'Ja' : 'Nein') + (x.datum ? ' <span class="klein">(Stand vom ' + x.datum + ')</span>' : ''));
  const ds = () => '<details><summary>Datenschutz in Kürze</summary><p>Alles hier ist freiwillig, dein Termin findet auch ohne Angaben statt. Deine Angaben sieht nur unser Trainer-Team. Wir speichern sie verschlüsselt und löschen sie 14 Tage nach dem Termin. Beschwerden an Gelenken und Muskeln stehen zusätzlich in deinem Trainingsprofil bei MyWellness (Technogym), bis du sie hier löschst oder unser Team sie entfernt.</p></details>';
  function altKarte(e) {
    const p = d.punkte[e.id], w = p ? p.was : '';
    return '<div class="karte' + (w === 'weg' ? ' raus' : w ? ' neu' : '') + '"><b>' + esc(e.name) + '</b><p class="klein">' + (e.datum ? 'Stand vom ' + e.datum : '') + (e.eigen && (e.staerke || e.frisch) ? (e.datum ? ', ' : '') + [e.staerke, e.frisch ? 'frisch verletzt oder operiert' : ''].filter(Boolean).join(', ') : '') + (e.vermerk ? (e.datum ? '. ' : '') + 'Vermerk vorhanden, frag gern deinen Trainer.' : '') + '</p>'
      + '<div class="chips">' + chip(e.id, 'was', '', 'Stimmt noch', !w) + chip(e.id, 'was', 'geaendert', 'Geändert', w === 'geaendert') + chip(e.id, 'was', 'weg', 'Nicht mehr', w === 'weg') + '</div>' + (w === 'geaendert' ? naeher(e.id, p) : '') + '</div>';
  }
  const naeher = (id, p) => '<label>Wie stark ist es?</label><div class="chips">' + ['leicht', 'mittel', 'stark'].map((x) => chip(id, 'staerke', x, x[0].toUpperCase() + x.slice(1), p.staerke === x)).join('') + '</div>'
    + '<div class="chips">' + chip(id, 'frisch', '1', 'Frisch verletzt oder operiert', p.frisch) + '</div><label for="n-' + id + '">Stichwort (freiwillig)</label><input type="text" maxlength="160" autocomplete="off" id="n-' + id + '" data-n="' + id + '" value="' + esc(p.notiz) + '">';
  const neuKarte = (id) => '<div class="karte neu"><b>' + esc(name(id)) + '</b> <span class="klein">neu</span>' + naeher(id, d.punkte[id]) + '<button type="button" class="link weg" data-raus="' + id + '">Entfernen</button></div>';
  function frage(f, t, vorher) {
    return '<h2 id="q-' + f + '">' + t + '</h2>' + (vorher ? '<p class="klein">Hinterlegt: ' + hat(vorher) + '</p>' : '') + '<div class="chips" role="group" aria-labelledby="q-' + f + '">' + ['nein', 'ja'].map((x) => chip('', f, x, JN[x], d[f] === x)).join('') + '</div>';
  }
  function text(k, l, max, gross) { return '<label for="t-' + k + '">' + l + '</label>' + (gross ? '<textarea id="t-' + k + '" data-t="' + k + '" maxlength="' + max + '">' + esc(d[k]) + '</textarea>' : '<input type="text" id="t-' + k + '" data-t="' + k + '" maxlength="' + max + '" autocomplete="off" value="' + esc(d[k]) + '">'); }
  const neue = () => Object.keys(d.punkte).filter((id) => !istAlt(id));
  const WAS = { neu: 'neu', geaendert: 'geändert', weg: 'nicht mehr' };

  const S = {
    tafel: () => kopf(tafel[0]) + tafel[1],
    start: () => kopf('Hi' + (wer.vorname ? ' ' + esc(wer.vorname) : '') + ', bald ist deine Trainingsplanung', esc(wer.termin))
      + (wer.antwort === 'geaendert' ? '<div class="info"><p><b>Danke, deine Angaben vom ' + wer.am + ' sind da.</b> Du kannst sie ansehen, ändern oder löschen.</p></div><div class="stapel">' + knopf('weiter', 'Ansehen oder ändern') + '</div>'
        : '<div class="info"><p><b>Hat sich an deiner Gesundheit etwas geändert?</b></p><p>Dann kann sich dein Trainer vorab darauf einstellen. Das ist freiwillig.</p></div>' + (wer.antwort === 'keine' ? '<p>Du hast am ' + wer.am + ' „Nichts geändert“ gemeldet.</p>' : '')
        + '<div class="stapel">' + (wer.antwort === 'keine' ? '' : knopf('nichts', 'Nichts geändert')) + knopf('weiter', 'Ansehen oder ändern', 'zur') + '</div>') + box() + ds(),
    nichts: () => kopf('Danke, das wissen wir jetzt') + '<p>Dein Trainer sieht, dass sich nichts geändert hat. Bis ' + esc(wer.termin) + '!</p><div class="stapel">' + knopf('weiter', 'Doch etwas ändern', 'zur') + '</div>',
    geburt: () => kopf('Kurz prüfen, dass du es bist', 'Deine Angaben zeigen wir nur dir.') + '<form><label for="g">Dein Geburtsdatum</label><input type="text" id="g" inputmode="numeric" autocomplete="bday" placeholder="TT.MM.JJJJ" maxlength="10">' + box() + '<div class="stapel"><button type="submit" class="vor">Weiter</button></div></form>',
    code: () => (mail ? kopf('Wir haben dir einen Code geschickt', 'Er kommt per E-Mail an ' + esc(mail) + ' und gilt 10 Minuten.') : kopf('Der Code konnte nicht verschickt werden'))
      + (mail ? '<form><label for="c">Code aus der E-Mail</label><input type="text" class="code" id="c" inputmode="numeric" autocomplete="one-time-code" maxlength="7">' + box() + '<div class="stapel"><button type="submit" class="vor">Weiter</button></div></form>' : box())
      + '<div class="stapel">' + knopf('code_neu', 'Neuen Code schicken', mail ? 'link' : 'vor') + (ausCode ? knopf('ohne_code', 'Ohne Code weiter', 'zur') : '') + '</div>' + (ausCode ? '<p class="klein">Ohne Code zeigen wir dir nicht, was hinterlegt ist. Neue Angaben kannst du trotzdem machen.</p>' : ''),
    laden: () => kopf('Wir holen deinen bisherigen Stand') + '<div class="lauf" aria-hidden="true"><i></i></div><p role="status">Das dauert meist unter einer halben Minute.</p><div class="stapel" id="ueber" hidden>' + knopf('ueberspringen', 'Nicht länger warten', 'zur') + '</div>',
    stand: () => (st ? kopf('Das ist bei uns hinterlegt') + seitenwahl() + figur(false)
      + (alt().length ? alt().map((e) => '<div class="karte"><b>' + esc(e.name) + '</b><p class="klein">' + (e.datum ? 'Stand vom ' + e.datum : '') + (e.vermerk ? (e.datum ? '. ' : '') + 'Vermerk vorhanden, frag gern deinen Trainer.' : '') + '</p></div>').join('') : '')
      + '<dl>' + (alt().length ? '' : zeile('Gelenke', hat(st.gelenk)) + zeile('Muskeln', hat(st.muskel))) + zeile('Herz-Kreislauf', hat(st.herz)) + zeile('Medikamente', hat(st.medis)) + '</dl>'
      : kopf(bestaetigt ? 'Bisherige Angaben gerade nicht abrufbar' : 'Neue Angaben für deinen Trainer', bestaetigt ? 'Neue Angaben kannst du trotzdem machen, sie kommen bei deinem Trainer an.' : 'Was schon hinterlegt ist, zeigen wir ohne Code nicht an. Dein Trainer fragt vor Ort kurz nach.'))
      + (antwort ? '<div class="info"><p>Deine letzten Angaben zu diesem Termin sind beim Ändern schon ausgefüllt.</p></div>' : '')
      + '<h2>Etwas ändern</h2><button type="button" class="kreuz" role="checkbox" aria-checked="' + kreuz + '" data-x="kreuz"><i><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9.5l4 4 8-9" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></i><span>' + esc(W.einwText) + '</span></button>'
      + box() + '<div class="stapel">' + knopf('aendern', 'Angaben ändern') + (st && !antwort ? knopf('nichts', 'Stimmt alles noch', 'zur') : '') + '</div>' + (bestaetigt ? '<div class="stapel">' + knopf('loeschen', 'Meine Angaben löschen', 'link weg') + '</div>' : '') + ds(),
    koerper: () => kopf('Wo hast du Beschwerden?', 'Tippe auf die Stellen, mehrere sind möglich.') + seitenwahl() + figur(true) + (alt().length ? '<p class="leg"><span>hinterlegt</span><span class="n">neu oder geändert</span></p>' : '')
      + neue().map(neuKarte).join('') + (alt().length ? '<h2>Bisher hinterlegt</h2>' + alt().map(altKarte).join('') : '') + text('andere', 'Andere Stelle? (freiwillig)', 200) + '<div class="stapel">' + knopf('fragen', 'Weiter') + knopf('stand', 'Zurück', 'zur') + '</div>',
    fragen: () => kopf('Noch vier kurze Fragen', 'Du kannst jede Frage auslassen.') + frage('herz', 'Hast du Herz-Kreislauf-Beschwerden?', st && st.herz) + frage('medis', 'Nimmst du Medikamente, die fürs Training wichtig sind?', st && st.medis) + (d.medis === 'ja' ? text('medisText', 'Welche Art? Ein Stichwort reicht.', 120) : '')
      + frage('op', 'Hattest du vor Kurzem eine Operation oder Verletzung?') + frage('schwanger', 'Bist du schwanger?') + text('frei', 'Sonst noch etwas für deinen Trainer?', 400, 1) + '<div class="stapel">' + knopf('pruefen', 'Weiter') + knopf('koerper', 'Zurück', 'zur') + '</div>',
    pruefen: () => {
      const z = Object.keys(d.punkte).map((id) => { const p = d.punkte[id]; return zeile(esc(name(id)), WAS[p.was] + (p.was === 'weg' ? '' : [p.staerke, p.frisch ? 'frisch verletzt oder operiert' : '', p.notiz ? '„' + esc(p.notiz) + '“' : ''].filter(Boolean).map((x) => ', ' + x).join(''))); });
      if (d.andere) z.push(zeile('Andere Stelle', esc(d.andere)));
      [['herz', 'Herz-Kreislauf'], ['medis', 'Medikamente'], ['op', 'Operation oder Verletzung'], ['schwanger', 'Schwangerschaft']].forEach((f) => { if (d[f[0]]) z.push(zeile(f[1], JN[d[f[0]]] + (f[0] === 'medis' && d.medisText && d.medis === 'ja' ? ', „' + esc(d.medisText) + '“' : ''))); });
      if (d.frei) z.push(zeile('Für deinen Trainer', esc(d.frei)));
      return kopf('Passt das so?') + (z.length ? '<dl>' + z.join('') + '</dl>' : '<p>Du hast nichts geändert.</p>') + box() + '<div class="stapel">' + (z.length ? knopf('senden', 'An meinen Trainer schicken') : '') + knopf('koerper', 'Noch etwas ändern', 'zur') + '</div>';
    },
    fertig: () => kopf('Danke, dein Trainer weiß Bescheid') + (antwort && antwort.arzt ? '<div class="hinweis" role="note"><p><b>Bitte klär das vor dem Training kurz ärztlich ab.</b></p><p>Das ist keine Diagnose, und dein Termin bleibt bestehen. Dein Trainer-Team ist informiert.</p></div>' : '')
      + '<p>' + (antwort && antwort.unveraendert ? 'Es hat sich nichts geändert, das haben wir so weitergegeben. ' : '') + 'Bis ' + esc(wer.termin) + '!</p><p class="klein">Über denselben Link kannst du deine Angaben bis kurz nach dem Termin ansehen, ändern oder löschen.</p>',
    geloescht: () => kopf('Deine Angaben sind gelöscht') + '<p>Bei uns ist nichts mehr davon gespeichert.' + (antwort && antwort.mw ? ' Lenas Einträge in deinem Trainingsprofil bei MyWellness werden gerade entfernt. Klappt das nicht, macht es unser Team von Hand.' : '') + '</p><p>Einträge, die ein Trainer gemacht hat, bleiben bestehen. Sprich ihn dazu gern an.</p>',
  };
  function zeig(neu, ohneSprung) {
    if (neu) seite = neu;
    const y = window.scrollY, fokus = document.activeElement && document.activeElement.dataset ? Object.assign({}, document.activeElement.dataset) : {};
    haupt.innerHTML = S[seite]();
    if (neu && !ohneSprung) { window.scrollTo(0, 0); const h = haupt.querySelector('h1'); if (h) h.focus({ preventScroll: true }); return; }
    window.scrollTo(0, y);   // nur Auswahl geändert: Stelle und Fokus behalten
    const a = Object.keys(fokus).map((k) => '[data-' + k + '="' + String(fokus[k]).replace(/["\\]/g, '') + '"]').join(''); const el = a && haupt.querySelector(a); if (el) el.focus({ preventScroll: true });
  }

  async function standWarten() {
    zeig('laden'); const t0 = Date.now();
    while (seite === 'laden') {
      const r = await post('stand');
      if (seite !== 'laden') return;
      if (!r.ok && ENDE[r.grund]) return ende(r.grund);
      if (r.ok && r.bereit) return standDa(r);
      if (Date.now() - t0 > 100000) return standDa({});
      if (Date.now() - t0 > 30000 && $('ueber')) $('ueber').hidden = false;
      await new Promise((w) => setTimeout(w, 3000));
    }
  }
  function standDa(r) {
    st = r.stand || null; abrufbar = !!r.abrufbar; d = leer(); antwort = r.eigene || null;
    if (st) { ['herz', 'medis'].forEach((f) => { if (st[f] && st[f].hat != null) d[f] = st[f].hat ? 'ja' : 'nein'; }); }
    if (r.eigene) { const e = r.eigene; ['andere', 'herz', 'medis', 'medisText', 'schwanger', 'op', 'frei'].forEach((k) => { d[k] = e[k] || ''; }); (e.stellen || []).forEach((p) => { d.punkte[p.id] = { was: p.was, staerke: p.staerke || '', frisch: !!p.frisch, notiz: p.notiz || '' }; }); }
    if (alt().length && !zonen().concat(punkte()).some((z) => istAlt(z.id))) ansicht = 'vorn';
    zeig('stand');
  }
  const X = {
    neuladen: () => location.reload(),
    nichts: async () => { const r = await tun('nichts'); if (r.still) return; if (r.ok) wer.antwort = 'keine'; zeig(r.ok ? 'nichts' : seite); },
    weiter: () => zeig(sitzung ? (bestaetigt || st ? 'stand' : 'geburt') : 'geburt'),
    code_neu: async () => { const r = await tun('code_neu'); if (r.still) return; if (r.ok) mail = r.hinweis || mail; ausCode = !!r.codeFehler && r.grund === 'code_versand'; zeig('code'); },
    ohne_code: async () => { const r = await tun('ohne_code'); if (r.still) return; if (r.ok) { bestaetigt = false; standDa({}); } else zeig(); },
    ueberspringen: () => standDa({}),
    kreuz: () => { kreuz = !kreuz; fehler = ''; zeig(); },
    aendern: () => { if (!kreuz) { fehler = GRUND.einwilligung; return zeig(); } fehler = ''; zeig('koerper'); },
    stand: () => zeig('stand'), koerper: () => zeig('koerper'), fragen: () => zeig('fragen'), pruefen: () => { fehler = ''; zeig('pruefen'); },
    senden: async () => {
      const stellen = Object.keys(d.punkte).map((id) => Object.assign({ id }, d.punkte[id]));
      const r = await tun('speichern', { einw: kreuz ? W.einwVersion : '', daten: Object.assign({}, d, { punkte: undefined, stellen }) });
      if (r.still) return; if (!r.ok) return zeig();
      antwort = r; zeig('fertig');
    },
    loeschen: async (b) => { if (!b.dataset.sicher) { b.dataset.sicher = 1; b.textContent = 'Wirklich alles löschen?'; return; } const r = await tun('loeschen'); if (r.still) return; if (!r.ok) return zeig(); antwort = r; d = leer(); st = null; zeig('geloescht'); },
  };
  function tippe(id) {
    const p = d.punkte[id];
    if (istAlt(id)) { if (!p) d.punkte[id] = { was: 'geaendert', staerke: '', frisch: false, notiz: '' }; else delete d.punkte[id]; } else if (p) delete d.punkte[id]; else d.punkte[id] = { was: 'neu', staerke: '', frisch: false, notiz: '' };
    zeig(); $('ansage').textContent = name(id) + (farbe(id) ? ' ausgewählt' : ' abgewählt');
  }
  haupt.addEventListener('click', (e) => {
    const fig = e.target.closest('.fig.tipp');
    if (fig) {
      const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(fig.getScreenCTM().inverse()); let best = null, w = 34;
      zonen().forEach((z) => { const a = Math.hypot(q.x - z.x, q.y - z.y); if (a < w) { w = a; best = z; } });
      if (best) tippe(best.id); return;
    }
    const b = e.target.closest('button'); if (!b || b.disabled || laeuft) return; const x = b.dataset;
    if (x.x) return X[x.x](b);
    if (x.an) { ansicht = x.an; return zeig(); }
    if (x.raus) { delete d.punkte[x.raus]; return zeig(); }
    if (x.f === 'was') { if (x.w) d.punkte[x.p] = { was: x.w, staerke: '', frisch: false, notiz: '' }; else delete d.punkte[x.p]; return zeig(); }
    if (x.p) { const p = d.punkte[x.p]; if (x.f === 'frisch') p.frisch = !p.frisch; else p[x.f] = p[x.f] === x.w ? '' : x.w; return zeig(); }
    if (x.f) { d[x.f] = d[x.f] === x.w ? '' : x.w; return zeig(); }
  });
  haupt.addEventListener('keydown', (e) => { const z = e.target.closest && e.target.closest('[data-zone]'); if (z && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tippe(z.dataset.zone); } });
  haupt.addEventListener('input', (e) => {
    if (e.target.id === 'g' && !(e.inputType || '').startsWith('delete')) { const z = e.target.value.replace(/\D/g, '').slice(0, 8); if (!/^\d{1,2}\.\d?\.?/.test(e.target.value) || /\d{3}/.test(e.target.value.slice(0, 5))) e.target.value = [z.slice(0, 2), z.slice(2, 4), z.slice(4)].filter(Boolean).join('.'); }   // Ziffernblock ohne Punkt
    const x = e.target.dataset; if (x.t) d[x.t] = e.target.value; else if (x.n && d.punkte[x.n]) d.punkte[x.n].notiz = e.target.value; });
  haupt.addEventListener('submit', async (e) => {
    e.preventDefault(); if (laeuft) return;
    if (seite === 'geburt') {
      const r = await tun('anmelden', { geburt: $('g').value.trim() }); if (r.still) return; if (!r.ok) return zeig('geburt', true);
      sitzung = r.sitzung;
      if (!r.code) { bestaetigt = false; return standDa({}); }
      mail = r.hinweis || ''; ausCode = r.grund === 'code_versand'; if (r.codeFehler) fehler = GRUND[r.grund] || ''; zeig('code');
    } else if (seite === 'code') {
      const r = await tun('code', { code: $('c').value }); if (r.still) return; if (!r.ok) return zeig('code', true);
      bestaetigt = true; standWarten();
    }
  });
  post('start').then((r) => { if (!r.ok) { if (ENDE[r.grund]) return ende(r.grund); tafel = ['Gerade nicht erreichbar', '<p>Bitte lade die Seite in einem Moment neu.</p><div class="stapel"><button type="button" class="vor" data-x="neuladen">Neu laden</button></div>']; return zeig('tafel'); } wer = r; zeig('start'); });
}
/* eslint-enable no-undef */

const daten = JSON.stringify({ einwText: definition(EINW_TYP).text, einwVersion: EINW_VERSION, namen: NEU }).replace(/</g, '\\u003c');

module.exports = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Deine Trainingsplanung bei Fit-Inn</title><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<style>${CSS}</style></head><body><div class="app">
<header><svg role="img" aria-label="Fit-Inn Trier" viewBox="0 0 2917 486"><g transform="scale(0.25) translate(0,1944) scale(0.1,-0.1)" fill="#fff" fill-rule="evenodd"><path d="${LOGO_PFAD}"/></g></svg></header>
<main id="haupt" tabindex="-1"><p role="status">Einen Moment …</p></main><p id="ansage" class="nurleser" aria-live="polite"></p>
<p class="fuss">Fit-Inn Trier · Auf Hirtenberg 8 · 54296 Trier · Tel. <a href="tel:+49651308524">0651 308524</a><br><a href="https://fit-inn-trier.de/impressum-fit-inn-trier">Impressum</a> · <a href="https://fit-inn-trier.de/datenschutz-fit-inn-trier">Datenschutz</a></p>
</div><noscript><p class="fuss">Bitte schalte JavaScript ein oder ruf uns an: 0651 308524.</p></noscript>
<script>(${start.toString()})(${daten});</script></body></html>`;
