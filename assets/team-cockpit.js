/* A-0397 · Teambereich „Heute-Cockpit“ (Entwurf A, live seit 17.12.2026).
 * Legt einen neuen Rahmen (Reiter oben, „Alle Bereiche“) und die Startseite „Heute“ über die
 * bestehende Team-Seite. Alle Ansichten, Lader, Zustände und Schreibwege der Team-Seite bleiben
 * unverändert – es geht keine Funktion verloren.
 * Rückfall auf die alte Ansicht (Notfall, ohne Hinweis in der Oberfläche): /team?alt=1
 * (gilt für diesen Tab, zurück mit /team?alt=0). */
(function(){
'use strict';
var ALT='fi_team_alt';
try{
  var q=new URLSearchParams(location.search);
  if(q.get('alt')==='1') sessionStorage.setItem(ALT,'1');
  else if(q.get('alt')==='0') sessionStorage.removeItem(ALT);
  if(sessionStorage.getItem(ALT)==='1') return;   // alte Ansicht unverändert
}catch(e){}
if(typeof window.renderShell!=='function' || typeof window.render!=='function' || typeof S!=='object') return;
document.documentElement.setAttribute('data-cockpit','1');

var LOGO='<span class="eLogoImg" role="img" aria-label="Fit-Inn"></span><span class="eLogoT">Team</span>';

var hinweisT=null;
function zeigeHinweis(t){
  var n=document.getElementById('cpToast');
  if(!n){ n=document.createElement('div'); n.id='cpToast'; n.setAttribute('role','status'); n.setAttribute('aria-live','polite'); document.body.appendChild(n); }
  n.textContent=t; n.classList.add('on'); clearTimeout(hinweisT); hinweisT=setTimeout(function(){ n.classList.remove('on'); },3200);
}

// ── Bereiche, in Alltagssprache gruppiert (alle heutigen Ansichten) ──
var GRUPPEN=[
  {t:'Tagesgeschäft',k:['dash','inbox','appts','trial','members','newmembers']},
  {t:'Kasse & Shop',k:['kassenbuch','shoporders']},
  {t:'Lena & WhatsApp',k:['finn','journeys','msg','leads','wb']},
  {t:'Wissen & App',k:['help','feedback','tester','community','stats']}
];
var LBL={dash:'Heute',inbox:'Posteingang',appts:'Termine',trial:'Probetraining',members:'Mitglieder',newmembers:'Neue Mitglieder',
  kassenbuch:'Kassenbuch',shoporders:'Shop-Bestellungen',finn:'Lena & Magicline',journeys:'WhatsApp-Abläufe',msg:'Nachricht senden',
  leads:'Interessenten',wb:'Rückholung',help:'Hilfe-Artikel',feedback:'App-Feedback',tester:'App-Tester',community:'Community',stats:'Auswertungen',mehr:'Mehr'};
var ICK={dash:'dash',inbox:'inbox',appts:'appts',trial:'appts',members:'members',newmembers:'newmembers',kassenbuch:'kassenbuch',shoporders:'shop',
  finn:'assist',journeys:'msg',msg:'msg',leads:'leads',wb:'wb',help:'help',feedback:'feedback',tester:'tester',community:'members',stats:'stats'};
var EXTRA={
  search:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  plus:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  euro:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 6.5A7 7 0 1 0 17.5 17.5"/><path d="M4 10h9M4 14h9"/></svg>',
  doc:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  grid:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  chev:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>',
  wa:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.2A8 8 0 1 1 20 11.5z"/></svg>',
  close:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  minus:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
  plus2:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};
function ic(k){ return EXTRA[k]||IC[ICK[k]||k]||''; }
function sichtbar(k){ return k==='dash'||canSee(k); }

// ── Tagesdaten (alles aus vorhandenen Ladern, nur lesend) ──
function termineHeute(){
  var mo=apptMonday(new Date()).getTime(), c=S.apptWeekCache[apptWeekKey(mo)];
  if(!c||!c.loaded) return null;
  var k=apptDayKey(new Date());
  return (c.appts||[]).filter(function(a){ return a.start && apptDayKey(new Date(a.start))===k; })
    .sort(function(a,b){ return new Date(a.start)-new Date(b.start); });
}
function istProbe(a){ return /probe/i.test(String(a.title||'')); }
function offen(){ return S.convs.filter(function(c){ return c.teamStatus!=='abgeschlossen'; }); }
function lenaUebergaben(){ return offen().filter(function(c){ return c.channel==='whatsapp' && c.teamStatus==='neu'; }); }
function kasseHeute(){
  if(!isAdmin()||!S.kb||!S.kbDraft) return null;
  var n=new Date(), key=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0');
  if(S.kb.key!==key) return {anderer:true};
  var t=kbCompute(S.kbDraft), r=t.rows[n.getDate()-1]||{};
  return {tag:n.getDate(),zeile:r,ende:t.endbestand,geschlossen:!!S.kb.closed};
}
function aufgaben(){
  var L=[];
  offen().filter(function(c){ return c.teamStatus==='neu'; }).forEach(function(c){
    L.push({art:c.channel==='whatsapp'?'wa':'vorgang',titel:(c.member&&c.member.name)||'Mitglied',text:(c.channel==='whatsapp'&&c.type==='whatsapp')?'Nachricht per WhatsApp':(tm(c.type).l+' · '+chan(c.channel)),zeit:rel(c.updatedAt),key:c.key,prio:c.priority==='hoch'});
  });
  var probe=(termineHeute()||[]).filter(istProbe);
  if(probe.length) L.push({art:'probe',titel:probe.length+(probe.length===1?' Probetraining heute':' Probetrainings heute'),text:probe.map(function(a){ return apptTime(a.start); }).join(' · ')+' Uhr',go:'appts'});
  var kh=kasseHeute();
  if(kh && !kh.anderer && !kh.geschlossen && !kh.zeile.hasEntry && new Date().getHours()>=12) L.push({art:'kasse',titel:'Kassenbuch: heute noch nichts eingetragen',text:'Kaffee, Shakes und Ausgaben des Tages',go:'kassenbuch'});
  var dues=(S.dues||[]).filter(function(m){ return m && (m.inDebtCollection||(m.dunningLevel||0)>0||(m.openTotal||0)>0); });
  if(isAdmin()&&dues.length) L.push({art:'geld',titel:dues.length+' Mitglieder mit offenem Beitrag',text:'Liste weiter unten auf dieser Seite',go:'dues'});
  return L;
}
// „geöffnet/geschlossen“ aus den Magicline-Öffnungszeiten (/api/hours, inkl. Schließtage);
// ohne Daten: null (dann steht kein Status da – lieber nichts als etwas Falsches).
var TAGE=['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'];
var oeffnung=null, oeffnungLaedt=false;
function ladeOeffnung(){
  if(oeffnung||oeffnungLaedt) return; oeffnungLaedt=true;
  fetch('/api/hours',{headers:{'Accept':'application/json'}}).then(function(r){ return r.ok?r.json():null; })
    .then(function(d){ oeffnung=(d&&d.available&&Array.isArray(d.openingHours))?d:{leer:true}; if(S.screen==='dash') scheduleRender(); })
    .catch(function(){ oeffnung={leer:true}; });
}
function minuten(t){ var p=String(t||'').split(':'); return (parseInt(p[0],10)||0)*60+(parseInt(p[1],10)||0); }
function studioOffen(jetzt){
  if(!oeffnung||oeffnung.leer) return null;
  var d=jetzt||new Date(), tag=d.getDay(), m=d.getHours()*60+d.getMinutes();
  var zu=(oeffnung.closingHours||[]).some(function(c){ var a=new Date(c.dateTimeFrom), b=new Date(c.dateTimeTo); return d>=a && d<b; });
  if(zu) return false;
  return oeffnung.openingHours.some(function(o){
    var von=TAGE.indexOf(o.dayOfWeekFrom), bis=TAGE.indexOf(o.dayOfWeekTo); if(von<0||bis<0) return false;
    var imBereich=von<=bis ? (tag>=von&&tag<=bis) : (tag>=von||tag<=bis);
    return imBereich && m>=minuten(o.timeFrom) && m<minuten(o.timeTo);
  });
}
window.__cockpitStudioOffen=function(d,daten){ var alt=oeffnung; oeffnung=daten; try{ return studioOffen(d); } finally { oeffnung=alt; } };   // für Tests
function datumText(){ return new Date().toLocaleDateString('de-DE',{weekday:'long',day:'numeric',month:'long'}); }

// Lädt, was die Startseite braucht (ergänzt das bisherige goScreen('dash')).
var echtesGo=window.goScreen;
window.goScreen=function(k){
  echtesGo(k);
  if(k==='dash') ladeHeute();
};
var heuteGeladen=0;
function ladeHeute(){
  if(Date.now()-heuteGeladen<20000) return; heuteGeladen=Date.now();
  var mo=apptMonday(new Date()).getTime();
  delete S.apptWeekCache[apptWeekKey(mo)];
  loadStudioApptsWeek(mo).then(function(){ scheduleRender(); });
  if(isAdmin() && !S.kbLoaded && !S.kbLoading) loadKassenbuch();
  if(!S.newMembersLoaded && !S.newMembersLoading) loadNewMembers();
  if(!S.liveCheckins) loadLiveCheckins();
  if(!S.util) loadUtil();
  ladeOeffnung();
  if(!S.convs.length && !S.loading) loadInbox();
}

// ── Bausteine der Startseite ──
function auslastungBlock(klein){
  var u=S.util, lc=S.liveCheckins||{};
  var pct=u&&u.percent!=null?Math.max(0,Math.min(100,u.percent)):null;
  var stufe=!u?'':(u.status==='high'?'voll':(u.status==='medium'?'gut besucht':'ruhig'));
  return '<section class="eBox eAus'+(klein?' klein':'')+'" aria-label="Studio jetzt">'+
    '<div class="eKopf"><h2>Im Studio</h2>'+(function(){ var o=studioOffen(); return o==null?'':'<span class="ePunkt '+(o?'auf':'zu')+'">'+(o?'geöffnet':'geschlossen')+'</span>'; })()+'</div>'+
    '<p class="eAus-zahl"><strong>'+(u&&u.count!=null?u.count:'–')+'</strong> Personen gerade da'+(stufe?' · '+stufe:'')+'</p>'+
    '<div class="eBar" role="img" aria-label="Auslastung '+(pct==null?'unbekannt':pct+' Prozent')+'"><span style="width:'+(pct==null?0:Math.max(2,pct))+'%"></span></div>'+
    '<p class="eAus-sub">'+(pct==null?'Auslastung lädt …':pct+' % ausgelastet')+' · '+(lc.present||0)+' Besuche heute</p>'+
  '</section>';
}
function initialen(n){ n=String(n||'').trim(); if(!n) return '·'; var p=n.split(/\s+/); return ((p[0][0]||'')+(p.length>1?(p[p.length-1][0]||''):'')).toUpperCase(); }
function checkinListe(max){
  var r=((S.liveCheckins||{}).recent||[]).slice(0,max||6);
  if(!r.length) return '<p class="eLeer">Heute noch keine Check-ins gemeldet.</p>';
  return '<ul class="eListe">'+r.map(function(c){ return '<li><span class="eAv gruen">'+esc(initialen(c.name))+'</span><span class="eL-t"><b>'+esc(c.name||'Mitglied')+'</b><small>eingecheckt</small></span><time>'+esc(rel(c.at))+'</time></li>'; }).join('')+'</ul>';
}
function termineListe(){
  var th=termineHeute();
  if(th==null) return '<p class="eLeer">Termine werden geladen …</p>';
  if(!th.length) return '<p class="eLeer">Heute keine Termine im Kalender.</p>';
  var jetzt=Date.now();
  return '<ul class="eListe eZeit">'+th.map(function(a){ var vorbei=new Date(a.end||a.start).getTime()<jetzt;
    return '<li class="'+(vorbei?'vorbei':'')+(istProbe(a)?' probe':'')+'"><time>'+esc(apptTime(a.start))+'</time><span class="eL-t"><b>'+esc(a.title||'Termin')+'</b>'+'</span></li>'; }).join('')+'</ul>';
}
function aufgabenListe(max){
  if(S.loading && !S.convs.length) return '<p class="eLeer">Anliegen werden geladen …</p>';
  var L=aufgaben().slice(0,max||8);
  if(!L.length) return '<p class="eLeer gut">Alles erledigt – keine neuen Anliegen.</p>';
  return '<ul class="eListe eTodo">'+L.map(function(a){
    var sym=a.art==='wa'?EXTRA.wa:(a.art==='kasse'||a.art==='geld'?EXTRA.euro:(a.art==='probe'?IC.appts:IC.inbox));
    var attr=a.key?'data-eopen="'+esc(a.key)+'"':'data-ego="'+esc(a.go)+'"';
    return '<li><button class="eRow" '+attr+'><span class="eSym '+a.art+'">'+sym+'</span><span class="eL-t"><b>'+esc(a.titel)+(a.prio?' <em class="eTag dring">dringend</em>':'')+'</b><small>'+esc(a.text)+'</small></span>'+(a.zeit?'<time>'+esc(a.zeit)+'</time>':'')+'<span class="eChev">'+EXTRA.chev+'</span></button></li>';
  }).join('')+'</ul>';
}
function kasseBlock(mitEingabe){
  if(!isAdmin()) return '';
  var k=kasseHeute();
  if(!k) return '<section class="eBox eKasse"><div class="eKopf"><h2>Kasse heute</h2></div><p class="eLeer">Kassenbuch wird geladen …</p></section>';
  if(k.anderer) return '<section class="eBox eKasse"><div class="eKopf"><h2>Kasse heute</h2></div><p class="eLeer">Im Kassenbuch ist gerade ein anderer Monat offen.</p><button class="eBtn sek" data-ekb="heute">Heutigen Monat öffnen</button></section>';
  var z=k.zeile||{};
  var h='<section class="eBox eKasse" aria-label="Kasse heute"><div class="eKopf"><h2>Kasse heute</h2><span class="eTag">'+esc(k.tag+'. '+KB_MON[new Date().getMonth()+1])+'</span></div>';
  if(mitEingabe && !k.geschlossen){
    h+='<div class="eStep">'+[['kaffee','Kaffee'],['eiweissshake','Eiweißshake'],['eiweissbeutel','Eiweißbeutel']].map(function(a){
      var v=z[a[0]]||0;
      return '<div class="eStep-z"><span>'+a[1]+'</span><div class="eStep-c"><button aria-label="'+a[1]+' eins weniger" data-kbstep="'+a[0]+'" data-d="-1">'+EXTRA.minus+'</button><output aria-live="polite">'+v+'</output><button aria-label="'+a[1]+' eins mehr" data-kbstep="'+a[0]+'" data-d="1">'+EXTRA.plus2+'</button></div></div>';
    }).join('')+'</div>';
  }
  h+='<dl class="eKz"><div><dt>Einnahmen heute</dt><dd>'+kbEuro(z.einnahmen||0)+'</dd></div><div><dt>Ausgaben heute</dt><dd>'+kbEuro(z.ausgaben||0)+'</dd></div><div><dt>Bestand laut Buch</dt><dd>'+kbEuro(z.bestand!=null?z.bestand:k.ende)+'</dd></div></dl>'+
    '<button class="eBtn sek" data-ego="kassenbuch">Ganzes Kassenbuch</button>'+((S.kbDirty||S.kbLastSaved)&&typeof kbSaveHint==='function'?'<p class="eHin ok" id="cpKbHint" aria-live="polite">'+esc(kbSaveHint())+'</p>':'')+'</section>';
  return h;
}
function schnell(){
  var t=[
    {go:'members',l:'Mitglied suchen',s:'Profil, Vertrag, Check-ins',i:'search'},
    {go:'trial',l:'Probetraining buchen',s:'freie Zeiten aus Magicline',i:'plus'},
    {go:'teilnahme',l:'Teilnahme­bestätigung',s:'Besuche als PDF',i:'doc'}
  ];
  if(isAdmin()) t.splice(2,0,{go:'kassenbuch',l:'Kasse eintragen',s:'Kaffee, Shakes, Ausgaben',i:'euro'});
  return '<div class="eSchnell" role="group" aria-label="Schnellaktionen">'+t.map(function(x){ return '<button class="eQ" data-ego="'+x.go+'"><span class="eQ-i">'+ic(x.i)+'</span><span class="eQ-t"><b>'+x.l+'</b><small>'+x.s+'</small></span></button>'; }).join('')+'</div>';
}
function suchfeld(){
  return '<form class="eSuche" role="search" data-esuche="1"><label for="eSu" class="sr">Mitglied suchen</label><span class="eSuche-i" aria-hidden="true">'+EXTRA.search+'</span><input id="eSu" type="search" enterkeyhint="search" autocomplete="off" placeholder="Name oder Mitgliedsnummer"><button type="submit">Suchen</button></form>';
}
function satz(){
  var o=offen().length, n=offen().filter(function(c){ return c.teamStatus==='neu'; }).length, w=lenaUebergaben().length, th=termineHeute();
  var teile=[];
  teile.push(n?('<b>'+n+'</b> '+(n===1?'neues Anliegen':'neue Anliegen')):'keine neuen Anliegen');
  if(w) teile.push('davon <b>'+w+'</b> per WhatsApp');
  if(th) teile.push('<b>'+th.length+'</b> '+(th.length===1?'Termin':'Termine')+' heute');
  return teile.join(' · ')+(o>n?' · '+o+' offen insgesamt':'');
}
function kennzahlen(){
  var c=S.counts||{};
  var k=[['open','Offen',c.open],['neu','Neu',c.neu],['open','Ungelesen',c.unread],['done','Erledigt',c.done]];
  return '<div class="eKz-reihe" role="group" aria-label="Posteingang nach Stand">'+k.map(function(x){ return '<button data-efilter="'+x[0]+'"><b>'+(x[2]==null?'–':x[2])+'</b> '+x[1]+'</button>'; }).join('')+'</div>';
}
function aktivitaet(){ return '<section class="eBox eAkt"><div class="eKopf"><h2>Letzte Aktivität</h2></div>'+(typeof activityHTML==='function'?activityHTML():'')+'</section>'; }
function aktualisieren(){
  heuteGeladen=0; loadInbox();
  var sc=S.screen;
  if(sc==='dash'){ ladeHeute(); if(isAdmin()){ loadChurn(); loadDues(); loadRetentionOffers(); } }
  else if(sc==='members') loadMembers(); else if(sc==='appts') apptRefreshWeek(); else if(sc==='help') loadArticles(); else if(sc==='stats') loadStats();
  else if(sc==='finn') loadFinn(); else if(sc==='journeys') loadJourneys(); else if(sc==='msg') loadBroadcastCount(); else if(sc==='leads') loadLeads();
  else if(sc==='tester') loadTesters(); else if(sc==='kassenbuch') loadKassenbuch(S.kbMonth); else if(sc==='feedback') loadFeedback();
  else if(sc==='newmembers') loadNewMembers(); else if(sc==='shoporders') loadShopOrders();
  zeigeHinweis('Wird aktualisiert …');
}
var RELOAD='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v5h-5"/></svg>';
function wer(){ return '<span class="eWer"><span class="eWer-av" aria-hidden="true">'+esc(meInitials())+'</span><span><b>'+esc(meDisplayName())+'</b><small>'+esc(roleLabel())+'</small></span></span>'; }
function gruss(){ var h=new Date().getHours(); return h<11?'Guten Morgen':(h<17?'Hallo':(h<22?'Guten Abend':'Noch wach?')); }
// Karten der bisherigen Übersicht, die nicht verloren gehen dürfen (Rückhol-Angebote, Risiko, Beiträge).
function rueckholKarte(){ return (typeof dashRetentionCard==='function'?dashRetentionCard():''); }
function mehrDashKarten(){
  var h=(typeof churnCardHTML==='function'?churnCardHTML():'')+(typeof duesCardHTML==='function'?duesCardHTML():'');
  return h?'<div class="eAlt" id="eDues"><h2 class="eGrp">Mitglieder im Blick</h2>'+h+'</div>':'';
}


// ── Startseite „Heute“ ──
function heuteA(){
  var w=el('<div class="scrl eSeite eHeuteA"></div>');
  w.innerHTML='<div class="eWrap">'+
    '<header class="eHero"><p class="eDatum">'+esc(datumText())+'</p><h1>'+gruss()+'</h1><p class="eSatz">'+satz()+'</p>'+suchfeld()+'</header>'+
    kennzahlen()+schnell()+rueckholKarte()+
    '<div class="eSpalten">'+
      '<div class="eSp"><section class="eBox"><div class="eKopf"><h2>Jetzt erledigen</h2><button class="eLink" data-ego="inbox">Posteingang</button></div>'+aufgabenListe(8)+'</section>'+
        '<section class="eBox"><div class="eKopf"><h2>Termine heute</h2><button class="eLink" data-ego="appts">Ganze Woche</button></div>'+termineListe()+'</section></div>'+
      '<div class="eSp">'+auslastungBlock()+kasseBlock(true)+
        '<section class="eBox"><div class="eKopf"><h2>Zuletzt eingecheckt</h2></div>'+checkinListe(6)+'</section></div>'+
    '</div>'+mehrDashKarten()+aktivitaet()+'</div>';
  return w;
}

function verdrahten(scope){
  scope.querySelectorAll('[data-ego]').forEach(function(b){ b.onclick=function(ev){ if(ev&&b.tagName==='A') ev.preventDefault(); springe(b.getAttribute('data-ego')); }; });
  scope.querySelectorAll('[data-efilter]').forEach(function(b){ b.onclick=function(){ S.filter=b.getAttribute('data-efilter'); goScreen('inbox'); }; });
  scope.querySelectorAll('[data-openk]').forEach(function(b){ b.onclick=function(){ S.screen='inbox'; openConv(b.getAttribute('data-openk')); }; });
  scope.querySelectorAll('[data-ereload]').forEach(function(b){ b.onclick=aktualisieren; });
  scope.querySelectorAll('[data-eopen]').forEach(function(b){ b.onclick=function(){ S.screen='inbox'; openConv(b.getAttribute('data-eopen')); }; });
  scope.querySelectorAll('[data-ekb]').forEach(function(b){ b.onclick=function(){ var n=new Date(); loadKassenbuch(n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')); }; });
  scope.querySelectorAll('[data-churnprof],[data-duesprof],[data-rhprof]').forEach(function(b){ b.onclick=function(){ var id=b.getAttribute('data-churnprof')||b.getAttribute('data-duesprof')||b.getAttribute('data-rhprof'); if(id){ S.screen='members'; openProfile(id); } }; });
  scope.querySelectorAll('[data-esuche]').forEach(function(f){
    f.onsubmit=function(ev){ ev.preventDefault(); var v=f.querySelector('input').value.trim(); goScreen('members'); if(v){ onMemberSearch(v); var i=document.querySelector('.mainBody input[type="search"],.mainBody input[placeholder*="uch"]'); if(i) i.value=v; } };
  });
  scope.querySelectorAll('[data-kbstep]').forEach(function(b){ b.onclick=function(){
    var f=b.getAttribute('data-kbstep'), d=parseInt(b.getAttribute('data-d'),10), tag=new Date().getDate();
    if(!S.kbDraft) return;
    var akt=parseInt(((S.kbDraft.days||{})[String(tag)]||{})[f]||0,10)||0; var neu=Math.max(0,akt+d);
    if(neu===akt) return;
    kbSetField(tag,f,neu?String(neu):''); render();
  }; });
}
function springe(k){
  if(k==='teilnahme'){ goScreen('members'); zeigeHinweis('Mitglied suchen und öffnen – die Teilnahmebestätigung steht im Profil unter „Dokumente & Bestätigungen“.'); return; }
  if(k==='dues'){ var d=document.getElementById('eDues'); if(d) d.scrollIntoView({block:'start'}); return; }
  goScreen(k);
}

// ── „Alle Bereiche“ (Blatt) ──
function bereicheHTML(){
  return GRUPPEN.map(function(g){
    var ks=g.k.filter(sichtbar); if(!ks.length) return '';
    return '<h2 class="eGrp">'+g.t+'</h2><ul class="eKachelnetz">'+ks.map(function(k){
      return '<li><button data-ego="'+k+'" '+(S.screen===k?'aria-current="page"':'')+'><span class="eMi">'+ic(k)+'</span><span class="eL-t"><b>'+LBL[k]+'</b></span>'+badge(k)+'</button></li>'; }).join('')+'</ul>';
  }).join('')+
  '<h2 class="eGrp">Konto</h2><ul class="eInset eMenue">'+
    (alsAppInstalliert()?'':'<li><button data-eact="home"><span class="eL-t"><b>Aufs Handy legen</b></span><span class="eChev">'+EXTRA.chev+'</span></button></li>')+
    '<li><button data-eact="app"><span class="eL-t"><b>Zur Mitglieder-App</b></span><span class="eChev">'+EXTRA.chev+'</span></button></li>'+
    '<li><button data-eact="logout" class="rot"><span class="eL-t"><b>Abmelden</b></span></button></li></ul>';
}
function kontoVerdrahten(scope){
  scope.querySelectorAll('[data-eact]').forEach(function(b){ b.onclick=function(){ var a=b.getAttribute('data-eact'); S.navOpen=false;
    if(a==='home'){ S.homeSheet=true; render(); } else if(a==='app'){ location.assign('/mitglieder'); } else if(a==='logout'){ logout(); } }; });
}

// ── Rahmen ──
window.dashNode=heuteA;
function aktivTab(k){ return S.screen===k; }
function badge(k){
  var n=0;
  if(k==='inbox') n=S.counts.open||0;
  else if(k==='appts') n=S.convs.filter(function(c){ return (c.type==='termin'||c.type==='probetraining'||c.type==='probe') && c.teamStatus!=='abgeschlossen'; }).length;
  return n?'<span class="eBadge" aria-label="'+n+' offen">'+n+'</span>':'';
}
function kopfTitel(title,sub){
  if(S.screen==='dash') return '';
  return '<div class="eTitel"><div><h1>'+esc(LBL[S.screen]||title)+'</h1>'+(sub?'<p>'+esc(sub)+'</p>':'')+'</div></div>';
}
window.renderShell=function(content,title,sub){
  root.innerHTML='';
  var app=el('<div class="eApp eA"></div>');
  var tabs=['dash','inbox','members','appts'].concat(isAdmin()?['kassenbuch']:['trial']);
  var H='<header class="eTop"><div class="eTop-in">'+
      '<a class="eLogo" href="/team" data-ego="dash" aria-label="Fit-Inn Team, Heute">'+LOGO+'</a>'+
      '<nav class="eTabs" aria-label="Hauptbereiche">'+tabs.map(function(k){ return '<button data-ego="'+k+'" '+(aktivTab(k)?'aria-current="page"':'')+'>'+LBL[k]+badge(k)+'</button>'; }).join('')+'</nav>'+
      '<span class="eWerTop">'+wer()+'</span>'+
      '<button class="eIcon" data-ereload="1" aria-label="Aktualisieren" title="Aktualisieren">'+RELOAD+'</button>'+
      '<button class="eAlle" data-eall="1" aria-label="Alle Bereiche" aria-haspopup="dialog" aria-expanded="'+(S.navOpen?'true':'false')+'">'+EXTRA.grid+'<span>Alle Bereiche</span></button>'+
    '</div></header>';
  app.innerHTML=H+'<main class="eMain" id="cpMain">'+kopfTitel(title,sub)+'<div class="mainBody"></div></main>';
  app.querySelector('.mainBody').appendChild(content);
  root.appendChild(app);
  if(S.navOpen){
    var bl=el('<div class="eBlatt" role="dialog" aria-modal="true" aria-label="Alle Bereiche"><div class="eBlatt-s" data-ezu="1"></div><div class="eBlatt-p"><div class="eBlatt-k"><b>Alle Bereiche</b><button data-ezu="1" aria-label="Schließen">'+EXTRA.close+'</button></div>'+wer()+bereicheHTML()+'</div></div>');
    root.appendChild(bl); verdrahten(bl); kontoVerdrahten(bl);
    bl.querySelectorAll('[data-ezu]').forEach(function(b){ b.onclick=function(){ S.navOpen=false; render(); var a=document.querySelector('[data-eall]'); if(a) a.focus(); }; });
    setTimeout(function(){ var f=bl.querySelector('.eBlatt-p button[data-ego]'); if(f) f.focus(); },30);
  }
  if(S.homeSheet){ var hS=el(homeSheetHTML()); root.appendChild(hS); wireHomeSheet(hS); }
  if(S.screen==='shoporders' && S.soOpen){ var soN=el(soDetailHTML()); if(soN){ root.appendChild(soN); wireSoDetail(soN); } }
  verdrahten(app); kontoVerdrahten(app);
  app.querySelectorAll('[data-eall]').forEach(function(b){ b.onclick=function(){ S.navOpen=true; render(); }; });
  // Am Handy scrollt die Reiterleiste: aktiven Reiter sichtbar halten.
  var leiste=app.querySelector('.eTabs'), aktiv=leiste&&leiste.querySelector('[aria-current]');
  if(aktiv && leiste.scrollWidth>leiste.clientWidth){ var l=aktiv.offsetLeft-leiste.offsetLeft, r=l+aktiv.offsetWidth; if(r>leiste.clientWidth) leiste.scrollLeft=r-leiste.clientWidth+12; else if(l<leiste.scrollLeft) leiste.scrollLeft=l; }
  restoreMainScroll(app.querySelector('.mainBody'));
};

// Escape schließt „Alle Bereiche“ – egal, wo der Fokus gerade steht.
document.addEventListener('keydown',function(ev){
  if(ev.key!=='Escape'||!S.navOpen||!document.querySelector('.eBlatt')) return;
  S.navOpen=false; render(); var a=document.querySelector('[data-eall]'); if(a) a.focus();
});

// Speicherstand der Kasse auch auf „Heute“ nachführen (ohne Voll-Render).
var echtesKbUi=window.kbUpdateSaveUi;
if(typeof echtesKbUi==='function') window.kbUpdateSaveUi=function(){ echtesKbUi(); var h=document.getElementById('cpKbHint'); if(h&&typeof kbSaveHint==='function') h.textContent=kbSaveHint(); };

// Start: Tagesdaten holen und im neuen Rahmen zeichnen
if(S.token){ if(S.screen==='dash') ladeHeute(); render(); }
})();
