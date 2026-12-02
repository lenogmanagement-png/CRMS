'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../public/sourcing-quotation-model');
const service=require('../sourcing-quotation');
const fs=require('node:fs'),path=require('node:path');
const row=(quotation_no,status,extra={})=>({quotation_no,status,customer:'Customer',pic:'PIC',created_date:'2026-11-01',completed_date:'2026-11-16',due_date:'2026-11-20',...extra});
test('comparison counts unique completed quotations and separates missing and pending submissions',()=>{
 const sourcing=[row(' Q1 ','Completed'),row('q1','Completed'),row('Q2','Completed'),row('Q3','Completed'),row('Q4','Not Completed'),row('Q5','Completed')];
 const submission=[row('Q1','Submitted'),row('Q2','Not Submitted'),row('Q4','Not Submitted'),row('Q5','In Progress')];
 const result=m.comparison(sourcing,submission);
 assert.deepEqual([result.completed,result.submitted,result.notSubmitted,result.unmatched,result.other,result.rate],[4,1,1,1,1,25]);
 assert.equal(result.rows.find(r=>r.quotation_no==='Q3').comparison_status,'unmatched');
 assert.equal(m.comparison([],submission).rate,null);
});
test('comparison filters use sourcing cohort and explicitly selected date basis',()=>{
 const sourcing=[row('Q1','Completed'),row('Q2','Completed',{pic:'Other',completed_date:'2026-10-31'})];
 const submission=[row('Q1','Submitted',{pic:'Other'}),row('Q2','Not Submitted')];
 assert.equal(m.comparison(sourcing,submission,{pic:'PIC'}).submitted,1);
 assert.equal(m.comparison(sourcing,submission,{basis:'completed_date',month:'11'}).completed,1);
 assert.equal(m.comparison(sourcing,submission,{status:'Not Completed'}).completed,0);
 assert.equal(m.comparison(sourcing,submission,{search:'Q2'}).notSubmitted,1);
});
// The source workbooks live in the Replit workspace's attached_assets/ folder,
// which is not committed, so this check only runs where they exist.
const novemberFolder=path.join(__dirname,'../attached_assets');
const novemberWorkbooks=['Executive_Dashboard_RFx_Sourcing_All_2026-11-18_152158_1795073808088.xlsx','Executive_Dashboard_Total_RFx_Submission_2026-11-18_152205_1795073899666.xlsx'];
test('uploaded November reports reconcile to 70 completed, 68 submitted and 2 outstanding',{skip:novemberWorkbooks.some(name=>!fs.existsSync(path.join(novemberFolder,name)))&&'November RFx workbooks are not in attached_assets/'},async()=>{
 const folder=novemberFolder;
 const sourcing=await service.parse(fs.readFileSync(path.join(folder,'Executive_Dashboard_RFx_Sourcing_All_2026-11-18_152158_1795073808088.xlsx')),'sourcing');
 const submission=await service.parse(fs.readFileSync(path.join(folder,'Executive_Dashboard_Total_RFx_Submission_2026-11-18_152205_1795073899666.xlsx')),'submission');
 assert.deepEqual(sourcing.errors,[]);assert.deepEqual(submission.errors,[]);
 const result=m.comparison(sourcing.rows.map(r=>r.record),submission.rows.map(r=>r.record));
 assert.deepEqual([result.completed,result.submitted,result.notSubmitted,result.unmatched],[70,68,2,0]);
 assert.equal(result.rate.toFixed(1),'97.1');
 assert.deepEqual(result.rows.filter(r=>r.comparison_status==='not_submitted').map(r=>r.quotation_no).sort(),['QT-2611_3266','QT-2611_3280']);
});
