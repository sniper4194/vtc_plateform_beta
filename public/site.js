(function(){
 var b=document.body;
 function go(){b.classList.add('ready')}
 if(document.readyState==='complete')setTimeout(go,350);else addEventListener('load',function(){setTimeout(go,350)});
 setTimeout(go,2500);
 var btn=document.getElementById('burger');
 function toggle(open){b.classList.toggle('menu-open',open);btn.setAttribute('aria-expanded',open);b.style.overflow=open?'hidden':''}
 btn.addEventListener('click',function(){toggle(!b.classList.contains('menu-open'))});
 document.querySelectorAll('#menu a').forEach(function(a){a.addEventListener('click',function(){toggle(false)})});
 addEventListener('keydown',function(e){if(e.key==='Escape')toggle(false)});
 var els=document.querySelectorAll('.reveal');
 if('IntersectionObserver' in window){
  var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{threshold:.15});
  els.forEach(function(el){io.observe(el)});
 }else els.forEach(function(el){el.classList.add('in')});
})();
(function(){
 var f=document.getElementById('contactForm');if(!f)return;
 var out=document.getElementById('contactMsg');
 f.addEventListener('submit',function(e){
  e.preventDefault();out.className='';out.textContent='';
  var d={kind:f.dataset.kind};new FormData(f).forEach(function(v,k){d[k]=v});
  var btn=f.querySelector('button');btn.disabled=true;
  fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)})
   .then(function(r){return r.json().then(function(j){return{s:r.status,j:j}})})
   .then(function(r){
    if(r.s===201){f.reset();out.className='msg-ok';out.textContent='Merci, votre demande est bien reçue. Nous revenons vers vous rapidement.'}
    else if(r.s===429){out.className='msg-err';out.textContent='Trop de demandes. Réessayez dans quelques minutes.'}
    else{out.className='msg-err';out.textContent='Vérifiez les champs : nom, e-mail valide et message sont obligatoires.'}
   }).catch(function(){out.className='msg-err';out.textContent='Connexion impossible. Réessayez.'})
   .then(function(){btn.disabled=false});
 });
})();

