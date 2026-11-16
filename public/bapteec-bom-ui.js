(function(){
  'use strict';
  const el=id=>document.getElementById('bom-'+id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fields=['no','serial','drawing','tag','model','partName','partNo','materials','remark'];
  const filters=[['serial','Serial No.'],['drawing','Drawing No.'],['tag','TAG No.'],['model','Model No.'],['partName','Part Name'],['materials','Materials']];
  const editable=()=>window.lenogCanEdit('bapteec_bom');
  const model=window.BapteecBomModel,expanded=new Set();
  let view='explorer';
  let records=[],preview=null,busy=false,page=0,loadId=0,editing=null,revealId=null;
  const labels={no:"No.",serial:"Serial No.",drawing:"Drawing No.",tag:"TAG No.",model:"Model No.",partName:"Part Name",partNo:"Part No.",materials:"Materials",remark:"Remark"};
  const status=(s,error=false)=>{el('status').textContent=s;el('status').classList.toggle('bom-error',error);};
  async function api(path='',options={}){
    const r=await fetch('/api/bapteec-bom'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});
    const data=await r.json();if(!r.ok){const error=new Error(data.error||'BOM request failed.');error.status=r.status;throw error;}return data;
  }
  const summary=s=>`${s.added} added · ${s.updated} updated · ${s.skipped ?? ((s.unchanged || 0) + (s.duplicates || 0))} skipped (${s.unchanged || 0} unchanged, ${s.duplicates || 0} duplicate rows) · ${s.rejected ?? s.invalid ?? 0} rejected${s.retained ? " · "+s.retained+" manual records retained" : ""}`;
  function lock(){el('file').disabled=busy||!editable();el('confirm').disabled=busy||!editable()||!preview?.token;el('cancel').disabled=busy;el('add').disabled=busy||!editable();el('save').disabled=busy;el('editor-cancel').disabled=busy;}
  function options(){
    for(const [f,label]of filters){const select=el('filter-'+f),old=select.value;const values=[...new Set(records.map(r=>r[f]))].sort();select.innerHTML='<option value="">All '+esc(label)+'</option>'+values.map(v=>'<option value="'+esc(v||'__blank__')+'">'+esc(v||'(Blank)')+'</option>').join('');select.value=values.some(v=>(v||'__blank__')===old)?old:'';}
  }
  function render(){
    const visible=model.select(records,el('search').value,Object.fromEntries(filters.map(([f])=>[f,el('filter-'+f).value])));
    const equipment=model.equipment(records,visible),matching=new Set(visible.map(r=>r.id));
    const unique=f=>new Set(visible.map(r=>r[f].trim().replace(/\s+/g,' ').toLowerCase()).filter(Boolean)).size;
    el('stats').innerHTML=[['Total BOM items',visible.length],['Unique serial numbers',unique('serial')],['Drawings',unique('drawing')],['Materials',unique('materials')]].map(([label,n])=>'<div><strong>'+n.toLocaleString()+'</strong><span>'+label+'</span></div>').join('');
    const groups=new Map();for(const r of visible){const key=r.partName.toLowerCase();const g=groups.get(key)||{label:r.partName,count:0};g.count++;groups.set(key,g);}
    const distribution=[...groups.values()].sort((a,b)=>b.count-a.count),max=distribution[0]?.count||1;
    el('chart').innerHTML=distribution.length?distribution.map(g=>'<button type="button" class="bom-bar-row" data-bom-component="'+esc(g.label)+'" aria-pressed="'+(model.normalize(el('filter-partName').value)===model.normalize(g.label))+'" aria-label="Filter by '+esc(g.label)+': '+g.count+' BOM items"><span>'+esc(g.label)+'</span><span class="bom-bar-track"><span class="bom-bar" style="width:'+g.count/max*100+'%"></span></span><b>'+g.count+'</b></button>').join(''):'<p>No components to display.</p>';
    el('component-clear').hidden=!el('filter-partName').value;
    const target=visible.findIndex(r=>r.id===revealId);if(target>=0){page=Math.floor(target/50);expanded.add(model.normalize(visible[target].serial));}revealId=null;
    el('equipment-count').textContent=equipment.length+' matching equipment · '+visible.length+' matching BOM items. Expand equipment to see its complete BOM; highlighted rows match the current search and filters.';
    const componentRows=group=>'<div class="bom-scroll" tabindex="0" aria-label="Complete BOM for '+esc(group.serial)+'"><table><thead><tr><th>Part Name</th><th>Part No.</th><th>Materials</th><th>Remark</th><th>Actions</th></tr></thead><tbody>'+group.records.map(r=>'<tr class="'+(matching.has(r.id)?'bom-match':'')+'" data-bom-component-id="'+esc(r.id)+'">'+['partName','partNo','materials','remark'].map(f=>'<td>'+esc(r[f]||'—')+'</td>').join('')+'<td>'+actions(r)+'</td></tr>').join('')+'</tbody></table></div>';
    el('explorer').innerHTML=view!=='explorer'?'':equipment.map((g,i)=>'<details class="bom-equipment" data-bom-equipment="'+esc(g.key)+'" '+(expanded.has(g.key)?'open':'')+'><summary><span class="bom-equipment-title"><strong>Serial No. '+esc(g.serial||'(Blank)')+'</strong><span>'+g.records.length+' components · '+g.matching+' matching</span></span><span class="bom-equipment-meta">'+['tag','drawing','model'].map(f=>'<span><b>'+esc(labels[f])+'</b> '+g.metadata[f].map(v=>esc(v||'(Blank)')).join(', ')+'</span>').join('')+'</span></summary><div id="bom-equipment-components-'+i+'">'+(expanded.has(g.key)?componentRows(g):'')+'</div></details>').join('')||'<p>'+(records.length?'No equipment matches the current search and filters.':'No BOM records yet. Import a workbook to begin.')+'</p>';
    el('explorer').querySelectorAll('details').forEach((details,i)=>details.addEventListener('toggle',()=>{
      const key=equipment[i].key;if(details.open){expanded.add(key);if(!details.lastElementChild.children.length)details.lastElementChild.innerHTML=componentRows(equipment[i]);}else expanded.delete(key);
    }));
    el('explorer').hidden=view!=='explorer';el('equipment-count').hidden=view!=='explorer';el('records-view').hidden=view!=='records';
    for(const name of ['explorer','records'])el('view-'+name).setAttribute('aria-pressed',String(view===name));
    const pages=Math.max(1,Math.ceil(visible.length/50));page=Math.min(page,pages-1);
    el('count').textContent=visible.length+' of '+records.length+' BOM items · shared across all entities';
    el('rows').innerHTML=visible.slice(page*50,page*50+50).map(r=>'<tr>'+fields.map(f=>'<td>'+esc(r[f]||'—')+'</td>').join('')+'<td>'+actions(r)+'</td></tr>').join('')||'<tr><td colspan="10">'+(records.length?'No records match.':'No BOM records yet. Import a workbook to begin.')+'</td></tr>';
    el('page').textContent='Page '+(page+1)+' of '+pages;el('prev').disabled=page===0;el('next').disabled=page===pages-1;
  }
  function actions(r){return (editable()?'<button class="ten-act-btn bom-edit" data-bom-edit="'+esc(r.id)+'">Edit</button> ':'')+'<button class="ten-act-btn" data-bom-history="'+esc(r.id)+'">v'+r.version+' · History</button>';}
  async function load(){
    if(!window.lenogCanView('bapteec_bom'))return false;
    const id=++loadId;
    try{const [data,history]=await Promise.all([api(),api('/imports')]);if(id!==loadId)return;records=data.records;options();render();
      el('imports').innerHTML=history.imports.map(i=>'<tr><td>'+esc(i.filename)+'</td><td>'+esc(new Date(i.imported_at).toLocaleString())+'</td><td>'+esc(i.user_email)+'</td><td>'+summary(i.summary)+'</td><td><button class="ten-act-btn" data-bom-download="'+i.id+'">Download</button></td></tr>').join('')||'<tr><td colspan="5">No imports yet.</td></tr>';return true;
    }catch(e){status(e.message,true);el('count').textContent='BOM unavailable. Use Refresh to retry.';return false;}
  }
  async function discard(){const old=preview;preview=null;el('preview').hidden=true;lock();if(old?.token)await api('/preview/'+old.token,{method:'DELETE'}).catch(()=>{});}
  async function upload(file){
    if(busy||!editable()||!file)return;
    busy=true;lock();await discard();
    try{
      if(!/\.xlsx$/i.test(file.name)||file.size>10*1024*1024)throw new Error('Choose one .xlsx file of at most 10 MB.');
      status('Reading and validating BOM…');
      preview=await api('/preview',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:await file.arrayBuffer()});
      el('summary').textContent=summary(preview.summary);
      el('errors').innerHTML=preview.errors.map(e=>'<p>Row '+e.row+': '+esc(e.message)+'</p>').join('');
      el('preview-rows').innerHTML=preview.rows.map(r=>'<tr><td>'+r.rowNumber+'</td><td>'+r.action+'</td>'+['serial','partName','partNo','materials','tag','remark'].map(f=>'<td>'+esc(r.record[f]||'—')+'</td>').join('')+'</tr>').join('');
      el('conflicts').innerHTML=(preview.conflicts||[]).map(c=>'<section class="bom-conflict"><h4>Row '+c.rowNumber+' · '+esc(c.current.serial)+' / '+esc(c.current.partName)+'</h4><p>Manual change by '+esc(c.changedBy)+' at '+esc(c.changedAt)+'</p><table><thead><tr><th>Field</th><th>Current value</th><th>Excel value</th></tr></thead><tbody>'+c.fields.map(f=>'<tr><td>'+esc(labels[f])+'</td><td>'+esc(c.current[f]||'—')+'</td><td>'+esc(c.incoming[f]||'—')+'</td></tr>').join('')+'</tbody></table><label>Choose how to handle this conflict<select class="reg-inp" data-bom-conflict="'+c.id+'"><option value="keep">Keep manual changes</option><option value="overwrite">Replace with Excel values</option></select></label></section>').join('');
      el('confirm').textContent=preview.conflicts?.length?'Import with selected choices':'Retry import';
      el('preview').hidden=false;
      if(preview.token && !preview.conflicts?.length)await savePreview();
      else if(preview.token)status(preview.conflicts.length+' manual-change conflicts found. Review current and Excel values, choose how to handle each, then import. No changes saved yet.');
      else status('Import rejected; no changes saved. Correct the listed rows and upload again. Validation: '+summary(preview.summary),true);
    }catch(e){status(e.message+(preview?.token?' Use Retry import to retry this upload.':''),true);}finally{busy=false;el('file').value='';lock();}
  }
  async function savePreview(){
    status('Validation passed. Importing BOM…');
    const r=await api('/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:preview.token,confirm:true,conflictChoices:[...el('conflicts').querySelectorAll('[data-bom-conflict]')].map(s=>({id:s.dataset.bomConflict,action:s.value}))})});
    preview=null;el('preview').hidden=true;
    const refreshed=await load();
    status('Import saved: '+summary(r.summary)+(refreshed?'':'. Dashboard refresh failed; use Refresh to reload saved records.'),!refreshed);
  }
  el('confirm').onclick=async()=>{
    if(busy||!preview?.token||!editable())return;busy=true;lock();
    try{await savePreview();}catch(e){status(e.message+' Use Retry import to retry this upload.',true);}finally{busy=false;lock();}
  };
  el('cancel').onclick=()=>{if(!busy){discard();status('Import cancelled. Nothing saved.');}};
  for(const [f,label]of filters){const wrapper=document.createElement('label');wrapper.innerHTML=esc(label)+'<select class="reg-inp" id="bom-filter-'+f+'"><option value="">All '+esc(label)+'</option></select>';el('filters').appendChild(wrapper);el('filter-'+f).onchange=()=>{page=0;render();};}
  el('search').oninput=()=>{page=0;render();};el('refresh').onclick=load;
  for(const name of ['explorer','records'])el('view-'+name).onclick=()=>{view=name;render();};
  el('chart').onclick=e=>{const button=e.target.closest('[data-bom-component]');if(!button)return;const select=el('filter-partName');select.value=model.normalize(select.value)===model.normalize(button.dataset.bomComponent)?'':button.dataset.bomComponent;page=0;render();};
  el('component-clear').onclick=()=>{el('filter-partName').value='';page=0;render();};
  el('reset').onclick=()=>{el('search').value='';filters.forEach(([f])=>el('filter-'+f).value='');page=0;render();};
  el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};
  el('file').onchange=e=>upload(e.target.files[0]);
  el('drop').ondragover=e=>{e.preventDefault();if(editable()&&!busy)el('drop').classList.add('dragging');};
  el('drop').ondragleave=()=>el('drop').classList.remove('dragging');
  el('drop').ondrop=e=>{e.preventDefault();el('drop').classList.remove('dragging');if(e.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}upload(e.dataTransfer.files[0]);};
  const recordAction=async e=>{
    const edit=e.target.closest('[data-bom-edit]');if(edit){openEditor(edit.dataset.bomEdit);return;}
    const b=e.target.closest('[data-bom-history]');if(!b)return;
    el('history').showModal();el('history-content').textContent='Loading…';
    try{const r=await api('/records/'+b.dataset.bomHistory+'/history');el('history-content').innerHTML=r.history.map(h=>'<section><h4>v'+h.version+' · '+esc(h.imported_at)+'</h4><p>'+esc(h.user_email)+' · '+esc(h.filename)+(h.source_type==='manual'?' · Manual change':' · row '+h.source_row)+'</p><dl>'+fields.map(f=>'<dt>'+esc(labels[f])+'</dt><dd>'+esc(h.data[f]||'—')+'</dd>').join('')+'</dl></section>').join('');}catch(e){el('history-content').textContent=e.message;}
  };
  el('rows').onclick=recordAction;el('explorer').onclick=recordAction;
  function openEditor(id){
    if(!editable()||busy)return;
    editing=id?records.find(r=>r.id===id):null;
    if(id&&!editing){status('Refresh the records and try again.',true);return;}
    el('form').reset();el('editor-error').textContent='';
    el('editor-title').textContent=editing?'Edit BOM Item':'Add BOM Item';
    for(const f of fields)el('input-'+f).value=editing?.[f]||'';
    el('editor').showModal();el('input-serial').focus();
  }
  el('add').onclick=()=>openEditor();
  el('form').onsubmit=async e=>{
    e.preventDefault();if(busy||!editable()||!el('form').reportValidity())return;
    busy=true;lock();el('editor-error').textContent='';
    const input=Object.fromEntries(fields.map(f=>[f,el('input-'+f).value]));
    if(editing)input.version=editing.version;
    try{
      const result=await api('/records'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
      el('editor').close();revealId=result.id;
      const refreshed=await load();
      status((result.changed?'BOM item saved. Revision history updated.':'No changes to save.')+(refreshed?'': ' Use Refresh to reload saved records.'),!refreshed);
    }catch(error){el('editor-error').textContent=error.message;if(error.status===409)await load();}
    finally{busy=false;lock();}
  };
  el('editor-cancel').onclick=()=>{if(!busy)el('editor').close();};
  el('editor').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  el('history-close').onclick=()=>el('history').close();
  el('imports').onclick=async e=>{
    const b=e.target.closest('[data-bom-download]');if(!b)return;
    try{const r=await fetch('/api/bapteec-bom/imports/'+b.dataset.bomDownload+'/workbook',{headers:{'X-User-Email':window.__LENOG_USER__.email}});if(!r.ok)throw new Error('Download failed.');const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download=decodeURIComponent(r.headers.get('Content-Disposition').split("UTF-8''")[1]);a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){status(e.message,true);}
  };
  SHARED.push('bapteec-bom');curEntity['bapteec-bom']='all';TITLES['bapteec-bom']='BAPTEEC BOM';RENDERERS['bapteec-bom']=load;
  function sync(){if(!document.hidden&&document.getElementById('v-bapteec-bom').classList.contains('active')&&!busy&&!el('editor').open)load();}
  window.addEventListener('focus',sync);setInterval(sync,30000);lock();
})();
