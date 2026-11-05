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
    return rows.filter(r=>(!f.entity||f.entity==='all'||r.entity===f.entity)&&(!f.year||f.year==='all'||r.poDate?.slice(0,4)===String(f.year))&&(!f.pic||r.pic===f.pic)&&(!f.client||r.client===f.client)&&(!f.category||r.category===f.category)&&(!f.state||f.state==='available'&&r.valueAvailable||f.state==='review'&&r.needsReview)&&(!f.from||r.poDate&&r.poDate>=f.from)&&(!f.to||r.poDate&&r.poDate<=f.to)&&(!f.search||norm([r.customerPo,r.client,r.pic,r.category,r.entity,...r.quoteNos,...r.jobNos].join(' ')).includes(norm(f.search))));
  }
  function summarize(rows){
    const valued=rows.filter(r=>r.valueAvailable),sum=valued.reduce((total,r)=>total+BigInt(r.amountMinor),0n),overflow=sum>BigInt(Number.MAX_SAFE_INTEGER);
    return {total:rows.length,totalMinor:overflow?null:Number(sum),averageMinor:overflow||!valued.length?null:Math.round(Number(sum)/valued.length),valueCount:valued.length,
      customers:new Set(rows.map(r=>r.client).filter(v=>!v.startsWith('Multiple ')&&v!=='Unspecified customers')).size,
      review:rows.filter(r=>r.needsReview).length,overflow};
  }
  function buckets(rows,key){return [...new Set(rows.map(r=>r[key]).filter(Boolean))].map(label=>({label,rows:rows.filter(r=>r[key]===label)}));}
  return {norm,date,years,validReference,records,filter,summarize,buckets};
});
