'use strict';
/**
 * A-0657 Trainer-Ansicht per Magic-Link (/t/<Code>). Die Seite ist für jeden Link gleich und enthält keine Daten; sie holt per POST
 * die Daten dieses einen Termins. Alles eingebettet (CSP in api/trainer-link.js nicht lockern). Handy zuerst, Antworten nur per textContent.
 */
const CSS = `
/* A-0659 mobil: gleicher Look wie die Teambereich-Seite – Ampel groß oben, Wichtiges zuerst, Details ausklappbar, im Studio gut lesbar. */
:root{color-scheme:light;--petrol:#0B3341;--ink:#0d1a20;--sek:#33474f;--linie:#cfdde1;--grund:#eef2f3;--koralle:#C8432F}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--grund);color:var(--ink);font:18px/1.45 Outfit,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-text-size-adjust:100%}
header{background:var(--petrol);color:#fff;padding:max(12px,env(safe-area-inset-top)) 16px 12px}header b{font-size:14px;letter-spacing:.06em;text-transform:uppercase}
main{max-width:720px;margin:0 auto;padding:14px 14px calc(96px + env(safe-area-inset-bottom))}
.karte{background:#fff;border:2px solid var(--linie);border-radius:18px;padding:16px;margin:0 0 12px}
h1{font-size:22px;margin:0 0 4px;overflow-wrap:anywhere}.sek{color:var(--sek);font-size:16px}
.banner{display:flex;gap:14px;align-items:center;border-radius:18px;padding:16px;margin:0 0 12px;color:#fff}.banner.rot{background:#C23A27}.banner.gelb{background:#F2B233;color:#2b2000}.banner.gruen{background:#1F7F47}.banner.grau{background:#aeb9bd;color:#1b2a30}
.banner .gross{font-size:40px;line-height:1}.banner h1{font-size:24px;line-height:1.15;margin:0}.banner p{margin:4px 0 0;font-size:16px;font-weight:600}
.kurz{font-size:20px;font-weight:700;margin:0 0 12px;padding:14px;border-radius:14px;background:#fff;border:3px solid var(--petrol)}
h3{margin:0 0 6px;font-size:16px;text-transform:uppercase;letter-spacing:.04em;color:var(--sek)}
.zeile{padding:12px 14px;background:#fff;border:2px solid var(--linie);border-radius:14px;margin:0 0 8px}.zeile dt{font-size:15px;color:var(--sek);font-weight:600}.zeile dd{margin:2px 0 0;font-size:19px;font-weight:700;overflow-wrap:anywhere}
.zeile.wichtig{border-color:#C23A27;border-width:3px;background:#fff5f3}.zeile.wichtig dd{color:#8f1f11}
dl{margin:0}details{background:#fff;border:2px solid var(--linie);border-radius:14px;margin:0 0 12px}details>summary{list-style:none;cursor:pointer;min-height:52px;display:flex;align-items:center;justify-content:space-between;padding:8px 14px;font-weight:800;color:var(--petrol)}
details>summary::-webkit-details-marker{display:none}details>summary::after{content:"▾";font-size:20px}details[open]>summary::after{transform:rotate(180deg)}details>.in{padding:2px 12px 6px}
.unten{position:fixed;left:0;right:0;bottom:0;display:flex;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:#fff;border-top:2px solid var(--linie)}
button{font:inherit;font-weight:700;min-height:52px;padding:0 18px;border-radius:14px;border:0;background:var(--petrol);color:#fff;width:100%}button:focus-visible,summary:focus-visible{outline:4px solid #F16C59;outline-offset:2px}
.fehler{border-color:var(--koralle)}
@media print{header,.unten{display:none}body{background:#fff;font-size:12pt}.banner{-webkit-print-color-adjust:exact;print-color-adjust:exact}details,.zeile{break-inside:avoid}}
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
 W.textContent='';
 var z={rot:['ROT','vor dem Training ansprechen','🔴'],gelb:['GELB','vorher lesen','🟡'],gruen:['GRÜN','keine Hinweise','🟢'],grau:['OFFEN','Gesundheit nicht angegeben','⚪']};
 var am=z[j.ampel]||z.grau, termin=zeit(j.termin,{weekday:'long',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' Uhr';
 var ban=el('div','banner '+(j.hat?(j.ampel||'grau'):'grau'));ban.appendChild(el('span','gross',j.hat?am[2]:'⚪'));var bi=el('div');bi.appendChild(el('h1',null,(j.name||j.vorname||'Kunde')+' · '+j.art));bi.appendChild(el('p',null,(j.hat?am[0]+' – '+am[1]+' · ':'')+termin));ban.appendChild(bi);W.appendChild(ban);
 if(!j.hat){var n=el('div','karte');n.appendChild(el('b',null,'⚪ Noch kein Fragebogen für diesen Termin'));n.appendChild(el('p','sek','Bitte die Gesundheitsfragen vor Ort stellen.'));W.appendChild(n)}
 else{
  W.appendChild(el('p','kurz',j.kurz||''));
  var ZL=['Ziele','Wie oft trainieren','Erfahrung','Sport aktuell'],AL=['Arbeit','Schlaf','Stress','Ernährungstipps gewünscht'],wi=[],ge=[],zi=[],al=[];
  function un(v){v=String(v||'').trim().toLowerCase();return v==='nein'||v==='keine'||v==='–'||v==='-'||v==='keine angabe'||v===''}
  (j.zeilen||[]).forEach(function(r){if(ZL.indexOf(r[0])>=0)zi.push(r);else if(AL.indexOf(r[0])>=0)al.push(r);else if(r[0]==='Gesundheit'||!un(r[1]))wi.push(r);else ge.push(r)});
  function liste(host,zs,w){zs.forEach(function(r){var d=el('div','zeile'+(w?' wichtig':''));d.appendChild(el('dt',null,r[0]));d.appendChild(el('dd',null,r[1]));host.appendChild(d)})}
  function aus(titel,zs,offen){if(!zs.length)return;var d=el('details');if(offen)d.open=true;d.appendChild(el('summary',null,titel));var i=el('div','in');liste(i,zs,false);d.appendChild(i);W.appendChild(d)}
  if(wi.length){var g=el('div');g.appendChild(el('h3',null,'Zuerst lesen'));liste(g,wi,true);W.appendChild(g)}
  aus(wi.length?'Gesundheit – ohne Auffälligkeit ('+ge.length+')':'Gesundheit – alle Antworten ('+ge.length+')',ge,false);aus('Ziele und Erfahrung',zi,true);aus('Alltag',al,false);
  window.addEventListener('beforeprint',function(){document.querySelectorAll('details').forEach(function(x){x.open=true})});
 }
 W.appendChild(el('div','sek','Gültig bis '+zeit(j.bis,{hour:'2-digit',minute:'2-digit'})+' Uhr · noch '+j.uebrig+' Aufrufe · nur für diesen Termin. Bitte nicht weitergeben.'));
 var u=el('div','unten');var p=el('button',null,'Drucken');p.type='button';p.onclick=function(){window.print()};u.appendChild(p);d.body.appendChild(u);
}).catch(function(){fehler('Gerade nicht erreichbar. Bitte gleich nochmal öffnen.')});
})();`;
module.exports = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
  + '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>Fit-Inn · Trainer</title><style>' + CSS + '</style></head>'
  + '<body><header><b>Fit-Inn Trier · Trainer-Ansicht</b></header><main id="w"><div class="karte sek">Lade …</div></main><script>' + JS + '</script></body></html>';
