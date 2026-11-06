(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.BapteecInquiry=factory();})(globalThis,function(){
  'use strict';
  const fields=['enquiry','material','itemName','itemPart','model','part','cost','price'];
  const labels=['Enquiry Number','Material No','Item Name','Item Part / Name','Model Number','Part Number','Cost','Price Submitted'];
  const identity=fields.slice(0,6),norm=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const key=record=>JSON.stringify(identity.map(f=>norm(record[f])));
  function amount(value){
    if(value==null||String(value).trim()==='')return null;
    if(typeof value==='number'){
      if(!Number.isFinite(value)||value<0||value>999999999999.99||Math.abs(value*100-Math.round(value*100))>0.0001)throw new Error('Amounts must be nonnegative with at most two decimal places.');
      value=value.toFixed(2);
    }
    if(typeof value!=='string')throw new Error('Enter a numeric amount.');
    const s=value.trim();
    if(s.length>32)throw new Error('Amount exceeds the supported range.');
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s))throw new Error('Amounts must be nonnegative numbers with at most two decimal places; leave unknown amounts blank.');
    const [whole,fraction='']=s.replace(/,/g,'').split('.'),units=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
    if(units>99999999999999n)throw new Error('Amount exceeds 999,999,999,999.99.');
    return decimal(units);
  }
  function decimal(cents){const negative=cents<0n,c=negative?-cents:cents;return (negative?'-':'')+c/100n+'.'+String(c%100n).padStart(2,'0');}
  const cents=value=>BigInt(value.replace('.',''));
  function record(input){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Enter an enquiry item.');
    const out={};for(const f of identity){const value=input[f]??'';if(typeof value!=='string'||value.trim().length>2000)throw new Error(labels[fields.indexOf(f)]+': enter text of at most 2,000 characters.');out[f]=value.trim();}
    if(!out.enquiry||!out.itemName)throw new Error('Enquiry Number and Item Name are required.');
    for(const f of ['cost','price'])try{out[f]=amount(input[f]);}catch(e){throw new Error(labels[fields.indexOf(f)]+': '+e.message);}
    return out;
  }
  function filter(rows,{search='',...filters}={}){return rows.filter(r=>(!search||fields.some(f=>norm(r[f]).includes(norm(search))))&&Object.entries(filters).every(([f,v])=>!v||norm(r[f])===norm(v)));}
  function summarize(rows,finance){
    const paired=rows.filter(r=>r.cost!==null&&r.price!==null);
    const result={total:rows.length,enquiries:new Set(rows.map(r=>norm(r.enquiry))).size,priced:paired.length,spread:null,cost:null,price:null};
    if(finance?.confirmed&&finance.basis==='line-total'){
      const cost=paired.reduce((sum,r)=>sum+cents(r.cost),0n),price=paired.reduce((sum,r)=>sum+cents(r.price),0n);
      result.cost=decimal(cost);result.price=decimal(price);result.spread=decimal(price-cost);
    }
    return result;
  }
  const format=value=>value==null?'—':String(value).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  const pricingStatuses=[
    {id:'complete',label:'Complete',color:'#03715a'},
    {id:'pending-cost',label:'Pending Cost',color:'#3d7da5'},
    {id:'pending-price',label:'Pending Submitted Price',color:'#b67b16'},
    {id:'incomplete',label:'Incomplete',color:'#9a5555'},
    {id:'basis-unconfirmed',label:'Basis Unconfirmed',color:'#7d8c85'}
  ];
  const hasPricing=r=>r.cost!=null&&r.price!=null;
  function pricingStatus(r,finance={}){
    if(r.cost==null&&r.price==null)return 'incomplete';
    if(r.cost==null)return 'pending-cost';
    if(r.price==null)return 'pending-price';
    return finance.confirmed?'complete':'basis-unconfirmed';
  }
  function select(rows,{search='',filters={},pricing='',sort='original'}={},finance={}){
    const selected=rows.filter(r=>(!norm(search)||fields.some(f=>norm(r[f]).includes(norm(search))))&&Object.entries(filters).every(([f,v])=>identity.includes(f)&&norm(r[f])===norm(v))&&(!pricing||(pricing==='priced'?hasPricing(r):pricing==='pending'?!hasPricing(r):pricingStatus(r,finance)===pricing)));
    const textCompare=(a,b,field)=>String(a[field]||'').localeCompare(String(b[field]||''),undefined,{numeric:true,sensitivity:'base'});
    const priority={'incomplete':0,'pending-cost':1,'pending-price':2,'basis-unconfirmed':3,'complete':4};
    const comparators={enquiry:(a,b)=>textCompare(a,b,'enquiry'),itemName:(a,b)=>textCompare(a,b,'itemName'),attention:(a,b)=>priority[pricingStatus(a,finance)]-priority[pricingStatus(b,finance)],updated:(a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))};
    if(comparators[sort])selected.sort((a,b)=>comparators[sort](a,b)||textCompare(a,b,'enquiry')||textCompare(a,b,'itemName'));
    return selected;
  }
  function insights(rows,finance={}){
    const counts=Object.fromEntries(pricingStatuses.map(s=>[s.id,0]));for(const r of rows)counts[pricingStatus(r,finance)]++;
    const groups=new Map();for(const r of rows){const k=norm(r.enquiry),group=groups.get(k)||{label:r.enquiry,count:0};group.count++;groups.set(k,group);}
    const priced=rows.filter(hasPricing).length;
    return {counts,pending:rows.length-priced,completion:rows.length?priced/rows.length*100:null,inquiries:[...groups.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label))};
  }
  return {fields,labels,identity,norm,key,amount,record,filter,summarize,format,pricingStatuses,hasPricing,pricingStatus,select,insights};
});
