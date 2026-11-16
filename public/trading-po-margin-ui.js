(function(){
  'use strict';
  const el=id=>document.getElementById('po-margin-'+id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const decimalMinor=value=>{const n=BigInt(value),absolute=n<0n?-n:n;return (n<0n?'-':'')+(absolute/100n).toString()+'.'+(absolute%100n).toString().padStart(2,'0');};
  const money=value=>value==null?'—':'RM '+decimalMinor(value).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  const canEdit=()=>!!window.lenogCanEdit?.('trading_performance');
  let activeFilters={},data=null,generation=0,record=null,reviewToken=null,reviewGeneration=0,dialogGeneration=0,busy=false;
  async function api(path='',options={}){
    const response=await fetch('/api/trading-po-margin'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});
    const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'PO margin request failed ('+response.status+').');return result;
  }
  const post=(path,body)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  function options(id,values,label){
    const current=el(id).value,available=[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    el(id).innerHTML='<option value="">'+label+'</option>'+available.map(value=>'<option value="'+esc(value)+'">'+esc(value)+'</option>').join('');
    el(id).value=available.includes(current)?current:'';
  }
  const sourceMoney=row=>row.type==='supplier'?String(row.sourceAmount??'Not supplied'):String(row.sourceAmount??'Not supplied')+' · currency unverified';
  function sourceCells(row){return '<td>'+esc(row.type==='customer'?'Customer':'Supplier')+'</td><td>'+esc(row.entity.toUpperCase())+'</td><td>'+esc(row.customer)+'<br>'+esc(row.supplier||'')+'</td><td>'+esc(row.type==='supplier'?row.supplierPo||'No Supplier PO':row.customerPo||'No Customer PO')+'<br>'+esc(row.jobNo||'')+'<br>'+esc(row.quoteNo||'')+'</td><td>'+esc(sourceMoney(row))+'</td>';}
  const provisional=()=>el('view').value==='provisional';
  const viewLabel=()=>provisional()?'Estimated Margin · Provisional':'Estimated Margin · Verified';
  const normalize=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
  const poKey=row=>JSON.stringify([row.entity,normalize(row.customerPo)]);
  function poOptions(customers){
    const current=el('po').value,search=normalize(el('po-search').value),choices=new Map();
    for(const row of customers)if(row.poReferences?.length)choices.set(poKey(row),row);
    const available=[...choices].sort((a,b)=>a[1].customerPo.localeCompare(b[1].customerPo));
    const matching=available.filter(([,row])=>normalize(row.customerPo).includes(search));
    const visible=available.filter(([key,row])=>key===current||normalize(row.customerPo).includes(search));
    el('po').innerHTML='<option value="">All Customer POs</option>'+visible.map(([key,row])=>'<option value="'+esc(key)+'">'+esc(row.customerPo)+' · '+esc(row.entity.toUpperCase())+'</option>').join('');
    el('po').value=choices.has(current)?current:'';
    el('po-results').textContent=search?matching.length+' matching PO numbers':'';
  }
  function renderDoughnut(sales=null,cost=null){
    const profit=sales==null?null:sales-cost,hasShares=sales>0&&profit>=0;
    const percent=sales>0?(profit/sales*100).toFixed(2)+'%':'—';
    const costShare=hasShares?cost/sales*100:0;
    const title=viewLabel()+' · supplier costs versus estimated profit';
    const status=sales==null?'No financially eligible groups for these filters. Review outstanding checks below.':profit<0?'Estimated loss: '+money(-profit)+'. Costs exceed sales; a costs/profit share cannot represent a loss.':sales===0?'Zero sales; margin percentage is unavailable.':'Eligible sales '+money(sales)+' · gross margin '+percent;
    const segments=hasShares?'<circle class="po-margin-doughnut-cost" pathLength="100" cx="60" cy="60" r="43" stroke-dasharray="'+costShare+' '+(100-costShare)+'"><title>Supplier costs '+money(cost)+'</title></circle><circle class="po-margin-doughnut-profit" pathLength="100" cx="60" cy="60" r="43" stroke-dasharray="'+(100-costShare)+' '+costShare+'" stroke-dashoffset="'+(-costShare)+'"><title>Estimated profit '+money(profit)+'</title></circle>':'';
    el('doughnut').innerHTML='<svg viewBox="0 0 120 120" role="img" aria-label="'+esc(title+'. '+status)+'"><circle class="po-margin-doughnut-track" cx="60" cy="60" r="43"/>'+segments+'<text x="60" y="64" text-anchor="middle">'+(sales==null?'—':profit<0?'Loss':percent)+'</text></svg><div><strong>'+esc(title)+'</strong><div class="po-margin-doughnut-legend"><span><i class="po-margin-cost-key"></i>Supplier costs <b>'+money(cost)+'</b></span><span><i class="po-margin-profit-key"></i>Estimated '+(profit<0?'loss':'profit')+' <b>'+money(profit<0?-profit:profit)+'</b></span></div><p>'+esc(status)+'</p></div>';
  }
  function renderFinancialChecks(groups){
    el('financial-audit').hidden=false;
    const verifiedIds=new Set(data.comparison.map(g=>g.customerId));
    const eligible=groups.filter(g=>provisional()?g.eligible:verifiedIds.has(g.customerId)).length;
    if(groups.length&&!eligible)el('financial-audit').open=true;
    el('financial-audit-summary').textContent='Financial review: '+eligible+' of '+groups.length+' reference-matched groups '+(provisional()?'included in estimates':'verified')+'; outstanding verification checks below';
    const checks=new Map();
    for(const group of groups)for(const check of group.financialChecks||[]){
      if(check.resolved)continue;
      if(!checks.has(check.key))checks.set(check.key,{...check,groups:0});
      checks.get(check.key).groups++;
    }
    el('financial-checks').innerHTML=checks.size?[...checks.values()].map(c=>'<tr><td>'+esc(c.label)+'</td><td>'+c.groups+' of '+groups.length+'</td><td>'+esc(c.required)+'</td></tr>').join(''):'<tr><td colspan="3">'+(groups.length?'Financial checks are resolved. Any remaining reference, revision or allocation conflicts are listed against the POs below.':'No reference-matched groups for these filters.')+'</td></tr>';
  }
  function clearTotals(){renderDoughnut();for(const id of ['sales','cost','rm','percent'])el(id).textContent='—';el('chart-empty').textContent='No eligible values are available for '+viewLabel()+'.';el('chart-empty').setAttribute('aria-label','No eligible values are available for '+viewLabel()+'.');}
  function render(){
    if(!data){clearTotals();el('financial-audit').hidden=true;return;}
    const view=provisional()?data.estimated:data;
    el('view-label').textContent=viewLabel()+(provisional()?' · MYR stored amounts; tax basis unconfirmed':' · MYR excluding identified SST');
    const entity=el('entity').value,allCustomers=view.customerRecords.filter(row=>entity==='all'||row.entity===entity),allSuppliers=view.supplierRecords.filter(row=>entity==='all'||row.entity===entity);
    options('customer',[...allCustomers,...allSuppliers].map(row=>row.customer),'All customers');
    const customer=el('customer').value;
    poOptions(allCustomers.filter(row=>!customer||row.customer===customer));
    const po=el('po').value;
    const customers=allCustomers.filter(row=>(!customer||row.customer===customer)&&(!po||poKey(row)===po)),ids=new Set(customers.map(row=>row.id));
    const comparison=view.comparison.filter(row=>ids.has(row.customerId));
    const linkedSuppliers=new Set(comparison.flatMap(row=>row.supplierCosts.map(cost=>cost.supplierId)));
    const suppliers=allSuppliers.filter(row=>linkedSuppliers.has(row.id)||((!customer||row.customer===customer||row.candidates.some(c=>ids.has(c.id)))&&(!po||row.candidates.some(c=>ids.has(c.id)))));
    if(comparison.length){
      const sales=comparison.reduce((n,row)=>n+row.salesMinor,0),cost=comparison.reduce((n,row)=>n+row.costMinor,0),profit=sales-cost;
      renderDoughnut(sales,cost);
      el('sales').textContent=money(sales);el('cost').textContent=money(cost);el('rm').textContent=money(profit);
      el('percent').textContent=sales>0?(profit/sales*100).toFixed(2)+'%':'—';
      const max=Math.max(sales,cost,1);
      el('chart-empty').innerHTML=[['Sales',sales,''],['Costs',cost,' cost']].map(([label,value,kind])=>'<div class="po-margin-bars"><span>'+label+'</span><div class="po-margin-bar-track"><div class="po-margin-bar'+kind+'" style="width:'+(value/max*100)+'%"></div></div><strong>'+money(value)+'</strong></div>').join('');
      el('chart-empty').setAttribute('aria-label',viewLabel()+' MYR sales '+money(sales)+' versus costs '+money(cost));
    }else clearTotals();
    const displayed=provisional()?view.matchedGroups.filter(row=>ids.has(row.customerId)):comparison;
    renderFinancialChecks(data.estimated.matchedGroups.filter(row=>ids.has(row.customerId)));
    el('matched-count').textContent='('+displayed.length+')';
    el('matched').innerHTML=displayed.length?displayed.map(row=>'<tr><td>'+esc(row.entity.toUpperCase())+'</td><td>'+esc(row.customer)+'<br>'+esc(row.jobNo||'—')+'</td><td>'+esc(row.customerPo)+'<br>'+esc(row.quoteNo)+'<br><strong>'+esc(row.verification||(provisional()?'Provisional':'Verified'))+'</strong>'+'</td><td>'+money(row.salesMinor)+'</td><td>'+money(row.costMinor)+'</td><td>'+money(row.marginMinor)+'</td><td>'+(row.marginPercent==null?'—':row.marginPercent.toFixed(2)+'%')+'</td><td>'+row.supplierCosts.map(cost=>esc(cost.supplierPo)+' · '+money(cost.amountMinor)+(provisional()?' · '+esc(cost.basis.join(' + ')):'')).join('<br>')+(provisional()&&row.reasons.length?'<br><strong>Excluded:</strong> '+row.reasons.map(esc).join('<br>'):'')+'</td></tr>').join(''):'<tr><td colspan="8">No eligible matched groups for these filters.</td></tr>';
    const all=[...customers,...suppliers];
    el('review-count').textContent='('+all.length+')';
    el('review-records').innerHTML=all.length?all.map(row=>'<tr>'+sourceCells(row)+'<td>'+esc(row.review?row.review.valid?row.review.decision:'Stale review':provisional()?'Provisional stored amount':'Unverified')+(row.eligible?' · included':' · excluded')+'</td><td><button class="ten-act-btn'+(canEdit()?'':'')+'" data-margin-review="'+row.type+'|'+esc(row.id)+'">'+(canEdit()?'Review':'View review')+'</button></td></tr>').join(''):'<tr><td colspan="7">Upload Customer and Supplier PO masterlists to start verification.</td></tr>';
    const excluded=all.filter(row=>row.reasons.length);
    el('excluded-count').textContent='('+excluded.length+')';
    el('excluded').innerHTML=excluded.length?excluded.map(row=>'<tr>'+sourceCells(row)+'<td>'+row.reasons.map(esc).join('<br>')+'</td></tr>').join(''):'<tr><td colspan="6">No excluded observations for these filters.</td></tr>';
    const importNotices=[...data.duplicateImports.map(i=>i.count+' exact duplicate rows skipped in '+i.type+' import '+i.filename),...(data.importWarnings||[]).map(i=>i.invalid+' invalid source rows were not stored or included in '+i.type+' import '+i.filename)];
    el('duplicates').textContent=importNotices.length?importNotices.join(' · '):'Importers prevent exact duplicate observations from being stored twice.';
    el('status').textContent=provisional()?view.counts.customers+' Customer POs and '+view.counts.suppliers+' Supplier POs loaded from the CRM. '+displayed.length+' reliably matched groups for these filters; '+comparison.length+' eligible for Estimated Margin. '+(customers.length-comparison.length)+' Customer PO observations excluded / unmatched or ambiguous. Overall margin is weighted: total estimated profit ÷ total eligible sales. Provisional amounts assume the Customer import MYR default and whole PO values; tax, final status and cost completeness are unconfirmed. Revisions, overlapping totals, ambiguous links and unknown/foreign currency without verified conversion are excluded. Missing costs are never zero.':comparison.length?comparison.length+' verified matched sales groups. Totals include only confirmed MYR net values and explicit cost allocations; overall margin uses aggregate totals.':
      data.sources.customer==='missing'||data.sources.supplier==='missing'?'Customer and Supplier masterlists are required. Unmatched or unverified values remain excluded.':'No verified matched groups for these filters. Review values, status, currency, SST, references and allocations to include eligible comparisons.';
  }
  window.loadTradingPOMargin=async function(entity,filters){
    if(filters)activeFilters={...filters};
    if(!window.lenogCanView?.('trading_performance'))return;
    if(['all','lsb','lsk','sp'].includes(entity))el('entity').value=entity;
    const own=++generation;
    try{const result=await api('?'+new URLSearchParams(activeFilters));if(own!==generation)return;data=result;render();}
    catch(error){if(own!==generation)return;data=null;clearTotals();el('financial-audit').hidden=true;el('status').textContent=error.message;el('review-records').innerHTML='<tr><td colspan="7">'+esc(error.message)+'</td></tr>';el('excluded').innerHTML='';el('matched').innerHTML='';}
  };
  function invalidate(){
    const old=reviewToken;reviewToken=null;reviewGeneration++;el('review-confirm-wrap').hidden=true;el('review-output').hidden=true;el('review-confirm-check').checked=false;el('review-save').disabled=true;
    el('value-estimate').textContent='';
    if(old)api('/review/preview/'+encodeURIComponent(old),{method:'DELETE'}).catch(()=>{});
  }
  function lock(value){
    busy=value;el('review-form').querySelectorAll('input,select,textarea,button').forEach(control=>{control.disabled=value||!canEdit();});
    el('review-close').disabled=value;el('review-save').disabled=value||!reviewToken||!el('review-confirm-check').checked||!canEdit();
  }
  function refs(){return [...new Set(el('po-refs').value.split(/[&,;]|\bAND\b/i).map(v=>v.trim()).filter(Boolean))];}
  function bundleFields(){
    const current=new Map([...el('bundle-allocations').querySelectorAll('[data-bundle-ref]')].map(input=>[input.dataset.bundleRef,input.value]));
    const references=refs();el('bundle-fields').hidden=record?.type!=='customer'||references.length<2;
    el('bundle-allocations').innerHTML=record?.type==='customer'?references.map(ref=>'<label class="po-margin-allocation">'+esc(ref)+' <input class="reg-inp" data-bundle-ref="'+esc(ref)+'" inputmode="decimal" placeholder="Verified sales allocation" value="'+esc(current.get(ref)||'')+'"></label>').join(''):'';
  }
  function visibility(){
    el('value-fields').hidden=el('decision').value!=='verified';
    el('sst-field').hidden=el('tax').value!=='includes_sst';
    const foreign=!!el('currency').value.trim()&&el('currency').value.trim().toUpperCase()!=='MYR';
    for(const id of ['fx-field','fx-date-field','fx-evidence-field'])el(id).hidden=!foreign;
    el('allocation-ref-field').hidden=record?.type!=='customer'||el('scope').value!=='allocation';
    el('bundle-fields').hidden=record?.type!=='customer'||refs().length<2;
  }
  function addLink(link={}){
    const choices=data.customerRecords.filter(c=>c.entity===record.entity),candidates=new Set(record.candidates.map(c=>c.id));
    choices.sort((a,b)=>Number(candidates.has(b.id))-Number(candidates.has(a.id))||String(a.jobNo).localeCompare(String(b.jobNo)));
    const div=document.createElement('div');div.className='po-margin-allocation';div.dataset.marginLink='';
    div.innerHTML='<select class="reg-sel" data-link-customer><option value="">Choose Customer PO group</option>'+choices.map(c=>'<option value="'+esc(c.id)+'" data-source-tag="'+esc(c.sourceTag)+'" data-reference-tag="'+esc(c.referenceTag)+'"'+(link.customerId===c.id?' selected':'')+'>'+esc(c.customer)+' · '+esc(c.customerPo||'No PO')+' · '+esc(c.jobNo||'No job')+' · '+esc(c.quoteNo||'No quote')+' · '+esc(c.id.slice(0,8))+'</option>').join('')+'</select><select class="reg-sel" data-link-basis>'+[['','Confirm match basis'],['po_quote','PO and quote agree'],['po','Verified PO reference'],['quote','Verified quote reference'],['job','Verified job reference'],['manual','Documented manual mapping']].map(([value,label])=>'<option value="'+value+'"'+(link.basis===value?' selected':'')+'>'+label+'</option>').join('')+'</select><input class="reg-inp" data-link-amount inputmode="decimal" placeholder="Allocated net MYR (optional for one link)" value="'+esc(link.amountMinor==null?'':decimalMinor(link.amountMinor))+'"><input class="reg-inp" data-link-reference placeholder="Reliable reference / document for manual mapping" value="'+esc(link.reference||'')+'"><button class="ten-act-btn" type="button" data-link-remove>Remove</button>';
    div.querySelector('[data-link-remove]').addEventListener('click',()=>{div.remove();invalidate();});el('links').appendChild(div);
  }
  async function openReview(type,id){
    record=(type==='customer'?data.customerRecords:data.supplierRecords).find(row=>row.id===id);if(!record)return;
    invalidate();const own=++dialogGeneration;el('review-dialog').showModal();el('review-form').reset();el('review-error').textContent='';el('review-history').textContent='Loading review history…';
    el('review-title').textContent=(type==='customer'?'Customer':'Supplier')+' PO margin review';
    el('review-source').textContent='Original '+type+' observation · '+record.entity.toUpperCase()+' · source revision '+record.revision+'\nCustomer: '+record.customer+(record.supplier?' · Supplier: '+record.supplier:'')+'\n'+(record.customerPo||'No Customer PO')+' · '+(record.supplierPo||record.jobNo||'')+' · '+(record.quoteNo||'')+'\nOriginal amount: '+sourceMoney(record)+'\n'+record.reasons.join('\n')+'\nImported source values are never changed by a margin review.';
    const previous=record.review?.valid?record.review.details:{};
    el('decision').value=record.review?.valid?record.review.decision:'';
    el('evidence').value=previous.evidence||'';el('amount').value=previous.amountDecimal??record.sourceAmountDecimal??'';
    el('currency').value=previous.currency??record.sourceCurrency??'';el('tax').value=previous.taxBasis||'';el('sst').value=previous.sstDecimal??'';
    el('fx').value=previous.currency&&previous.currency!=='MYR'?previous.fxRate||'':'';el('fx-date').value=previous.fxDate||'';el('fx-evidence').value=previous.fxEvidence||'';
    el('reference-basis').value=previous.referenceBasis||'';el('po-refs').value=(previous.verifiedPoReferences||record.poReferences).join(', ');
    el('verified-job').value=previous.verifiedJobNo||record.jobNo||'';
    el('scope').innerHTML='<option value="">Confirm scope</option>'+(type==='customer'?'<option value="po_total">One PO / bundle total, counted once</option><option value="allocation">Separate verified sales allocation</option>':'<option value="whole_po">Whole supplier cost to one group</option><option value="allocated">Explicitly allocated supplier cost</option>');
    el('scope').value=previous.scope||'';el('allocation-ref').value=previous.allocationReference||'';
    el('bundle-allocations').innerHTML='';bundleFields();for(const allocation of previous.poAllocations||[]){const input=[...el('bundle-allocations').querySelectorAll('input')].find(i=>i.dataset.bundleRef===allocation.poReference);if(input)input.value=allocation.amountDecimal;}
    el('links').innerHTML='';el('links-fields').hidden=type!=='supplier';el('costs-check-field').hidden=type!=='customer';
    if(type==='supplier'){if(previous.links?.length)previous.links.forEach(addLink);else addLink(record.candidates.length===1?{customerId:record.candidates[0].id}:{});}
    visibility();lock(false);
    try{const result=await api('/reviews/'+type+'/'+encodeURIComponent(id));if(own!==dialogGeneration)return;el('review-history').textContent=result.reviews.length?JSON.stringify(result.reviews,null,2):'No saved margin review. Source observations remain unverified.';}
    catch(error){if(own===dialogGeneration)el('review-history').textContent=error.message;}
  }
  function reviewBody(){
    const details={evidence:el('evidence').value,amountDecimal:el('amount').value,currency:el('currency').value,taxBasis:el('tax').value,
      sstDecimal:el('sst').value,fxRate:el('fx').value,fxDate:el('fx-date').value,fxEvidence:el('fx-evidence').value,
      scope:el('scope').value,referenceBasis:el('reference-basis').value,verifiedPoReferences:refs(),verifiedJobNo:el('verified-job').value,
      allocationReference:el('allocation-ref').value,activeConfirmed:el('active-check').checked,amountConfirmed:el('amount-check').checked,
      referencesConfirmed:el('reference-check').checked,costsCompleteConfirmed:el('costs-check').checked,
      poAllocations:[...el('bundle-allocations').querySelectorAll('[data-bundle-ref]')].map(input=>({poReference:input.dataset.bundleRef,amountDecimal:input.value})),
      links:[...el('links').querySelectorAll('[data-margin-link]')].map(div=>{const selected=div.querySelector('[data-link-customer]').selectedOptions[0],id=selected?.value;return {customerId:id,customerSourceTag:selected?.dataset.sourceTag,customerReferenceTag:selected?.dataset.referenceTag,
        basis:div.querySelector('[data-link-basis]').value,amountMYR:div.querySelector('[data-link-amount]').value,reference:div.querySelector('[data-link-reference]').value};})};
    return {type:record.type,id:record.id,sourceTag:record.sourceTag,decision:el('decision').value,details};
  }
  async function previewReview(event){
    event.preventDefault();if(busy||!canEdit()||!record)return;invalidate();const own=reviewGeneration;lock(true);el('review-error').textContent='';
    try{const result=await post('/review/preview',reviewBody());if(own!==reviewGeneration)return;reviewToken=result.token;el('review-output').textContent='Decision: '+result.proposal.decision+'\n'+(result.proposal.decision==='verified'?'Verified net value: '+money(result.proposal.details.netMinor)+'\n'+(result.proposal.details.links||[]).map(link=>'Customer group '+link.customerId.slice(0,8)+': '+money(link.amountMinor)).join('\n'):'Excluded from calculations. No imported value is changed.')+'\n'+result.notice;el('review-output').hidden=false;el('review-confirm-wrap').hidden=false;}
    catch(error){el('review-error').textContent=error.message;}
    finally{lock(false);}
  }
  async function saveReview(){
    if(busy||!reviewToken||!canEdit()||!el('review-confirm-check').checked)return;lock(true);el('review-error').textContent='';
    try{const result=await post('/review',{token:reviewToken,confirm:true});reviewToken=null;generation++;data=TradingPerformance.scopeMargin(result,activeFilters);render();el('review-dialog').close();}
    catch(error){el('review-error').textContent=error.message;}
    finally{lock(false);}
  }
  ['view','entity','customer','po'].forEach(id=>el(id).addEventListener('change',render));el('po-search').addEventListener('input',render);el('refresh').addEventListener('click',()=>window.loadTradingPOMargin());
  el('review-records').addEventListener('click',event=>{const button=event.target.closest('[data-margin-review]');if(button&&!busy){const [type,id]=button.dataset.marginReview.split('|');openReview(type,id);}});
  el('review-form').addEventListener('submit',previewReview);el('review-save').addEventListener('click',saveReview);
    el('review-form').addEventListener('input',event=>{if(event.target.id==='po-margin-review-confirm-check'){el('review-save').disabled=busy||!reviewToken||!event.target.checked;return;}if(!busy){invalidate();if(event.target.id==='po-margin-po-refs')bundleFields();visibility();}});
  el('review-form').addEventListener('change',event=>{if(event.target.id!=='po-margin-review-confirm-check'&&!busy){invalidate();visibility();}});
  el('add-link').addEventListener('click',()=>{if(!busy){addLink();invalidate();}});
  el('value-preview').addEventListener('click',async()=>{
    if(busy||!record||!canEdit())return;lock(true);el('review-error').textContent='';
    try{const result=await post('/review/value-preview',reviewBody());el('value-estimate').textContent='Net MYR amount: '+money(result.value.netMinor)+'. '+result.notice;}
    catch(error){el('review-error').textContent=error.message;}finally{lock(false);}
  });
  el('review-close').addEventListener('click',()=>{if(!busy)el('review-dialog').close();});el('review-dialog').addEventListener('close',()=>{dialogGeneration++;invalidate();record=null;});
  window.addEventListener('crm-po-imported',()=>window.loadTradingPOMargin());
  window.addEventListener('focus',()=>window.loadTradingPOMargin());
  window.addEventListener('crm-po-updated',()=>window.loadTradingPOMargin());
  setInterval(()=>{if(getComputedStyle(document.getElementById('t-overlay')).display!=='none'&&!document.hidden)window.loadTradingPOMargin();},30000);
})();
