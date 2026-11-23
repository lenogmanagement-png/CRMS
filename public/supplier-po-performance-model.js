(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SupplierPOPerformance=factory();})(globalThis,function(){
  'use strict';
  const states=['Fully Delivered','Outstanding','Partially Delivered','Unknown','Cancelled','Delivered'];
  const chartStates=['Delivered','Outstanding','Partially Delivered','Unknown','Cancelled'];
  const delivered=s=>s==='Delivered'||s==='Fully Delivered';
  const norm=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
  const key=(entity,po)=>JSON.stringify([entity,norm(po)]);
  function date(value,format='ISO',date1904=false){
    if(value==null||String(value).trim()==='')return null;
    if(typeof value==='number'){
      if(!Number.isInteger(value)||value<1||(!date1904&&value===60))return null;
      const d=new Date(Date.UTC(1899,11,30)+(value+(date1904?1462:value<60?1:0))*864e5);
      return Number.isFinite(d.getTime())&&d.getUTCFullYear()>=1900&&d.getUTCFullYear()<=9999?d.toISOString().slice(0,10):null;
    }
    let s=String(value).trim(),m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/),y,mo,d;
    if(m)[,y,mo,d]=m;else{
      m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!m||!['DMY','MDY'].includes(format))return null;
      y=m[3];mo=m[format==='DMY'?2:1];d=m[format==='DMY'?1:2];
    }
    const dt=new Date(Date.UTC(+y,+mo-1,+d));return +y>=1900&&+y<=9999&&dt.getUTCFullYear()===+y&&dt.getUTCMonth()+1===+mo&&dt.getUTCDate()===+d?dt.toISOString().slice(0,10):null;
  }
  function records(observations,today=new Date().toISOString().slice(0,10)){
    const groups=new Map();let missing=0;
    for(const row of observations){if(!norm(row.data.supplierPo)){missing++;continue;}const k=key(row.entity,row.data.supplierPo);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(row);}
    return {missing,records:[...groups.values()].map(group=>{
      const row=group[0],p=group.length===1?row.data.monitoring||{}:{},state=states.includes(p.deliveryState)?p.deliveryState:'Unknown';
      const expected=date(p.expectedDate),expectedVerified=!!expected&&p.verified===true&&p.expectedDateVerified!==false&&!p.dateReviewRequired;
      const actual=date(p.actualDeliveryDate),complete=delivered(state);
      const lateDelivery=complete&&actual&&expected?actual>expected:null;
      const lateDays=lateDelivery?Math.round((Date.parse(actual)-Date.parse(expected))/864e5):0;
      return {managementNotes:row.data.managementNotes||[],revision:row.revision,actualDeliveryDate:actual,deliveryRemarks:p.deliveryRemarks||'',deliveredQuantity:p.deliveredQuantity??null,receivedItems:p.receivedItems||'',lateDelivery,lateDays,deliveryAudit:p.deliveryAudit||[],id:row.id,entity:row.entity,supplierPo:String(row.data.supplierPo),supplier:String(row.data.supplier||p.supplier||'Unspecified'),customer:String(row.data.customer||p.customer||'Unspecified'),pic:p.pic||'Unassigned',poDate:date(p.poDate),expectedDate:expected,deliveryState:state,
        expectedDateVerified:expectedVerified,overdue:complete||state==='Cancelled'?false:!expected||state==='Unknown'?null:(state==='Outstanding'||state==='Partially Delivered')&&expected<today,ambiguous:group.length>1,observations:group.length,
        reviewFlags:p.reviewFlags||[],needsReview:!!p.reviewFlags?.length,verified:p.verified===true,updatedAt:p.verifiedAt||null};
    })};
  }
  const poYear=row=>date(row.poDate)?.slice(0,4)||null;
  const years=rows=>[...new Set(rows.map(poYear).filter(Boolean))].sort((a,b)=>b.localeCompare(a));
  function filter(rows,f={}){return rows.filter(r=>(!f.year||f.year==='all'||poYear(r)===String(f.year))&&(!f.entity||f.entity==='all'||r.entity===f.entity)&&(!f.pic||r.pic===f.pic)&&(!f.supplier||r.supplier===f.supplier)&&(!f.customer||r.customer===f.customer)&&(!f.state||(f.state==='Overdue'?r.overdue===true:f.state==='Late Delivery'?r.lateDelivery===true:delivered(f.state)?delivered(r.deliveryState):r.deliveryState===f.state))&&(!f.from||r.poDate&&r.poDate>=f.from)&&(!f.to||r.poDate&&r.poDate<=f.to)&&(!f.search||norm([r.supplierPo,r.supplier,r.customer,r.pic,r.entity,r.deliveryState,r.overdue?'Overdue':'',...(r.reviewFlags||[]).map(f=>f.message)].join(' ')).includes(norm(f.search))));}
  function summarize(rows){return {total:rows.length,fully:rows.filter(r=>delivered(r.deliveryState)).length,outstanding:rows.filter(r=>r.deliveryState==='Outstanding').length,partial:rows.filter(r=>r.deliveryState==='Partially Delivered').length,overdue:rows.filter(r=>r.overdue===true).length,unknown:rows.filter(r=>r.deliveryState==='Unknown').length,cancelled:rows.filter(r=>r.deliveryState==='Cancelled').length,late:rows.filter(r=>r.lateDelivery===true).length};}
  return {norm,key,date,records,years,filter,summarize,states,chartStates,delivered};
});
