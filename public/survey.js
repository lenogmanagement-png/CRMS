(function(){
'use strict';
const form=document.getElementById('sv-form'),started=Date.now(),error=document.getElementById('sv-error'),submit=document.getElementById('sv-submit');
const areas=[['speed','Response speed'],['accuracy','Quotation accuracy'],['delivery','On-time delivery'],['communication','Communication']];
const starWords=['Very dissatisfied','Dissatisfied','Neutral','Satisfied','Very satisfied'];
const stars=(name,label)=>`<div class="sv-starset" role="radiogroup" aria-label="${label}">${[5,4,3,2,1].map(n=>`<label title="${starWords[n-1]}"><input type="radio" name="${name}" value="${n}"><span aria-hidden="true">★</span><b class="sv-sr">${n} of 5 — ${starWords[n-1]}</b></label>`).join('')}</div>`;
document.querySelector('[data-stars=overall]').innerHTML=stars('overall','Overall satisfaction')+'<span class="sv-starword" data-word="overall"></span>';
document.querySelector('[data-scale=recommend]').innerHTML=Array.from({length:11},(_,n)=>`<label><input type="radio" name="recommend" value="${n}"><span>${n}</span></label>`).join('');
document.getElementById('sv-areas').innerHTML=areas.map(([k,l])=>`<div class="sv-row"><span>${l}</span>${stars(k,l)}<button type="button" class="sv-clear" data-clear="${k}" hidden>Clear</button></div>`).join('');
form.addEventListener('change',e=>{
 const t=e.target;error.hidden=true;if(t.name==='overall')document.querySelector('[data-word=overall]').textContent=starWords[t.value-1];
 const clear=form.querySelector(`[data-clear="${t.name}"]`);if(clear)clear.hidden=false;
});
form.addEventListener('click',e=>{const k=e.target.dataset?.clear;if(!k)return;form.querySelectorAll(`[name="${k}"]`).forEach(i=>i.checked=false);e.target.hidden=true;});
function show(msg,field){error.textContent=msg;error.hidden=false;const el=field&&form.querySelector(`[name="${field}"]`);(el?el.closest('fieldset'):error).scrollIntoView({behavior:'smooth',block:'center'});}
form.addEventListener('submit',async e=>{
 e.preventDefault();error.hidden=true;
 const data=Object.fromEntries(new FormData(form));
 for(const [f,msg] of [['entity','Please choose which Lenog company you worked with.'],['overall','Please give an overall rating.'],['recommend','Please choose how likely you are to recommend us (0–10).']])if(data[f]==null){show(msg,f);return;}
 if(data.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)){show('Please enter a valid email address, or leave it empty.','email');return;}
 submit.disabled=true;submit.textContent='Sending…';
 try{
  const r=await fetch('/api/public/survey',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,started})});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Your response could not be sent. Please try again.');
  form.hidden=true;document.querySelector('.sv-intro').hidden=true;const done=document.getElementById('sv-done');done.hidden=false;done.focus();window.scrollTo({top:0});
 }catch(err){show(err.message);submit.disabled=false;submit.textContent='Submit feedback';}
});
})();
