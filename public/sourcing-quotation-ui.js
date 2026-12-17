(function(){
'use strict';
const m=window.SourcingQuotation,$=id=>document.getElementById('sq-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const companies=m.entities.map(e=>`<option value="${e}">${e.toUpperCase()}</option>`).join('');
const inEntity=r=>!$('entity').value||m.entityOf(r)===$('entity').value;
const quoteLink=r=>`<button type="button" class="sq-link" data-sq-detail="${esc(m.key(r))}">${esc(r.quotation_no)}</button><small class="sq-company">${m.entityLabel(r)}${m.entityOf(r)==='unassigned'&&conflicts.has(m.key(r))?' · LSB conflict — review':''}</small>`;
const conflicts=new Set();
const filterFields=[['year','Year'],['month','Month'],['customer','Customer'],['pic','PIC'],['rfx_type','RFx Type'],['status','Quotation Status'],['categories','Category']];
const btn=(id,label,primary=false)=>`<button id="sq-${id}" type="button" class="ten-act-btn${primary?' primary':''}">${label}</button>`;
const box=(title,body)=>`<section class="sq-panel"><h3>${title}</h3>${body}</section>`;
const summaryTitle=title=>`<summary>${title}<span class="sales-open">View</span><span class="sales-close">Hide</span></summary>`;
const fold=(title,body,id='')=>`<details class="sq-panel sales-fold" ${id?`id="sq-${id}"`:''}>${summaryTitle(title)}<div class="sq-body">${body}</div></details>`;
const primary=['year','month','pic'];
const filterSelects=main=>filterFields.filter(([k])=>primary.includes(k)===main).map(([k,label])=>`<label><span id="sq-filter-label-${k}">${label}</span><select id="sq-${k}"><option value="">All</option></select></label>`).join('');
const when=d=>new Date(d).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'});
const badge=(s,spec=m.viewOf(view))=>`<span class="sq-badge" style="--status:${m.colors[spec.statuses.indexOf(s)]||'#687e71'}">${esc(s)}</span>`;
let records=[],imports=[],now=m.today(),loaded=false,loadError='',page=0,sort='created_date',direction=-1,generation=0,identity='',preview=null,previewPage=0,busy=false,deadline='all',requestGeneration=0;
 let view='sourcing',comparisonMode=true,uploadView='sourcing',comparisonFilter='not_submitted',comparisonPage=0,datasets={submission:[],sourcing:[]},counterparts=new Map(),asOf='';
 try{const saved=sessionStorage.getItem('lenog_sq_comparison_view');if(saved==='sourcing'||saved==='submission'){view=saved;comparisonMode=false;}}catch{}
  let picSelection=null,picDetailPage=0,picCountGroups=[];
const sourceRecord=row=>counterparts.get(m.key(row));
const otherView=()=>m.viewOf(view==='sourcing'?'submission':'sourcing');
const canEdit=()=>!!window.lenogCanEdit?.('sourcing_quotation_performance');
// Keep the navigation display current when the server retains older homepage HTML.
const nav=document.querySelector('[data-v="sourcing-quotation-performance"]');
if(nav)for(const node of nav.childNodes)if(node.nodeType===Node.TEXT_NODE)node.textContent='Sourcing vs Quotation Performance';
 $('workspace').innerHTML=`<div class="sq-workspace"><div class="sq-head"><h2>Sourcing vs Quotation Performance</h2><div class="sq-actions">${btn('refresh','Refresh')}${btn('excel','Excel')}${btn('pdf','PDF')}</div></div>
<div id="sq-message" class="sq-status-message" role="status" aria-live="polite"></div>
 <section class="sq-panel sq-controls" aria-label="Reporting filters">
 <div class="sq-filters"><label>View<select id="sq-view"><option value="comparison">Comparison</option><option value="sourcing">Sourcing</option><option value="submission">Submission</option></select></label>
 <label>Entity<select id="sq-entity"><option value="">All entities</option>${companies}<option value="unassigned">Unassigned</option></select></label>
 ${filterSelects(true)}<label><span id="sq-basis-label">Date basis</span><select id="sq-basis"><option value="created_date">Created Date</option><option value="due_date">Due Date</option><option id="sq-completed-basis" value="completed_date">Completed Date</option></select></label>
 <button id="sq-more" type="button" aria-controls="sq-extra" aria-expanded="false">More filters</button>${btn('reset','Reset')}</div>
 <div class="sq-filters" id="sq-extra" hidden>${filterSelects(false)}<label>From<input id="sq-from" type="date"></label><label>To<input id="sq-to" type="date"></label><label>Search RFx fields<input id="sq-search" class="sq-search" placeholder="Quotation, reference, customer, title…" type="search"></label></div>
 <p id="sq-applied" class="sq-note"></p></section>
 <section id="sq-completion-panel" aria-label="Sourcing and submission summary">
 <div id="sq-completion-kpis" class="sq-completion-kpis"></div>
 <p id="sq-coverage" class="sq-note sq-coverage" role="status"></p>
 ${fold('Completed quotations',`<div class="sq-row sq-completion-toolbar"><label class="sq-label">Completed sourcing list<select id="sq-completion-filter"><option value="not_submitted">Outstanding — completed but not submitted</option><option value="all">All completed sourcing</option><option value="unmatched">Missing submission match</option><option value="submitted">Completed &amp; submitted</option><option value="other">Other submission statuses</option></select></label><span id="sq-completion-count" class="sq-note"></span></div><div id="sq-completion-table" class="sq-table-wrap"></div><div class="sq-row" style="margin-top:12px"><span id="sq-completion-pages" class="sq-note"></span><div>${btn('completion-prev','Previous')} ${btn('completion-next','Next')}</div></div>`,'completed-list')}</section>
 <section id="sq-comparison-report" class="sq-panel sq-comparison-report" aria-labelledby="sq-report-title">
 <h3 id="sq-report-title">Monthly sourcing completions</h3><p class="sq-note">Current submission status by sourcing completion month</p>
 <p id="sq-report-state" class="sq-note" role="status"></p>
 <div id="sq-report-content"><div id="sq-monthly-chart"></div><p id="sq-undated-note" class="sq-note"></p>
 ${fold('Monthly figures','<div id="sq-monthly-table" class="sq-table-wrap" tabindex="0" role="region" aria-label="Monthly completion and current submission status"></div>')}
 ${fold('Year to date & outstanding ageing',`<div class="sq-row"><label class="sq-label sq-asof">As-of date<input id="sq-asof" type="date" required aria-describedby="sq-asof-note"></label><p id="sq-asof-note" class="sq-note">Changes ageing and YTD cutoff only. Submission status is current.</p></div>
 <h4>Outstanding by age since completion</h4><div class="sq-summary" id="sq-ageing"></div>
 <h4>Year to date</h4><p id="sq-ytd-note" class="sq-note"></p><div id="sq-ytd-summary" class="sq-summary"></div>
 <p class="sq-note">Uses dated completions in the selected year or as-of year. Ignores month, date range and date basis.</p>`)}
 </div></section>
  <div id="sq-kpis" class="sq-kpis"></div><p id="sq-data-note" class="sq-note"></p>
<div class="sq-grid">${box('<span id="sq-trend-title">RFx volume trend</span>',`<div class="sq-row"><span id="sq-trend-basis" class="sq-note"></span><label class="sq-label">Grouping<select id="sq-period"><option value="daily">Daily</option><option value="weekly">Weekly (Monday)</option><option value="monthly">Monthly</option></select></label></div><div class="sq-legend"><button data-sq-type="RFQ"><i style="background:#237b50"></i>RFQ</button><button data-sq-type="Punchout"><i style="background:#8ab69c"></i>Punchout</button></div><div id="sq-trend" class="sq-chart"></div><p id="sq-trend-note" class="sq-note"></p>`)}${box('<span id="sq-status-title">Quotation status breakdown</span>','<div id="sq-donut" class="sq-donut"><div><strong id="sq-donut-total">0</strong><small>RFx records</small></div></div><div id="sq-status-chart" class="sq-status-list"></div>')}</div>
 ${box('PIC workload &amp; performance',`<p id="sq-pic-note" class="sq-note"></p><div id="sq-pic-key" class="sq-key"></div><div id="sq-pic-chart" class="sq-bars"></div>${fold('PIC performance table',`<div id="sq-pic-table" class="sq-table-wrap" style="margin-top:18px"></div><p class="sq-note">Select a count to see the matching quotations.</p><div id="sq-pic-details" hidden><h4 id="sq-pic-detail-heading">PIC record details</h4><p id="sq-pic-selection" class="sq-note" role="status" aria-live="polite"></p><div id="sq-pic-detail-table" class="sq-table-wrap" tabindex="0" role="region" aria-labelledby="sq-pic-detail-heading"></div><div class="sq-row sq-report-pager"><span id="sq-pic-detail-pages" class="sq-note"></span><div>${btn('pic-detail-prev','Previous')} ${btn('pic-detail-next','Next')}</div></div></div>`,'pic-fold')}`)}
${fold('Customer analysis',`<p class="sq-note">Top 10 customers by RFx volume. Select a customer to filter the workspace. Original customer names and currency variations remain separate.</p><div id="sq-customer-chart" class="sq-bars"></div><div id="sq-customer-table" class="sq-table-wrap" style="margin-top:18px"></div>`)}
${fold('RFQ vs Punchout','<div id="sq-comparison" class="sq-compare"></div>')}
${fold('Deadline monitoring',`<p id="sq-deadline-basis" class="sq-note"></p><div id="sq-deadline-summary" class="sq-summary"></div><div class="sq-row"><label class="sq-label">Priority list<select id="sq-deadline-filter"><option value="all">All upcoming and past-due open RFx</option><option value="past">Past due</option><option value="today">Due today</option><option value="three">Due within 3 days</option><option value="seven">Due within 7 days</option></select></label><span id="sq-deadline-note" class="sq-note"></span></div><div id="sq-deadlines" class="sq-table-wrap"></div>`)}
 ${fold('Detailed RFx register',`<div class="sq-row"><span id="sq-register-count" class="sq-note"></span></div><p class="sq-note">Click a column heading with an arrow to sort. Click a quotation number to view its details. Exports include all filtered records across pages.</p><div class="sq-table-wrap"><table class="sq-table sq-register"><thead><tr id="sq-register-head"></tr></thead><tbody id="sq-register"></tbody></table></div><div class="sq-row" style="margin-top:14px"><span id="sq-pages" class="sq-note"></span><div>${btn('prev','Previous')} ${btn('next','Next')}</div></div>`)}
${box('Upload Excel files',`<p class="sq-note">Upload one entity and report at a time. Use the Unassigned filter to review any unresolved records.</p><div class="sq-actions">${btn('upload-sourcing','Sourcing upload',true)}${btn('upload-submission','Submission upload',true)}</div>`)}
${fold('Excel import history','<p class="sq-note" id="sq-latest"></p><p class="sq-note">Imports update or add quotations. Records absent from later workbooks are retained. Validation errors are shown before confirmation and prevent saving.</p><div id="sq-history" class="sq-table-wrap"></div>')}
<dialog id="sq-import-dialog" class="sq-dialog" aria-labelledby="sq-import-title"><h3 id="sq-import-title">Upload / Update Excel</h3><p class="sq-note"><span id="sq-upload-view"></span> .xlsx only · Maximum 10 MB · Resolve invalid rows and duplicate quotation numbers before confirming. Missing quotations are retained.</p><label class="sq-label">Entity<select id="sq-upload-entity" required><option value="">Choose entity</option>${companies}</select></label><label id="sq-drop" class="sq-drop">Drop one Excel workbook here or browse<input id="sq-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><p>${btn('reference','Preview supplied reference workbook')}</p><div id="sq-import-message" class="sq-status-message" role="status" aria-live="polite"></div><div id="sq-preview"></div><div class="sq-actions sq-sticky">${btn('cancel','Close')}${btn('confirm','Confirm Import',true)}</div></dialog>
<dialog id="sq-remark-dialog" class="sq-dialog" aria-labelledby="sq-remark-title" aria-describedby="sq-remark-reference">
 <div class="sq-row"><h3 id="sq-remark-title">Sourcing remarks</h3>${btn('remark-close','Close')}</div>
 <p id="sq-remark-reference" class="sq-note"></p>
 <form id="sq-remark-form"><label class="sq-label" for="sq-remark-text">Add remark</label>
 <textarea id="sq-remark-text" rows="4" maxlength="4000" required aria-describedby="sq-remark-limit"></textarea>
 <div class="sq-row"><small id="sq-remark-limit">Up to 4,000 characters · Cannot be edited after saving</small><button type="submit" id="sq-remark-save" class="ten-act-btn primary">Save</button></div></form>
 <p id="sq-remark-status" role="status" class="sq-note"></p>
 <h4>Remark history</h4><div id="sq-remark-history" tabindex="0"></div>
</dialog>
<dialog id="sq-detail-dialog" class="sq-dialog" aria-labelledby="sq-detail-title"><h3 id="sq-detail-title">Quotation details</h3><div id="sq-detail-content"></div><div class="sq-actions sq-sticky">${btn('detail-close','Close')}</div></dialog></div>`;
 $('view').value=comparisonMode?'comparison':view;
const remarkDialog=$('remark-dialog'),remarkInput=$('remark-text');
const remarks=new Map();
let currentRemark=null;
function setRemarks(entries){
 remarks.clear();
 for(const entry of entries){
  const key=m.key(entry);
  if(!remarks.has(key))remarks.set(key,[]);
  remarks.get(key).push(entry);
 }
}
function remarkCell(row){
 if(view!=='sourcing')return '';
 const key=m.key(row),entries=remarks.get(key)||[],latest=entries.at(-1);
 if(!latest&&row.status!=='Not Completed')return '<td>—</td>';
 const action=latest||!canEdit()?'View remarks':'Add remark';
 return `<td class="sq-remarks">${latest?`<span class="spp-remark-preview">${esc(latest.note)}</span><small>${esc(latest.updatedName)} · ${esc(when(latest.updatedAt))}</small>`:'No remarks yet.'}
 <small>${entries.length} remark${entries.length===1?'':'s'} in history</small>
 <button type="button" class="ten-act-btn" data-sq-remarks="${esc(key)}" aria-label="${action} for ${esc(row.quotation_no)}">${action}</button></td>`;
}
function showHistory(){
 const {row}=currentRemark,entries=(remarks.get(m.key(row))||[]).slice().reverse();
 const entry=n=>`<article><b>${esc(n.updatedName)}</b> · ${esc(n.updatedBy)}<br><time datetime="${esc(n.updatedAt)}">${esc(when(n.updatedAt))} MYT</time><p>${esc(n.note)}</p></article>`;
 const older=$('remark-history').querySelector('details[open]');
 $('remark-history').innerHTML=entries.length?entry(entries[0])+(entries.length>1?`<details ${older?'open':''}><summary>View older remarks (${entries.length-1})</summary>${entries.slice(1).map(entry).join('')}</details>`:''):'No remarks yet.';
 $('remark-form').hidden=!canEdit()||row.status!=='Not Completed';
 $('remark-reference').textContent=`${m.entityLabel(row)} · ${row.quotation_no} · ${row.status} · ${row.pic||'Unassigned'}`;
}
function openRemarks(button){
 const row=datasets.sourcing.find(r=>m.key(r)===button.dataset.sqRemarks);
 if(!row||view!=='sourcing'||!window.lenogCanView?.('sourcing_quotation_performance'))return;
 generation++;currentRemark={row,table:button.closest('table').parentElement};
 remarkInput.value='';$('remark-history').replaceChildren();
 showHistory();status($('remark-form').hidden?'Read only.':'',false,'remark-status');
 remarkDialog.showModal();($('remark-form').hidden?$('remark-history'):remarkInput).focus();
}
function closeRemarks(){
 const session=currentRemark;currentRemark=null;remarkDialog.close();remarkInput.value='';$('remark-history').replaceChildren();
 if(session)Array.from(session.table.querySelectorAll('[data-sq-remarks]')).find(b=>b.dataset.sqRemarks===m.key(session.row))?.focus({preventScroll:true});
}
$('remark-close').onclick=closeRemarks;
remarkDialog.oncancel=e=>{e.preventDefault();if(!currentRemark?.saving)closeRemarks();};
$('remark-form').onsubmit=async event=>{
 event.preventDefault();
 const session=currentRemark,note=remarkInput.value.trim();
 if(!session||session.saving||session.row.status!=='Not Completed')return;
 if(!canEdit()||identity!==(window.__LENOG_USER__?.email||''))return status('Edit permission required.',true,'remark-status');
 if(!note||remarkInput.value.length>4000)return status('Enter a remark of 1 to 4,000 characters.',true,'remark-status');
 if(session.request?.note!==note)session.request={entity:m.entityOf(session.row),quotation_no:session.row.quotation_no,note,requestId:crypto.randomUUID()};
 const lockNote=locked=>{session.saving=remarkInput.disabled=$('remark-save').disabled=$('remark-close').disabled=locked;};
 lockNote(true);status('Saving…',false,'remark-status');
 try{
  const result=await api('/remarks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(session.request)});
  if(session!==currentRemark)return;
  if(!result.remarks?.some(n=>n.id===session.request.requestId))throw Error('Save not confirmed. Retry to check.');
  remarks.set(m.key(session.row),result.remarks);
  session.row.status=result.status;
  session.request=null;remarkInput.value='';render();showHistory();status('Remark saved.',false,'remark-status');
 }catch(error){if(session===currentRemark)status(error.message+' Your draft is still here.',true,'remark-status');}
 finally{if(session===currentRemark)lockNote(false);}
};
function filters(){return {view,...Object.fromEntries(['entity','basis','year','month','from','to','customer','pic','rfx_type','status','categories','search'].map(k=>[k,$(k).value]))};}
function selected(){return m.select(records,filters());}
function bindRecords(){
 conflicts.clear();
 for(const rows of Object.values(datasets)){
  const lsb=new Set(rows.filter(r=>r.entity==='lsb').map(m.key));
  for(const r of rows)if(m.entityOf(r)==='unassigned'&&lsb.has(m.key({...r,entity:'lsb'})))conflicts.add(m.key(r));
 }
 records=datasets[view].filter(inEntity);
 const other=datasets[view==='sourcing'?'submission':'sourcing'];
 counterparts=new Map(other.map(r=>[m.key(r),r]));
}
function switchView(){
  comparisonMode=$('view').value==='comparison';
  view=comparisonMode?'sourcing':$('view').value;
  try{sessionStorage.setItem('lenog_sq_comparison_view',$('view').value);}catch{}
 bindRecords();
 $('status').value='';
 if(view==='submission'&&$('basis').value==='completed_date'){
  for(const id of ['year','month','from','to'])$(id).value='';
 }
 if(!m.viewOf(view).fields.includes(sort)){sort='created_date';direction=-1;}
 options();refreshFilters();
}
const differentStage=(row,other)=>m.viewOf(view).statuses.indexOf(row.status)!==otherView().statuses.indexOf(other.status);
function status(text,error=false,id='message'){$(id).textContent=text;$(id).classList.toggle('sq-error',error);}
async function api(route='',options={}){const r=await fetch('/api/sourcing-quotation'+route,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed ('+r.status+').');return d;}
 function lock(){$('upload-entity').disabled=busy||!canEdit();for(const id of ['file','reference'])$(id).disabled=busy||!canEdit()||!$('upload-entity').value;for(const dataset of ['sourcing','submission']){$('upload-'+dataset).disabled=busy||!canEdit();$('upload-'+dataset).title=canEdit()?'Preview and confirm '+dataset+' workbook':'Sourcing & Quotation Performance edit permission is required.';}$('confirm').disabled=busy||!canEdit()||!preview?.token;$('cancel').disabled=busy;for(const id of ['excel','pdf'])$(id).disabled=!loaded;}
function options(){
 const basis=m.dateBasis(view,$('basis').value);
 $('basis').value=basis;
 $('completed-basis').hidden=view!=='sourcing';
 $('completed-basis').disabled=view!=='sourcing';
 const spec=m.viewOf(view),head=$('register-head');
 $('filter-label-status').textContent=spec.statusLabel;
  $('basis-label').textContent=comparisonMode?'Sourcing date basis':'Date basis';
 if(head.dataset.view!==view){
  head.innerHTML=spec.fields.map((field,i)=>`<th id="sq-sort-${field}" aria-sort="none"><button data-sq-sort="${field}">${field==='status'?spec.statusLabel:spec.labels[i]} ↕</button></th>${view==='sourcing'&&i===0?'<th>Remarks</th>':''}`).join('')+`<th>${otherView().statusLabel}</th>`;
  head.dataset.view=view;
 }
  for(const [k]of filterFields){const old=$(k).value;let values;if(k==='year')values=[...new Set(records.map(r=>r[basis]?.slice(0,4)).filter(Boolean))].sort().reverse();else if(k==='month')values=Array.from({length:12},(_,i)=>String(i+1).padStart(2,'0'));else values=[...new Set((comparisonMode&&k==='pic'?[...datasets.sourcing,...datasets.submission].filter(inEntity):records).map(r=>r[k]||'__blank__'))].sort();
 $(k).innerHTML='<option value="">All</option>'+values.map(v=>`<option value="${esc(v)}">${esc(v==='__blank__'?(k==='pic'?'Unassigned':'Unspecified'):k==='month'?new Date(2026,Number(v)-1,1).toLocaleString('en',{month:'long'}):v)}</option>`).join('');$(k).value=values.includes(old)?old:'';
 }
}
const valueAttr=v=>esc(v||'__blank__');
function groupBars(id,groups,field){
 const spec=m.viewOf(view),max=Math.max(1,...groups.map(g=>g.total));
 $(id).innerHTML=groups.map(g=>`<button class="sq-bar-row" data-sq-filter="${field}" data-value="${valueAttr(g.value)}" title="${esc(g.label)} · ${g.total} RFx · ${spec.rate} ${g.rate.toFixed(1)}% · ${g.overdue} past due"><span class="sq-bar-label">${esc(g.label)}</span><span class="sq-track">${spec.statuses.map((status,i)=>`<i style="width:${g.rows.filter(r=>r.status===status).length/max*100}%;background:${m.colors[i]}"></i>`).join('')}</span><b>${g.total}</b></button>`).join('')||'<p class="sq-note">No matching records.</p>';
}
function groupTable(id,groups,field){
 const spec=m.viewOf(view),customer=field==='customer';
  const count=(g,metric,label)=>{
   const total=picCountRows(g,metric).length;
   return customer?total:`<button type="button" class="sq-link" data-sq-pic-count="${esc(metric)}" data-sq-pic="${esc(g.value||'')}" aria-controls="sq-pic-details" aria-pressed="${!!picSelection&&picSelection.pic===(g.value||'')&&picSelection.metric===metric}" aria-label="${esc(`${g.label} · ${label}: ${total} records`)}">${total}</button>`;
  };
  $(id).innerHTML=`<table class="sq-table"><thead><tr><th>${customer?'Customer':'PIC'}</th><th>Total RFx</th>${customer?'<th>RFQ</th><th>Punchout</th>':''}${spec.statuses.map(st=>`<th>${st}</th>`).join('')}<th>Open</th><th>${spec.rate}</th><th>Past-Due Open</th></tr></thead><tbody>${groups.map(g=>`<tr><td><button class="sq-link" data-sq-filter="${field}" data-value="${valueAttr(g.value)}">${esc(g.label)}</button></td><td>${count(g,'total','Total RFx')}</td>${customer?`<td>${g.rfq}</td><td>${g.punchout}</td>`:''}${spec.statuses.map(st=>`<td>${count(g,'status:'+st,st)}</td>`).join('')}<td>${count(g,'open','Open')}</td><td>${g.rate.toFixed(1)}%</td><td>${count(g,'overdue','Past-Due Open')}</td></tr>`).join('')||'<tr><td colspan="11">No matching records.</td></tr>'}</tbody></table>`;
}
 function picCountRows(group,metric){
  return group.rows.filter(row=>metric==='total'||(metric==='open'?m.isOpen(row,view):metric==='overdue'?m.isOpen(row,view)&&row.due_date&&m.days(row.due_date,now)<0:metric.startsWith('status:')&&row.status===metric.slice(7)));
 }
 const series=[['submitted','Submitted','#03715a'],['notSubmitted','Outstanding','#d79a29'],['unmatched','Missing match','#5786ac'],['other','Other','#adbab5']];
 function legend(items){return items.map(([,label,color])=>`<span><i style="background:${color}"></i>${esc(label)}</span>`).join('');}
 function monthlyChart(rows){
  if(!rows.length)return '<p class="sq-note">No dated completions match these filters.</p>';
  const peak=Math.max(1,...rows.map(r=>r.completed));
  const columns=rows.map(r=>{
   const month=new Date(r.month+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'});
   const info=month+' · '+series.map(([key,label])=>`${label}: ${r[key]}`).join(' · ');
   return `<div class="sq-month" title="${esc(info)}" role="img" aria-label="${esc(info)}"><b>${r.completed}</b><div class="sq-stack" style="height:${155*r.completed/peak}px">${series.map(([key,,color])=>`<i style="flex:${r[key]} 1 0;background:${color}"></i>`).join('')}</div><span>${esc(month)}</span></div>`;
  });
  return `<div class="sq-key">${legend(series)}</div><div class="sq-months">${columns.join('')}</div>`;
 }
 function renderComparisonReports(result,ready){
  const available=typeof m.comparisonBreakdown==='function'&&typeof m.yearToDateComparison==='function';
  $('report-content').hidden=!ready||!available;
  $('report-state').textContent=!ready?(loadError?'Comparison unavailable. Use Refresh to retry.':'Loading comparison reports…'):!available?'Additional comparison reports are unavailable until the reporting model is updated.':'';
  if(!ready||!available)return;
  const date=asOf||now,breakdown=m.comparisonBreakdown(result.rows,date);
  const rate=value=>value===null||value===undefined?'—':Number(value).toFixed(1)+'%';
  const counts=row=>`<td>${row.completed}</td><td>${row.submitted}</td><td>${row.notSubmitted}</td><td>${row.unmatched}</td><td>${row.other}</td><td>${rate(row.rate)}</td>`;
  const headings='<th scope="col">Completed sourcing</th><th scope="col">Currently submitted</th><th scope="col">Outstanding (Not Submitted)</th><th scope="col">Missing match</th><th scope="col">Other submission status</th><th scope="col">Submission rate</th>';
  const monthly=[...breakdown.monthly].sort((a,b)=>a.month.localeCompare(b.month));
  const total=monthly.reduce((sum,row)=>{for(const key of ['completed','submitted','notSubmitted','unmatched','other'])sum[key]+=row[key];return sum;},{completed:0,submitted:0,notSubmitted:0,unmatched:0,other:0});
  total.rate=total.completed?total.submitted/total.completed*100:null;
  const monthLabel=value=>{const [year,month]=value.split('-');return new Date(Date.UTC(Number(year),Number(month)-1,1)).toLocaleDateString('en-MY',{month:'long',year:'numeric',timeZone:'UTC'});};
  $('monthly-table').innerHTML=`<table class="sq-table"><caption>Completed-date cohorts · current known submission status</caption><thead><tr><th scope="col">Completion month</th>${headings}</tr></thead><tbody>${monthly.map(row=>`<tr><th scope="row">${esc(monthLabel(row.month))}</th>${counts(row)}</tr>`).join('')||'<tr><td colspan="7">No dated completed sourcing records match the reporting filters.</td></tr>'}</tbody><tfoot><tr><th scope="row">Dated total</th>${counts(total)}</tr></tfoot></table>`;
  $('monthly-chart').innerHTML=monthlyChart(monthly);
  $('undated-note').textContent=`${total.completed} dated completions · ${breakdown.undated} undated excluded from chart`;
  $('ageing').innerHTML=breakdown.ageing.map(({label,count})=>`<div><b>${count}</b><span>${esc(label)}</span></div>`).join('');
  const ytd=m.yearToDateComparison(datasets.sourcing,datasets.submission,{...filters(),view:'sourcing'},date);
  $('ytd-note').textContent=`Completion-date basis: 1 January ${ytd.year} through ${m.displayDate(ytd.through)} · As of ${m.displayDate(date)}. Counts show current known submission status, not status at that date.`;
  $('ytd-summary').innerHTML=[['Completed sourcing',ytd.completed],['Currently submitted',ytd.submitted],['Outstanding',ytd.notSubmitted],['Missing match',ytd.unmatched],['Other submission status',ytd.other],['Submission rate',rate(ytd.rate)]].map(([label,value])=>`<div><b>${esc(value)}</b><span>${label}</span></div>`).join('');
 }
  function renderPicDetails(){
   const group=picSelection&&picCountGroups.find(g=>(g.value||'')===picSelection.pic);
   $('pic-details').hidden=!group||!loaded||!!loadError;
   if(!group){
    picSelection=null;picDetailPage=0;
    $('pic-detail-table').innerHTML='';
    $('pic-selection').textContent='';
    return;
   }
   const rows=picCountRows(group,picSelection.metric);
   const label=picSelection.metric==='total'?'Total RFx':picSelection.metric==='open'?'Open':picSelection.metric==='overdue'?'Past-Due Open':picSelection.metric.slice(7);
   picDetailPage=Math.min(picDetailPage,Math.max(0,Math.ceil(rows.length/50)-1));
   const visible=rows.slice(picDetailPage*50,picDetailPage*50+50),sourcing=view==='sourcing';
   $('pic-selection').textContent=`${sourcing?'Sourcing':'Submission'} PIC: ${group.label} · ${label} · ${rows.length} records under the current reporting filters. Past due evaluated at ${m.displayDate(now)}.`;
   $('pic-detail-table').innerHTML=`<table class="sq-table"><thead><tr>${['Quotation No',...(sourcing?['Remarks']:[]),'Customer','Title','Sourcing PIC','Submission PIC','Sourcing Status','Submission Status','Sourcing Completed Date',sourcing?'Sourcing Due Date':'Submission Due Date','Past due'].map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${visible.map(row=>{
    const other=sourceRecord(row),source=sourcing?row:other,submission=sourcing?other:row,pastDue=!!row.due_date&&m.days(row.due_date,now)<0;
    return `<tr><td>${quoteLink(row)}</td>${remarkCell(row)}<td>${esc(row.customer||'Unspecified')}</td><td>${esc(row.title||'—')}</td><td>${source?esc(source.pic||'Unassigned'):'No matching record'}</td><td>${submission?esc(submission.pic||'Unassigned'):'No matching record'}</td><td>${source?badge(source.status,m.viewOf('sourcing')):'No matching record'}</td><td>${submission?badge(submission.status,m.viewOf('submission')):'No matching record'}</td><td>${esc(m.displayDate(source?.completed_date))}</td><td>${esc(m.displayDate(row.due_date))}</td><td${pastDue?' class="sq-priority-overdue"':''}>${!row.due_date?'Unknown — no due date':pastDue?'Yes':'No'}</td></tr>`;
   }).join('')||'<tr><td colspan="'+(sourcing?11:10)+'">No quotations for this PIC and count under the current reporting filters. Select another count or adjust the filters.</td></tr>'}</tbody></table><p class="sq-note">Past due indicates the displayed due date is before today, regardless of status. The Past-Due Open count above additionally excludes completed/submitted records.</p>`;
   $('pic-detail-pages').textContent=rows.length?`${picDetailPage*50+1}–${picDetailPage*50+visible.length} of ${rows.length} records · 50 per page`:'0 records';
   $('pic-detail-prev').disabled=picDetailPage===0;
   $('pic-detail-next').disabled=(picDetailPage+1)*50>=rows.length;
  }
  function renderCompletion(){
   $('completion-panel').hidden=!comparisonMode;
   $('comparison-report').hidden=!comparisonMode;
  for(const id of ['kpis','data-note'])$(id).hidden=comparisonMode;
  $('pic-chart').closest('.sq-panel').hidden=false;
  for(const id of ['customer-chart','comparison','deadlines','register'])$(id).closest('.sq-panel').hidden=comparisonMode;
  $('trend').closest('.sq-grid').hidden=comparisonMode;
  if(!comparisonMode)return;
  const ready=loaded&&!loadError,available=typeof m.comparison==='function';
  const result=available?m.comparison(datasets.sourcing,datasets.submission,{...filters(),view:'sourcing'}):{rows:[],completed:0,submitted:0,notSubmitted:0,unmatched:0,other:0,rate:null};
   renderComparisonReports(result,ready&&available);
  const cards=[['all','Completed Sourcing',result.completed,'All completed quotations'],['submitted','Currently Submitted',result.submitted,'Matched by entity and quotation number'],['rate','Submission Rate',result.rate===null?'—':result.rate.toFixed(1)+'%','Submitted ÷ completed'],['not_submitted','Outstanding',result.notSubmitted,'Not Submitted'],['unmatched','Missing Match',result.unmatched,'No submission record'],['other','Other statuses',result.other,'Other matched statuses']];
  $('completion-kpis').innerHTML=cards.map(([key,label,value,note])=>`<${key==='rate'?'article':'button type="button"'} class="sq-kpi" ${key==='rate'?'':`data-sq-completion="${key}" aria-pressed="${comparisonFilter===key}"`}><span>${label}</span><strong>${ready&&available?value:'—'}</strong><small>${note}</small></${key==='rate'?'article':'button'}>`).join('');
  const latest=dataset=>{
   const h=imports.filter(h=>inEntity(h)&&(h.view||'submission')===dataset).sort((a,b)=>String(b.uploadedAt).localeCompare(String(a.uploadedAt)))[0];
   return h?`${dataset==='sourcing'?'Sourcing':'Submission'} latest import: ${m.entityLabel(h)} · ${h.filename} · ${when(h.uploadedAt)}`:`${dataset==='sourcing'?'Sourcing':'Submission'}: no import history available`;
  };
  $('latest').textContent=latest('sourcing')+' · '+latest('submission');
  $('coverage').textContent=loadError?'Comparison unavailable. Use Refresh to retry.':!loaded?'Loading both datasets…':!available?'Comparison is unavailable until the reporting model is updated.':(!datasets.sourcing.some(inEntity)?'Sourcing dataset is missing or empty; import a sourcing workbook. ':'')+(!datasets.submission.some(inEntity)?'Submission dataset is missing or empty; missing matches do not establish outstanding work. ':'');
  const rows=result.rows.filter(r=>comparisonFilter==='all'||r.comparison_status===comparisonFilter);
  comparisonPage=Math.min(comparisonPage,Math.max(0,Math.ceil(rows.length/50)-1));
  const visible=rows.slice(comparisonPage*50,comparisonPage*50+50);
  const labels={submitted:'Submitted',not_submitted:'Outstanding',unmatched:'Missing match',other:'Other status'};
  $('completion-table').innerHTML=`<table class="sq-table sq-completion-table"><thead><tr><th>Quotation No</th><th>Title / Customer / PIC</th><th>Sourcing Completed Date</th><th>Sourcing Due Date</th><th>Sourcing Status</th><th>Submission Status</th><th>Comparison</th></tr></thead><tbody>${visible.map(r=>`<tr><td>${quoteLink(r)}</td><td>${esc(r.title||'—')}<small>${esc(r.customer||'Unspecified customer')} · PIC: ${esc(r.pic||'Unassigned')}</small></td><td>${m.displayDate(r.completed_date)}</td><td>${m.displayDate(r.due_date)}</td><td>${badge(r.status,m.viewOf('sourcing'))}</td><td>${r.comparison_status==='unmatched'?'No matching record':badge(r.submission_status||'Unspecified',m.viewOf('submission'))}</td><td>${labels[r.comparison_status]||'Other status'}</td></tr>`).join('')||`<tr><td colspan="7">${!ready?'Comparison data unavailable or loading.':!available?'Comparison model unavailable.':!datasets.sourcing.some(inEntity)?'Import sourcing records to build this cohort.':!result.completed?'No completed sourcing records match the reporting filters.':'No records in this list. Select All completed sourcing or Missing submission match to review coverage.'}</td></tr>`}</tbody></table>`;
  $('completion-count').textContent=`${rows.length} records in this list · ${result.completed} completed sourcing in cohort`;
  $('completion-pages').textContent=rows.length?`${comparisonPage*50+1}–${comparisonPage*50+visible.length} of ${rows.length}`:'0 records';
  $('completion-prev').disabled=comparisonPage===0;
  $('completion-next').disabled=(comparisonPage+1)*50>=rows.length;
 }
 function render(){
  $('latest').hidden=!comparisonMode;
  renderCompletion();
 const spec=m.viewOf(view),other=otherView(),sourcing=view==='sourcing',[done,progress,incomplete]=spec.statuses;
 const f=filters(),rows=selected(),s=m.summary(rows,now,view),invalid=f.from&&f.to&&f.from>f.to;
 const active=[...filterFields.filter(([k])=>!primary.includes(k)).map(([k])=>[k,$('filter-label-'+k).textContent]),['from','From'],['to','To'],['search','Search']].filter(([k])=>f[k]);
 $('applied').textContent=active.map(([k,label])=>label+': '+($(k).selectedOptions?.[0]?.textContent||f[k])).join(' · ');
 if(comparisonMode&&asOf&&asOf!==now)$('applied').textContent+=($('applied').textContent?' · ':'')+'YTD and ageing as of '+m.displayDate(asOf);
 $('more').textContent=($('extra').hidden?'More filters':'Fewer filters')+(active.length?` (${active.length})`:'');
 $('trend-title').textContent=sourcing?'Sourcing completion trend':'RFx volume trend';
 $('trend-basis').textContent=sourcing?'Grouped by Completed Date':'Grouped by Created Date';
 $('trend-note').textContent=sourcing?'Select a period to filter Completed Date. Completed rows without a date remain in the KPI totals.':'Select a period to filter Created Date. Actual submission dates are unavailable.';
 $('status-title').textContent=spec.statusLabel+' breakdown';
 $('pic-note').textContent=`${sourcing?'Sourcing':'Submission'} PIC · ${spec.rate} = ${done.toLowerCase()} ÷ assigned RFx`;
 $('pic-key').innerHTML=legend(spec.statuses.map((st,i)=>[i,st,m.colors[i]]));
 $('deadline-basis').textContent='Open deadlines exclude '+done.toLowerCase()+' RFx. Due within 3 or 7 days excludes today.';
 status(loadError||(!loaded?'Loading quotation data…':invalid?'Choose an end date on or after the start date.':!records.length?(sourcing?'No sourcing RFx records imported. '+(canEdit()?'Use Upload / Update Excel to preview the RFx Sourcing workbook, then confirm the import.':'Sourcing metrics are unavailable until an editor imports the sourcing workbook.'):'No RFx records imported. Use Upload / Update Excel to preview the supplied workbook or select an updated file.'):`${rows.length} of ${records.length} ${sourcing?'sourcing':'submission'} RFx · ${now} MYT${comparisonMode?' · Filters and exports use retained sourcing records':''}`),!!loadError||!!invalid);
 const kpis=[['total','Total RFx Received','#196244'],[spec.done,done,m.colors[0]],['rate',spec.rate,'#196244'],['progress',progress,m.colors[1]],[spec.incomplete,incomplete,m.colors[2]],['rfq','Total RFQ','#237b50'],['punchout','Total Punchout','#8ab69c'],['overdue','Past-Due Open RFx',m.colors[2]]];
 $('kpis').innerHTML=kpis.map(([k,label,color])=>`<article class="sq-kpi" style="--accent:${color}"><span>${label}</span><strong>${loaded&&(!sourcing||records.length)?(k==='rate'?(s.total?s[k].toFixed(1)+'%':'—'):s[k]):'—'}</strong></article>`).join('');
 const paired=rows.filter(sourceRecord),different=paired.filter(row=>differentStage(row,sourceRecord(row)));
 $('data-note').textContent=`${done} ÷ filtered RFx · ${paired.length} matched by entity and quotation number · ${different.length} at different stages · Unassigned PIC: ${rows.filter(r=>!r.pic).length} · Missing category: ${rows.filter(r=>!r.categories).length} · Due before created: ${rows.filter(r=>r.due_date&&r.created_date&&r.due_date<r.created_date).length}.`+
  (sourcing?` Completed rows without Completed Date: ${rows.filter(r=>r.status==='Completed'&&!r.completed_date).length}.`:` Pending: ${s.pending}. Actual submission dates are unavailable.`);
 const trend=m.trend(rows,$('period').value,view),max=Math.max(1,...trend.flatMap(t=>[t.RFQ,t.Punchout]));
 $('trend').innerHTML=trend.map(t=>`<div class="sq-column"><button data-sq-period="${esc(t.label)}" title="${esc(t.label)}: ${t.RFQ} RFQ, ${t.Punchout} Punchout" aria-label="${esc(t.label)}: RFQ ${t.RFQ}, Punchout ${t.Punchout}. Filter this period"><i style="height:${t.RFQ/max*130}px;background:#237b50"></i><i style="height:${t.Punchout/max*130}px;background:#8ab69c"></i></button><span>${esc(t.label)}</span></div>`).join('')||'<p class="sq-note">No dated RFx in this selection.</p>';
 let offset=0;const stops=spec.statuses.map((st,i)=>{const count=rows.filter(r=>r.status===st).length,start=offset;offset+=s.total?count/s.total*100:0;return `${m.colors[i]} ${start}% ${offset}%`;});$('donut').style.background=s.total?'conic-gradient('+stops.join(',')+')':'#edf3ef';$('donut-total').textContent=loaded?s.total:'—';
 $('status-chart').innerHTML=spec.statuses.map(st=>{const count=rows.filter(r=>r.status===st).length;return `<button data-sq-filter="status" data-value="${esc(st)}">${badge(st)}<span>${count} · ${s.total?(count/s.total*100).toFixed(1):'0.0'}%</span></button>`;}).join('');
 const pics=m.groups(rows,'pic',now,view),customers=m.groups(rows,'customer',now,view).slice(0,10);picCountGroups=pics;groupBars('pic-chart',pics,'pic');groupTable('pic-table',pics,'pic');renderPicDetails();groupBars('customer-chart',customers,'customer');groupTable('customer-table',customers,'customer');
 $('comparison').innerHTML=['RFQ','Punchout'].map(type=>{const items=rows.filter(r=>r.rfx_type===type),a=m.summary(items,now,view);return `<article><h4><button class="sq-link" data-sq-filter="rfx_type" data-value="${type}">${type} · ${a.total} RFx</button></h4><p class="sq-note">${spec.rate} ${a.rate.toFixed(1)}% · Open ${a.total-a[spec.done]} · Past Due ${a.overdue}</p><div class="sq-legend">${spec.statuses.map(st=>`${badge(st)} ${items.filter(r=>r.status===st).length}`).join(' ')}</div><details><summary>Customer distribution (${m.groups(items,'customer',now,view).length})</summary>${m.groups(items,'customer',now,view).map(g=>`<p>${esc(g.label)}: ${g.total}</p>`).join('')||'No records'}</details><details><summary>PIC workload by type</summary>${m.groups(items,'pic',now,view).map(g=>`<p>${esc(g.label)}: ${g.total} assigned · ${g.total-g[spec.done]} open · ${g.rate.toFixed(1)}% ${done.toLowerCase()}</p>`).join('')||'No records'}</details></article>`;}).join('');
 $('deadline-summary').innerHTML=[['overdue','Past-Due Open RFx'],['today','Due Today'],['three','Due Within 3 Days'],['seven','Due Within 7 Days']].map(([k,label])=>`<div><b>${s[k]}</b><span>${label}</span></div>`).join('');
 let priorities=rows.filter(r=>m.isOpen(r,view)&&r.due_date).filter(r=>{const d=m.days(r.due_date,now);return deadline==='past'?d<0:deadline==='today'?d===0:deadline==='three'?d>0&&d<=3:deadline==='seven'?d>0&&d<=7:true;}).sort((a,b)=>a.due_date.localeCompare(b.due_date)||a.quotation_no.localeCompare(b.quotation_no));
 $('deadline-note').textContent=`${priorities.length} open deadlines · Showing first 20 · ${s.undated} open RFx have no Due Date.`;
 $('deadlines').innerHTML=`<table class="sq-table"><thead><tr>${['Quotation No','Customer','Title','PIC','Due Date','Status','Days Remaining / Past Due'].map(v=>'<th>'+v+'</th>').join('')}</tr></thead><tbody>${priorities.slice(0,20).map(r=>{const d=m.days(r.due_date,now);return `<tr><td>${quoteLink(r)}</td><td>${esc(r.customer)}</td><td>${esc(r.title)}</td><td>${esc(r.pic||'Unassigned')}</td><td>${m.displayDate(r.due_date)}</td><td>${badge(r.status)}</td><td class="${d<0?'sq-priority-overdue':''}">${d<0?Math.abs(d)+' days past due':d===0?'Due today':d+' days remaining'}</td></tr>`;}).join('')||'<tr><td colspan="7">No open deadlines in this selection.</td></tr>'}</tbody></table>`;
 rows.sort((a,b)=>String(a[sort]??'').localeCompare(String(b[sort]??''),undefined,{numeric:true})*direction);page=Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1));const visible=rows.slice(page*50,page*50+50);
 for(const field of spec.fields)$('sort-'+field).setAttribute('aria-sort',sort===field?(direction===1?'ascending':'descending'):'none');
 $('register').innerHTML=visible.map(r=>`<tr>${spec.fields.map(field=>`<td>${field==='quotation_no'?quoteLink(r):field==='status'?badge(r[field]):field.endsWith('_date')?m.displayDate(r[field]):esc(r[field]||(field==='pic'?'Unassigned':'—'))}</td>${field==='quotation_no'?remarkCell(r):''}`).join('')}<td>${sourceRecord(r)?badge(sourceRecord(r).status,other)+(differentStage(r,sourceRecord(r))?' <small>Different stage</small>':''):'—'}</td></tr>`).join('')||'<tr><td colspan="'+(spec.fields.length+(sourcing?2:1))+'">'+(loadError?'Data unavailable. Use Refresh to retry.':!loaded?'Loading RFx records…':records.length?'No RFx match the selected filters.':'No records imported yet.')+'</td></tr>';
 $('register-count').textContent=rows.length+' filtered records';$('pages').textContent=rows.length?`${page*50+1}–${page*50+visible.length} of ${rows.length}`:'0 records';$('prev').disabled=page===0;$('next').disabled=(page+1)*50>=rows.length;
 $('history').innerHTML=`<table class="sq-table"><thead><tr>${['Entity','Filename','Performance View','Uploaded By','Malaysia Date & Time','Total','New','Updated','Unchanged','Failed','Status','Audit'].map(v=>'<th>'+v+'</th>').join('')}</tr></thead><tbody>${imports.filter(inEntity).map(h=>`<tr><td>${m.entityLabel(h)}</td><td>${esc(h.filename)}</td><td>${m.viewOf(h.view).label}</td><td>${esc(h.uploadedBy)}</td><td>${esc(when(h.uploadedAt))}</td><td>${h.summary.total}</td><td>${h.summary.new}</td><td>${h.summary.updated}</td><td>${h.summary.unchanged}</td><td>${h.summary.invalid}</td><td>${esc(h.status)}</td><td><button class="sq-link" data-sq-history="${h.id}">View changes</button></td></tr>`).join('')||'<tr><td colspan="12">No completed imports yet.</td></tr>'}</tbody></table>`;lock();
}
async function load(afterImport=false){
 if(currentRemark){
  if(identity===(window.__LENOG_USER__?.email||'')&&window.lenogCanView?.('sourcing_quotation_performance'))return;
  closeRemarks();remarkInput.disabled=$('remark-save').disabled=$('remark-close').disabled=false;
 }
 const email=window.__LENOG_USER__?.email||'',own=++generation;
 if(email!==identity){remarks.clear();identity=email;picSelection=null;picDetailPage=0;datasets={submission:[],sourcing:[]};bindRecords();imports=[];preview=null;loaded=false;$('import-dialog').close();$('detail-dialog').close();}
 if(!window.lenogCanView?.('sourcing_quotation_performance')){datasets={submission:[],sourcing:[]};bindRecords();imports=[];loaded=false;loadError='View permission is required.';render();return;}
 loadError='';status('Refreshing RFx data…');
  try{const data=await api();if(own!==generation)return;setRemarks(data.sourcingRemarks||[]);datasets={submission:data.records,sourcing:data.sourcingRecords||[]};bindRecords();imports=data.imports;now=data.today;if(!asOf)$('asof').value=now;loaded=true;options();render();return true;}catch(e){if(own!==generation)return;datasets={submission:[],sourcing:[]};bindRecords();imports=[];loaded=false;loadError=(afterImport===true?'Import saved. Use Refresh to reload the dashboard. ':'')+e.message;render();}
}
 $('more').onclick=()=>{
  $('extra').hidden=!$('extra').hidden;
  $('more').setAttribute('aria-expanded',String(!$('extra').hidden));
  $('more').textContent=$('more').textContent.replace(/^(More|Fewer)/,$('extra').hidden?'More':'Fewer');
 };
 function refreshFilters(){page=0;comparisonPage=0;picDetailPage=0;picSelection=null;render();}
  $('pic-detail-prev').onclick=()=>{picDetailPage--;render();};
  $('pic-detail-next').onclick=()=>{picDetailPage++;render();};
 $('asof').onchange=()=>{if(!$('asof').value||!$('asof').validity.valid){$('asof').value=asOf||now;return;}asOf=$('asof').value;render();};
 $('completion-filter').onchange=()=>{comparisonFilter=$('completion-filter').value;comparisonPage=0;render();};
 $('completion-prev').onclick=()=>{comparisonPage--;render();};
 $('completion-next').onclick=()=>{comparisonPage++;render();};
$('entity').onchange=()=>{bindRecords();options();refreshFilters();};
$('view').onchange=switchView;
for(const [k]of filterFields)$(k).onchange=refreshFilters;for(const k of ['from','to'])$(k).onchange=refreshFilters;
$('basis').onchange=()=>{options();refreshFilters();};$('period').onchange=render;$('search').oninput=refreshFilters;$('deadline-filter').onchange=()=>{deadline=$('deadline-filter').value;render();};
$('reset').onclick=()=>{asOf='';$('asof').value=now;for(const k of Object.keys(filters()).filter(k=>k!=='view'))$(k).value=k==='basis'?'created_date':'';deadline='all';$('deadline-filter').value='all';bindRecords();options();refreshFilters();};$('prev').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};$('refresh').onclick=load;
$('workspace').addEventListener('click',async event=>{
 const target=event.target.closest('button');if(!target)return;
 if(target.hasAttribute('data-sq-remarks'))return openRemarks(target);
 if(target.hasAttribute('data-sq-pic-count')){
  const metric=target.dataset.sqPicCount;
  if(!['total','open','overdue',...m.viewOf(view).statuses.map(st=>'status:'+st)].includes(metric))return;
  picSelection={pic:target.dataset.sqPic??'',metric};picDetailPage=0;render();
  $('pic-fold').open=true; $('pic-details').scrollIntoView({block:'nearest'});  $('pic-detail-table').focus();
 }
  if(target.dataset.sqCompletion){comparisonFilter=target.dataset.sqCompletion;$('completion-filter').value=comparisonFilter;comparisonPage=0;render();$('completed-list').open=true;$('completed-list').scrollIntoView({block:'start'});$('completion-filter').focus({preventScroll:true});}
 if(target.dataset.sqFilter){$(target.dataset.sqFilter).value=target.dataset.value;refreshFilters();}
 if(target.dataset.sqType){$('rfx_type').value=$('rfx_type').value===target.dataset.sqType?'':target.dataset.sqType;refreshFilters();}
 if(target.dataset.sqPeriod){const start=target.dataset.sqPeriod,period=$('period').value;let from=start,to=start;if(period==='monthly'){from=start+'-01';to=new Date(Date.UTC(+start.slice(0,4),+start.slice(5,7),0)).toISOString().slice(0,10);}if(period==='weekly'){const d=new Date(start+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+6);to=d.toISOString().slice(0,10);}$('basis').value=m.viewOf(view).trendBasis;options();$('year').value='';$('month').value='';$('from').value=from;$('to').value=to;refreshFilters();}
 if(target.dataset.sqSort){direction=sort===target.dataset.sqSort?-direction:1;sort=target.dataset.sqSort;render();}
 if(target.dataset.sqDetail){const r=records.find(r=>m.key(r)===target.dataset.sqDetail);if(!r)return;const spec=m.viewOf(view),other=sourceRecord(r);$('detail-title').textContent=m.entityLabel(r)+' · '+r.quotation_no;$('detail-content').innerHTML='<dl class="sq-detail">'+spec.fields.map((f,i)=>`<dt>${f==='status'?spec.statusLabel:spec.labels[i]}</dt><dd>${f==='status'?badge(r[f]):f.endsWith('_date')?m.displayDate(r[f]):esc(r[f]||'—')}</dd>`).join('')+`<dt>${otherView().statusLabel}</dt><dd>${other?badge(other.status,otherView()):'—'}</dd></dl><p class="sq-note">`+esc((r.qualityWarnings||[]).join(' '))+'</p>';$('detail-dialog').showModal();}
 if(target.dataset.sqHistory){$('detail-title').textContent='Import change audit';$('detail-content').textContent='Loading…';$('detail-dialog').showModal();try{const own=generation,email=identity;const data=await api('/imports/'+target.dataset.sqHistory);if(own!==generation||email!==identity)return;const {fields,labels}=m.viewOf(data.view);$('detail-content').innerHTML=`<p class="sq-note">${m.entityLabel(data)} · ${esc(data.filename)} · ${esc(data.uploadedBy)} · ${esc(when(data.uploadedAt))}</p>`+data.changes.map(c=>`<details><summary>${esc(c.quotation_no)} · ${c.before?'Updated: '+esc(c.fields.map(f=>labels[fields.indexOf(f)]).join(', ')):'New record'}</summary><div class="sq-table-wrap"><table class="sq-table"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${fields.filter(f=>!c.before||c.fields.includes(f)).map(f=>`<tr><td>${labels[fields.indexOf(f)]}</td><td>${esc(c.before?.[f]??'—')}</td><td>${esc(c.after[f]??'—')}</td></tr>`).join('')}</tbody></table></div></details>`).join('')+(data.changes.length?'':'<p>No changes were needed.</p>');}catch(e){$('detail-content').textContent=e.message;}}
});
$('detail-close').onclick=()=>$('detail-dialog').close();
async function clearPreview(){const token=preview?.token;preview=null;previewPage=0;$('preview').innerHTML='';lock();if(token)try{await api('/preview/'+token,{method:'DELETE'});}catch{} }
function previewRender(){if(!preview)return;const p=preview,{fields,labels}=m.viewOf(p.view),rows=p.rows.slice(previewPage*50,previewPage*50+50);$('preview').innerHTML=`<p class="sq-note">${m.entityLabel(p)} · ${esc(p.filename)} · Worksheet: ${esc(p.sheet)}</p><div class="sq-summary">${[['total','Total Excel Rows'],['new','New Records'],['updated','Updated Records'],['unchanged','Unchanged Records'],['invalid','Invalid Records'],['warnings','Warning Count']].map(([k,label])=>`<div><b>${p.summary[k]}</b><span>${label}</span></div>`).join('')}</div><p class="sq-note">${p.summary.retained} existing quotations absent from this file will be retained. Review warnings before confirming. All invalid rows must be corrected.</p>${p.errors.length?`<details open><summary>Errors (${p.errors.length})</summary>${p.errors.map(e=>`<p class="sq-error">Row ${e.row}: ${esc(e.message)}</p>`).join('')}</details>`:''}${p.warnings.length?`<details><summary>Warnings (${p.warnings.length})</summary>${p.warnings.map(w=>`<p>Row ${w.row}: ${esc(w.quotation_no)} · ${esc(w.message)}</p>`).join('')}</details>`:''}<div class="sq-table-wrap"><table class="sq-table"><thead><tr><th>Row</th><th>Quotation No</th><th>Action</th><th>Changes (before → after)</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.row}</td><td>${esc(r.record.quotation_no)}</td><td>${r.action}</td><td>${r.action==='new'?esc(r.record.customer)+' · '+esc(r.record.rfx_type)+' · '+esc(r.record.status):r.changed.map(f=>`${labels[fields.indexOf(f)]}: ${esc(r.before[f]??'—')} → ${esc(r.record[f]??'—')}`).join('<br>')||'No changes'}</td></tr>`).join('')}</tbody></table></div><div class="sq-row"><span class="sq-note">${p.rows.length?previewPage*50+1:0}–${Math.min(p.rows.length,(previewPage+1)*50)} of ${p.rows.length} valid records</span><div><button id="sq-preview-prev" type="button" class="ten-act-btn" ${previewPage===0?'disabled':''}>Previous</button> <button id="sq-preview-next" type="button" class="ten-act-btn" ${(previewPage+1)*50>=p.rows.length?'disabled':''}>Next</button></div></div>`;$('preview-prev').onclick=()=>{previewPage--;previewRender();};$('preview-next').onclick=()=>{previewPage++;previewRender();};lock();}
 async function upload(file,reference=false){if(busy||!canEdit())return;const own=++requestGeneration,email=identity,dataset=uploadView,entity=$('upload-entity').value;if(!entity)return status('Choose an entity first.',true,'import-message');await clearPreview();if(own!==requestGeneration)return;if(!reference&&(!file||!file.name.toLowerCase().endsWith('.xlsx')||file.size>10*1024*1024)){status('Choose one .xlsx file up to 10 MB.',true,'import-message');return;}
 busy=true;lock();status('Validating workbook and comparing database records…',false,'import-message');try{const data=await api((reference?'/reference-preview':'/preview')+'?view='+encodeURIComponent(dataset)+'&entity='+encodeURIComponent(entity),{method:'POST',...(!reference?{headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:await file.arrayBuffer()}: {})});if(own!==requestGeneration||email!==identity)return;if(dataset==='sourcing'&&data.view!=='sourcing')throw Error('The server did not return a sourcing preview. Refresh the page and try again.');preview=data;previewPage=0;previewRender();status(data.errors.length?'Resolve the displayed errors before importing.':'Preview ready. Review changes and warnings, then confirm to save.',!!data.errors.length,'import-message');}catch(e){status(e.message,true,'import-message');}finally{busy=false;lock();}}
 for(const dataset of ['sourcing','submission'])$('upload-'+dataset).onclick=async()=>{if(busy||!canEdit())return;await clearPreview();uploadView=dataset;$('upload-entity').value=m.entities.includes($('entity').value)?$('entity').value:'';lock();$('file').value='';$('reference').hidden=dataset==='sourcing';$('import-title').textContent=dataset==='sourcing'?'Sourcing upload':'Submission upload';$('upload-view').textContent='Dataset: '+m.viewOf(dataset).label+'.'+(dataset==='sourcing'?' Choose the RFx Sourcing export. Completed Date is optional.':'');status('',false,'import-message');$('import-dialog').showModal();};$('file').onchange=()=>upload($('file').files[0]);$('reference').onclick=()=>upload(null,true);
$('upload-entity').onchange=()=>{requestGeneration++;$('file').value='';status('',false,'import-message');clearPreview();};
for(const event of ['dragenter','dragover'])$('drop').addEventListener(event,e=>{e.preventDefault();$('drop').classList.add('sq-drag');});for(const event of ['dragleave','drop'])$('drop').addEventListener(event,e=>{e.preventDefault();$('drop').classList.remove('sq-drag');});$('drop').addEventListener('drop',e=>{if(e.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true,'import-message');return;}upload(e.dataTransfer.files[0]);});
$('cancel').onclick=async()=>{if(busy)return;await clearPreview();$('import-dialog').close();};$('import-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();else clearPreview();});
$('confirm').onclick=async()=>{if(busy||!preview?.token||!canEdit())return;busy=true;lock();try{const data=await api('/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:preview.token,entity:$('upload-entity').value,view:preview.view||view,confirm:true})});preview=null;$('preview').innerHTML='';$('import-dialog').close();$('entity').value=data.entity;page=0;comparisonPage=0;picSelection=null;if(await load(true))status(`Import completed · ${m.entityLabel(data)}: ${data.summary.new} new, ${data.summary.updated} updated, ${data.summary.unchanged} unchanged. ${data.summary.retained} missing quotations retained.`);}catch(e){status(e.message,true,'import-message');}finally{busy=false;lock();}};
async function download(ext){const button=$(ext==='xlsx'?'excel':'pdf');button.disabled=true;try{const q=new URLSearchParams(Object.entries(filters()).filter(([,v])=>v));const response=await fetch('/api/sourcing-quotation/export.'+ext+'?'+q,{headers:{'X-User-Email':window.__LENOG_USER__?.email||''}});if(!response.ok){const d=await response.json();throw Error(d.error||'Export failed.');}const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download='LENOG-RFx-'+view+'-'+now+'.'+ext;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){status(e.message,true);}finally{lock();}}
$('excel').onclick=()=>download('xlsx');$('pdf').onclick=()=>download('pdf');
RENDERERS['sourcing-quotation-performance']=load;
window.addEventListener('focus',()=>{if(document.getElementById('v-sourcing-quotation-performance').classList.contains('active'))load();});
options();render();
})();
