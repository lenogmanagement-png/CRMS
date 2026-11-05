(function(){
  'use strict';
  const el=id=>document.getElementById('swec-import-'+id),canEdit=()=>!!window.lenogCanEdit?.('equipment');
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let workbook=null,filename='',preview=null,busy=false,errors=[];
  const base='/api/swec-code/import';
  function status(text,error=false){el('status').textContent=text;el('status').classList.toggle('error',error);}
  function lock(){
    for(const id of ['file','browse','sheet','policy'])el(id).disabled=busy||!canEdit();
    el('approved').disabled=busy||!canEdit();el('cancel').disabled=busy;
    el('confirm').disabled=busy||!canEdit()||!preview||!el('approved').checked||preview.rows.every(r=>r.kind==='invalid');
    el('access').textContent=canEdit()?'':'Database Management Edit access is required to import.';
  }
  async function api(route,method='GET',body){
    const response=await fetch(base+route,{method,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'Import request failed.');return result;
  }
  async function discard(){
    if(preview){await api('/preview/'+preview.token,'DELETE');preview=null;}
    el('preview').hidden=true;el('approved').checked=false;lock();
  }
  function render(){
    if(!preview)return;
    const policy=el('policy').value,s=preview.summary;
    el('summary').textContent=preview.filename+' · '+s.total+' rows · '+s.new+' new · '+s.existing+' existing · '+s.duplicates+' repeated · '+s.invalid+' invalid. Nothing has been saved.';
    el('rows').innerHTML=preview.rows.map(row=>{
      const r=row.input,action=row.kind==='new'?'Ready to create':row.kind==='existing'?(policy==='update'?'Will update existing':'Will skip existing'):row.kind==='duplicate'?'Will skip repeated row':'Invalid — will not import';
      const cls=row.kind==='invalid'?'swec-import-invalid':['existing','duplicate'].includes(row.kind)?'swec-import-duplicate':'';
      return '<tr class="'+cls+'" data-swec-import-kind="'+row.kind+'">'+[row.rowNumber,r.supplierCode,(r.entity||'').toUpperCase(),r.service,r.moo,r.applicationStatus,r.validUntil,action,row.kind==='existing'&&policy==='update'?'Existing Supplier Code. Only supplied columns will be updated after confirmation.':row.message].map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>';
    }).join('');
    el('preview').hidden=false;errors=preview.rows.filter(r=>r.kind==='invalid');el('errors').hidden=!errors.length;lock();
  }
  async function buildPreview(){
    await discard();
    const sheet=workbook.Sheets[el('sheet').value];
    const range=XLSX.utils.decode_range(sheet['!ref']||'A1');
    if(range.e.r>5020||range.e.c>=40)throw new Error('Use up to 5,000 data rows and 40 columns.');
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
    // Preserve spreadsheet error cells for server validation instead of treating
    // an invalid formula result as an empty (and therefore valid) optional date.
    for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
      const cell=sheet[XLSX.utils.encode_cell({r,c})];
      if(cell?.t==='e')rows[r][c]='Excel cell error: '+XLSX.utils.format_cell(cell);
    }
    preview=await api('/preview','POST',{filename,rows,date1904:!!workbook.Workbook?.WBProps?.date1904});
    el('policy').value='skip';el('approved').checked=false;render();
    status('Validation complete. Review the preview, then confirm to save.');
  }
  async function upload(files){
    if(busy||!canEdit())return;if(!files?.length)return;
    busy=true;lock();
    try{
      await discard();workbook=null;el('sheet-label').hidden=true;el('result').hidden=true;el('errors').hidden=true;errors=[];
      if(files.length!==1)throw new Error('Choose one file at a time.');
      const file=files[0];if(!/\.(xlsx|xls|csv)$/i.test(file.name)||!file.size||file.size>10*1024*1024)throw new Error('Choose a nonempty .xlsx, .xls or .csv file, up to 10 MB.');
      if(typeof XLSX==='undefined')throw new Error('The Excel reader is unavailable. Reload the page and try again.');
      status('Reading and validating '+file.name+'…');
      workbook=XLSX.read(await file.arrayBuffer(),{type:'array',raw:true,cellDates:false,sheetRows:5023});filename=file.name;
      const names=workbook.SheetNames.filter(name=>workbook.Sheets[name]['!ref']);
      if(!names.length)throw new Error('The file has no data worksheets.');
      el('sheet').innerHTML=names.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join('');
      el('sheet').value=names.includes('SWEC Code Data')?'SWEC Code Data':names[0];el('sheet-label').hidden=names.length<2;
      await buildPreview();
    }catch(e){status(e.message,true);}finally{busy=false;el('file').value='';lock();}
  }
  el('browse').onclick=()=>el('file').click();el('file').onchange=event=>upload(event.target.files);
  el('drop').ondragover=event=>{event.preventDefault();if(!busy&&canEdit())el('drop').classList.add('dragging');};
  el('drop').ondragleave=()=>el('drop').classList.remove('dragging');
  el('drop').ondrop=event=>{event.preventDefault();el('drop').classList.remove('dragging');upload(event.dataTransfer.files);};
  el('sheet').onchange=async()=>{if(busy||!workbook)return;busy=true;lock();try{await buildPreview();}catch(e){status(e.message,true);}finally{busy=false;lock();}};
  el('policy').onchange=()=>{el('approved').checked=false;render();};el('approved').onchange=lock;
  el('cancel').onclick=async()=>{if(busy)return;busy=true;lock();try{await discard();workbook=null;el('sheet-label').hidden=true;el('errors').hidden=true;status('Import cancelled. Nothing saved.');}catch(e){status(e.message,true);}finally{busy=false;lock();}};
  el('confirm').onclick=async()=>{
    if(busy||!canEdit()||!preview||!el('approved').checked)return;busy=true;lock();
    try{
      const result=await api('/confirm','POST',{token:preview.token,confirm:true,policy:el('policy').value});
      preview=null;el('preview').hidden=true;el('sheet-label').hidden=true;workbook=null;
      const t=result.totals;el('result').textContent='Created: '+t.created+' · Updated: '+t.updated+' · Skipped: '+t.skipped+' · Failed: '+t.failed;el('result').hidden=false;
      errors=result.errors;el('errors').hidden=!errors.length;status('Import complete. The SWEC register and status cards are refreshing.');
      window.dispatchEvent(new Event('swec-code-imported'));
    }catch(e){status(e.message+' You can retry safely with this preview, or refresh the register to check the result.',true);}finally{busy=false;lock();}
  };
  function download(blob,name){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  el('template').onclick=async()=>{
    try{const response=await fetch(base+'/template',{headers:{'X-User-Email':window.__LENOG_USER__?.email||''}});if(!response.ok)throw new Error('Unable to download the template.');download(await response.blob(),'SWEC-Code-Import-Template.xlsx');}catch(e){status(e.message,true);}
  };
  el('errors').onclick=()=>{
    const csvCell=value=>{let text=String(value??'');if(/^[\s]*[=+\-@]/.test(text)||/^[\t\r]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    const rows=[['Row No.','Supplier Code','Entity','Service','MOO','Application Status','Valid Until','Remarks','Validation Message'],...errors.map(r=>[r.rowNumber,r.input.supplierCode,(r.input.entity||'').toUpperCase(),r.input.service,r.input.moo,r.input.applicationStatus,r.input.validUntil,r.input.applicationRemarks,r.message])];
    download(new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'SWEC-Code-Import-Errors.csv');
  };
  lock();
})();
