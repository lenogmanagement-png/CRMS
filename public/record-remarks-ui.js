(function(){
  'use strict';
  const stores=new Map(),mounts=new Map();
  const labels={trading:'Trading quote',customer:'Customer PO',supplier:'Supplier PO'};
  const canEdit=()=>!!window.lenogCanEdit?.('trading_performance');
  let active=null,dialog=null,controls=null,owner=null;
  function node(tag,className,text){
    const element=document.createElement(tag);
    if(className)element.className=className;
    if(text!==undefined)element.textContent=text;
    return element;
  }
  function button(text,action,className){
    const element=node('button',className||'ten-act-btn',text);
    element.type='button';element.addEventListener('click',action);return element;
  }
  function store(type){
    if(!stores.has(type))stores.set(type,{values:new Map(),status:'loading',error:'',generation:0,promise:null});
    return stores.get(type);
  }
  async function request(type,id,options={}){
    const response=await fetch('/api/trading-record-remarks/'+type+(id===null?'':'/'+encodeURIComponent(id)),{
      credentials:'include',cache:'no-store',...options,
      headers:{'X-User-Email':window.__LENOG_USER__?.email||'',...(options.body?{'Content-Type':'application/json'}:{})}
    });
    let result;
    try{result=await response.json();}catch(_){throw new Error('The server returned an unreadable response. Please try again.');}
    if(!response.ok){
      const error=new Error(typeof result.error==='string'?result.error:'Remarks could not be saved or loaded. Please try again.');
      error.status=response.status;throw error;
    }
    return result;
  }
  function empty(id){return {recordId:id,text:'',version:0,updatedAt:null};}
  function valid(value){return value&&value.recordId!=null&&typeof value.text==='string'&&Number.isInteger(value.version)&&value.version>=0;}
  function refresh(type){
    for(const [bodyId,mount] of mounts){
      if(mount.type!==type)continue;
      const body=document.getElementById(bodyId);
      if(!body)continue;
      for(const cell of body.querySelectorAll('[data-remarks-record-id]'))renderCell(cell,type,cell.dataset.remarksRecordId,cell.dataset.remarksLabel);
    }
  }
  function load(type,force=false){
    const state=store(type);
    if(state.promise&&!force)return state.promise;
    const generation=++state.generation;
    state.status='loading';state.error='';refresh(type);
    const work=(async()=>{
      try{
        const result=await request(type,null);
        if(!Array.isArray(result.remarks)||!result.remarks.every(valid))throw new Error('Remarks response was incomplete. Please retry.');
        if(state.generation!==generation)return false;
        const incoming=new Map(result.remarks.map(value=>[String(value.recordId),value]));
        // Never let a GET started before a successful save roll that save back.
        for(const [id,value] of state.values){
          if(value.version>(incoming.get(id)?.version??0))incoming.set(id,value);
        }
        state.values=incoming;state.status='ready';refresh(type);return true;
      }catch(error){
        if(state.generation!==generation)return false;
        state.status='error';state.error=error.message;refresh(type);return false;
      }finally{if(state.generation===generation)state.promise=null;}
    })();
    state.promise=work;return work;
  }
  function renderCell(cell,type,id,label){
    const state=store(type);
    cell.replaceChildren();cell.setAttribute('aria-busy',String(state.status==='loading'));
    if(state.status==='loading'){
      const skeleton=node('div','record-remarks-skeleton');
      skeleton.setAttribute('aria-hidden','true');
      cell.append(skeleton,node('span','record-remarks-muted','Loading remarks…'));return;
    }
    if(state.status==='error'){
      const retry=button('Retry remarks',()=>load(type,true));
      retry.dataset.remarksRetry=type;
      cell.append(node('div','record-remarks-error','Remarks unavailable.'),retry);
      cell.title=state.error;return;
    }
    cell.removeAttribute('title');
    const value=state.values.get(id)||empty(id);
    cell.append(node('div',value.text?'record-remarks-preview':'record-remarks-muted',value.text||'No remarks'));
    const edit=canEdit();
    if(edit||value.text){
      const trigger=button(edit?(value.text?'Edit remarks':'Add remarks'):'View remarks',()=>open(type,id,label));
      trigger.dataset.remarksOpen=id;
      trigger.setAttribute('aria-label',(edit?'Edit':'View')+' remarks for '+label);
      cell.append(trigger);
    }
  }
  function ensureDialog(){
    if(dialog)return;
    dialog=node('dialog','record-remarks-dialog');dialog.id='record-remarks-dialog';
    dialog.setAttribute('aria-labelledby','record-remarks-title');
    const header=node('div','record-remarks-header'),title=node('h2',null,'Record remarks'),subtitle=node('p');
    title.id='record-remarks-title';subtitle.id='record-remarks-reference';
    header.append(title,subtitle);
    const content=node('div','record-remarks-content'),label=node('label',null,'Remarks');
    label.htmlFor='record-remarks-text';
    const input=node('textarea','record-remarks-input');
    input.id='record-remarks-text';input.maxLength=4000;
    input.setAttribute('aria-describedby','record-remarks-help record-remarks-status');
    const meta=node('div','record-remarks-meta'),help=node('span',null,'Saved separately from Excel uploads.'),count=node('span');
    help.id='record-remarks-help';count.id='record-remarks-count';
    meta.append(help,count);
    const status=node('p','record-remarks-status');status.id='record-remarks-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    content.append(label,input,meta,status);
    const actions=node('div','record-remarks-actions');
    const reload=button('Reload latest',reloadLatest),cancel=button('Cancel',close),saveButton=button('Save',save,'ten-act-btn record-remarks-save');
    reload.id='record-remarks-reload';cancel.id='record-remarks-cancel';saveButton.id='record-remarks-save';reload.hidden=true;
    actions.append(reload,cancel,saveButton);dialog.append(header,content,actions);document.body.append(dialog);
    controls={subtitle,input,count,status,reload,cancel,save:saveButton};
    input.addEventListener('input',()=>{
      count.textContent=input.value.length+' / 4,000';
      if(active){active.dirty=input.value!==active.original;cancel.textContent=active.edit?'Cancel':'Close';if(!active.conflict)message('');}
    });
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  }
  function message(text,state=''){
    controls.status.textContent=text;controls.status.dataset.state=state;
  }
  function busy(value){
    active.busy=value;dialog.setAttribute('aria-busy',String(value));
    controls.input.readOnly=value||!active.edit;
    controls.save.disabled=controls.cancel.disabled=controls.reload.disabled=value;
    controls.save.textContent=value?'Saving…':'Save';
  }
  function open(type,id,label){
    if(active)return;
    ensureDialog();
    const value=store(type).values.get(id)||empty(id),edit=canEdit();
    active={type,id,version:value.version,original:value.text,edit,dirty:false,busy:false,conflict:false,trigger:document.activeElement};
    controls.subtitle.textContent=labels[type]+' · '+label;
    controls.input.value=value.text;controls.input.readOnly=!edit;
    controls.count.textContent=value.text.length+' / 4,000';
    controls.save.hidden=!edit;controls.reload.hidden=true;
    controls.cancel.textContent=edit?'Cancel':'Close';busy(false);
    message(edit?'Changes are saved only when you select Save.':'Read-only. You do not have permission to edit remarks.');
    dialog.showModal();controls.input.focus();
  }
  function close(){
    if(!active||active.busy)return;
    const trigger=active.trigger;
    dialog.close();active=null;
    if(trigger?.isConnected)trigger.focus();
  }
  async function save(){
    if(!active||active.busy)return;
    if(!canEdit()){message('You no longer have permission to edit remarks. Your draft has not been saved.','error');return;}
    const current=active,text=controls.input.value;
    if(text.length>4000){message('Remarks must be 4,000 characters or fewer.','error');return;}
    busy(true);message('Saving remarks…');
    try{
      const value=await request(current.type,current.id,{method:'PUT',body:JSON.stringify({text,version:current.version})});
      if(!valid(value)||String(value.recordId)!==current.id)throw new Error('Could not confirm the saved remarks. Reload latest before trying again.');
      if(active!==current)return;
      const state=store(current.type);state.values.set(current.id,value);
      // GET responses merge by version, so pending loads cannot undo this save.
      // Keep any loading/error state for other records rather than implying blanks.
      current.version=value.version;current.original=value.text;current.dirty=false;current.conflict=false;
      controls.input.value=value.text;controls.count.textContent=value.text.length+' / 4,000';
      controls.reload.hidden=true;controls.cancel.textContent='Close';
      refresh(current.type);message('Remarks saved.','success');
    }catch(error){
      if(active!==current)return;
      current.conflict=error.status===409;
      controls.reload.hidden=!current.conflict;
      message(current.conflict?'A newer edit exists. Your draft is still here. Copy it before choosing Reload latest, which replaces your draft.':error.message+' Your draft has been kept.','error');
    }finally{if(active===current)busy(false);}
  }
  async function reloadLatest(){
    if(!active||active.busy)return;
    if(active.dirty&&!window.confirm('Replace your unsaved draft with the latest saved remarks?'))return;
    const current=active;busy(true);controls.save.textContent='Save';message('Loading latest remarks…');
    const loaded=await load(current.type,true);
    if(active!==current)return;
    if(loaded){
      const value=store(current.type).values.get(current.id)||empty(current.id);
      current.original=value.text;current.version=value.version;current.dirty=false;current.conflict=false;
      controls.input.value=value.text;controls.count.textContent=value.text.length+' / 4,000';
      controls.reload.hidden=true;message('Latest remarks loaded. You can now edit and save.');
    }else message('Could not load latest remarks. Your draft has been kept. Try Reload latest again.','error');
    busy(false);
  }
  window.mountRemarks=function(bodyId,type,records){
    if(!labels[type]||!Array.isArray(records))return;
    const user=window.__LENOG_USER__?.email||'';
    if(owner!==user){
      for(const state of stores.values())state.generation++;
      stores.clear();mounts.clear();owner=user;
      if(active){dialog.close();active=null;}
    }
    const body=document.getElementById(bodyId);if(!body)return;
    mounts.set(bodyId,{type});
    // Snapshot the actual filtered/sorted renderer output before pagination.
    const rows=Array.from(body.rows).filter(row=>row.cells.length>1);
    rows.forEach((row,index)=>{
      const record=records[index];if(!record||record.id==null)return;
      const id=String(record.id),data=record.data||record;
      const reference=type==='supplier'?data.supplierPo:type==='customer'?data.customerPo:record.no;
      const label=String(reference||id)+' · '+String(record.entity||'').toUpperCase();
      row.dataset.recordId=id;
      row.querySelector('[data-remarks-record-id]')?.remove();
      const cell=node('td','record-remarks-cell');
      cell.dataset.remarksRecordId=id;cell.dataset.remarksType=type;cell.dataset.remarksLabel=label;
      row.append(cell);renderCell(cell,type,id,label);
    });
    if(records.length)load(type,true);
  };
})();
