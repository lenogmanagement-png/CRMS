(function(){
  'use strict';
  const el=id=>document.getElementById('swec-migration'+(id?'-'+id:'')),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const base='/api/swec-code/migration',headers=()=>({'X-User-Email':window.__LENOG_USER__?.email||''});
  const date=v=>/^\d{4}-\d{2}-\d{2}/.test(v||'')?v.slice(8,10)+'/'+v.slice(5,7)+'/'+v.slice(0,4):'—';
  let report=null,busy=false;
  const status=(text,error)=>{el('status').textContent=text;el('status').style.color=error?'#cf3e4f':'';};
  function table(head,rows){return '<div class="swec-scroll"><table><thead><tr>'+head.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
  function render(){
    const r=report,s=r.summary,e=s.perEntity,loaded=!!r.state.appliedAt;
    el('intro').innerHTML=loaded
      ?'<span class="swec-mig-done">Loaded on '+esc(date(r.state.appliedAt))+' by '+esc(r.state.appliedBy)+'.</span> The page below is showing '+(r.state.source==='registry'?'the new SWEC data (all 3 companies).':'the original SWEC list.')
      :'Source: <strong>'+esc(s.workbook)+'</strong>. This is a review only – nothing has been saved. '+(r.state.available===false?'<strong>Loading needs a database update first.</strong> The original SWEC list stays in use until then.':'Check the figures, download the Excel report if needed, then approve loading.');
    const card=(label,value,note)=>'<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong><small>'+esc(note||'')+'</small></div>';
    el('cards').innerHTML=card('PLMS unique SWEC codes',s.plms.codes.toLocaleString(),s.plms.categories+' categories')+card('PLMS SWEC rows (Code + MOO)',s.plms.rows.toLocaleString(),Object.keys(s.plms.byMoo).length+' MOO types')
      +['lsb','lsk','sp'].map(k=>card(e[k].label+' Active SWEC',e[k].active,'Licence expiry '+date(e[k].licenceExpiry)+(e[k].notActive?' · '+e[k].notActive+' Not Active':''))).join('')
      +card('Held by all 3 / 2 / 1',s.coverage.heldBy3+' / '+s.coverage.heldBy2+' / '+s.coverage.heldBy1,'Exclusive: LSB '+s.coverage.exclusive.lsb+' · LSK '+s.coverage.exclusive.lsk+' · SP '+s.coverage.exclusive.sp);
    const pick=k=>r.outcomes.filter(o=>o.outcome===k);
    const sections=[
      ['Existing CRM entries matched to the LSB tab ('+(s.legacy.matched+s.legacy.moo_corrected)+' of '+s.legacy.total+')',['SWEC Code','Service','MOO','New Status','Remark','Note'],[...pick('moo_corrected'),...pick('matched')].map(o=>[o.code,o.service,o.newMoo,o.newStatus,o.remark,o.note])],
      ['CRM entries set to Not Active ('+s.legacy.not_active+')',['SWEC Code','Service','Old Application Status','Remark','Note'],pick('not_active').map(o=>[o.code||'(no code)',o.service,o.originalStatus||'—',o.remark,o.note])],
      ['New from the workbook, not yet in the CRM ('+r.added.length+')',['Entity','SWEC Code','MOO','Workbook row','Remark'],r.added.map(a=>[a.entity,a.code,a.moo,a.sourceRow,a.remark])],
      ['Skipped from the company tabs ('+r.skipped.length+')',['Entity','Tab row','SWEC Code','Reason'],r.skipped.map(x=>[x.entity,x.row,x.code,x.reason])]
    ];
    if(r.blockers.length)sections.unshift(['Blocked – must be fixed before loading ('+r.blockers.length+')',['CRM ID','SWEC Code','Message'],r.blockers.map(b=>[b.legacyId,b.code,b.message])]);
    el('lists').innerHTML=sections.filter(x=>x[2].length).map(([title,head,rows])=>'<details><summary>'+esc(title)+'</summary>'+table(head,rows)+'</details>').join('');
    el('approve-label').hidden=loaded;el('apply').hidden=loaded;el('apply').disabled=!el('approve').checked||!!r.blockers.length||busy||r.state.available===false;
    el('switch').hidden=!loaded;el('switch').textContent=r.state.source==='registry'?'Switch back to the original SWEC list':'Use the new SWEC data';
  }
  async function load(){
    const canEdit=!!window.lenogCanEdit?.('swec_code');el().hidden=!canEdit;if(!canEdit)return;
    try{const response=await fetch(base,{headers:headers()}),data=await response.json();if(!response.ok)throw new Error(data.error||'Unable to load the review report.');report=data;render();}
    catch(e){el('intro').textContent=e.message;}
  }
  async function post(route,body,done){
    if(busy)return;busy=true;render();status('Working…');
    try{const response=await fetch(base+route,{method:'POST',headers:{...headers(),'Content-Type':'application/json'},body:JSON.stringify(body)}),data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed.');status(done(data));window.dispatchEvent(new Event('swec-code-imported'));}
    catch(e){status(e.message,true);}finally{busy=false;await load();}
  }
  el('approve').onchange=()=>render();
  el('apply').onclick=()=>post('/apply',{confirm:true,reportHash:report.hash},d=>d.alreadyLoaded?'Already loaded – nothing new to add.':'Loaded '+d.inserted.registrations+' registrations, '+d.inserted.masters+' PLMS codes and '+d.inserted.moos+' Code + MOO rows.');
  el('switch').onclick=()=>{const to=report.state.source==='registry'?'legacy':'registry';
    if(to==='legacy'&&!confirm('Show the original SWEC list again? Changes made to the new SWEC data will not appear in the original list.'))return;
    post('/source',{source:to},()=>to==='registry'?'Now showing the new SWEC data.':'Now showing the original SWEC list.');};
  el('download').onclick=async()=>{
    try{const response=await fetch(base+'/report.xlsx',{headers:headers()});if(!response.ok)throw new Error('Unable to download the report.');
      const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download='SWEC-Migration-Review.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    catch(e){status(e.message,true);}
  };
  const previous=RENDERERS['swec-code'];RENDERERS['swec-code']=function(){load();return previous.apply(this,arguments);};
})();
