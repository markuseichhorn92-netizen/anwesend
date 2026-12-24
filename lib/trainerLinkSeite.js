'use strict';
/**
 * A-0657 Trainer-Ansicht per Magic-Link (/t/<Code>). Die Seite ist für jeden Link gleich und enthält keine Daten; sie holt per POST
 * die Daten dieses einen Termins. Alles eingebettet (CSP in api/trainer-link.js nicht lockern). Handy zuerst, Antworten nur per textContent.
 */
const CSS = `
:root{color-scheme:light;--petrol:#0B3341;--ink:#15222a;--sek:#4a5f67;--linie:#b7c9ce;--grund:#f4f8f9;--koralle:#C8432F}
*{box-sizing:border-box}body{margin:0;background:var(--grund);color:var(--ink);font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-text-size-adjust:100%}
header{background:var(--petrol);color:#fff;padding:14px 16px}header b{font-size:13px;letter-spacing:.06em;text-transform:uppercase;opacity:.8}
main{max-width:720px;margin:0 auto;padding:14px 14px 40px}
.karte{background:#fff;border:1px solid var(--linie);border-radius:14px;padding:14px;margin:0 0 12px}
h1{font-size:20px;margin:0 0 4px}.sek{color:var(--sek);font-size:14px}
.ampel{display:inline-block;font-weight:700;padding:6px 12px;border-radius:999px;margin:8px 0 4px;border:2px solid currentColor}
.rot{color:#a11d12;background:#fdecea}.gelb{color:#8a5a00;background:#fff4d6}.gruen{color:#176a2e;background:#e6f6ea}.grau{color:#4a5f67;background:#eef2f3}
dl{margin:0}dt{font-size:13px;color:var(--sek);margin-top:12px}dd{margin:2px 0 0;font-size:16px;word-break:break-word}
button{font:inherit;min-height:44px;padding:0 18px;border-radius:999px;border:0;background:var(--petrol);color:#fff;font-weight:700}
.fehler{border-color:var(--koralle)}@media print{header,button{display:none}body{background:#fff}}
`;
const JS = `
(function(){
var d=document,W=d.getElementById('w');
function el(t,c,x){var e=d.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function zeit(ms,o){return new Date(ms).toLocaleString('de-DE',Object.assign({timeZone:'Europe/Berlin'},o))}
function fehler(t){W.textContent='';var k=el('div','karte fehler');k.appendChild(el('h1',null,'Link nicht mehr gültig'));k.appendChild(el('p','sek',t));W.appendChild(k)}
fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({aktion:'zeigen'}),cache:'no-store',credentials:'omit'})
.then(function(r){return r.json()}).then(function(j){
 if(!j||!j.ok){fehler(j&&j.grund==='zu_oft'?'Dieser Link wurde zu oft geöffnet. Bitte schick Lena eine neue Anfrage.':'Bitte schick Lena auf WhatsApp eine neue Anfrage (z. B. „Fragebogen 14 Uhr“).');return}
 W.textContent='';var k=el('div','karte');
 k.appendChild(el('h1',null,(j.name||j.vorname||'Kunde')+' · '+j.art));
 k.appendChild(el('div','sek',zeit(j.termin,{weekday:'long',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' Uhr'));
 W.appendChild(k);
 if(!j.hat){var n=el('div','karte');n.appendChild(el('b',null,'⚪ Noch kein Fragebogen für diesen Termin'));n.appendChild(el('p','sek','Bitte die Gesundheitsfragen vor Ort stellen.'));W.appendChild(n)}
 else{
  var z={rot:'🔴 Vor dem Training ansprechen',gelb:'🟡 Vorher lesen',gruen:'🟢 Keine Hinweise',grau:'⚪ Keine Angabe'};
  var a=el('div','karte');a.appendChild(el('div','ampel '+(j.ampel||'grau'),z[j.ampel]||z.grau));a.appendChild(el('p',null,j.kurz||''));W.appendChild(a);
  var b=el('div','karte'),dl=el('dl');(j.zeilen||[]).forEach(function(r){dl.appendChild(el('dt',null,r[0]));dl.appendChild(el('dd',null,r[1]))});b.appendChild(dl);W.appendChild(b);
 }
 W.appendChild(el('div','sek','Gültig bis '+zeit(j.bis,{hour:'2-digit',minute:'2-digit'})+' Uhr · noch '+j.uebrig+' Aufrufe · nur für diesen Termin. Bitte nicht weitergeben.'));
 var p=el('button',null,'Drucken');p.type='button';p.onclick=function(){window.print()};p.style.marginTop='12px';W.appendChild(p);
}).catch(function(){fehler('Gerade nicht erreichbar. Bitte gleich nochmal öffnen.')});
})();`;
module.exports = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>Fit-Inn · Trainer</title><style>' + CSS + '</style></head>'
  + '<body><header><b>Fit-Inn Trier · Trainer-Ansicht</b></header><main id="w"><div class="karte sek">Lade …</div></main><script>' + JS + '</script></body></html>';
