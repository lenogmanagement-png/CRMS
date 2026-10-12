'use strict';

// Read-only source inspection. No matching key or amount scope is inferred.
module.exports=function installTradingPOMargin(app,db,admin){
  app.get('/api/trading-po-margin',admin.requirePerm('tenders','view'),(req,res)=>{
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
    const customerAvailable=tables.includes('customer_po_records');
    const supplierTables=tables.filter(name=>/supplier/i.test(name)&&/po|purchase/i.test(name));
    const storeExists=tables.includes('kv_store');
    const supplierKeys=storeExists?db.prepare("SELECT key FROM kv_store WHERE lower(key) LIKE '%supplier%'").all().map(r=>r.key):[];
    const records=customerAvailable?db.prepare(`SELECT id,entity,customer_po,job_no,quote_no,
      data_json,proposed_value_minor,currency,amount_status,amount_scope
      FROM customer_po_records ORDER BY entity,customer_po,id`).all().map(r=>({
        id:r.id,entity:r.entity,customerPo:r.customer_po,jobNo:r.job_no||'',quoteNo:r.quote_no||'',
        customer:JSON.parse(r.data_json).client||'',proposedValueMinor:r.proposed_value_minor,
        currency:r.currency,amountStatus:r.amount_status,amountScope:r.amount_scope,
        reasons:[
          supplierTables.length||supplierKeys.length?'Supplier PO columns and matching references are not configured.':'Supplier PO masterlist is not available.',
          ...(r.amount_status!=='confirmed'?['Customer PO value is unconfirmed.']:[]),
          ...(r.amount_scope==='unconfirmed'?['PO total versus quote allocation is unconfirmed.']:[]),
          ...(!r.job_no?['No Job No. is supplied.']:[])
        ]
      })):[];
    res.json({
      calculationReady:false,
      sources:{customer:customerAvailable?'available':'missing',supplier:supplierTables.length||supplierKeys.length?'mapping_required':'missing'},
      requirements:[
        'Confirm Supplier PO storage and the purchasing-cost column.',
        'Confirm the common entity/job matching reference.',
        'Confirm whether repeated Customer PO amounts are PO totals or separate allocations.'
      ],
      summary:{salesMinor:null,costMinor:null,marginMinor:null,marginPercent:null},
      comparison:[],excludedCustomerRecords:records
    });
  });
};
