'use strict';
const {createHash} = require('node:crypto');
const LIST = 'lenog_crm_opps', COUNTER = 'lenog_crm_opps_ctr';
const RESET = 'lenog_opportunity_reset_dec2026';
// Exact reviewed register: OPP-023, OPP-024 and OPP-026. Even a note change cancels the reset.
const approved = '696944ead07d96c177f377908d9d8529a2547e2bac3fa70fc34abfd982de0add';
const active = new Set(['New','Contacted','Qualified','Proposal','Tender','Negotiation']);

function store(db) {
  const read = db.prepare('SELECT value FROM kv_store WHERE key=?');
  const write = db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt');
  return {get:key=>read.get(key)?.value, put:(key,value)=>write.run(key,value,new Date().toISOString())};
}
function resetApprovedOpportunities(db) {
  const {get,put}=store(db);
  return db.transaction(()=>{
    if(get(RESET)) return false;
    const list=get(LIST);
    if(!list || get(COUNTER)!=='26' || createHash('sha256').update(list).digest('hex')!==approved) {
      console.warn('Opportunity reset skipped: register changed. Review before resetting.');
      return false;
    }
    // Reusing numbers must not attach old proposals to new opportunities.
    let proposals;
    try { proposals=JSON.parse(get('lenog_crm_proposals')||'[]'); } catch { return false; }
    if(!Array.isArray(proposals) || proposals.some(p=>p?.linkedOppId)) {
      console.warn('Opportunity reset skipped: check proposal links.');
      return false;
    }
    put(LIST,'[]'); put(COUNTER,'0'); put(RESET,'complete');
    return true;
  })();
}
function valid(o){
  return typeof o.name==='string' && o.name.trim() &&
    (!active.has(o.st) || (typeof o.nxt==='string' && o.nxt.trim())) &&
    (o.st!=='Lost' || (typeof o.lossReason==='string' && o.lossReason.trim()));
}
// After the store permission and audit checks. Each save changes exactly one row.
function install(app,db){
  const {get,put}=store(db);
  const commit=db.transaction((body,rows)=>{
    const current=JSON.parse(get(LIST)||'[]'), counter=Number(get(COUNTER)||0);
    if(body.expectedCounter!==counter || body.expected!==JSON.stringify(current))return false;
    if(body.value===body.expected)return true;
    const previous=new Map(current.map(o=>[o.id,o]));
    if(new Set(rows.map(o=>o?.id)).size!==rows.length)return false;
    const changed=rows.filter(o=>JSON.stringify(o)!==JSON.stringify(previous.get(o?.id)));
    if(rows.length===current.length-1 && !changed.length){
      // Deleting a record never frees its number.
      put(LIST,body.value);return true;
    }
    if(changed.length!==1 || !changed[0] || !valid(changed[0]))return false;
    const id=changed[0].id;
    if(!previous.has(id)){
      if(rows.length!==current.length+1 || id!=='OPP-'+String(counter+1).padStart(3,'0'))return false;
      put(COUNTER,String(counter+1));
    }else if(rows.length!==current.length)return false;
    put(LIST,body.value);return true;
  });
  function guard(req,res,next){
    if(![LIST,COUNTER].includes(req.params.key))return next();
    if(req.method==='PUT' && req.params.key===LIST){
      let rows;
      try {rows=JSON.parse(req.body.value);}catch {return res.status(400).json({error:'Invalid opportunity data.'});}
      if(Array.isArray(rows) && commit(req.body,rows))return res.json({ok:true});
    }
    res.status(409).json({error:'Opportunity not saved. Refresh the register and check the required fields.'});
  }
  app.put('/api/store/:key',guard);
  app.delete('/api/store/:key',guard);
}
module.exports={install,resetApprovedOpportunities,RESET};
