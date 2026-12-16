(function(){
  'use strict';
  const m=window.SupplierPOPerformance,el=id=>document.getElementById('spp-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const kpis=[
    ['total','Total Supplier POs','Distinct PO numbers',''],
    ['fully','Delivered','Delivery complete','Delivered'],
    ['overdue','Overdue POs','Past expected delivery','Overdue'],
    ['outstanding','Outstanding','','Outstanding'],
    ['partial','Partially Delivered','','Partially Delivered']
  ];
  const colors=['#03715a','#8ab7a4','#dca750','#a3b1b0','#796e86'];
  const bandColors={within:colors[1],past:'#e48346',critical:'#bd4640',undated:'#7797af'};
  const canEdit=()=>!!window.lenogCanEdit?.('supplier_po_performance'),canView=()=>!!window.lenogCanView?.('supplier_po_performance');
  let editing=null,followUpEditing=null,savingDelivery=false,savingNote=false,savingFollowUp=false,noteRequest=null;
  let data=null,page=0,followUpPage=0,loadVersion=0,upload=null,busy=false,uploadVersion=0,waitingFile=null,entityChosen=false,selection='';
  async function api(path='',options={}){const r=await fetch('/api/supplier-po-performance'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});const d=await r.json().catch(()=>({}));if(!r.ok){const error=new Error(d.error||'Supplier PO request failed ('+r.status+').');error.status=r.status;throw error;}return d;}
  const post=(path,b)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
  const note=(s,error=false)=>{if(error)el('upload').open=true;el('upload-status').textContent=s;el('upload-status').classList.toggle('spp-error',error);};
  function options(){const year=el('year').value,years=m.years(data?.records||[]);el('year').innerHTML='<option value="all">All Years</option>'+years.map(y=>'<option value="'+y+'">'+y+'</option>').join('');el('year').value=years.includes(year)?year:'all';for(const [key,label]of [['pic','All PICs'],['supplier','All suppliers'],['customer','All customers']]){const value=el(key).value,values=[...new Set((data?.records||[]).map(r=>r[key]))].sort((a,b)=>a.localeCompare(b));el(key).innerHTML='<option value="">'+label+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');el(key).value=values.includes(value)?value:'';}}
  const extraFilters={supplier:'Supplier',customer:'Customer',state:'Delivery',from:'PO date from',to:'PO date to'};
  for(const option of el('entity').options){
    const button=document.createElement('button');
    button.type='button';button.dataset.entity=option.value;
    button.textContent=option.value==='all'?'All':option.text;
    button.onclick=()=>{el('entity').value=option.value;filterChanged();};
    el('companies').append(button);
  }
  el('more').onclick=()=>{
    const panel=el('advanced');panel.hidden=!panel.hidden;
    el('more').setAttribute('aria-expanded',String(!panel.hidden));
  };
  function showFilters(filters,invalid){
    for(const button of el('companies').children)button.setAttribute('aria-pressed',String(filters.entity===button.dataset.entity));
    const applied=Object.keys(extraFilters).filter(id=>filters[id]);
    el('more').textContent='More filters'+(applied.length?' ('+applied.length+')':'');
    if(filters.search)applied.push('search');
    el('applied').replaceChildren(...applied.map(id=>{
      const chip=document.createElement('button');chip.type='button';
      const label=(extraFilters[id]||'Search')+': '+(el(id).selectedOptions?.[0]?.text||filters[id]);
      chip.textContent=label+' ×';chip.setAttribute('aria-label','Clear '+label);
      chip.onclick=()=>{el(id).value='';filterChanged();el('more').focus();};
      return chip;
    }));
    el('asof').textContent=data?'As of '+data.asOf+' UTC':'';
    if(data)el('alert').classList.toggle('spp-error',Boolean(invalid));
    if(data)el('alert').textContent=invalid?'Choose a PO Date end on or after the start.':'';
  }
  function render(){
    const from=el('from').value,to=el('to').value,invalid=from&&to&&from>to;
    const f=Object.fromEntries(['year','entity','pic','supplier','customer','state','from','to','search'].map(k=>[k,el(k).value]));
    const rows=invalid?[]:m.filter(data?.records||[],f),s=m.summarize(rows);
    showFilters(f,invalid);
    const reviews=rows.filter(r=>r.needsReview).length;
    el('review-total').textContent=reviews?reviews+' require review':'';
    el('kpis').innerHTML=kpis.map(([key,label,sub])=>'<button type="button" class="spp-kpi'+(selection==='kpi:'+key?' selected':'')+'" data-kpi="'+key+'" aria-pressed="'+(selection==='kpi:'+key)+'" aria-controls="spp-records-panel"'+(!data?' disabled':'')+'><span>'+label+'</span><strong>'+(data?s[key].toLocaleString():'—')+'</strong><span>'+sub+'</span></button>').join('');
    const actions=data?m.actionSummary(rows,data.asOf):null;
    const actionButton=(id,value,label,count)=>'<button type="button" id="spp-'+id+'" class="spp-action-count" data-action="'+value+'" aria-pressed="'+(selection===value)+'" aria-controls="spp-records-panel"'+(!data?' disabled':'')+'><span>'+label+'</span><strong>'+(data?count.toLocaleString():'—')+'</strong></button>';
    el('ageing-counts').innerHTML=['1-7','8-14','15-30','31+'].map(bucket=>actionButton('age-'+bucket.replace('+','plus'),'age:'+bucket,bucket.replace('-','–')+' days',actions?.ageing[bucket])).join('');
    el('upcoming-counts').innerHTML=[7,14].map(days=>actionButton('upcoming-'+days,'upcoming:'+days,'Today through next '+days+' days',actions?.['upcoming'+days])).join('');
    el('action-hint').textContent=data?'Date basis: '+data.asOf+' (UTC). '+actions.unknownDates+' POs with missing / invalid dates or unknown delivery status are excluded from dated counts; they are not classified as on time.':'Date-based accountability counts are unavailable until data loads.';
    const active=kpis.find(([key])=>selection==='kpi:'+key);
    const state=active?.[3] || (selection.startsWith('state:')?selection.slice(6):'');
    const tableRows=state?m.filter(rows,{state}):active?rows:rows.filter(r=>m.actionMatches(r,selection,data?.asOf));
    const band=m.outstandingBands.find(([key])=>selection==='outstanding:'+key),actionLabel=state|| (band?band[1]:selection.startsWith('age:')?'Overdue '+selection.slice(4).replace('-','–')+' days':selection.startsWith('upcoming:')?'Upcoming · today through next '+selection.slice(9)+' days':'');
    el('drilldown').hidden=!selection;
    el('active-filter').textContent=selection?'Active '+(active?'KPI filter: '+active[1]:'filter: '+actionLabel)+' · '+tableRows.length.toLocaleString()+' records within current filters':'';
    if(data)el('quality').textContent=invalid?'Choose a PO Date end on or after the start.':s.total+' distinct POs in this selection · '+s.unknown+' with unknown delivery state · '+rows.filter(r=>r.ambiguous).length+' with conflicting observations · '+rows.filter(r=>r.needsReview).length+' require review. '+(data.missing?data.missing+' observations without a PO number are excluded. ':'')+rows.filter(r=>r.overdue==null).length+' with unknown overdue status. Overdue: Expected Date before '+data.asOf+' (UTC), and Outstanding or Partially Delivered. Delivered and Cancelled POs are excluded. Missing or invalid dates on open POs and unknown delivery states show Unknown; PO Date filters exclude undated POs.';
    // The donut splits Outstanding into its date bands; other states keep their colours.
    const bands=data?m.outstandingSummary(rows,data.asOf):{within:0,past:0,critical:0,undated:0};
    const slices=[['Delivered',s.fully,colors[0],'kpi:fully'],...m.outstandingBands.filter(([key])=>key!=='undated'||bands.undated).map(([key,label])=>[label,bands[key],bandColors[key],'outstanding:'+key]),['Partially Delivered',s.partial,colors[2],'kpi:partial'],['Unknown',s.unknown,colors[3],'state:Unknown'],['Cancelled',s.cancelled,colors[4],'state:Cancelled']];
    let offset=0;
    const stops=slices.map(([,n,color])=>{const start=offset;offset+=s.total?n/s.total*100:0;return color+' '+start+'% '+offset+'%';});
    el('donut').style.background=s.total?'conic-gradient('+stops.join(',')+')':'#edf1ef';el('donut-total').textContent=data?s.total.toLocaleString():'—';
    el('donut').setAttribute('aria-label','Delivery status: '+slices.map(([label,n])=>label+' '+n).join(', '));
    el('legend').innerHTML=slices.map(([label,n,color,action])=>
      '<button type="button" class="spp-legend-item spp-legend-band" data-action="'+action+'" aria-pressed="'+(selection===action)+'" aria-controls="spp-records-panel"'+(!data?' disabled':'')+'><i style="background:'+color+'"></i>'+esc(label)+'<b>'+n+'</b></button>').join('');
    el('pic-key').innerHTML=m.chartStates.map((state,i)=>'<span><i style="background:'+colors[i]+'"></i>'+state+'</span>').join('');
    if(data)el('quality').textContent+=' Outstanding: within time frame means due today or later; past time frame means 1–30 days late; critical means over 30 days late.';
    const pics=[...new Set(rows.map(r=>r.pic))].map(pic=>({pic,rows:rows.filter(r=>r.pic===pic)})).sort((a,b)=>b.rows.length-a.rows.length||a.pic.localeCompare(b.pic)),max=Math.max(1,...pics.map(p=>p.rows.length));
    el('pic-chart').innerHTML=pics.length?pics.map(p=>{const v=m.summarize(p.rows),counts=[v.fully,v.outstanding,v.partial,v.unknown,v.cancelled],label=p.pic+': '+p.rows.length+' POs; '+m.chartStates.map((state,i)=>state+' '+counts[i]).join(', ')+'; '+(v.overdue+' overdue');return '<button type="button" class="spp-pic-row" data-pic="'+esc(p.pic)+'" aria-controls="spp-records-panel" aria-label="View '+esc(label)+'"><span>'+esc(p.pic)+'<br><small>'+(v.overdue+' overdue')+'</small></span><div class="spp-stack" role="img" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+counts.map((n,i)=>'<i style="width:'+(n/max*100)+'%;background:'+colors[i]+'"></i>').join('')+'</div><b>'+p.rows.length+'</b></button>';}).join(''):'<p class="spp-sub">No POs match the selected filters.</p>';
    page=Math.min(page,Math.max(0,Math.ceil(tableRows.length/10)-1));const visible=tableRows.slice(page*10,page*10+10);
    el('count').textContent='('+tableRows.length+')';
    el('records').innerHTML=visible.length?visible.map((r,index)=>'<tr><td>'+(page*10+index+1)+'</td><td><b>'+esc(r.supplierPo)+'</b><br><span class="spp-sub">'+esc(r.entity.toUpperCase())+(r.ambiguous?' · '+r.observations+' observations':'')+'</span>'+(r.needsReview?'<br><span class="spp-badge">Review required</span><br><small>'+r.reviewFlags.map(f=>esc(f.message)).join('<br>')+'</small>':'')+'<br><button class="ten-act-btn" data-po-details="'+esc(r.id)+'">View details / notes</button></td><td>'+esc(r.supplier)+'</td><td>'+esc(r.customer)+'</td><td>'+esc(r.pic)+'</td><td>'+esc(r.poDate||'')+'</td><td>'+esc(r.expectedDate||'Unverified / missing')+(r.expectedDate&&!r.expectedDateVerified?'<br><small>Unverified</small>':'')+'</td><td><span class="spp-badge '+(m.delivered(r.deliveryState)?'fully':r.deliveryState==='Partially Delivered'?'partial':'')+'">'+esc(m.delivered(r.deliveryState)?'Delivered':r.deliveryState)+'</span>'+deliveryDetails(r)+(canEdit()&&!r.ambiguous?'<br><button class="ten-act-btn" data-delivery-edit="'+esc(r.id)+'">Edit delivery status</button>':'')+'</td><td class="spp-overdue-cell">'+(r.overdue?'<span class="spp-badge overdue">Yes</span>':r.overdue==null?'Unknown':'No')+'</td>'+remarksCell(r)+'</tr>').join(''):'<tr><td colspan="10">'+(data?data.records.length?'No Supplier POs match the selected filters.':'Upload a Supplier PO Monitoring workbook to start tracking delivery performance.':'Data unavailable. Use Refresh data to retry.')+'</td></tr>';
    el('page-label').textContent=tableRows.length?(page*10+1)+'–'+(page*10+visible.length)+' of '+tableRows.length:'0 records';el('prev').disabled=page===0;el('next').disabled=(page+1)*10>=tableRows.length;
    renderFollowUps(rows);
  }
  function remarksCell(r){
    const notes=r.managementNotes||[],latest=notes[notes.length-1];
    const action=latest||!canEdit()?'View remarks':'Add remark';
    return '<td class="spp-remarks" data-po-remarks-cell="'+esc(r.id)+'">'+
      (latest?'<span class="spp-remark-preview">'+esc(latest.note)+'</span><small class="spp-remark-meta">'+esc(latest.updatedName||latest.updatedBy)+' · '+esc(latest.updatedAt)+'</small>':'<span class="spp-sub">No remarks yet.</span>')+
      '<small class="spp-remark-meta">'+notes.length+' remark'+(notes.length===1?'':'s')+' in history</small>'+
      '<button type="button" class="ten-act-btn" data-po-remarks="'+esc(r.id)+'" aria-label="'+action+' for '+esc(r.supplierPo)+' · '+esc(r.entity.toUpperCase())+' ('+notes.length+' in history)">'+action+'</button></td>';
  }
  function renderFollowUps(rows){
    const all=data?m.followUpRows(rows,data.asOf):[];
    followUpPage=Math.min(followUpPage,Math.max(0,Math.ceil(all.length/10)-1));
    const visible=all.slice(followUpPage*10,followUpPage*10+10);
    el('followup-count').textContent='('+all.length+')';
    el('followup-records').innerHTML=visible.length?visible.map((r,index)=>{
      const info=m.actionInfo(r,data.asOf);
      const urgency=info.overdueDays>0?info.overdueDays+' days overdue':info.dueInDays===0?'Due today':info.dueInDays>0?'Due in '+info.dueInDays+' days':'Delivery timing unknown';
      const follow=info.followUpDays==null?'':info.followUpDays<0?Math.abs(info.followUpDays)+' days overdue':info.followUpDays===0?'Due today':'In '+info.followUpDays+' days';
      return '<tr><td>'+(followUpPage*10+index+1)+'</td><td><b>'+esc(r.supplierPo)+'</b> · '+esc(r.entity.toUpperCase())+'<br>'+esc(r.supplier)+'<br><button type="button" class="ten-act-btn" data-po-details="'+esc(r.id)+'">View details / notes</button></td><td>'+esc(r.pic)+'</td><td>'+esc(r.expectedDate||'Unverified / missing')+'<br><span class="spp-badge'+(info.overdueDays>0?' overdue':'')+'">'+esc(urgency)+'</span><br><small>'+esc(r.deliveryState)+'</small></td><td>'+esc(r.nextFollowUpDate||'Not scheduled')+(follow?'<br><small>'+esc(follow)+'</small>':'')+'</td>'+remarksCell(r)+'</tr>';
    }).join(''):'<tr><td colspan="6">'+(data?'No actionable POs within the current filters and search. Delivered and Cancelled POs are excluded.':'Follow-up data unavailable. Use Refresh data to retry.')+'</td></tr>';
    el('followup-page-label').textContent=all.length?(followUpPage*10+1)+'–'+(followUpPage*10+visible.length)+' of '+all.length:'0 records';
    el('followup-prev').disabled=followUpPage===0;el('followup-next').disabled=(followUpPage+1)*10>=all.length;
  }
  const deliveryKeys=['deliveryState','actualDeliveryDate','deliveryRemarks','deliveredQuantity','receivedItems'];
  const followUpKeys=['nextFollowUpDate','followUpUpdatedAt'];
  function acceptRevisions(d){
    if(!editing)return;
    const current=d.records.find(r=>r.id===editing.id);if(!current)return;
    if(deliveryKeys.every(k=>current[k]===editing[k]))editing={...editing,revision:current.revision};
    if(followUpEditing&&followUpKeys.every(k=>(current[k]??null)===(followUpEditing[k]??null)))followUpEditing={...followUpEditing,revision:current.revision};
  }
  function dialogLock(){
    const saving=savingDelivery||savingNote||savingFollowUp;
    el('delivery-fields').disabled=saving||!canEdit();el('delivery-save').disabled=saving;el('delivery-cancel').disabled=saving;
    el('note-save').disabled=saving;el('note-text').disabled=saving;
    el('followup-save').disabled=saving;el('followup-date').disabled=saving||!canEdit();
  }
  function deliveryDetails(r){
    return (r.actualDeliveryDate?'<br><small>Actual: '+esc(r.actualDeliveryDate)+'</small>':'')+
      (r.lateDelivery?'<br><span class="spp-badge overdue">Delivered late · '+r.lateDays+' days</span>':m.delivered(r.deliveryState)&&r.lateDelivery===null?'<br><small>Delivery timing unknown</small>':'')+
      (r.deliveryRemarks?'<br><small>'+esc(r.deliveryRemarks)+'</small>':'')+
      (r.deliveredQuantity!=null?'<br><small>Received quantity: '+esc(r.deliveredQuantity)+'</small>':'')+
      (r.receivedItems?'<br><small>'+esc(r.receivedItems)+'</small>':'')+
      (r.deliveryAudit.length?'<details><summary>Delivery history</summary>'+r.deliveryAudit.slice().reverse().map(a=>'<p>'+esc(a.supplierPo)+' · '+esc(a.previousStatus)+' → '+esc(a.newStatus)+'<br>Actual: '+esc(a.actualDeliveryDate||'Not recorded')+'<br>'+esc(a.updatedBy)+' · '+esc(a.updatedTimestamp)+'</p>').join('')+'</details>':'');
  }
  function deliveryFields(){const state=el('delivery-state').value;el('actual-wrap').hidden=state!=='Delivered';el('delivery-actual').required=state==='Delivered';el('partial-fields').hidden=state!=='Partially Delivered';}
  function openDetails(event){
    const button=event.target.closest('[data-delivery-edit],[data-po-details],[data-po-remarks]');if(!button||!canView()||savingDelivery||savingNote||savingFollowUp)return;
    editing=data.records.find(r=>r.id===(button.dataset.deliveryEdit||button.dataset.poDetails||button.dataset.poRemarks));if(!editing)return;
    followUpEditing={...editing};el('followup-date').value=editing.nextFollowUpDate||'';el('followup-status').textContent='';el('followup-status').classList.remove('spp-error');
    el('followup-form').hidden=!canEdit();el('followup-readonly').hidden=canEdit();el('followup-readonly').textContent='Next follow-up: '+(editing.nextFollowUpDate||'Not scheduled')+' · View only';
    el('delivery-po').textContent=editing.supplierPo+' · '+editing.entity.toUpperCase();
    el('delivery-state').value=m.delivered(editing.deliveryState)?'Delivered':editing.deliveryState==='Unknown'?'Outstanding':editing.deliveryState;
    el('delivery-actual').value=editing.actualDeliveryDate||'';el('delivery-actual').max=data.asOf;
    el('delivery-remarks').value=editing.deliveryRemarks;el('delivery-quantity').value=editing.deliveredQuantity??'';el('delivery-items').value=editing.receivedItems;
    el('delivery-error').textContent='';el('note-status').textContent='';el('note-text').value='';noteRequest=null;
    el('note-form').hidden=!canEdit();el('delivery-fields').disabled=!canEdit();el('delivery-save').hidden=!canEdit();
    renderManagementNotes();deliveryFields();dialogLock();el('delivery-dialog').showModal();
    if(button.hasAttribute('data-po-remarks'))el(canEdit()?'note-text':'notes-history').focus();
  }
  el('records').addEventListener('click',openDetails);el('followup-records').addEventListener('click',openDetails);
  el('delivery-state').addEventListener('change',deliveryFields);
  el('delivery-cancel').addEventListener('click',()=>{if(!savingDelivery&&!savingNote&&!savingFollowUp)el('delivery-dialog').close();});
  el('delivery-dialog').addEventListener('cancel',event=>{if(savingDelivery||savingNote||savingFollowUp)event.preventDefault();});
  el('delivery-form').addEventListener('submit',async event=>{
    event.preventDefault();if(!editing||!canEdit()||savingDelivery||savingNote||savingFollowUp)return;
    savingDelivery=true;dialogLock();el('delivery-error').textContent='';loadVersion++;
    try{
      const state=el('delivery-state').value,quantity=el('delivery-quantity').value;
      const d=await api('/records/'+encodeURIComponent(editing.id)+'/delivery',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:editing.revision,deliveryState:state,actualDeliveryDate:state==='Delivered'?el('delivery-actual').value:editing.actualDeliveryDate,deliveryRemarks:el('delivery-remarks').value,deliveredQuantity:quantity===''?null:Number(quantity),receivedItems:el('delivery-items').value})});
      loadVersion++;data=d;options();render();el('delivery-dialog').close();editing=null;
      window.dispatchEvent(new CustomEvent('crm-po-monitoring-imported'));
    }catch(e){el('delivery-error').textContent=e.message;}finally{savingDelivery=false;dialogLock();}
  });
  function renderManagementNotes(){
    if(!editing)return;
    const entries=(data?.records.find(r=>r.id===editing.id)?.managementNotes||[]).slice().reverse();
    const entry=n=>'<article class="spp-note-entry"><small>'+esc(n.supplierPo)+' · '+esc(n.updatedName||n.updatedBy)+' ('+esc(n.updatedBy)+')<br><time datetime="'+esc(n.updatedAt)+'">'+esc(n.updatedAt.replace('T',' ').replace('Z',' UTC'))+'</time></small><p>'+esc(n.note)+'</p></article>';
    const olderOpen=!!el('notes-history').querySelector('details[open]');
    el('notes-history').innerHTML=entries.length?entry(entries[0])+(entries.length>1?'<details'+(olderOpen?' open':'')+'><summary>View older remarks ('+(entries.length-1)+')</summary>'+entries.slice(1).map(entry).join('')+'</details>':''):'<p class="spp-sub">No remarks yet.</p>';
  }
  el('note-form').addEventListener('submit',async event=>{
    event.preventDefault();if(!editing||!canEdit()||savingNote||savingDelivery||savingFollowUp)return;
    const text=el('note-text').value.trim();if(!text)return;
    if(!noteRequest||noteRequest.note!==text)noteRequest={note:text,requestId:crypto.randomUUID()};
    savingNote=true;dialogLock();el('note-status').textContent='Saving note…';loadVersion++;
    try{
      const d=await post('/records/'+encodeURIComponent(editing.id)+'/notes',noteRequest);
      // Preserve unsaved delivery inputs; a concurrent delivery edit must still cause a conflict.
      acceptRevisions(d);
      loadVersion++;data=d;options();render();renderManagementNotes();el('note-text').value='';noteRequest=null;el('note-status').textContent='Management note saved.';
      window.dispatchEvent(new CustomEvent('crm-po-monitoring-imported'));
    }catch(e){el('note-status').textContent=e.message;}finally{savingNote=false;dialogLock();}
  });
  el('followup-form').addEventListener('submit',async event=>{
    event.preventDefault();if(!editing||!followUpEditing||!canEdit()||savingNote||savingDelivery||savingFollowUp)return;
    const date=el('followup-date').value||null;
    if(!window.confirm(date?'Save next follow-up date as '+date+'?':'Clear the next follow-up date?'))return;
    savingFollowUp=true;dialogLock();el('followup-status').classList.remove('spp-error');el('followup-status').textContent='Saving follow-up date…';loadVersion++;
    try{
      const d=await api('/records/'+encodeURIComponent(editing.id)+'/follow-up',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:followUpEditing.revision,nextFollowUpDate:date})});
      acceptRevisions(d);followUpEditing={...d.records.find(r=>r.id===editing.id)};
      loadVersion++;data=d;options();render();renderManagementNotes();el('followup-status').textContent=date?'Follow-up date saved.':'Follow-up date cleared.';
      window.dispatchEvent(new CustomEvent('crm-po-monitoring-imported'));
    }catch(e){
      el('followup-status').classList.add('spp-error');el('followup-status').textContent=e.message+(e.status===409?' Your date has been retained. Reopen details to review the latest saved date before trying again.':' Your date has been retained. Please try again.');
    }finally{savingFollowUp=false;dialogLock();}
  });
  setInterval(()=>{if(el('delivery-dialog').open&&!savingNote&&!savingDelivery&&!savingFollowUp)load();},15000);
  async function load(){if(!canView()||savingDelivery||savingNote||savingFollowUp)return;const own=++loadVersion;try{const d=await api();if(own!==loadVersion)return;if(!entityChosen&&!el('upload-entity').value&&d.uploadEntity)el('upload-entity').value=d.uploadEntity;acceptRevisions(d);data=d;options();render();if(el('delivery-dialog').open)renderManagementNotes();}catch(e){if(own!==loadVersion)return;data=null;render();el('alert').classList.add('spp-error');el('alert').textContent=e.message;el('quality').textContent=e.message;}}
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
    el('upload').open=true;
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
    note(d.outcome==='duplicate'?'Already imported. No records changed.':d.outcome==='unchanged'?'No changes found. Dashboard is up to date.':'Imported '+d.summary.added+' new POs and '+d.summary.updated+' updates'+(d.summary.archived?'; archived '+d.summary.archived+' POs no longer in this report':'')+(d.summary.revised?'; '+d.summary.revised+' revised POs (e.g. -R1) replaced their earlier versions and kept their remarks':'')+'. Dashboard refreshed.');
    el('import-issues').textContent=(d.summary.awaitingSupplierPo?d.summary.awaitingSupplierPo+' report lines have no Supplier PO number yet (awaiting supplier PO) and are not counted. ':'')+(d.summary.archiveSkipped||[]).map(x=>x.count+' '+String(x.entity).toUpperCase()+' POs are missing from this file; it looks partial, so they were kept. ').join('')+(d.summary.flagged?d.summary.flagged+' imported POs require review. ':'')+(d.rejectedRows||[]).map(r=>'Row '+r.rowNumber+' ('+r.supplierPo+') was not imported: '+r.errors.join(' ')).join(' ');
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
  function resetDrilldown(){selection='';page=0;followUpPage=0;render();}
  function filterChanged(){if(!selection.startsWith('kpi:'))selection='';page=0;followUpPage=0;render();}
  ['year','entity','pic','supplier','customer','state','from','to'].forEach(id=>el(id).addEventListener('change',filterChanged));el('search').addEventListener('input',()=>{if(el('search').value&&!el('followup-panel').open)el('records-panel').open=true;filterChanged();});el('reset').addEventListener('click',()=>{for(const id of ['pic','supplier','customer','state','from','to','search'])el(id).value='';el('year').value='all';el('entity').value='all';resetDrilldown();});
  function openRecords(action){
    selection=action;page=0;
    const panel=el('records-panel');panel.open=true;render();
    panel.querySelector('.spp-table-wrap').scrollTop=0;
    panel.querySelector('summary').focus({preventScroll:true});
    panel.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }
  for(const id of ['kpis','legend','action-panels'])el(id).addEventListener('click',event=>{
    const button=event.target.closest('button[data-kpi],button[data-action]');
    if(button&&!button.disabled)openRecords(button.dataset.action||'kpi:'+button.dataset.kpi);
  });
  el('pic-chart').addEventListener('click',event=>{
    const button=event.target.closest('button[data-pic]');if(!button)return;
    el('pic').value=button.dataset.pic;followUpPage=0;openRecords('');
  });
  el('clear-drilldown').addEventListener('click',()=>{selection='';page=0;render();el('records-panel').querySelector('.spp-table-wrap').scrollTop=0;});
  el('followup-prev').addEventListener('click',()=>{followUpPage--;render();});el('followup-next').addEventListener('click',()=>{followUpPage++;render();});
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
