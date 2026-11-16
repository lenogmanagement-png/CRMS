(function(){
  'use strict';
  const m=window.BapteecInquiry,el=id=>document.getElementById('inq-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const filters=[['enquiry','Enquiry Number'],['material','Material No'],['itemName','Item Name'],['model','Model No.'],['part','Part No.']];
  const canEdit=()=>!!window.lenogCanEdit?.('bapteec_inquiry'),canView=()=>!!window.lenogCanView?.('bapteec_inquiry');
  let records=[],finance={confirmed:false},preview=null,busy=false,editing=null,page=0,loadId=0,revealId=null,detailId=null,detailRequest=0,historyRequest=0;
  const status=(text,error=false)=>{el('status').textContent=text;el('status').classList.toggle('inq-error',error);};
  async function api(path='',options={}){
    const r=await fetch('/api/bapteec-inquiry'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}}),data=await r.json().catch(()=>({}));
    if(!r.ok){const e=new Error(data.error||'Inquiry request failed ('+r.status+').');e.status=r.status;throw e;}return data;
  }
  const json=body=>({headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const when=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):'Unavailable';
  const amount=v=>m.format(v)+(v!=null&&finance.confirmed?' '+finance.currency:'');
  const badge=r=>{const state=m.pricingStatuses.find(s=>s.id===m.pricingStatus(r,finance));return '<span class="inq-badge inq-badge-'+state.id+'">'+state.label+'</span>';};
  const summary=s=>s.added+' added · '+s.updated+' updated · '+s.unchanged+' unchanged · '+s.duplicates+' duplicate rows skipped · '+s.retained+' saved items retained';
  function lock(){for(const id of ['file','add','save','finance-save'])el(id).disabled=busy||!canEdit();el('confirm').disabled=busy||!canEdit()||!preview?.token;el('cancel').disabled=busy;el('editor-cancel').disabled=busy;}
  function options(){
    for(const [field,label]of filters){const select=el('filter-'+field),old=select.value,values=[...new Set(records.map(r=>r[field]))].sort((a,b)=>a.localeCompare(b));select.innerHTML='<option value="">All '+esc(label)+'</option>'+values.map(v=>'<option value="'+esc(JSON.stringify(v))+'">'+esc(v||'(Blank)')+'</option>').join('');select.value=values.some(v=>JSON.stringify(v)===old)?old:'';}
    if(!el('finance-details').open){el('currency').value=finance.currency||'';el('basis').value=finance.basis||'';el('tax').value=finance.taxBasis||'';el('finance-confirm').checked=false;}
  }
  function selected(){
    const filtersValue=Object.fromEntries(filters.filter(([field])=>el('filter-'+field).value).map(([field])=>[field,JSON.parse(el('filter-'+field).value)]));
    return m.select(records,{search:el('search').value,filters:filtersValue,pricing:el('filter-pricing').value,sort:el('sort').value},finance);
  }
  function render(){
    const rows=selected(),s=m.summarize(rows,finance),insights=m.insights(rows,finance),unit=finance.confirmed?finance.currency:'',money=v=>m.format(v)+(v!=null&&unit?' '+unit:'');
    const cards=[
      ['total','Total Inquiry Items',s.total.toLocaleString(),'Items in the current selection','all'],
      ['enquiries','Unique Inquiries',s.enquiries.toLocaleString(),'Grouped by Inquiry Number',null],
      ['priced','Items with Pricing',s.priced.toLocaleString(),'Both amounts provided, including zero','priced'],
      ['pending','Pending Pricing',insights.pending.toLocaleString(),'Cost or submitted price is missing','pending'],
      ['submitted','Submitted Value (priced items)',s.price!==null&&s.priced?money(s.price):finance.confirmed&&finance.basis==='per-unit'?'Per-unit basis':finance.confirmed?'No priced items':'Awaiting basis',s.price!==null?'Fully priced line totals only; incomplete items excluded.':finance.confirmed?'Totals require line totals and priced items.':'Confirm currency, amount and tax basis.',null],
      ['completion','Pricing Completion',insights.completion==null?'—':insights.completion.toFixed(1)+'%','Amount coverage; basis confirmation is separate','priced']
    ];
    el('stats').innerHTML=cards.map(([key,label,value,note,action])=>'<div class="inq-kpi" data-inq-kpi="'+key+'">'+(action?'<button type="button" data-inq-focus="'+action+'" aria-pressed="'+(action==='all'?!el('filter-pricing').value:el('filter-pricing').value===action)+'" aria-controls="inq-register">':'<div>')+'<span>'+label+'</span><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small>'+(action?'</button>':'</div>')+'</div>').join('');
    let offset=0;const stops=m.pricingStatuses.map(state=>{const from=offset;offset+=rows.length?insights.counts[state.id]/rows.length*100:0;return state.color+' '+from+'% '+offset+'%';});
    el('donut').style.background=rows.length?'conic-gradient('+stops.join(',')+')':'var(--c-border-tertiary,#e3eae6)';
    el('donut').setAttribute('aria-label','Pricing status: '+m.pricingStatuses.map(state=>state.label+' '+insights.counts[state.id]).join(', '));
    el('donut-value').textContent=insights.completion==null?'—':insights.completion.toFixed(1)+'%';el('pricing-empty').hidden=rows.length>0;
    el('status-legend').innerHTML=m.pricingStatuses.map(state=>'<button type="button" data-inq-pricing="'+state.id+'" aria-pressed="'+(el('filter-pricing').value===state.id)+'" aria-controls="inq-register"><i style="background:'+state.color+'"></i><span>'+state.label+'</span><b>'+insights.counts[state.id]+'</b></button>').join('');
    const maxCount=insights.inquiries[0]?.count||1;
    el('inquiry-chart').innerHTML=insights.inquiries.slice(0,6).map(group=>'<button type="button" class="inq-bar-row" data-inq-enquiry="'+esc(group.label)+'" aria-pressed="'+(el('filter-enquiry').value===JSON.stringify(group.label))+'" aria-controls="inq-register" aria-label="Filter inquiry '+esc(group.label)+', '+group.count+' items"><span>'+esc(group.label)+'</span><span class="inq-bar-track"><i style="width:'+group.count/maxCount*100+'%"></i></span><b>'+group.count+'</b></button>').join('')||'<p>No inquiries match the current filters.</p>';
    el('basis-title').textContent=finance.confirmed?'Financial basis confirmed':'Financial basis not yet confirmed';el('basis-card').classList.toggle('confirmed',!!finance.confirmed);
    if(!finance.confirmed){
      el('finance-note').textContent='Currency and amount basis are unconfirmed for the current records. Confirm one currency, line-total or per-unit amounts, and a matching tax basis to enable cost comparisons. Totals require line-total amounts. Reconfirm after records change.';
      el('chart').innerHTML='<div class="inq-chart-empty"><strong>Financial comparison is not available yet</strong><p>Confirm currency and amount basis before comparing Cost and Submitted Price. Pricing status and item counts remain available above.</p></div>';
    }else{
      const line=finance.basis==='line-total',priced=rows.filter(m.hasPricing),visible=priced.slice(0,50),max=Math.max(1,...visible.flatMap(r=>[Number(r.cost),Number(r.price)]));
      el('finance-note').textContent=unit+' · '+(line?'whole enquiry-item line totals':'per-unit prices')+' · '+(finance.taxBasis==='net'?'both amounts exclude tax':'both amounts include tax on the same basis')+'. '+(line?'Submitted value, Cost and Spread cover '+priced.length+' fully priced items; '+(rows.length-priced.length)+' incomplete items excluded. Estimated spread is not realized profit.':'Per-unit amounts are compared item by item. No financial totals are calculated without quantities.')+' Chart shows '+visible.length+' of '+priced.length+' fully priced items. Confirmed by '+finance.confirmedBy+' · '+when(finance.confirmedAt)+'.';
      el('chart').innerHTML=visible.length?visible.map(r=>'<div class="inq-chart-row"><button type="button" class="inq-chart-item" data-inq-detail="'+esc(r.id)+'">'+esc(r.enquiry)+'<br>'+esc(r.itemPart||r.itemName)+'<br>'+esc(r.material)+'</button><div class="inq-chart-bars" role="img" aria-label="'+esc(r.enquiry+' / '+r.itemName+': Cost '+money(r.cost)+', Submitted Price '+money(r.price))+'"><div><i class="inq-cost" style="width:'+(Number(r.cost)/max*60)+'%"></i><span>Cost '+esc(money(r.cost))+'</span></div><div><i class="inq-price" style="width:'+(Number(r.price)/max*60)+'%"></i><span>Submitted '+esc(money(r.price))+'</span></div></div></div>').join(''):'<div class="inq-chart-empty"><p>No fully priced items match the current filters.</p></div>';
    }
    el('financial-summary').innerHTML=finance.confirmed&&finance.basis==='line-total'&&s.priced?[["Cost (priced items)",s.cost],["Submitted Value (priced items)",s.price],["Estimated Price–Cost Spread",s.spread]].map(([label,value])=>'<div><span>'+label+'</span><strong>'+esc(money(value))+'</strong></div>').join(''):'';
    renderChips();
    const target=rows.findIndex(r=>r.id===revealId);if(target>=0)page=Math.floor(target/50);revealId=null;page=Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1));
    el('count').textContent=rows.length+' of '+records.length+' enquiry items · shared across all entities';
    el('register-basis').textContent=finance.confirmed?'Amounts in '+finance.currency+' · '+(finance.basis==='line-total'?'Whole inquiry-item line totals':'Per-unit prices')+' · '+(finance.taxBasis==='net'?'Excludes tax':'Includes tax')+'.':'Stored amounts are shown as entered. Currency and amount basis remain unconfirmed.';
    el('rows').innerHTML=rows.slice(page*50,page*50+50).map(r=>'<tr tabindex="0" data-inq-record="'+esc(r.id)+'" aria-label="View details for '+esc(r.enquiry+' / '+r.itemName)+'">'+m.fields.map(field=>'<td'+(['cost','price'].includes(field)?' class="inq-number"':'')+'>'+esc(['cost','price'].includes(field)?m.format(r[field]):r[field]||'—')+'</td>').join('')+'<td>'+badge(r)+'</td><td><div class="inq-row-actions"><button type="button" class="ten-act-btn" data-inq-detail="'+esc(r.id)+'">Details</button>'+(canEdit()?'<button type="button" class="ten-act-btn inq-edit" data-inq-edit="'+esc(r.id)+'">Edit</button>':'')+'<button type="button" class="ten-act-btn" data-inq-history="'+esc(r.id)+'">v'+r.version+' · History</button></div>'+(r.manualProtected?'<small class="inq-protected">Manual values protected</small>':'')+'</td></tr>').join('')||'<tr><td colspan="10"><div class="inq-table-empty"><strong>'+(records.length?'No items match your filters':'Your inquiry register is empty')+'</strong><p>'+(records.length?'Clear filters or choose a different pricing status.':'Import an Excel workbook or add an inquiry to begin.')+'</p></div></td></tr>';
    const pages=Math.max(1,Math.ceil(rows.length/50));el('page').textContent='Page '+(page+1)+' of '+pages;el('prev').disabled=page===0;el('next').disabled=page>=pages-1;
  }
  function renderChips(){
    const chips=[];
    if(el('search').value)chips.push(['search','Search: '+el('search').value]);
    for(const [field,label]of filters)if(el('filter-'+field).value)chips.push([field,label+': '+(JSON.parse(el('filter-'+field).value)||'(Blank)')]);
    if(el('filter-pricing').value)chips.push(['pricing','Pricing: '+el('filter-pricing').selectedOptions[0].textContent]);
    el('filter-chips').innerHTML=chips.map(([field,label])=>'<button type="button" class="inq-filter-chip" data-inq-clear="'+field+'" aria-label="Remove '+esc(label)+'">'+esc(label)+' <span aria-hidden="true">×</span></button>').join('');
  }
  async function load(){
    if(!canView())return false;const own=++loadId;el('refresh').disabled=true;el('refresh').textContent='Refreshing…';
    try{const [data,history]=await Promise.all([api(),api('/imports')]);if(own!==loadId)return false;records=data.records;finance=data.finance;options();render();if(el('detail').open&&detailId)renderDetails(detailId);el('imports').innerHTML=history.imports.map(i=>'<tr><td>'+esc(i.filename)+'</td><td>'+esc(i.imported_at)+'</td><td>'+esc(i.user_email)+'</td><td>'+esc(summary(i.summary))+'</td></tr>').join('')||'<tr><td colspan="4">No imports yet.</td></tr>';return true;}
    catch(e){status(e.message,true);el('count').textContent='Inquiry data unavailable. Use Refresh to retry.';return false;}
    finally{if(own===loadId){el('refresh').disabled=false;el('refresh').textContent='Refresh';}}
  }
  async function discard(){const token=preview?.token;preview=null;el('preview').hidden=true;lock();if(token)await api('/preview/'+token,{method:'DELETE'}).catch(()=>{});}
  function showPreview(){
    const s=preview.summary;el('summary').textContent=s.sourceRows+' source rows · '+s.items+' distinct items · '+s.duplicates+' duplicate rows · '+s.sourceConflicts+' competing source items · '+s.manualConflicts+' manual conflicts · '+s.invalid+' invalid rows';
    el('errors').innerHTML=preview.errors.map(e=>'<p>Row '+e.row+': '+esc(e.message)+'</p>').join('');
    el('preview-rows').innerHTML=preview.rows.map(r=>'<tr><td>'+r.variants.flatMap(v=>v.sourceRows).join(', ')+'</td><td>'+esc(r.variants[0].record.enquiry)+'</td><td>'+esc(r.variants[0].record.itemName)+'</td><td>'+(r.current?'Existing item v'+r.version:'New item')+'</td></tr>').join('');
    el('conflicts').innerHTML=preview.rows.map((r,index)=>{
      const conflict=r.variants.length>1||r.manualProtected&&r.variants.some(v=>JSON.stringify(v.record)!==JSON.stringify(r.current));if(!conflict)return '';
      const compare=[...(r.current?[{label:'Saved values',record:r.current}]:[]),...r.variants.map(v=>({label:'Excel row '+v.rowNumber,record:v.record}))];
      return '<section class="inq-conflict"><h4>'+esc(r.variants[0].record.enquiry)+' / '+esc(r.variants[0].record.itemName)+'</h4><p>'+(r.manualProtected?'Manually maintained values are protected. ':'')+(r.variants.length>1?'This workbook contains competing values for the same item. Select the source row to use.':'Compare the saved and Excel values before replacing.')+'</p><div class="inq-scroll"><table><thead><tr><th>Field</th>'+compare.map(c=>'<th>'+esc(c.label)+'</th>').join('')+'</tr></thead><tbody>'+m.fields.map((field,i)=>'<tr><td>'+esc(m.labels[i])+'</td>'+compare.map(c=>'<td>'+esc(c.record[field]??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><label>Import choice<select class="reg-inp" data-inq-conflict="'+index+'">'+(r.current?'<option value="keep">Keep saved values</option>':'<option value="">Choose an Excel row</option>')+r.variants.map(v=>'<option value="'+v.rowNumber+'">'+(r.current?'Replace with Excel row ':'Use Excel row ')+v.rowNumber+'</option>').join('')+'</select></label></section>';
    }).join('');el('preview').hidden=false;
  }
  async function savePreview(){
    const choices=[...el('conflicts').querySelectorAll('select')].map(select=>{const row=preview.rows[Number(select.dataset.inqConflict)];if(!select.value)throw new Error('Choose an Excel row for each competing item before importing.');return {key:row.key,action:select.value==='keep'?'keep':'overwrite',...(select.value==='keep'?{}:{rowNumber:Number(select.value)})};});
    status('Importing enquiry items…');
    const result=await api('/import',{method:'POST',...json({token:preview.token,confirm:true,choices})});preview=null;el('preview').hidden=true;
    const refreshed=await load();status('Import saved: '+summary(result.summary)+(refreshed?'':'. Use Refresh to reload saved records.'),!refreshed);
  }
  async function upload(file){
    if(!file||busy||!canEdit())return;busy=true;lock();await discard();
    try{if(!/\.xlsx$/i.test(file.name)||file.size>10*1024*1024)throw new Error('Choose one .xlsx workbook of at most 10 MB.');status('Reading and validating the eight enquiry fields…');preview=await api('/preview',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:file});showPreview();if(!preview.token)status('Import rejected. Correct the listed rows; no changes were saved.',true);else if(!el('conflicts').children.length)await savePreview();else status('Review the competing source values or protected manual values, then import with your choices. No changes saved yet.');}
    catch(e){status(e.message,true);}finally{busy=false;el('file').value='';lock();}
  }
  for(const [field,label]of filters){const wrapper=document.createElement('label');wrapper.innerHTML=esc(label)+'<select class="reg-inp" id="inq-filter-'+field+'"><option value="">All '+esc(label)+'</option></select>';el('filters').appendChild(wrapper);el('filter-'+field).onchange=()=>{page=0;render();};}
  const pricingLabel=document.createElement('label');pricingLabel.innerHTML='Pricing Status<select class="reg-inp" id="inq-filter-pricing"><option value="">All pricing statuses</option><option value="priced">Has both amounts</option><option value="pending">Missing pricing</option>'+m.pricingStatuses.map(s=>'<option value="'+s.id+'">'+s.label+'</option>').join('')+'</select>';el('filters').appendChild(pricingLabel);el('filter-pricing').onchange=()=>{page=0;render();};el('sort').onchange=()=>{page=0;render();};
  m.fields.forEach((field,i)=>{const label=document.createElement('label'),amount=['cost','price'].includes(field);label.innerHTML=esc(m.labels[i])+(['enquiry','itemName'].includes(field)?' *':'')+'<input class="reg-inp" id="inq-input-'+field+'" maxlength="2000"'+(['enquiry','itemName'].includes(field)?' required':'')+(amount?' inputmode="decimal" placeholder="Not provided"':'')+'>';el('form-fields').appendChild(label);});
  function openEditor(id){if(busy||!canEdit())return;editing=id?records.find(r=>r.id===id):null;if(id&&!editing){status('Refresh and try again.',true);return;}el('form').reset();el('editor-error').textContent='';el('editor-title').textContent=editing?'Edit Inquiry':'Add Inquiry';for(const f of m.fields)el('input-'+f).value=editing?.[f]??'';el('editor').showModal();el('input-enquiry').focus();}
  el('add').onclick=()=>openEditor();
  el('form').onsubmit=async event=>{
    event.preventDefault();if(busy||!canEdit()||!el('form').reportValidity())return;
    let input;try{input=m.record(Object.fromEntries(m.fields.map(f=>[f,el('input-'+f).value])));}catch(e){el('editor-error').textContent=e.message;return;}
    if(editing)input.version=editing.version;busy=true;lock();el('editor-error').textContent='';
    try{const result=await api('/records'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',...json(input)});el('editor').close();revealId=result.id;const refreshed=await load();status((result.changed?'Inquiry item saved. Revision history updated.':'No changes to save.')+(refreshed?' Current filters still apply.':' Use Refresh to reload saved records.'),!refreshed);}
    catch(e){el('editor-error').textContent=e.message;if(e.status===409)await load();}finally{busy=false;lock();}
  };
  el('editor-cancel').onclick=()=>{if(!busy)el('editor').close();};el('editor').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  function historyMarkup(history,compact=false){
    if(!history.length)return '<p>No version history is available for this item.</p>';
    return history.map((h,index)=>{
      const previous=history[index+1],changed=previous?m.fields.filter(f=>h.data[f]!==previous.data[f]).map(f=>m.labels[m.fields.indexOf(f)]):[];
      const heading='v'+h.version+' · '+when(h.created_at),source=h.source_type==='manual'?'Manual change':h.source_type==='excel'?'Excel import · row '+h.source_row:'Recorded revision';
      const body='<p>'+esc(h.user_email)+' · '+esc(source)+'</p><p>'+esc(previous?(changed.length?'Changed: '+changed.join(', '):'No field changes recorded.'):'Initial recorded version')+'</p><dl class="inq-detail-grid">'+m.fields.map((f,i)=>'<dt>'+esc(m.labels[i])+'</dt><dd>'+esc(['cost','price'].includes(f)?m.format(h.data[f]):h.data[f]||'—')+'</dd>').join('')+'</dl>';
      return compact?'<details class="inq-timeline-item"><summary>'+esc(heading)+'</summary>'+body+'</details>':'<section><h4>'+esc(heading)+'</h4>'+body+'</section>';
    }).join('');
  }
  async function openHistory(id){
    const own=++historyRequest;el('history').showModal();el('history-content').textContent='Loading version history…';
    try{const data=await api('/records/'+encodeURIComponent(id)+'/history');if(own!==historyRequest||!el('history').open)return;el('history-content').innerHTML=historyMarkup(data.history);}catch(e){if(own===historyRequest)el('history-content').textContent=e.message;}
  }
  function openDetails(id){
    if(!records.some(r=>r.id===id))return;detailId=id;
    if(!el('detail').open)el('detail').showModal();renderDetails(id);
  }
  async function renderDetails(id){
    const own=++detailRequest,r=records.find(r=>r.id===id);if(!r){el('detail-content').textContent='This item is no longer in the current list. Refresh to try again.';return;}
    el('detail-title').textContent=r.enquiry;el('detail-subtitle').textContent=r.itemName+' · v'+r.version;
    const overview=m.identity.map((field,i)=>'<dt>'+esc(m.labels[i])+'</dt><dd>'+esc(r[field]||'—')+'</dd>').join('');
    const spread=finance.confirmed&&m.hasPricing(r)?m.summarize([r],{...finance,basis:'line-total'}).spread:null;
    const basis=finance.confirmed?finance.currency+' · '+(finance.basis==='line-total'?'Whole item line total':'Per-unit amounts')+' · '+(finance.taxBasis==='net'?'Excludes tax':'Includes tax'):'Currency and amount basis unconfirmed';
    el('detail-content').innerHTML='<div class="inq-detail-section"><h4>Overview</h4><dl class="inq-detail-grid">'+overview+'</dl></div><div class="inq-detail-section"><h4>Pricing</h4>'+badge(r)+'<dl class="inq-detail-grid"><dt>Cost</dt><dd>'+esc(amount(r.cost))+'</dd><dt>Submitted Price</dt><dd>'+esc(amount(r.price))+'</dd><dt>Difference / spread</dt><dd>'+(spread==null?'Unavailable':esc(amount(spread)))+'</dd><dt>Currency / basis</dt><dd>'+esc(basis)+'</dd></dl><p>'+(spread==null?finance.confirmed?'Provide both amounts to calculate a difference.':'Confirm financial basis to enable a price–cost comparison.':(finance.basis==='per-unit'?'Per-unit difference; quantities are not available for a line total.':'Submitted Price minus Cost for this item.')+' Estimated spread is not realized profit.')+'</p></div><div class="inq-detail-section"><h4>Remarks</h4><p>The current inquiry source does not include a remarks field.</p>'+(r.manualProtected?'<p>Manual values are protected during imports. Replacements require an explicit choice.</p>':'')+'</div><div class="inq-detail-section"><h4>Audit &amp; History</h4><dl class="inq-detail-grid"><dt>Created</dt><dd>'+esc(when(r.createdAt))+'</dd><dt>Last updated</dt><dd>'+esc(when(r.updatedAt))+'</dd><dt>Updated by</dt><dd id="inq-detail-author">Loading…</dd><dt>Current version</dt><dd>v'+r.version+'</dd></dl><div id="inq-detail-history" aria-live="polite">Loading version history…</div></div><div class="inq-detail-actions">'+(canEdit()?'<button type="button" class="ten-act-btn primary inq-edit" data-inq-edit="'+esc(r.id)+'">Edit Inquiry</button>':'')+'<button type="button" class="ten-act-btn" data-inq-history="'+esc(r.id)+'">View History</button></div>';
    try{const data=await api('/records/'+encodeURIComponent(id)+'/history');if(own!==detailRequest||!el('detail').open||detailId!==id)return;const latest=data.history.find(h=>h.version===r.version);el('detail-author').textContent=latest?.user_email||'Not available in version history';el('detail-history').innerHTML=historyMarkup(data.history,true);if(data.history[0]&&data.history[0].version!==r.version)el('detail-history').insertAdjacentHTML('afterbegin','<p class="inq-error">This item has a newer version. Close details and Refresh to see the latest values.</p>');}
    catch(e){if(own===detailRequest&&el('detail').open){el('detail-author').textContent='Unavailable';el('detail-history').textContent='Version history could not be loaded. '+e.message;}}
  }
  const recordAction=event=>{
    const edit=event.target.closest('[data-inq-edit]');if(edit){openEditor(edit.dataset.inqEdit);return;}
    const history=event.target.closest('[data-inq-history]');if(history){openHistory(history.dataset.inqHistory);return;}
    const detail=event.target.closest('[data-inq-detail]')||event.target.closest('[data-inq-record]');if(detail)openDetails(detail.dataset.inqDetail||detail.dataset.inqRecord);
  };
  el('rows').onclick=recordAction;el('detail-content').onclick=recordAction;el('chart').onclick=recordAction;
  el('rows').onkeydown=event=>{if((event.key==='Enter'||event.key===' ')&&event.target.matches('[data-inq-record]')){event.preventDefault();openDetails(event.target.dataset.inqRecord);}};
  el('detail-close').onclick=()=>el('detail').close();el('detail').addEventListener('close',()=>{detailId=null;++detailRequest;});
  el('history-close').onclick=()=>el('history').close();el('history').addEventListener('close',()=>++historyRequest);
  function setPricing(value){el('filter-pricing').value=el('filter-pricing').value===value?'':value;page=0;render();}
  el('stats').onclick=event=>{const button=event.target.closest('[data-inq-focus]');if(!button)return;setPricing(button.dataset.inqFocus==='all'?'':button.dataset.inqFocus);};
  el('status-legend').onclick=event=>{const button=event.target.closest('[data-inq-pricing]');if(button)setPricing(button.dataset.inqPricing);};
  el('inquiry-chart').onclick=event=>{const button=event.target.closest('[data-inq-enquiry]');if(!button)return;const next=JSON.stringify(button.dataset.inqEnquiry);el('filter-enquiry').value=el('filter-enquiry').value===next?'':next;page=0;render();};
  el('filter-chips').onclick=event=>{const button=event.target.closest('[data-inq-clear]');if(!button)return;const field=button.dataset.inqClear;el(field==='search'?'search':'filter-'+field).value='';page=0;render();};
  el('search').oninput=()=>{page=0;render();};el('reset').onclick=()=>{el('search').value='';filters.forEach(([f])=>el('filter-'+f).value='');el('filter-pricing').value='';page=0;render();};el('refresh').onclick=load;el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};
  el('file').onchange=event=>upload(event.target.files[0]);el('drop').ondragover=event=>{event.preventDefault();if(!busy&&canEdit())el('drop').classList.add('dragging');};el('drop').ondragleave=()=>el('drop').classList.remove('dragging');el('drop').ondrop=event=>{event.preventDefault();el('drop').classList.remove('dragging');if(event.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}upload(event.dataTransfer.files[0]);};
  el('confirm').onclick=async()=>{if(busy||!preview?.token||!canEdit())return;busy=true;lock();try{await savePreview();}catch(e){status(e.message,true);}finally{busy=false;lock();}};el('cancel').onclick=()=>{if(!busy){discard();status('Import cancelled. Nothing saved.');}};
  el('finance-form').onsubmit=async event=>{
    event.preventDefault();if(busy||!canEdit()||!el('finance-form').reportValidity())return;busy=true;lock();
    try{finance=await api('/finance',{method:'PUT',...json({confirmed:el('finance-confirm').checked,currency:el('currency').value,basis:el('basis').value,taxBasis:el('tax').value,version:finance.version,recordRevision:finance.recordRevision})});el('finance-details').open=false;options();render();status('Financial basis confirmed for the current records.');}
    catch(e){status(e.message,true);}finally{busy=false;lock();}
  };
  SHARED.push('bapteec-inquiry');curEntity['bapteec-inquiry']='all';TITLES['bapteec-inquiry']='BAPTEEC Inquiry';RENDERERS['bapteec-inquiry']=load;
  function sync(){if(!document.hidden&&document.getElementById('v-bapteec-inquiry').classList.contains('active')&&!busy&&!preview&&!el('editor').open&&!el('detail').open&&!el('history').open&&!el('finance-details').open)load();}
  window.addEventListener('focus',sync);setInterval(sync,30000);lock();
})();
