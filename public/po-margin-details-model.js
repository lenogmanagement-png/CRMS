(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.POMarginDetails=factory();
})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  function sourceMinor(value){
    if(value==null||!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim()))return null;
    const [whole,fraction='']=String(value).trim().split('.');
    const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
    return cents<=BigInt(Number.MAX_SAFE_INTEGER)?Number(cents):null;
  }
  function build(data,{customerIds,mode='estimated'}={}){
    const selected=mode==='verified'?data:data?.estimated;
    if(!selected)return [];
    const allowed=customerIds==null?null:new Set(customerIds);
    const eligible=new Map((selected.comparison||[]).map(g=>[g.customerId,g]));
    const groups=new Map((selected.matchedGroups||selected.comparison||[]).map(g=>[g.customerId,g]));
    const verified=new Set((data.comparison||[]).map(g=>g.customerId));
    return (selected.customerRecords||[]).filter(c=>!allowed||allowed.has(c.id)).map(c=>{
      const group=groups.get(c.id),confirmed=eligible.get(c.id);
      const costs=(group?.supplierCosts||[]).map(s=>({...s}));
      const candidates=(selected.supplierRecords||[]).filter(s=>
        !costs.some(cost=>cost.supplierId===s.id)&&
        (s.candidates||s.provisionalCandidates||[]).some(candidate=>candidate.id===c.id)
      ).map(s=>({id:s.id,supplierPo:s.supplierPo}));
      const missingCosts=!costs.length||costs.some(s=>!Number.isSafeInteger(s.amountMinor))||
        (c.reasons||[]).some(reason=>/no verified supplier cost|no reliably matched supplier costs|complete cost set|cost completeness/i.test(reason));
      const reasons=[...new Set([...(c.reasons||[]),...(group?.reasons||[])])];
      if(!costs.length)reasons.unshift('No confirmed supplier costs in this view. Cost incomplete — margin not confirmed.');
      else if(costs.some(s=>!Number.isSafeInteger(s.amountMinor)))reasons.unshift('A linked supplier cost is unavailable. Margin is not confirmed.');
      // Trust backend eligibility, not just the presence of amounts. Never
      // construct a margin from a source sale and a missing/incomplete cost.
      const usable=confirmed&&Number.isSafeInteger(confirmed.salesMinor)&&Number.isSafeInteger(confirmed.costMinor)&&Number.isSafeInteger(confirmed.marginMinor);
      const status=usable?(verified.has(c.id)?'verified':'estimated'):'unresolved';
      if(status==='estimated')reasons.push('Estimated from recorded supplier PO costs; final amounts and full cost completeness may still require review.');
      if(!usable&&!reasons.length)reasons.push('This PO is not eligible for margin calculation in the selected view.');
      return {id:c.id,entity:c.entity,customer:c.customer,customerPo:c.customerPo,quoteNo:c.quoteNo,jobNo:c.jobNo,status,
        salesMinor:usable?confirmed.salesMinor:null,costMinor:usable?confirmed.costMinor:null,
        marginMinor:usable?confirmed.marginMinor:null,marginPercent:usable?confirmed.marginPercent:null,
        sourceSalesMinor:sourceMinor(c.sourceAmountDecimal),supplierCosts:costs,candidateSuppliers:candidates,reasons,
        missingCosts,lossMaking:!!usable&&confirmed.marginMinor<0};
    });
  }
  return {build};
});
