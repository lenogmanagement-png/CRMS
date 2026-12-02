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
      return {nextFollowUpDate:date(row.data.followUp?.nextFollowUpDate),followUpUpdatedAt:row.data.followUp?.updatedAt||null,managementNotes:row.data.managementNotes||[],revision:row.revision,actualDeliveryDate:actual,deliveryRemarks:p.deliveryRemarks||'',deliveredQuantity:p.deliveredQuantity??null,receivedItems:p.receivedItems||'',lateDelivery,lateDays,deliveryAudit:p.deliveryAudit||[],id:row.id,entity:row.entity,supplierPo:String(row.data.supplierPo),supplier:String(row.data.supplier||p.supplier||'Unspecified'),customer:String(row.data.customer||p.customer||'Unspecified'),pic:p.pic||'Unassigned',poDate:date(p.poDate),expectedDate:expected,deliveryState:state,
        expectedDateVerified:expectedVerified,overdue:complete||state==='Cancelled'?false:!expected||state==='Unknown'?null:(state==='Outstanding'||state==='Partially Delivered')&&expected<today,ambiguous:group.length>1,observations:group.length,
        reviewFlags:p.reviewFlags||[],needsReview:!!p.reviewFlags?.length,verified:p.verified===true,updatedAt:p.verifiedAt||null};
    })};
  }
  const poYear=row=>date(row.poDate)?.slice(0,4)||null;
  const years=rows=>[...new Set(rows.map(poYear).filter(Boolean))].sort((a,b)=>b.localeCompare(a));
  function filter(rows,f={}){return rows.filter(r=>(!f.year||f.year==='all'||poYear(r)===String(f.year))&&(!f.entity||f.entity==='all'||r.entity===f.entity)&&(!f.pic||r.pic===f.pic)&&(!f.supplier||r.supplier===f.supplier)&&(!f.customer||r.customer===f.customer)&&(!f.state||(f.state==='Overdue'?r.overdue===true:f.state==='Late Delivery'?r.lateDelivery===true:delivered(f.state)?delivered(r.deliveryState):r.deliveryState===f.state))&&(!f.from||r.poDate&&r.poDate>=f.from)&&(!f.to||r.poDate&&r.poDate<=f.to)&&(!f.search||norm([r.supplierPo,r.supplier,r.customer,r.pic,r.entity,r.deliveryState,r.overdue?'Overdue':'',...(r.reviewFlags||[]).map(f=>f.message)].join(' ')).includes(norm(f.search))));}
  function summarize(rows){return {total:rows.length,fully:rows.filter(r=>delivered(r.deliveryState)).length,outstanding:rows.filter(r=>r.deliveryState==='Outstanding').length,partial:rows.filter(r=>r.deliveryState==='Partially Delivered').length,overdue:rows.filter(r=>r.overdue===true).length,unknown:rows.filter(r=>r.deliveryState==='Unknown').length,cancelled:rows.filter(r=>r.deliveryState==='Cancelled').length,late:rows.filter(r=>r.lateDelivery===true).length};}
  function actionInfo(row,asOf){
    const today=date(asOf),expected=date(row.expectedDate),followUp=date(row.nextFollowUpDate);
    const open=!delivered(row.deliveryState)&&row.deliveryState!=='Cancelled';
    const knownOpen=['Outstanding','Partially Delivered'].includes(row.deliveryState)&&!row.ambiguous;
    const days=value=>today&&value?Math.round((Date.parse(value)-Date.parse(today))/864e5):null;
    const dueInDays=knownOpen?days(expected):null,followUpDays=open?days(followUp):null;
    const overdueDays=dueInDays!==null&&dueInDays<0?-dueInDays:null;
    const ageBucket=overdueDays===null?null:overdueDays<=7?'1-7':overdueDays<=14?'8-14':overdueDays<=30?'15-30':'31+';
    return {open,dueInDays,followUpDays,overdueDays,ageBucket};
  }
  // Outstanding POs split by expected date: within time frame (today or later),
  // past time frame (1-30 days late) and Critical (more than 30 days late).
  const outstandingBands=[['within','Outstanding within time frame'],['past','Outstanding past time frame'],['critical','Critical'],['undated','Outstanding – no expected date']];
  function outstandingBand(row,asOf){
    if(row.deliveryState!=='Outstanding')return null;
    const a=actionInfo(row,asOf);
    if(a.dueInDays===null)return 'undated';
    return a.dueInDays>=0?'within':a.overdueDays<=30?'past':'critical';
  }
  function outstandingSummary(rows,asOf){
    const counts={within:0,past:0,critical:0,undated:0};
    for(const row of rows){const band=outstandingBand(row,asOf);if(band)counts[band]++;}
    return counts;
  }
  function actionMatches(row,selection,asOf){
    if(!selection)return true;
    if(selection.startsWith('outstanding:'))return outstandingBand(row,asOf)===selection.slice(12);
    const a=actionInfo(row,asOf);
    if(selection.startsWith('age:'))return a.ageBucket===selection.slice(4);
    if(['upcoming:7','upcoming:14'].includes(selection)){
      const horizon=Number(selection.split(':')[1]);
      return a.dueInDays!==null&&a.dueInDays>=0&&a.dueInDays<=horizon;
    }
    return false;
  }
  function actionSummary(rows,asOf){
    const summary={ageing:{'1-7':0,'8-14':0,'15-30':0,'31+':0},upcoming7:0,upcoming14:0,unknownDates:0};
    for(const row of rows){
      const a=actionInfo(row,asOf);
      if(a.ageBucket)summary.ageing[a.ageBucket]++;
      if(a.open&&a.dueInDays===null)summary.unknownDates++;
      if(a.dueInDays!==null&&a.dueInDays>=0){
        if(a.dueInDays<=7)summary.upcoming7++;
        if(a.dueInDays<=14)summary.upcoming14++;
      }
    }
    return summary;
  }
  function followUpRows(rows,asOf){
    const priority=row=>{
      const a=actionInfo(row,asOf);
      if(a.followUpDays!==null&&a.followUpDays<=0)return [0,a.followUpDays];
      if(a.overdueDays!==null)return [1,-a.overdueDays];
      if(a.dueInDays!==null&&a.dueInDays<=7)return [2,a.dueInDays];
      if(a.dueInDays!==null&&a.dueInDays<=14)return [3,a.dueInDays];
      if(a.dueInDays===null)return [4,0];
      return [5,a.dueInDays];
    };
    return rows.filter(row=>actionInfo(row,asOf).open).slice().sort((a,b)=>{
      const pa=priority(a),pb=priority(b);
      return pa[0]-pb[0]||pa[1]-pb[1]||String(a.pic).localeCompare(String(b.pic))||String(a.supplierPo).localeCompare(String(b.supplierPo))||String(a.id).localeCompare(String(b.id));
    });
  }
  return {norm,key,date,records,years,filter,summarize,states,chartStates,delivered,actionInfo,actionMatches,actionSummary,followUpRows,outstandingBands,outstandingBand,outstandingSummary};
});
