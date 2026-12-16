'use strict';
const {createHash} = require('node:crypto');
const LIST = 'lenog_crm_proposals', COUNTER = 'lenog_crm_pro_ctr';
const RESET = 'lenog_proposal_reset_dec2026';
// Exact reviewed register (untitled LSB drafts PRO-2026-052 and PRO-2026-053).
// Any change to any field, including notes or links, invalidates approval.
const approved = 'c15f49c9c4fa06de3c93bfcedf11ebbfaeda9694153f8354c814e6449e2ae406';
function store(db) {
  const read = db.prepare('SELECT value FROM kv_store WHERE key=?');
  const write = db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt');
  return {get:key=>read.get(key)?.value, put:(key,value)=>write.run(key,value,new Date().toISOString())};
}
function resetApprovedDrafts(db) {
  const {get,put}=store(db);
  return db.transaction(()=>{
    if(get(RESET)) return false;
    const list=get(LIST);
    if(!list || get(COUNTER)!=='53' || createHash('sha256').update(list).digest('hex')!==approved){
      console.warn('Proposal reset skipped: register did not match the approved drafts. Review before resetting.');
      return false;
    }
    put(LIST,'[]'); put(COUNTER,'0'); put(RESET,'complete');
    return true;
  })();
}
// Mounted after the normal store permission, prototype protection and audit checks.
function install(app,db){
  const {get,put}=store(db);
  const visible=value=>JSON.parse(require('./demo-record-policy').visibleValue(LIST,value));
  const commit=db.transaction(body=>{
    const current=visible(get(LIST)||'[]'), counter=Number(get(COUNTER)||0);
    if(body.expectedCounter!==counter || body.expected!==JSON.stringify(current)) return false;
    const next=visible(body.value);
    const added=next.filter(p=>!current.some(old=>old.ref===p.ref));
    if(added.length){
      const p=added[0];
      if(added.length!==1 || next.length!==current.length+1 || !p.name?.trim() ||
        !/^PRO-\d{4}-\d{3,}$/.test(p.ref) || Number(p.ref.split('-')[2])!==counter+1 ||
        (p.st==='Submitted' && p.apr!=='Approved')) return false;
      put(COUNTER,String(counter+1));
    }
    put(LIST,body.value);
    return true;
  });
  const stale=(_req,res)=>res.status(409).json({error:'The proposal register changed. Refresh the CRM before saving again.'});
  app.put('/api/store/'+LIST,(req,res)=>commit(req.body)?res.json({ok:true}):stale(req,res));
  app.put('/api/store/'+COUNTER,stale);
  app.delete(['/api/store/'+LIST,'/api/store/'+COUNTER],stale);
}
module.exports={install,resetApprovedDrafts,RESET};
