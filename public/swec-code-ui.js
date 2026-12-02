(function(){
  'use strict';
  const m=window.SwecCode,el=id=>document.getElementById('swec-'+id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let records=[],asOf=m.today(),page=0,generation=0,editing=null,busy=false;const expanded=new Set();
  const date=v=>m.day(v)===null?'—':v.slice(8,10)+'/'+v.slice(5,7)+'/'+v.slice(0,4);
  const canEdit=()=>!!window.lenogCanEdit?.('swec_code');
  const details=[['migrationRemark','Migration Remark'],['category','Category (Level 1)'],['licenceExpiry','Company Licence Expiry'],['latestRenewalDate','Latest Renewal Date'],['number','No.'],['manufacturer','Manufacturer / Supplier Name'],['manufacturerRemarks','Manufacturer / Supplier Remarks'],['additionalRequirements','Renew / New Application — If Any'],['detailsNeeded','Details Needed'],['appliedDate','Application Applied (Date)'],['applicationRemarks','Application Remarks'],['additionalNotes','Additional Notes'],['sourceAction','Original Workbook Action'],['sourceRow','Source Row']];
  function render(){
    asOf=m.today();el('create').hidden=!canEdit();
    const entity=el('entity').value,entityRecords=records.filter(r=>!entity||r.entity===entity);
    el('chart').innerHTML=m.summarize(entityRecords,asOf).map(s=>'<button type="button" data-swec-filter="'+s.key+'" aria-pressed="'+(el('filter').value===s.key)+'" style="--swec-color:'+s.color+'"><span>'+s.label+'</span><strong>'+s.count+'</strong><small>'+s.rule+'</small><span class="swec-track" aria-hidden="true"><i style="width:'+(entityRecords.length?s.count/entityRecords.length*100:0)+'%"></i></span></button>').join('');
    el('asof').textContent='Status as of '+date(asOf)+' (Malaysia time) · '+entityRecords.length+' total entries. Select a status to filter the table.';
    const q=el('search').value.trim().toLowerCase(),filter=el('filter').value,moo=el('moo').value;
    const rows=entityRecords.filter(r=>(!q||Object.values(r).some(v=>String(v).toLowerCase().includes(q)))&&(!filter||m.classify(r.validUntil,asOf).key===filter)&&(!moo||(r.moo||'')===JSON.parse(moo)));
    page=Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1));
    el('count').textContent=rows.length+' of '+entityRecords.length+' entries · click a row to expand details';
    el('rows').innerHTML=rows.slice(page*50,page*50+50).map(r=>{
      const s=m.classify(r.validUntil,asOf),open=expanded.has(r.id),days=s.days===null?'SWEC Code submission pending':s.days<0?Math.abs(s.days)+' days overdue':s.days===0?'Expires today':s.days+' days remaining';
      return '<tr class="swec-record" data-swec-row="'+esc(r.id)+'"><td><button class="swec-toggle" type="button" aria-expanded="'+open+'" aria-controls="'+esc(r.id)+'-details">'+(open?'▾ ':'▸ ')+esc(r.supplierCode||'Not provided')+'</button></td><td>'+(m.entities.some(([value])=>value===r.entity)?pill(r.entity):'<span class="badge bn">Unassigned</span>')+'</td><td>'+esc(r.service)+'</td><td>'+esc(r.moo||'—')+'</td><td>'+esc(r.applicationStatus||'—')+'</td><td>'+date(r.validUntil)+'</td><td><span class="swec-badge" style="--swec-color:'+s.color+'">'+s.label+'</span><small class="swec-days">'+days+'</small>'+(canEdit()?'<button class="ten-act-btn swec-update" type="button" data-swec-update="'+esc(r.id)+'">Update SWEC Code</button>':'')+'</td></tr><tr id="'+esc(r.id)+'-details" class="swec-details"'+(open?'':' hidden')+'><td colspan="7"><dl>'+details.map(([field,label])=>'<div><dt>'+label+'</dt><dd>'+esc(['appliedDate','latestRenewalDate','licenceExpiry'].includes(field)?date(r[field]):r[field]||'—')+'</dd></div>').join('')+'</dl></td></tr>';
    }).join('')||'<tr><td colspan="7">No SWEC entries match the current filters.</td></tr>';
    el('page').textContent='Page '+(page+1)+' of '+Math.max(1,Math.ceil(rows.length/50));el('prev').disabled=page===0;el('next').disabled=(page+1)*50>=rows.length;
  }
  async function load(){
    if(!window.lenogCanView?.('swec_code'))return;const own=++generation;
    try{const response=await fetch('/api/swec-code',{headers:{'X-User-Email':window.__LENOG_USER__?.email||''}}),data=await response.json();if(own!==generation)return;if(!response.ok)throw new Error(data.error||'Unable to load SWEC codes.');records=data.records;const selectedMoo=el('moo').value,mooValues=[...new Set(records.map(r=>r.moo||''))].sort((a,b)=>a.localeCompare(b));el('moo').innerHTML='<option value="">All MOO</option>'+mooValues.map(value=>'<option value="'+esc(JSON.stringify(value))+'">'+esc(value||'Not provided')+'</option>').join('');el('moo').value=mooValues.some(value=>JSON.stringify(value)===selectedMoo)?selectedMoo:'';el('source').textContent=data.source.filename+' · '+data.source.worksheet;el('status').textContent='';render();return true;}
    catch(e){if(own===generation){el('status').textContent=e.message+' Use Refresh to retry.';el('status').setAttribute('role','alert');}return false;}
  }
  el('filter').innerHTML='<option value="">All statuses</option>'+m.statuses.map(s=>'<option value="'+s.key+'">'+s.label+'</option>').join('');
  el('rows').onclick=event=>{const update=event.target.closest('[data-swec-update]');if(update){openEditor(update.dataset.swecUpdate);return;}const row=event.target.closest('[data-swec-row]');if(!row)return;const id=row.dataset.swecRow,open=!expanded.has(id);if(open)expanded.add(id);else expanded.delete(id);document.getElementById(id+'-details').hidden=!open;const b=row.querySelector('button');b.setAttribute('aria-expanded',String(open));b.textContent=(open?'▾ ':'▸ ')+(records.find(r=>r.id===id).supplierCode||'Not provided');};
  el('chart').onclick=event=>{const b=event.target.closest('[data-swec-filter]');if(b){el('filter').value=el('filter').value===b.dataset.swecFilter?'':b.dataset.swecFilter;page=0;render();}};
  el('search').oninput=el('filter').onchange=el('entity').onchange=el('moo').onchange=()=>{page=0;render();};
  el('reset').onclick=()=>{el('search').value='';el('entity').value='';el('filter').value='';el('moo').value='';page=0;render();};el('refresh').onclick=load;
  el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};
  for(const [field,label]of m.fields){
    const wrapper=document.createElement('label'),isDate=['validUntil','appliedDate'].includes(field),multiline=['manufacturerRemarks','additionalRequirements','detailsNeeded','applicationRemarks','additionalNotes'].includes(field);
    wrapper.textContent=label+(['supplierCode','service','entity'].includes(field)?' *':'');
    const input=document.createElement(field==='entity'?'select':multiline?'textarea':'input');input.id='swec-input-'+field;input.className='reg-inp';input.maxLength=4000;
    if(field==='entity')input.innerHTML='<option value="">Select entity</option>'+m.entities.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
    else if(!multiline)input.type=isDate?'date':'text';else input.rows=3;
    input.required=['supplierCode','service'].includes(field);wrapper.appendChild(input);el('form-fields').appendChild(wrapper);
  }
  function openEditor(id){
    if(busy||!canEdit())return;editing=id?records.find(r=>r.id===id):null;if(id&&!editing)return;
    el('form').reset();el('editor-error').textContent='';el('editor-title').textContent=editing?'Update SWEC Code':'Create SWEC Code';el('save').textContent=el('editor-title').textContent;
    for(const [f]of m.fields)el('input-'+f).value=editing?.[f]||'';
    el('input-entity').required=!editing||!!editing.entity;
    el('input-entity').options[0].textContent=editing&&!editing.entity?'Unassigned':'Select entity';
    el('input-supplierCode').required=!editing||!!editing.supplierCode;
    el('editor').showModal();el('input-supplierCode').focus();
  }
  el('create').onclick=()=>openEditor();
  el('cancel').onclick=()=>{if(!busy)el('editor').close();};el('editor').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  el('form').onsubmit=async event=>{
    event.preventDefault();if(busy||!canEdit()||!el('form').reportValidity())return;
    let input;try{input=m.record(Object.fromEntries(m.fields.map(([f])=>[f,el('input-'+f).value])),!!editing&&!editing.supplierCode,!!editing&&!editing.entity);}catch(e){el('editor-error').textContent=e.message;return;}
    if(editing)input.version=editing.version||1;busy=true;el('save').disabled=true;el('cancel').disabled=true;el('editor-error').textContent='';
    try{
      const response=await fetch('/api/swec-code/records'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',headers:{'Content-Type':'application/json','X-User-Email':window.__LENOG_USER__?.email||''},body:JSON.stringify(input)}),result=await response.json();
      if(!response.ok)throw new Error(result.error||'Unable to save SWEC code.');
      expanded.add(result.record.id);el('editor').close();
      el('search').value='';el('entity').value='';el('filter').value='';el('moo').value='';
      const loaded=await load();const index=records.findIndex(r=>r.id===result.record.id);if(loaded){page=Math.max(0,Math.floor(index/50));render();}
      el('status').textContent=(result.changed?'SWEC code saved.':'No changes to save.')+(loaded?'':' Use Refresh to reload the saved record.');
    }catch(e){el('editor-error').textContent=e.message;}finally{busy=false;el('save').disabled=false;el('cancel').disabled=false;}
  };
  SHARED.push('swec-code');curEntity['swec-code']='all';TITLES['swec-code']='SWEC Code';RENDERERS['swec-code']=load;
  function sync(){if(!document.hidden&&!busy&&!el('editor').open&&document.getElementById('v-swec-code').classList.contains('active'))load();}
  window.addEventListener('focus',sync);setInterval(sync,30000);
  window.addEventListener('swec-code-imported',load);
})();
