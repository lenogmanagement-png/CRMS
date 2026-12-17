'use strict';
const {KEY,read}=require('./sourcing-quotation');
const {key}=require('./public/sourcing-quotation-model');
// Last import in the reviewed live register. Do not infer ownership of later uploads.
const through='2026-12-14T01:17:12.453Z';
const legacy=r=>!r.entity||r.entity==='unassigned';
const number=r=>key({...r,entity:'lsb'});
module.exports=function assignReviewedSourcing(db){
 return db.transaction(()=>{
  const state=read(db);
  if(state.lsbAssignment)return false;
  const imports=state.imports.filter(h=>legacy(h)&&h.uploadedAt&&h.uploadedAt<=through);
  if(!imports.length)return false;
  const approved=new Set(imports.map(h=>h.id)),blocked=new Set();
  const counts={records:0,sourcingRecords:0,sourcingRemarks:0,imports:imports.length};
  // Keep both stages and their notes together when a quotation needs review.
  for(const field of ['records','sourcingRecords']){
   const existing=new Set(),pending=new Set();
   for(const r of state[field]||[]){
    const k=number(r);
    if(r.entity==='lsb')existing.add(k);
    if(!legacy(r))continue;
    if(!approved.has(r.importId)||pending.has(k))blocked.add(k);
    pending.add(k);
   }
   for(const k of pending)if(existing.has(k))blocked.add(k);
  }
  const moved=new Set();
  for(const field of ['records','sourcingRecords'])for(const r of state[field]||[]){
   if(!legacy(r)||blocked.has(number(r)))continue;
   r.entity='lsb';counts[field]++;
   if(field==='sourcingRecords')moved.add(number(r));
  }
  for(const note of state.sourcingRemarks||[])if(legacy(note)&&moved.has(number(note))){
   note.entity='lsb';counts.sourcingRemarks++;
  }
  // Label the import itself, leaving the original before/after audit evidence intact.
  for(const h of imports)h.entity='lsb';
  const at=new Date().toISOString();
  state.lsbAssignment={at,through,...counts,review:blocked.size};state.version++;
  db.prepare('UPDATE kv_store SET value=?,updatedAt=? WHERE key=?').run(JSON.stringify(state),at,KEY);
  return true;
 }).immediate();
};
