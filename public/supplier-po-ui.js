(function(){
  'use strict';
  const model=window.SupplierPOModel,el=id=>document.getElementById('t-spo-'+id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const canEdit=()=>!!window.lenogCanEdit?.('trading_performance');
  let workbook=null,filename='',columns=[],rows=[],preview=null,records=[],importing=false,reading=false,generation=0,loadGeneration=0,historyGeneration=0;
  function status(message,error=false){el('status').className='t-upload-status '+(error?'err':'ok');el('status').textContent=message;}
  async function api(path,options={}){
    const response=await fetch('/api/supplier-pos'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});
    const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Supplier PO request failed ('+response.status+').');return result;
  }
  const post=(path,body)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  function discard(){
    const old=preview;preview=null;generation++;el('preview').hidden=true;el('review-confirm').checked=false;el('confirm').disabled=true;
    if(old?.token)api('/preview/'+encodeURIComponent(old.token),{method:'DELETE'}).catch(()=>{});
  }
  function lock(){
    const busy=importing||reading;
    for(const id of ['file','entity','sheet','header-row','preview-btn','cancel','review-confirm'])el(id).disabled=busy||!canEdit();
    el('mapping').inert=busy;el('preview-body').inert=busy;
    el('refresh').disabled=busy;
    el('drop').setAttribute('aria-disabled',String(busy||!canEdit()));
    el('confirm').disabled=busy||!canEdit()||!preview||!el('review-confirm').checked;
  }
  function selectSheet(){
    if(importing||reading||!workbook)return;
    discard();rows=[];columns=[];
    const sheet=workbook.Sheets[el('sheet').value],header=Number(el('header-row').value)-1;
    const all=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
    if(!Number.isInteger(header)||header<0||header>=all.length){el('mapping').innerHTML='';el('preview-btn').disabled=true;status('Choose a valid header row.',true);return;}
    columns=Array.from(all[header],value=>String(value??''));rows=all.slice(header+1);
    const mapping=model.defaultMapping(columns);
    el('mapping').innerHTML=model.fields.map(([label,key])=>'<label class="cpo-map-field">'+esc(label)+(['supplierPo','customer','sourceAmount'].includes(key)?' *':'')+'<select class="reg-sel" data-spo-field="'+key+'"><option value="-1">Ignore / not supplied</option>'+columns.map((name,index)=>'<option value="'+index+'"'+(mapping[key]===index?' selected':'')+'>'+ (index+1)+': '+esc(name||'(blank header)')+'</option>').join('')+'</select></label>').join('');
    el('mapping').querySelectorAll('select').forEach(select=>select.addEventListener('change',discard));
    el('preview-btn').disabled=!canEdit();
    status(filename+' loaded. Review worksheet, header and mappings, then validate. Nothing has been saved.');
  }
  async function readFile(file){
    if(importing||reading||!canEdit())return;
    discard();workbook=null;rows=[];columns=[];el('mapping-wrap').hidden=true;
    if(!file)return;
    if(!/\.(xlsx|xls)$/i.test(file.name)||file.size>15*1024*1024){status('Choose one .xlsx or .xls workbook of at most 15 MB.',true);return;}
    if(typeof XLSX==='undefined'){status('Excel library is unavailable. Reload and try again.',true);return;}
    reading=true;lock();const own=generation;
    try{
      const bytes=await file.arrayBuffer();if(own!==generation)return;
      workbook=XLSX.read(bytes,{type:'array'});filename=file.name;
      const preferred=workbook.SheetNames.includes('Supplier PO Masterlist')?'Supplier PO Masterlist':workbook.SheetNames[0];
      if(!preferred)throw new Error('Workbook has no worksheets.');
      const sheet=workbook.Sheets[preferred];
      if(sheet['!ref']){const range=XLSX.utils.decode_range(sheet['!ref']);if(range.e.r>10030||range.e.c>199)throw new Error('Use a worksheet with up to 10,000 data rows and 200 columns.');}
      el('sheet').innerHTML=workbook.SheetNames.map(name=>'<option value="'+esc(name)+'"'+(name===preferred?' selected':'')+'>'+esc(name)+'</option>').join('');
      const all=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
      const header=all.findIndex(row=>['PONO','CUSTOMER','AMOUNT'].every(key=>row.some(value=>model.normHeader(value)===key)));
      el('header-row').value=header>=0?header+1:1;el('mapping-wrap').hidden=false;
      reading=false;selectSheet();
    }catch(error){workbook=null;status('Could not read Supplier PO workbook: '+error.message,true);}
    finally{reading=false;lock();}
  }
  function renderPreview(){
    if(!preview)return;
    let added=0,updated=0,skipped=0;
    el('preview-body').querySelectorAll('[data-spo-choice]').forEach(select=>{if(select.value==='new')added++;else if(select.value==='skip')skipped++;else updated++;});
    const s=preview.summary;
    el('summary').textContent=added+' to add · '+updated+' to update · '+s.duplicates+' exact duplicates · '+s.invalid+' invalid · '+skipped+' skipped · '+s.flagged+' source observations flagged for review. No PO status is inferred.';
    el('confirm').disabled=importing||reading||!canEdit()||!el('review-confirm').checked||added+updated===0;
  }
  async function buildPreview(){
    if(importing||reading||!canEdit()||!workbook||!rows.length)return;
    discard();const own=generation;reading=true;lock();
    try{
      const mapping=Object.fromEntries([...el('mapping').querySelectorAll('select')].map(select=>[select.dataset.spoField,Number(select.value)]));
      const result=await post('/preview',{rows,mapping,columns,entity:el('entity').value,firstRow:Number(el('header-row').value)+1,
        filename,sheetName:el('sheet').value,date1904:!!workbook.Workbook?.WBProps?.date1904});
      if(own!==generation){api('/preview/'+encodeURIComponent(result.token),{method:'DELETE'}).catch(()=>{});return;}
      preview=result;
      el('preview-body').innerHTML=result.rows.map(row=>{
        const fixed=['invalid','duplicate'].includes(row.kind),d=row.data;
        const choice=fixed?esc(row.kind):'<select class="reg-sel" data-spo-choice="'+row.rowNumber+'"><option value="skip"'+(row.action==='skip'?' selected':'')+'>Skip this row</option><option value="new"'+(row.action==='new'?' selected':'')+'>Add separate observation</option>'+row.candidates.map(c=>'<option value="'+esc(c.id)+'">Update observation '+esc(c.id.slice(0,8))+' · v'+c.revision+' · '+esc(c.data.sourceAmount??'no amount')+'</option>').join('')+'</select>';
        return '<tr><td>'+row.rowNumber+'</td><td>'+esc(d.supplierPo??'—')+'</td><td>'+esc(d.supplier??'—')+'<br>'+esc(d.customer??'—')+'</td><td>'+esc(d.customerPo??'—')+'<br>'+esc(d.quoteNo??'—')+'</td><td>'+esc(d.sourceAmount??'—')+'<br><small>'+esc(d.currency||'Currency unspecified')+'</small></td><td>'+esc(d.sourceApprovalDate??'—')+'</td><td>'+choice+'<div class="cpo-note">'+esc(row.errors.join('; '))+'</div><details><summary>'+row.warnings.length+' review flags</summary>'+row.warnings.map(w=>'<div class="cpo-note">'+esc(w)+'</div>').join('')+'</details></td></tr>';
      }).join('');
      el('preview-body').querySelectorAll('select').forEach(select=>select.addEventListener('change',renderPreview));
      el('preview').hidden=false;status('Preview ready. Review row actions before confirming. Invalid rows cannot be saved; original source rows remain retained with the import.');
    }catch(error){if(own===generation)status(error.message,true);}
    finally{reading=false;lock();if(preview)renderPreview();}
  }
  async function confirm(){
    if(importing||reading||!canEdit()||!preview||!el('review-confirm').checked||el('confirm').disabled)return;
    importing=true;loadGeneration++;lock();status('Saving Supplier PO observations…');
    try{
      const choices=[...el('preview-body').querySelectorAll('[data-spo-choice]')].map(select=>({rowNumber:Number(select.dataset.spoChoice),action:select.value}));
      const result=await post('/import',{token:preview.token,choices,confirmUnverifiedRecords:true});
      preview=null;generation++;el('preview').hidden=true;el('mapping-wrap').hidden=true;el('review-confirm').checked=false;
      records=result.records;renderRecords();
      window.dispatchEvent(new CustomEvent('crm-po-imported',{detail:{source:'supplier'}}));
      const s=result.summary;status('Import saved: '+s.added+' added · '+s.updated+' updated · '+s.duplicates+' duplicates · '+s.invalid+' invalid · '+s.skipped+' skipped. Source values are preserved; all saved observations remain unverified.');
    }catch(error){status(error.message,true);}
    finally{importing=false;lock();if(preview)renderPreview();}
  }
  function renderRecords(){
    const entity=el('list-entity').value,query=model.norm(el('search').value);
    const visible=records.filter(row=>(entity==='all'||row.entity===entity)&&(!query||model.norm([row.entity,...model.fields.map(([,key])=>row.data[key]??''),row.currency,...row.reviewReasons].join(' ')).includes(query)));
    el('count').textContent=visible.length+' of '+records.length+' stored observations · status and amounts unverified';
    el('records').innerHTML=visible.length?visible.map((row,index)=>{const d=row.data;return '<tr><td>'+(index+1)+'</td><td>'+esc(row.entity.toUpperCase())+'</td><td>'+esc(d.supplierPo??'—')+'</td><td>'+esc(d.supplier??'—')+'</td><td>'+esc(d.customer??'—')+'</td><td>'+esc(d.customerPo??'—')+'<br>'+esc(d.quoteNo??'—')+'</td><td>'+esc(d.sourceAmount??'—')+'<br><small>'+esc(row.currency||'Currency unspecified')+'</small></td><td>'+esc(d.sourceApprovalDate??'—')+'</td><td>Unverified<details><summary>'+row.reviewReasons.length+' review flags</summary>'+row.reviewReasons.map(reason=>'<div class="cpo-note">'+esc(reason)+'</div>').join('')+'</details></td><td><button class="ten-act-btn" data-spo-history="'+esc(row.id)+'">View history</button>'+(canEdit()?' <button class="ten-act-btn" data-spo-remove="'+esc(row.id)+'" title="Remove this PO, e.g. if it was cancelled">Remove</button>':'')+'</td></tr>';}).join(''):'<tr><td colspan="11">'+(query?'No Supplier PO records match the selected filters.':'No Supplier PO records for this entity.')+'</td></tr>';
    window.mountRemarks('t-spo-records','supplier',visible);
    window.paginateRecordTable('t-spo-records','Supplier PO records');
  }
  async function load(){
    if(importing||!window.lenogCanView?.('trading_performance'))return;
    const own=++loadGeneration;
    try{const result=await api('');if(own!==loadGeneration)return;records=result.records;renderRecords();}
    catch(error){if(own===loadGeneration)el('count').textContent=error.message;}
  }
  async function history(id){
    const own=++historyGeneration;el('history-content').textContent='Loading source observations…';el('history').showModal();
    try{const result=await api('/'+encodeURIComponent(id)+'/history');if(own!==historyGeneration)return;
      el('history-content').innerHTML=result.versions.map(v=>'<details><summary>v'+v.revision+' · '+esc(v.data.supplierPo??'No Supplier PO number')+' · '+esc(v.data.sourceAmount??'No amount')+'</summary><p>Unverified source observation · '+esc(v.source.filename)+' · row '+v.source.rowNumber+'</p><pre>'+esc(JSON.stringify({data:v.data,source:v.source,reviewReasons:v.reviewReasons},null,2))+'</pre></details>').join('');
    }catch(error){if(own===historyGeneration)el('history-content').textContent=error.message;}
  }
  el('file').addEventListener('change',event=>{readFile(event.target.files[0]);event.target.value='';});
  el('drop').addEventListener('dragover',event=>{event.preventDefault();if(!importing&&!reading&&canEdit())el('drop').classList.add('cpo-drag');});
  el('drop').addEventListener('dragleave',()=>el('drop').classList.remove('cpo-drag'));
  el('drop').addEventListener('drop',event=>{event.preventDefault();el('drop').classList.remove('cpo-drag');if(event.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}readFile(event.dataTransfer.files[0]);});
  el('entity').addEventListener('change',()=>{if(!importing&&!reading)discard();});
  el('sheet').addEventListener('change',()=>{el('header-row').value=1;selectSheet();});
  el('header-row').addEventListener('change',selectSheet);el('preview-btn').addEventListener('click',buildPreview);
  el('review-confirm').addEventListener('change',renderPreview);el('confirm').addEventListener('click',confirm);
  el('cancel').addEventListener('click',()=>{if(!importing&&!reading){discard();status('Preview cancelled. No Supplier PO records were saved.');}});
  el('search').addEventListener('input',renderRecords);el('list-entity').addEventListener('change',renderRecords);el('refresh').addEventListener('click',load);
  async function remove(id){
    const row=records.find(r=>r.id===id);if(!row||importing||!canEdit())return;
    const label=row.entity.toUpperCase()+' '+(row.data.supplierPo??'(no PO number)')+' · '+(row.data.supplier??'')+' · '+(row.data.sourceAmount??'');
    if(!window.confirm('Remove this Supplier PO from the CRM?\n\n'+label+'\n\nIt will no longer count in totals. A copy is kept in the activity log.'))return;
    loadGeneration++;
    try{const result=await api('/'+encodeURIComponent(id),{method:'DELETE'});records=result.records;renderRecords();
      window.dispatchEvent(new CustomEvent('crm-po-imported',{detail:{source:'supplier'}}));status('Removed '+label+'.');}
    catch(error){status(error.message,true);}
  }
  el('records').addEventListener('click',event=>{const button=event.target.closest('[data-spo-history]');if(button)history(button.dataset.spoHistory);
    const rm=event.target.closest('[data-spo-remove]');if(rm)remove(rm.dataset.spoRemove);});
  el('history-close').addEventListener('click',()=>el('history').close());el('history').addEventListener('close',()=>{historyGeneration++;});
  el('template').addEventListener('click',()=>{
    if(typeof XLSX==='undefined'){status('Excel library is unavailable.',true);return;}
    const wb=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([model.headers]);sheet['!cols']=model.headers.map(()=>({wch:25}));
    XLSX.utils.book_append_sheet(wb,sheet,'Supplier PO Masterlist');XLSX.writeFile(wb,'Supplier_PO_Masterlist_Template.xlsx');
  });
  new MutationObserver(()=>{if(getComputedStyle(document.getElementById('t-overlay')).display!=='none')load();}).observe(document.getElementById('t-overlay'),{attributes:true,attributeFilter:['style','class']});
  lock();load();
})();
