'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),express=require('express');
const Database=require('better-sqlite3'),register=require('../opportunity-register');
const html=fs.readFileSync(require.resolve('../public/index.html'),'utf8');
const list='lenog_crm_opps',counter='lenog_crm_opps_ctr';
function database(t){
  const db=new Database(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  return db;
}
test('opportunity reset leaves changed records intact',t=>{
  const db=database(t),put=db.prepare('INSERT INTO kv_store VALUES(?,?,?)');
  const drafts=JSON.stringify([{id:'OPP-023',name:'Changed'},{id:'OPP-024'},{id:'OPP-026'}]);
  put.run(list,drafts,'before');put.run(counter,'26','before');
  assert.equal(register.resetApprovedOpportunities(db),false);
  assert.equal(db.prepare('SELECT value FROM kv_store WHERE key=?').get(list).value,drafts);
  assert.equal(db.prepare('SELECT value FROM kv_store WHERE key=?').get(counter).value,'26');
});
// Exercise the page's own handlers against an isolated store, including the rendered list.
test('opportunity form registers only once per valid save and rejects stale writes',async t=>{
  const db=database(t),app=express();app.use(express.json());
  require('../admin')(app,db);register.install(app,db);
  const email='editor@example.test';
  db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(email,'Editor',JSON.stringify({opportunities:{view:true,edit:true}}),1,'x','x');
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const read=key=>db.prepare('SELECT value FROM kv_store WHERE key=?').get(key)?.value;
  const section=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
  function tab(){
    const elements={},errors=[];
    function el(id){
      const classes=new Set();
      return elements[id]??={id,style:{set cssText(v){this.display=v.split(":")[1].split(";")[0]}},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle:(x,b)=>b?classes.add(x):classes.delete(x)}};
    }
    const ctx={window:{__LENOG_SYNC__:{ok:true},__LENOG_USER__:{email},cacheSavedOpportunities(){},lenogToast:x=>errors.push(x)},
      localStorage:{getItem:read},fetch:(path,opts)=>fetch(base+path,opts),document:{getElementById:el,querySelector:el,querySelectorAll:()=>[]},
      setTimeout(){},CLIENTS:[{name:'Example'}],curEntity:{opportunities:'all'},curModule:'dashboard',RENDERERS:{},TITLES:{},updateTopbar(){},
      renderDashboard(){ctx.count=vm.runInNewContext('OPPS.length',ctx)},confirm:()=>true,closeProposalDetail(){},closeLetter(){},closeTSR(){},closeMMR(){},pbar:()=>'',efiltHTML:()=>'',pill:()=>'',sb:()=>'',rm:()=>'',el,errors};
    vm.runInNewContext(section('const LS_OPPS=', 'const LS_PROS=')+section('let curOppId=null','let curProRef=null')+section('function nav(v){','function setTopEntity('),ctx);
    return ctx;
  }
  const a=tab(),stale=tab();
  assert.equal(html.match(/onclick="openAddOpp\(\)"/g).length,2);
  a.openAddOpp();assert.equal(a.curModule,'opportunities');
  a.el('oe-name').value='Abandoned';a.cancelOppEdit();
  assert.equal(a.el('opp-drawer').classList.contains('open'),false);
  a.openAddOpp();a.closeOppDetail();a.openAddOpp();a.nav('dashboard');
  assert.equal(a.el('opp-drawer').classList.contains('open'),false);
  a.openAddOpp();await a.saveOppEdit();assert.ok(a.el('oe-name').classList.contains('error'));
  a.el('oe-name').value='First';await a.saveOppEdit();assert.ok(a.el('oe-nxt-err').classList.contains('show'));
  a.el('oe-stage').value='Lost';await a.saveOppEdit();assert.ok(a.el('oe-loss-err').classList.contains('show'));
  assert.equal(read(list),undefined);assert.equal(read(counter),undefined);
  a.el('oe-stage').value='New';a.el('oe-nxt').value='Call';
  await Promise.all([a.saveOppEdit(),a.saveOppEdit()]);
  assert.deepEqual(a.errors,[]);assert.equal(read(counter),'1');assert.match(a.el('opp-tbody').innerHTML,/OPP-001/);assert.equal(a.count,1);
  stale.openAddOpp();stale.el('oe-name').value='Stale';stale.el('oe-nxt').value='Call';await stale.saveOppEdit();assert.match(stale.errors[0],/Refresh/);
  assert.equal(JSON.parse(read(list))[0].name,'First');
  const b=tab();b.nav('opportunities');b.openAddOpp();b.el('oe-name').value='Second';b.el('oe-client').value='Example';b.el('oe-eid').value='lsk';b.el('oe-nxt').value='Quote';await b.saveOppEdit();
  assert.match(b.el('od-hd-sub').textContent,/OPP-002/);assert.match(b.el('opp-summary').textContent,/2 open/);
  b.openOppEdit();b.el('oe-name').value='Discard';b.cancelOppEdit();assert.equal(JSON.parse(read(list))[1].name,'Second');
  b.openOppEdit();b.el('oe-name').value='Updated';await b.saveOppEdit();
  assert.deepEqual(JSON.parse(read(list)).map(o=>o.name),['First','Updated']);assert.equal(read(counter),'2');
  await b.deleteOpp();assert.equal(b.count,1);assert.equal(read(counter),'2');
  const r=await fetch(base+'/api/store/'+counter,{method:'PUT',headers:{'X-User-Email':email,'Content-Type':'application/json'},body:JSON.stringify({value:'26'})});
  assert.equal(r.status,409);assert.equal(read(counter),'2');
});
