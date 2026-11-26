'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const net=require('node:net'),{spawn}=require('node:child_process'),{once}=require('node:events'),Database=require('better-sqlite3');
const sModel=require('../public/supplier-po-model');
const root=path.resolve(__dirname,'..');
test('complete CRM restart preserves confirmed margin reviews, allocations and dashboard values', {timeout:30000},async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'po-margin-runtime-'));let child;
  const stop=async()=>{if(!child||child.exitCode!==null||child.signalCode!==null)return;const exited=once(child,'exit');child.kill('SIGTERM');await exited;};
  t.after(async()=>{await stop();fs.rmSync(folder,{recursive:true,force:true});});
  for(const name of ['demo-record-policy.js','runtime-errors.js','start.js','persistence-config.js','snapshot-validation.js','trading-analytics.js','trading-po-margin-source.js','reports.js','reports-model.js','reports-export.js','swec-code.js','swec-code-import.js','tender-import.js','sourcing-quotation.js','bapteec-inquiry.js','bapteec-bom.js','server.js','persist.js','admin.js','portal-sso.js','equipment.js','equipment-rates.js','equipment-rate-workbook.js','customer-po-performance.js','supplier-po.js', 'supplier-po-performance.js','trading-po-margin.js','trading-record-remarks.js','trading-po-margin-model.js'])fs.copyFileSync(path.join(root,name),path.join(folder,name));
  fs.symlinkSync(path.join(root,'public'),path.join(folder,'public'),'dir');fs.symlinkSync(path.join(root,'node_modules'),path.join(folder,'node_modules'),'dir');
  fs.cpSync(path.join(root,'swec-reference'),path.join(folder,'swec-reference'),{recursive:true});
  const source=new Database(path.join(root,'crm.db'),{readonly:true});try{await source.backup(path.join(folder,'crm.db'));}finally{source.close();}
  let db=new Database(path.join(folder,'crm.db'));{const row=db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get(),deals=row?JSON.parse(row.value):[];
    deals.push({id:'margin-runtime-won',entity:'lsk',status:'Won',no:'MARGIN-RUNTIME-Q',jobNo:'MARGIN-RUNTIME-JOB',customerPo:'MARGIN-RUNTIME-CPO',client:'Margin runtime client',awardedAmount:1000,createdDate:'2026-10-01',poDate:'2026-10-14'});
    db.prepare("UPDATE kv_store SET value=? WHERE key='lenog_crm_trading'").run(JSON.stringify(deals));}
  db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run('margin-runtime@example.com','Margin test',JSON.stringify({tenders:{view:true,edit:true},admin:{view:false,edit:false}}),1,'before','before');db.close();
  const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));const base='http://127.0.0.1:'+port;
  const start=async()=>{
    child=spawn(process.execPath,[path.join(folder,'server.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:'',CRM_PERSIST:'0',REPLIT_DEPLOYMENT:'',DATABASE_URL:'',CRM_SNAPSHOT_DATABASE_URL:''},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>{output+=v;});child.stderr.on('data',v=>{output+=v;});
    for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error(output);try{if((await fetch(base+'/api/ready')).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,25));}throw new Error('CRM startup failed: '+output);
  };
  const request=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-User-Email':'margin-runtime@example.com'},body:body?JSON.stringify(body):undefined});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
  const preserved=()=>{const copy=new Database(path.join(folder,'crm.db'),{readonly:true});try{return ['kv_store','tenders','trading_deals','app_users'].map(name=>[name,copy.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]);}finally{copy.close();}};
  await start();const baseline=preserved();
  const cData={'Customer PO':'MARGIN-RUNTIME-CPO',Client:'Margin runtime client','Job No.':'MARGIN-RUNTIME-JOB','Quote No.':'MARGIN-RUNTIME-Q','Awarded Amount':'1000'};
  const c={id:'margin-runtime-won'};
  const sp=await request('/api/supplier-pos/preview',{rows:[100,200].map((amount,i)=>sModel.headers.map(h=>({'#':i+1,Supplier:'Runtime supplier',Customer:cData.Client,'Customer PO No.':cData['Customer PO'],'RFx No.':cData['Quote No.'],'PO No.':'MARGIN-RUNTIME-SPO-'+i,Amount:'MYR '+amount,'Approval Date':'14/10/2026 01:00 PM'})[h]??'')),mapping:sModel.defaultMapping(sModel.headers),entity:'lsk',firstRow:3,filename:'runtime-supplier.xlsx',sheetName:'Supplier PO Masterlist'});
  const supplierImport=await request('/api/supplier-pos/import',{token:sp.token,choices:[{rowNumber:3,action:'new'},{rowNumber:4,action:'new'}],confirmUnverifiedRecords:true});
  const costs=supplierImport.records.filter(r=>String(r.data.supplierPo).startsWith('MARGIN-RUNTIME-SPO-'));
  const verify=async(type,id)=>{
    const state=await request('/api/trading-po-margin'),record=(type==='customer'?state.customerRecords:state.supplierRecords).find(r=>r.id===id),customer=state.customerRecords.find(r=>r.id===c.id);
    const preview=await request('/api/trading-po-margin/review/preview',{type,id,sourceTag:record.sourceTag,decision:'verified',details:{
      evidence:'Explicit runtime-test verification evidence',amountDecimal:record.sourceAmountDecimal,currency:'MYR',taxBasis:'excludes_sst',
      activeConfirmed:true,amountConfirmed:true,referencesConfirmed:true,referenceBasis:'po',verifiedPoReferences:record.poReferences,
      verifiedJobNo:type==='customer'?record.jobNo:'',scope:type==='customer'?'po_total':'whole_po',costsCompleteConfirmed:true,
      links:type==='supplier'?[{customerId:c.id,customerSourceTag:customer.sourceTag,customerReferenceTag:customer.referenceTag,basis:'po_quote'}]:[]}});
    return request('/api/trading-po-margin/review',{token:preview.token,confirm:true});
  };
  await verify('customer',c.id);for(const s of costs)await verify('supplier',s.id);
  const before=await request('/api/trading-po-margin'),group=before.comparison.find(r=>r.customerId===c.id);assert.ok(group);assert.deepEqual([group.salesMinor,group.costMinor,group.marginMinor,group.marginPercent],[100000,30000,70000,70]);assert.deepEqual(preserved(),baseline);
  const history=await request('/api/trading-po-margin/reviews/customer/'+c.id),oldPid=child.pid;await stop();await start();assert.notEqual(child.pid,oldPid);
  const after=await request('/api/trading-po-margin');assert.deepEqual(after.comparison,before.comparison);assert.deepEqual(after.summary,before.summary);assert.deepEqual(after.provisional,before.provisional);assert.deepEqual(await request('/api/trading-po-margin/reviews/customer/'+c.id),history);assert.deepEqual(preserved(),baseline);
  db=new Database(path.join(folder,'crm.db'),{readonly:true});try{assert.equal(db.pragma('integrity_check',{simple:true}),'ok');assert.equal(db.prepare('SELECT decision FROM trading_po_margin_reviews WHERE record_type=? AND record_id=?').get('customer',c.id).decision,'verified');}finally{db.close();}
});
