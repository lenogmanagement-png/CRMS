'use strict';
const model=require('./public/customer-po-performance-model');
module.exports=function install(app,db,admin){
  // Analytics reads the existing Customer PO masterlist. No schema or data writes.
  app.get('/api/customer-po-performance',admin.requirePerm('customer_po_performance','view'),(req,res)=>{
    const available=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customer_po_records'").get();
    const rows=available?db.prepare('SELECT id,entity,customer_po,data_json,proposed_value_minor,currency FROM customer_po_records ORDER BY entity,customer_po,id').all():[];
    res.set('Cache-Control','no-store').json({...model.records(rows),sourceAvailable:available});
  });
};
