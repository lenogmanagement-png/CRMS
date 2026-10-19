(function(){
  'use strict';
  const m=window.SupplierPOPerformance,el=id=>document.getElementById('spp-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const colors=['#03715a','#3d7da5','#d79a29','#a6b1b8'];
  const canEdit=()=>!!window.lenogCanEdit?.('tenders'),canView=()=>!!window.lenogCanView?.('tenders');
  let data=null,page=0,loadVersion=0,upload=null,preview=null,busy=false,uploadVersion=0;
  async function api(path='',options={}){const r=await fetch('/api/supplier-po-performance'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Supplier PO request failed ('+r.status+').');return d;}
  const post=(path,b)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
  const note=(s,error=false)=>{el('upload-status').textContent=s;el('upload-status').classList.toggle('spp-error',error);};
  function options(){for(const [key,label]of [['pic','All PICs'],['supplier','All suppliers'],['customer','All customers']]){const value=el(key).value,values=[...new Set((data?.records||[]).map(r=>r[key]))].sort((a,b)=>a.localeCompare(b));el(key).innerHTML='<option value="">'+label+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');el(key).value=values.includes(value)?value:'';}}
  function render(){
    const from=el('from').value,to=el('to').value,invalid=from&&to&&from>to;
    const f=Object.fromEntries(['entity','pic','supplier','customer','state','from','to','search'].map(k=>[k,el(k).value]));
    const rows=invalid?[]:m.filter(data?.records||[],f),s=m.summarize(rows);
    el('kpis').innerHTML=[['Total Supplier POs',s.total,'Distinct PO numbers'],['Fully Delivered',s.fully,'Delivery complete'],['Outstanding',s.outstanding,'Awaiting delivery'],['Partially Delivered',s.partial,'Delivery in progress'],['Overdue POs',s.overdue,'Subset of open POs']].map(([label,n,sub])=>'<div class="panel spp-kpi"><span>'+label+'</span><strong>'+(data?n.toLocaleString():'—')+'</strong><span>'+sub+'</span></div>').join('');
    if(data)el('quality').textContent=invalid?'Choose a PO Date end on or after the start.':s.total+' distinct POs in this selection · '+s.unknown+' with unknown delivery state · '+rows.filter(r=>r.ambiguous).length+' with conflicting observations. '+(data.missing?data.missing+' observations without a PO number are excluded. ':'')+'Overdue: verified expected date before '+data.asOf+' (UTC), and Outstanding or Partially Delivered. Missing dates cannot establish overdue; PO Date filters exclude undated POs.';
    const values=[s.fully,s.outstanding,s.partial,s.unknown];let offset=0;
    const stops=values.map((n,i)=>{const start=offset;offset+=s.total?n/s.total*100:0;return colors[i]+' '+start+'% '+offset+'%';});
    el('donut').style.background=s.total?'conic-gradient('+stops.join(',')+')':'#edf1ef';el('donut-total').textContent=data?s.total.toLocaleString():'—';
    el('donut').setAttribute('aria-label','Delivery status: '+m.states.map((label,i)=>label+' '+values[i]).join(', '));
    el('legend').innerHTML=m.states.map((label,i)=>'<span><i style="background:'+colors[i]+'"></i>'+label+'<b>'+values[i]+'</b></span>').join('');
    const pics=[...new Set(rows.map(r=>r.pic))].map(pic=>({pic,rows:rows.filter(r=>r.pic===pic)})).sort((a,b)=>b.rows.length-a.rows.length||a.pic.localeCompare(b.pic)),max=Math.max(1,...pics.map(p=>p.rows.length));
    el('pic-chart').innerHTML=pics.length?pics.map(p=>{const v=m.summarize(p.rows),counts=[v.fully,v.outstanding,v.partial,v.unknown],label=p.pic+': '+p.rows.length+' POs; '+m.states.map((state,i)=>state+' '+counts[i]).join(', ')+'; '+v.overdue+' overdue';return '<div class="spp-pic-row"><span>'+esc(p.pic)+'<br><small>'+v.overdue+' overdue</small></span><div class="spp-stack" role="img" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+counts.map((n,i)=>'<i style="width:'+(n/max*100)+'%;background:'+colors[i]+'"></i>').join('')+'</div><b>'+p.rows.length+'</b></div>';}).join(''):'<p class="spp-sub">No POs match the selected filters.</p>';
    page=Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1));const visible=rows.slice(page*50,page*50+50);
    el('count').textContent='('+rows.length+')';
    el('records').innerHTML=visible.length?visible.map(r=>'<tr><td><b>'+esc(r.supplierPo)+'</b><br><span class="spp-sub">'+esc(r.entity.toUpperCase())+(r.ambiguous?' · '+r.observations+' observations':'')+'</span></td><td>'+esc(r.supplier)+'</td><td>'+esc(r.customer)+'</td><td>'+esc(r.pic)+'</td><td>'+esc(r.poDate||'Unknown')+'</td><td>'+esc(r.expectedDate||'Unverified / missing')+'</td><td><span class="spp-badge '+(r.deliveryState==='Fully Delivered'?'fully':r.deliveryState==='Partially Delivered'?'partial':'')+'">'+esc(r.deliveryState)+'</span></td><td>'+(r.overdue?'<span class="spp-badge overdue">Overdue</span>':!r.expectedDate||r.deliveryState==='Unknown'?'Unverified':'No')+'</td></tr>').join(''):'<tr><td colspan="8">'+(data?'No Supplier POs match the selected filters.':'Data unavailable. Use Refresh data to retry.')+'</td></tr>';
    el('page-label').textContent=rows.length?(page*50+1)+'–'+(page*50+visible.length)+' of '+rows.length:'0 records';el('prev').disabled=page===0;el('next').disabled=(page+1)*50>=rows.length;
  }
  async function load(){if(!canView())return;const own=++loadVersion;try{const d=await api();if(own!==loadVersion)return;data=d;options();render();}catch(e){if(own!==loadVersion)return;data=null;render();el('quality').textContent=e.message;}}
  function lock(){el('file').disabled=busy||!canEdit();el('config').querySelectorAll('input,select,button').forEach(c=>c.disabled=busy||!canEdit());el('cancel').disabled=busy;el('confirm-check').disabled=busy;el('save').disabled=busy||!canEdit()||!preview||preview.summary.blocked>0||preview.summary.updates===0||!el('confirm-check').checked;}
  function invalidate(){preview=null;el('preview').hidden=true;el('confirm-check').checked=false;lock();}
  async function discard(){const token=upload?.token;upload=null;uploadVersion++;invalidate();el('config').hidden=true;el('cancel').hidden=true;el('file').value='';if(token)await api('/preview/'+encodeURIComponent(token),{method:'DELETE'}).catch(()=>{});}
  const mapping=()=>Object.fromEntries([...el('mapping').querySelectorAll('select')].map(s=>[s.dataset.field,Number(s.value)]));
  function statusMapping(){
    const index=mapping().deliveryState,header=Number(el('header').value),values=index>=0?[...new Set(upload.rows.slice(header).filter(r=>r.some(v=>String(v).trim())).map(r=>String(r[index]??'')))]:[];
    const previous=Object.fromEntries([...el('status-mapping').querySelectorAll('select')].map(s=>[s.dataset.source,s.value]));
    el('status-mapping').innerHTML=values.map(v=>'<label>'+esc(v||'(blank)')+'<select class="reg-sel" data-source="'+esc(v)+'"><option value="">Select verified meaning</option>'+m.states.map(s=>'<option'+(previous[v]===s?' selected':'')+'>'+s+'</option>').join('')+'</select></label>').join('');
  }
  function columns(){
    if(!upload)return;invalidate();const header=Number(el('header').value);
    if(!Number.isInteger(header)||header<1||header>=upload.rows.length){el('mapping').innerHTML='';el('status-mapping').innerHTML='';note('Choose a header row before the data rows.',true);return;}
    const cols=upload.rows[header-1],normalize=v=>m.norm(v).replace(/[^A-Z0-9]/g,''),aliases={supplierPo:['SUPPLIERPONO','PONO','SUPPLIERPO','PONUMBER'],supplier:['SUPPLIER','SUPPLIERNAME'],customer:['CUSTOMER','CUSTOMERNAME'],pic:['PROCUREMENTPIC'],poDate:['PODATE'],expectedDate:['EXPECTEDDELIVERYDATE','EXPECTEDDATE'],deliveryState:['DELIVERYSTATE','DELIVERYSTATUS']};
    el('mapping').innerHTML=upload.fields.map(([label,key])=>{const suggested=cols.findIndex(v=>aliases[key].includes(normalize(v)));return '<label>'+esc(label)+'<select class="reg-sel" data-field="'+key+'"><option value="-1">Select source column</option>'+cols.map((name,i)=>'<option value="'+i+'"'+(suggested===i?' selected':'')+'>'+(i+1)+': '+esc(name||'(blank)')+'</option>').join('')+'</select></label>';}).join('');statusMapping();
  }
  async function read(file){
    if(!file||busy||!canEdit())return;await discard();
    if(!/\.xlsx$/i.test(file.name)||file.size>10*1024*1024){note('Select one .xlsx workbook of at most 10 MB.',true);return;}
    busy=true;lock();note('Reading and validating '+file.name+'…');const own=uploadVersion;
    try{const d=await api('/inspect',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:file});if(own!==uploadVersion){api('/preview/'+d.token,{method:'DELETE'}).catch(()=>{});return;}upload=d;
      const header=d.rows.slice(0,30).findIndex(r=>r.some(v=>['SUPPLIERPONO','PONO','SUPPLIERPO','PONUMBER'].includes(m.norm(v).replace(/[^A-Z0-9]/g,''))));el('header').value=header<0?1:header+1;
      for(const id of ['map-check','scope-check','date-check'])el(id).checked=false;el('evidence').value='';el('import-entity').value='';el('date-format').value='ISO';columns();el('config').hidden=false;el('cancel').hidden=false;note(file.name+' · PO Monitoring Report loaded. Verify the mappings below. Nothing has been saved.');
    }catch(e){note(e.message,true);}finally{busy=false;lock();}
  }
  async function validate(){
    if(busy||!upload||!canEdit())return;invalidate();busy=true;lock();
    try{preview=await post('/preview',{token:upload.token,entity:el('import-entity').value,headerRow:Number(el('header').value),dateFormat:el('date-format').value,mapping:mapping(),statusMapping:Object.fromEntries([...el('status-mapping').querySelectorAll('select')].map(s=>[s.dataset.source,s.value])),confirmMappings:el('map-check').checked,confirmWholePo:el('scope-check').checked,confirmDates:el('date-check').checked,evidence:el('evidence').value});
      const s=preview.summary;el('summary').textContent=s.updates+' updates · '+s.unchanged+' unchanged duplicates · '+s.blocked+' blocked rows. All blocked rows must be resolved before saving. Financial fields remain as stored.';
      el('preview-rows').innerHTML=preview.rows.map(r=>{const d=r.monitoring;return '<tr><td>'+r.rowNumber+' · '+esc(r.supplierPo)+'</td><td>'+esc(d.pic)+'<br>'+esc(d.supplier)+'<br>'+esc(d.customer)+'</td><td>'+esc(d.poDate||'Unknown')+'<br>'+esc(d.expectedDate||'Unverified / missing')+(r.previous?'<br><small>Previously: '+esc(r.previous.poDate||'Unknown')+' / '+esc(r.previous.expectedDate||'Unknown')+'</small>':'')+'</td><td>'+esc(d.deliveryState||'Unmapped')+(r.previous?'<br><small>Previously: '+esc(r.previous.deliveryState)+'</small>':'')+'</td><td class="'+(r.errors.length?'spp-error':'')+'">'+esc(r.action)+'<br>'+r.errors.map(esc).join('<br>')+'</td></tr>';}).join('');el('preview').hidden=false;note(s.blocked?'Resolve the blocked mappings or source rows and preview again. Nothing has been saved.':'Preview ready. Review the proposed changes before confirming.',s.blocked>0);
    }catch(e){note(e.message,true);}finally{busy=false;lock();}
  }
  async function save(){if(busy||el('save').disabled||!preview)return;busy=true;lock();note('Saving verified monitoring updates…');try{const d=await post('/import',{token:preview.token,confirm:true});loadVersion++;data=d;options();render();const n=d.summary.updated;busy=false;await discard();note('Saved '+n+' delivery updates to the existing Supplier PO masterlist. Revision history retained.');window.dispatchEvent(new CustomEvent('crm-po-imported',{detail:{source:'supplier-monitoring'}}));}catch(e){note(e.message,true);}finally{busy=false;lock();}}
  ['entity','pic','supplier','customer','state','from','to'].forEach(id=>el(id).addEventListener('change',()=>{page=0;render();}));el('search').addEventListener('input',()=>{page=0;render();});el('reset').addEventListener('click',()=>{for(const id of ['pic','supplier','customer','state','from','to','search'])el(id).value='';el('entity').value='all';page=0;render();});
  el('prev').addEventListener('click',()=>{page--;render();});el('next').addEventListener('click',()=>{page++;render();});el('refresh').addEventListener('click',load);
  el('file').addEventListener('change',e=>read(e.target.files[0]));el('drop').addEventListener('dragover',e=>{e.preventDefault();if(canEdit()&&!busy)el('drop').classList.add('drag');});el('drop').addEventListener('dragleave',()=>el('drop').classList.remove('drag'));el('drop').addEventListener('drop',e=>{e.preventDefault();el('drop').classList.remove('drag');if(e.dataTransfer.files.length!==1){note('Drop one workbook at a time.',true);return;}read(e.dataTransfer.files[0]);});
  el('config').addEventListener('input',invalidate);el('config').addEventListener('change',e=>{invalidate();if(e.target.id==='spp-header')columns();if(e.target.dataset.field==='deliveryState')statusMapping();});
  el('validate').addEventListener('click',validate);el('save').addEventListener('click',save);el('confirm-check').addEventListener('change',lock);el('cancel').addEventListener('click',async()=>{if(busy)return;await discard();note('Upload cancelled. Nothing has been saved.');});
  el('upload').hidden=!canEdit();lock();render();
  TITLES['supplier-po-performance']='Supplier PO Performance';SHARED.push('supplier-po-performance');RENDERERS['supplier-po-performance']=load;
  window.addEventListener('crm-po-imported',()=>{if(canView())load();});window.addEventListener('crm-po-updated',load);window.addEventListener('focus',()=>{if(document.getElementById('v-supplier-po-performance').classList.contains('active'))load();});
})();
