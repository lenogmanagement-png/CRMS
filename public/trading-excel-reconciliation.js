(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./trading-performance-model'));
  else root.TradingExcelReconciliation=factory(root.TradingPerformance);
})(typeof window==='undefined'?globalThis:window,function(m){
  'use strict';
  const quoteKey=r=>String(r.no||r.quoteNo||'').normalize('NFKC').trim().toUpperCase();
  const key=r=>JSON.stringify([String(r.entity||''),m.quoteIdentity(quoteKey(r)).base]);
  const minor=r=>Math.round(m.tradingAwardValue(r)*1e6*100);
  const count=rows=>rows.filter(m.isConfirmedWon).length;
  const sum=rows=>rows.filter(m.isConfirmedWon).reduce((total,r)=>total+minor(r),0);
  const totals=rows=>({count:count(rows),value:sum(rows)/100});
  const date=r=>m.businessDate(r.poDate)||'Undated';
  function compare(excelRecords,crmRecords,filters={}){
    // Resolve legacy coverage before filtering, exactly as dashboard reporting does.
    const excel=m.reportingRecords(excelRecords),crm=m.reportingRecords(crmRecords);
    const selectedExcel=new Set(m.filterTradingRecords(excel,filters));
    const selectedCrm=new Set(m.filterTradingRecords(crm,filters));
    const groups=new Map();
    function add(records,side){
      records.forEach((r,i)=>{
        // Keep unidentified historical rows separate: they must explain totals,
        // never silently match an unrelated quotation or another monthly summary.
        const k=quoteKey(r)?key(r):JSON.stringify([side,'historical',i]);
        if(!groups.has(k))groups.set(k,{key:k,no:quoteKey(r)||'Historical monthly record',excel:[],crm:[]});
        groups.get(k)[side].push(r);
      });
    }
    add(excel,'excel');add(crm,'crm');
    const rows=[];
    for(const g of groups.values()){
      const e=g.excel.filter(r=>selectedExcel.has(r)),c=g.crm.filter(r=>selectedCrm.has(r));
      // Limit to selected-period awards and Won rows excluded for missing amounts.
      if(![...e,...c].some(r=>r.status==='Won'))continue;
      const reasons=[];
      if(!g.excel.length)reasons.push(quoteKey(g.crm[0])?'CRM record absent from this workbook (retained or imported separately)':'Historical monthly record, not a workbook quotation');
      if(!g.crm.length)reasons.push('Workbook quotation not found in CRM for this entity');
      if(g.excel.length>1)reasons.push('Duplicate Quote No. within workbook entity');
      if(g.crm.length>1)reasons.push('Duplicate Quote No. within CRM entity');
      if(g.excel.length&&g.crm.length){
        if(g.excel.map(quoteKey).sort().join('|')!==g.crm.map(quoteKey).sort().join('|'))reasons.push('Quotation revision differs (same original quotation)');
        if(g.excel.map(date).sort().join('|')!==g.crm.map(date).sort().join('|'))reasons.push('Customer PO Date differs');
        if(g.excel.map(r=>r.status).sort().join('|')!==g.crm.map(r=>r.status).sort().join('|'))reasons.push('Quotation status differs');
        if(sum(g.excel)!==sum(g.crm))reasons.push('Awarded amount differs');
        if(e.length!==g.excel.length||c.length!==g.crm.length)reasons.push('One side falls outside the selected reporting period');
        for(const [field,label]of [['client','Customer'],['pic','PIC'],['customerPo','Customer PO reference']]){
          if(g.excel.map(r=>String(r[field]||'').trim()).sort().join('|')!==g.crm.map(r=>String(r[field]||'').trim()).sort().join('|'))reasons.push(label+' differs');
        }
      }
      if([...e,...c].some(r=>r.status==='Won'&&!m.isConfirmedWon(r)))reasons.push('Marked Won without a valid awarded amount; excluded from awarded totals');
      if([...e,...c].some(r=>r.status==='Won'&&!m.isLegacyRecord(r)&&!m.businessDate(r.poDate)))reasons.push('Missing or invalid Customer PO Date (Undated)');
      const excelCount=count(e),crmCount=count(c),excelValue=sum(e)/100,crmValue=sum(c)/100;
      rows.push({...g,excelCount,crmCount,excelValue,crmValue,reasons,
        status:!excelCount&&!crmCount?'excluded':reasons.length?'difference':'matched'});
    }
    const excelTotals=totals([...selectedExcel]),crmTotals=totals([...selectedCrm]);
    const undated=records=>records.filter(r=>m.entityMatches(r,filters.entity)&&r.status==='Won'&&!m.isLegacyRecord(r)&&!m.businessDate(r.poDate)).length;
    return {excel:excelTotals,crm:crmTotals,difference:{count:crmTotals.count-excelTotals.count,value:(sum([...selectedCrm])-sum([...selectedExcel]))/100},
      rows:rows.sort((a,b)=>a.no.localeCompare(b.no)),
      // Across the selected entity, regardless of date selection: undated rows
      // are otherwise invisible when a particular month/year is selected.
      undated:{excel:undated(excel),crm:undated(crm)}};
  }
  return {compare};
});
