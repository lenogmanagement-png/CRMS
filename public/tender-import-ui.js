/* Tender masterlist imports share the existing TENDERS collection and analytics. */
(() => {
  'use strict';
  const $ = id => document.getElementById('ten-import-'+id);
  const canView = () => !!window.lenogCanView?.('tenders');
  const canEdit = () => !!window.lenogCanEdit?.('tenders');
  const escape = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let preview = null, busy = false;
  const status = (message,error=false) => { $('status').textContent=message; $('status').classList.toggle('error',error); };
  const headers = () => ({'X-User-Email':window.__LENOG_USER__?.email || ''});
  async function api(route, options={}) {
    const r = await fetch('/api/tender-masterlist'+route,{...options,headers:{...headers(),...options.headers}});
    const data = await r.json().catch(()=>({error:'Could not read the server response.'}));
    if (!r.ok) throw new Error(data.error || 'Import request failed.');
    return data;
  }
  function setBusy(value) {
    busy=value;
    for (const id of ['entity','input','confirm','cancel']) $(id).disabled=value;
    $('drop').setAttribute('aria-busy',String(value));
  }
  async function history() {
    if (!canView()) return;
    try {
      const data=await api('/imports');
      $('history').innerHTML=data.imports.length?data.imports.map(r=>`<tr><td>${escape(r.filename)}</td><td>${escape(r.entity.toUpperCase())}</td><td>${escape(r.imported_at)}</td><td>${escape(r.user_email)}</td><td>${escape(resultSummary(r.summary))}</td></tr>`).join(''):'<tr><td colspan="5">No tender masterlist imports yet.</td></tr>';
    } catch(e) {$('history').textContent=e.message;}
  }
  function resultSummary(s) {
    return `${s.added} added · ${s.retained} existing protected · ${s.skipped} skipped · ${s.duplicates} duplicates · ${s.invalid} invalid`;
  }
  function draw(p) {
    const s=p.summary;
    $('summary').textContent=`${p.entity.toUpperCase()} · ${p.sheet} · ${s.total} rows: ${s.added} new, ${s.existingMatches} existing matches for review (${s.conflicts} with differences), ${s.duplicates} duplicates, ${s.invalid} invalid. ${s.mappingReview} rows need mapping review. Existing tenders are protected and cannot be updated by this importer. Only selected new records will be added after confirmation.`;
    const extras={sourceNo:'Source row number (retained in import history)',registeredCompany:'Entity (validated against selection)',close:'close + closeDate',clarif:'clarif + clarifDate'};
    $('mapping').innerHTML='<table class="dt"><thead><tr><th>Excel column</th><th>CRM field</th></tr></thead><tbody>'+p.headers.map((h,i)=>`<tr><td>${escape(h)}</td><td>${escape(extras[p.fields[i]]||p.fields[i])}</td></tr>`).join('')+'</tbody></table>';
    $('review-rows').innerHTML=p.rows.map(row=>{
      const messages=[...row.errors,...row.warnings].map(v=>`<p>${escape(v)}</p>`).join('');
      const changes=(row.changes?.length?'<p>Workbook differences — review only:</p>':'')+(row.changes||[]).map(c=>`<div><strong>${escape(c.label)}</strong>: ${escape(c.existing)||'(blank)'} → ${escape(c.incoming)}</div>`).join('');
      const proposed=row.action==='add'?'<details><summary>View imported values</summary>'+Object.entries(row.record).map(([f,v])=>`<div><strong>${escape(f)}</strong>: ${escape(v)}</div>`).join('')+'</details>':'';
      let action=escape(row.action);
      if (row.action==='review') action='Existing match — protected; review only';
      if (row.action==='add') action=`<select class="reg-sel" data-tender-row="${row.rowNumber}" aria-label="Action for Excel row ${row.rowNumber}">${row.needsReview?'<option value="skip">Skip — review mapping</option><option value="add">Approve mapping and add</option>':'<option value="add">Add tender</option><option value="skip">Skip</option>'}</select>`;
      return `<tr><td>${row.rowNumber}</td><td><strong>${escape(row.record.bbRef||row.existingRef||'(missing)')}</strong><div>${escape(row.record.itbName||row.raw.itbName)}</div></td><td>${messages}${changes}${proposed}${row.action==='invalid'?'<p>Correct this row in the workbook and upload again.</p>':''}</td><td>${action}</td></tr>`;
    }).join('');
    $('preview').hidden=false;
    $('confirm').disabled=!p.rows.some(r=>r.action==='add');
  }
  window.tenderMasterlistUpload=async file=>{
    if (!file || busy || !canEdit()) return;
    preview=null; $('preview').hidden=true;
    if (!/\.xlsx$/i.test(file.name) || file.size>10*1024*1024 || !file.size) {status('Choose a non-empty .xlsx workbook up to 10 MB.',true);return;}
    setBusy(true);status('Reading and validating '+file.name+'…');
    try {
      preview=await api('/preview?entity='+encodeURIComponent($('entity').value),{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:file});
      if(preview.policy!=='new-records-only'){preview=null;throw new Error('The protected new-records-only importer is not active on this server. No records changed.');}
      draw(preview);status('Preview ready. No tender records have changed.');
    } catch(e) {status(e.message,true);} finally {setBusy(false);if(preview)$('confirm').disabled=!preview.rows.some(r=>r.action==='add');$('input').value='';}
  };
  $('input').addEventListener('change',e=>handleTenderImport(e.target.files[0]));
  for (const type of ['dragenter','dragover']) $('drop').addEventListener(type,e=>{e.preventDefault();if(canEdit()&&!busy)$('drop').classList.add('dragover');});
  $('drop').addEventListener('dragleave',()=> $('drop').classList.remove('dragover'));
  $('drop').addEventListener('drop',e=>{e.preventDefault();$('drop').classList.remove('dragover');if(e.dataTransfer.files.length!==1){status('Drop one workbook at a time.',true);return;}handleTenderImport(e.dataTransfer.files[0]);});
  const cancel=()=>{preview=null;$('preview').hidden=true;$('input').value='';status('Preview cancelled. No tender records changed.');};
  $('cancel').addEventListener('click',cancel);
  $('entity').addEventListener('change',()=>{preview=null;$('preview').hidden=true;status('Entity changed. Upload the workbook for '+$('entity').value.toUpperCase()+'.');});
  $('confirm').addEventListener('click',async()=>{
    if (!preview || busy || !canEdit()) return;
    const choices=[...$('review-rows').querySelectorAll('[data-tender-row]')].map(el=>({rowNumber:Number(el.dataset.tenderRow),action:el.value}));
    setBusy(true);status('Adding selected new tenders…');
    try {
      const saved=await api('/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:preview.token,confirm:true,choices})});
      TENDERS=saved.records;
      Object.assign(BB_COUNTERS,saved.counters);
      window.__LENOG_ACCEPT_TENDERS__(saved.records,saved.counters);
      closeTenderDetail();
      renderTenders();renderDashboard();
      // Existing performance and report views read the same live TENDERS array when opened.
      preview=null;$('preview').hidden=true;status('Import saved: '+resultSummary(saved.summary));
      await history();
    } catch(e) {status(e.message,true);} finally {setBusy(false);if(!preview)$('confirm').disabled=true;}
  });
  if (!canEdit()) document.querySelector('.tender-import-edit').hidden=true;
  history();
})();
