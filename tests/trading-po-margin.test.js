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

test('stored PO observations are retrieved unchanged and unverified amounts excluded',async t=>{
  const f=await fixture(t);
  f.db.exec(`CREATE TABLE customer_po_records(id TEXT,entity TEXT,customer_po TEXT,job_no TEXT,quote_no TEXT,data_json TEXT,proposed_value_minor INTEGER,currency TEXT,amount_status TEXT,amount_scope TEXT)`);
  f.db.prepare('INSERT INTO customer_po_records VALUES (?,?,?,?,?,?,?,?,?,?)').run('record-1','lsb','PO-1','JOB-1','Q-1','{"client":"Customer A"}',123456,'MYR','unconfirmed','unconfirmed');
  const before=f.db.prepare('SELECT * FROM customer_po_records').all();
  const r=await f.read();assert.equal(r.data.sources.customer,'available');
  assert.equal(r.data.excludedCustomerRecords[0].proposedValueMinor,123456);
  assert.equal(r.data.excludedCustomerRecords[0].customer,'Customer A');
  assert.ok(r.data.excludedCustomerRecords[0].reasons.includes('PO total versus quote allocation is unconfirmed.'));
  assert.equal(r.data.summary.salesMinor,null);
  assert.deepEqual(f.db.prepare('SELECT * FROM customer_po_records').all(),before);
});

test('a potential supplier source is flagged for mapping rather than guessed',async t=>{
  const f=await fixture(t);f.db.exec('CREATE TABLE supplier_po_masterlist (arbitrary_column TEXT)');
  const r=await f.read();assert.equal(r.data.sources.supplier,'mapping_required');
  assert.equal(r.data.calculationReady,false);assert.equal(r.data.summary.marginMinor,null);
});
