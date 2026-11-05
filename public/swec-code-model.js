(function(root){
  'use strict';
  const statuses=[{key:'valid',label:'Valid',rule:'More than 30 days',color:'#16845b'},{key:'expiring',label:'Expiring Soon',rule:'5–30 days',color:'#b7830b'},{key:'risk',label:'At Risk',rule:'1–4 days',color:'#df6d19'},{key:'expired',label:'Expired',rule:'0 days or overdue',color:'#cf3e4f'},{key:'undated',label:'Pending Submission',rule:'SWEC Code submission pending',color:'#748297'}];
  function day(value){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return null;
    const time=Date.parse(value+'T00:00:00Z');
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value?time/86400000:null;
  }
  function today(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
  function classify(validUntil,asOf=today()){
    const end=day(validUntil),start=day(asOf),days=end===null||start===null?null:end-start;
    const key=days===null?'undated':days<=0?'expired':days<5?'risk':days<=30?'expiring':'valid';
    return {...statuses.find(s=>s.key===key),days};
  }
  function summarize(records,asOf=today()){return statuses.map(s=>({...s,count:records.filter(r=>classify(r.validUntil,asOf).key===s.key).length}));}
  const entities=[['lsb','LSB'],['lsk','LSK'],['sp','SP']];
  const fields=[['supplierCode','Supplier Code'],['entity','Entity'],['service','Service'],['moo','MOO'],['applicationStatus','Application Status'],['validUntil','Validity Date'],['manufacturer','Manufacturer / Supplier Name'],['manufacturerRemarks','Manufacturer / Supplier Remarks'],['additionalRequirements','Renew / New Application — If Any'],['detailsNeeded','Details Needed'],['appliedDate','Application Applied (Date)'],['applicationRemarks','Application Remarks'],['additionalNotes','Additional Notes']];
  function record(input,allowBlankCode=false,allowUnassigned=false){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Enter the SWEC code details.');
    const result={};
    for(const [field,label]of fields){
      if(input[field]!=null&&typeof input[field]!=='string')throw new Error(label+' must be text.');
      result[field]=(input[field]??'').trim();
      if(result[field].length>4000)throw new Error(label+' is too long (maximum 4,000 characters).');
    }
    result.supplierCode=result.supplierCode.toUpperCase();
    if(!result.entity&&allowUnassigned)result.entity=null;
    else if(!entities.some(([value])=>value===result.entity))throw new Error('Select an Entity: LSB, LSK or SP.');
    if(!result.supplierCode&&!allowBlankCode)throw new Error('Supplier Code is required.');
    if(!result.service)throw new Error('Service is required.');
    for(const field of ['validUntil','appliedDate'])if(result[field]&&day(result[field])===null)throw new Error(fields.find(f=>f[0]===field)[1]+' must be a valid date.');
    return result;
  }
  const api={statuses,day,today,classify,summarize,entities,fields,record};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SwecCode=api;
})(typeof window==='object'?window:globalThis);
