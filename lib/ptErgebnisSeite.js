'use strict';
/**
 * A-0512/A-0575 persönliche Ergebnisseite nach dem Probetraining (/e/<Code>, ausgeliefert von api/pt-ergebnis.js).
 *
 *   Texte je Messwert  → lib/ptErklaerungen.js   (dort pflegen)
 *   Noten, Bereiche, Gesamtbild → lib/ptEinschaetzung.js (rechnet auf dem Server, A-0577)
 *   Aufbau der Karten  → lib/ptErgebnisAnsicht.js
 *   Logo und Foto      → lib/ptErgebnisBilder.js
 *   Rahmen, Farben und Abfrage → hier
 *
 * Exportiert wird die fertige Seite als Text. Sie ist für jeden Link gleich und enthält keine Werte: die kommen erst nach dem Geburtsdatum per POST.
 * Alles ist eingebettet, es wird nichts nachgeladen (CSP in api/pt-ergebnis.js, nicht lockern).
 */
const { bauen, alterAus } = require('./ptErgebnisAnsicht');
const { LOGO_PFAD, FOTO } = require('./ptErgebnisBilder');
const { fuerSeite } = require('./ptErklaerungen');
const { TEXTE: EMPFEHLUNG } = require('./ptEmpfehlung');

const HELL = '--bg:#F1F6F7;--ka:#fff;--li:#D3E1E5;--tx:#14252D;--le:#4A5F68;--ti:#0A4958;--bl:#107E97;--sp:#DCEAEE;--ton:#EAF3F5;--kn:#0A4958;--knt:#fff;--fe:#B3261E;--wi:#FFF4E0;--wir:#E3A34A;--gu:#17613A;--guf:#E1F2E7;--ne:#734600;--nef:#FFEFD3;--zg:#5DB37C;--zn:#F0C67E;--zm:#E39F52';
const DUNKEL = '--bg:#07171C;--ka:#0E252C;--li:#214049;--tx:#E9F1F3;--le:#A9BFC6;--ti:#BDE9F1;--bl:#3BC9E0;--sp:#1C3D46;--ton:#143039;--kn:#3BC9E0;--knt:#06222A;--fe:#FFB4AB;--wi:#33291A;--wir:#8A6630;--gu:#96E3B0;--guf:#143A27;--ne:#FFD394;--nef:#3B2B12;--zg:#3F9C65;--zn:#8F6B33;--zm:#B97F3C';

const CSS = `
:root{color-scheme:light dark;${HELL}}
@media (prefers-color-scheme:dark){:root{${DUNKEL}}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
@supports (font:-apple-system-body) and (-webkit-touch-callout:none){html{font:-apple-system-body}}
body{margin:0;background:var(--bg);color:var(--tx);font-family:Outfit,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;font-size:1rem;line-height:1.55;overflow-wrap:break-word}
h1,h2,h3,h4,p,ul{margin:0}ul{padding:0;list-style:none}
p,li,summary{-webkit-hyphens:auto;hyphens:auto;hyphenate-limit-chars:12 5 5}.titel p,.z,.us{-webkit-hyphens:manual;hyphens:manual}
a{color:var(--bl)}
:focus-visible{outline:3px solid var(--bl);outline-offset:3px;border-radius:6px}
[tabindex="-1"]:focus{outline:none}
[hidden]{display:none!important}

.kopf{background:#0A4958;color:#fff}
.foto{height:9.5rem;background:#0A4958 url(${FOTO}) center 58%/cover}
.logo{display:block;box-sizing:content-box;width:9.5rem;height:auto;padding:.95rem 1.1rem;background:#0A4958}
.titel{max-width:62rem;margin:0 auto;padding:1.5rem 1.25rem 1.75rem}
h1{font-size:min(1.85rem,11vw);line-height:1.15;font-weight:700;letter-spacing:-.015em;text-wrap:balance}
.titel p{margin-top:.6rem;color:#DCEAEE;max-width:34rem}

main{max-width:62rem;margin:0 auto;padding:1.25rem 1rem 0}
.k,.ue,.ge,.ne,.hi,.w,details{background:var(--ka);border:1px solid var(--li);border-radius:14px}
.k,.ue,.ge,.ne,.hi{padding:1.35rem 1.25rem}
.ge{margin:0 0 1rem}.gt{margin-top:.55rem;font-size:1.5rem;line-height:1.25;font-weight:700;letter-spacing:-.01em;text-wrap:balance}.gs{margin-top:.6rem;font-size:1.06rem;max-width:40rem}
.ge .tu h3{font-size:1rem;color:var(--ti)}.ge .tu p{margin-top:.2rem}.gn{margin-top:1rem;color:var(--le);font-size:.94rem;max-width:40rem}
.ge details{border:0;border-top:1px solid var(--li);border-radius:0;padding:0;margin-top:1rem}.ge summary{padding:.95rem 0 0}.ge details p{margin-top:.6rem;color:var(--le);font-size:.94rem;max-width:40rem}
.no{display:inline-block;margin-top:.8rem;padding:.3rem .75rem;border-radius:99px;font-size:.94rem;font-weight:700;line-height:1.35}
.ka em{display:flex;align-items:center;gap:.4rem;margin-top:.3rem;font-style:normal;font-size:.88rem;font-weight:600;line-height:1.3}.ka em::before{content:"";flex:none;width:.55rem;height:.55rem;border-radius:50%;background:currentColor}
.g-gut{color:var(--gu)}.g-neben{color:var(--ne)}.g-start{color:var(--ti)}.g-ohne{color:var(--le)}
.no.g-gut{background:var(--guf)}.no.g-neben{background:var(--nef)}.no.g-start,.no.g-ohne{background:var(--ton)}
h2{font-size:1.4rem;line-height:1.2;color:var(--ti);letter-spacing:-.01em}
.me{color:var(--le);font-size:.94rem;margin-top:.3rem}
section{margin-top:2.5rem}
.k{max-width:34rem;margin:0 auto}
.k p{margin-top:.5rem}
label{display:block;font-weight:600;margin-top:1.1rem}
input{display:block;width:100%;min-height:3.25rem;margin-top:.4rem;padding:.6rem .85rem;font:inherit;font-size:1.06rem;color:var(--tx);background:var(--bg);border:1px solid var(--le);border-radius:10px;-webkit-appearance:none;appearance:none}
button{display:block;width:100%;min-height:3.25rem;margin-top:.9rem;padding:.7rem 1.1rem;font:inherit;font-weight:700;color:var(--knt);background:var(--kn);border:0;border-radius:10px;cursor:pointer;touch-action:manipulation}
button:active{transform:scale(.985)}
button:disabled{opacity:.65;cursor:default}
.f{color:var(--fe);font-weight:600}.f:empty{display:none}
.kl{color:var(--le);font-size:.94rem}

.ue h3{font-size:1rem;margin-top:1.25rem}
.ka{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8.25rem),1fr));column-gap:1.25rem;margin-top:.35rem}
.ka a{display:flex;flex-direction:column;height:100%;min-height:3.75rem;padding:.6rem 0 .55rem;border-top:1px solid var(--li);color:var(--tx);text-decoration:none}
.ka span{color:var(--le);font-size:.94rem;line-height:1.3;margin-bottom:.15rem}
.ka b,.z{color:var(--ti);font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.ka b{font-size:1.45rem;margin-top:auto}
small{font-size:.58em;font-weight:600;letter-spacing:0}

.in{margin-top:.9rem;max-width:40rem}
.wi{margin-top:1rem;padding:.9rem 1rem;background:var(--wi);border:1px solid var(--wir);border-radius:12px;max-width:40rem}
.kn{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:.9rem;margin-top:1.1rem}
.w{padding:1.2rem 1.2rem 1.25rem;scroll-margin-top:1rem}
.w:target{border-color:var(--bl);box-shadow:0 0 0 1px var(--bl)}
.wk{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:.35rem 1rem}
.w h3{flex:1 1 9rem;font-size:1.18rem;line-height:1.25}
.w h3 span{display:block;margin-top:.2rem;font-size:.94rem;font-weight:400;line-height:1.4;color:var(--le)}
.z{font-size:2.1rem;white-space:nowrap}
.sp{height:.6rem;margin-top:1rem;background:var(--sp);border-radius:99px;overflow:hidden}
.sp i{display:block;height:100%;width:0;background:var(--bl);border-radius:99px}
.us{margin-top:.45rem;color:var(--le);font-size:.88rem;line-height:1.45}
.sk{position:relative;height:.6rem;margin:1.35rem 0 1.9rem;background:var(--sp);border-radius:99px}
.sk i{position:absolute;top:0;height:.95rem;border-left:2px solid var(--le)}
.sk em{position:absolute;top:1rem;left:0;transform:translateX(-50%);font-style:normal;font-size:.82rem;line-height:1.2;color:var(--le)}
.sk b{position:absolute;top:50%;width:1.25rem;height:1.25rem;margin:-.625rem 0 0 -.625rem;background:var(--bl);border:3px solid var(--ka);border-radius:50%;z-index:1}
.zs{background:none}.zo{position:absolute;inset:0;overflow:hidden;border-radius:99px;background:var(--sp)}.sk .zo i{height:100%;border:0}
.zo .z-gut{background:var(--zg)}.zo .z-neben{background:var(--zn)}.zo .z-mehr{background:var(--zm)}.zo .z-offen{background:var(--li)}
.zs b{background:var(--tx)}
h4{font-size:1rem;color:var(--ti);margin-top:1.1rem}
.w h4+p{margin-top:.2rem}
.tu{margin-top:1rem;padding:.85rem 1rem .95rem;background:var(--ton);border-radius:10px}
.tu h4{margin-top:0}
details{margin-top:1rem;padding:0 1.2rem}
summary{padding:.95rem 0;font-weight:600;color:var(--ti);cursor:pointer}
details ul{list-style:disc;padding:0 0 1.1rem 1.15rem}details li+li{margin-top:.35rem}
.zu{margin-top:.6rem}.zu a{display:inline-block;padding:.7rem 0;font-weight:600}
.ne ul{margin-top:.4rem}
.ne li{padding:.95rem 0;border-bottom:1px solid var(--li)}
.ne h2{-webkit-hyphens:auto;hyphens:auto;hyphenate-limit-chars:12 4 4}.ne li p{max-width:40rem}.ne>p:last-child{margin-top:1rem}
.ne .kp{display:inline-block;margin-top:.7rem;padding:.7rem 1.2rem;font-weight:700;color:var(--knt);background:var(--kn);border-radius:10px;text-decoration:none}
.hi{margin-top:1rem;color:var(--le);font-size:.94rem}.hi p+p{margin-top:.6rem}
.hi button{color:var(--ti);background:transparent;border:1.5px solid var(--ti);font-size:1rem;margin-top:1.1rem}
footer{padding:2rem 1.25rem 2.5rem;text-align:center;color:var(--le);font-size:.94rem}

@media (min-width:48rem){.foto{height:13rem;background-position:center 72%}.logo{margin-left:max(0px,calc(50vw - 31rem))}h1{font-size:2.4rem}main{padding:1.75rem 1.25rem 0}.k,.ue,.ge,.ne,.hi{padding:1.75rem}}
@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}.sp i{transition:width .6s cubic-bezier(.2,.7,.2,1)}button{transition:transform .12s ease-out}}
@media (prefers-reduced-motion:reduce){button:active{transform:none}}
@media (forced-colors:active){.sp,.sk{border:1px solid}.sp i,.sk b{background:Highlight;forced-color-adjust:none}}
@media print{:root{color-scheme:light;${HELL};--bg:#fff}.noprint{display:none!important}.foto{height:auto;background:none}.logo{margin:0;padding:0 0 .8rem;background:none}.logo g{fill:#0A4958}.kopf{background:none;color:#0A4958}.titel{padding:0 0 1rem}.titel p{color:#14252D}main{padding:0}body{font-size:10.5pt}.w,.ue,.ge,.ne,.hi,details{break-inside:avoid}h2,.me{break-after:avoid}section{margin-top:1.2rem}.w:target{box-shadow:none;border-color:var(--li)}.sp,.sp i,.sk,.sk b,.zo,.zo i,.no,.ka em::before,.tu{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`.trim();

/** Läuft im Browser. `T`, `bauen` und `alterAus` werden im selben Skript übergeben. */
function start(T, bauen, alterAus) {
  var $ = function (id) { return document.getElementById(id); };
  var f = $('f'), g = $('g'), e = $('e'), r = $('r'), knopf = f.querySelector('button'), KNOPF = knopf.textContent;
  var SPAETER = 'Das hat gerade nicht geklappt. Bitte später noch einmal versuchen.';
  var GRUND = {
    abgelaufen: 'Dieser Link ist abgelaufen. Frag gern im Studio nach deinen Werten.',
    zu_oft: 'Dieser Link wurde zu oft geöffnet. Frag gern im Studio nach deinen Werten.',
    geburtsdatum: 'Das Geburtsdatum passt nicht. Bitte noch einmal prüfen.',
    ungueltig: 'Dieser Link ist nicht gültig.',
    ohne_inhalt: 'Zu diesem Link liegen keine Werte vor.'
  };
  function warten(an) { knopf.disabled = an; knopf.textContent = an ? 'Einen Moment …' : KNOPF; }
  function meldung(t) { warten(false); e.textContent = t; }

  function zeigen(d, alter) {
    var h1 = $('kopf');
    h1.textContent = d.vorname ? 'Hi ' + d.vorname + ', das sind deine Ergebnisse' : 'Das sind deine Ergebnisse';
    $('unter').textContent = (d.termin ? 'Probetraining am ' + d.termin + '. ' : '') + (d.einschaetzung ? 'Oben steht dein Gesamtbild. Darunter findest du zu jedem Wert eine Einschätzung, was er bedeutet und was du tun kannst.' : 'Zu jedem Wert steht hier, was er bedeutet und was du tun kannst.');
    r.innerHTML = bauen(T)(d, alter);
    $('a').hidden = true; r.hidden = false;
    window.scrollTo(0, 0); h1.focus({ preventScroll: true });
    $('dr').addEventListener('click', function () { window.print(); });
    setTimeout(function () { var b = r.querySelectorAll('i[data-b]'); for (var i = 0; i < b.length; i++) b[i].style.width = b[i].getAttribute('data-b') + '%'; }, 60);
  }
  window.addEventListener('beforeprint', function () { var a = r.querySelectorAll('details'); for (var i = 0; i < a.length; i++) a[i].open = true; });

  f.addEventListener('submit', function (ev) {
    ev.preventDefault(); if (knopf.disabled) return;
    e.textContent = '';
    if (!g.value) { e.textContent = 'Bitte gib dein Geburtsdatum ein.'; g.focus(); return; }
    var geburt = g.value; warten(true);
    fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ geburt: geburt }), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(function (x) { return x.json(); })
      .then(function (j) {
        if (!j || !j.ok) return meldung(GRUND[j && j.grund] || SPAETER);
        zeigen(j.daten || {}, alterAus(geburt));
      })
      .catch(function () { meldung(SPAETER); });
  });
}

// A-0578: Die passende Empfehlung schickt der Server mit den Werten. In der Seite steht nur die neutrale als Ersatz,
// ohne Knopf: Die Seite selbst enthält keine fremden Adressen (Test A-0512 7b).
const ERSATZ = Object.assign({}, EMPFEHLUNG.unklar, { punkte: EMPFEHLUNG.unklar.punkte.map((p) => ({ titel: p.titel, text: p.text })) });
const TEXTE = JSON.stringify(Object.assign(fuerSeite(), { empfehlung: ERSATZ })).replace(/</g, '\\u003c');

module.exports = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#0A4958">
<title>Deine Ergebnisse · Fit-Inn Trier</title>
<style>${CSS}</style></head><body>
<header class="kopf"><div class="foto"><svg class="logo" role="img" aria-label="Fit-Inn Trier" viewBox="0 0 2917 486"><g transform="scale(0.25) translate(0,1944) scale(0.1,-0.1)" fill="#fff" fill-rule="evenodd"><path d="${LOGO_PFAD}"/></g></svg></div>
<div class="titel"><h1 id="kopf" tabindex="-1">Deine Ergebnisse</h1><p id="unter">Schön, dass du beim Probetraining dabei warst. Zur Sicherheit brauche ich kurz dein Geburtsdatum.</p></div></header>
<main><section class="k" id="a"><h2>Nur für dich</h2><p>Dein persönlicher Link ist 7 Tage gültig.</p>
<form id="f" autocomplete="off" novalidate><label for="g">Dein Geburtsdatum</label><input id="g" name="g" type="date" required aria-describedby="e"><button type="submit">Ergebnisse ansehen</button></form>
<p id="e" class="f" role="alert"></p><p class="kl">Deine Werte sind Gesundheitsdaten. Deshalb zeige ich sie erst nach dieser Abfrage.</p></section>
<div id="r" hidden></div></main>
<footer><b>Fit-Inn Trier</b> · Hier trainierst du nicht allein.</footer>
<script>(${start})(${TEXTE},${bauen},${alterAus});</script>
</body></html>`;
