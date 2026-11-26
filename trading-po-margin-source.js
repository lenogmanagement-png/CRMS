'use strict';
const model=require('./trading-po-margin-model');
const trading=require('./public/trading-performance-model');
module.exports=function(db){
  const exists=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  // The sales side is Trading Performance's confirmed won quotations (RFQ
  // Awarded uploads). Only the latest revision of each quotation counts, and
  // the old monthly register (no quote or PO references) is not a PO source.
  // Trading record IDs survive re-uploads, so reviews stay attached to them.
  function tradingWon(){
    if(!exists('kv_store'))return null;
    const row=db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get();
    if(!row)return null;
    let data;try{data=JSON.parse(row.value);}catch{return null;}
    if(!Array.isArray(data))return null;
    const won=trading.reportingRecords(data).filter(d=>d&&d.id&&!trading.isLegacyRecord(d)&&trading.isConfirmedWon(d));
    const latest=new Map();
    for(const d of won){
      const q=trading.quoteIdentity(d.no||d.quoteNo);if(!q.base){latest.set('id|'+d.id,{d,revision:0});continue;}
      const key=d.entity+'|'+q.base,prev=latest.get(key);
      if(!prev||q.revision>prev.revision)latest.set(key,{d,revision:q.revision});
    }
    return [...latest.values()].map(({d})=>{
      const minor=Math.round(trading.awardValue(d)*1e8);
      const data={client:d.client||'',poDate:d.poDate||null,
        quoteNo:d.no||d.quoteNo||'',jobNo:d.jobNo||'',customerPo:d.customerPo==null?'':String(d.customerPo),sourceAwardedAmountMinor:minor};
      return {id:String(d.id),entity:d.entity,customer_po:data.customerPo,quote_no:data.quoteNo,job_no:data.jobNo,
        data_json:JSON.stringify(data),proposed_value_minor:minor,currency:'MYR',revision:1};
    }).sort((a,b)=>a.id.localeCompare(b.id));
  }
  function read(){
    const supplierAvailable=exists('supplier_po_records');
    const otherSupplier=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND lower(name) LIKE '%supplier%' AND (lower(name) LIKE '%po%' OR lower(name) LIKE '%purchase%')").all().length>0;
    const supplierKeys=exists('kv_store')?db.prepare("SELECT key FROM kv_store WHERE lower(key) LIKE '%supplier%'").all().length>0:false;
    const reviews=new Map((exists('trading_po_margin_reviews')?db.prepare('SELECT * FROM trading_po_margin_reviews').all():[]).map(r=>[r.record_type+'|'+r.record_id,r]));
    const attach=(row,type)=>{
      const data=JSON.parse(row.data_json),sourceTag=model.hash([type,row.id,row.entity,row.revision??1,row.fingerprint??null,row.data_json,row.proposed_value_minor??null,row.amount_decimal??null,row.currency??null,row.customer_po??null,row.supplier_po??null,row.job_no??null,row.quote_no??null,row.status??null,row.amount_status??null,row.amount_scope??null]);
      const stored=reviews.get(type+'|'+row.id);
      let review=null;if(stored)review={decision:stored.decision,details:JSON.parse(stored.details_json),version:stored.review_version,
        valid:stored.source_tag===sourceTag,reviewedBy:stored.reviewed_by,reviewedAt:stored.reviewed_at};
      const minor=data.sourceAwardedAmountMinor??row.proposed_value_minor;
      const customerAmount=Number.isSafeInteger(minor)?(minor<0?'-':'')+(BigInt(Math.abs(minor))/100n).toString()+'.'+(BigInt(Math.abs(minor))%100n).toString().padStart(2,'0'):null;
      return {id:row.id,type,entity:row.entity,data,sourceTag,revision:row.revision??1,review,
        customer:type==='customer'?data.client||'':data.customer||'',
        customerPo:type==='customer'?row.customer_po||data.customerPo||'':data.customerPo??row.customer_po??'',
        supplierPo:type==='supplier'?data.supplierPo??row.supplier_po??'':undefined,
        supplier:type==='supplier'?data.supplier||'':undefined,
        quoteNo:type==='customer'?row.quote_no||data.quoteNo||'':data.quoteNo??row.quote_no??'',
        jobNo:type==='customer'?row.job_no||data.jobNo||'':data.jobNo||'',
        sourceAmount:type==='customer'?customerAmount:data.sourceAmount??null,
        sourceAmountDecimal:type==='customer'?customerAmount:data.amountDecimal??row.amount_decimal??null,
        sourceCurrency:type==='customer'?null:data.currency??row.currency??null,
        proposedValueMinor:type==='customer'?row.proposed_value_minor??null:undefined,
        currency:type==='customer'?null:data.currency??row.currency??null,
        amountStatus:row.amount_status??'unconfirmed',amountScope:row.amount_scope??'unconfirmed'};
    };
    const won=tradingWon();
    const customers=won?won.map(r=>attach(r,'customer')):[];
    const suppliers=supplierAvailable?db.prepare('SELECT * FROM supplier_po_records ORDER BY id').all().map(r=>attach(r,'supplier')):[];
    const sources={customer:won?'available':'missing',supplier:supplierAvailable?'available':otherSupplier||supplierKeys?'mapping_required':'missing'};
    return {customers,suppliers,sources};
  }
  function state(){const current=read(),result=model.evaluate(current.customers,current.suppliers,current.sources);result.provisional=model.evaluateProvisional(current.customers,current.suppliers);result.estimated=model.evaluateEstimated(current.customers,current.suppliers);
    const verifiedIds=new Set(result.comparison.map(g=>g.customerId));
    for(const group of result.estimated.matchedGroups)group.verification=verifiedIds.has(group.customerId)?'Verified':'Provisional';
    result.duplicateImports=[];result.importWarnings=[];
    for(const [type,table]of [['supplier','supplier_po_imports']])if(exists(table)){
      for(const row of db.prepare('SELECT id,filename,summary_json FROM '+table+' ORDER BY rowid DESC').all()){
        const summary=JSON.parse(row.summary_json),count=summary.duplicates||0;if(count)result.duplicateImports.push({type,importId:row.id,filename:row.filename,count});
        if(summary.invalid)result.importWarnings.push({type,importId:row.id,filename:row.filename,invalid:summary.invalid});
      }
    }
    return result;
  }
  return {read,state};
};
