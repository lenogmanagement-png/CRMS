(function(){
  'use strict';
  const m=window.CustomerPOPerformance,el=id=>document.getElementById('cpp-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const entities=[['lsb','LSB','#03715a'],['lsk','LSK','#03b08c'],['sp','SP','#6dc6b0']];
  const money=v=>v==null?'—':'RM '+(v/100).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const kpis=[['totalMinor','Recorded PO Value','Confirmed Trading awards'],['total','Customer PO References','Includes pending numbers'],['averageMinor','Average PO Value','Per valued reference'],['customers','Customers','Distinct clients'],['review','Require review','Missing dates or amounts']];
  const filters=['year','entity','pic','client','category','state','delivery','from','to','search'];
  const deliveryChips=[['Delivered','Delivered','delivered'],['Delivered Late','Delivered late','late-done'],['Partially Delivered','Partially delivered','partial'],['Pending Delivery','Pending delivery','pending'],['Late','Late (overdue)','late'],['Not Linked','Not linked yet','unlinked']];
  const deliveryCls=r=>r.deliveryStatus==='Late'?'late':r.deliveryStatus==='Delivered'?(r.deliveredLate?'late-done':'delivered'):r.deliveryStatus==='Partially Delivered'?'partial':r.deliveryStatus==='Pending Delivery'?'pending':'unlinked';
  function deliveryCell(r){
    if(!r.deliveryStatus)return '—';
    const label=r.deliveryStatus==='Late'?'Late · '+r.overdueDays+' day'+(r.overdueDays===1?'':'s')+' overdue':r.deliveredLate?'Delivered late':r.deliveryStatus==='Not Linked'?'Not linked yet':r.deliveryStatus;
    const extra=r.deliveryStatus==='Delivered'&&r.lastDeliveryDate?'Last delivery '+r.lastDeliveryDate:r.nextDueDate&&r.deliveryStatus!=='Late'?'Next due '+r.nextDueDate:'';
    const lines=(r.supplierPos||[]).map(p=>esc(p.supplierPo)+(p.tracked?' · '+esc(p.state)+(p.expectedDate?' · due '+esc(p.expectedDate):'')+(p.overdue?' · <b class="cpp-overdue">overdue</b>':''):' · not tracked'));
    return '<span class="cpp-dlv '+deliveryCls(r)+'">'+esc(label)+'</span>'+(extra?'<br><small>'+esc(extra)+'</small>':'')+(r.deliveryNote?'<br><small>'+esc(r.deliveryNote)+'</small>':'')+(lines.length?'<details class="cpp-spo"><summary>'+lines.length+' supplier PO'+(lines.length>1?'s':'')+'</summary><small>'+lines.join('<br>')+'</small></details>':'');
  }
  let data=null,page=0,generation=0,selectedKpi=null;
  let month='';
  el('entities').innerHTML=[...el('entity').options].map(o=>`<button data-entity="${o.value}">${o.value==='all'?'All':o.textContent}</button>`).join('');
  const monthName=key=>new Date(key+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
  function showMonths(scope,f){
    const groups=m.buckets(scope.filter(r=>r.poDate).map(r=>({ ...r,month:r.poDate.slice(0,7) })),'month');
    const values=new Map(groups.map(g=>[g.label,m.summarize(g.rows)]));
    const years=f.year==='all'?[...new Set([...values.keys()].map(k=>k.slice(0,4)))].sort():[f.year];
    const keys=years.flatMap(year=>Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0')));
    const valid=keys.filter(k=>values.get(k)?.valueCount&&!values.get(k).overflow);
    const best=valid.reduce((b,k)=>!b||values.get(k).totalMinor>values.get(b).totalMinor?k:b,'');
    const peak=values.get(best)?.totalMinor||1;
    const compact=new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:2});
    const chart=el('month-chart'),left=chart.scrollLeft;
    el('basis').textContent=`Customer PO Date · RM · ${years.length===1?years[0]:'All years'}${month?' · Showing all months for comparison':''}`;
    function highlight(k){
      const info=values.get(k);
      el('highlight').hidden=!info;
      if(!info)return;
      el('highlight').innerHTML=`<span>${k===month?'Selected month':k===best?'Strongest month':'Month at a glance'}</span><h3>${monthName(k)}</h3><strong>${money(info.totalMinor)}</strong><p>${info.total} PO references</p>`;
    }
    chart.innerHTML=best?keys.map(k=>{
      const info=values.get(k),value=info?.valueCount?info.totalMinor:null;
      const label=monthName(k)+' · '+(value==null?'No recorded value':money(value));
      return `<button data-month="${k}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${k===month}" ${value==null?'disabled':''} class="${k===best?'cpp-best':''}"><i style="height:${(value||0)/peak*100}%">${value==null?'':`<small>${compact.format(value/100)}</small>`}</i><span>${monthName(k).slice(0,3)}${years.length>1?'<br>'+k.slice(0,4):''}</span></button>`;
    }).join(''):'<p class="spp-sub">No dated PO values for this selection.</p>';
    chart.scrollLeft=left;
    const restore=()=>highlight(valid.includes(month)?month:best);
    restore();
    for(const button of chart.querySelectorAll('button:not(:disabled)')){
      button.onmouseenter=button.onfocus=()=>highlight(button.dataset.month);
      button.onmouseleave=button.onblur=restore;
      button.onclick=()=>{
        const key=button.dataset.month;
        month=month===key?'':key;page=0;render();
        chart.querySelector(`[data-month="${key}"]`)?.focus({preventScroll:true});
      };
    }
  }
  function showFilters(f){
    for(const b of el('entities').children)b.setAttribute('aria-pressed',String(f.entity===b.dataset.entity));
    const active=[];
    if(month)active.push(['month',monthName(month)]);
    for(const [key,label] of [['client','Client'],['category','Category'],['state','Value'],['delivery','Delivery'],['from','From'],['to','To']]){
      if(f[key])active.push([key,label+': '+(el(key).selectedOptions?.[0]?.textContent||f[key])]);
    }
    el('applied').innerHTML=active.map(([key,label])=>`<button data-clear="${key}" aria-label="Remove ${esc(label)}">${esc(label)} ×</button>`).join('');
  }
  function options(){
    const year=el('year').value,years=m.years(data.records);el('year').innerHTML='<option value="all">All Years</option>'+years.map(y=>'<option>'+y+'</option>').join('');el('year').value=years.includes(year)?year:'all';
    for(const [key,label]of [['pic','All PICs'],['client','All clients'],['category','All categories']]){const selected=el(key).value,values=[...new Set(data.records.map(r=>r[key]))].sort((a,b)=>a.localeCompare(b));el(key).innerHTML='<option value="">'+label+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');el(key).value=values.includes(selected)?selected:'';}
  }
  function bars(id,groups,byValue){
    const points=groups.map(group=>({...group,value:byValue?m.summarize(group.rows).totalMinor:group.rows.length})).filter(p=>p.value>0),max=Math.max(1,...points.map(p=>p.value));
    el(id).innerHTML=points.length?points.map(p=>{
      const label=p.label+': '+(byValue?money(p.value):p.value+' POs');
      return '<div class="spp-pic-row cpp-value-row"><span>'+esc(p.label)+'</span><div class="spp-stack" role="img" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+entities.map(([entity,,color])=>{const rows=p.rows.filter(r=>r.entity===entity),value=byValue?m.summarize(rows).totalMinor:rows.length;return '<i style="width:'+((value||0)/max*100)+'%;background:'+color+'"></i>';}).join('')+'</div><b>'+esc(byValue?money(p.value):p.value)+'</b></div>';
    }).join(''):'<p class="spp-sub">'+(byValue?'No recorded MYR values match the selected filters.':'No Customer POs match the selected filters.')+'</p>';
  }
  function render(){
    const f=Object.fromEntries(filters.map(key=>[key,el(key).value])),invalid=f.from&&f.to&&f.from>f.to,scope=invalid?[]:m.filter(data?.records||[],f);
    const rows=month?scope.filter(r=>r.poDate?.slice(0,7)===month):scope,s=m.summarize(rows);
    showFilters(f);showMonths(scope,f);
    el('kpis').innerHTML=kpis.map(([key,label,sub])=>'<button type="button" class="panel spp-kpi'+(selectedKpi===key?' selected':'')+'" data-cpp-kpi="'+key+'" aria-pressed="'+(selectedKpi===key)+'" aria-controls="cpp-records-panel"'+(!data?' disabled':'')+'><span>'+label+'</span><strong>'+(data?key==='totalMinor'||key==='averageMinor'?money(s[key]):s[key].toLocaleString():'—')+'</strong><span>'+sub+'</span></button>').join('');
    if(data){
      const pending=rows.filter(r=>r.pendingPo).length,undated=rows.filter(r=>!r.poDate).length;
      el('quality').textContent=invalid?'Choose a PO Date end on or after the start.':!data.records.length?'No confirmed Trading awards.':!rows.length?'No Customer POs match the selected filters.':[
        pending&&`${pending} awaiting a PO number`,undated&&`${undated} undated, excluded from chart`,s.total>s.valueCount&&`${s.total-s.valueCount} without MYR values`,s.overflow&&'Amount exceeds supported range'
      ].filter(Boolean).join(' · ');
    }
    const dSummary=m.deliverySummary(rows);
    el('delivery').disabled=!data||data.deliveryAvailable===false;
    el('delivery-chips').innerHTML=data&&data.deliveryAvailable===false?'<p class="spp-sub">Supplier PO delivery data is unavailable.</p>':deliveryChips.map(([key,label,cls])=>'<button type="button" class="cpp-chip '+cls+(el('delivery').value===key?' selected':'')+'" data-cpp-delivery="'+esc(key)+'" aria-pressed="'+(el('delivery').value===key)+'"'+(!data?' disabled':'')+'><b>'+(data?dSummary[key]:'—')+'</b><span>'+esc(label)+'</span></button>').join('');
    el('delivery-sub').textContent=data&&data.deliveryAvailable!==false?'Supplier tracking'+(data.asOf?' · '+data.asOf:'')+' · Delivered includes late deliveries. Not linked = no active tracking match.':'';
    const counts=entities.map(([entity])=>rows.filter(r=>r.entity===entity).length);let offset=0;
    const stops=counts.map((n,index)=>{const start=offset;offset+=s.total?n/s.total*100:0;return entities[index][2]+' '+start+'% '+offset+'%';});
    el('donut').style.background=s.total?'conic-gradient('+stops.join(',')+')':'#edf1ef';el('donut-total').textContent=data?s.total:'—';el('donut').setAttribute('aria-label','Customer POs by entity: '+entities.map(([,label],i)=>label+' '+counts[i]).join(', '));
    el('legend').innerHTML=entities.map(([,label,color],i)=>'<span><i style="background:'+color+'"></i>'+label+'<b>'+counts[i]+'</b></span>').join('');
    const top=m.buckets(rows,'client').sort((a,b)=>(m.summarize(b.rows).totalMinor||0)-(m.summarize(a.rows).totalMinor||0)||a.label.localeCompare(b.label)).slice(0,10);
    bars('client-chart',top,true);

    bars('category-chart',m.buckets(rows,'category').sort((a,b)=>b.rows.length-a.rows.length||a.label.localeCompare(b.label)),false);
    const tableRows=['totalMinor','averageMinor'].includes(selectedKpi)?rows.filter(r=>r.valueAvailable):selectedKpi==='review'?rows.filter(r=>r.needsReview):selectedKpi==='customers'?rows.filter(r=>!r.client.startsWith('Multiple ')&&r.client!=='Unspecified customers'):rows;
    const active=kpis.find(([key])=>key===selectedKpi);el('drilldown').hidden=!active;el('active-filter').textContent=active?'Active KPI filter: '+active[1]+' · '+tableRows.length+' records within current filters':'';
    page=Math.min(page,Math.max(0,Math.ceil(tableRows.length/50)-1));const visible=tableRows.slice(page*50,page*50+50);
    el('count').textContent='('+tableRows.length+')';
    el('records').innerHTML=visible.map(r=>'<tr><td><b>'+esc(r.customerPo)+'</b>'+(r.pendingPo?'<br><small>PO number pending</small>':'')+'<br>'+(['lsb','lsk','sp'].includes(r.entity)?pill(r.entity):esc(r.entity))+(r.needsReview?'<br><span class="spp-badge partial">Review required</span><br><small>'+r.flags.map(esc).join('<br>')+'</small>':'')+'</td><td>'+esc(r.client)+'</td><td>'+esc(r.pic)+'</td><td>'+esc(r.category)+'</td><td>'+esc(r.poDate||'Unknown')+'</td><td>'+money(r.amountMinor)+'</td><td><span class="spp-badge">'+esc(r.valueStatus)+'</span></td><td>'+deliveryCell(r)+'</td><td>'+r.observations+'<br><small>'+esc(r.quoteNos.join(', '))+'</small></td></tr>').join('')||'<tr><td colspan="9">'+(!data?'Data unavailable. Use Refresh data to retry.':data.records.length?'No Customer POs match the selected filters.':'No won deals found. Upload the RFQ Awarded file in Trading Performance to see Customer POs.')+'</td></tr>';
    el('records-panel').querySelector('.spp-table-wrap').scrollTop=0;
    el('page-label').textContent=tableRows.length?(page*50+1)+'–'+(page*50+visible.length)+' of '+tableRows.length:'0 records';el('prev').disabled=page===0;el('next').disabled=(page+1)*50>=tableRows.length;
  }
  async function load(){
    if(!window.lenogCanView?.('customer_po_performance'))return;const own=++generation;
    try{const response=await fetch('/api/customer-po-performance',{headers:{'X-User-Email':window.__LENOG_USER__?.email||''}}),result=await response.json();if(own!==generation)return;if(!response.ok)throw Error(result.error||'Unable to load Customer PO performance.');data=result;options();if(data.deliveryAvailable===false)el('delivery').value='';render();}
    catch(error){if(own!==generation)return;data=null;render();el('quality').textContent=error.message;}
  }
  el('more').onclick=()=>{
    el('extra').hidden=!el('extra').hidden;
    el('more').setAttribute('aria-expanded',String(!el('extra').hidden));
    el('more').textContent=el('extra').hidden?'More filters':'Fewer filters';
  };
  el('entities').onclick=e=>{if(e.target.dataset.entity){el('entity').value=e.target.dataset.entity;page=0;render();}};
  el('applied').onclick=e=>{
    const key=e.target.dataset.clear;if(!key)return;
    if(key==='month')month='';else el(key).value='';
    page=0;render();
  };
  filters.filter(key=>key!=='search').forEach(key=>el(key).addEventListener('change',()=>{
    if(['year','from','to'].includes(key))month='';
    if(key==='delivery')selectedKpi=null;
    page=0;render();
  }));
  el('search').oninput=()=>{page=0;render();};
  function reveal(){
    const panel=el('records-panel');panel.open=true;
    panel.querySelector('summary').focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  }
  el('reset').onclick=()=>{for(const key of filters)el(key).value=['year','entity'].includes(key)?'all':'';selectedKpi=null;month='';page=0;render();};
  el('kpis').onclick=event=>{const button=event.target.closest('[data-cpp-kpi]');if(!button||button.disabled)return;selectedKpi=button.dataset.cppKpi;page=0;render();reveal();};
  el('delivery-chips').onclick=event=>{const button=event.target.closest('[data-cpp-delivery]');if(!button||button.disabled)return;el('delivery').value=el('delivery').value===button.dataset.cppDelivery?'':button.dataset.cppDelivery;selectedKpi=null;page=0;render();reveal();};
  el('clear-drilldown').onclick=()=>{selectedKpi=null;page=0;render();};el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};el('refresh').onclick=load;
  for(const [view,title]of [['customer-po-performance','Customer PO Performance'],['sourcing-quotation-performance','Sourcing vs Quotation Performance']]){TITLES[view]=title;SHARED.push(view);}
  RENDERERS['customer-po-performance']=load;
  // Match the existing view routing; the reserved module has no analytics or data calls.
  RENDERERS['sourcing-quotation-performance']=()=>{};
  for(const event of ['focus','crm-po-imported'])window.addEventListener(event,()=>{if(document.getElementById('v-customer-po-performance').classList.contains('active'))load();});
  render();
})();
