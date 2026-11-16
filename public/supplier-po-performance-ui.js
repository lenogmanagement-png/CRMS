(function(){
  'use strict';
  const m=window.SupplierPOPerformance,el=id=>document.getElementById('spp-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const kpis=[['total','Total Supplier POs','Distinct PO numbers',''],['fully','Fully Delivered','Delivery complete','Fully Delivered'],['outstanding','Outstanding','Awaiting delivery','Outstanding'],['partial','Partially Delivered','Delivery in progress','Partially Delivered'],['overdue','Overdue POs','Open POs past Expected Date','Overdue']];
  const colors=['#03715a','#3d7da5','#d79a29','#a6b1b8'];
  const canEdit=()=>!!window.lenogCanEdit?.('supplier_po_performance'),canView=()=>!!window.lenogCanView?.('supplier_po_performance');
  let data=null,page=0,loadVersion=0,upload=null,busy=false,uploadVersion=0,waitingFile=null,entityChosen=false,selectedKpi=null;
  async function api(path='',options={}){const r=await fetch('/api/supplier-po-performance'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Supplier PO request failed ('+r.status+').');return d;}
  const post=(path,b)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
  const note=(s,error=false)=>{el('upload-status').textContent=s;el('upload-status').classList.toggle('spp-error',error);};
  function options(){const year=el('year').value,years=m.years(data?.records||[]);el('year').innerHTML='<option value="all">All Years</option>'+years.map(y=>'<option value="'+y+'">'+y+'</option>').join('');el('year').value=years.includes(year)?year:'all';for(const [key,label]of [['pic','All PICs'],['supplier','All suppliers'],['customer','All customers']]){const value=el(key).value,values=[...new Set((data?.records||[]).map(r=>r[key]))].sort((a,b)=>a.localeCompare(b));el(key).innerHTML='<option value="">'+label+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');el(key).value=values.includes(value)?value:'';}}
  function render(){
    const from=el('from').value,to=el('to').value,invalid=from&&to&&from>to;
    const f=Object.fromEntries(['year','entity','pic','supplier','customer','state','from','to','search'].map(k=>[k,el(k).value]));
    const rows=invalid?[]:m.filter(data?.records||[],f),s=m.summarize(rows);
    el('kpis').innerHTML=kpis.map(([key,label,sub])=>'<button type="button" class="panel spp-kpi'+(selectedKpi===key?' selected':'')+'" data-kpi="'+key+'" aria-pressed="'+(selectedKpi===key)+'" aria-controls="spp-records-panel"'+(!data?' disabled':'')+'><span>'+label+'</span><strong>'+(data?s[key].toLocaleString():'—')+'</strong><span>'+sub+'</span></button>').join('');
    const active=kpis.find(([key])=>key===selectedKpi),tableRows=active?.[3]?m.filter(rows,{state:active[3]}):rows;
    el('drilldown').hidden=!active;
    el('active-filter').textContent=active?'Active KPI filter: '+active[1]+' · '+tableRows.length.toLocaleString()+' records within current filters':'';
    if(data)el('quality').textContent=invalid?'Choose a PO Date end on or after the start.':s.total+' distinct POs in this selection · '+s.unknown+' with unknown delivery state · '+rows.filter(r=>r.ambiguous).length+' with conflicting observations · '+rows.filter(r=>r.needsReview).length+' require review. '+(data.missing?data.missing+' observations without a PO number are excluded. ':'')+rows.filter(r=>r.overdue==null).length+' with unknown overdue status. Overdue: Expected Date before '+data.asOf+' (UTC), and Outstanding or Partially Delivered. Missing or invalid dates and unknown delivery states show Unknown; PO Date filters exclude undated POs.';
    const values=[s.fully,s.outstanding,s.partial,s.unknown];let offset=0;
    const stops=values.map((n,i)=>{const start=offset;offset+=s.total?n/s.total*100:0;return colors[i]+' '+start+'% '+offset+'%';});
    el('donut').style.background=s.total?'conic-gradient('+stops.join(',')+')':'#edf1ef';el('donut-total').textContent=data?s.total.toLocaleString():'—';
    el('donut').setAttribute('aria-label','Delivery status: '+m.states.map((label,i)=>label+' '+values[i]).join(', '));
    el('legend').innerHTML=m.states.map((label,i)=>'<span><i style="background:'+colors[i]+'"></i>'+label+'<b>'+values[i]+'</b></span>').join('');
    const pics=[...new Set(rows.map(r=>r.pic))].map(pic=>({pic,rows:rows.filter(r=>r.pic===pic)})).sort((a,b)=>b.rows.length-a.rows.length||a.pic.localeCompare(b.pic)),max=Math.max(1,...pics.map(p=>p.rows.length));
    el('pic-chart').innerHTML=pics.length?pics.map(p=>{const v=m.summarize(p.rows),counts=[v.fully,v.outstanding,v.partial,v.unknown],label=p.pic+': '+p.rows.length+' POs; '+m.states.map((state,i)=>state+' '+counts[i]).join(', ')+'; '+(v.overdue+' overdue');return '<div class="spp-pic-row"><span>'+esc(p.pic)+'<br><small>'+(v.overdue+' overdue')+'</small></span><div class="spp-stack" role="img" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+counts.map((n,i)=>'<i style="width:'+(n/max*100)+'%;background:'+colors[i]+'"></i>').join('')+'</div><b>'+p.rows.length+'</b></div>';}).join(''):'<p class="spp-sub">No POs match the selected filters.</p>';
    page=Math.min(page,Math.max(0,Math.ceil(tableRows.length/50)-1));const visible=tableRows.slice(page*50,page*50+50);
    el('count').textContent='('+tableRows.length+')';
    el('records').innerHTML=visible.length?visible.map(r=>'<tr><td><b>'+esc(r.supplierPo)+'</b><br><span class="spp-sub">'+esc(r.entity.toUpperCase())+(r.ambiguous?' · '+r.observations+' observations':'')+'</span>'+(r.needsReview?'<br><span class="spp-badge">Review required</span><br><small>'+r.reviewFlags.map(f=>esc(f.message)).join('<br>')+'</small>':'')+'</td><td>'+esc(r.supplier)+'</td><td>'+esc(r.customer)+'</td><td>'+esc(r.pic)+'</td><td>'+esc(r.poDate||'')+'</td><td>'+esc(r.expectedDate||'Unverified / missing')+(r.expectedDate&&!r.expectedDateVerified?'<br><small>Unverified</small>':'')+'</td><td><span class="spp-badge '+(r.deliveryState==='Fully Delivered'?'fully':r.deliveryState==='Partially Delivered'?'partial':'')+'">'+esc(r.deliveryState)+'</span></td><td>'+(r.overdue?'<span class="spp-badge overdue">Yes</span>':r.overdue==null?'Unknown':'No')+'</td></tr>').join(''):'<tr><td colspan="8">'+(data?data.records.length?'No Supplier POs match the selected filters.':'Upload a Supplier PO Monitoring workbook to start tracking delivery performance.':'Data unavailable. Use Refresh data to retry.')+'</td></tr>';
    el('page-label').textContent=tableRows.length?(page*50+1)+'–'+(page*50+visible.length)+' of '+tableRows.length:'0 records';el('prev').disabled=page===0;el('next').disabled=(page+1)*50>=tableRows.length;
  }
  async function load(){if(!canView())return;const own=++loadVersion;try{const d=await api();if(own!==loadVersion)return;if(!entityChosen&&!el('upload-entity').value&&d.uploadEntity)el('upload-entity').value=d.uploadEntity;data=d;options();render();}catch(e){if(own!==loadVersion)return;data=null;render();el('quality').textContent=e.message;}}
  function lock(){el('file').disabled=busy||!canEdit();el('upload-entity').disabled=busy||!canEdit();el('review').querySelectorAll('input,select,button').forEach(c=>c.disabled=busy||!canEdit());}
  async function discard(){const token=upload?.token;upload=null;uploadVersion++;el('review').hidden=true;el('file').value='';if(token)await api('/preview/'+encodeURIComponent(token),{method:'DELETE'}).catch(()=>{});}
  const mapping=()=>Object.fromEntries([...el('mapping').querySelectorAll('select')].map(s=>[s.dataset.field,Number(s.value)]));
  const selectedValues=id=>Object.fromEntries([...el(id).querySelectorAll('select')].map(s=>[s.dataset.source,s.value]));
  function sourceValues(column){return column>=0?[...new Set(upload.rows.slice(Number(el('header').value)).filter(r=>r.some(v=>String(v).trim())).map(r=>String(r[column]??'')))]:[];}
  function meanings(id,values,choices,previous){
    el(id).innerHTML=values.map(v=>'<label>'+esc(v||'(blank)')+'<select class="reg-sel" data-source="'+esc(v)+'"><option value="">Choose meaning</option>'+choices.map(([key,label])=>'<option value="'+esc(key)+'"'+(Object.hasOwn(previous,v)&&previous[v]===key?' selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>').join('');
  }
  function statusMapping(previous=selectedValues('status-mapping')){
    const raw=sourceValues(mapping().deliveryState);for(const v of raw)if(!Object.hasOwn(previous,v)){const exact=m.states.find(s=>m.norm(s)===m.norm(v));if(exact)Object.defineProperty(previous,v,{value:exact,enumerable:true});}
    meanings('status-mapping',raw,m.states.map(s=>[s,s]),previous);
    el('status-mapping').querySelectorAll('label').forEach(label=>label.hidden=m.states.includes(previous[label.querySelector('select').dataset.source]));
  }
  function entityMapping(previous=selectedValues('entity-mapping')){
    const column=Number(el('entity-column').value),raw=sourceValues(column);for(const v of raw)if(!Object.hasOwn(previous,v)&&['LSB','LSK','SP'].includes(m.norm(v)))Object.defineProperty(previous,v,{value:m.norm(v).toLowerCase(),enumerable:true});
    meanings('entity-mapping',raw,[['lsb','LSB'],['lsk','LSK'],['sp','SP']],previous);
    el('entity-mapping').querySelectorAll('label').forEach(label=>label.hidden=['lsb','lsk','sp'].includes(previous[label.querySelector('select').dataset.source]));
    el('entity-column').closest('label').hidden=column>=0;
    el('entity-rules').hidden=el('import-entity').value!=='column'||column>=0&&raw.every(v=>['lsb','lsk','sp'].includes(previous[v]));
  }
  function columns(config={}){
    const header=Number(el('header').value),cols=upload.rows[header-1]||[];
    el('mapping').innerHTML=upload.fields.map(([label,key])=>'<label>'+esc(label)+'<select class="reg-sel" data-field="'+key+'"><option value="-1">Choose column</option>'+cols.map((name,i)=>'<option value="'+i+'"'+(config.mapping?.[key]===i?' selected':'')+'>'+(i+1)+': '+esc(name||'(blank)')+'</option>').join('')+'</select></label>').join('');
    el('entity-column').innerHTML='<option value="-1">Choose column</option>'+cols.map((name,i)=>'<option value="'+i+'"'+(config.entityColumn===i?' selected':'')+'>'+esc(name||'(blank)')+'</option>').join('');
    el('sample').innerHTML='<table class="spp-table"><thead><tr>'+cols.map(v=>'<th>'+esc(v)+'</th>').join('')+'</tr></thead><tbody>'+upload.rows.slice(header,header+3).map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
    statusMapping(config.statusMapping||{});entityMapping(config.entityMapping||{});
  }
  function showReview(d){
    upload=d;el('review-message').textContent=d.message;el('issues').textContent=(d.issues||[]).map(r=>'Row '+r.rowNumber+' ('+r.supplierPo+'): '+r.errors.join(' ')).join(' ')+(d.blocked>d.issues.length?' More rows need correction.':'');
    el('header').value=d.config.headerRow;el('date-format').value=d.config.dateFormat;el('import-entity').value=d.config.entityColumn!=null?'column':d.config.entity;
    columns(d.config);const q=d.clarifications||{columns:[],entity:!d.config.entity,dateFormat:!d.config.dateFormat,statuses:[],entityValues:[]};
    el('import-entity').closest('label').hidden=true;el('date-format').closest('label').hidden=!q.dateFormat;
    if(q.entity){note('Choose LSB, LSK or SP beside the upload box to continue.');el('upload-entity').focus();}
    el('mapping').querySelectorAll('label').forEach(label=>label.hidden=!q.columns.includes(label.querySelector('select').dataset.field));
    el('header').closest('label').hidden=true;el('column-details').open=q.columns.length>0;
    el('save-rules').hidden=!(q.columns.length||q.entity||q.dateFormat||q.statuses.length||q.entityValues.length);
    el('review').hidden=false;note('Clarification needed. Nothing has been imported.');
  }
  async function finish(d){
    loadVersion++;data=d;if(d.uploadEntity)el('upload-entity').value=d.uploadEntity;entityChosen=false;options();render();await discard();
    note(d.outcome==='duplicate'?'Already imported. No records changed.':d.outcome==='unchanged'?'No changes found. Dashboard is up to date.':'Imported '+d.summary.added+' new POs and '+d.summary.updated+' updates. Dashboard refreshed.');
    el('import-issues').textContent=(d.summary.flagged?d.summary.flagged+' imported POs require review. ':'')+(d.rejectedRows||[]).map(r=>'Row '+r.rowNumber+' ('+r.supplierPo+') was not imported: '+r.errors.join(' ')).join(' ');
    window.dispatchEvent(new CustomEvent('crm-po-monitoring-imported'));
  }
  async function read(file){
    if(!file||busy||!canEdit())return;
    if(!el('upload-entity').value){waitingFile=file;note('Choose LSB, LSK or SP beside the upload box to import this workbook.');el('upload-entity').focus();return;}
    waitingFile=null;busy=true;lock();
    try{
      await discard();if(!/\.xlsx$/i.test(file.name)||file.size>10*1024*1024)throw new Error('Select one .xlsx workbook of at most 10 MB.');
      el('import-issues').textContent='';note('Checking '+file.name+' and applying saved workbook rules…');const own=uploadVersion;
      const d=await api('/upload',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name),'X-Monitoring-Entity':el('upload-entity').value,'X-Monitoring-Entity-Explicit':String(entityChosen)},body:file});
      if(own!==uploadVersion)return;if(d.outcome==='review')showReview(d);else await finish(d);
    }catch(e){note(e.message,true);}finally{busy=false;lock();}
  }
  async function saveRules(){
    if(busy||!upload||!canEdit())return;busy=true;lock();note('Validating workbook and saving rules…');
    try{
      const column=el('import-entity').value==='column';
      const d=await post('/review',{token:upload.token,confirmFormat:true,config:{expectedDatesVerified:upload.config.expectedDatesVerified,entity:column?null:el('upload-entity').value,entityColumn:column?Number(el('entity-column').value):null,entityMapping:column?selectedValues('entity-mapping'):null,headerRow:Number(el('header').value),dateFormat:el('date-format').value,mapping:mapping(),statusMapping:selectedValues('status-mapping')}});
      if(d.outcome==='review')showReview(d);else await finish(d);
    }catch(e){note(e.message,true);}finally{busy=false;lock();}
  }
  ['year','entity','pic','supplier','customer','state','from','to'].forEach(id=>el(id).addEventListener('change',()=>{page=0;render();}));el('search').addEventListener('input',()=>{page=0;render();});el('reset').addEventListener('click',()=>{for(const id of ['pic','supplier','customer','state','from','to','search'])el(id).value='';el('year').value='all';el('entity').value='all';selectedKpi=null;page=0;render();});
  el('kpis').addEventListener('click',event=>{
    const button=event.target.closest('button[data-kpi]');if(!button||button.disabled)return;
    selectedKpi=button.dataset.kpi;page=0;render();
    el('kpis').querySelector('[data-kpi="'+selectedKpi+'"]').focus({preventScroll:true});
    el('records-panel').querySelector('.spp-table-wrap').scrollTop=0;
    el('records-panel').scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  });
  el('clear-drilldown').addEventListener('click',()=>{selectedKpi=null;page=0;render();el('records-panel').querySelector('.spp-table-wrap').scrollTop=0;});
  el('prev').addEventListener('click',()=>{page--;render();});el('next').addEventListener('click',()=>{page++;render();});el('refresh').addEventListener('click',load);
  el('file').addEventListener('change',e=>read(e.target.files[0]));el('drop').addEventListener('dragover',e=>{e.preventDefault();if(canEdit()&&!busy)el('drop').classList.add('drag');});el('drop').addEventListener('dragleave',()=>el('drop').classList.remove('drag'));el('drop').addEventListener('drop',e=>{e.preventDefault();el('drop').classList.remove('drag');if(e.dataTransfer.files.length!==1){note('Drop one workbook at a time.',true);return;}read(e.dataTransfer.files[0]);});
  el('header').addEventListener('change',()=>columns());el('mapping').addEventListener('change',e=>{if(e.target.dataset.field==='deliveryState')statusMapping({});});
  el('upload-entity').addEventListener('change',()=>{entityChosen=true;if(waitingFile&&el('upload-entity').value)read(waitingFile);else if(upload?.clarifications.entity&&el('upload-entity').value){el('import-entity').value=el('upload-entity').value;if(!upload.clarifications.columns.length&&!upload.clarifications.dateFormat&&!upload.clarifications.statuses.length&&!upload.clarifications.entityValues.length)saveRules();}});
  el('import-entity').addEventListener('change',()=>entityMapping());el('entity-column').addEventListener('change',()=>entityMapping({}));
  el('save-rules').addEventListener('click',saveRules);el('cancel').addEventListener('click',async()=>{if(busy)return;busy=true;lock();try{await discard();note('Upload cancelled. Nothing has been imported.');}finally{busy=false;lock();}});
  el('upload').hidden=!canEdit();lock();render();
  TITLES['supplier-po-performance']='Supplier PO Performance';SHARED.push('supplier-po-performance');RENDERERS['supplier-po-performance']=load;
  window.addEventListener('crm-po-monitoring-imported',load);window.addEventListener('focus',()=>{if(document.getElementById('v-supplier-po-performance').classList.contains('active'))load();});
})();
