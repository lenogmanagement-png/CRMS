'use strict';
const trading=require('./public/trading-performance-model');
module.exports=function createTradingAnalytics(db){
  const marginSource=require('./trading-po-margin-source')(db);
  function records(){
    const row=db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get();
    if(!row)throw Error('Trading Performance source is unavailable.');
    const data=JSON.parse(row.value);if(!Array.isArray(data))throw Error('Trading Performance source is unavailable.');return data;
  }
  function analyze(filters={}){
    const rows=trading.filterTradingRecords(records(),filters),margin=trading.scopeMargin(marginSource.state(),filters);
    const kpis=trading.tradingKpis(rows);
    return {records:rows,kpis,customers:trading.computeClients(rows),margin,reconciliation:trading.reconcileTrading(rows,margin)};
  }
  return {records,analyze,margin:()=>marginSource.state()};
};
