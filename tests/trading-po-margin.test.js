const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const Database=require('better-sqlite3');
const install=require('../trading-po-margin');

async function fixture(t){
  const db=new Database(':memory:');
  const app=express();
  const admin={requirePerm:()=>((req,res,next)=>req.get('X-User-Email')==='viewer@example.com'?next():res.status(403).json({error:'No view access'}))};
  install(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const read=async(email='viewer@example.com')=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/trading-po-margin',{headers:{'X-User-Email':email}});
    return {status:res.status,data:await res.json()};
  };
  return {db,read};
}

test('missing masterlists produce unavailable values rather than invented zero margins',async t=>{
  const f=await fixture(t);const r=await f.read();
  assert.equal(r.status,200);assert.equal(r.data.calculationReady,false);
  assert.deepEqual(r.data.sources,{customer:'missing',supplier:'missing'});
  assert.deepEqual(r.data.summary,{salesMinor:null,costMinor:null,marginMinor:null,marginPercent:null});
  assert.deepEqual(r.data.comparison,[]);
  assert.deepEqual(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r=>r.name),['trading_po_margin_review_history','trading_po_margin_reviews']);
  assert.equal((await f.read('unauthorized@example.com')).status,403);
});

test('Trading won quotations are the sales source; unverified amounts are excluded and Trading is unchanged',async t=>{
  const f=await fixture(t);
  f.db.exec('CREATE TABLE kv_store (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
  const deals=[
    {id:'won-1',no:'Q-1',jobNo:'JOB-1',customerPo:'PO-1',client:'Customer A',entity:'lsb',status:'Won',awardedAmount:1234.56,poDate:'2026-10-01'},
    {id:'won-1-r1',no:'Q-1_R1',jobNo:'JOB-1',customerPo:'PO-1',client:'Customer A',entity:'lsb',status:'Won',awardedAmount:1500,poDate:'2026-10-01'},
    {id:'lost-1',no:'Q-2',client:'Customer B',entity:'lsb',status:'Lost',awardedAmount:99},
    {month:'Oct',client:'Legacy register',entity:'lsb',status:'Won',value:1}
  ];
  f.db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_trading',JSON.stringify(deals),'before');
  const before=f.db.prepare('SELECT * FROM kv_store').all();
  const r=await f.read();assert.equal(r.data.sources.customer,'available');
  assert.deepEqual(r.data.customerRecords.map(c=>c.id),['won-1-r1'],'only the latest revision of a won quotation counts');
  const c=r.data.excludedCustomerRecords[0];
  assert.equal(c.proposedValueMinor,150000);assert.equal(c.customer,'Customer A');assert.equal(c.customerPo,'PO-1');assert.equal(c.quoteNo,'Q-1_R1');
  assert.ok(c.reasons.includes('PO total versus quote allocation is unconfirmed.'));
  assert.equal(r.data.summary.salesMinor,null);
  assert.deepEqual(f.db.prepare('SELECT * FROM kv_store').all(),before);
});

test('a potential supplier source is flagged for mapping rather than guessed',async t=>{
  const f=await fixture(t);f.db.exec('CREATE TABLE supplier_po_masterlist (arbitrary_column TEXT)');
  const r=await f.read();assert.equal(r.data.sources.supplier,'mapping_required');
  assert.equal(r.data.calculationReady,false);assert.equal(r.data.summary.marginMinor,null);
});
