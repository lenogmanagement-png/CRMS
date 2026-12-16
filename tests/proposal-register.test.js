'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),express=require('express');
const Database=require('better-sqlite3'),register=require('../proposal-register');
const html=fs.readFileSync(require.resolve('../public/index.html'),'utf8');
const list='lenog_crm_proposals',counter='lenog_crm_pro_ctr';
function database(t){
  const db=new Database(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  return db;
}
test('proposal reset leaves changed drafts intact',t=>{
  const db=database(t),put=db.prepare('INSERT INTO kv_store VALUES(?,?,?)');
  const drafts=JSON.stringify([{ref:'PRO-2026-052',name:'Changed'},{ref:'PRO-2026-053'}]);
  put.run(list,drafts,'before');put.run(counter,'53','before');
  assert.equal(register.resetApprovedDrafts(db),false);
  assert.equal(db.prepare('SELECT value FROM kv_store WHERE key=?').get(list).value,drafts);
  assert.equal(db.prepare('SELECT value FROM kv_store WHERE key=?').get(counter).value,'53');
});
// Exercise the page's own handlers against an isolated store, including the rendered list.
test('proposal form registers only once per valid save and rejects stale writes',async t=>{
  const db=database(t),app=express();app.use(express.json());
  require('../admin')(app,db);register.install(app,db);
  const email='editor@example.test';
  db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(email,'Editor',JSON.stringify({proposals:{view:true,edit:true}}),1,'x','x');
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
    const ctx={window:{__LENOG_SYNC__:{ok:true},__LENOG_USER__:{email},cacheSavedProposals(){},lenogToast:x=>errors.push(x)},
      localStorage:{getItem:read},fetch:(path,opts)=>fetch(base+path,opts),document:{getElementById:el,querySelector:el,querySelectorAll:()=>[]},
      setTimeout(){},CLIENTS:[],OPPS:[],VISITS:[],curEntity:{proposals:'all'},curModule:'proposals',RENDERERS:{},TITLES:{},updateTopbar(){},
      efiltHTML:()=>'',pill:()=>'',sb:()=>'',rm:()=>'',el,errors};
    vm.runInNewContext(section('const LS_PROS=', 'let TENDERS=')+section('let curProRef=null','function renderReports(')+section('function nav(v){','function setTopEntity('),ctx);
    return ctx;
  }
  const a=tab(),stale=tab();
  a.openAddProposal();a.el('pe-name').value='Abandoned';a.cancelProposalEdit();
  assert.equal(a.el('pro-drawer').classList.contains('open'),false);
  a.openAddProposal();a.closeProposalDetail();a.openAddProposal();a.nav('dashboard');
  assert.equal(a.el('pro-drawer').classList.contains('open'),false);
  a.openAddProposal();await a.saveProposalEdit();assert.ok(a.el('pe-name').classList.contains('error'));
  a.el('pe-name').value='First';a.el('pe-st').value='Submitted';await a.saveProposalEdit();
  assert.ok(a.el('pe-sub-warn').classList.contains('show'));assert.equal(read(list),undefined);assert.equal(read(counter),undefined);
  a.el('pe-apr').value='Approved';await Promise.all([a.saveProposalEdit(),a.saveProposalEdit()]);
  assert.deepEqual(a.errors,[]);assert.equal(read(counter),'1');assert.match(a.el('pro-tbody').innerHTML,/PRO-\d{4}-001/);
  stale.openAddProposal();stale.el('pe-name').value='Stale';await stale.saveProposalEdit();assert.match(stale.errors[0],/Refresh/);
  assert.equal(JSON.parse(read(list))[0].name,'First');
  const b=tab();b.openAddProposal();b.el('pe-name').value='Second';await b.saveProposalEdit();
  assert.match(b.el('pd-ref').textContent,/PRO-\d{4}-002/);assert.equal(b.el('pro-summary').textContent,'2 proposals');
  b.openProposalEdit();b.el('pe-name').value='Discard';b.cancelProposalEdit();assert.equal(JSON.parse(read(list))[1].name,'Second');
  b.openProposalEdit();b.el('pe-name').value='Updated';await b.saveProposalEdit();
  assert.deepEqual(JSON.parse(read(list)).map(p=>p.name),['First','Updated']);assert.equal(read(counter),'2');
});
