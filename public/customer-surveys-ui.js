(function(){
'use strict';
// Customer Surveys: results of the public /survey page for staff.
const root=document.getElementById('cs-app');if(!root)return;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ENT={lsb:'Lenog Sdn. Bhd.',lsk:'Lenog (Sarawak) Sdn. Bhd.',sp:'SP',unsure:'Not sure'};
const AREAS=[['speed','Response speed'],['accuracy','Quotation accuracy'],['delivery','On-time delivery'],['communication','Communication']];
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const myDate=iso=>new Date(iso).toLocaleDateString('en-GB',{timeZone:'Asia/Kuala_Lumpur',day:'numeric',month:'short',year:'numeric'});
const myMonth=iso=>new Date(iso).toLocaleDateString('en-CA',{timeZone:'Asia/Kuala_Lumpur'}).slice(0,7);
const monthLabel=k=>MONTHS[+k.slice(5)-1]+' '+k.slice(0,4);
let seenAt=null,all=[],loaded=false,loading=false,error='',filter={entity:'all',month:'all',score:'all'},page=0;const PAGE=15;
const link=()=>location.origin+'/survey';
const canEdit=()=>!!window.lenogCanEdit?.('customer_surveys');
async function api(path='',method='GET'){const r=await fetch('/api/customer-surveys'+path,{method,headers:{'X-User-Email':window.__LENOG_USER__?.email||''}});if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'Request failed ('+r.status+').');}return r;}
function summarize(rows){
 const avg=k=>{const v=rows.map(r=>r[k]).filter(n=>n!=null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
 const pro=rows.filter(r=>r.recommend>=9).length,det=rows.filter(r=>r.recommend<=6).length;
 return {count:rows.length,overall:avg('overall'),nps:rows.length?Math.round((pro-det)/rows.length*100):null,pro,det,pas:rows.length-pro-det,areas:Object.fromEntries(AREAS.map(([k])=>[k,avg(k)]))};
}
const f1=v=>v==null?'—':v.toFixed(1);
const npsTone=v=>v==null?'':v>=30?'good':v>=0?'warn':'bad';
const rateTone=v=>v==null?'':v>=4?'good':v>=3?'warn':'bad';
const stars=n=>n==null?'<span class="cs-na">n/a</span>':'<span class="cs-stars" aria-label="'+n+' of 5">'+'★'.repeat(n)+'<i>'+'★'.repeat(5-n)+'</i></span>';
function filtered(){return all.filter(r=>(filter.entity==='all'||r.entity===filter.entity)&&(filter.month==='all'||myMonth(r.submitted_at)===filter.month)&&(filter.score==='all'||(filter.score==='detractor'?r.recommend<=6:filter.score==='low'?r.overall<=3:filter.score==='comment'?!!r.improve:true)));}
function kpi(label,value,sub,tone=''){return `<div class="cs-kpi ${tone?'cs-'+tone:''}"><span>${label}</span><strong>${value}</strong><small>${sub}</small></div>`;}
function bar(label,v,max=5){return `<div class="cs-bar"><span>${label}</span><div class="cs-track"><i class="cs-${rateTone(v)}" style="width:${v==null?0:v/max*100}%"></i></div><b>${f1(v)}</b></div>`;}
function render(){
 if(!loaded){root.innerHTML=`<div class="ph"><div><h2>Customer Surveys</h2><p>What customers say about Lenog and where we can improve.</p></div></div><div class="cs-panel"><p class="cs-muted">${error?esc(error):'Loading responses…'}</p></div>`;return;}
 const rows=filtered(),s=summarize(rows),months=[...new Set(all.map(r=>myMonth(r.submitted_at)))].sort().reverse();
 const byEntity=Object.keys(ENT).map(e=>({e,...summarize(rows.filter(r=>r.entity===e))})).filter(x=>x.count);
 const byMonth=[...new Set(rows.map(r=>myMonth(r.submitted_at)))].sort().reverse().slice(0,12).map(m=>({m,...summarize(rows.filter(r=>myMonth(r.submitted_at)===m))}));
 const improve=rows.filter(r=>r.improve);
 const pages=Math.max(1,Math.ceil(rows.length/PAGE));page=Math.min(page,pages-1);
 const opt=(v,l,cur)=>`<option value="${esc(v)}" ${cur===v?'selected':''}>${esc(l)}</option>`;
 root.innerHTML=`<div class="ph"><div><h2>Customer Surveys</h2><p>What customers say about Lenog and where we can improve.</p></div><div class="cs-actions"><button type="button" class="ten-act-btn" data-cs="copy"><i class="ti ti-link"></i> Copy survey link</button><a class="ten-act-btn" href="/survey" target="_blank" rel="noopener"><i class="ti ti-external-link"></i> Open survey</a><button type="button" class="ten-act-btn" data-cs="excel" ${all.length?'':'disabled'}><i class="ti ti-file-spreadsheet"></i> Download Excel</button></div></div>
 <div class="cs-share"><span>Share this link with customers:</span><code>${esc(link())}</code></div>
 <div class="cs-filters"><label>Company<select data-filter="entity">${opt('all','All companies',filter.entity)}${Object.entries(ENT).filter(([k])=>k!=='sp'||all.some(r=>r.entity==='sp')).map(([k,l])=>opt(k,l,filter.entity)).join('')}</select></label><label>Month<select data-filter="month">${opt('all','All months',filter.month)}${months.map(m=>opt(m,monthLabel(m),filter.month)).join('')}</select></label><label>Show<select data-filter="score">${opt('all','All responses',filter.score)}${opt('comment','With improvement comments',filter.score)}${opt('low','Overall rating 3 or below',filter.score)}${opt('detractor','Unlikely to recommend (0–6)',filter.score)}</select></label></div>
 ${!all.length?`<div class="cs-panel cs-empty"><i class="ti ti-mood-smile"></i><h3>No responses yet</h3><p>Copy the survey link above and send it to customers — by email, WhatsApp, or at the end of a quotation or delivery. Responses appear here as soon as they are submitted.</p></div>`:`
 <div class="cs-kpis">${kpi('Responses',s.count,rows.length===all.length?'All time':'Matching filters')}${kpi('Overall rating',f1(s.overall)+'<em> / 5</em>','Average of 1–5 stars',rateTone(s.overall))}${kpi('Recommend score',s.nps==null?'—':(s.nps>0?'+':'')+s.nps,`${s.pro} promoters · ${s.pas} neutral · ${s.det} detractors`,npsTone(s.nps))}${kpi('Improvement comments',improve.length,'Customers who told us what to improve')}</div>
 <div class="cs-cols"><section class="cs-panel"><h3>How we rate by area</h3>${AREAS.map(([k,l])=>bar(l,s.areas[k])).join('')}<p class="cs-muted">Average of 1–5 stars. Rows customers left empty are not counted.</p></section>
 <section class="cs-panel"><h3>By company</h3><table class="cs-table"><thead><tr><th>Company</th><th>Responses</th><th>Overall</th><th>Recommend score</th></tr></thead><tbody>${byEntity.map(x=>`<tr><td>${ENT[x.e]}</td><td>${x.count}</td><td class="cs-${rateTone(x.overall)}">${f1(x.overall)}</td><td class="cs-${npsTone(x.nps)}">${x.nps>0?'+':''}${x.nps}</td></tr>`).join('')}</tbody></table>
 <h3 class="cs-gap">By month</h3><table class="cs-table"><thead><tr><th>Month</th><th>Responses</th><th>Overall</th><th>Recommend score</th></tr></thead><tbody>${byMonth.map(x=>`<tr><td>${monthLabel(x.m)}</td><td>${x.count}</td><td class="cs-${rateTone(x.overall)}">${f1(x.overall)}</td><td class="cs-${npsTone(x.nps)}">${x.nps>0?'+':''}${x.nps}</td></tr>`).join('')}</tbody></table></section></div>
 <section class="cs-panel"><h3>What customers want us to improve</h3>${improve.length?'<ul class="cs-quotes">'+improve.slice(0,8).map(r=>`<li><p>“${esc(r.improve)}”</p><span>${esc(r.company||r.name||'Anonymous')} · ${ENT[r.entity]} · ${myDate(r.submitted_at)} · ${stars(r.overall)}</span></li>`).join('')+'</ul>'+(improve.length>8?`<p class="cs-muted">${improve.length-8} more in the responses below and in the Excel download.</p>`:''):'<p class="cs-muted">No improvement comments for this selection.</p>'}</section>
 <section class="cs-panel"><h3>All responses <span class="cs-muted">(${rows.length})</span></h3><div class="cs-list">${rows.slice(page*PAGE,(page+1)*PAGE).map(r=>`<article class="cs-resp"><header><div><strong>${esc(r.company||'Company not given')}</strong><span>${esc([r.name,r.email].filter(Boolean).join(' · ')||'Anonymous')}</span></div><div class="cs-meta">${!seenAt||r.submitted_at>seenAt?'<span class="cs-new">New</span>':''}<span class="cs-tag">${ENT[r.entity]}</span><span>${myDate(r.submitted_at)}</span>${canEdit()?`<button type="button" class="cs-del" data-del="${esc(r.id)}" title="Delete this response (e.g. spam)"><i class="ti ti-trash"></i></button>`:''}</div></header>
 <div class="cs-scores"><span>Overall ${stars(r.overall)}</span><span>Recommend <b class="cs-${r.recommend>=9?'good':r.recommend>=7?'warn':'bad'}">${r.recommend}/10</b></span>${AREAS.map(([k,l])=>`<span>${l} ${stars(r[k])}</span>`).join('')}</div>
 ${r.did_well?`<p><b>Does well:</b> ${esc(r.did_well)}</p>`:''}${r.improve?`<p><b>Should improve:</b> ${esc(r.improve)}</p>`:''}</article>`).join('')||'<p class="cs-muted">No responses match these filters.</p>'}</div>
 ${pages>1?`<div class="cs-pager"><button type="button" class="ten-act-btn" data-page="-1" ${page?'':'disabled'}>Previous</button><span>Page ${page+1} of ${pages}</span><button type="button" class="ten-act-btn" data-page="1" ${page<pages-1?'':'disabled'}>Next</button></div>`:''}</section>`}`;
}
const badgeEl=()=>{const nav=document.querySelector('.ni[data-v="customer-surveys"]');if(!nav)return null;let b=nav.querySelector('.cs-nbadge');if(!b){b=document.createElement('span');b.className='nbadge cs-nbadge';b.hidden=true;nav.appendChild(b);}return b;};
function setBadge(n){const b=badgeEl();if(!b)return;b.hidden=!n;b.textContent=n>99?'99+':n;b.title=n?n+' new survey response'+(n>1?'s':''):'';}
async function refreshBadge(){if(!window.lenogCanView?.('customer_surveys')||document.getElementById('v-customer-surveys')?.classList.contains('active'))return;try{setBadge((await (await api('/unseen')).json()).count);}catch{}}
async function markSeen(){try{await api('/seen','POST');setBadge(0);}catch{}}
async function load(){if(loading)return;loading=true;error='';render();try{const d=await (await api()).json();all=d.responses;seenAt=d.seenAt;loaded=true;markSeen();if(!d.available){loaded=false;error='Survey storage is not set up on this CRM yet. It will be available after the next published update.';}}catch(e){error=e.message;}loading=false;render();}
root.addEventListener('change',e=>{const k=e.target.dataset.filter;if(k){filter[k]=e.target.value;page=0;render();}});
root.addEventListener('click',async e=>{
 const b=e.target.closest('[data-cs],[data-del],[data-page]');if(!b)return;
 if(b.dataset.page){page+=+b.dataset.page;render();root.querySelector('.cs-list')?.scrollIntoView({block:'start'});return;}
 if(b.dataset.cs==='copy'){try{await navigator.clipboard.writeText(link());window.lenogToast?.('Survey link copied.');}catch{window.prompt('Copy the survey link:',link());}return;}
 if(b.dataset.cs==='excel'){try{const blob=await (await api('/export')).blob(),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='LENOG_customer_survey_'+new Date().toISOString().slice(0,10)+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);}catch(err){window.lenogToast?.(err.message,'err');}return;}
 if(b.dataset.del){if(!confirm('Delete this survey response? Use this only for spam or test entries. This cannot be undone.'))return;try{await api('/'+encodeURIComponent(b.dataset.del),'DELETE');all=all.filter(r=>r.id!==b.dataset.del);render();window.lenogToast?.('Response deleted.');}catch(err){window.lenogToast?.(err.message,'err');}}
});
// Load (and refresh) every time the page is opened.
try{SHARED.push('customer-surveys');curEntity['customer-surveys']='all';TITLES['customer-surveys']='Customer Surveys';RENDERERS['customer-surveys']=()=>{if(window.lenogCanView?.('customer_surveys'))load();};}catch{}
render();
setTimeout(refreshBadge,1500);setInterval(refreshBadge,5*60e3);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshBadge();});
})();
