(function(){
  'use strict';
  const model=window.CustomerPOModel;
  const el=id=>document.getElementById(id);
  const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const canEdit=()=>window.lenogCanEdit&&window.lenogCanEdit('trading_performance');
  const money=v=>v==null?'—':'RM '+(v/100).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const normalize=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
  let storedRecords=[];
  let reloadPending=false;
  let workbook=null,filename='',columns=[],rows=[],preview=null,loading=false,importing=false,reading=0,previewGeneration=0;
  function status(text,error=false){
    const box=el('t-po-status');box.className='t-upload-status '+(error?'err':'ok');box.textContent=text;
  }
  async function api(method,path,body){
    const res=await fetch(path,{method,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const text=await res.text().catch(()=>'');let data={};try{data=JSON.parse(text);}catch{}
    if(!res.ok)throw new Error(data.error||'Customer PO request failed ('+res.status+' · '+method+' '+path+(text&&!text.trim().startsWith('<')?' · '+text.trim().slice(0,120):'')+').');
    return data;
  }
  function discardPreview(){
    preview=null;previewGeneration++;el('t-po-preview').hidden=true;el('t-po-confirm').disabled=true;
    el('t-po-amount-confirm').checked=false;
  }
  function selectSheet(){
    if(importing)return;
    discardPreview();
    const sheet=workbook.Sheets[el('t-po-sheet').value];
    const all=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
    const header=Number(el('t-po-header-row').value)-1;
    if(!Number.isInteger(header)||header<0||header>=all.length){status('Choose a valid header row.',true);return;}
    columns=all[header].map(c=>String(c==null?'':c));rows=all.slice(header+1);
    const mapping=model.defaultMapping(columns);
    el('t-po-mapping').innerHTML=model.fields.map(([label,key])=>`<label class="cpo-map-field">${esc(label)}${['customerPo','client'].includes(key)?' *':''}<select class="reg-sel" data-po-field="${key}"><option value="-1">Ignore / not supplied</option>${columns.map((c,i)=>`<option value="${i}" ${mapping[key]===i?'selected':''}>${i+1}: ${esc(c||'(blank header)')}</option>`).join('')}</select></label>`).join('');
    el('t-po-mapping').querySelectorAll('select').forEach(s=>s.addEventListener('change',discardPreview));
    el('t-po-preview-btn').disabled=!canEdit();
    status(filename+' loaded. Check the worksheet, header row and mappings, then preview. Nothing has been saved.');
  }
  async function readFile(file){
    if(importing){status('Wait for the current import to finish.',true);return;}
    if(!canEdit()){status('Edit access to Tenders & Trading is required.',true);return;}
    discardPreview();el('t-po-mapping-wrap').hidden=true;workbook=null;rows=[];columns=[];
    const generation=++reading;
    if(!file)return;
    if(!/\.(xlsx|xls)$/i.test(file.name)){status('Choose an .xlsx or .xls file.',true);return;}
    if(file.size>15*1024*1024){status('Use a workbook smaller than 15 MB.',true);return;}
    if(typeof XLSX==='undefined'){status('Excel library is unavailable. Reload and try again.',true);return;}
    try{
      const bytes=await file.arrayBuffer();
      if(generation!==reading)return;
      workbook=XLSX.read(bytes,{type:'array'});filename=file.name;
      const preferred=workbook.SheetNames.includes('Customer PO Masterlist')?'Customer PO Masterlist':workbook.SheetNames[0];
      if(!preferred)throw new Error('Workbook has no worksheets.');
      el('t-po-sheet').innerHTML=workbook.SheetNames.map(n=>`<option ${n===preferred?'selected':''}>${esc(n)}</option>`).join('');
      const all=XLSX.utils.sheet_to_json(workbook.Sheets[preferred],{header:1,raw:true,defval:'',blankrows:true,range:0});
      const header=all.findIndex(r=>r.some(c=>model.normHeader(c)==='CUSTOMERPO'));
      el('t-po-header-row').value=header>=0?header+1:1;
      el('t-po-mapping-wrap').hidden=false;selectSheet();
    }catch(e){status('Could not read workbook: '+e.message,true);}
  }
  function renderPreview(){
    const choices=el('t-po-preview-body').querySelectorAll('[data-po-choice]');
    let added=0,updated=0,skipped=0;
    choices.forEach(s=>{if(s.value==='new')added++;else if(s.value==='skip')skipped++;else updated++;});
    const totals=preview.summary;
    el('t-po-summary').textContent=`${added} to add · ${updated} to update · ${totals.duplicates} exact duplicates · ${totals.invalid} invalid · ${skipped} skipped. Possible matches are never updated automatically.`;
    el('t-po-confirm').disabled=importing||!canEdit()||!el('t-po-amount-confirm').checked||added+updated===0;
  }
  async function buildPreview(){
    if(importing||!canEdit()||!workbook)return;
    discardPreview();const generation=previewGeneration;
    const mapping=Object.fromEntries([...el('t-po-mapping').querySelectorAll('select')].map(s=>[s.dataset.poField,Number(s.value)]));
    el('t-po-preview-btn').disabled=true;
    try{
      const result=await api('POST','/api/customer-pos/preview',{rows,mapping,entity:el('t-po-entity').value,
        firstRow:Number(el('t-po-header-row').value)+1,filename,sheetName:el('t-po-sheet').value,
        date1904:!!workbook.Workbook?.WBProps?.date1904});
      if(generation!==previewGeneration)return;
      preview=result;
      el('t-po-preview-body').innerHTML=result.rows.map(row=>{
        const fixed=['invalid','duplicate'].includes(row.kind);
        const choice=fixed?esc(row.kind):`<select class="reg-sel" data-po-choice="${row.rowNumber}"><option value="skip" ${row.action==='skip'?'selected':''}>Skip this row</option><option value="new" ${row.action==='new'?'selected':''}>Add a separate PO record</option>${row.candidates.map(c=>`<option value="${esc(c.id)}">Update ${esc(c.data.customerPo)} · ${esc(c.data.quoteNo||'no quote')} · ${esc(c.data.jobNo||'no job')} · ${esc(c.id.slice(0,8))}</option>`).join('')}</select>`;
        const notes=row.errors.length?row.errors.join('; '):row.kind==='duplicate'?'Identical mapped data already saved or repeated in this workbook.':row.kind==='review'?'Existing records share this PO number. Choose a target only after verifying the association.':'New observation; PO/quote identity is not inferred.';
        const links=row.tradingCandidates.length?'Potential trading matches (read only): '+row.tradingCandidates.map(c=>[c.jobNo,c.quoteNo,c.client].filter(Boolean).join(' · ')).join('; '):'No matching Job No. or Quote No. found in trading.';
        return `<tr><td>${row.rowNumber}</td><td>${esc(row.data.customerPo||'—')}</td><td>${esc(row.data.jobNo||'—')}</td><td>${esc(row.data.quoteNo||'—')}</td><td>${esc(row.data.client||'—')}</td><td>${money(row.data.sourceAwardedAmountMinor)}<br><small>Unconfirmed</small></td><td>${choice}<div class="cpo-note">${esc(notes)}</div><div class="cpo-note">${esc(links)}</div><details><summary>Mapped values</summary>${model.fields.map(([label,key])=>`<div>${esc(label)}: ${esc(key.endsWith('Minor')?money(row.data[key]):row.data[key]??'—')}</div>`).join('')}</details></td></tr>`;
      }).join('');
      el('t-po-preview-body').querySelectorAll('select').forEach(s=>s.addEventListener('change',renderPreview));
      el('t-po-preview').hidden=false;renderPreview();
      status('Preview ready. Review each row and the summary before confirming. Blank cells will not clear saved values.');
    }catch(e){if(generation===previewGeneration)status(e.message,true);}
    finally{el('t-po-preview-btn').disabled=!canEdit();}
  }
  async function confirmImport(){
    if(importing||!preview||!canEdit()||!el('t-po-amount-confirm').checked)return;
    importing=true;
    const choices=[...el('t-po-preview-body').querySelectorAll('[data-po-choice]')].map(s=>({rowNumber:Number(s.dataset.poChoice),action:s.value}));
    el('t-po-confirm').disabled=true;el('t-po-preview-btn').disabled=true;
    el('t-po-mapping-wrap').inert=true;
    ['t-po-entity','t-po-file','t-po-cancel','t-po-amount-confirm'].forEach(id=>el(id).disabled=true);
    el('t-po-preview-body').inert=true;
    try{
      const result=await api('POST','/api/customer-pos/import',{token:preview.token,choices,confirmUnverifiedAmounts:true});
      discardPreview();el('t-po-mapping-wrap').hidden=true;
      const s=result.summary;
      status(`Import saved: ${s.added} added · ${s.updated} updated · ${s.duplicates} duplicates · ${s.invalid} invalid · ${s.skipped} skipped. Proposed PO values remain unconfirmed; trading records and totals are unchanged.`);
      renderRecords(result.records);
      window.dispatchEvent(new CustomEvent('crm-po-imported',{detail:{source:'customer'}}));
    }catch(e){status(e.message,true);renderPreview();}
    finally{
      importing=false;el('t-po-mapping-wrap').inert=false;el('t-po-preview-body').inert=false;
      ['t-po-entity','t-po-file','t-po-cancel','t-po-amount-confirm'].forEach(id=>el(id).disabled=false);
      el('t-po-preview-btn').disabled=!canEdit();if(preview)renderPreview();
    }
  }
  function verificationLabel(review){
    if(!review)return 'Unconfirmed amount · Amount scope unconfirmed';
    if(!review.valid)return 'Review required — source changed · Amount and scope unconfirmed';
    if(review.decision==='verified'){
      const scope={po_total:'One PO / bundle total, counted once',allocation:'Separate verified sales allocation'}[review.details?.scope];
      return 'Amount verified · '+(scope?'Scope verified: '+scope:'Amount scope unconfirmed');
    }
    const decision={hold:'On hold',duplicate:'Excluded — duplicate',cancelled:'Excluded — cancelled',superseded:'Excluded — superseded'}[review.decision]||'Unconfirmed';
    return decision+' · Amount and scope unconfirmed';
  }
  function renderRecords(records){
    if(records)storedRecords=records;
    const entity=el('t-po-list-entity').value,query=normalize(el('t-po-search').value);
    const visible=storedRecords.filter(r=>(entity==='all'||r.entity===entity)&&(!query||normalize([r.data.customerPo,r.data.jobNo,r.data.quoteNo,r.data.client].join(' ')).includes(query)));
    el('t-po-count').textContent=visible.length+' of '+storedRecords.length+' stored observations · values not included in trading totals';
    el('t-po-records').innerHTML=visible.length?visible.map((r,index)=>`<tr><td>${index+1}</td><td>${esc(r.entity.toUpperCase())}</td><td>${esc(r.data.customerPo)}</td><td>${esc(r.data.jobNo||'—')}</td><td>${esc(r.data.quoteNo||'—')}</td><td>${esc(r.data.client)}</td><td>${money(r.proposedValueMinor)}</td><td>${esc(verificationLabel(r.verification))}</td></tr>`).join(''):'<tr><td colspan="9">'+(query?'No Customer PO records match the selected filters.':'No Customer PO records for this entity.')+'</td></tr>';
    window.mountRemarks('t-po-records','customer',visible);
    window.paginateRecordTable('t-po-records','Customer PO records');
  }
  window.loadCustomerPORecords=async function(){
    if(!window.lenogCanView?.('trading_performance'))return;
    if(loading){reloadPending=true;return;}
    loading=true;
    try{const result=await api('GET','/api/customer-pos');renderRecords(result.records);}
    catch(e){el('t-po-count').textContent=e.message;}
    finally{loading=false;if(reloadPending){reloadPending=false;window.loadCustomerPORecords();}}
  };
  window.addEventListener('crm-po-review-saved',()=>window.loadCustomerPORecords());
  el('t-po-file').addEventListener('change',ev=>{readFile(ev.target.files[0]);ev.target.value='';});
  const drop=el('t-po-drop');
  drop.addEventListener('dragover',ev=>{ev.preventDefault();drop.classList.add('cpo-drag');});
  drop.addEventListener('dragleave',()=>drop.classList.remove('cpo-drag'));
  drop.addEventListener('drop',ev=>{
    ev.preventDefault();drop.classList.remove('cpo-drag');
    if(ev.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}
    readFile(ev.dataTransfer.files[0]);
  });
  el('t-po-entity').addEventListener('change',discardPreview);
  el('t-po-sheet').addEventListener('change',()=>{el('t-po-header-row').value=1;selectSheet();});
  el('t-po-header-row').addEventListener('change',selectSheet);
  el('t-po-preview-btn').addEventListener('click',buildPreview);
  el('t-po-confirm').addEventListener('click',confirmImport);
  el('t-po-cancel').addEventListener('click',()=>{discardPreview();status('Preview cancelled. No records were saved.');});
  el('t-po-amount-confirm').addEventListener('change',()=>{if(preview)renderPreview();});
  el('t-po-search').addEventListener('input',()=>renderRecords());
  el('t-po-list-entity').addEventListener('change',()=>renderRecords());
  el('t-po-refresh').addEventListener('click',window.loadCustomerPORecords);
  el('t-po-template').addEventListener('click',()=>{
    if(typeof XLSX==='undefined'){status('Excel library is unavailable.',true);return;}
    const ws=XLSX.utils.aoa_to_sheet([model.headers]);
    ws['!cols']=model.headers.map(h=>({wch:h==='RFQ Title'?50:h==='Client'?40:20}));
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Customer PO Masterlist');
    XLSX.writeFile(wb,'Customer_PO_Masterlist_Template.xlsx');
  });
})();
