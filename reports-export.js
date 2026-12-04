'use strict';
const labels={value:'Total trading value (RM)',count:'No. of POs (won quote records)',grossMargin:'Gross margin (RM)',marginPct:'Margin %'};
const sections=[['highlights','Key Highlights'],['concerns','Issues / Concerns'],['opportunities','Opportunities'],['actions','Action Items']];
const entity=e=>e==='all'?'All Entities':e.toUpperCase();
const safeCell=v=>typeof v==='string'&&/^[\s]*[=+@\-\t\r]/.test(v)?"'"+v:v;
const display=v=>v==null?'Unavailable':typeof v==='number'?v.toLocaleString('en-MY',{maximumFractionDigits:2}):String(v);
function tables(r){if(r.snapshot.schemaVersion>=3)return multiTables(r);const s=r.snapshot;return [
 ['Report Summary',[
 ['LENOG Commercial Performance Report'],['Report ID',r.id||'Unsaved preview'],['Analytics Source','Trading Performance'],['Report Type',(s.period.type==='monthly'?'Monthly':s.period.type==='weekly'?'Weekly':'Biweekly')+' Report'],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Created by',r.createdByName||''],['Generated date',r.createdAt],['Finalized by',r.finalizedBy||''],['Finalized date',r.finalizedAt||''],['Last synced',r.syncedAt],['Executive Summary',s.summary],[],['KPI','Value'],['Total trading value (RM)',s.kpis.value],['No. of POs (won quote records)',s.kpis.count],['Average PO Value (RM)',s.kpis.average],[s.schemaVersion>=2?'Estimated Gross Margin (Provisional, RM)':'Gross margin (RM)',s.kpis.grossMargin],[s.schemaVersion>=2?'Estimated Margin % (Provisional)':'Margin %',s.kpis.marginPct],[],...s.notes.map(n=>['Data note',n])]],
 ['Entity Performance',[['Entity','PO Value (RM)','No. of POs (won quote records)','Gross Margin (RM)','Margin %','Contribution %'],...s.entities.map(e=>[entity(e.entity),e.value,e.count,e.grossMargin,e.marginPct,e.contribution]),['Total',s.kpis.value,s.kpis.count,s.kpis.grossMargin,s.kpis.marginPct,s.kpis.value?100:0]]],
 ['Period Comparison',[['Current Period',s.period.label],['Previous Period',s.previousPeriod.label],[],['Metric','Current Period','Previous Period','Variance','Variance %'],...s.comparison.map(c=>[labels[c.metric],c.current,c.previous,c.variance,c.variancePct])]],
 ['Trading Trend',[['Period','PO Value (RM)','No. of POs (won quote records)'],...s.trend.map(t=>[t.period.label,t.value,t.count])]],
 ['Top Customers',[['No.','Customer','PO Value (RM)','No. of POs (won quote records)','Contribution %'],...s.customers.map(c=>[c.rank,c.customer,c.value,c.count,c.contribution])]],
 ['Management Remarks',[['Category','Remarks'],...sections.map(([key,label])=>[label,r.remarks[key]||''])]]];}
module.exports=async function exportReport(r,format,res,options={}){
 if(!['pdf','xlsx'].includes(format))throw Error('Unsupported export format');
 if(r.snapshot.schemaVersion>=3)return exportMulti(r,format,res,options);
 const filename=`LENOG_${r.snapshot.period.type}_${r.snapshot.period.start}_${r.id||'preview'}.${format}`;
 res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
 if(format==='xlsx'){
   const ExcelJS=require('exceljs'),wb=new ExcelJS.Workbook();wb.creator='LENOG CRM';
   for(const [name,rows]of tables(r)){const ws=wb.addWorksheet(name.slice(0,31));for(const row of rows)ws.addRow(row.map(v=>safeCell(v==null?'Unavailable':v)));ws.columns.forEach((c,i)=>{c.width=name==='Management Remarks'&&i===1?100:i===0?32:25;});ws.eachRow((row,i)=>{row.alignment={vertical:'top',wrapText:true};if(i===1){row.font={bold:true,color:{argb:'FFFFFFFF'}};row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF03715A'}};}row.eachCell(c=>{if(typeof c.value==='number')c.numFmt='#,##0.00;[Red]-#,##0.00';});});ws.views=[{state:'frozen',ySplit:1}];}
   const buffer=await wb.xlsx.writeBuffer();res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(buffer));return;
 }
 const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'LENOG Commercial Performance Report',Author:'LENOG CRM'}}),chunks=[];
 const ready=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',resolve);doc.on('error',reject);});
 const width=511;
 function space(h){if(doc.y+h>780)doc.addPage();}
 function heading(text){space(55);doc.moveDown(.8).fillColor('#03715A').font('Helvetica-Bold').fontSize(15).text(text,42,doc.y).moveDown(.4);}
 function text(t){doc.fillColor('#263e37').font('Helvetica').fontSize(10).text(t,42,doc.y,{width,lineGap:3});}
 function table(rows){
  const cols=rows[0].length,widths=cols===2?[150,361]:Array(cols).fill(width/cols);
  rows.forEach((row,i)=>{const strings=row.map(display);let height=Math.max(24,...strings.map((s,j)=>doc.font('Helvetica').fontSize(8).heightOfString(s,{width:widths[j]-10})+12));space(height);const y=doc.y;let x=42;doc.rect(42,y,width,height).fill(i===0?'#e6f5f1':i%2?'#f7faf9':'#ffffff');strings.forEach((s,j)=>{doc.fillColor('#263e37').font(i===0?'Helvetica-Bold':'Helvetica').fontSize(8).text(s,x+5,y+6,{width:widths[j]-10});x+=widths[j];});doc.y=y+height;});
 }
 doc.fillColor('#03715A').font('Helvetica-Bold').fontSize(24).text('LENOG');doc.fontSize(19).text('Commercial Performance Report');text('Trading Performance');
 const s=r.snapshot;table([['Report Type',(s.period.type==='monthly'?'Monthly':s.period.type==='weekly'?'Weekly':'Biweekly')+' Report'],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Report ID',r.id||'Unsaved preview'],['Generated date',r.createdAt],['Finalized date',r.finalizedAt||'—'],['Last synced',r.syncedAt]]);
 heading('Executive Summary');text(s.summary);
 heading('KPI Summary');table([['KPI','Value'],['Total trading value (RM)',s.kpis.value],['No. of POs (won quote records)',s.kpis.count],['Average PO Value (RM)',s.kpis.average],[s.schemaVersion>=2?'Estimated Gross Margin (Provisional, RM)':'Gross margin (RM)',s.kpis.grossMargin],[s.schemaVersion>=2?'Estimated Margin % (Provisional)':'Margin %',s.kpis.marginPct]]);
 const all=tables(r);heading('Entity Performance');table(all[1][1]);heading('Period Comparison');text(`Current: ${s.period.label} | Previous: ${s.previousPeriod.label}`);table(all[2][1].slice(3));
 heading('Trading Trend');space(160);const top=doc.y,max=Math.max(1,...s.trend.map(t=>t.value)),bw=width/6;
 s.trend.forEach((t,i)=>{const h=t.value/max*95,x=42+i*bw;doc.rect(x+16,top+100-h,bw-28,h||.5).fill('#03B08C');doc.fillColor('#263e37').font('Helvetica').fontSize(7).text(display(t.value),x,top+103,{width:bw,align:'center'}).text(t.period.label,x,top+116,{width:bw,align:'center'});});doc.y=top+150;
 heading('Top Customers by PO Value');table(all[4][1]);if(!s.customers.length)text('No won deals in this reporting period.');
 heading('Management Remarks');for(const [key,label]of sections){space(40);doc.font('Helvetica-Bold').fontSize(11).fillColor('#03715A').text(label);text(r.remarks[key]||'—');doc.moveDown(.5);}
 heading('Data Notes');for(const note of s.notes){text(note);doc.moveDown(.4);}
 const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.page.margins.bottom=0;doc.fontSize(8).fillColor('#6b817a').text(`LENOG Group | ${r.status} | ${i+1} / ${pages.count}`,42,805,{lineBreak:false});}
 doc.end();await ready;res.type('application/pdf').send(Buffer.concat(chunks));
};
module.exports.tables=tables;

// CEO/CCO answers, follow-ups, new customers and per-person workload.
function executiveRows(e){
 if(!e)return [];const rows=[[],['Executive answers'],['Question','Verdict','Answer','Detail']];
 for(const [key,q]of [['sales','Is sales improving?'],['newCustomers','Are we winning new customers?'],['workload','Do we have enough people for the workload?']])if(e[key])rows.push([q,e[key].label,e[key].headline,e[key].detail]);
 if(e.tender)rows.push(['Tenders','',e.tender.text,'']);
 if(e.sales)rows.push([],['Sales trend'],['Period','Sales (RM)'],...e.sales.spark.map(t=>[t.label,t.value]),['6-period average (before this period)',e.sales.average]);
 if(e.newCustomers)rows.push([],['New customers (first-ever win)'],['Customer','Company','First won','Sales (RM)','Won quotes'],...e.newCustomers.customers.map(c=>[c.name,c.entities,c.firstWon,c.value,c.count]),[],['First-time quote requests'],['Customer','RFx'],...e.newCustomers.rfxCustomers.map(c=>[c.name,c.count]));
 if(e.workload)rows.push([],['Workload by person'],['Person','RFx','Share %','Submitted','Past due','Last period RFx','Last period past due','Flags'],...e.workload.persons.map(p=>[p.name,p.total,p.share,p.submitted,p.overdue,p.previousTotal,p.previousOverdue,p.flags.join('; ')]));
 rows.push([],['Decisions and follow-ups'],...e.followUps.map(f=>['Follow-up',f]),[],['Definitions'],...e.notes.map(n=>['Note',n]));
 return rows;
}
function multiTables(r){
 const s=r.snapshot;
 return [['Report Summary',[
  [s.title||'LENOG Commercial Performance Report'],['Report ID',r.id||'Unsaved preview'],['Sections',s.selectedSections.map(key=>s.sections[key].sourceLabel).join(', ')],['Report Type',s.period.type],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Created by',r.createdByName||r.createdBy||''],['Generated date',r.createdAt],['Finalized by',r.finalizedBy||''],['Finalized date',r.finalizedAt||''],['Last synced',r.syncedAt],['Executive Summary',s.summary],...(s.highlights||[]).map(h=>['Executive Highlight',h]),[],['Analytics Section','Executive KPI','Value'],...(s.executiveCards||[]).map(c=>[c.sourceLabel,c.label,c.value]),...executiveRows(s.executive)]],
  ...s.selectedSections.map(key=>{const data=s.sections[key];return [data.sourceLabel,[
   [data.sourceLabel],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],...(data.asOf?[[data.asOfTimezone?'Status assessed as of (Malaysia)':'Status assessed as of (UTC)',data.asOf]]:[]),...(data.empty?[[data.message]]:[]),[],['KPI','Value'],...(data.empty?[]:data.kpiCards.map(c=>[c.label,c.value])),
   ...(data.empty?[]:data.tables).flatMap(t=>[[],[t.title],...(t.title==='Period Comparison'?[['Current Period',s.period.label],['Previous Period',data.previousPeriod.label]]:[]),t.headers,...t.rows]),
   ...(data.empty?[]:data.charts).flatMap(c=>[[],[c.title],['Category',...c.datasets.map(d=>d.label)],...c.labels.map((label,i)=>[label,...c.datasets.map(d=>d.values[i])])]),[],...data.notes.map(n=>['Data note',n])]];}),
  ['Management Remarks',[['Category','Remarks'],...sections.map(([key,label])=>[label,r.remarks[key]||''])]]];
}
async function exportMulti(r,format,res,options={}){
 const s=r.snapshot,filename=`LENOG_${s.period.type}_${s.period.start}_${r.id||'preview'}.${format}`;
 res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
 if(format==='xlsx'){
  const ExcelJS=require('exceljs'),wb=new ExcelJS.Workbook();wb.creator='LENOG CRM';
  for(const [name,rows]of multiTables(r)){
   const ws=wb.addWorksheet(name.slice(0,31));for(const row of rows)ws.addRow(row.map(v=>safeCell(v==null?'Unavailable':v)));
   ws.columns.forEach((column,i)=>{column.width=i===0?38:name==='Management Remarks'||name==='Report Summary'?100:24;});
   ws.eachRow((row,i)=>{row.alignment={vertical:'top',wrapText:true};if(i===1||row.actualCellCount===1){row.font={bold:true,color:{argb:'FFFFFFFF'}};row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF03715A'}};}row.eachCell(cell=>{if(typeof cell.value==='number')cell.numFmt='#,##0.##;[Red]-#,##0.##';});});
   ws.views=[{state:'frozen',ySplit:1}];ws.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  }
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(await wb.xlsx.writeBuffer()));return;
 }
 return require('./reports-executive-pdf')(r,res,options);
}
