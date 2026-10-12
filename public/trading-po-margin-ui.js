(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let data=null,generation=0;
  const money=(v,currency)=>v==null?'—':`${currency==='MYR'?'RM':esc(currency)} ${(v/100).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  function options(id,values,label){
    const select=el(id),current=select.value;
    select.innerHTML=`<option value="">${label}</option>`+[...new Set(values.filter(Boolean))].sort().map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
    if([...select.options].some(o=>o.value===current))select.value=current;
  }
  function render(){
    if(!data)return;
    const entity=el('po-margin-entity').value;
    const available=data.excludedCustomerRecords.filter(r=>entity==='all'||r.entity===entity);
    options('po-margin-customer',available.map(r=>r.customer),'All customers');
    const customer=el('po-margin-customer').value;
    options('po-margin-job',available.filter(r=>!customer||r.customer===customer).map(r=>r.jobNo),'All jobs');
    const job=el('po-margin-job').value;
    const records=available.filter(r=>(!customer||r.customer===customer)&&(!job||r.jobNo===job));
    // Missing prerequisites stay distinct from an actual zero margin.
    el('po-margin-status').textContent=data.sources.supplier==='missing'
      ?'Supplier PO masterlist is not available. PO amount scope and matching references also require confirmation.'
      :'Supplier PO column mappings, matching references and PO amount scope require confirmation.';
    el('po-margin-chart-empty').textContent='Sales versus purchasing-cost bars will appear after both masterlist sources and matching rules are verified.';
    el('po-margin-excluded-count').textContent=records.length+' Customer PO observations awaiting reconciliation; excluded from calculated totals.';
    el('po-margin-excluded').innerHTML=records.length?records.map(r=>`<tr><td>${esc(r.entity.toUpperCase())}</td><td>${esc(r.customer)}</td><td>${esc(r.jobNo||'—')}</td><td>${esc(r.customerPo)}</td><td>${esc(r.quoteNo||'—')}</td><td>${money(r.proposedValueMinor,r.currency)}</td><td>${r.reasons.map(esc).join(' ')}</td></tr>`).join(''):'<tr><td colspan="7">No Customer PO records for the selected filters. Import masterlists to begin reconciliation.</td></tr>';
  }
  window.loadTradingPOMargin=async function(entity){
    if(!window.lenogCanView?.('tenders'))return;
    if(['all','lsb','lsk','sp'].includes(entity))el('po-margin-entity').value=entity;
    const request=++generation;
    try{
      const response=await fetch('/api/trading-po-margin',{headers:{'X-User-Email':window.__LENOG_USER__?.email||''}});
      const result=await response.json().catch(()=>({}));
      if(request!==generation)return;
      if(!response.ok)throw new Error(result.error||'Margin data could not be loaded. Restart the updated backend to enable this section.');
      data=result;render();
    }catch(e){if(request===generation)el('po-margin-status').textContent=e.message;}
  };
  ['po-margin-entity','po-margin-customer','po-margin-job'].forEach(id=>el(id).addEventListener('change',render));
  window.addEventListener('crm-po-imported',()=>window.loadTradingPOMargin());
  // Reload persisted sources while this screen is visible, including other devices' imports.
  setInterval(()=>{
    const screen=el('t-overlay');
    if(screen&&getComputedStyle(screen).display!=='none'&&!document.hidden)window.loadTradingPOMargin();
  },30000);
})();
