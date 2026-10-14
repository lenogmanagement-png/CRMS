(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SupplierPOModel=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const fields=[['#','sourceIndex'],['Supplier','supplier'],['Customer','customer'],['RFx No.','quoteNo'],
    ['Customer PO No.','customerPo'],['PO No.','supplierPo'],['Amount','sourceAmount'],['Approval Date','sourceApprovalDate']];
  const headers=fields.map(([label])=>label);
  const norm=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
  const normHeader=v=>norm(v).replace(/[^A-Z0-9#]/g,'');
  const hasValue=v=>v!=null&&String(v).trim()!=='';
  const defaultMapping=columns=>Object.fromEntries(fields.map(([label,key])=>[key,columns.findIndex(c=>normHeader(c)===normHeader(label))]));
  function amount(value){
    let text=String(value).trim(),currency=null;
    const prefix=text.match(/^(RM|[A-Z]{3})\s+/i);
    if(prefix){currency=prefix[1].toUpperCase()==='RM'?'MYR':prefix[1].toUpperCase();text=text.slice(prefix[0].length);}
    if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text))return null;
    text=text.replace(/,/g,'');
    const negative=text.startsWith('-');text=text.replace(/^[+-]/,'');
    let [whole,fraction='']=text.split('.');whole=whole.replace(/^0+(?=\d)/,'');fraction=fraction.replace(/0+$/,'');
    if(whole.length>18||fraction.length>18)return null;
    const decimal=(negative&&(whole!=='0'||fraction)?'-':'')+whole+(fraction?'.'+fraction:'');
    return {currency,amountDecimal:decimal};
  }
  function approvalDate(value,date1904=false){
    if(typeof value==='number'){
      if(!Number.isFinite(value))return null;
      const d=new Date(Date.UTC(1899,11,30)+(value+(date1904?1462:0))*864e5);
      if(!Number.isFinite(d.getTime())||d.getUTCFullYear()<1900||d.getUTCFullYear()>9999)return null;
      return d.toISOString().slice(0,19); // A local Excel timestamp; no timezone is inferred.
    }
    const text=String(value).trim();let m,y,month,day,hour=0,minute=0,second=0;
    if((m=text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?:\s+([AP]M))?)?$/i))){
      day=+m[1];month=+m[2];y=+m[3];hour=+(m[4]||0);minute=+(m[5]||0);
      if(m[6]){if(hour<1||hour>12)return null;hour=hour%12+(m[6].toUpperCase()==='PM'?12:0);}
    }else if((m=text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/))){
      y=+m[1];month=+m[2];day=+m[3];hour=+(m[4]||0);minute=+(m[5]||0);second=+(m[6]||0);
    }else return null;
    const d=new Date(Date.UTC(y,month-1,day,hour,minute,second));
    if(y<1900||y>9999||hour>23||minute>59||second>59||d.getUTCFullYear()!==y||d.getUTCMonth()+1!==month||d.getUTCDate()!==day)return null;
    return d.toISOString().slice(0,19);
  }
  function warnings(data){
    const list=['PO status is unverified; no active, cancelled or superseded status is assumed.', 'Amount scope and SST treatment are unverified.'];
    if(!hasValue(data.supplierPo))list.push('Supplier PO number is missing; no update target is inferred.');
    if(!hasValue(data.supplier))list.push('Supplier name is missing.');
    if(!hasValue(data.customer))list.push('Customer name is missing.');
    if(!hasValue(data.customerPo))list.push('Customer PO reference is missing.');
    else if(/\b(TBC|IN PROGRESS|PENDING|N\/A)\b/i.test(String(data.customerPo)))list.push('Customer PO reference is a placeholder.');
    else if(/[&,;]|\bAND\b/i.test(String(data.customerPo)))list.push('Combined Customer PO references require allocation review.');
    if(!hasValue(data.quoteNo))list.push('RFx / quote reference is missing.');
    if(!hasValue(data.sourceAmount))list.push('Amount is missing.');
    if(!data.currency)list.push('Currency is not supplied; no currency is assumed.');
    else if(data.currency!=='MYR')list.push('Foreign currency '+data.currency+' retained without conversion.');
    if(data.amountDecimal?.startsWith('-'))list.push('Negative source amount requires review; it is preserved unchanged.');
    if((data.amountDecimal?.split('.')[1]||'').length>2)list.push('Source amount has extra precision; no rounding is applied.');
    if(!hasValue(data.sourceApprovalDate))list.push('Approval date is missing.');
    return list;
  }
  function derive(data,date1904=false){
    const out={...data};delete out.currency;delete out.amountDecimal;delete out.approvalDate;
    if(hasValue(out.sourceAmount))Object.assign(out,amount(out.sourceAmount)||{});
    if(hasValue(out.sourceApprovalDate))out.approvalDate=approvalDate(out.sourceApprovalDate,date1904);
    return out;
  }
  function parse(rows,mapping,entity,firstRow=3,date1904=false){
    if(!['lsb','lsk','sp'].includes(entity))throw new Error('Select a valid entity.');
    if(!Number.isInteger(firstRow)||firstRow<1)throw new Error('Choose a valid source row number.');
    if(!Array.isArray(rows)||rows.length>10000)throw new Error('Upload up to 10,000 rows per workbook.');
    if(!mapping||typeof mapping!=='object')throw new Error('Column mappings are required.');
    for(const [label,key]of fields)if(!Number.isInteger(mapping[key])||mapping[key]<-1||mapping[key]>199)throw new Error('Invalid mapping for '+label+'.');
    const indexes=fields.map(([,key])=>mapping[key]).filter(i=>i>=0);
    if(new Set(indexes).size!==indexes.length)throw new Error('Each column can map to only one field.');
    for(const key of ['supplierPo','customer','sourceAmount'])if(mapping[key]<0)throw new Error('Map PO No., Customer and Amount before previewing.');
    return rows.flatMap((cells,index)=>{
      if(!Array.isArray(cells)||cells.length>200)throw new Error('Each source row must contain up to 200 cells.');
      if(!cells.some(hasValue))return [];
      const data={},errors=[];
      for(const [label,key]of fields){
        const value=mapping[key]>=0?cells[mapping[key]]:null;
        if(!hasValue(value))continue;
        if(!['string','number'].includes(typeof value)||String(value).length>5000||typeof value==='number'&&!Number.isFinite(value)){errors.push(label+': unsupported cell value.');continue;}
        if(['supplierPo','customerPo','quoteNo'].includes(key)&&typeof value==='number'&&!Number.isSafeInteger(value)){errors.push(label+': supply this reference as text to avoid precision loss.');continue;}
        data[key]=value; // Keep original typed values and whitespace.
      }
      if(hasValue(data.sourceAmount)&&!amount(data.sourceAmount))errors.push('Amount: use a numeric amount, optionally prefixed with its currency code (e.g. MYR 1,234.56).');
      if(hasValue(data.sourceApprovalDate)&&!approvalDate(data.sourceApprovalDate,date1904))errors.push('Approval Date: use DD/MM/YYYY with an optional time, YYYY-MM-DD, or an Excel date.');
      const derived=derive(data,date1904);
      return [{rowNumber:firstRow+index,entity,data:derived,errors,warnings:warnings(derived),sourceCells:cells}];
    });
  }
  function canonical(entity,data){
    return JSON.stringify([entity,['supplier','customer','quoteNo','customerPo','supplierPo'].map(key=>[key,norm(data[key])]),
      data.amountDecimal??null,data.currency??null,data.approvalDate??null]);
  }
  function merge(existing,incoming,date1904=false){
    const out={...existing};for(const [,key]of fields)if(hasValue(incoming[key]))out[key]=incoming[key];
    const merged=derive(out,date1904);
    if(!hasValue(incoming.sourceApprovalDate)&&existing.approvalDate)merged.approvalDate=existing.approvalDate;
    return merged;
  }
  function plan(parsed,existing){
    const seen=new Set(existing.map(r=>canonical(r.entity,r.data))),batch=new Map();
    for(const row of parsed)if(!row.errors.length&&hasValue(row.data.supplierPo)){
      const key=row.entity+'|'+norm(row.data.supplierPo);
      if(!batch.has(key))batch.set(key,new Set());batch.get(key).add(canonical(row.entity,row.data));
    }
    return parsed.map(row=>{
      const out={...row,warnings:[...row.warnings],candidates:[],kind:'invalid',action:'skip'};
      if(row.errors.length)return out;
      const signature=canonical(row.entity,row.data);
      if(hasValue(row.data.supplierPo))out.candidates=existing.filter(r=>r.entity===row.entity&&norm(r.data.supplierPo)===norm(row.data.supplierPo)).map(r=>({id:r.id,revision:r.revision,data:r.data}));
      if(out.candidates.length)out.warnings.push('This Supplier PO has saved observations. Review before adding another observation or updating one.');
      if((batch.get(row.entity+'|'+norm(row.data.supplierPo))?.size||0)>1)out.warnings.push('This workbook contains differing observations for the same Supplier PO; no value is selected as active.');
      if(seen.has(signature)){out.kind='duplicate';return out;}
      seen.add(signature);out.kind=out.candidates.length?'review':'new';out.action=out.kind==='new'?'new':'skip';return out;
    });
  }
  return {fields,headers,norm,normHeader,hasValue,defaultMapping,amount,approvalDate,parse,canonical,merge,plan,warnings};
});
