'use strict';
// Review-then-load flow for moving SWEC data into the multi-entity structure.
const ExcelJS=require('exceljs');
const fs=require('node:fs');
const registry=require('./swec-registry');

const OUTCOME_LABELS={matched:'Matched – Active',moo_corrected:'Matched – MOO corrected',not_active:'Not Active',blocked:'Blocked'};

async function reportWorkbook(plan,state){
  const wb=new ExcelJS.Workbook(),s=plan.summary;
  const head=sheet=>{sheet.getRow(1).eachCell(c=>{c.font={bold:true,color:{argb:'FFFFFFFF'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF03715A'}};});sheet.views=[{state:'frozen',ySplit:1}];};
  const sum=wb.addWorksheet('Summary');sum.columns=[{header:'Item',width:52},{header:'LSB',width:14},{header:'LSK',width:14},{header:'SP',width:14},{header:'Total',width:14}];
  const e=s.perEntity,row=(label,fn,total)=>sum.addRow([label,fn(e.lsb),fn(e.lsk),fn(e.sp),total??fn(e.lsb)+fn(e.lsk)+fn(e.sp)]);
  sum.addRow(['PLMS unique SWEC codes','','','',s.plms.codes]);
  sum.addRow(['PLMS SWEC rows (Code + MOO)','','','',s.plms.rows]);
  row('Licence expiry date',x=>x.licenceExpiry,'');
  row('Rows on company tab',x=>x.workbookRows);
  row('Skipped from company tab',x=>x.skipped);
  row('Active registrations',x=>x.active);
  row('Not Active (no application yet)',x=>x.notActive);
  row('  of which without a SWEC code',x=>x.noCode);
  row('Exclusive (held only by this company)',x=>s.coverage.exclusive[Object.keys(e).find(k=>e[k]===x)]);
  sum.addRow(['Held by all 3 companies','','','',s.coverage.heldBy3]);
  sum.addRow(['Held by 2 companies','','','',s.coverage.heldBy2]);
  sum.addRow(['Held by 1 company','','','',s.coverage.heldBy1]);
  sum.addRow(['PLMS rows held by no company','','','',s.coverage.notHeld]);
  sum.addRow([]);sum.addRow(['Existing CRM entries',s.legacy.total]);
  for(const [k,label]of Object.entries(OUTCOME_LABELS))sum.addRow(['  '+label,s.legacy[k]]);
  sum.addRow(['New from workbook (not yet in CRM)',s.addedFromWorkbook]);
  sum.addRow(['Status',state.applied_at?'Loaded '+state.applied_at+' by '+state.applied_by:'Review only – nothing saved yet']);
  head(sum);
  const crm=wb.addWorksheet('CRM entries');crm.columns=[['CRM ID',12],['SWEC Code',14],['Service',44],['Entity',8],['Old MOO',16],['New MOO',16],['Old Application Status',20],['New Status',14],['Outcome',28],['Remark',30],['Note',60]].map(([header,width])=>({header,width}));
  for(const o of plan.outcomes)crm.addRow([o.legacyId,o.code,o.service,o.entity,o.originalMoo,o.newMoo,o.originalStatus,o.newStatus,OUTCOME_LABELS[o.outcome],o.remark||'',o.note]);head(crm);
  const add=wb.addWorksheet('New from workbook');add.columns=[['Entity',8],['SWEC Code',14],['MOO',18],['Workbook row',16],['Remark',24]].map(([header,width])=>({header,width}));
  for(const a of plan.added)add.addRow([a.entity,a.code,a.moo,a.sourceRow,a.remark]);head(add);
  const sk=wb.addWorksheet('Skipped');sk.columns=[['Entity',8],['Tab row',10],['SWEC Code',14],['MOO',16],['Reason',50]].map(([header,width])=>({header,width}));
  for(const x of plan.skipped)sk.addRow([x.entity,x.row,x.code,x.moo,x.reason]);head(sk);
  if(plan.blockers.length){const b=wb.addWorksheet('Blocked');b.columns=[{header:'CRM ID',width:12},{header:'SWEC Code',width:14},{header:'Message',width:70}];for(const x of plan.blockers)b.addRow([x.legacyId,x.code,x.message]);head(b);}
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports=function install(app,db,admin,{readLegacy}){
  let cache=null;
  async function parsed(){
    const mtime=fs.statSync(registry.WORKBOOK).mtimeMs;
    if(!cache||cache.mtime!==mtime)cache={mtime,data:await registry.parseWorkbook(registry.WORKBOOK)};
    return cache.data;
  }
  const plan=async()=>registry.buildPlan(await parsed(),readLegacy());
  const base='/api/swec-code/migration',edit=admin.requirePerm('swec_code');
  const send=(res,fn)=>fn().then(r=>res.set('Cache-Control','no-store').json(r)).catch(e=>res.status(e.status||500).json({error:e.message}));
  app.get(base,edit,(req,res)=>send(res,async()=>{
    const p=await plan(),s=registry.state(db);
    return {state:{source:s.source,available:!s.unavailable,appliedAt:s.applied_at,appliedBy:s.applied_by,receipt:s.receipt_json?JSON.parse(s.receipt_json):null},
      hash:p.hash,summary:p.summary,outcomes:p.outcomes,added:p.added,skipped:p.skipped,blockers:p.blockers};
  }));
  app.get(base+'/report.xlsx',edit,async(req,res)=>{
    try{const buffer=await reportWorkbook(await plan(),registry.state(db));
      res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('SWEC-Migration-Review.xlsx').send(buffer);}
    catch(e){res.status(500).json({error:'Unable to build the review report.'});}
  });
  app.post(base+'/apply',edit,(req,res)=>send(res,async()=>{
    if(req.body?.confirm!==true)throw Object.assign(new Error('Review the report and confirm before loading.'),{status:400});
    const p=await plan();
    if(req.body.reportHash!==p.hash)throw Object.assign(new Error('The SWEC data changed after this report was prepared. Refresh the report and review it again.'),{status:409});
    const receipt=registry.apply(db,p,req.user);
    admin.log(req.user,'equipment','import','Loaded SWEC Masterlist: '+receipt.inserted.registrations+' registrations, '+receipt.inserted.masters+' PLMS codes, '+receipt.inserted.moos+' Code + MOO rows',{reportHash:p.hash,inserted:receipt.inserted});
    return receipt;
  }));
  app.post(base+'/source',edit,(req,res)=>send(res,async()=>{
    registry.setSource(db,req.body?.source);
    admin.log(req.user,'equipment','edit','SWEC Code page switched to '+(req.body.source==='registry'?'the new SWEC data':'the original SWEC list'),{source:req.body.source});
    return {source:req.body.source};
  }));
};
module.exports.reportWorkbook=reportWorkbook;
