(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.CustomerPOModel=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const fields=[
    ['Job No.','jobNo'],['Quote No.','quoteNo'],['Type','type'],['Categories','category'],
    ['Brands','brand'],['Customer PO','customerPo'],['RFQ Title','title'],['Client','client'],
    ['Created Date','createdDate'],['Due Date','dueDate'],['Quotation Amount','quotationAmountMinor'],
    ['Customer PO Date','poDate'],['Awarded Amount','sourceAwardedAmountMinor'],['PIC','pic']
  ];
  const headers=fields.map(f=>f[0]);
  const norm=v=>String(v==null?'':v).trim().toUpperCase();
  const normHeader=v=>norm(v).replace(/[^A-Z0-9]/g,'');
  const hasValue=v=>v!=null&&String(v).trim()!=='';
  function defaultMapping(columns){
    return Object.fromEntries(fields.map(([header,key])=>[key,columns.findIndex(c=>normHeader(c)===normHeader(header))]));
  }
  function date(value){
    const iso=(y,m,d)=>{
      if(y<1900||y>9999)return null;
      const t=new Date(Date.UTC(y,m-1,d));
      return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===d?`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`:null;
    };
    if(typeof value==='number'){
      if(!Number.isFinite(value))return null;
      const t=new Date(Date.UTC(1899,11,30)+Math.floor(value)*864e5);
      return iso(t.getUTCFullYear(),t.getUTCMonth()+1,t.getUTCDate());
    }
    const s=String(value).trim();let m;
    if((m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)))return iso(+m[1],+m[2],+m[3]);
    if((m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/)))return iso(+m[3],+m[2],+m[1]);
    if((m=s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s,-]+(\d{4})$/))){
      const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase());
      if(month>=0)return iso(+m[3],month+1,+m[1]);
    }
    return null;
  }
  function money(value){
    const s=String(value).trim().replace(/^(RM|MYR)\s*/i,'');
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s))return null;
    const parts=s.replace(/,/g,'').split('.');
    const minor=Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0'));
    return Number.isSafeInteger(minor)?minor:null;
  }
  function parse(rows,mapping,entity,firstRow=2,date1904=false){
    if(!['lsb','lsk','sp'].includes(entity))throw new Error('Select a valid entity.');
    if(!Array.isArray(rows)||rows.length>10000)throw new Error('Upload up to 10,000 rows per file.');
    if(!mapping||typeof mapping!=='object')throw new Error('Column mapping is required.');
    const mapped=fields.map(([header,key])=>({header,key,index:mapping[key]}));
    for(const f of mapped)if(!Number.isInteger(f.index)||f.index < -1)throw new Error('Invalid column mapping for '+f.header+'.');
    const indexes=mapped.filter(f=>f.index>=0).map(f=>f.index);
    if(new Set(indexes).size!==indexes.length)throw new Error('Each Excel column can map to only one field.');
    for(const key of ['customerPo','client'])if(mapping[key]<0)throw new Error('Map Customer PO and Client before previewing.');
    const result=[];
    rows.forEach((row,index)=>{
      if(!Array.isArray(row))throw new Error('Each Excel row must be an array.');
      if(!row.some(hasValue))return;
      const data={},errors=[];
      for(const f of mapped){
        const value=f.index>=0?row[f.index]:null;
        if(!hasValue(value))continue;
        if(typeof value!=='string'&&typeof value!=='number'){errors.push(f.header+': unsupported cell value');continue;}
        if(String(value).length>5000){errors.push(f.header+': cell is too long');continue;}
        let parsed;
        if(f.key.endsWith('Date'))parsed=date(typeof value==='number'&&date1904?value+1462:value);
        else if(f.key.endsWith('Minor'))parsed=money(value);
        else parsed=String(value).trim();
        if(parsed===null)errors.push(f.header+': '+(f.key.endsWith('Minor')?'use a nonnegative RM amount with up to two decimal places':'use a valid date (DD/MM/YYYY or YYYY-MM-DD)'));
        else data[f.key]=parsed;
      }
      for(const key of ['customerPo','client'])if(!data[key])errors.push(fields.find(f=>f[1]===key)[0]+' is required');
      result.push({rowNumber:firstRow+index,entity,data,errors,sourceCells:row});
    });
    return result;
  }
  // This identifies identical imported observations, never a unique PO or quotation.
  function canonical(entity,data){
    return JSON.stringify([entity,fields.map(([,key])=>{
      const value=data[key];
      return [key,['customerPo','jobNo','quoteNo'].includes(key)?norm(value):(hasValue(value)?value:null)];
    })]);
  }
  function merge(existing,incoming){
    const next={...existing};
    for(const [,key]of fields)if(hasValue(incoming[key]))next[key]=incoming[key];
    return next;
  }
  function tradingCandidates(data,entity,trading){
    return trading.filter(t=>t.entity===entity&&((data.quoteNo&&norm(t.no)===norm(data.quoteNo))||(data.jobNo&&norm(t.jobNo)===norm(data.jobNo))))
      .map(t=>({id:t.id||null,quoteNo:t.no||'',jobNo:t.jobNo||'',client:t.client||''}));
  }
  function plan(parsed,existing,trading=[]){
    const seen=new Set(existing.map(r=>canonical(r.entity,r.data)));
    return parsed.map(row=>{
      const result={...row,candidates:[],tradingCandidates:[],action:'skip'};
      if(row.errors.length){result.kind='invalid';return result;}
      const key=canonical(row.entity,row.data);
      if(seen.has(key)){result.kind='duplicate';return result;}
      seen.add(key);
      result.candidates=existing.filter(r=>r.entity===row.entity&&norm(r.data.customerPo)===norm(row.data.customerPo))
        .map(r=>({id:r.id,revision:r.revision,data:r.data}));
      result.tradingCandidates=tradingCandidates(row.data,row.entity,trading);
      result.kind=result.candidates.length?'review':'new';
      result.action=result.kind==='new'?'new':'skip';
      return result;
    });
  }
  return {fields,headers,normHeader,defaultMapping,parse,canonical,merge,plan,money,date};
});
