(function(){
 'use strict';
 const root=document.getElementById('reports-app');if(!root)return;
 // Keep Reports in the main content area even when legacy visit drawer markup is unbalanced.
 document.querySelector('.ca').appendChild(root.closest('.view'));
 const el=id=>document.getElementById('rep-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>v==null?'Unavailable':'RM '+v.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}),num=v=>v==null?'—':v.toLocaleString('en-MY',{maximumFractionDigits:2}),pct=v=>v==null?'—':num(v)+'%';
 const type=t=>t==='monthly'?'Monthly Report':'Biweekly Report',entity=e=>e==='all'?'All Entities':e.toUpperCase(),when=d=>d?new Date(d).toLocaleString('en-MY',{dateStyle:'medium',timeStyle:'short'}):'—';
 const legacyMessage='Biweekly breakdown unavailable for some historical records because exact transaction dates were not recorded. Please use Monthly Report for the complete historical total.';
 const remarks=[['highlights','Key Highlights'],['concerns','Issues / Concerns'],['opportunities','Opportunities'],['actions','Action Items']];
 const allowed=cap=>!!window.lenogCanEdit?.('admin')||(cap==='view'?!!window.lenogCanView?.('reports'):!!window.lenogCanView?.('reports')&&!!window.lenogCanEdit?.('reports_'+cap));
 const button=(action,label,extra='')=>`<button type="button" class="ten-act-btn" data-rep-action="${action}" ${extra}>${label}</button>`;
 let availabilityData=null,availabilityError='',availabilityVersion=0;
 let current=null,history=[],tab='generator',editing=false,busy=false,chart=null,sectionCharts=[];
 const sectionNames={trading:'Trading Performance',tender:'Tender Performance',supplierPO:'Supplier PO Performance'};
 const selectedSections=()=>[...root.querySelectorAll('[name=report-section]:checked')].map(e=>e.value);
 const sectionKeys=s=>s.selectedSections||['trading'];
 const sectionBadges=s=>sectionKeys(s).map(key=>`<span class="rep-status">${esc(sectionNames[key])}</span>`).join(' ');
 async function api(path,method='GET',body){const r=await fetch('/api/reports'+path,{method,headers:{'X-User-Email':window.__LENOG_USER__?.email||'','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load report');return d;}
 function message(text,error=false){el('message').textContent=text;el('message').className=error?'rep-error':'rep-note';}
 function panel(title,body){return `<section class="panel"><div class="ph2"><span class="pt2">${title}</span></div><div class="rep-body">${body}</div></section>`;}
 function table(headers,rows){return `<div class="rep-table"><table class="dt"><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${headers.length}">No records in this reporting period.</td></tr>`}</tbody></table></div>`;}
 function badge(e){return e==='all'?esc(entity(e)):pill(e);}
 function mount(){
 const month=TradingPerformance.businessDate(new Date().toISOString()).slice(0,7);
 root.innerHTML=`<div class="rep-tabs" role="tablist" aria-label="Reports"><button class="ten-act-btn" role="tab" id="rep-tab-generator" aria-controls="rep-generator" aria-selected="true" data-rep-action="generator">Report Generator</button><button class="ten-act-btn" role="tab" id="rep-tab-history" aria-controls="rep-history" aria-selected="false" data-rep-action="history">Report History</button></div><p id="rep-message" role="status" aria-live="polite"></p>
 <div id="rep-generator" role="tabpanel" aria-labelledby="rep-tab-generator">${panel('Report Generator',`<p class="rep-desc">Generate biweekly or monthly commercial reports from the selected analytics sections.</p><form id="rep-form"><div class="rep-controls"><label>Report Type<select id="rep-type"><option value="biweekly">Biweekly Report</option><option value="monthly">Monthly Report</option></select></label><label>Entity<select id="rep-entity"><option value="all">All Entities</option><option value="lsb">LSB</option><option value="lsk">LSK</option><option value="sp">SP</option></select></label><label>Reporting Month &amp; Year<input type="month" id="rep-month" value="${month}" min="1900-01" max="9998-12" aria-describedby="rep-month-availability" required><span id="rep-month-availability" class="rep-availability-status" role="status" aria-live="polite">Select a reporting month to check availability.</span></label><label id="rep-half-label">Reporting Period<select id="rep-half"><option value="1">1st–15th</option><option value="2">16th–end of month</option></select></label></div><fieldset class="rep-section-options"><legend>Include in Report</legend>${Object.entries(sectionNames).map(([key,label])=>`<label><input type="checkbox" name="report-section" value="${key}" checked> ${label}</label>`).join('')}</fieldset><p id="rep-period-guidance" class="rep-note rep-availability-guidance" role="status" hidden></p><details id="rep-available-data" class="rep-availability"><summary>Available Trading Data</summary><div id="rep-available-months" class="rep-note">Open Reports to check available months.</div></details><button class="ten-act-btn primary" id="rep-generate" type="submit" ${allowed('generate')?'':'disabled'}>Generate Report</button>${allowed('generate')?'':'<p class="rep-note">Generate Reports permission is required to create previews. Saved reports are available in Report History.</p>'}</form>`)}<div id="rep-preview"></div></div>
 <div id="rep-history" role="tabpanel" aria-labelledby="rep-tab-history" hidden>${panel('Report History',`<div class="rep-controls"><label>Report Type<select id="rep-history-type"><option value="all">All</option><option value="biweekly">Biweekly</option><option value="monthly">Monthly</option></select></label><label>Status<select id="rep-history-status"><option value="all">All</option><option>Draft</option><option>Final</option></select></label><label>Entity<select id="rep-history-entity"><option value="all">All Entities</option><option value="consolidated">Consolidated only</option><option value="lsb">LSB</option><option value="lsk">LSK</option><option value="sp">SP</option></select></label><label>Year<select id="rep-history-year"><option value="all">All Years</option></select></label></div><div id="rep-history-table"></div>`)}</div>
 <dialog id="rep-confirm"><h3>Finalize this report?</h3><p>Once finalized, the report will be locked as a historical snapshot and will no longer update automatically when analytics data changes.</p><div class="rep-actions">${button('confirm-finalize','Finalize Report')}${button('cancel-finalize','Cancel')}</div></dialog>`;
 el('type').onchange=()=>{el('half-label').hidden=el('type').value==='monthly';renderAvailability();};
 el('month').oninput=el('month').onchange=renderAvailability;el('half').onchange=renderAvailability;el('entity').onchange=loadAvailability;
 el('form').onsubmit=e=>{e.preventDefault();run(async()=>{if(!discardEdits())return;const sections=selectedSections();if(!sections.length)throw Error('Select at least one section in Include in Report.');const [year,month]=el('month').value.split('-').map(Number);current=await api('/preview','POST',{type:el('type').value,year,month,half:+el('half').value,entity:el('entity').value,sections});editing=false;renderPreview();message('Report preview generated. Nothing has been saved.');});};
 root.querySelectorAll('[name=report-section]').forEach(box=>box.onchange=renderAvailability);
 for(const key of ['type','status','entity','year'])el('history-'+key).onchange=renderHistory;
 }
 function renderAvailability(){
 const status=el('month-availability'),guidance=el('period-guidance'),list=el('available-months');
 const tradingSelected=selectedSections().includes('trading');status.hidden=!tradingSelected;el('available-data').hidden=!tradingSelected;
 guidance.hidden=true;guidance.textContent='';if(!tradingSelected)return;status.classList.remove('available','empty');
 if(availabilityError){status.textContent='Trading data availability could not be checked.';list.textContent='Availability is temporarily unavailable. You can still select any period and generate a report.';return;}
 if(!availabilityData||availabilityData.entity!==el('entity').value){status.textContent='Checking Trading Performance data…';list.textContent='Checking available months…';return;}
 const [year,month]=el('month').value.split('-').map(Number),selected=availabilityData.months.find(m=>m.year===year&&m.month===month);
 status.textContent=selected?'Trading data available for this month':'No Trading Performance data found for this month';status.classList.add(selected?'available':'empty');
 const years=[...new Set(availabilityData.months.map(m=>m.year))];
 list.innerHTML='<p>Months containing Trading Performance records for '+esc(entity(availabilityData.entity))+'. Empty months remain selectable.</p>'+(years.length?years.map(y=>'<div class="rep-availability-year"><strong>'+y+'</strong><ul>'+availabilityData.months.filter(m=>m.year===y).map(m=>'<li><span>'+esc(m.label.replace(' '+y,''))+'</span>'+(m.monthOnlyCount===m.recordCount?' <span class="rep-status">Monthly only</span>':m.monthOnlyCount?' <span class="rep-availability-detail">Includes monthly-only historical records</span>':'')+'</li>').join('')+'</ul></div>').join(''):'<p>No Trading Performance records are available for this entity.</p>');
 if(el('type').value==='biweekly'&&selected){
   const messages=[];if(selected.monthOnlyCount)messages.push(legacyMessage);
   const half=Number(el('half').value),currentPeriod=selected.periods.find(p=>p.half===half),other=selected.periods.find(p=>p.half!==half&&p.recordCount>0);
   if(!currentPeriod?.recordCount&&other)messages.push('Trading Performance data exists for '+other.label+'.');
   guidance.textContent=messages.join(' ');guidance.hidden=!messages.length;
 }
 }
 async function loadAvailability(){
 if(!allowed('view'))return;const version=++availabilityVersion,selectedEntity=el('entity').value;availabilityData=null;availabilityError='';renderAvailability();
 try{const result=await api('/availability?entity='+encodeURIComponent(selectedEntity));if(version!==availabilityVersion)return;availabilityData=result;renderAvailability();}
 catch(error){if(version!==availabilityVersion)return;availabilityError=error.message;renderAvailability();}
 }
 function emptyReport(s){
 if(!s.empty)return '';
 const other=s.period.type==='biweekly'?s.monthAvailability?.periods.find(p=>p.half!==s.period.half&&p.recordCount>0):null;
 return panel('No reporting data available for the selected period.','<p class="rep-summary">No Trading Performance records were found for '+esc(s.period.label)+' for '+esc(entity(s.period.entity))+'.</p><p class="rep-note">Try another reporting period or entity.</p>'+(other?'<p class="rep-note">Trading Performance data exists for '+esc(other.label)+'.</p>':''));
 }
 function discardEdits(){return !editing||window.confirm('Discard the unsaved Management Remarks edits?');}
 function renderPreview(){
 sectionCharts.forEach(c=>c.destroy());sectionCharts=[];
 if(!current||!current.snapshot.sections||current.snapshot.schemaVersion<3){renderLegacyPreview();return;}
 if(chart){chart.destroy();chart=null;}
 const r=current,s=r.snapshot,final=r.status==='Final',draft=r.status==='Draft',actions=[];
 if(!final&&allowed('manage'))actions.push(button(editing?'save-remarks':'edit-remarks',editing?'Save Remarks':'Edit Remarks'));
 if(editing)actions.push(button('cancel-remarks','Cancel'));
 if(r.status==='Unsaved'&&allowed('manage'))actions.push(button('save','Save as Draft',editing?'disabled':''));
 if(draft&&allowed('manage'))actions.push(button('refresh','Refresh Data',editing?'disabled':''));
 if(draft&&allowed('finalize'))actions.push(button('finalize','Finalize Report',editing?'disabled':''));
 actions.push(button('pdf','Export PDF',editing?'disabled':''),button('xlsx','Export Excel',editing?'disabled':''));
 const value=v=>v==null?'Unavailable':typeof v==='number'?num(v):esc(v);
 const sectionHtml=sectionKeys(s).map(key=>{
  const data=s.sections[key];
  const title=`<header class="rep-section-header"><h2>${esc(data.sourceLabel)}</h2><p class="rep-note">${esc(s.period.label)} · ${esc(entity(s.period.entity))}${data.subtitle?'<br>'+esc(data.subtitle):''}</p></header>`;
  const empty=key==='trading'&&!data.unavailable?emptyReport(data):data.empty?panel(data.unavailable?'Section unavailable':'No reporting data available for the selected period.',`<p class="rep-summary">${esc(data.message)}</p>`):'';
  const kpis=(!data.empty||key==='trading')&&data.kpiCards?.length?`<div class="rep-kpis">${data.kpiCards.map(c=>`<div class="t-kc"><div class="t-kl">${esc(c.label)}</div><div class="t-kv">${c.value==null?'Unavailable':c.format==='money'?money(c.value):c.format==='percent'?pct(c.value):num(c.value)}</div></div>`).join('')}</div>`:'';
  const charts=data.empty?'':`<div class="rep-visuals">${data.charts.map((c,i)=>panel(esc(c.title),`<div class="rep-chart"><canvas id="rep-chart-${key}-${i}" aria-label="${esc(c.title)}" role="img"></canvas></div>`)).join('')}</div>`;
  const tables=(data.empty&&key!=='trading'?[]:data.tables||[]).map(t=>panel(esc(t.title),(t.title==='Period Comparison'?`<p class="rep-note">Current: ${esc(s.period.label)} · Previous: ${esc(data.previousPeriod.label)}. Variance % is unavailable when the previous value is zero.</p>`:'')+table(t.headers.map(esc),t.rows.map(row=>row.map(value))))).join('');
  const legacy=key==='trading'&&s.period.type==='biweekly'&&data.monthOnlyCount?panel('Historical date availability',`<p class="rep-note">${legacyMessage}</p>`):'';
  return `<section class="rep-analytics-section" data-report-section="${key}">${title}${empty}${legacy}${kpis}${charts}${tables}${data.notes?.length?panel('Data Notes',data.notes.map(n=>`<p class="rep-note">${esc(n)}</p>`).join('')):''}</section>`;
 }).join('');
 el('preview').innerHTML=panel('Report Preview',`<h2>Commercial Performance Report</h2><div class="rep-included">${sectionBadges(s)}</div><div class="rep-meta"><div><strong>Report Type</strong>${type(s.period.type)}</div><div><strong>Reporting Period</strong>${esc(s.period.label)}</div><div><strong>Entity</strong>${badge(s.period.entity)}</div><div><strong>Report Status</strong><span id="rep-status" class="rep-status">${r.status}</span></div></div><div class="rep-actions">${actions.join('')}</div><p class="rep-note">Last synced: ${esc(when(r.syncedAt))}${r.id?'<br>Report ID: '+esc(r.id):''}${final?'<br>Finalized by '+esc(r.finalizedBy)+' · '+esc(when(r.finalizedAt)):''}</p><p class="rep-note">${final?'This Final report is locked. All views and exports use its stored snapshot.':draft?'Draft data changes only when you click Refresh Data.':'Unsaved preview · save a draft to reopen this report later.'}</p>`)+panel('Executive Summary',`<p class="rep-summary">${esc(s.summary)}</p>`)+sectionHtml+panel('Management Remarks',`<div class="rep-remarks">${remarks.map(([key,label])=>`<div><label for="rep-remarks-${key}">${label}</label>${editing?`<textarea id="rep-remarks-${key}" maxlength="20000">${esc(r.remarks[key])}</textarea>`:`<p>${esc(r.remarks[key]||'—')}</p>`}</div>`).join('')}</div>`);
 if(window.Chart)for(const key of sectionKeys(s)){const data=s.sections[key];if(data.empty)continue;data.charts.forEach((c,i)=>sectionCharts.push(new Chart(document.getElementById(`rep-chart-${key}-${i}`),{type:'bar',data:{labels:c.labels,datasets:c.datasets.map((d,j)=>({label:d.label,data:d.values,backgroundColor:['#03B08C','#03715A','#6DC6B0'][j%3],borderRadius:4}))},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true,ticks:{precision:key==='trading'?2:0},grid:{color:'#e6f5f1'}},x:{grid:{display:false}}}}})));}
 }
 function renderLegacyPreview(){
 if(chart){chart.destroy();chart=null;}if(!current){el('preview').innerHTML='';return;}
 const r=current,s=r.snapshot,k=s.kpis,isDraft=r.status==='Draft',final=r.status==='Final';
 const actions=[];
 if(!final&&allowed('manage'))actions.push(button(editing?'save-remarks':'edit-remarks',editing?'Save Remarks':'Edit Remarks'));
 if(editing)actions.push(button('cancel-remarks','Cancel'));
 if(r.status==='Unsaved'&&allowed('manage'))actions.push(button('save','Save as Draft',editing?'disabled':''));
 if(isDraft&&allowed('manage'))actions.push(button('refresh','Refresh Data',editing?'disabled':''));
 if(isDraft&&allowed('finalize'))actions.push(button('finalize','Finalize Report',editing?'disabled':''));
 actions.push(button('pdf','Export PDF',editing?'disabled':''),button('xlsx','Export Excel',editing?'disabled':''));
 const eRows=s.entities.map(e=>[badge(e.entity),money(e.value),num(e.count),money(e.grossMargin),pct(e.marginPct),pct(e.contribution)]);eRows.push(['<b>Total</b>',money(k.value),num(k.count),money(k.grossMargin),pct(k.marginPct),pct(k.value?100:0)]);
 const marginNote=s.kpis.marginCoverage?`<p class="rep-note">Estimated Margin (Provisional): ${num(k.marginCoverage.groups)} eligible PO groups · eligible sales ${money(k.marginCoverage.sales)}. Margin % uses eligible margin sales; this coverage differs from the trading quote register.</p>`:'';
 const metrics={value:['PO Value',money],count:['No. of POs (won quote records)',num],grossMargin:['Gross Margin',money],marginPct:['Margin %',pct]};
 const comparison=s.comparison.map(c=>{const [label,fmt]=metrics[c.metric],sign=c.variance>0?'↑ +':c.variance<0?'↓ ':'';return [label,fmt(c.current),fmt(c.previous),`<span class="rep-variance">${sign}${c.variance==null?'—':fmt(c.variance)}</span>`,`<span class="rep-variance">${c.variancePct>0?'+':''}${pct(c.variancePct)}</span>`];});
 el('preview').innerHTML=panel('Report Preview',`<h2>Commercial Performance Report</h2><p class="rep-desc">Trading Performance</p><div class="rep-meta"><div><strong>Report Type</strong>${type(s.period.type)}</div><div><strong>Reporting Period</strong>${esc(s.period.label)}</div><div><strong>Entity</strong>${badge(s.period.entity)}</div><div><strong>Report Status</strong><span id="rep-status" class="rep-status">${r.status}</span></div></div><div class="rep-actions">${actions.join('')}</div><p class="rep-note">Last synced with Trading Performance: ${esc(when(r.syncedAt))}${final?'<br>Finalized by '+esc(r.finalizedBy)+' · '+esc(when(r.finalizedAt)):''}${r.id?'<br>Report ID: '+esc(r.id):''}</p><p class="rep-note">${final?'This Final report is locked. All views and exports use its stored snapshot.':isDraft?'Draft data changes only when you click Refresh Data.':'Unsaved preview · save a draft to reopen this report later.'}</p>`)+
 emptyReport(s)+(s.period.type==='biweekly'&&s.monthOnlyCount?panel('Historical date availability','<p class="rep-note">'+legacyMessage+'</p>'):'')+panel('Executive Summary',`<p class="rep-summary">${esc(s.summary)}</p>`)+
 `<div class="rep-kpis">${[['Total trading value',money(k.value)],['No. of POs¹',num(k.count)],['Average PO Value¹',money(k.average)],[s.schemaVersion>=2?'Estimated Gross Margin²':'Gross Margin',money(k.grossMargin)],[s.schemaVersion>=2?'Estimated Margin %²':'Margin %',k.marginPct==null?'Unavailable':pct(k.marginPct)]].map(([label,value])=>`<div class="t-kc"><div class="t-kl">${label}</div><div class="t-kv">${value}</div></div>`).join('')}</div>`+marginNote+
 panel('Entity Performance',table(['Entity','PO Value','No. of POs¹','Gross Margin','Margin %','Contribution %'],eRows))+
 panel('Period Comparison',`<p class="rep-note">Current Period: ${esc(s.period.label)}<br>Previous Period: ${esc(s.previousPeriod.label)}<br>Arrows indicate numerical change. A decrease is not automatically an improvement. Variance % is unavailable when the previous value is zero.</p>`+table(['Metric','Current Period','Previous Period','Variance','Variance %'],comparison))+
 panel('Trading Trend',`<div class="rep-chart"><canvas id="rep-chart" aria-label="Trading value across six reporting periods" role="img"></canvas></div>`+table(['Period','PO Value','No. of POs¹'],s.trend.map(t=>[esc(t.period.label),money(t.value),num(t.count)])))+
 panel('Top Customers by PO Value',table(['No.','Customer','PO Value','No. of POs¹','Contribution %'],s.customers.map(c=>[c.rank,esc(c.customer),money(c.value),num(c.count),pct(c.contribution)])))+
 panel('Management Remarks',`<div class="rep-remarks">${remarks.map(([key,label])=>`<div><label for="rep-remarks-${key}">${label}</label>${editing?`<textarea id="rep-remarks-${key}" maxlength="20000">${esc(r.remarks[key])}</textarea>`:`<p>${esc(r.remarks[key]||'—')}</p>`}</div>`).join('')}</div>`)+panel('Data Notes',s.notes.map(n=>`<p class="rep-note">${esc(n)}</p>`).join('')+'<p class="rep-note">¹ PO counts follow Trading Performance’s Deals won measure (won quote records); they are not deduplicated Customer PO references. ² Estimated Margin (Provisional) uses only eligible matched PO groups, with its own sales denominator.</p>');
 if(window.Chart)chart=new Chart(el('chart'),{type:'bar',data:{labels:s.trend.map(t=>t.period.label),datasets:[{label:'Total trading value (RM)',data:s.trend.map(t=>t.value),backgroundColor:'#03B08C',borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>money(c.raw)}}},scales:{y:{beginAtZero:true,ticks:{callback:v=>num(v)},grid:{color:'#e6f5f1'}},x:{grid:{display:false}}}}});
 }
 function readRemarks(){return Object.fromEntries(remarks.map(([key])=>[key,el('remarks-'+key).value]));}
 async function loadHistory(){const result=await api('');history=result.reports;const selected=el('history-year').value;el('history-year').innerHTML='<option value="all">All Years</option>'+[...new Set(history.map(r=>r.snapshot.period.year))].sort((a,b)=>b-a).map(y=>`<option>${y}</option>`).join('');el('history-year').value=[...el('history-year').options].some(o=>o.value===selected)?selected:'all';renderHistory();}
 function renderHistory(){
 const filter=key=>el('history-'+key).value;
 const rows=history.filter(r=>{const p=r.snapshot.period;return (filter('type')==='all'||p.type===filter('type'))&&(filter('status')==='all'||r.status===filter('status'))&&(filter('entity')==='all'||p.entity===(filter('entity')==='consolidated'?'all':filter('entity')))&&(filter('year')==='all'||String(p.year)===filter('year'));}).map(r=>{
 const id=`data-report-id="${r.id}"`,draft=r.status==='Draft',actions=[button('view','View',id)];if(draft&&allowed('manage'))actions.push(button('history-remarks','Edit Remarks',id),button('history-refresh','Refresh',id));if(draft&&allowed('finalize'))actions.push(button('history-finalize','Finalize',id));actions.push(button('history-pdf','Export PDF',id),button('history-xlsx','Export Excel',id));return [type(r.snapshot.period.type),esc(r.snapshot.period.label),badge(r.snapshot.period.entity),sectionBadges(r.snapshot),`<span class="rep-status">${r.status}</span>`,esc(r.createdByName||r.createdBy),esc(when(r.createdAt)),esc(when(r.updatedAt)),`<div class="rep-actions">${actions.join('')}</div>`];});
 el('history-table').innerHTML=table(['Report','Period','Entity','Sections','Status','Created By','Created Date','Last Updated','Actions'],rows);
 }
 async function changeTab(next){if(!discardEdits())return;editing=false;tab=next;el('generator').hidden=next!=='generator';el('history').hidden=next!=='history';for(const name of ['generator','history'])el('tab-'+name).setAttribute('aria-selected',String(next===name));if(next==='history')await loadHistory();else renderPreview();}
 async function open(id){if(!discardEdits())return false;current=await api('/'+id);editing=false;const p=current.snapshot.period;root.querySelectorAll('[name=report-section]').forEach(box=>box.checked=sectionKeys(current.snapshot).includes(box.value));el('type').value=p.type;el('entity').value=p.entity;el('month').value=p.year+'-'+String(p.month).padStart(2,'0');el('half').value=String(p.half||1);el('half-label').hidden=p.type==='monthly';await changeTab('generator');loadAvailability();return true;}
 async function download(format,report=current){const saved=!!report.id,path=saved?'/'+report.id+'/export/'+format:'/preview/export/'+format;
 const response=await fetch('/api/reports'+path,{method:saved?'GET':'POST',headers:{'X-User-Email':window.__LENOG_USER__?.email||'','Content-Type':'application/json'},body:saved?undefined:JSON.stringify({previewId:report.previewId,remarks:report.remarks})});if(!response.ok){const d=await response.json();throw Error(d.error||'Export failed');}const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1]||'LENOG_Report.'+format;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function run(task){if(busy)return;busy=true;root.setAttribute('aria-busy','true');try{message('');await task();}catch(e){message(e.message,true);}finally{busy=false;root.removeAttribute('aria-busy');}}
 root.addEventListener('click',e=>{const target=e.target.closest('[data-rep-action]');if(!target||target.disabled)return;const action=target.dataset.repAction,id=target.dataset.reportId;run(async()=>{
 if(action==='generator'||action==='history'){await changeTab(action);return;}
 if(action.startsWith('history-')||action==='view'){
   if(action==='history-pdf'||action==='history-xlsx'){await download(action.slice(8),await api('/'+id));return;}
   if(!await open(id))return;
   if(action==='history-remarks'){editing=true;renderPreview();return;}
   if(action==='history-refresh'){current=await api('/'+id+'/refresh','POST',{version:current.version});renderPreview();message('Draft refreshed. Management Remarks preserved.');return;}
   if(action==='history-finalize'){el('confirm').showModal();return;}return;
 }
 if(!current)return;
 if(action==='edit-remarks'){editing=true;renderPreview();}
 if(action==='cancel-remarks'){editing=false;renderPreview();}
 if(action==='save-remarks'){const values=readRemarks();if(current.id)current=await api('/'+current.id+'/remarks','PUT',{version:current.version,remarks:values});else current.remarks=values;editing=false;renderPreview();message(current.id?'Management Remarks saved.':'Remarks added to this unsaved preview.');}
 if(action==='save'){current=await api('','POST',{previewId:current.previewId,remarks:current.remarks});renderPreview();message('Draft saved. You can reopen it from Report History.');}
 if(action==='refresh'){current=await api('/'+current.id+'/refresh','POST',{version:current.version});renderPreview();message('Draft refreshed. Management Remarks preserved.');}
 if(action==='finalize')el('confirm').showModal();
 if(action==='cancel-finalize')el('confirm').close();
 if(action==='confirm-finalize'){current=await api('/'+current.id+'/finalize','POST',{version:current.version,confirm:true});el('confirm').close();renderPreview();message('Report finalized. The historical snapshot and remarks are locked.');}
 if(action==='pdf'||action==='xlsx')await download(action);
 });});
 window.addEventListener('beforeunload',event=>{if(editing){event.preventDefault();event.returnValue='';}});
 mount();SHARED.push('reports');TITLES.reports='Reports';
 // Reports have their own permission and never trigger live analytics merely by opening a saved report.
 const navItem=document.querySelector('[data-v="reports"]');if(!allowed('view')){if(navItem)navItem.style.display='none';}
 window.loadReports=function(){if(!allowed('view'))return;loadAvailability();};
})();
