'use strict';
// A-0509: persönliche Ergebnis-Seite nach dem Probetraining (Kraftwerte), erreichbar unter /e/<Code>.
//   GET  /e/<48 Zeichen>   → die Seite (immer dieselbe, verrät nichts über den Code)
//   POST /e/<48 Zeichen>   { geburt }  → { ok, daten } | { ok:false, grund }   (Geburtsdatum jedes Mal; 5 Fehlversuche sperren den Code; 7 Tage; max. 30 Öffnungen)
// Die Werte stehen nie in der Adresse und nie im Log; die Antwort ist nicht zwischenspeicherbar. Schalter WA_PT_ERGEBNISSE.

const PE = require('../lib/ptErgebnisse');

const SEITE = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<title>Deine Kraftwerte · Fit-Inn Trier</title>
<style>
:root{color-scheme:light dark;--g:#0a7d3c;--bg:#f6f7f6;--c:#fff;--t:#14181a;--m:#5a6468;--l:#dfe4e1}
@media(prefers-color-scheme:dark){:root{--bg:#101312;--c:#181c1b;--t:#eef2f0;--m:#9aa5a1;--l:#2a302e;--g:#3ecf7b}}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 -apple-system,system-ui,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--t)}
main{max-width:520px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:1.45rem;margin:8px 0 4px}p{margin:.5em 0}.m{color:var(--m);font-size:.92rem}
.k{background:var(--c);border:1px solid var(--l);border-radius:16px;padding:16px;margin:14px 0}
label{display:block;font-weight:600;margin-bottom:6px}input{width:100%;font:inherit;padding:12px;border-radius:12px;border:1px solid var(--l);background:var(--bg);color:var(--t)}
button{margin-top:12px;width:100%;font:inherit;font-weight:700;padding:13px;border:0;border-radius:12px;background:var(--g);color:#fff;cursor:pointer}
.z{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--l)}.z:last-child{border:0}.z b{white-space:nowrap}
.f{color:#b3261e;margin-top:10px}.h{font-size:.9rem;color:var(--m);margin-top:14px}
</style></head><body><main>
<p class="m">Fit-Inn Trier</p>
<div id="a" class="k"><h1>Deine Kraftwerte</h1><p>Zur Sicherheit brauche ich kurz dein Geburtsdatum.</p>
<form id="f" autocomplete="off"><label for="g">Geburtsdatum</label><input id="g" name="g" type="date" required><button type="submit">Ergebnisse ansehen</button></form><p id="e" class="f" role="alert"></p></div>
<div id="r" hidden></div>
</main>
<script>
(function(){
var f=document.getElementById('f'),e=document.getElementById('e'),a=document.getElementById('a'),r=document.getElementById('r');
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function zahl(n){return String(n).replace('.',',')}
var G={abgelaufen:'Dieser Link ist abgelaufen. Frag gern im Studio nach deinen Werten.',zu_oft:'Dieser Link wurde zu oft geöffnet. Frag gern im Studio nach deinen Werten.',geburtsdatum:'Das Geburtsdatum passt nicht. Bitte noch einmal prüfen.',ungueltig:'Dieser Link ist nicht gültig.',ohne_inhalt:'Zu diesem Link liegen keine Werte vor.'};
f.addEventListener('submit',function(ev){ev.preventDefault();e.textContent='';
fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({geburt:document.getElementById('g').value}),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'})
.then(function(x){return x.json()}).then(function(j){
 if(!j||!j.ok){e.textContent=G[j&&j.grund]||'Das hat gerade nicht geklappt. Bitte später noch einmal versuchen.';return}
 var d=j.daten||{},h='<div class="k"><h1>'+(d.vorname?'Hi '+esc(d.vorname)+', d':'D')+'eine Kraftwerte</h1><p class="m">Probetraining'+(d.termin?' am '+esc(d.termin):'')+'</p>';
 (d.kraft||[]).forEach(function(k){h+='<div class="z"><span>'+esc(k.name)+(k.bewertung?' <span class="m">('+esc(k.bewertung)+')</span>':'')+'</span><b>'+zahl(esc(k.wert))+' '+esc(k.einheit||'kg')+'</b></div>'});
 h+='<p class="h">Das ist die Kraft, die du bei einer einzelnen Wiederholung maximal bewegen kannst (Messung an den Technogym-Biostrength-Geräten). Dein Trainer ordnet sie im Studio gern mit dir ein.</p></div>';
 h+='<div class="k"><p>'+esc(d.gewichtHinweis||'')+'</p><p class="m">'+esc(d.hinweis||'')+'</p></div>';
 r.innerHTML=h;r.hidden=false;a.hidden=true;window.scrollTo(0,0)
}).catch(function(){e.textContent='Das hat gerade nicht geklappt. Bitte später noch einmal versuchen.'})});
})();
</script></body></html>`;

function rawBody(req) {
  return new Promise((resolve) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => { b += c; if (b.length > 2000) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', () => resolve(''));
  });
}
function kopf(res, type) {
  res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}
function isoGeburt(s) {
  s = String(s || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (m) return s;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s); if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

module.exports = async function handler(req, res, rawIn) {
  const u = new URL(req.url || '/', 'http://x');
  const m = /^\/e\/([a-f0-9]{48})\/?$/.exec(u.pathname);
  if (!PE.on() || !m) { kopf(res, 'application/json'); res.statusCode = 404; return res.end('{"ok":false}'); }
  if (req.method === 'GET') { kopf(res, 'text/html; charset=utf-8'); res.statusCode = 200; return res.end(SEITE); }
  if (req.method !== 'POST') { kopf(res, 'application/json'); res.statusCode = 405; return res.end('{"ok":false}'); }
  kopf(res, 'application/json');
  let b = {}; try { b = JSON.parse(typeof rawIn === 'string' ? rawIn : await rawBody(req)); } catch (e) { b = {}; }
  try {
    const r = await PE.linkLesen(m[1], isoGeburt(b.geburt));
    res.statusCode = r.ok ? 200 : (r.grund === 'geburtsdatum' ? 401 : 410);
    return res.end(JSON.stringify(r.ok ? { ok: true, daten: r.daten } : { ok: false, grund: r.grund }));
  } catch (e) { res.statusCode = 500; return res.end('{"ok":false,"grund":"fehler"}'); }
};
