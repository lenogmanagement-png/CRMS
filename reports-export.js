'use strict';
const labels={value:'Total trading value (RM)',count:'No. of POs (won quote records)',grossMargin:'Gross margin (RM)',marginPct:'Margin %'};
const sections=[['highlights','Key Highlights'],['concerns','Issues / Concerns'],['opportunities','Opportunities'],['actions','Action Items']];
const entity=e=>e==='all'?'All Entities':e.toUpperCase();
const safeCell=v=>typeof v==='string'&&/^[\s]*[=+@\-\t\r]/.test(v)?"'"+v:v;
const display=v=>v==null?'Unavailable':typeof v==='number'?v.toLocaleString('en-MY',{maximumFractionDigits:2}):String(v);
function tables(r){if(r.snapshot.schemaVersion>=3)return multiTables(r);const s=r.snapshot;return [
 ['Report Summary',[
 ['LENOG Commercial Performance Report'],['Report ID',r.id||'Unsaved preview'],['Analytics Source','Trading Performance'],['Report Type',s.period.type==='monthly'?'Monthly Report':'Biweekly Report'],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Created by',r.createdByName||''],['Generated date',r.createdAt],['Finalized by',r.finalizedBy||''],['Finalized date',r.finalizedAt||''],['Last synced',r.syncedAt],['Executive Summary',s.summary],[],['KPI','Value'],['Total trading value (RM)',s.kpis.value],['No. of POs (won quote records)',s.kpis.count],['Average PO Value (RM)',s.kpis.average],[s.schemaVersion>=2?'Estimated Gross Margin (Provisional, RM)':'Gross margin (RM)',s.kpis.grossMargin],[s.schemaVersion>=2?'Estimated Margin % (Provisional)':'Margin %',s.kpis.marginPct],[],...s.notes.map(n=>['Data note',n])]],
 ['Entity Performance',[['Entity','PO Value (RM)','No. of POs (won quote records)','Gross Margin (RM)','Margin %','Contribution %'],...s.entities.map(e=>[entity(e.entity),e.value,e.count,e.grossMargin,e.marginPct,e.contribution]),['Total',s.kpis.value,s.kpis.count,s.kpis.grossMargin,s.kpis.marginPct,s.kpis.value?100:0]]],
 ['Period Comparison',[['Current Period',s.period.label],['Previous Period',s.previousPeriod.label],[],['Metric','Current Period','Previous Period','Variance','Variance %'],...s.comparison.map(c=>[labels[c.metric],c.current,c.previous,c.variance,c.variancePct])]],
 ['Trading Trend',[['Period','PO Value (RM)','No. of POs (won quote records)'],...s.trend.map(t=>[t.period.label,t.value,t.count])]],
 ['Top Customers',[['No.','Customer','PO Value (RM)','No. of POs (won quote records)','Contribution %'],...s.customers.map(c=>[c.rank,c.customer,c.value,c.count,c.contribution])]],
 ['Management Remarks',[['Category','Remarks'],...sections.map(([key,label])=>[label,r.remarks[key]||''])]]];}
module.exports=async function exportReport(r,format,res){
 if(!['pdf','xlsx'].includes(format))throw Error('Unsupported export format');
 if(r.snapshot.schemaVersion>=3)return exportMulti(r,format,res);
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
 const s=r.snapshot;table([['Report Type',s.period.type==='monthly'?'Monthly Report':'Biweekly Report'],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Report ID',r.id||'Unsaved preview'],['Generated date',r.createdAt],['Finalized date',r.finalizedAt||'—'],['Last synced',r.syncedAt]]);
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

function multiTables(r){
 const s=r.snapshot;
 return [['Report Summary',[
  [s.title||'LENOG Commercial Performance Report'],['Report ID',r.id||'Unsaved preview'],['Sections',s.selectedSections.map(key=>s.sections[key].sourceLabel).join(', ')],['Report Type',s.period.type],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Created by',r.createdByName||r.createdBy||''],['Generated date',r.createdAt],['Finalized by',r.finalizedBy||''],['Finalized date',r.finalizedAt||''],['Last synced',r.syncedAt],['Executive Summary',s.summary],...(s.highlights||[]).map(h=>['Executive Highlight',h]),[],['Analytics Section','Executive KPI','Value'],...(s.executiveCards||[]).map(c=>[c.sourceLabel,c.label,c.value])]],
  ...s.selectedSections.map(key=>{const data=s.sections[key];return [data.sourceLabel,[
   [data.sourceLabel],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],...(data.asOf?[[data.asOfTimezone?'Status assessed as of (Malaysia)':'Status assessed as of (UTC)',data.asOf]]:[]),...(data.empty?[[data.message]]:[]),[],['KPI','Value'],...(data.empty?[]:data.kpiCards.map(c=>[c.label,c.value])),
   ...(data.empty?[]:data.tables).flatMap(t=>[[],[t.title],...(t.title==='Period Comparison'?[['Current Period',s.period.label],['Previous Period',data.previousPeriod.label]]:[]),t.headers,...t.rows]),
   ...(data.empty?[]:data.charts).flatMap(c=>[[],[c.title],['Category',...c.datasets.map(d=>d.label)],...c.labels.map((label,i)=>[label,...c.datasets.map(d=>d.values[i])])]),[],...data.notes.map(n=>['Data note',n])]];}),
  ['Management Remarks',[['Category','Remarks'],...sections.map(([key,label])=>[label,r.remarks[key]||''])]]];
}
async function exportMulti(r,format,res){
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
 const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'LENOG Commercial Performance Report',Author:'LENOG CRM'}}),chunks=[];
 const ready=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',resolve);doc.on('error',reject);});
 const width=511,bottom=775;
 function space(height){if(doc.y+height>bottom)doc.addPage();}
 function heading(label,level=1){space(48);doc.moveDown(.6).fillColor('#03715A').font('Helvetica-Bold').fontSize(level===1?17:12).text(label,42,doc.y,{width}).moveDown(.4);}
 function paragraph(value){doc.fillColor('#263e37').font('Helvetica').fontSize(10).text(String(value||'—'),42,doc.y,{width,lineGap:3});doc.moveDown(.5);}
 function table(rows){
  if(!rows.length)return;const count=rows[0].length,colWidth=width/count;
  function draw(row,header,index){
   const strings=Array.from({length:count},(_,i)=>display(row[i]));doc.fontSize(8).font(header?'Helvetica-Bold':'Helvetica');
   const height=Math.max(24,...strings.map(v=>doc.heightOfString(v,{width:colWidth-10})+12));
   // Ordinary analytic rows are compact; text paragraphs use PDFKit's pagination.
   const y=doc.y;doc.rect(42,y,width,height).fill(header?'#e6f5f1':index%2?'#f7faf9':'#ffffff');
   strings.forEach((value,i)=>doc.fillColor('#263e37').text(value,47+i*colWidth,y+6,{width:colWidth-10}));doc.y=y+height;
  }
  rows.forEach((row,i)=>{doc.fontSize(8).font(i===0?'Helvetica-Bold':'Helvetica');const height=Math.max(24,...row.map(v=>doc.heightOfString(display(v),{width:colWidth-10})+12));if(doc.y+height>bottom){doc.addPage();if(i)draw(rows[0],true,0);}draw(row,i===0,i);});
 }
 function visual(c){
  heading(c.title,2);const palette=c.colors||['#20834b','#d99b21','#cc5050','#84948e','#6dc6b0'];
  if(c.kind==='doughnut'){
   space(190);const top=doc.y,cx=130,cy=top+80,radius=65,values=c.datasets[0].values,total=values.reduce((n,v)=>n+(Number.isFinite(v)?v:0),0);let angle=-Math.PI/2;
   doc.circle(cx,cy,radius).fill('#edf3ef');
   values.forEach((v,i)=>{if(!v||v<0)return;const next=angle+v/total*Math.PI*2,color=palette[i%palette.length];if(v===total)doc.circle(cx,cy,radius).fill(color);else doc.path(`M ${cx} ${cy} L ${cx+radius*Math.cos(angle)} ${cy+radius*Math.sin(angle)} A ${radius} ${radius} 0 ${next-angle>Math.PI?1:0} 1 ${cx+radius*Math.cos(next)} ${cy+radius*Math.sin(next)} Z`).fill(color);angle=next;});
   doc.circle(cx,cy,44).fill('#ffffff');doc.font('Helvetica-Bold').fontSize(18).fillColor('#185c40').text(display(total),cx-40,cy-10,{width:80,align:'center'});
   c.labels.forEach((label,i)=>{const y=top+15+i*30;doc.rect(240,y+2,9,9).fill(palette[i%palette.length]);doc.fillColor('#263e37').font('Helvetica').fontSize(9).text(`${label}: ${display(values[i])} (${total?((values[i]||0)/total*100).toFixed(1):'0.0'}%)`,258,y,{width:285});});doc.y=top+185;return;
  }
  const max=Math.max(1,...c.datasets.flatMap(d=>d.values).filter(Number.isFinite));
  c.datasets.forEach((d,j)=>{space(18);const y=doc.y;doc.rect(42,y+2,8,8).fill(palette[j%palette.length]);doc.fillColor('#263e37').font('Helvetica').fontSize(8).text(d.label,56,y,{width:490});doc.y=y+18;});
  c.labels.forEach((label,i)=>{doc.font('Helvetica').fontSize(8);const height=Math.max(27,c.datasets.length*17+8,doc.heightOfString(String(label),{width:140})+10);space(height+5);const top=doc.y;doc.fillColor('#263e37').text(String(label),42,top+3,{width:140});
   c.datasets.forEach((d,j)=>{const v=d.values[i],y=top+j*17;if(Number.isFinite(v)&&v>0)doc.rect(187,y,260*(v/max),11).fill(palette[j%palette.length]);doc.fillColor('#263e37').fontSize(8).text(display(v),455,y,{width:98});});doc.y=top+height;
  });doc.y+=10;
 }
 const logo=require('node:path').join(__dirname,'public/lenog-logo.png');if(require('node:fs').existsSync(logo))doc.image(logo,42,38,{fit:[76,50]});doc.fillColor('#03715A').font('Helvetica-Bold').fontSize(18).text(s.title||'LENOG Consolidated Management Report',130,40,{width:420});doc.y=112;doc.x=42;
 paragraph(s.selectedSections.map(key=>s.sections[key].sourceLabel).join(' · '));
 table([['Report Type',s.period.type==='monthly'?'Monthly Report':'Biweekly Report'],['Reporting Period',s.period.label],['Entity',entity(s.period.entity)],['Status',r.status],['Report ID',r.id||'Unsaved preview'],['Created by',r.createdByName||r.createdBy||'—'],['Generated date',r.createdAt],['Finalized by',r.finalizedBy||'—'],['Finalized date',r.finalizedAt||'—'],['Last synced',r.syncedAt]]);
 heading('Executive Summary');paragraph(s.summary);if(s.highlights?.length){heading('Executive Highlights',2);for(const highlight of s.highlights)paragraph('• '+highlight);}if(s.executiveCards?.length){heading('Executive KPI Summary');table([['Analytics Section','KPI','Value'],...s.executiveCards.map(c=>[c.sourceLabel,c.label,c.value==null?'Unavailable':c.format==='text'?c.value:(c.format==='money'?'RM ':'')+display(c.value)+(c.format==='percent'?'%':'')])]);}
 for(const key of s.selectedSections){const data=s.sections[key];doc.addPage();heading(data.sourceLabel);paragraph(s.period.label+' · '+entity(s.period.entity));if(data.subtitle)paragraph(data.subtitle);
  if(data.empty)paragraph(data.message);
  if(!data.empty&&data.kpiCards.length){heading('KPI Summary',2);table([['KPI','Value'],...data.kpiCards.map(c=>[c.label,c.value==null?'Unavailable':(c.format==='money'?'RM ':'')+display(c.value)+(c.format==='percent'?'%':'')])]);}
  if(!data.empty)for(const c of data.charts)visual(c);
  for(const t of data.empty?[]:data.tables){heading(t.title,2);if(t.title==='Period Comparison')paragraph('Current: '+s.period.label+' | Previous: '+data.previousPeriod.label);table([t.headers,...t.rows]);}
  if(data.notes.length){heading('Data Notes',2);for(const note of data.notes)paragraph(note);}
 }
 heading('Management Remarks');for(const [key,label]of sections){heading(label,2);paragraph(r.remarks[key]);}
 const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.page.margins.bottom=0;doc.font('Helvetica').fontSize(8).fillColor('#6b817a').text(`LENOG Group | ${r.status} | ${i+1} / ${pages.count}`,42,805,{lineBreak:false});}
 doc.end();await ready;res.type('application/pdf').send(Buffer.concat(chunks));
}
