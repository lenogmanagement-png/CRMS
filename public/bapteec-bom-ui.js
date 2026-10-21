(function(){
  'use strict';
  const el=id=>document.getElementById('bom-'+id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fields=['no','serial','drawing','tag','model','partName','partNo','materials','remark'];
  const filters=[['serial','Serial No.'],['drawing','Drawing No.'],['tag','TAG No.'],['model','Model No.'],['partName','Part Name'],['materials','Materials']];
  const editable=()=>window.lenogCanEdit('equipment');
  let records=[],preview=null,busy=false,page=0,loadId=0;
  const status=(s,error=false)=>{el('status').textContent=s;el('status').classList.toggle('bom-error',error);};
  async function api(path='',options={}){
    const r=await fetch('/api/bapteec-bom'+path,{...options,headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...options.headers}});
    const data=await r.json();if(!r.ok)throw new Error(data.error||'BOM request failed.');return data;
  }
  const summary=s=>`${s.added} added · ${s.updated} updated · ${s.skipped ?? ((s.unchanged || 0) + (s.duplicates || 0))} skipped (${s.unchanged || 0} unchanged, ${s.duplicates || 0} duplicate rows) · ${s.rejected ?? s.invalid ?? 0} rejected`;
  function lock(){el('file').disabled=busy||!editable();el('confirm').disabled=busy||!editable()||!preview?.token;el('cancel').disabled=busy;}
  function options(){
    for(const [f,label]of filters){const select=el('filter-'+f),old=select.value;const values=[...new Set(records.map(r=>r[f]))].sort();select.innerHTML='<option value="">All '+esc(label)+'</option>'+values.map(v=>'<option value="'+esc(v||'__blank__')+'">'+esc(v||'(Blank)')+'</option>').join('');select.value=old;}
  }
  function render(){
    const q=el('search').value.trim().toLowerCase();
    const visible=records.filter(r=>(!q||fields.some(f=>r[f].toLowerCase().includes(q)))&&filters.every(([f])=>!el('filter-'+f).value||r[f]===(el('filter-'+f).value==='__blank__'?'':el('filter-'+f).value)));
    const unique=f=>new Set(visible.map(r=>r[f].trim().replace(/\s+/g,' ').toLowerCase()).filter(Boolean)).size;
    el('stats').innerHTML=[['Total BOM items',visible.length],['Unique serial numbers',unique('serial')],['Drawings',unique('drawing')],['Materials',unique('materials')]].map(([label,n])=>'<div><strong>'+n.toLocaleString()+'</strong><span>'+label+'</span></div>').join('');
    const groups=new Map();for(const r of visible){const key=r.partName.toLowerCase();const g=groups.get(key)||{label:r.partName,count:0};g.count++;groups.set(key,g);}
    const distribution=[...groups.values()].sort((a,b)=>b.count-a.count),max=distribution[0]?.count||1;
    el('chart').innerHTML=distribution.length?distribution.map(g=>'<div class="bom-bar-row"><span>'+esc(g.label)+'</span><div><div class="bom-bar" style="width:'+g.count/max*100+'%"></div></div><b>'+g.count+'</b></div>').join(''):'<p>No components to display.</p>';
    const pages=Math.max(1,Math.ceil(visible.length/50));page=Math.min(page,pages-1);
    el('count').textContent=visible.length+' of '+records.length+' BOM items · shared across all entities';
    el('rows').innerHTML=visible.slice(page*50,page*50+50).map(r=>'<tr>'+fields.map(f=>'<td>'+esc(r[f]||'—')+'</td>').join('')+'<td><button class="ten-act-btn" data-bom-history="'+r.id+'">v'+r.version+' · History</button></td></tr>').join('')||'<tr><td colspan="10">'+(records.length?'No records match.':'No BOM records yet. Import a workbook to begin.')+'</td></tr>';
    el('page').textContent='Page '+(page+1)+' of '+pages;el('prev').disabled=page===0;el('next').disabled=page===pages-1;
  }
  async function load(){
    if(!window.lenogCanView('equipment'))return false;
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
      el('preview').hidden=false;
      if(preview.token)await savePreview();
      else status('Import rejected; no changes saved. Correct the listed rows and upload again. Validation: '+summary(preview.summary),true);
    }catch(e){status(e.message+(preview?.token?' Use Retry import to retry this upload.':''),true);}finally{busy=false;el('file').value='';lock();}
  }
  async function savePreview(){
    status('Validation passed. Importing BOM…');
    const r=await api('/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:preview.token,confirm:true})});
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
  el('reset').onclick=()=>{el('search').value='';filters.forEach(([f])=>el('filter-'+f).value='');page=0;render();};
  el('prev').onclick=()=>{page--;render();};el('next').onclick=()=>{page++;render();};
  el('file').onchange=e=>upload(e.target.files[0]);
  el('drop').ondragover=e=>{e.preventDefault();if(editable()&&!busy)el('drop').classList.add('dragging');};
  el('drop').ondragleave=()=>el('drop').classList.remove('dragging');
  el('drop').ondrop=e=>{e.preventDefault();el('drop').classList.remove('dragging');if(e.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}upload(e.dataTransfer.files[0]);};
  el('rows').onclick=async e=>{
    const b=e.target.closest('[data-bom-history]');if(!b)return;
    el('history').showModal();el('history-content').textContent='Loading…';
    try{const r=await api('/records/'+b.dataset.bomHistory+'/history');el('history-content').innerHTML=r.history.map(h=>'<section><h4>v'+h.version+' · '+esc(h.imported_at)+'</h4><p>'+esc(h.user_email)+' · '+esc(h.filename)+' · row '+h.source_row+'</p><dl>'+fields.map(f=>'<dt>'+esc(f)+'</dt><dd>'+esc(h.data[f]||'—')+'</dd>').join('')+'</dl></section>').join('');}catch(e){el('history-content').textContent=e.message;}
  };
  el('history-close').onclick=()=>el('history').close();
  el('imports').onclick=async e=>{
    const b=e.target.closest('[data-bom-download]');if(!b)return;
    try{const r=await fetch('/api/bapteec-bom/imports/'+b.dataset.bomDownload+'/workbook',{headers:{'X-User-Email':window.__LENOG_USER__.email}});if(!r.ok)throw new Error('Download failed.');const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download=decodeURIComponent(r.headers.get('Content-Disposition').split("UTF-8''")[1]);a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){status(e.message,true);}
  };
  SHARED.push('bapteec-bom');curEntity['bapteec-bom']='all';TITLES['bapteec-bom']='BAPTEEC BOM Summary';RENDERERS['bapteec-bom']=load;
  function sync(){if(!document.hidden&&document.getElementById('v-bapteec-bom').classList.contains('active')&&!busy)load();}
  window.addEventListener('focus',sync);setInterval(sync,30000);lock();
})();
