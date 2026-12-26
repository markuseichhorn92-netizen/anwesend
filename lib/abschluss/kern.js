/* A-0734 Neuer Online-Abschluss, Kern: Tarife, Preise, Felder, Prüfung, Abschluss. Ansicht siehe seite.js.
   Texte, Rechenweg der Preisentwicklung (A-0731) und die Felder für /api/contract/create sind dieselben wie in mitglied-werden.html;
   tests/abschluss-a0734.test.js vergleicht beide. Bei Änderungen an Tariftexten also beide Seiten pflegen. */
window.K=(function(){
  'use strict';
  var K={}, q=new URLSearchParams(location.search), KEY='fi-abschluss', LAUF='fi-abschluss-lauf', TEL='0651 308524';
  var esc=K.esc=function(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});};
  var $=K.$=function(s,r){return (r||document).querySelector(s);}, $$=K.$$=function(s,r){return [].slice.call((r||document).querySelectorAll(s));};
  var pad=function(n){return (n<10?'0':'')+n;};
  var iso=K.iso=function(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());};   // Ortszeit, nicht UTC
  var ic=K.ic=function(n){var p={check:'<path d="M20 6 9 17l-5-5"/>',back:'<path d="m15 5-7 7 7 7"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>',warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.1"/>',out:'<path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5"/>',lock:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'}[n];
    return '<svg class="ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';};

  K.INCLUDED=['Komplette Nutzung des Clubs','Cardio Entertainment','Mineralgetränke','Trainingspläne','TechnoGym App','W-LAN','Gesundheits-Check-up'];
  K.LEGAL='Der Vertrag startet mit angekreuzter Laufzeit, verlängert sich automatisch und ist mit 4-wöchiger Frist in Textform kündbar. Abbuchung erfolgt via SEPA-Lastschriftmandat im 14-tägigen Rhythmus. Sämtliche Beiträge enthalten die gesetzliche Mehrwertsteuer.';
  K.SEPA='Ich erteile das SEPA-Lastschriftmandat zum Einzug der Beiträge.';
  K.SEPAHINT='Mit Angabe deiner IBAN erteilst du Fit-Inn Trier ein SEPA-Lastschriftmandat zum Einzug der fälligen Beiträge.';
  var W='https://www.fit-inn-trier.de/';
  var LINKS=[[/datenschutz/i,W+'datenschutz-fit-inn-trier','Datenschutzerklärung'],[/vertragsbeding|agb/i,W+'agbs-fit-inn-trier','AGB'],[/hausordnung/i,W+'hausordnung','Hausordnung'],[/widerruf/i,W+'kundigungsbedingungen-fit-inn-trier','Kündigung und Widerruf']];
  /* Link-Angaben wie bisher: ref/code = Werber (geht als referralCode mit), voucher = Gutschein, name = nur Anzeige */
  var REF=(q.get('ref')||q.get('code')||'').trim().toUpperCase().slice(0,40), VOUCHER=(q.get('voucher')||'').trim().slice(0,60);
  var rn=(q.get('name')||'').trim().replace(/[^\p{L}\s\-]/gu,'').slice(0,40);
  K.empfohlen=rn?'Empfohlen von '+rn.charAt(0).toUpperCase()+rn.slice(1):REF?'Empfohlen von einem Mitglied':'';
  K.fuss='<footer class="fuss"><p>Familiäres Studio in Trier. 4,9 Google-Bewertung. SSL‑verschlüsselt.</p><nav aria-label="Rechtliches"><a href="'+W+'impressum-fit-inn-trier" target="_blank" rel="noopener">Impressum</a><a href="'+W+'datenschutz-fit-inn-trier" target="_blank" rel="noopener">Datenschutz</a><a href="'+W+'agbs-fit-inn-trier" target="_blank" rel="noopener">AGB</a><a href="'+W+'kundigungsbedingungen-fit-inn-trier" target="_blank" rel="noopener">Widerruf</a></nav></footer>';

  var frist=function(ms){return window.AbortSignal&&AbortSignal.timeout?AbortSignal.timeout(ms):undefined;};
  /* ---- Zustand. IBAN und Häkchen werden nie gespeichert, alles andere nur in diesem Tab. ---- */
  K.F={country:'DE',code:'',startDate:iso(new Date())};
  try{ var alt=JSON.parse(sessionStorage.getItem(KEY)||'null'); if(alt){ Object.assign(K.F,alt); if(!(K.F.startDate>=iso(new Date()))) K.F.startDate=iso(new Date()); } }catch(e){}
  if(VOUCHER) K.F.code=VOUCHER;
  K.RATES=[]; K.SEL=null; K.PRICE=null; K.err={}; K.busy=false;
  function merken(){ try{ var o={}; Object.keys(K.F).forEach(function(k){ if(k!=='iban'&&k.indexOf('conf_')!==0) o[k]=K.F[k]; }); o.rate=K.SEL&&K.SEL.id; sessionStorage.setItem(KEY,JSON.stringify(o)); }catch(e){} }

  /* ---- Texte rund um den Preis (aus A-0731) ---- */
  var unitDE={WEEK:'Woche',MONTH:'Monat',YEAR:'Jahr',DAY:'Tag'}, pluralDE={WEEK:'Wochen',MONTH:'Monate',YEAR:'Jahre',DAY:'Tage'};
  var eur=K.eur=function(n){return (Math.round(n*100)/100).toLocaleString('de-DE',{minimumFractionDigits:2})+'\u00a0€';};
  var termText=K.termText=function(t){return t.termValue+' '+((t.termValue>1?pluralDE:unitDE)[t.termUnit]||t.termUnit);};
  var dateDE=K.dateDE=function(s){return s?s.slice(8,10)+'.'+s.slice(5,7)+'.'+s.slice(0,4):'';};
  var perUnit=K.perUnit=function(t){return ' / '+(unitDE[t.paymentFrequencyUnit]||'Woche');};
  var perMonth=function(t,p){return t.paymentFrequencyUnit==='WEEK'?'rund '+eur(p*52/12)+' im Monat':'';};
  var afterText=K.afterText=function(s){return s.afterValue+' '+(s.afterUnit==='WEEK'?(s.afterValue>1?'Wochen':'Woche'):(s.afterValue>1?'Monaten':'Monat'));};
  var hasRules=K.hasRules=function(t){var r=t.priceRules;return !!(r&&(r.steps.length||r.hints.length));};
  var hintText=function(t){return t.priceRules.hints.map(esc).join(' ');};
  K.t=function(b){b=b||K.SEL;return ((b&&b.terms)||[])[0]||{};};
  K.rateLabel=function(b){b=b||K.SEL;var tt=termText(K.t(b));return b.name.indexOf(tt)>=0?b.name:b.name+' · '+tt;};
  K.later=function(t){ if(!hasRules(t)) return ''; return t.priceRules.steps.length?t.priceRules.steps.map(function(s){return 'nach '+afterText(s)+' '+eur(s.price);}).join(', '):hintText(t); };
  K.fee=function(t){return t.flatFees&&t.flatFees.length?t.flatFees[0]:null;};
  function priceDevelopment(t,base,dev,voucher){
    if(!hasRules(t)) return '';
    var li=function(title,sub,p){var m=perMonth(t,p);return '<li><div><b>'+title+'</b>'+(sub?'<small>'+sub+'</small>':'')+'</div><div class="pr"><b>'+eur(p)+perUnit(t)+'</b>'+(m?'<small>'+m+'</small>':'')+'</div></li>';};
    var steps=t.priceRules.steps, items='', note='';
    if(dev){ items=dev.map(function(p,i){return i===0?li('Zum Start','bis '+dateDE(p.to),p.price):li('Ab '+dateDE(p.from),'',p.price);}).join('');
      note='Der Startpreis gilt mindestens '+afterText(steps[0]).replace('Monaten','Monate')+', immer bis einschließlich Sonntag.'; }
    else if(steps.length&&!voucher){ items=li('Zum Start','die ersten '+afterText(steps[0]).replace('Monaten','Monate'),base)+steps.map(function(s){return li('Danach','nach '+afterText(s),s.price);}).join(''); }
    else { items=li('Zum Start','',base); note=(voucher?'Laut Tarif ohne Gutschein: ':'')+hintText(t); }
    if(t.paymentFrequencyUnit==='WEEK') note+=(note?' ':'')+'Monatswerte sind umgerechnet: 52 Wochen auf 12 Monate.';
    return '<div class="pdev"><h3>So entwickelt sich dein Beitrag</h3><ol>'+items+'</ol>'+(note?'<p>'+note+'</p>':'')+'</div>';
  }
  var row=function(k,v,c){return '<div class="zr'+(c?' '+c:'')+'"><span>'+k+'</span><b>'+v+'</b></div>';};
  K.preisHTML=function(){
    if(!K.SEL) return '<p class="laedt" role="status">Tarife werden geladen …</p>';
    var t=K.t(), P=K.PRICE, h=row('Tarif',esc(K.rateLabel()));
    if(P===null) return '<div class="preis" aria-busy="true">'+h+'<p class="laedt" role="status">Preis wird berechnet …</p><i class="sk"></i><i class="sk"></i></div>';
    if(P===false) return '<div class="preis">'+h+(priceDevelopment(t,t.price,null,!!K.F.code)||row('Beitrag',eur(t.price)+perUnit(t)))+(K.fee(t)?row(esc(K.fee(t).name)+' (einmalig)',eur(K.fee(t).price)):'')+
      '<p class="err">'+ic('warn')+'<span>Der Gesamtbetrag lässt sich gerade nicht berechnen. <button type="button" class="link" data-preis-neu>Noch einmal versuchen</button></span></p></div>';
    var base=P.discountedBasePrice!=null?P.discountedBasePrice:P.basePrice;
    h+=priceDevelopment(t,base,P.development,P.discountedBasePrice!=null)||row('Beitrag',eur(base)+perUnit(t));
    h+=(P.development||[]).map(function(p,i){return row((i===0?'Startphase':'Danach')+' ('+p.days+' Tage)',eur(p.sum));}).join('');
    (P.flatFees||[]).forEach(function(f){h+=row(esc(f.name)+' (einmalig)',eur(f.discountedPrice!=null?f.discountedPrice:f.price));});
    if(K.gesamt()!=null) h+=row('Gesamt-Vertragsvolumen',eur(K.gesamt()),'summe');
    var weg=K.nachlass(); if(weg&&K.gesamt()!=null) h+='<p class="recht">Das Gesamt-Vertragsvolumen ist der Betrag ohne Gutschein. Durch deinen Code zahlst du einmalig '+eur(weg)+' weniger.</p>';
    return '<div class="preis">'+h+'</div>';
  };
  // Magicline zieht einen Nachlass auf einmalige Kosten nicht vom Gesamtbetrag ab (gemessen am 25.12.2026: Basic 12 × 52 + 39 = 663 € mit und ohne Code).
  // Der Hinweis erscheint nur, wenn genau diese Rechnung aufgeht.
  K.nachlass=function(){ var P=K.PRICE, t=K.t(), voll=0, weg=0; if(!P) return 0; (P.flatFees||[]).forEach(function(f){ voll+=f.price; if(f.discountedPrice!=null) weg+=f.price-f.discountedPrice; });
    return weg>0&&P.discountedBasePrice==null&&!hasRules(t)&&t.termUnit===t.paymentFrequencyUnit&&Math.abs(t.price*t.termValue+voll-K.gesamt())<0.005?weg:0; };
  K.gesamt=function(){return K.PRICE&&K.PRICE.contractVolume?K.PRICE.contractVolume.totalContractVolume:null;};
  K.kurz=function(){ if(!K.SEL) return ''; var t=K.t(), P=K.PRICE, b=P?(P.discountedBasePrice!=null?P.discountedBasePrice:P.basePrice):t.price; return eur(b)+perUnit(t); };

  /* ---- Unverbindliche Preisvorschau. In den Abschnitten 1 bis 4 ohne Personendaten, vor dem Abschluss mit allen Angaben wie bisher. ---- */
  var lauf=0;
  K.preisLaden=function(){
    if(!K.SEL) return; var n=++lauf; K.PRICE=null; K.codeInfo=null; K.beiPreis&&K.beiPreis();
    var d=K.schritt===5?K.sammeln():{paymentChoice:'DIRECT_DEBIT',referralCode:REF||undefined,voucherCode:K.F.code||undefined,rateBundleTermId:K.t().id,startDate:K.F.startDate};
    fetch('/api/contract/preview',{method:'POST',headers:{'Content-Type':'application/json'},signal:frist(20000),body:JSON.stringify(d)})
      .then(function(r){return r.json();}).then(function(p){return p.ok?p:false;}).catch(function(){return false;})
      .then(function(p){ if(n!==lauf) return; K.PRICE=p;
        if(K.F.code) K.codeInfo=!p?{ok:null,text:'Der Code lässt sich gerade nicht prüfen.'}:p.voucherErrorCode?{ok:false,text:/NOT_ALLOWED_FOR_RATE/.test(p.voucherErrorCode)?'Dieser Code gilt nicht für den gewählten Tarif.':'Diesen Code kennen wir nicht. Prüf bitte die Schreibweise.'}:
          {ok:true,text:(p.flatFees||[]).some(function(f){return f.discountedPrice===0;})?(VOUCHER?'Willkommen zurück! ':'')+'Mit deinem Code entfällt: '+p.flatFees.filter(function(f){return f.discountedPrice===0;}).map(function(f){return f.name;}).join(', ')+'.':'Code angenommen.'};
        codeZeigen(); K.beiPreis&&K.beiPreis(); });
  };
  function codeZeigen(){ var e=$('#code-info'); if(!e) return; var c=K.codeInfo; e.className='codeinfo'+(c?(c.ok?' gut':' schlecht'):''); e.textContent=K.F.code?(c?c.text:'Code wird geprüft …'):''; var w=$('[data-code-weg]'); if(w) w.hidden=!(c&&c.ok===false); }
  K.codeZeigen=codeZeigen;

  /* ---- Felder ---- */
  var DEF={
    firstname:{l:'Vorname',a:'given-name',x:'autocapitalize="words"',e:'Bitte gib deinen Vornamen an.'},
    lastname:{l:'Nachname',a:'family-name',x:'autocapitalize="words"',e:'Bitte gib deinen Nachnamen an.'},
    dateOfBirth:{l:'Geburtsdatum',a:'bday',x:'inputmode="numeric" maxlength="10"',ph:'TT.MM.JJJJ',e:'Bitte gib dein Geburtsdatum an.'},
    phone:{l:'Telefon',t:'tel',a:'tel',e:'Bitte gib deine Telefonnummer an.'},
    email:{l:'E-Mail',t:'email',a:'email',x:'inputmode="email" autocapitalize="none" spellcheck="false"',e:'Bitte gib deine E-Mail-Adresse an.'},
    street:{l:'Straße',a:'address-line1',e:'Bitte gib deine Straße an.'},
    houseNumber:{l:'Hausnr.',x:'autocomplete="off"',e:'Bitte Nr. angeben.'},
    zipCode:{l:'PLZ',a:'postal-code',x:'inputmode="numeric" maxlength="5"',e:'Bitte PLZ angeben.'},
    city:{l:'Ort',a:'address-level2',e:'Bitte gib deinen Ort an.'},
    accountHolder:{l:'Kontoinhaber',a:'name',x:'autocapitalize="words"',e:'Bitte gib an, wem das Konto gehört.'},
    iban:{l:'IBAN',x:'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="42"',ph:'DE00 0000 0000 0000 0000 00',e:'Bitte gib deine IBAN an.',c:'mono'},
    startDate:{l:'Startdatum',t:'date',e:'Bitte wähle ein Startdatum.'}
  };
  function halter(){ if(K.F.halterSelbst&&K.F.accountHolder) return K.F.accountHolder; K.F.halterSelbst=false; return K.F.accountHolder=((K.F.firstname||'')+' '+(K.F.lastname||'')).trim(); }   // Vorschlag folgt dem Namen, bis jemand selbst tippt
  K.feld=function(id,klasse,letztes){
    var d=DEF[id], er=K.err[id], v=K.F[id]||''; if(id==='dateOfBirth') v=dateDE(v)||K.F.dobRoh||'';
    if(id==='accountHolder') v=halter();
    return '<div class="f '+(klasse||'')+(er?' f-err':'')+'" data-w="'+id+'"><label for="i-'+id+'">'+d.l+'</label><input id="i-'+id+'" name="'+id+'" data-f="'+id+'" type="'+(d.t||'text')+'" '+(d.a?'autocomplete="'+d.a+'" ':'')+(d.x||'')+(id==='startDate'?' min="'+iso(new Date())+'"':'')+(d.ph?' placeholder="'+d.ph+'"':'')+' enterkeyhint="'+(letztes?'done':'next')+'" required aria-describedby="e-'+id+'"'+(er?' aria-invalid="true"':'')+' value="'+esc(v)+'"'+(d.c?' class="'+d.c+'"':'')+'><p class="err" id="e-'+id+'">'+(er?ic('warn')+'<span>'+er+'</span>':'')+'</p></div>';
  };
  K.anrede=function(){ return '<fieldset class="f wahl" data-w="gender"><legend>Anrede <span class="opt">(freiwillig)</span></legend><div>'+[['MALE','Herr'],['FEMALE','Frau'],['UNISEX','Divers']].map(function(o){return '<label><input type="radio" name="gender" value="'+o[0]+'"'+(K.F.gender===o[0]?' checked':'')+'><span>'+o[1]+'</span></label>';}).join('')+'</div></fieldset>'; };
  K.land=function(){ return '<div class="f" data-w="country"><label for="i-country">Land</label><div class="sel"><select id="i-country" data-f="country" autocomplete="country">'+[['DE','Deutschland'],['LU','Luxemburg'],['AT','Österreich'],['CH','Schweiz']].map(function(c){return '<option value="'+c[0]+'"'+(K.F.country===c[0]?' selected':'')+'>'+c[1]+'</option>';}).join('')+'</select>'+ic('down')+'</div></div>'; };
  K.start=function(){
    var h=new Date(), m=new Date(h.getFullYear(),h.getMonth()+1,1), w=[[iso(h),'Heute'],[iso(m),'Am '+m.getDate()+'. '+m.toLocaleDateString('de-DE',{month:'long'})]], frei=w.every(function(x){return x[0]!==K.F.startDate;})||K.F.frei;
    return '<fieldset class="f wahl" data-w="start"><legend>Startdatum</legend><div>'+w.map(function(x){return '<label><input type="radio" name="start" value="'+x[0]+'"'+(!frei&&K.F.startDate===x[0]?' checked':'')+'><span>'+x[1]+'</span></label>';}).join('')+'<label><input type="radio" name="start" value="frei"'+(frei?' checked':'')+'><span>Anderer Tag</span></label></div></fieldset><div id="frei"'+(frei?'':' hidden')+'>'+K.feld('startDate')+'</div>';
  };
  K.code=function(){ return '<details class="code"'+(K.F.code?' open':'')+'><summary>Gutschein- oder Werbe-Code eingeben'+ic('down')+'</summary><div class="f" data-w="code"><label for="i-code">Gutschein- / Werbe-Code</label><div class="codez"><input id="i-code" data-f="code" aria-describedby="code-info" maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" value="'+esc(K.F.code)+'"><button type="button" class="zweit" data-code>Prüfen</button></div><p id="code-info" role="status" class="codeinfo"></p><button type="button" class="link" data-code-weg hidden>Code entfernen und ohne weitermachen</button></div></details>'; };
  K.tarife=function(){
    if(K.ladefehler) return '<p class="err">'+ic('warn')+'<span>Die Tarife lassen sich gerade nicht laden. <button type="button" class="link" data-laden>Noch einmal versuchen</button></span></p>';
    if(!K.RATES.length) return '<div role="status" class="laedt">Tarife werden geladen …</div><i class="sk gross"></i><i class="sk gross"></i><i class="sk gross"></i>';
    return '<fieldset class="tarife"><legend class="vh">Tarif</legend>'+K.RATES.map(function(b){ var t=K.t(b), f=K.fee(t), n=b.name.replace(/\s*[–-]\s*\d+ Wochen$/,'');
      return '<label class="tarif"><input type="radio" name="rate" value="'+b.id+'"'+(K.SEL&&K.SEL.id===b.id?' checked':'')+'><span class="tk"><span class="punkt"></span><span class="tn"><b>'+esc(n)+'</b><small>Laufzeit '+termText(t)+'</small><small>'+(f?esc(f.name)+' '+eur(f.price)+' einmalig':'')+'</small></span><span class="tp"><b>'+eur(t.price)+'</b><small>pro '+unitDE[t.paymentFrequencyUnit]+(hasRules(t)?'<br>zum Start':'')+'</small></span>'+(hasRules(t)?'<small class="spaeter">'+K.later(t).replace(/^n/,'N')+' pro '+unitDE[t.paymentFrequencyUnit]+'</small>':'')+'</span></label>'; }).join('')+'</fieldset>';
  };
  K.leistungen=function(){ return '<div class="drin"><h2>In jedem Tarif enthalten</h2><ul>'+K.INCLUDED.map(function(s){return '<li>'+ic('check')+s+'</li>';}).join('')+'</ul></div>'; };
  K.bloecke=function(){return ((K.SEL&&K.SEL.textBlocks)||[]).filter(function(b){return b.isConfirmationRequired;});};
  K.bestaetigt=function(){return K.bloecke().filter(function(b){return K.F['conf_'+b.id];}).map(function(b){return b.id;});};
  K.confIds=function(){return K.bloecke().map(function(b){return 'conf_'+b.id;}).concat('conf_sepa');};
  K.haken=function(){
    var z=function(id,titel,text,link,opt){ var k='conf_'+id, er=K.err[k]; return '<div class="hk'+(er?' f-err':'')+'" data-w="'+k+'"><label><input type="checkbox" data-c="'+k+'"'+(K.F[k]?' checked':'')+(opt?'':' required aria-describedby="e-'+k+'"')+(er?' aria-invalid="true"':'')+'><span class="box">'+ic('check')+'</span><span class="ht">'+(titel?'<b>'+titel+'</b>':'')+text+'</span></label>'+(link?'<a href="'+link[1]+'" target="_blank" rel="noopener">'+link[2]+' lesen'+ic('out')+'</a>':'')+'<p class="err" id="e-'+k+'">'+(er?ic('warn')+'<span>'+er+'</span>':'')+'</p></div>'; };
    return '<div class="haken">'+K.bloecke().map(function(b){return z(b.id,esc(b.title),esc(b.text).trim().split(/\n\s*\n/).map(function(p){return '<span class="ab">'+p+'</span>';}).join(''),/^https:\/\//.test(b.url||'')?[0,esc(b.url),esc(b.title)]:LINKS.filter(function(l){return l[0].test(b.title);})[0]);}).join('')+
      z('sepa','SEPA-Lastschrift','<span class="ab">'+K.SEPA+'</span>')+'</div><div class="haken frei">'+z('mkt','','<span class="ab">Ich möchte Infos zu Angeboten & Kursen per E-Mail erhalten (optional).</span>',null,true)+'</div>';
  };
  /* ---- Prüfen: sofort beim Verlassen des Feldes, vollständig bei „Weiter“. Knöpfe sind nie stumm gesperrt. ---- */
  var LEN={DE:22,LU:20,AT:20,CH:21,FR:27,BE:16,NL:18};
  function ibanFehler(v){ v=v.replace(/\s/g,'').toUpperCase(); if(!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(v)) return 'Eine IBAN beginnt mit zwei Buchstaben, zum Beispiel DE.';
    var l=LEN[v.slice(0,2)]; if(l&&v.length!==l) return v.length<l?'Es fehlen noch '+(l-v.length)+' Zeichen. Eine IBAN mit '+v.slice(0,2)+' hat '+l+'.':'Das sind '+(v.length-l)+' Zeichen zu viel. Eine IBAN mit '+v.slice(0,2)+' hat '+l+'.';
    var r=0; (v.slice(4)+v.slice(0,4)).split('').forEach(function(c){ var n=parseInt(c,36); r=(r*(n>9?100:10)+n)%97; }); return r===1?'':'Diese IBAN stimmt nicht. Meist sind zwei Ziffern vertauscht.'; }
  K.fehler=function(id){ if(id==='accountHolder'&&!K.F.halterSelbst) halter(); var v=String(K.F[id]||'').trim();
    if(id.indexOf('conf_')===0) return K.F[id]?'':'Bitte bestätige diesen Punkt.';
    if(id==='rate') return K.SEL?'':'Bitte wähle einen Tarif.';
    if(id==='code') return K.F.code&&K.codeInfo&&K.codeInfo.ok===false?K.codeInfo.text:'';
    if(id==='dateOfBirth'&&!v&&K.F.dobRoh) return 'Bitte als Tag, Monat, Jahr eingeben, zum Beispiel 07.03.1990.';
    if(!v) return DEF[id].e;
    if(id==='email'&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return 'Da fehlt etwas. Beispiel: name@beispiel.de';
    if(id==='iban') return ibanFehler(v);
    if(id==='zipCode'){ var l=K.F.country==='DE'?5:4; if(!new RegExp('^\\d{'+l+'}$').test(v)) return 'Bitte '+l+' Ziffern.'; }
    if(id==='startDate'&&v<iso(new Date())) return 'Der Start kann nicht in der Vergangenheit liegen.';
    return ''; };
  function zeigen(id){ var w=$('[data-w="'+id+'"]'); if(!w) return; var m=K.err[id], e=$('#e-'+id); w.classList.toggle('f-err',!!m); if(e) e.innerHTML=m?ic('warn')+'<span>'+m+'</span>':''; var i=$('input,select',w); if(i){ if(m) i.setAttribute('aria-invalid','true'); else i.removeAttribute('aria-invalid'); } }
  K.pruefe=function(ids,still){ var erste=null; if(!still&&ids.indexOf('code')>=0&&K.fehler('code')){ var dt=$('.code'); if(dt){ dt.open=true; codeZeigen(); } } ids.forEach(function(id){ var m=K.fehler(id); if(!still){ K.err[id]=m; zeigen(id); } if(m&&!erste) erste=id; });
    if(erste&&!still){ var w=$('[data-w="'+erste+'"]'), i=w&&$('input,select',w); if(i){ i.focus({preventScroll:true}); w.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'}); } }
    return !erste; };

  function lesen(e){ var el=e.target, id=el.dataset&&el.dataset.f; if(!id||id==='code'||id==='startDate'||id==='country') return; var v=el.value, ende=el.type==='text'&&el.selectionStart===v.length;
    if(id==='dateOfBirth'){ var m=v.match(/^(\d{4})-(\d\d)-(\d\d)$/); if(m) v=el.value=m[3]+'.'+m[2]+'.'+m[1];
      else if(ende&&!(e.inputType||'').match(/^delete/)){ var d=v.replace(/\D/g,'').slice(0,8); if(!/\./.test(v)||/^\d\d\.\d/.test(v)){ v=el.value=d.length>4?d.slice(0,2)+'.'+d.slice(2,4)+'.'+d.slice(4):d.length>2?d.slice(0,2)+'.'+d.slice(2):d.length===2?d+'.':d; } }
      var g=v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/), dt=g&&new Date(+g[3],g[2]-1,+g[1]); K.F.dobRoh=v; K.F.dateOfBirth=dt&&dt.getMonth()===g[2]-1&&dt.getDate()===+g[1]&&dt<new Date()&&+g[3]>1900?iso(dt):'';
    } else { if(id==='iban'&&ende) v=el.value=v.replace(/[^a-z0-9]/gi,'').toUpperCase().replace(/(.{4})(?=.)/g,'$1 '); K.F[id]=v; }
    if(id==='accountHolder') K.F.halterSelbst=!!v.trim()&&(K.F.halterSelbst||v!==((K.F.firstname||'')+' '+(K.F.lastname||'')).trim()); else halter();
    if(K.err[id]&&!K.fehler(id)){ K.err[id]=''; zeigen(id); } merken(); }
  document.addEventListener('input',lesen);
  document.addEventListener('change',function(e){ var el=e.target, d=el.dataset||{}; if(K.busy) return; if(DEF[d.f]&&d.f!=='startDate') lesen(e);
    if(d.c){ K.F[d.c]=el.checked; if(el.checked&&K.err[d.c]){ K.err[d.c]=''; zeigen(d.c); } K.beiHaken&&K.beiHaken(); return; }
    if(el.name==='rate'){ var a=K.bloecke().map(function(b){return b.id;}).join(); K.SEL=K.RATES.filter(function(b){return String(b.id)===el.value;})[0]; if(a!==K.bloecke().map(function(b){return b.id;}).join()) K.confIds().forEach(function(k){delete K.F[k];}); merken(); K.preisLaden(); return; }
    if(el.name==='gender'){ K.F.gender=el.value; merken(); return; }
    if(el.name==='start'){ K.F.frei=el.value==='frei'; $('#frei').hidden=!K.F.frei; if(K.F.frei) $('#i-startDate').focus(); else { K.F.startDate=el.value; $('#i-startDate').value=el.value; K.err.startDate=''; zeigen('startDate'); K.preisLaden(); } merken(); return; }
    if(d.f==='startDate'){ K.F.startDate=el.value; K.err.startDate=K.fehler('startDate'); zeigen('startDate'); if(!K.err.startDate) K.preisLaden(); merken(); }
    if(d.f==='code'&&el.value.trim()!==K.F.code){ K.F.code=el.value.trim(); merken(); K.preisLaden(); codeZeigen(); }
    if(d.f==='country'){ K.F.country=el.value; if(K.F.zipCode){ K.err.zipCode=K.fehler('zipCode'); zeigen('zipCode'); } merken(); } });
  document.addEventListener('focusout',function(e){ var id=e.target.dataset&&e.target.dataset.f; if(!id||!DEF[id]) return;
    if(id==='street'){ var m=(K.F.street||'').trim().match(/^(.*\D)\s+(\d+\s*[a-zA-Z]?)$/), h=$('#i-houseNumber'); if(m&&h&&!h.value){ K.F.street=e.target.value=m[1].trim(); K.F.houseNumber=h.value=m[2]; merken(); } }   // Autofill liefert „Straße 12“ in einem Feld
    if(String(e.target.value).trim()){ K.err[id]=K.fehler(id); zeigen(id); } });
  document.addEventListener('keydown',function(e){ if(e.key!=='Enter'||e.target.tagName!=='INPUT'||/checkbox|radio/.test(e.target.type)) return; e.preventDefault(); if(e.target.id==='i-code'){ e.target.blur(); return; }
    var l=$$('input:not([type=radio]):not([type=checkbox]),select').filter(function(x){return x.offsetParent&&!x.closest('details');}), n=l[l.indexOf(e.target)+1]; if(n) n.focus(); else { e.target.blur(); K.weiter&&K.weiter(); } });
  document.addEventListener('click',function(e){ var b=e.target.closest('button'); if(!b) return; if('preisNeu' in b.dataset) K.preisLaden(); if('laden' in b.dataset) K.laden(); if('codeWeg' in b.dataset){ K.F.code=''; $('#i-code').value=''; merken(); K.preisLaden(); codeZeigen(); $('#i-code').focus(); } });

  /* ---- Übergabe: gleiche Felder und Formate wie die bisherige Seite ---- */
  K.sammeln=function(){
    var F=K.F, z=function(k){return String(F[k]||'').trim();}, d={ paymentChoice:'DIRECT_DEBIT', referralCode:REF||undefined, voucherCode:z('code')||undefined, marketing:!!F.conf_mkt,
      accountHolder:halter().trim(), rateBundleTermId:K.t().id, gender:F.gender||undefined, countryCode:F.country||'DE', phone:z('phone') };
    ['firstname','lastname','email','dateOfBirth','street','houseNumber','zipCode','city','iban','startDate'].forEach(function(k){ d[k]=z(k); });
    return d;
  };
  /* ---- Abschluss. Jeder Versuch trägt eine Kennung, mit der der Server nie zwei Verträge anlegt. Reißt die Verbindung ab,
     wird nur der Stand abgefragt, nie blind neu gesendet. Ist der Stand nicht zu klären, bleibt der Abschluss gesperrt. ---- */
  var neueId=function(){ if(window.crypto&&crypto.randomUUID) return crypto.randomUUID(); var h=[].map.call(crypto.getRandomValues(new Uint8Array(16)),function(b){return (b+256).toString(16).slice(1);}).join(''); return h.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5'); };
  var laufId=function(v){ try{ if(v===undefined) return sessionStorage.getItem(LAUF); if(v) sessionStorage.setItem(LAUF,v); else sessionStorage.removeItem(LAUF); }catch(e){} };
  var senden=function(d,ms){ return fetch('/api/contract/create',{method:'POST',headers:{'Content-Type':'application/json'},signal:frist(ms),body:JSON.stringify(d)}); };
  var mess=K.mess=function(n,d){ try{ if(window.fiMess) window.fiMess(n,d||{}); }catch(e){} };
  function schluss(art,wert,weiter){ K.busy=false; K.unklar=art==='unklar'; K.meldung='';
    if(art==='fertig'){ K.fertig={nr:wert,weiter:weiter||null,sum:K.fertigSumme(wert),zeit:Date.now()}; fertigMerken(); laufId(null); try{sessionStorage.removeItem(KEY);}catch(x){} K.F.iban=''; mess('Vertrag abgeschlossen'); }   // Messung A-0451, ohne Daten
    else if(art==='nein'){ laufId(null); K.meldung=esc(wert); }
    K.beiAbschluss(); }
  function klaeren(id){ var n=0, leer=0; (function fragen(){
      senden({abschlussId:id,nurStand:true,verwerfen:leer>=3||undefined},10000).then(function(r){return r.json();}).catch(function(){return {};}).then(function(s){ n++; leer=s.stand==='unbekannt'?leer+1:0;
        if(s.stand==='fertig') return schluss('fertig',s.customerNumber,s.weiter);
        if(s.verworfen) return schluss('nein','Die Verbindung war unterbrochen. Es wurde nichts abgeschlossen, bitte versuch es noch einmal.');
        if(s.stand==='fehlgeschlagen') return schluss('nein','Der Abschluss hat nicht geklappt. Bitte Eingaben prüfen oder später erneut versuchen.');
        if(s.stand==='unklar') return schluss('unklar');
        if(n>=25) return schluss('unklar');
        setTimeout(fragen,3000); }); })(); }
  K.abschluss=function(){ if(K.busy||K.unklar||K.fertig) return; K.busy=true; K.meldung=''; var id=neueId(), d=K.sammeln(); d.confirmedTextBlockIds=K.bestaetigt(); d.abschlussId=id; laufId(id); K.beiAbschluss();
    senden(d,75000).then(function(r){ return r.json().catch(function(){return {};}).then(function(x){ return {s:r.status,x:x}; }); }).then(function(a){ var x=a.x;
      if(x.ok) return schluss('fertig',x.customerNumber,x.weiter);
      if(x.stand==='fertig') return schluss('fertig',x.customerNumber,x.weiter);
      if(x.stand==='unklar') return schluss('unklar');
      if(x.ok===false&&x.message&&x.stand!=='laeuft'&&a.s<500) return schluss('nein',x.message);
      klaeren(id); }).catch(function(){ klaeren(id); }); };
  K.nochmalPruefen=function(){ var id=laufId(); if(K.busy||!id) return; K.busy=true; K.unklar=false; K.beiAbschluss(); klaeren(id); };
  window.addEventListener('beforeunload',function(e){ if(K.busy){ e.preventDefault(); e.returnValue=''; } });
  K.knopf=function(){ return K.busy?'<span class="dreh"></span>Wird abgeschlossen …':'Zahlungspflichtig Mitglied werden'; };
  K.klick='<p class="fine">Mit Klick schließt du einen kostenpflichtigen Vertrag ab.</p>';
  /* ---- A-0746 Bestätigungsseite: Zusammenfassung, Vertrag zum Download, Termin. Alles aus dem eigenen Browser-Zustand und der Antwort des Abschlusses,
     nichts davon steht in einer Adresse oder wird protokolliert. Die IBAN kommt nie vollständig hierher: nur Anfang und Ende. ---- */
  var FKEY='fi-abschluss-fertig', FERTIG_MS=30*60*1000;
  K.fertigSumme=function(nr){
    var F=K.F, t=K.SEL?K.t():{}, P=K.PRICE, V=[], Z=[], A=[], I=[], z=function(k){return String(F[k]||'').trim();};
    if(K.SEL){
      V.push(['Tarif',K.rateLabel()],['Laufzeit',termText(t)]);
      var base=P?(P.discountedBasePrice!=null?P.discountedBasePrice:P.basePrice):t.price, steps=(t.priceRules&&t.priceRules.steps)||[];
      if(P&&P.development&&P.development.length) P.development.forEach(function(p,i){V.push([i===0?'Beitrag zum Start (bis '+dateDE(p.to)+')':'Beitrag ab '+dateDE(p.from),eur(p.price)+perUnit(t)]);});
      else { V.push(['Beitrag'+(unitDE[t.paymentFrequencyUnit]==='Woche'?' pro Woche':''),eur(base)+perUnit(t)]);
        if(steps.length&&!(P&&P.discountedBasePrice!=null)) steps.forEach(function(x){V.push(['Danach (nach '+afterText(x)+')',eur(x.price)+perUnit(t)]);});
        else if(hasRules(t)) V.push(['Hinweis zum Beitrag',t.priceRules.hints.join(' ')]); }
      ((P&&P.flatFees)||[]).forEach(function(f){V.push([f.name+' (einmalig)',eur(f.discountedPrice!=null?f.discountedPrice:f.price)]);});
      if(K.gesamt()!=null) V.push(['Gesamt-Vertragsvolumen',eur(K.gesamt())]);
      V.push(['Startdatum',dateDE(F.startDate)]);
      if(z('code')) V.push(['Gutschein- / Werbe-Code',z('code')]);
      V.push(['Im Tarif enthalten',K.INCLUDED.join(', ')]);
    }
    if(nr) V.push(['Mitgliedsnummer',String(nr)]);
    Z.push(['Name',(z('firstname')+' '+z('lastname')).trim()],['Geburtsdatum',dateDE(F.dateOfBirth)],['E-Mail',z('email')],['Telefon',z('phone')],
      ['Adresse',(z('street')+' '+z('houseNumber')+', '+z('zipCode')+' '+z('city')+(F.country&&F.country!=='DE'?', '+F.country:'')).trim()]);
    var ib=z('iban').replace(/\s/g,'').toUpperCase();
    A.push(['Zahlungsweg','SEPA-Lastschrift'],['Kontoinhaber',String(F.accountHolder||'').trim()],['IBAN',ib.length>8?ib.slice(0,4)+' … '+ib.slice(-4):'']);
    K.bloecke().forEach(function(b){ I.push([b.title,F['conf_'+b.id]?'Ja':'Nein']); });
    I.push(['SEPA-Lastschriftmandat',F.conf_sepa?'Ja':'Nein'],['Infos zu Angeboten & Kursen per E-Mail',F.conf_mkt?'Ja':'Nein']);
    var leer=function(l){return l.filter(function(r){return r[1];});};
    return {nr:nr?String(nr):'',v:leer(V),z:leer(Z),a:leer(A),i:I};
  };
  function fertigMerken(){ try{ sessionStorage.setItem(FKEY,JSON.stringify(K.fertig)); }catch(e){} }
  K.fertigLaden=function(){   // nur beim Neuladen der Seite, nie bei einem neuen Aufruf (sonst bliebe ein Test im selben Tab hängen)
    try{ var nav=performance.getEntriesByType&&performance.getEntriesByType('navigation')[0], art=nav&&nav.type; if(art!=='reload'&&art!=='back_forward') { sessionStorage.removeItem(FKEY); return false; }
      var o=JSON.parse(sessionStorage.getItem(FKEY)||'null'); if(!o||!o.sum||Date.now()-o.zeit>FERTIG_MS){ sessionStorage.removeItem(FKEY); return false; } K.fertig=o; return true; }catch(e){ return false; } };
  var zeilen=function(l){return l.map(function(r){return '<div class="zr"><span>'+esc(r[0])+'</span><b>'+esc(r[1])+'</b></div>';}).join('');};
  K.fertigHTML=function(){
    var f=K.fertig, nr=f.nr, w=f.weiter||{}, S=f.sum||{v:[],z:[],a:[],i:[]}, termin=/^https:\/\//.test(w.termin||'')?w.termin:'/mitglieder';
    return '<main class="fertig fb"><span class="gr">'+ic('check')+'</span><h1 tabindex="-1">Willkommen im Fit-Inn Trier!</h1><p>Deine Mitgliedschaft ist aktiv. Schön, dass du dabei bist.</p>'+(nr?'<div class="nr"><span>Deine Mitgliedsnummer</span><b>'+esc(nr)+'</b></div>':'')+
      '<section class="fb-k" aria-labelledby="fb-w"><h2 id="fb-w">So geht es weiter</h2><ol class="fb-w"><li><b>Einführungstermin buchen</b><span>Ein Trainer zeigt dir die Geräte und stellt deinen Plan zusammen.</span></li>'+
      '<li><b>Fragenkatalog ausfüllen</b><span>Sobald dein Termin gebucht ist, bekommst du den Fragenkatalog mit der Terminbestätigung. Du füllst ihn in Ruhe am Handy aus, dein Trainer bereitet sich damit auf dich vor.</span></li></ol>'+
      '<a class="haupt" href="'+esc(termin)+'" data-termin>Termin buchen</a>'+(w.termin?'':'<p class="fine">Melde dich dafür mit deiner Mitgliedsnummer und deinem Geburtsdatum an.</p>')+'</section>'+
      '<section class="fb-k" aria-labelledby="fb-v"><h2 id="fb-v">Dein Vertrag</h2>'+(w.dl?'<button type="button" class="zweit" data-dok id="dok-b">Vertrag als PDF herunterladen</button><p class="fine" id="dok-s" role="status">Der Download funktioniert einmal und nur auf diesem Gerät.</p>':
        '<p class="fine">Deine vollständigen Vertragsunterlagen bekommst du außerdem per E-Mail.</p>')+'</section>'+
      '<section class="fb-sum" aria-labelledby="fb-a"><h2 id="fb-a">Deine Angaben &amp; dein Vertrag</h2>'+
      (S.v.length?'<h3>Vertrag</h3>'+zeilen(S.v):'')+(S.z.length?'<h3>Deine Daten</h3>'+zeilen(S.z):'')+(S.a.length?'<h3>Zahlung</h3>'+zeilen(S.a):'')+(S.i.length?'<h3>Bestätigt</h3>'+zeilen(S.i):'')+
      '<p class="recht">Diese Übersicht siehst du nur hier auf deinem Gerät. Wir speichern sie nicht in der Adresse und zeigen deine IBAN nie vollständig.</p></section>'+
      '<button type="button" class="link fb-d" data-druck>Übersicht drucken oder als PDF sichern</button>'+
      '<a class="zweit" href="/mitglieder">Zum Login</a><p class="fine">Fragen? Ruf uns an: <a href="tel:+49651308524">'+TEL+'</a></p></main>'; };
  var dokStatus=function(t,fehler){ var e=$('#dok-s'); if(e){ e.textContent=t; e.className='fine'+(fehler?' schlecht':''); } };
  K.dokument=function(){
    var w=K.fertig&&K.fertig.weiter, b=$('#dok-b'); if(!w||!w.dl||K.dlBusy) return; K.dlBusy=true; if(b){ b.setAttribute('aria-busy','true'); b.setAttribute('aria-disabled','true'); } dokStatus('Dein Vertrag wird geladen …');
    var ende=function(){ K.dlBusy=false; if(b){ b.removeAttribute('aria-busy'); b.removeAttribute('aria-disabled'); } };
    fetch('/api/contract/dokument',{method:'POST',headers:{'Content-Type':'application/json'},signal:frist(40000),cache:'no-store',body:JSON.stringify({token:w.dl})}).then(function(r){
      if(/pdf/i.test(r.headers.get('content-type')||'')) return r.blob().then(function(bl){
        var u=URL.createObjectURL(bl), a=document.createElement('a'); a.href=u; a.download='Vertrag-'+(K.fertig.nr||'Fit-Inn-Trier')+'.pdf'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){URL.revokeObjectURL(u);},60000);
        K.fertig.weiter=Object.assign({},w,{dl:null}); fertigMerken(); if(b){ b.disabled=true; b.textContent='Vertrag heruntergeladen'; } dokStatus('Dein Vertrag liegt jetzt in deinen Downloads. Zusätzlich bekommst du die Unterlagen per E-Mail.'); ende(); });
      return r.json().catch(function(){return {};}).then(function(j){ ende();
        dokStatus(j.grund==='noch_nicht'?'Dein Vertrag wird gerade noch erstellt. Versuch es in ein paar Minuten noch einmal. Du bekommst die Unterlagen außerdem per E-Mail.':
          r.status===410?'Dieser Download ist abgelaufen oder schon benutzt. Bitte ruf uns kurz an: '+TEL+'.':'Das hat gerade nicht geklappt. Bitte versuch es gleich noch einmal oder ruf uns an: '+TEL+'.',j.grund!=='noch_nicht'); });
    }).catch(function(){ ende(); dokStatus('Das hat gerade nicht geklappt. Bitte versuch es gleich noch einmal oder ruf uns an: '+TEL+'.',true); });
  };
  document.addEventListener('click',function(e){ var b=e.target.closest&&e.target.closest('button'); if(!b) return; if('dok' in b.dataset) K.dokument(); if('druck' in b.dataset){ mess('Abschluss Übersicht gedruckt'); window.print(); } });
  K.unklarHTML=function(){ return '<main class="fertig"><h1 tabindex="-1">'+(K.busy?'Wir prüfen deinen Abschluss …':'Bitte schließ nicht noch einmal ab')+'</h1>'+(K.busy?'<p role="status">Einen Moment, bitte lass die Seite offen.</p>':'<p>Die Verbindung war gestört. Wir können gerade nicht sehen, ob dein Vertrag schon angelegt ist.</p><p>Schau in dein E-Mail-Postfach oder ruf uns an, dann klären wir es direkt.</p><button type="button" class="haupt" data-nochmal>Stand noch einmal prüfen</button><a class="zweit" href="tel:'+TEL.replace(/\D/g,'').replace(/^0/,'+49')+'">'+TEL+' anrufen</a>')+'</main>'; };

  /* ---- Schritte mit echter Zurück-Taste ---- */
  K.schritt=1;
  K.geh=function(n,ersetzen){ K.schritt=n; history[ersetzen?'replaceState':'pushState']({n:n},''); K.zeichne(); K.hoch(); };
  K.hoch=function(){ window.scrollTo(0,0); var h=$('h1[tabindex]'); if(h) h.focus({preventScroll:true}); };
  window.addEventListener('popstate',function(e){ if(K.fertig||K.unklar) return; if(K.busy){ history.pushState({n:K.schritt},''); return; } if(K.beiZurueck&&K.beiZurueck()) return; K.schritt=(e.state&&e.state.n)||1; K.zeichne(); if(K.schritt===5) K.preisLaden(); K.hoch(); });

  /* ---- Leiste über der Tastatur halten und Inhalt nie darunter verstecken ---- */
  K.leiste=function(el){ var r=document.documentElement, f=function(){ r.style.setProperty('--leiste',el.offsetHeight+'px'); }; new ResizeObserver(f).observe(el); f();
    var v=window.visualViewport; if(v){ var g=function(){ var k=Math.max(0,innerHeight-v.height-v.offsetTop); r.style.setProperty('--tast',(v.scale>1.01||k<80?0:k)+'px'); }; v.addEventListener('resize',g); v.addEventListener('scroll',g); }
    /* A-0743: Bei fokussiertem Feld (Tastatur offen) Leiste ausblenden, damit sie Karten und Feld nicht verdeckt; danach wieder zeigen; Feld sichtbar halten */
    var feld=function(t){ return t&&t.matches&&t.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),select,textarea'); }, zu=0;
    document.addEventListener('focusin',function(e){ if(!feld(e.target)) return; clearTimeout(zu); r.classList.add('tippt'); var t=e.target;
      var z=function(){ try{ t.scrollIntoView({block:'center',behavior:'auto'}); }catch(x){} }; setTimeout(z,60); setTimeout(z,350); });
    document.addEventListener('focusout',function(){ clearTimeout(zu); zu=setTimeout(function(){ if(!feld(document.activeElement)) r.classList.remove('tippt'); },120); });
    if(v) v.addEventListener('resize',function(){ if(feld(document.activeElement)){ try{ document.activeElement.scrollIntoView({block:'center',behavior:'auto'}); }catch(x){} } }); };

  K.laden=function(){ K.ladefehler=false; K.zeichne();
    fetch('/api/contract/rates',{cache:'no-store',signal:frist(25000)}).then(function(r){return r.json();}).then(function(d){ K.RATES=(d.rates||[]).filter(function(b){return b.terms&&b.terms.length;}); if(!K.RATES.length) throw 0;
      var f=function(t){return K.RATES.filter(t)[0];};
      K.SEL=(K.F.rate&&f(function(b){return b.id===K.F.rate;}))||f(function(b){return /basic/i.test(b.name);})||K.RATES[0];   // Vorauswahl wie bisher: Basic
      K.bereit(); }).catch(function(){ K.ladefehler=true; K.zeichne(); }); };
  /* Angemeldetes Mitglied: Angaben vorausfüllen wie bisher, nur leere Felder, IBAN bleibt leer */
  function vorausfuellen(){ var tok=null; try{ tok=localStorage.getItem('fi_member_token')||sessionStorage.getItem('fi_member_token'); }catch(e){} if(!tok) return;
    fetch('/api/member/me',{headers:{Authorization:'Bearer '+tok},cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).then(function(d){ var p=d&&d.profile; if(!p||K.busy||K.fertig) return;
      [['firstname',p.firstName],['lastname',p.lastName],['email',p.email],['phone',p.phonePrivate],['dateOfBirth',String(p.dateOfBirth||'').slice(0,10)],['street',p.street],['houseNumber',p.houseNumber],['zipCode',p.zipCode],['city',p.city]].forEach(function(x){
        if(!x[1]||String(K.F[x[0]]||'').trim()||(x[0]==='dateOfBirth'&&K.F.dobRoh)) return; K.F[x[0]]=String(x[1]); var i=$('#i-'+x[0]); if(i) i.value=x[0]==='dateOfBirth'?dateDE(K.F.dateOfBirth):K.F[x[0]]; });
      halter(); var a=$('#i-accountHolder'); if(a) a.value=K.F.accountHolder; merken(); }).catch(function(){}); }
  K.los=function(){ if(!laufId()&&K.fertigLaden()){ K.zeichne(); return; }   // A-0746: Seite nach dem Abschluss neu geladen: Bestätigung wieder zeigen
    if(laufId()){ K.busy=true; K.warZu=true; K.beiAbschluss(); klaeren(laufId()); }   // Seite wurde während des Abschließens neu geladen
    K.laden(); vorausfuellen(); };
  return K;
})();
