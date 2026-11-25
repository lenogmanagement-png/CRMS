'use strict';
const model=require('./public/customer-po-performance-model');
const supplierModel=require('./public/supplier-po-performance-model');
module.exports=function install(app,db,admin){
  // Analytics reads the existing Customer PO masterlist. No schema or data writes.
  app.get('/api/customer-po-performance',admin.requirePerm('customer_po_performance','view'),(req,res)=>{
    const available=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customer_po_records'").get();
    const rows=available?db.prepare('SELECT id,entity,customer_po,data_json,proposed_value_minor,currency FROM customer_po_records ORDER BY entity,customer_po,id').all():[];
    const result=model.records(rows),asOf=new Date().toISOString().slice(0,10);
    // Delivery comes from the Supplier PO listing (Customer PO -> Supplier PO) and
    // Supplier PO delivery tracking. Only status/date fields are exposed, never amounts.
    let deliveryAvailable=false,links=[],tracked=[];
    try{
      links=db.prepare('SELECT entity,data_json FROM supplier_po_records').all().map(r=>({entity:r.entity,data:JSON.parse(r.data_json)})).filter(r=>!r.data.archived).map(r=>({entity:r.entity,customerPo:r.data.customerPo,supplierPo:r.data.supplierPo}));
      const observations=db.prepare('SELECT * FROM po_monitoring_records').all().map(r=>({...r,data:JSON.parse(r.data_json)})).filter(r=>!r.data.archived);
      tracked=supplierModel.records(observations,asOf).records;deliveryAvailable=true;
    }catch{links=[];tracked=[];}
    res.set('Cache-Control','no-store').json({...result,records:model.delivery(result.records,links,tracked,asOf),asOf,deliveryAvailable,sourceAvailable:available});
  });
};
