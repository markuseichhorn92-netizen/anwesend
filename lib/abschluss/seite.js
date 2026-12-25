/* A-0734 Neuer Online-Abschluss, Ansicht: eine lange Seite mit fünf Abschnitten zum Aufklappen, Preis und Knopf immer unten. */
(function(){
  'use strict';
  var K=window.K, $=K.$, f=K.feld, F=K.F, e=K.esc, weit=1, gemessen={};
  var KONTAKT='https://fit-inn-trier.de/kontakt';
  var S=[
    {t:'Tarif',ids:['rate','startDate','code'],k:function(){return e(K.rateLabel())+', Start '+K.dateDE(F.startDate);},
      h:function(){return K.tarife()+K.start()+K.code()+K.leistungen()+'<p class="recht">'+K.LEGAL+'</p>';}},
    {t:'Persönliche Daten',ids:['firstname','lastname','dateOfBirth','phone','email'],k:function(){return e(F.firstname+' '+F.lastname+', '+F.email);},
      h:function(){return '<div class="felder">'+K.anrede()+f('firstname','h')+f('lastname','h')+f('dateOfBirth')+f('phone')+f('email','',1)+'</div>';}},
    {t:'Adresse',ids:['street','houseNumber','zipCode','city'],k:function(){return e(F.street+' '+F.houseNumber+', '+F.zipCode+' '+F.city);},
      h:function(){return '<div class="felder">'+f('street','g')+f('houseNumber','k')+f('zipCode','k')+f('city','g',1)+K.land()+'</div>';}},
    {t:'Zahlung',ids:['accountHolder','iban'],k:function(){var i=F.iban.replace(/\s/g,'');return 'SEPA-Lastschrift, '+e(i.slice(0,4)+' … '+i.slice(-4));},
      h:function(){return '<p>Deine Beiträge werden bequem von deinem Konto eingezogen.</p><div class="felder">'+f('accountHolder')+f('iban','',1)+'</div><p class="recht">'+K.SEPAHINT+'</p>';}},
    {t:'Zusammenfassung & Abschluss',k:function(){return '';},
      h:function(){return '<div id="preis">'+K.preisHTML()+'</div><p class="recht">'+K.LEGAL+'</p>'+K.haken();}}
  ];
  function bar(){
    if(!K.SEL) return '<span>'+(K.ladefehler?'Tarife nicht geladen':'Tarife werden geladen …')+'</span>';
    var t=K.t(), l=K.later(t);
    return '<span><b>'+K.kurz()+'</b>'+(l?l+', ':'')+(K.gesamt()!=null?'gesamt '+K.eur(K.gesamt()):K.termText(t))+'</span><em>Details'+K.ic('up')+'</em>';
  }
  function knopf(){ return K.schritt===5?K.knopf():'Weiter zu: '+S[K.schritt].t.replace(' & Abschluss',''); }
  function ganz(html){ var d=$('#blatt'); if(d.open) d.close(); document.body.className='schluss'; $('#app').innerHTML=html; window.scrollTo(0,0); $('h1').focus(); }
  function abschnitt(s,i){
    var n=K.schritt, auf=i===n, da=K.SEL&&s.ids&&i<weit&&!auf&&K.pruefe(s.ids,true);
    return '<section class="ab-s'+(auf?' offen':'')+(da?' ok':'')+'" id="s'+i+'"><h2><button type="button" class="ab-k" data-zu="'+i+'" aria-expanded="'+auf+'"'+(auf?' aria-controls="i'+i+'"':'')+(i>weit?' disabled':'')+'>'+
      '<span class="st">'+(da?K.ic('check')+'<span class="vh">Fertig: </span>':i)+'</span><span class="tx"><span class="tt">'+s.t+'</span>'+(da?'<small>'+s.k()+'</small>':'')+'</span>'+(da?'<span class="ae">Ändern</span>':'')+'</button></h2>'+
      (auf?'<form class="ab-i" id="i'+i+'" novalidate>'+s.h()+'</form>':'')+'</section>';
  }
  K.zeichne=function(){
    var n=K.schritt; weit=Math.max(weit,n);
    if(K.fertig) return ganz(K.fertigHTML());
    if(K.unklar||(K.busy&&K.warZu)) return ganz(K.unklarHTML());
    var d=$('#blatt'); if(d.open) d.close(); document.body.className='';
    $('#app').innerHTML='<header class="kopf"><div class="kz"><div class="oben"><a href="/mitglieder"><img src="/assets/abschluss/fitinn-logo-weiss.svg" alt="Fit-Inn Trier" height="24"></a><a class="hilfe" href="'+KONTAKT+'" data-hilfe>Fragen?</a></div>'+
      '<h1>Mitglied werden</h1><p>'+(K.empfohlen?e(K.empfohlen)+'. ':'')+'Fünf kurze Abschnitte, alles auf einer Seite.</p></div></header>'+
      '<main class="raster"><div><div class="alle">'+S.map(function(s,i){return abschnitt(s,i+1);}).join('')+'</div>'+
      '<div class="leiste"><button type="button" class="zieh" data-blatt aria-haspopup="dialog">'+bar()+'</button><div id="melde"></div><button type="button" class="haupt" data-next>'+knopf()+'</button>'+(n===5?K.klick:'')+'</div>'+K.fuss+'</div>'+
      '<aside class="seite" aria-label="Dein Preis"><h2>Dein Preis</h2><div id="seite">'+K.preisHTML()+'</div></aside></main>';
    K.leiste($('.leiste')); K.codeZeigen(); melden();
    if(K.SEL&&!gemessen[n]){ gemessen[n]=1; K.mess('Abschluss Abschnitt',{abschnitt:n+' '+S[n-1].t}); }   // nur die Nummer des Abschnitts, keine Eingaben
  };
  function melden(){ var m=$('#melde'); if(m) m.innerHTML=K.meldung?'<div class="melde" role="alert">'+K.ic('warn')+'<span>'+K.meldung+'</span></div>':''; }
  K.hoch=function(){ var s=$('#s'+K.schritt); if(!s) return; if(K.schritt===1) window.scrollTo(0,0); else s.scrollIntoView({block:'start'}); var b=$('.ab-k',s); if(b) b.focus({preventScroll:true}); };

  /* Nach dem Laden: Stand aus der Browser-Historie (Neuladen) nur so weit öffnen, wie die Angaben davor stimmen */
  K.bereit=function(){ var z=+((history.state||{}).n)||1; for(var i=1;i<Math.min(z,5);i++) if(!K.pruefe(S[i-1].ids,true)) z=i;
    K.schritt=z; history.replaceState({n:z},''); K.zeichne(); K.preisLaden(); if(z>1&&!K.busy) K.hoch(); };

  function blatt(){ $('#blatt').innerHTML='<div class="bk"><h2 id="bt">Dein Preis</h2><button type="button" class="zu" data-schliessen aria-label="Schließen">'+K.ic('x')+'</button></div>'+K.preisHTML()+'<p class="recht">'+K.LEGAL+'</p>'; }
  K.beiPreis=function(){ var l=$('.zieh'); if(!l) return; l.innerHTML=bar(); $('#seite').innerHTML=K.preisHTML(); if($('#preis')) $('#preis').innerHTML=K.preisHTML();
    if($('#blatt').open){ var zu=document.activeElement&&document.activeElement.hasAttribute('data-schliessen'); blatt(); if(zu) $('[data-schliessen]').focus(); }
    if(K.PRICE!==null&&K.meldung===WARTE){ K.meldung=''; melden(); } };
  var WARTE='Der Preis wird noch berechnet. Bitte tippe gleich noch einmal.';

  K.beiAbschluss=function(){
    if(K.fertig||K.unklar||K.warZu){ if(!K.busy&&!K.unklar) K.warZu=false; K.zeichne(); return; }
    var b=$('[data-next]'); if(!b) return; b.innerHTML=knopf(); b.setAttribute('aria-busy',K.busy); b.setAttribute('aria-disabled',K.busy); $('.alle').inert=K.busy; melden();
  };
  K.weiter=function(){
    var n=K.schritt, i; if(K.busy||!K.SEL) return;
    if(n<5){ if(!K.pruefe(S[n-1].ids)) return; K.meldung=''; var z=n+1; while(z<weit&&z<5&&K.pruefe(S[z-1].ids,true)) z++; K.geh(z); return; }
    for(i=1;i<5;i++) if(!K.pruefe(S[i-1].ids,true)){ K.geh(i); K.pruefe(S[i-1].ids); return; }
    if(!K.pruefe(K.confIds())) return;
    if(K.PRICE===null){ K.meldung=WARTE; melden(); return; }   // nie abschließen, bevor der Preis dasteht
    K.abschluss();
  };
  var gehAlt=K.geh; K.geh=function(n,x){ var neu=n===5&&K.schritt!==5; gehAlt(n,x); if(neu) K.preisLaden(); };   // vor dem Abschluss mit allen Angaben neu rechnen, wie bisher
  K.beiZurueck=function(){ var d=$('#blatt'); if(d.open) d.close(); return false; };

  document.addEventListener('submit',function(ev){ ev.preventDefault(); });
  document.addEventListener('click',function(ev){
    var c=function(s){return ev.target.closest(s);}, z=c('[data-zu]');
    if(c('[data-hilfe]')&&window.LenaChat&&window.LenaChat.oeffnen){ ev.preventDefault(); window.LenaChat.oeffnen(); return; }
    if(K.busy) return;
    if(z){ if(+z.dataset.zu!==K.schritt){ K.meldung=''; K.geh(+z.dataset.zu); } }
    else if(c('[data-nochmal]')){ K.warZu=true; K.nochmalPruefen(); }
    else if(c('[data-next]')) K.weiter();
    else if(c('[data-blatt]')){ if(K.SEL){ blatt(); $('#blatt').showModal(); } }
    else if(c('[data-schliessen]')||ev.target.id==='blatt') $('#blatt').close();
  });

  /* Handy und Tablet: der runde Chat-Knopf würde Preis und Felder verdecken. Dort öffnet „Fragen?“ oben den Chat.
     Die Begrüßungsblase entfällt hier ganz, sie läge über dem Vertragstext. */
  function chatRegeln(){ var h=document.getElementById('lena-chat'), r=h&&h.shadowRoot, css='.gruss{display:none!important}@media(max-width:899px){.knopf{display:none!important}}'; if(!r) return false;
    try{ var b=new CSSStyleSheet(); b.replaceSync(css); r.adoptedStyleSheets=[].concat([].slice.call(r.adoptedStyleSheets),b); }
    catch(e){ var s=document.createElement('style'); s.textContent=css; r.appendChild(s); }   // ältere Browser
    return true; }
  if(!chatRegeln()) new MutationObserver(function(m,o){ if(chatRegeln()) o.disconnect(); }).observe(document.body,{childList:true});
  K.los();
})();
