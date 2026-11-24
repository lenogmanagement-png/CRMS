(function(){
  'use strict';
  let crm=[],filters={entity:'all',year:'all',month:'all',week:'all'},records=null,metadata={},page=1,search='',status='all',busy=false,error='',revision=0;
  const pageSize=25;
  const el=id=>document.getElementById('tex-'+id);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=value=>Number.isFinite(value)?'RM '+value.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
  const entityName=value=>value&&value!=='all'?String(value).toUpperCase():'All entities';
  const weekLabel=value=>{const ranges={'1':'1–7','2':'8–14','3':'15–21','4':'22–28','5':'29–end'};return ranges[value]?'Week '+value+' ('+ranges[value]+')':'All weeks';};
  function init(){
    const host=document.getElementById('trading-excel-reconciliation');
    if(!host||el('file'))return;
    host.innerHTML='<div class="ph2"><span class="pt2">Excel awarded reconciliation</span><span class="tex-badge">Read-only comparison</span></div><div class="tex-body">'+
      '<p class="tex-intro">Check an RFQ Awarded workbook against the retained CRM register. This comparison does not import or save anything. The selected workbook is retained only until page reload. To import, use the existing Upload RFQ Awarded controls below.</p>'+
      '<div class="tex-tools"><label for="tex-file">Compare RFQ Awarded workbook<input type="file" id="tex-file" accept=".xlsx,.xls"></label><label for="tex-entity">Workbook assumed entity<select class="reg-sel" id="tex-entity"><option value="lsb">LSB</option><option value="lsk">LSK</option><option value="sp">SP</option></select></label><button type="button" class="ten-act-btn" id="tex-clear" disabled>Clear comparison</button></div>'+
      '<p class="tex-note">Workbooks without an Entity column use the assumed entity above; explicit workbook entities are preserved. The dashboard entity, year, month and fixed week filters also apply here. Awards use Customer PO Date and confirmed awarded amounts, not quotation values. CRM-only quotations remain in the register.</p>'+
      '<div class="tex-meta" id="tex-meta"></div><div id="tex-message" class="tex-message" role="status" aria-live="polite"></div><div id="tex-results" hidden><div class="tex-warning" id="tex-undated" role="status" hidden></div>'+
      '<div class="tex-summary"><table class="t-client-table" aria-label="Awarded reconciliation totals"><thead><tr><th>Source / delta</th><th>Confirmed awards</th><th>Awarded value (RM)</th></tr></thead><tbody id="tex-totals"></tbody></table></div>'+
      '<p class="tex-note">Delta is CRM minus Excel. A zero net delta does not necessarily mean every quotation matches; review the explanations below. Each side shows its original entity, Customer PO Date and awarded amount, including records outside the selected period when needed to explain a mismatch.</p>'+
      '<div class="tex-tools"><label for="tex-search">Search comparison<input id="tex-search" class="reg-inp" type="search" placeholder="Quote, client, PO, date or reason"></label><label for="tex-status">Show<select id="tex-status" class="reg-sel"><option value="all">All rows</option><option value="difference">Differences</option><option value="matched">Matched</option><option value="excluded">Excluded</option></select></label></div>'+
      '<div class="tex-table" tabindex="0" role="region" aria-label="Excel and CRM discrepancy details"><table class="t-client-table"><thead><tr><th>Quote / status</th><th>Excel: entity · PO date · amount</th><th>CRM: entity · PO date · amount</th><th>Explanation</th></tr></thead><tbody id="tex-rows"></tbody></table></div>'+
      '<div class="tex-pagination"><span id="tex-page" role="status" aria-live="polite"></span><button type="button" id="tex-prev" class="ten-act-btn">Previous</button><button type="button" id="tex-next" class="ten-act-btn">Next</button></div></div></div>';
    el('file').addEventListener('change',event=>{const file=event.target.files[0];event.target.value='';if(file)readFile(file);});
    el('entity').addEventListener('change',()=>{
      if(records){records=records.map(r=>r.entityExplicit?r:{...r,entity:el('entity').value});metadata.entity=el('entity').value;page=1;render();}
    });
    el('clear').addEventListener('click',()=>{revision++;records=null;metadata={};error='';busy=false;page=1;render();});
    el('search').addEventListener('input',event=>{search=event.target.value;page=1;render();});
    el('status').addEventListener('change',event=>{status=event.target.value;page=1;render();});
    el('prev').addEventListener('click',()=>{page--;render();});
    el('next').addEventListener('click',()=>{page++;render();});
  }
  async function readFile(file){
    const request=++revision;
    records=null;metadata={filename:file.name,entity:el('entity').value};error='';busy=true;page=1;render();
    try{
      if(!/\.(xlsx|xls)$/i.test(file.name))throw new Error('Choose an .xlsx or .xls RFQ Awarded workbook.');
      const bytes=await file.arrayBuffer();
      if(request!==revision)return;
      const workbook=window.XLSX.read(bytes,{type:'array'});
      const sheet=workbook.Sheets['RFQ Awarded']||workbook.Sheets[workbook.SheetNames[0]];
      if(!sheet)throw new Error('The workbook contains no worksheet.');
      const rows=window.XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:''});
      const parsed=window.parseTradingRows(rows,'rfq',el('entity').value,file.name,new Date().toISOString());
      if(parsed.bad.length)throw new Error('Comparison blocked: invalid row(s) '+parsed.bad.join(', ')+'. Partial comparisons are not shown. Correct the workbook and choose it again.');
      if(!parsed.records.length)throw new Error('No valid RFQ Awarded rows found. Choose a workbook containing quotation records.');
      window.setTradingExcelComparison(parsed.records,{filename:file.name,entity:el('entity').value});
    }catch(err){if(request===revision){error=err.message||'Could not read this workbook. Choose the file again to retry.';records=null;}}
    finally{if(request===revision){busy=false;render();}}
  }
  window.setTradingExcelComparison=function(next,meta={}){
    init();revision++;busy=false;metadata={...meta};page=1;error='';
    if(meta.bad?.length||meta.blocked){records=null;error='Comparison blocked: the imported workbook contained invalid rows. No partial comparison is shown. Correct the workbook and select it above to compare.';}
    else if(!Array.isArray(next)||!next.length){records=null;error='No valid RFQ Awarded rows are available for comparison.';}
    else records=next.map(r=>({...r}));
    if(el('entity')&&['lsb','lsk','sp'].includes(meta.entity))el('entity').value=meta.entity;
    render();
  };
  window.renderTradingExcelReconciliation=function(next,scope){
    init();const changed=JSON.stringify(filters)!==JSON.stringify(scope||{});
    crm=next||[];filters={...(scope||{})};if(changed)page=1;render();
  };
  function recordDetails(list){
    if(!list?.length)return '<span class="tex-note">Not present in this source</span>';
    return list.map(r=>'<div class="tex-record"><strong>'+escape(entityName(r.entity))+' · '+escape(r.poDate||'Undated')+' · '+escape(money(r.awardedAmount))+'</strong><small>'+escape(r.client||'Client not specified')+' · '+escape(r.customerPo||'No Customer PO reference')+'</small><small>'+escape(r.status||'Status not specified')+(r.no?' · '+escape(r.no):'')+'</small></div>').join('');
  }
  function render(){
    if(!el('message'))return;
    el('clear').disabled=!records&&!error&&!busy;
    el('entity').disabled=busy;
    el('meta').textContent=(metadata.filename?'Workbook: '+metadata.filename+' · Assumed entity: '+entityName(metadata.entity)+ ' · ':'')+'Dashboard scope: '+entityName(filters.entity)+' · '+(filters.year==='all'||!filters.year?'All years':filters.year)+' · '+(filters.month==='all'||!filters.month?'All months':filters.month)+' · '+weekLabel(filters.week);
    el('results').hidden=true;
    const message=el('message');message.hidden=false;message.dataset.tone=error?'error':'';
    message.classList.toggle('tex-loading',busy);
    message.textContent=busy?'Reading workbook for comparison…':error||(!records?'No workbook selected. Choose an RFQ Awarded workbook to check it against CRM. Nothing will be imported.':'');
    if(busy||error||!records)return;
    let result;
    try{
      if(!window.TradingExcelReconciliation)throw new Error('Comparison model is unavailable. Reload the page and select the workbook again.');
      result=window.TradingExcelReconciliation.compare(records,crm,filters);
    }catch(err){message.textContent=err.message;message.dataset.tone='error';return;}
    message.hidden=true;el('results').hidden=false;
    el('totals').innerHTML=[['Excel workbook',result.excel,'excel'],['Retained CRM register',result.crm,'crm'],['Delta · CRM minus Excel',result.difference,'delta']].map(([label,total,id])=>'<tr><td>'+label+'</td><td id="tex-'+id+'-count">'+escape(total.count)+'</td><td id="tex-'+id+'-value">'+escape(money(total.value))+'</td></tr>').join('');
    const undated=result.undated||{excel:0,crm:0};
    el('undated').hidden=!undated.excel&&!undated.crm;
    el('undated').textContent='Missing Customer PO Date: '+undated.excel+' Excel record(s), '+undated.crm+' CRM record(s). Undated awards cannot be assigned to a dated reporting period. Review the source dates; Created Date is not substituted.';
    const term=search.trim().toLowerCase();
    const rows=result.rows.filter(row=>(status==='all'||row.status===status)&&(!term||JSON.stringify([row.no,row.key,row.reasons,row.excel,row.crm]).toLowerCase().includes(term)));
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));page=Math.max(1,Math.min(page,pages));
    el('rows').innerHTML=rows.slice((page-1)*pageSize,page*pageSize).map(row=>'<tr data-status="'+escape(row.status)+'"><td><strong>'+escape(row.no||row.key||'No quotation reference')+'</strong><br><span class="tex-status '+escape(row.status)+'">'+escape(row.status)+'</span></td><td>'+recordDetails(row.excel)+'</td><td>'+recordDetails(row.crm)+'</td><td>'+((row.reasons||[]).map(reason=>'<div>'+escape(reason)+'</div>').join('')||(row.status==='matched'?'Confirmed award details match.':'—'))+'</td></tr>').join('')||'<tr><td colspan="4" class="tex-note">'+(result.rows.length?'No rows match this search and status. Clear the search or select All rows.':'No quotation records in the selected scope. Change the dashboard entity, year or month to review another period.')+'</td></tr>';
    el('page').textContent=rows.length+' row(s) · Page '+page+' of '+pages;
    el('prev').disabled=page<=1;el('next').disabled=page>=pages;
  }
})();
