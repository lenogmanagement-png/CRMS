(function(){
 'use strict';
 const $=id=>document.getElementById('cj-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const permission='customer_po_performance',email=()=>window.__LENOG_USER__?.email||'';
 const fmt=s=>new Date(s).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'});
 async function api(path='',body){
  const binary=body instanceof File;
  const res=await fetch('/api/customer-jobs'+path,{method:body?'POST':'GET',headers:{'X-User-Email':email(),...(body?{'Content-Type':binary?'application/octet-stream':'application/json'}:{})},body:binary?body:JSON.stringify(body)});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||'Request failed. Check your access and file size.');return data;
 }
 let token='',busy=false;
 function message(text,error=false){$('message').textContent=text;$('message').className='t-upload-status '+(error?'err':'ok');}
 function reset(){token='';$('confirm').hidden=true;$('message').className='t-upload-status';}
 async function upload(confirm){
  if(busy)return;
  const file=$('file').files[0],entity=$('org').value;
  if(!file)return;
  if(!entity)return message('Choose an entity to preview this file.',true);
  if(!window.lenogCanEdit?.('trading_performance')||!window.lenogCanView?.(permission))return message('Trading edit and Customer PO view access required.',true);
  if(file.size>5242880)return message('Choose an .xlsx file up to 5 MB.',true);
  const lock=value=>{busy=value;for(const key of ['file','org','save','cancel'])$(key).disabled=value;};
  lock(true);message(confirm?'Saving jobs…':'Checking workbook…');
  try{
   const r=await api('/import?entity='+entity+(confirm?'&confirm='+token:''),file);
   token=r.token||'';$('confirm').hidden=!token;
   message(`${entity.toUpperCase()} ${r.saved?'saved':'preview'} · ${r.rows} rows → ${r.total} jobs · ${r.added} new · ${r.total-r.added} existing · ${r.completed} completed · ${r.total-r.completed} open. ${r.missing} missing jobs retained for review.${r.mixed.length?' Mixed status, kept open: '+r.mixed.join(', ')+'.':''}`);
   if(r.saved){$('file').value='';window.dispatchEvent(new Event('crm-po-imported'));}
  }catch(e){reset();message(e.message,true);}finally{lock(false);}
 }
 for(const k of ['org','file'])$(k).onchange=()=>{reset();upload(false);};
 $('cancel').onclick=()=>{reset();$('file').value='';};$('save').onclick=()=>upload(true);
 const rate=(n,d)=>d?(100*n/d).toFixed(2)+'%':'—',money=n=>n==null?'Review':(n/100).toLocaleString('en-MY',{style:'currency',currency:'MYR'});
 const keyFields={entity:'Entity',year:'Year',pic:'PIC',client:'Client',type:'Type',category:'Category'};
 let data,selection={},page=0,drill=null,actions=[],owner,generation=0,session;
 const open=j=>!j.done,late=j=>open(j)&&j.days<0,within=j=>open(j)&&j.days>=0;
 const count=(rows,pred)=>rows.filter(pred).length;
 function filters(){
  $('filters').innerHTML=Object.entries(keyFields).map(([k,label])=>{
   const values=[...new Set(data.jobs.map(j=>j[k]).filter(Boolean))].sort();
   if(!values.includes(selection[k]))selection[k]='';
   return `<label>${label}<select data-field="${k}"><option value="">All</option>${values.map(v=>`<option value="${esc(v)}" ${v===selection[k]?'selected':''}>${esc(k==='entity'?v.toUpperCase():v)}</option>`).join('')}</select></label>`;
  }).join('')+`<input class="reg-inp" type="search" aria-label="Search jobs" placeholder="Search job, PO, quote…" value="${esc(selection.search)}"><button class="ten-act-btn" id="cj-reset">Reset</button>`;
  $('reset').onclick=()=>{selection={};filters();refresh();};
 }
 function refresh(){page=0;drill=null;render();}
 $('filters').onchange=e=>{if(e.target.dataset.field){selection[e.target.dataset.field]=e.target.value;refresh();}};
 $('filters').oninput=e=>{if(e.target.type==='search'){selection.search=e.target.value;refresh();}};
 function button(label,pred,content,cls=''){
  const i=actions.push({label,pred})-1;
  return `<button class="${cls}" aria-label="${esc(label)}" data-action="${i}">${content}</button>`;
 }
 const grouped=(rows,k)=>[...new Set(rows.map(j=>j[k]))].sort().map(v=>[v,rows.filter(j=>j[k]===v)]);
 function trend(rows){
  const months=grouped(rows,'month'),peak=Math.max(1,...months.map(([,r])=>r.length));
  return months.map(([m,r])=>{
   const n=count(r,j=>j.done),name=new Date(m+'-01T00:00Z').toLocaleDateString('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'});
   return button(`${name}: ${r.length} received, ${n} completed`,j=>j.month===m,`<span>${r.length} / ${n}</span><div><i style="height:${r.length*100/peak}%"></i><i style="height:${n*100/peak}%"></i></div>${name}`,'cj-month');
  }).join('');
 }
 function picTable(rows){
  return grouped(rows,'pic').map(([name,list])=>`<tr><th>${esc(name)}</th>${[['Total',()=>true],['Completed',j=>j.done],['In progress',open],['Overdue',late],['Completion rate',j=>j.done]].map(([label,p],i)=>`<td>${button(name+' · '+label,j=>j.pic===name&&p(j),i===4?rate(count(list,p),list.length):count(list,p))}</td>`).join('')}</tr>`).join('');
 }
 const history=j=>data.notes.filter(n=>n.id===j.id).reverse();
 const matchLabels={order:'Customer PO match',rfq:'Verified RFQ match',review:'Job number only · review',conflict:'Conflicting references · review',unmatched:'No matching award'};
 function register(rows){
  const list=drill?rows.filter(drill.pred):rows;
  page=Math.max(0,Math.min(page,Math.ceil(list.length/50)-1));
  return `<section class="cj-panel" id="cj-register"><div class="cj-row"><h3>${esc(drill?.label||'Job register')} · ${list.length}</h3>${drill?'<button class="ten-act-btn" id="cj-all">All filtered jobs</button>':''}</div>
   <div class="cj-scroll"><table><thead><tr>${['Job / Entity','Customer PO','Status','Deadline','PIC','Remarks','Client','PO Date','Awarded','PR','PO','Invoice','DO','Type / Category'].map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${list.slice(50*page,50*page+50).map(j=>{
    const notes=history(j),n=notes[0];
    return `<tr><th>${esc(j.job)} · ${j.entity.toUpperCase()}${j.missing?'<br><em>Missing from latest upload</em>':''}${j.mixed?'<br><em>Mixed status</em>':''}</th><td>${esc(j.order)}<small>RFQ: ${esc(j.rfq||'—')}</small></td>
    <td><span class="cj-pill ${j.done?'done':late(j)?'late':''}">${j.done?'Completed':late(j)?'Overdue':j.days<=7?'Due soon':'In progress'}</span></td>
    <td>${j.due}<small>${j.done?'':j.days<0?`${-j.days} days overdue`:j.days?`${j.days} days left`:'Due today'}</small></td><td>${esc(j.pic)}</td>
    <td>${n?`<div class="cj-preview">${esc(n.text)}</div><small>${esc(n.name)} · ${fmt(n.at)}</small>`:''}${n||!j.done?`<button data-remark="${esc(j.id)}">${n?'View remarks ('+notes.length+')':window.lenogCanEdit(permission)?'Add remark':'View remarks'}</button>`:'—'}</td>
    <td>${esc(j.client)}</td><td>${j.date}</td><td>${money(j.amount)}<small>${data.available?matchLabels[j.match]:'Awards unavailable'}<br>${esc(j.quotes.join(', '))}</small></td><td>${j.pr}</td><td>${j.po}</td><td>${j.invoice}</td><td>${j.do}</td><td>${esc(j.type)}<small>${esc(j.category)}</small></td></tr>`;
   }).join('')}</tbody></table></div><div class="cj-row"><small>${list.length?50*page+1:0}–${Math.min(list.length,(page+1)*50)} of ${list.length}</small><div><button class="ten-act-btn" id="cj-prev" ${page?'':'disabled'}>Previous</button> <button class="ten-act-btn" id="cj-next" ${(page+1)*50>=list.length?'disabled':''}>Next</button></div></div></section>`;
 }
 function render(){
  actions=[];
  const rows=data.jobs.filter(j=>Object.keys(keyFields).every(k=>!selection[k]||selection[k]===j[k])&&(!selection.search||[j.job,j.order,j.title,j.client,j.rfq,j.pic,j.brands,...j.quotes].join(' ').toLowerCase().includes(selection.search.trim().toLowerCase())));
  if(!rows.length){$('content').innerHTML=`<section class="cj-panel">${data.jobs.length?'No jobs match these filters.':'Upload Total PO Receive in Trading Sales Performance → Data Upload &amp; Reconciliation to start tracking jobs.'}</section>`;return;}
  const done=j=>j.done,n=rows.length,c=count(rows,done),w=count(rows,within),l=count(rows,late);
  const cards=[['Total jobs',()=>true],['Completed',done],['In progress',open],['Overdue',late],['Within deadline',within],['Completion rate',done]];
  const links=items=>items.map(([label,p])=>button(label,p,`<span>${esc(label)}</span><b>${count(rows,p)}</b>`,'cj-link')).join('');
  const customers=grouped(rows.filter(late),'client').sort((a,b)=>b[1].length-a[1].length);
  const priced=rows.filter(j=>j.amount!==null);
  $('content').innerHTML=`<div class="cj-score">${cards.map(([label,p],i)=>button(label,p,`<span>${label}</span><strong>${i===5?rate(c,n):count(rows,p)}</strong>`)).join('')}</div>
   <div class="cj-grid"><section class="cj-panel"><h3>Job completion</h3><div class="cj-ring" style="--a:${100*c/n}%;--b:${100*(c+w)/n}%"><b>${rate(c,n)}</b></div>${links([cards[1],cards[4],cards[3]])}</section>
   <section class="cj-panel"><h3>Monthly jobs</h3><p>By PO month · <b class="cj-blue">Received</b> / <b class="cj-green">Now completed</b></p><div class="cj-trend">${trend(rows)}</div></section></div>
   <div class="cj-grid thirds"><section class="cj-panel"><h3>Outstanding by age</h3><p>Days since PO date</p>${links([['0–7 days',j=>open(j)&&j.age>=0&&j.age<=7],['8–30 days',j=>open(j)&&j.age>7&&j.age<=30],['31–60 days',j=>open(j)&&j.age>30&&j.age<=60],['Over 60 days',j=>open(j)&&j.age>60],['Due within 7 days',j=>within(j)&&j.days<=7]])}</section>
   <section class="cj-panel"><h3>Overdue by customer</h3><div class="cj-list">${links(customers.map(([v])=>[v,j=>late(j)&&j.client===v]))||'<p>No overdue jobs.</p>'}</div></section>
   <section class="cj-panel"><h3>Processing flags</h3><p>Zero counts · review only</p>${links([['Pending PR',j=>!j.pr],['Pending PO',j=>!j.po],['Pending invoice',j=>!j.invoice],['Pending DO',j=>!j.do],cards[3]])}</section></div>
   <section class="cj-panel"><h3>PIC performance</h3><div class="cj-scroll"><table><thead><tr><th>PIC</th><th>Total jobs</th><th>Completed</th><th>In progress</th><th>Overdue</th><th>Completion</th></tr></thead><tbody>${picTable(rows)}</tbody></table></div></section>
   <section class="cj-panel"><h3>Reconciliation</h3><p>${data.available?`${priced.length} of ${rows.length} jobs matched to RFQ Awarded · ${priced.length?money(priced.reduce((s,j)=>s+j.amount,0)):'No matched value'}`:'RFQ Awarded data unavailable'}</p>
   ${data.available?links(Object.entries(matchLabels).filter(([key])=>key!=='conflict'||rows.some(j=>j.match===key)).map(([key,label])=>[label,j=>j.match===key])):''}
   ${links([['Missing from latest upload · retained',j=>j.missing],['Mixed statuses · counted as open',j=>j.mixed]])}</section>
   ${register(rows)}`;
 }
 function showNotes(){
  const {job}=session,notes=history(job);
  $('title').textContent=`${job.job} · ${job.entity.toUpperCase()} · Remarks`;
  $('form').hidden=job.done||!window.lenogCanEdit(permission);
  const entry=n=>`<article><b>${esc(n.name)}</b> · ${esc(n.email)}<small>${fmt(n.at)} MYT</small><p>${esc(n.text)}</p></article>`;
  $('history').innerHTML=notes.length?entry(notes[0])+(notes.length>1?`<details><summary>Older remarks (${notes.length-1})</summary>${notes.slice(1).map(entry).join('')}</details>`:''):'No remarks yet.';
 }
 $('content').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.remark){
   session={job:data.jobs.find(j=>j.id===b.dataset.remark)};generation++;
   $('feedback').textContent='';$('text').value='';showNotes();$('dialog').showModal();if(!$('form').hidden)$('text').focus();return;
  }
  if(b.dataset.action!=null){drill=actions[Number(b.dataset.action)];page=0;}
  else if(b.id==='cj-all'){drill=null;page=0;}
  else if(b.id==='cj-next')page++;else if(b.id==='cj-prev')page--;else return;
  render();$('register').scrollIntoView({block:'start'});
 };
 const lockNotes=value=>{for(const k of ['submit','text','close'])$(k).disabled=value;};
 function close(){session=null;$('dialog').close();$('text').value='';$('history').replaceChildren();lockNotes(false);}
 $('close').onclick=close;$('dialog').oncancel=e=>{e.preventDefault();if(!$('submit').disabled)close();};
 $('form').onsubmit=async e=>{
  e.preventDefault();const text=$('text').value.trim(),s=session;
  if(!s||$('submit').disabled||owner!==email())return;
  if(!text)return $('feedback').textContent='Enter a remark.';
  if(s.request?.text!==text)s.request={text,id:s.job.id,requestId:crypto.randomUUID()};
  lockNotes(true);$('feedback').textContent='Saving…';
  try{
   const notes=await api('/remarks',s.request);if(s!==session)return;
   if(!notes.some(n=>n.requestId===s.request.requestId))throw Error('Save not confirmed.');
   data.notes=data.notes.filter(n=>n.id!==s.job.id).concat(notes);s.request=null;$('text').value='';$('feedback').textContent='Remark saved.';showNotes();render();
  }catch(error){if(s===session)$('feedback').textContent=error.message+' Draft retained.';}finally{if(s===session)lockNotes(false);}
 };
 async function load(){
  if(owner!==email()||!window.lenogCanView?.(permission)){
   generation++;close();$('content').replaceChildren();$('filters').replaceChildren();$('info').textContent='';data=null;selection={};drill=null;page=0;owner=email();
   if(!window.lenogCanView?.(permission))return;
  }
  if(session)return;
  const own=++generation;$('info').textContent='Loading customer jobs…';
  try{
   const result=await api();if(own!==generation)return;
   data=result;
   for(const j of data.jobs){j.year=j.date.slice(0,4);j.month=j.date.slice(0,7);j.days=(Date.parse(j.due)-Date.parse(data.today))/86400000;j.age=(Date.parse(data.today)-Date.parse(j.date))/86400000;}
   data.jobs.sort((a,b)=>Number(a.done)-Number(b.done)||a.days-b.days);
   $('info').textContent=`Deadlines as of ${data.today} MYT · One job per entity and Job No. `+Object.entries(data.imports).map(([k,v])=>`${k.toUpperCase()} updated ${fmt(v.at)}`).join(' · ');
   filters();render();
  }catch(e){if(own===generation){$('info').textContent=e.message;$('content').replaceChildren();$('filters').replaceChildren();}}
 }
 const financial=RENDERERS['customer-po-performance'];
 RENDERERS['customer-po-performance']=()=>Promise.all([financial(),load()]);
 $('refresh').onclick=RENDERERS['customer-po-performance'];
 for(const event of ['focus','crm-po-imported'])window.addEventListener(event,()=>{if(document.getElementById('v-customer-po-performance').classList.contains('active'))load();});
})();
