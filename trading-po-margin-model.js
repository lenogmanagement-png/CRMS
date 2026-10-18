'use strict';
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
const placeholder=value=>['','TBC','IN PROGRESS','PENDING','N/A','NA','NONE','-'].includes(norm(value));
const poRefs=value=>[...new Set(String(value??'').split(/\s*(?:[&,;]|\bAND\b)\s*/i).map(v=>norm(v).replace(/^PO\s+/, '')).filter(v=>!placeholder(v)))];
const intersects=(a,b)=>a.some(v=>b.includes(v));
const exclusions=new Set(['duplicate','cancelled','superseded']);
const family=value=>norm(value).replace(/[-_]R\d+$/,'');
const percentage=(profit,sales)=>sales>0?Number((profit/sales*100).toFixed(6)):null;
function decimal(value,label='Amount'){
  const text=String(value??'').trim();if(!/^\d{1,18}(?:\.\d{1,12})?$/.test(text))throw new Error(label+' must be a nonnegative decimal with at most 12 decimal places.');
  const [whole,fraction='']=text.split('.');return {n:BigInt(whole+fraction),scale:fraction.length,text};
}
const power=scale=>10n**BigInt(scale);
function safe(value){if(value>BigInt(Number.MAX_SAFE_INTEGER)||value<BigInt(-Number.MAX_SAFE_INTEGER))throw new Error('Amount exceeds the safe reporting limit.');return Number(value);}
function exactMinor(value){const p=decimal(value,'MYR allocation');if(p.scale>2)throw new Error('MYR allocations must use at most two decimal places.');return safe(p.n*power(2-p.scale));}
function verifiedMoney(details,explicitCurrency){
  const amount=decimal(details.amountDecimal),currency=norm(details.currency);
  if(!/^[A-Z]{3}$/.test(currency))throw new Error('Select the verified source currency; no currency is assumed.');
  if(explicitCurrency&&currency!==norm(explicitCurrency))throw new Error('The supplier source currency must be retained. Enter its verified MYR exchange rate.');
  if(!['excludes_sst','includes_sst','not_applicable'].includes(details.taxBasis))throw new Error('Confirm the SST treatment before including this value.');
  const tax=details.taxBasis==='includes_sst'?decimal(details.sstDecimal,'SST amount'):{n:0n,scale:0};
  const scale=Math.max(amount.scale,tax.scale),net=amount.n*power(scale-amount.scale)-tax.n*power(scale-tax.scale);
  if(net<0n)throw new Error('Identified SST cannot exceed the source amount.');
  let rate={n:1n,scale:0,text:'1'};
  if(currency!=='MYR'){
    rate=decimal(details.fxRate,'MYR exchange rate');if(rate.n<=0n)throw new Error('The verified MYR exchange rate must be positive.');
    if(!String(details.fxEvidence||'').trim()||!/^\d{4}-\d{2}-\d{2}$/.test(String(details.fxDate||'')))throw new Error('Foreign currency requires an exchange-rate reference and date.');
    const date=new Date(details.fxDate+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==details.fxDate)throw new Error('Choose a valid exchange-rate date.');
  }
  const numerator=net*rate.n*100n,denominator=power(scale+rate.scale);
  const netMinor=safe((numerator+denominator/2n)/denominator);
  return {amountDecimal:amount.text,currency,taxBasis:details.taxBasis,sstDecimal:details.taxBasis==='includes_sst'?tax.text:null,
    fxRate:currency==='MYR'?'1':rate.text,fxDate:currency==='MYR'?null:details.fxDate,
    fxEvidence:currency==='MYR'?null:String(details.fxEvidence).trim().slice(0,1000),netMinor};
}
function referenceDetails(record){
  if(!record.review?.valid)return null;
  if(record.review.decision==='verified')return record.review.details;
  const snapshot=record.review.details.referenceSnapshot;
  return snapshot?.sourceTag===record.sourceTag?snapshot:null;
}
function effective(record){
  const details=referenceDetails(record);
  return {...record,poReferences:details?.verifiedPoReferences||poRefs(record.customerPo),jobNo:details?.verifiedJobNo||record.jobNo||''};
}
function referenceTag(record){const r=effective(record),d=referenceDetails(r);return hash([r.sourceTag,r.poReferences,r.jobNo,d?.referenceBasis||null,d?.scope||null,d?.allocationReference||'',d?.poAllocations||[]]);}
function related(customer,supplier){
  if(customer.entity!==supplier.entity)return false;
  if(supplier.review?.details?.links?.some(link=>link.customerId===customer.id))return true;
  const customerName=norm(customer.customer),supplierName=norm(supplier.customer);
  const compatible=!supplierName||!customerName||customerName===supplierName;
  // A shared PO is potentially related even when customer names differ. Such
  // conflicts must be reviewed rather than silently omitting a possible cost.
  return intersects(customer.poReferences,supplier.poReferences)||compatible&&(
    (!placeholder(customer.quoteNo)&&norm(customer.quoteNo)===norm(supplier.quoteNo))||
    (!placeholder(customer.jobNo)&&norm(customer.jobNo)===norm(supplier.jobNo)));
}
function associationTag(customer,suppliers){return hash(suppliers.filter(s=>related(customer,s)).map(s=>[s.id,s.sourceTag]).sort((a,b)=>a[0].localeCompare(b[0])));}
function verifyLink(supplier,customer,link,details){
  if(supplier.entity!==customer.entity)throw new Error('Supplier allocations must stay within their uploaded entity.');
  if(link.customerSourceTag!==customer.sourceTag)throw new Error('The linked Customer PO source changed; review the link again.');
  if(!referenceDetails(customer))throw new Error('Verify the Customer PO value and references before allocating supplier costs.');
  if(link.customerReferenceTag!==referenceTag(customer))throw new Error('The customer matching references or allocation scope changed; reconfirm the supplier link.');
  if(!['po_quote','po','quote','job','manual'].includes(link.basis))throw new Error('Select a verified matching-reference basis.');
  const sameCustomer=norm(supplier.customer)===norm(customer.customer);
  const matchingPo=intersects(supplier.poReferences,customer.poReferences);
  const matchingQuote=!placeholder(supplier.quoteNo)&&norm(supplier.quoteNo)===norm(customer.quoteNo);
  if(link.basis==='manual'){
    if(!String(link.reference||'').trim())throw new Error('A manual link needs a documented reliable reference.');
    return;
  }
  if(details.referenceBasis==='job'&&norm(details.verifiedJobNo)!==norm(customer.jobNo))throw new Error('The verified job reference must agree with the selected customer group.');
  if(!sameCustomer)throw new Error('Customer names differ. Use a documented manual mapping after verification.');
  if(supplier.poReferences.length&&customer.poReferences.length&&!matchingPo)throw new Error('Customer PO references conflict. Document a manual mapping after verification.');
  if(link.basis==='po_quote'&&(!matchingPo||!matchingQuote))throw new Error('Both PO and quote references must agree.');
  if(link.basis==='po'&&!matchingPo)throw new Error('The selected Customer PO reference does not agree.');
  if(link.basis==='quote'&&!matchingQuote)throw new Error('The selected quote reference does not agree.');
  if(link.basis==='job'&&(placeholder(details.verifiedJobNo)||norm(details.verifiedJobNo)!==norm(customer.jobNo)))throw new Error('Confirm a matching Job No. using reliable evidence.');
}
function validateReview(record,body,customers,suppliers){
  const decision=body.decision;
  if(!['verified','hold','duplicate','cancelled','superseded'].includes(decision))throw new Error('Select a review decision.');
  const input=body.details||{},evidence=String(input.evidence||'').trim();
  if(!evidence||evidence.length>2000)throw new Error('Record the verification evidence or exclusion reason (up to 2,000 characters).');
  if(decision!=='verified'){
    const previous=referenceDetails(record),details={evidence};
    if(record.type==='customer'&&previous)details.referenceSnapshot={sourceTag:record.sourceTag,verifiedPoReferences:previous.verifiedPoReferences,
      verifiedJobNo:previous.verifiedJobNo,referenceBasis:previous.referenceBasis,scope:previous.scope,
      allocationReference:previous.allocationReference||'',poAllocations:previous.poAllocations||[]};
    return {decision,details};
  }
  if(input.activeConfirmed!==true||input.amountConfirmed!==true||input.referencesConfirmed!==true)throw new Error('Explicitly confirm the active status, final amount and matching references.');
  const monetary=verifiedMoney(input,record.type==='supplier'?record.sourceCurrency:null);
  const details={...monetary,evidence,activeConfirmed:true,amountConfirmed:true,referencesConfirmed:true,
    verifiedJobNo:String(input.verifiedJobNo||'').trim().slice(0,200)};
  if(!['po','job'].includes(input.referenceBasis))throw new Error('Choose the verified PO or job reference basis.');
  details.referenceBasis=input.referenceBasis;
  if(input.verifiedPoReferences!=null&&(!Array.isArray(input.verifiedPoReferences)||input.verifiedPoReferences.length>50||input.verifiedPoReferences.some(v=>typeof v!=='string'&&!(typeof v==='number'&&Number.isSafeInteger(v)))))throw new Error('Supply up to 50 verified PO references as text.');
  details.verifiedPoReferences=input.verifiedPoReferences==null?record.poReferences:input.verifiedPoReferences.map(v=>norm(v).replace(/^PO\s+/,''));
  if(details.verifiedPoReferences.some(v=>placeholder(v)||v.length>200||/[&,;]/.test(v))||new Set(details.verifiedPoReferences).size!==details.verifiedPoReferences.length)throw new Error('Use separate, distinct verified PO references; placeholders cannot be verified.');
  if(details.referenceBasis==='po'&&!details.verifiedPoReferences.length)throw new Error('A verified Customer PO reference is required.');
  if(details.referenceBasis==='job'&&placeholder(details.verifiedJobNo))throw new Error('A verified Job No. is required.');
  if(record.type==='customer'){
    if(!['po_total','allocation'].includes(input.scope))throw new Error('Confirm whether sales are a PO total or a separate allocation.');
    details.scope=input.scope;details.allocationReference=String(input.allocationReference||'').trim().slice(0,200);
    if(details.scope==='allocation'&&!details.allocationReference)throw new Error('Separate sales allocations need a distinct verified allocation reference.');
    if(details.verifiedPoReferences.length>1){
      if(!Array.isArray(input.poAllocations)||input.poAllocations.length!==details.verifiedPoReferences.length)throw new Error('Allocate combined Customer PO bundles explicitly before including them.');
      details.poAllocations=input.poAllocations.map(a=>({poReference:norm(a.poReference).replace(/^PO\s+/,''),amountDecimal:decimal(a.amountDecimal,'PO allocation').text}));
      if(new Set(details.poAllocations.map(a=>a.poReference)).size!==details.poAllocations.length||details.poAllocations.some(a=>!details.verifiedPoReferences.includes(a.poReference)))throw new Error('Allocate each verified PO reference once.');
      const parts=details.poAllocations.map(a=>decimal(a.amountDecimal)),total=decimal(details.amountDecimal),scale=Math.max(total.scale,...parts.map(a=>a.scale));
      if(parts.reduce((n,p)=>n+p.n*power(scale-p.scale),0n)!==total.n*power(scale-total.scale))throw new Error('Customer PO bundle allocations must sum exactly to the verified source sales amount.');
    }else details.poAllocations=[];
    if(input.costsCompleteConfirmed!==true)throw new Error('Confirm that all associated supplier costs have been reviewed.');
    details.costsCompleteConfirmed=true;
    details.costSetTag=associationTag({...record,poReferences:details.verifiedPoReferences,jobNo:details.verifiedJobNo||record.jobNo},suppliers);
  }else{
    if(!record.supplierPo||placeholder(record.supplierPo))throw new Error('Supplier PO identity is missing; correct the source observation before verifying it.');
    if(!['whole_po','allocated'].includes(input.scope))throw new Error('Confirm whether the supplier cost belongs to one group or is explicitly allocated.');
    details.scope=input.scope;
    if(!Array.isArray(input.links)||!input.links.length||input.links.length>50)throw new Error('Confirm at least one Customer PO link.');
    if(new Set(input.links.map(l=>l.customerId)).size!==input.links.length)throw new Error('Allocate a supplier observation to each Customer PO group only once.');
    if((input.links.length>1||details.verifiedPoReferences.length>1)&&details.scope!=='allocated')throw new Error('Multiple groups or combined PO references require explicit allocation confirmation.');
    const proposed={...record,poReferences:details.verifiedPoReferences,jobNo:details.verifiedJobNo};
    details.links=input.links.map(link=>{
      const customer=customers.find(c=>c.id===link.customerId);if(!customer)throw new Error('Select a stored Customer PO record.');
      verifyLink(proposed,customer,link,details);
      return {customerId:customer.id,customerSourceTag:customer.sourceTag,customerReferenceTag:referenceTag(customer),basis:link.basis,
        reference:String(link.reference||'').trim().slice(0,1000),amountMinor:input.links.length===1&&!String(link.amountMYR??'').trim()?details.netMinor:exactMinor(link.amountMYR)};
    });
    if(details.links.reduce((n,l)=>n+BigInt(l.amountMinor),0n)!==BigInt(details.netMinor))throw new Error('Supplier MYR allocations must sum exactly to its verified net MYR cost.');
    const targetRefs=details.links.flatMap(l=>customers.find(c=>c.id===l.customerId).poReferences);
    if(details.verifiedPoReferences.length>1&&details.verifiedPoReferences.some(ref=>!targetRefs.includes(ref)))throw new Error('Every combined supplier Customer PO reference needs an explicit allocated destination.');
  }
  return {decision,details};
}
function evaluate(rawCustomers,rawSuppliers,sources){
  const customers=rawCustomers.map(effective),suppliers=rawSuppliers.map(effective),customerReasons=new Map(),supplierReasons=new Map();
  const isVerified=r=>r.review?.valid&&r.review.decision==='verified';
  const isExcluded=r=>r.review?.valid&&exclusions.has(r.review.decision);
  const reasons=r=>{
    if(r.review&&!r.review.valid)return ['Source changed after verification; review this observation again.'];
    if(isExcluded(r))return ['Excluded as '+r.review.decision+': '+r.review.details.evidence];
    if(r.review?.decision==='hold')return ['On hold: '+r.review.details.evidence];
    if(!isVerified(r))return r.type==='customer'?['Customer PO value is unconfirmed.','PO total versus quote allocation is unconfirmed.','Currency, SST and active status require explicit verification.']:['Supplier PO status, amount, currency, SST and allocation are unverified.'];
    return [];
  };
  for(const c of customers)customerReasons.set(c.id,reasons(c));
  for(const s of suppliers)supplierReasons.set(s.id,reasons(s));
  for(const c of customers){
    if(!isVerified(c))continue;
    const d=c.review.details;
    for(const other of customers){
      if(other.id===c.id||other.entity!==c.entity||isExcluded(other))continue;
      const sameCustomer=norm(other.customer)===norm(c.customer),sameJob=!placeholder(c.jobNo)&&norm(c.jobNo)===norm(other.jobNo),sameQuote=!placeholder(c.quoteNo)&&norm(c.quoteNo)===norm(other.quoteNo);
      const overlap=intersects(c.poReferences,other.poReferences)&&(sameCustomer||sameJob||sameQuote)||(!c.poReferences.length&&!other.poReferences.length&&sameJob);
      if(!overlap)continue;
      const otherReferences=referenceDetails(other);
      const separate=otherReferences&&d.scope==='allocation'&&otherReferences.scope==='allocation'&&norm(d.allocationReference)!==norm(otherReferences.allocationReference);
      if(!separate){customerReasons.get(c.id).push('Overlapping Customer PO totals, revisions or allocations require resolution.');break;}
    }
    if(d.costSetTag!==associationTag(c,suppliers))customerReasons.get(c.id).push('Related supplier sources changed; reconfirm the complete cost set.');
  }
  for(const s of suppliers){
    if(!isVerified(s))continue;
    const group=suppliers.filter(other=>other.id!==s.id&&other.entity===s.entity&&family(other.supplierPo)===family(s.supplierPo)&&!isExcluded(other));
    if(group.length)supplierReasons.get(s.id).push('Duplicate or revised Supplier PO observations need a single verified active value.');
    const details=s.review.details;
    if(!details.links?.length)supplierReasons.get(s.id).push('No verified Customer PO allocation.');
    for(const link of details.links||[]){
      const customer=customers.find(c=>c.id===link.customerId);
      try{if(!customer)throw new Error('Linked Customer PO is unavailable.');verifyLink(s,customer,link,details);}catch(error){supplierReasons.get(s.id).push(error.message);}
      if(customer&&isExcluded(customer)){
        const targetReferences=referenceDetails(customer);
        const competing=customers.some(other=>{
          if(other.id===customer.id||other.entity!==customer.entity||!isVerified(other))return false;
          const sameCustomer=norm(other.customer)===norm(customer.customer),sameJob=!placeholder(customer.jobNo)&&norm(customer.jobNo)===norm(other.jobNo),sameQuote=!placeholder(customer.quoteNo)&&norm(customer.quoteNo)===norm(other.quoteNo);
          const overlap=intersects(customer.poReferences,other.poReferences)&&(sameCustomer||sameJob||sameQuote)||(!customer.poReferences.length&&!other.poReferences.length&&sameJob);
          const distinctAllocations=targetReferences?.scope==='allocation'&&other.review.details.scope==='allocation'&&norm(targetReferences.allocationReference)!==norm(other.review.details.allocationReference);
          return overlap&&!distinctAllocations;
        });
        if(competing)supplierReasons.get(s.id).push('Cost is assigned to an excluded overlapping sales observation; reconfirm its allocation to the active sales record.');
      }
    }
  }
  const comparison=[];
  for(const c of customers){
    const relatedSuppliers=suppliers.filter(s=>related(c,s)),costs=[];
    if(!relatedSuppliers.length)customerReasons.get(c.id).push('No related Supplier PO records are stored.');
    for(const s of relatedSuppliers){
      if(isExcluded(s))continue;
      if(supplierReasons.get(s.id).length){customerReasons.get(c.id).push('Related Supplier PO '+(s.supplierPo||s.id.slice(0,8))+' remains unresolved.');continue;}
      const link=s.review.details.links.find(l=>l.customerId===c.id);if(link)costs.push({supplierId:s.id,supplierPo:s.supplierPo,amountMinor:link.amountMinor});
    }
    if(!costs.length)customerReasons.get(c.id).push('No verified supplier cost is allocated to this sales record.');
    if(customerReasons.get(c.id).length)continue;
    const totalCost=costs.reduce((n,l)=>n+BigInt(l.amountMinor),0n);
    if(totalCost>BigInt(Number.MAX_SAFE_INTEGER)){customerReasons.get(c.id).push('Combined costs exceed the safe reporting limit.');continue;}
    const salesMinor=c.review.details.netMinor,costMinor=safe(totalCost),marginMinor=salesMinor-costMinor;
    comparison.push({customerId:c.id,entity:c.entity,customer:c.customer,jobNo:c.jobNo,customerPo:c.customerPo,quoteNo:c.quoteNo,
      salesMinor,costMinor,marginMinor,marginPercent:percentage(marginMinor,salesMinor),supplierCosts:costs});
  }
  if(comparison.reduce((n,c)=>n+BigInt(c.salesMinor),0n)>BigInt(Number.MAX_SAFE_INTEGER)||comparison.reduce((n,c)=>n+BigInt(c.costMinor),0n)>BigInt(Number.MAX_SAFE_INTEGER)){
    for(const c of comparison)customerReasons.get(c.customerId).push('Aggregate values exceed the safe reporting limit; adjust the verified groups before reporting.');
    comparison.length=0;
  }
  const includedCustomers=new Set(comparison.map(c=>c.customerId)),includedSuppliers=new Set(comparison.flatMap(c=>c.supplierCosts.map(s=>s.supplierId)));
  for(const s of suppliers){
    if(!supplierReasons.get(s.id).length&&!includedSuppliers.has(s.id))supplierReasons.get(s.id).push('Linked customer sales are excluded from margin calculations.');
    else if(isVerified(s)&&s.review.details.links.some(l=>!includedCustomers.has(l.customerId)))supplierReasons.get(s.id).push('Some explicitly allocated customer groups are excluded; only eligible allocations contribute.');
    if(!customers.some(c=>related(c,s)))supplierReasons.get(s.id).push('No matching Customer PO or job reference.');
  }
  const decorate=(r,reasons)=>({...r,reasons:[...new Set(reasons)],referenceTag:referenceTag(r),eligible:r.type==='customer'?includedCustomers.has(r.id):includedSuppliers.has(r.id),
    candidates:r.type==='supplier'?customers.filter(c=>related(c,r)).map(c=>({id:c.id,entity:c.entity,customer:c.customer,jobNo:c.jobNo,customerPo:c.customerPo,quoteNo:c.quoteNo,sourceTag:c.sourceTag,referenceTag:referenceTag(c)})):undefined,
    associatedTag:r.type==='customer'?associationTag(r,suppliers):undefined});
  const customerRecords=customers.map(c=>decorate(c,customerReasons.get(c.id))),supplierRecords=suppliers.map(s=>decorate(s,supplierReasons.get(s.id)));
  const salesMinor=comparison.length?safe(comparison.reduce((n,c)=>n+BigInt(c.salesMinor),0n)):null;
  const costMinor=comparison.length?safe(comparison.reduce((n,c)=>n+BigInt(c.costMinor),0n)):null;
  return {calculationReady:comparison.length>0,sources,summary:{salesMinor,costMinor,marginMinor:salesMinor==null?null:salesMinor-costMinor,
    marginPercent:salesMinor==null?null:percentage(salesMinor-costMinor,salesMinor)},comparison,customerRecords,supplierRecords,
    excludedCustomerRecords:customerRecords.filter(r=>!r.eligible),excludedSupplierRecords:supplierRecords.filter(r=>r.reasons.length)};
}
module.exports={hash,norm,poRefs,placeholder,effective,referenceTag,related,associationTag,verifiedMoney,validateReview,evaluate};

// Read-only automatic matching. Financial eligibility remains separate from a
// reference match: imported MYR defaults and unknown tax/scope are not evidence.
const provisionalRequirements={
  amount:{label:'Final amounts',required:'Confirm the existing sales and supplier amounts against the final POs; supply any missing amount.'},
  currency:{label:'Comparable currencies',required:'Confirm the Customer PO source currency and each Supplier PO currency. The Customer MYR import default is not source evidence.'},
  tax:{label:'Comparable tax treatment',required:'Confirm whether each amount excludes SST, includes SST (with its exact amount), or SST is not applicable.'},
  status:{label:'Active PO status',required:'Confirm each PO is active and final; identify cancelled, duplicate or superseded observations.'},
  scope:{label:'PO totals and cost allocation',required:'Confirm sales are counted once as a whole PO and each whole Supplier PO cost belongs to this group. Reconcile shared allocations separately.'},
  fx:{label:'Foreign currency conversion',required:'Supply the MYR exchange rate, rate date and evidence for each foreign-currency PO.'}
};
function provisionalFinancialChecks(r){
  const d=r.review?.valid&&r.review.decision==='verified'?r.review.details:null;
  const currency=norm(d?.currency||r.sourceCurrency);
  const checks=[
    ['amount',d?.amountConfirmed===true&&d.amountDecimal!=null,'Final '+(r.type==='customer'?'sales':'supplier cost')+' amount is not confirmed.'],
    ['currency',!!d&&/^[A-Z]{3}$/.test(norm(d.currency))&&(!r.sourceCurrency||norm(d.currency)===norm(r.sourceCurrency)),r.type==='customer'?'Customer PO source currency is not confirmed; the MYR import default is insufficient.':'Supplier source currency '+(currency||'(unspecified)')+' is not confirmed for comparable reporting.'],
    ['tax',!!d&&['excludes_sst','includes_sst','not_applicable'].includes(d.taxBasis)&&(d.taxBasis!=='includes_sst'||d.sstDecimal!=null),'SST / tax treatment is unresolved; confirm the basis and any included SST amount.'],
    ['status',d?.activeConfirmed===true,'Active, final PO status is not confirmed.'],
    ['scope',!!d&&(r.type==='customer'?d.scope==='po_total':d.scope==='whole_po'&&d.links?.length===1),'Whole PO total versus shared allocation is unresolved.']
  ];
  if(currency&&currency!=='MYR'){
    let valid=false;try{if(d){verifiedMoney(d,r.sourceCurrency);valid=true;}}catch{}
    checks.push(['fx',valid,'Foreign currency '+currency+' needs a documented MYR exchange rate and date.']);
  }
  return checks.map(([key,resolved,reason])=>({key,...provisionalRequirements[key],resolved,reason:resolved?null:reason}));
}
function evaluateProvisional(rawCustomers,rawSuppliers,{estimated=false}={}){
  const customers=rawCustomers.map(effective),suppliers=rawSuppliers.map(effective);
  const reasons=new Map([...customers,...suppliers].map(r=>[r.type+'|'+r.id,[]]));
  const why=r=>reasons.get(r.type+'|'+r.id);
  const active=r=>!(r.review?.valid&&exclusions.has(r.review.decision));
  const checks=new Map([...customers,...suppliers].map(r=>[r.type+'|'+r.id,provisionalFinancialChecks(r)]));
  function value(r){
    const d=r.review?.valid&&r.review.decision==='verified'?r.review.details:null;
    if(r.review&&!r.review.valid)why(r).push('Source changed after review.');
    if(r.review?.valid&&r.review.decision!=='verified')why(r).push('Review decision: '+r.review.decision+'.');
    if(!estimated||d)why(r).push(...checks.get(r.type+'|'+r.id).filter(c=>!c.resolved).map(c=>c.reason));
    if(!d){
      if(!estimated)return null;
      // Imported amounts can support a rough estimate, never financial verification.
      // Only the Customer importer has an explicit MYR amount contract.
      const currency=norm(r.sourceCurrency||(r.type==='customer'?'MYR':''));
      if(currency!=='MYR'){why(r).push('Estimated costs require explicit MYR currency or a verified MYR conversion.');return null;}
      try{return exactMinor(r.sourceAmountDecimal);}
      catch(error){why(r).push('Stored amount unavailable for estimation: '+error.message);return null;}
    }
    if(r.type==='customer'&&d.scope!=='po_total'||r.type==='supplier'&&(d.scope!=='whole_po'||d.links?.length!==1))why(r).push('Allocations require explicit reconciliation; automatic matching uses whole POs only.');
    try{return verifiedMoney(d,r.type==='supplier'?r.sourceCurrency:null).netMinor;}
    catch(error){why(r).push(error.message);return null;}
  }
  const amounts=new Map([...customers,...suppliers].map(r=>[r.type+'|'+r.id,value(r)]));
  const matches=new Map(customers.map(c=>[c.id,[]]));
  const potential=(c,s)=>c.entity===s.entity&&(
    intersects(c.poReferences,s.poReferences)||
    !placeholder(c.jobNo)&&norm(c.jobNo)===norm(s.jobNo)||
    !placeholder(c.quoteNo)&&norm(c.quoteNo)===norm(s.quoteNo));
  for(const c of customers){
    if(estimated&&!c.poReferences.length)why(c).push('Customer PO Number is missing.');
    if(c.poReferences.length>1)why(c).push('Combined Customer PO references require allocation review.');
    if(!c.poReferences.length&&placeholder(c.jobNo)&&placeholder(c.quoteNo))why(c).push('No reliable PO, job or quotation reference.');
    if(customers.some(o=>o.id!==c.id&&active(o)&&o.entity===c.entity&&(
      intersects(c.poReferences.map(family),o.poReferences.map(family))||
      !c.poReferences.length&&!o.poReferences.length&&!placeholder(c.jobNo)&&norm(c.jobNo)===norm(o.jobNo))))why(c).push('Overlapping Customer PO totals, revisions or allocations.');
  }
  for(const s of suppliers){
    const candidates=customers.filter(c=>active(c)&&potential(c,s));
    s.provisionalCandidates=candidates.map(c=>({id:c.id}));
    if(!active(s))continue;
    if(placeholder(s.supplierPo))why(s).push('Supplier PO identity is missing.');
    if(suppliers.some(o=>o.id!==s.id&&active(o)&&o.entity===s.entity&&family(o.supplierPo)===family(s.supplierPo)))why(s).push('Duplicate or revised Supplier PO family requires resolution.');
    if(s.poReferences.length>1)why(s).push('Combined Supplier PO references require allocation review.');
    if(candidates.length!==1)why(s).push(candidates.length?'Ambiguous match: multiple Customer PO records.':'No matching Customer PO, job or quotation reference.');
    if(candidates.length===1){
      const c=candidates[0],basis=[],referenceReasonStart=why(s).length;
      for(const [label,a,b]of [['Customer PO',c.poReferences,s.poReferences],['Job No.',placeholder(c.jobNo)?[]:[norm(c.jobNo)],placeholder(s.jobNo)?[]:[norm(s.jobNo)]],['Quotation',placeholder(c.quoteNo)?[]:[norm(c.quoteNo)],placeholder(s.quoteNo)?[]:[norm(s.quoteNo)]]]){
        if(a.length&&b.length){if(intersects(a,b))basis.push(label);else why(s).push(label+' references conflict.');}
      }
      if(!placeholder(c.customer)&&!placeholder(s.customer)&&norm(c.customer)!==norm(s.customer))why(s).push('Customer names conflict.');
      const links=s.review?.valid&&s.review.decision==='verified'?s.review.details.links:[];
      if(links?.length&&links.some(l=>l.customerId!==c.id||l.customerSourceTag!==c.sourceTag||l.customerReferenceTag!==referenceTag(c)))why(s).push('Automatic match conflicts with the reviewed allocation or its source binding.');
      if(why(s).length===referenceReasonStart)matches.get(c.id).push({supplierId:s.id,supplierPo:s.supplierPo,amountMinor:amounts.get('supplier|'+s.id),basis});
    }
    // Even an ambiguous or financially unresolved potential cost blocks its
    // related sales group; it must never disappear and inflate profit.
    for(const c of candidates)if(why(s).length)why(c).push('Supplier PO '+(s.supplierPo||s.id)+': '+why(s).join(' '));
  }
  const matchedGroups=[];
  for(const c of customers){
    const costs=matches.get(c.id);
    if(!costs.length)why(c).push('No reliably matched supplier costs; missing costs are unavailable, never zero.');
    const totalCost=costs.reduce((n,s)=>n+BigInt(s.amountMinor??0),0n);
    if(totalCost>BigInt(Number.MAX_SAFE_INTEGER))why(c).push('Combined costs exceed the safe reporting limit.');
    const eligible=!why(c).length&&costs.every(s=>s.amountMinor!=null);
    const salesMinor=eligible?amounts.get('customer|'+c.id):null;
    const costMinor=eligible?safe(totalCost):null;
    if(costs.length)matchedGroups.push({customerId:c.id,entity:c.entity,customer:c.customer,customerPo:c.customerPo,jobNo:c.jobNo,quoteNo:c.quoteNo,
      eligible,salesMinor,costMinor,marginMinor:eligible?salesMinor-costMinor:null,marginPercent:eligible?percentage(salesMinor-costMinor,salesMinor):null,supplierCosts:costs,reasons:why(c)});
  }
  const comparison=matchedGroups.filter(g=>g.eligible);
  if(['salesMinor','costMinor'].some(key=>comparison.reduce((n,g)=>n+BigInt(g[key]),0n)>BigInt(Number.MAX_SAFE_INTEGER))){
    for(const g of comparison){why(customers.find(c=>c.id===g.customerId)).push('Aggregate values exceed the safe reporting limit.');Object.assign(g,{eligible:false,salesMinor:null,costMinor:null,marginMinor:null,marginPercent:null});}
    comparison.length=0;
  }
  const included=new Set(comparison.flatMap(g=>[g.customerId,...g.supplierCosts.map(s=>s.supplierId)]));
  const decorate=r=>({...r,financialChecks:checks.get(r.type+'|'+r.id),reasons:[...new Set(why(r))],eligible:included.has(r.id),candidates:r.type==='supplier'?r.provisionalCandidates:undefined});
  const customerRecords=customers.map(decorate),supplierRecords=suppliers.map(r=>{if(!why(r).length&&!included.has(r.id))why(r).push('Related Customer PO group is unresolved.');return decorate(r);});
  const salesMinor=comparison.length?safe(comparison.reduce((n,g)=>n+BigInt(g.salesMinor),0n)):null;
  const costMinor=comparison.length?safe(comparison.reduce((n,g)=>n+BigInt(g.costMinor),0n)):null;
  for(const group of matchedGroups){
    const records=[customerRecords.find(r=>r.id===group.customerId),...supplierRecords.filter(r=>active(r)&&r.candidates.some(c=>c.id===group.customerId))];
    group.financialChecks=Object.entries(provisionalRequirements).map(([key,requirement])=>{
      const unresolved=records.filter(r=>r.financialChecks.some(c=>c.key===key&&!c.resolved));
      return {key,...requirement,resolved:unresolved.length===0,customerRecords:unresolved.filter(r=>r.type==='customer').length,supplierRecords:unresolved.filter(r=>r.type==='supplier').length};
    });
  }
  return {label:estimated?'Estimated Margin · Provisional':'Provisional Margin',comparison,matchedGroups,customerRecords,supplierRecords,
    summary:{salesMinor,costMinor,marginMinor:salesMinor==null?null:salesMinor-costMinor,marginPercent:salesMinor==null?null:percentage(salesMinor-costMinor,salesMinor)},
    counts:{customers:customers.length,suppliers:suppliers.length,reliablyMatchedGroups:matchedGroups.length,eligibleGroups:comparison.length}};
}
module.exports.evaluateProvisional=evaluateProvisional;

module.exports.evaluateEstimated=(customers,suppliers)=>evaluateProvisional(customers,suppliers,{estimated:true});
