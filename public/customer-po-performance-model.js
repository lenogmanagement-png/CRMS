(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./supplier-po-performance-model'));
  else root.CustomerPOPerformance=factory(root.SupplierPOPerformance);
})(globalThis,function(shared){
  'use strict';
  const {norm,date,years}=shared;
  const validReference=value=>!!norm(value)&&! /^(?:TBC|TBD|N\/?A|NONE|NULL|UNDEFINED|PENDING|-|—)$/i.test(String(value).trim());
  function records(observations){
    const groups=new Map();let missing=0;
    for(const row of observations){
      if(!validReference(row.customer_po)){missing++;continue;}
      const key=JSON.stringify([row.entity,norm(row.customer_po)]);
      if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
    }
    const result=[...groups.entries()].map(([id,group])=>{
      const docs=group.map(row=>JSON.parse(row.data_json));
      function common(field,fallback,multiple){const values=[...new Set(docs.map(d=>String(d[field]??'').trim()).filter(Boolean))];return values.length===1?values[0]:values.length?multiple:fallback;}
      const dates=[...new Set(docs.map(d=>date(d.poDate)))];
      const poDate=dates.length===1?dates[0]:null,first=group[0],data=docs[0];
      const amount=data.sourceAwardedAmountMinor??first.proposed_value_minor;
      const currency=String(first.currency||'').trim().toUpperCase();
      const flags=[];
      const combined=/[,;&+\n]/.test(String(first.customer_po));
      if(combined)flags.push('Combined PO references; value excluded until individually allocated.');
      if(group.length>1)flags.push('Repeated PO reference; recorded value excluded until its observations are reviewed.');
      if(!poDate)flags.push('Missing or conflicting PO dates.');
      if(currency!=='MYR')flags.push('No comparable MYR amount.');
      if(!Number.isSafeInteger(amount)||amount<0)flags.push('Missing or invalid recorded award amount.');
      if(data.sourceAwardedAmountMinor!=null&&first.proposed_value_minor!=null&&data.sourceAwardedAmountMinor!==first.proposed_value_minor)flags.push('Recorded award amounts conflict.');
      const valueAvailable=!combined&&group.length===1&&currency==='MYR'&&Number.isSafeInteger(amount)&&amount>=0&&!flags.some(f=>f==='Recorded award amounts conflict.');
      return {id,entity:first.entity,customerPo:String(first.customer_po).trim(),client:common('client','Unspecified customers','Multiple customers'),pic:common('pic','Unassigned PICs','Multiple PICs'),category:common('category','Unspecified categories','Multiple categories'),poDate,
        amountMinor:valueAvailable?amount:null,valueAvailable,needsReview:flags.length>0,flags,observations:group.length,
        quoteNos:[...new Set(docs.map(d=>d.quoteNo).filter(Boolean))],jobNos:[...new Set(docs.map(d=>d.jobNo).filter(Boolean))],
        valueStatus:valueAvailable?'Recorded · provisional':combined?'Combined references':group.length>1?'Multiple observations':'Value unavailable'};
    });
    return {records:result,missing,observationCount:observations.length};
  }
  function filter(rows,f={}){
    return rows.filter(r=>(!f.entity||f.entity==='all'||r.entity===f.entity)&&(!f.year||f.year==='all'||r.poDate?.slice(0,4)===String(f.year))&&(!f.pic||r.pic===f.pic)&&(!f.client||r.client===f.client)&&(!f.category||r.category===f.category)&&(!f.state||f.state==='available'&&r.valueAvailable||f.state==='review'&&r.needsReview)&&(!f.delivery||(f.delivery==='Delivered Late'?r.deliveredLate:r.deliveryStatus===f.delivery))&&(!f.from||r.poDate&&r.poDate>=f.from)&&(!f.to||r.poDate&&r.poDate<=f.to)&&(!f.search||norm([r.customerPo,r.client,r.pic,r.category,r.entity,r.deliveryStatus||'',...r.quoteNos,...r.jobNos,...(r.supplierPos||[]).flatMap(p=>[p.supplierPo,p.supplier||''])].join(' ')).includes(norm(f.search))));
  }
  function summarize(rows){
    const valued=rows.filter(r=>r.valueAvailable),sum=valued.reduce((total,r)=>total+BigInt(r.amountMinor),0n),overflow=sum>BigInt(Number.MAX_SAFE_INTEGER);
    return {total:rows.length,totalMinor:overflow?null:Number(sum),averageMinor:overflow||!valued.length?null:Math.round(Number(sum)/valued.length),valueCount:valued.length,
      customers:new Set(rows.map(r=>r.client).filter(v=>!v.startsWith('Multiple ')&&v!=='Unspecified customers')).size,
      review:rows.filter(r=>r.needsReview).length,overflow};
  }
  // Delivery status is derived read-only: Customer PO -> Supplier PO listing
  // (which records the Customer PO number) -> Supplier PO delivery tracking.
  const refs=value=>[...new Set(String(value??'').split(/\s*(?:[&,;]|\bAND\b)\s*/i).map(v=>norm(v).replace(/^PO\s+/,'')).filter(validReference))];
  const basePo=value=>norm(value).replace(/-R\d+$/,'');
  const deliveryStates=['Delivered','Partially Delivered','Pending Delivery','Late','Not Linked'];
  function delivery(records,links=[],tracked=[],today=new Date().toISOString().slice(0,10)){
    const byRef=new Map(),byPo=new Map();
    for(const link of links){
      const po=basePo(link.supplierPo);if(!po)continue;
      for(const ref of refs(link.customerPo)){const k=link.entity+'|'+ref;if(!byRef.has(k))byRef.set(k,new Set());byRef.get(k).add(po);}
    }
    for(const t of tracked){const k=t.entity+'|'+basePo(t.supplierPo);const prev=byPo.get(k);if(!prev||norm(t.supplierPo)>norm(prev.supplierPo))byPo.set(k,t);}
    return records.map(record=>{
      const pos=new Set();for(const ref of refs(record.customerPo))for(const po of byRef.get(record.entity+'|'+ref)||[])pos.add(po);
      const supplierPos=[...pos].sort().map(po=>{const t=byPo.get(record.entity+'|'+po);return t?{supplierPo:t.supplierPo,supplier:t.supplier,state:t.deliveryState,expectedDate:t.expectedDate,actualDeliveryDate:t.actualDeliveryDate,overdue:t.overdue===true,lateDelivery:t.lateDelivery===true,lateDays:t.lateDays||0,tracked:true}:{supplierPo:po,tracked:false};});
      const active=supplierPos.filter(p=>p.tracked&&p.state!=='Cancelled'),untracked=supplierPos.filter(p=>!p.tracked).length;
      const open=active.filter(p=>!shared.delivered(p.state));
      let status;
      if(!active.length)status='Not Linked';
      else if(active.some(p=>p.overdue))status='Late';
      else if(!open.length)status='Delivered';
      else if(active.some(p=>shared.delivered(p.state)||p.state==='Partially Delivered'))status='Partially Delivered';
      else status='Pending Delivery';
      const due=open.map(p=>p.expectedDate).filter(Boolean).sort();
      const delivered=active.map(p=>p.actualDeliveryDate).filter(Boolean).sort();
      const deliveredLate=status==='Delivered'&&active.some(p=>p.lateDelivery);
      const note=!supplierPos.length?'No supplier PO recorded for this Customer PO yet.':!active.length?(untracked?'Supplier PO not yet in delivery tracking.':'All supplier POs cancelled.'):untracked?untracked+' supplier PO'+(untracked>1?'s':'')+' not yet in delivery tracking.':'';
      return {...record,deliveryStatus:status,deliveredLate,supplierPos,nextDueDate:due[0]||null,lastDeliveryDate:delivered.at(-1)||null,deliveryNote:note,
        overdueDays:status==='Late'?Math.max(...active.filter(p=>p.overdue&&p.expectedDate).map(p=>Math.round((Date.parse(today)-Date.parse(p.expectedDate))/864e5)),0):0};
    });
  }
  function deliverySummary(rows){return Object.fromEntries([...deliveryStates.map(s=>[s,rows.filter(r=>r.deliveryStatus===s).length]),['Delivered Late',rows.filter(r=>r.deliveredLate).length]]);}
  function buckets(rows,key){return [...new Set(rows.map(r=>r[key]).filter(Boolean))].map(label=>({label,rows:rows.filter(r=>r[key]===label)}));}
  return {norm,date,years,validReference,records,filter,summarize,buckets,refs,delivery,deliveryStates,deliverySummary};
});
