'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),m=require('../public/bapteec-inquiry-model');
const item=(extra={})=>({enquiry:'INQ-1',material:'0001',itemName:'Valve',itemPart:'Disc',model:'M-1',part:'P-1',cost:null,price:null,...extra});
test('derived pricing status preserves zero and distinguishes missing amounts from an unconfirmed basis',()=>{
 for(const confirmed of [false,true]){
  const finance={confirmed,basis:'line-total',currency:'MYR'};
  assert.equal(m.pricingStatus(item(),finance),'incomplete');
  assert.equal(m.pricingStatus(item({price:'0.00'}),finance),'pending-cost');
  assert.equal(m.pricingStatus(item({cost:'0.00'}),finance),'pending-price');
  assert.equal(m.pricingStatus(item({cost:'0.00',price:'0.00'}),finance),confirmed?'complete':'basis-unconfirmed');
  assert.equal(m.pricingStatus(item({cost:'12.25',price:'3.10'}),finance),confirmed?'complete':'basis-unconfirmed');
 }
 assert.equal(m.pricingStatus(item({cost:undefined,price:undefined})),'incomplete');
});
test('pricing insights agree with the existing pricing summary and expose counts without unconfirmed financial totals',()=>{
 const rows=[item(),item({enquiry:' inq-1 ',cost:'0.00'}),item({enquiry:'INQ-2',price:'1.00'}),item({enquiry:'INQ-2',cost:'0.00',price:'0.00'}),item({enquiry:'INQ-2',cost:'2.15',price:'3.20'})];
 const copy=structuredClone(rows),s=m.summarize(rows),view=m.insights(rows);
 assert.equal(view.pending,3);assert.equal(view.completion,40);assert.equal(s.priced,2);assert.equal(s.price,null);assert.equal(s.spread,null);
 assert.deepEqual(view.counts,{complete:0,'pending-cost':1,'pending-price':1,incomplete:1,'basis-unconfirmed':2});
 assert.deepEqual(view.inquiries,[{label:'INQ-2',count:3},{label:'INQ-1',count:2}]);
 assert.equal(m.insights(rows,{confirmed:true}).counts.complete,2);assert.equal(m.insights(rows,{confirmed:true}).counts['basis-unconfirmed'],0);
 assert.equal(m.insights([]).completion,null);assert.deepEqual(m.insights([]).inquiries,[]);assert.deepEqual(rows,copy);
});
test('search, exact field and status filters compose; blanks, attention sorting and updated sorting are reliable',()=>{
 const rows=[item({id:'priced',cost:'0.00',price:'0.00',updatedAt:'2026-11-01T00:00:00Z'}),item({id:'cost',enquiry:'INQ-2',material:'',price:'10.00',updatedAt:'2026-11-02T00:00:00Z'}),item({id:'price',enquiry:'INQ-10',cost:'10.00'}),item({id:'empty',enquiry:'INQ-3',material:'',itemName:'Pump'})];
 const copy=structuredClone(rows);
 assert.deepEqual(m.select(rows,{pricing:'priced'}).map(r=>r.id),['priced']);assert.equal(m.select(rows,{pricing:'pending'}).length,3);
 for(const confirmed of [false,true]){
  for(const state of m.pricingStatuses){const selected=m.select(rows,{pricing:state.id},{confirmed});assert.ok(selected.every(r=>m.pricingStatus(r,{confirmed})===state.id));}
 }
 assert.deepEqual(m.select(rows,{filters:{material:''}}).map(r=>r.id),['cost','empty']);
 assert.deepEqual(m.select(rows,{search:' valve ',filters:{material:''},pricing:'pending-cost'}).map(r=>r.id),['cost']);
 assert.deepEqual(m.select(rows,{sort:'enquiry'}).map(r=>r.enquiry),['INQ-1','INQ-2','INQ-3','INQ-10']);
 assert.deepEqual(m.select(rows,{sort:'attention'}).map(r=>r.id),['empty','cost','price','priced']);
 assert.equal(m.select(rows,{sort:'updated'})[0].id,'cost');assert.deepEqual(rows,copy);
});
