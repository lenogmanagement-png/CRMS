'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const express=require('express'),Database=require('better-sqlite3');
const model=require('../public/customer-po-model');
const source=fs.readFileSync('public/customer-po-ui.js','utf8');
const context=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('  function verificationLabel('),source.indexOf('  function renderRecords('))+'this.label=verificationLabel;',context);

test('verification labels distinguish verified scopes, stale reviews, holds and exclusions',()=>{
  const label=context.label;
  assert.match(label(null),/Unconfirmed amount/);
  for(const [scope,text]of [['po_total','counted once'],['allocation','Separate verified sales allocation']]){
    assert.match(label({valid:true,decision:'verified',details:{scope}}),/Amount verified · Scope verified:/);
    assert.ok(label({valid:true,decision:'verified',details:{scope}}).includes(text));
  }
  assert.match(label({valid:false,decision:'verified'}),/Review required — source changed/);
  for(const decision of ['hold','duplicate','cancelled','superseded']){
    const text=label({valid:true,decision});
    assert.ok(!text.includes('Amount verified'));
    assert.match(text,/Amount and scope unconfirmed/);
  }
});

test('customer records reflect saved reviews for every entity and invalidate after changed imports',async t=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());
  db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT)');
  const admin={requirePerm:()=> (req,res,next)=>{req.user={email:'fixture@example.invalid'};next();},log(){}};
  require('../customer-po')(app,db,admin);
  require('../supplier-po')(app,db,admin);
  require('../trading-po-margin')(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.close();db.close();});
  const request=async(path,body)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined
    });
    const data=await res.json();assert.equal(res.status,200,JSON.stringify(data));return data;
  };
  const upload=async(entity,amount,action='new')=>{
    const values={'Customer PO':'PO-'+entity,Client:'Client '+entity,'Quote No.':'Q-'+entity,'Awarded Amount':amount};
    const p=await request('customer-pos/preview',{rows:[model.headers.map(h=>values[h]??'')],
      mapping:model.defaultMapping(model.headers),entity,firstRow:2,filename:'fixture.xlsx',sheetName:'Data'});
    return request('customer-pos/import',{token:p.token,choices:[{rowNumber:2,action}],confirmUnverifiedAmounts:true});
  };
  const read=async id=>(await request('customer-pos')).records.find(r=>r.id===id);
  const review=async(id,decision)=>{
    const current=require('../trading-po-margin-source')(db).read().customers.find(r=>r.id===id);
    const p=await request('trading-po-margin/review/preview',{type:'customer',id,sourceTag:current.sourceTag,decision,details:{
      evidence:'Checked fixture PO',amountDecimal:'100',currency:'MYR',taxBasis:'not_applicable',
      activeConfirmed:true,amountConfirmed:true,referencesConfirmed:true,referenceBasis:'po',
      verifiedPoReferences:[current.customerPo],scope:'po_total',costsCompleteConfirmed:true
    }});
    await request('trading-po-margin/review',{token:p.token,confirm:true});
  };
  for(const entity of ['lsb','lsk','sp']){
    const first=await upload(entity,'100'),row=first.records.find(r=>r.entity===entity);
    assert.equal(row.verification,null);
    await review(row.id,'verified');
    let saved=await read(row.id);
    assert.equal(saved.verification.valid,true);
    assert.equal(saved.verification.decision,'verified');
    assert.equal(saved.verification.details.scope,'po_total');
    assert.equal(saved.proposedValueMinor,10000);
    assert.equal(saved.amountStatus,'unconfirmed','Do not mutate original import metadata');
    const duplicate=await upload(entity,'100',row.id);
    assert.equal(duplicate.summary.duplicates,1);
    assert.equal((await read(row.id)).verification.valid,true);
    const changed=await upload(entity,'200',row.id);
    assert.equal(changed.summary.updated,1);
    saved=changed.records.find(r=>r.id===row.id);
    assert.equal(saved.verification.valid,false);
    assert.match(context.label(saved.verification),/Review required/);
    for(const decision of ['hold','duplicate','cancelled','superseded']){
      await review(row.id,decision);
      saved=await read(row.id);
      assert.equal(saved.verification.valid,true);
      assert.equal(saved.verification.decision,decision);
    }
  }
});
