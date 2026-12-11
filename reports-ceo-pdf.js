'use strict';
// Executive (CEO/CCO) PDF layout for reports that carry snapshot.executive.
// Page 1 answers three questions; then one page per area; then short notes.
// Older snapshots without the executive block keep the previous layout.
const PDF=require('pdfkit'),fs=require('node:fs'),path=require('node:path'),p=require('./public/reports-presentation');
const C=p.colors,M=36,G=10,logo=path.join(__dirname,'public/lenog-logo.png');
const TONE={green:C.green,amber:C.amber,red:C.red};
const TINT={green:'#E6F4EF',amber:'#FCF3E2',red:'#FBE9E9'};
const money=v=>p.format(v,'money'),num=v=>p.format(v),compactMoney=v=>v==null?'–':Math.abs(v)>=1e6?'RM '+(v/1e6).toFixed(2)+'m':Math.abs(v)>=1e3?'RM '+(v/1e3).toFixed(0)+'k':'RM '+Math.round(v);
const shortLabel=l=>/–/.test(String(l))?String(l).replace(/ \d{4}/g,''):String(l).replace(/([A-Z][a-z]{2})[a-z]* 20(\d\d)$/,'$1 $2');
const QUESTIONS={sales:'Is sales improving?',newCustomers:'Are we winning new customers?',workload:'Do we have enough people for the workload?'};

module.exports=async function ceoPDF(report,res,options={}){
 const snapshot=report.snapshot,e=snapshot.executive,keys=snapshot.selectedSections,sections=snapshot.sections;
 const doc=new PDF({autoFirstPage:false,size:'A4',margins:{top:M,right:M,bottom:M,left:M},bufferPages:true,info:{Title:'LENOG '+(snapshot.period.type==='monthly'?'Monthly':snapshot.period.type==='weekly'?'Weekly':'Biweekly')+' Management Report — '+snapshot.period.label,Author:'LENOG Group'}}),chunks=[],audit=[];
 const done=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',resolve);doc.on('error',reject);});
 let y=0,pageTitle='';
 const W=()=>doc.page.width-M*2,B=()=>doc.page.height-58;
 function font(size,bold){doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size);}
 function clean(v){return p.narrative(v).replace(/↑/g,'up ').replace(/↓/g,'down ').replace(/→/g,'to').replace(/÷/g,'/').replace(/—/g,'-').replace(/–/g,'-');}
 function height(value,width,size,bold=false,lineGap=2){font(size,bold);return doc.heightOfString(clean(value),{width,lineGap});}
 function text(value,x,top,width,size=10,opts={}){const v=clean(value);font(size,!!opts.bold);doc.fillColor(opts.color||C.text);const h=doc.heightOfString(v,{width,lineGap:opts.lineGap??2,align:opts.align||'left'});doc.text(v,x,top,{width,lineGap:opts.lineGap??2,align:opts.align||'left',...(opts.ellipsis?{height:opts.height,ellipsis:true}:{})});audit.push({page:doc.bufferedPageRange().count,type:'text',x,y:top,width,height:h,size});return h;}
 function box(x,top,width,h,fill=C.white,border=C.border,r=8){doc.roundedRect(x,top,width,h,r).fillAndStroke(fill,border);}
 function pill(label,tone,x,top){font(8,true);const w=doc.widthOfString(clean(label))+16;doc.roundedRect(x,top,w,16,8).fill(TONE[tone]||C.muted);text(label,x+8,top+4,w-16,8,{bold:true,color:C.white,lineGap:0});return w;}
 function newPage(title,kicker){doc.addPage({size:'A4',layout:'portrait',margins:{top:M,right:M,bottom:M,left:M}});pageTitle=title;doc.rect(0,0,doc.page.width,doc.page.height).fill(C.background);doc.rect(0,0,doc.page.width,6).fill(C.dark);if(fs.existsSync(logo))doc.image(logo,M,22,{fit:[30,30]});text('LENOG GROUP',M+40,24,200,10,{bold:true,color:C.dark,lineGap:0});text(kicker,M+40,38,300,7.5,{color:C.muted,lineGap:0});text(snapshot.period.label+' · '+entityLabel(),doc.page.width-260,28,224,9,{align:'right',color:C.muted,lineGap:0});doc.moveTo(M,62).lineTo(doc.page.width-M,62).lineWidth(.6).stroke(C.border);y=76;if(title){text(title,M,y,W(),18,{bold:true,color:C.dark,lineGap:0});y+=28;}}
 function ensure(h){if(y+h>B())newPage(pageTitle+' (continued)','CONTINUED');}
 function heading(label,size=11.5){ensure(34);text(label,M,y,W(),size,{bold:true,color:C.dark,lineGap:0});y+=size+9;}
 function entityLabel(){return snapshot.period.entity==='all'?'All Entities':snapshot.period.entity.toUpperCase();}
 // Wrapping table: long customer names wrap instead of being cut off.
 function table(headers,rows,widths,{size=8.8,align=[],max=null}={}){
  const ww=W(),total=widths.reduce((a,b)=>a+b,0),cols=widths.map(w=>w/total*ww);
  const rowH=(row,bold)=>Math.max(20,...row.map((v,i)=>height(v,cols[i]-12,size,bold,1)+10));
  const draw=(row,header,i)=>{const h=rowH(row,header);doc.rect(M,y,ww,h).fill(header?C.dark:i%2?C.white:C.light);let x=M;row.forEach((v,j)=>{text(v,x+6,y+5,cols[j]-12,size,{bold:header,color:header?C.white:C.text,lineGap:1,align:header?'left':align[j]||'left'});x+=cols[j];});y+=h;};
  ensure(rowH(headers,true)+22);draw(headers,true,0);let shown=0;
  for(const row of rows){if(max!=null&&shown>=max)break;if(y+rowH(row,false)>B()){newPage(pageTitle+' (continued)','CONTINUED');draw(headers,true,0);}draw(row,false,shown);shown++;}
  y+=6;return shown;
 }
 function sparkline(points,x,top,width,h,color){const vals=points.map(s=>s.value||0),max=Math.max(1,...vals),step=width/Math.max(1,vals.length-1);const pt=i=>[x+i*step,top+h-(vals[i]/max)*h];doc.moveTo(...pt(0));for(let i=1;i<vals.length;i++)doc.lineTo(...pt(i));doc.lineWidth(1.6).stroke(color);vals.forEach((_,i)=>{const [px,py]=pt(i);doc.circle(px,py,i===vals.length-1?3.2:1.8).fill(i===vals.length-1?color:C.muted);});
  text(shortLabel(points[0].label),x-4,top+h+5,60,6.8,{color:C.muted,lineGap:0});text(shortLabel(points.at(-1).label),x+width-56,top+h+5,60,6.8,{color:C.muted,align:'right',lineGap:0});}
 function hbars(title,rows,x,top,width,{series,format=num,note}={}){
  // rows: [{label, values:[...]}]; series: [{label,color}]
  const h0=y;text(title,x,top,width,10.5,{bold:true,color:C.dark,lineGap:0});let yy=top+18;let lx=x;for(const s of series){doc.rect(lx,yy+1,7,7).fill(s.color);font(7.8,false);const w=doc.widthOfString(s.label);text(s.label,lx+10,yy,w+4,7.8,{color:C.muted,lineGap:0});lx+=w+26;}yy+=18;
  const max=Math.max(1,...rows.map(r=>series.length>1&&series.stacked?r.values.reduce((a,b)=>a+b,0):Math.max(...r.values))),labelW=width*.34,track=width-labelW-70;
  for(const r of rows){const lh=Math.max(height(r.label,labelW-6,8.5,false,1),series.length*9);text(r.label,x,yy,labelW-6,8.5,{lineGap:1});series.forEach((s,j)=>{const v=r.values[j]||0;doc.roundedRect(x+labelW,yy+j*9,track,7,2).fill('#E8EEEB');if(v>0)doc.roundedRect(x+labelW,yy+j*9,Math.max(2,track*v/max),7,2).fill(s.color);text(format(v),x+labelW+track+6,yy+j*9-1,62,7.8,{color:C.text,lineGap:0,bold:j===0});});yy+=lh+8;}
  if(note){text(note,x,yy,width,7.8,{color:C.muted,lineGap:1});yy+=height(note,width,7.8,false,1)+4;}
  return yy;
 }
 function vbars(title,points,x,top,width,h,{color=C.green,highlightLast=true}={}){text(title,x,top,width,10.5,{bold:true,color:C.dark,lineGap:0});const base=top+h-22,area=h-58,max=Math.max(1,...points.map(t=>t.value||0)),slot=width/points.length,bw=Math.min(46,slot*.6);
  points.forEach((t,i)=>{const bh=(t.value||0)/max*area,bx=x+i*slot+(slot-bw)/2;doc.rect(bx,base-bh,bw,Math.max(1,bh)).fill(highlightLast&&i===points.length-1?color:'#9FCFBF');text(compactMoney(t.value),x+i*slot,base-bh-12,slot,7.6,{align:'center',lineGap:0,bold:i===points.length-1});text(shortLabel(t.label),x+i*slot,base+5,slot,7.4,{align:'center',color:C.muted,lineGap:0});});
  doc.moveTo(x,base).lineTo(x+width,base).lineWidth(.5).stroke(C.border);return top+h;}
 function story(st){
  const cols=[['How did we do',st?.did||'',C.dark],['Compared with last period',st?.vsLast||'',C.dark],['What needs attention',(st?.attention||[]).length?(st.attention).map(a=>'• '+a).join('\n'):'Nothing flagged.',C.red]];
  const cw=(W()-G*2)/3,h=Math.max(...cols.map(c=>height(c[1],cw-20,9.2)))+38;ensure(h+10);
  cols.forEach(([label,body,color],i)=>{const x=M+i*(cw+G);box(x,y,cw,h);doc.rect(x,y+8,3,h-16).fill(i===2?C.amber:C.green);text(label.toUpperCase(),x+12,y+10,cw-22,7.6,{bold:true,color:C.muted,lineGap:0});text(body,x+12,y+25,cw-22,9.2,{color:C.text});});y+=h+12;
 }
 function kpis(list){const n=list.length,cw=(W()-G*(n-1))/n,h=52;ensure(h+10);list.forEach(([label,value,sub],i)=>{const x=M+i*(cw+G);box(x,y,cw,h);text(label,x+10,y+8,cw-20,7.6,{bold:true,color:C.muted,lineGap:0});let size=15;font(size,true);while(size>10&&doc.widthOfString(clean(value))>cw-20){size--;font(size,true);}text(value,x+10,y+21,cw-20,size,{bold:true,color:C.dark,lineGap:0});if(sub)text(sub,x+10,y+h-13,cw-20,7,{color:C.muted,lineGap:0});});y+=h+12;}

 // ---------- Page 1: executive summary ----------
 newPage('','EXECUTIVE SUMMARY FOR THE CEO AND CCO');
 text((snapshot.period.type==='monthly'?'Monthly':snapshot.period.type==='weekly'?'Weekly':'Biweekly')+' Management Report',M,y,W(),20,{bold:true,color:C.dark,lineGap:0});y+=26;
 text(snapshot.period.label+'  ·  '+entityLabel()+'  ·  '+report.status+'  ·  Generated '+p.date(report.createdAt||report.syncedAt,true),M,y,W(),9,{color:C.muted,lineGap:0});y+=22;
 const answers=['sales','newCustomers','workload'].filter(k=>e[k]);
 if(!answers.length){box(M,y,W(),46,C.light);text('Include Trading and Sourcing & Quotation to see the sales, new-customer and workload answers.',M+12,y+16,W()-24,9.5,{color:C.muted});y+=58;}
 for(const key of answers){const a=e[key],h=key==='workload'?132:118,x=M,cw=W();box(x,y,cw,h,C.white);doc.roundedRect(x,y,5,h,2).fill(TONE[a.tone]);
  const leftW=cw*.55;text(QUESTIONS[key].toUpperCase(),x+16,y+11,leftW,7.8,{bold:true,color:C.muted,lineGap:0});pill(a.label,a.tone,x+16,y+25);
  text(a.headline,x+16,y+48,leftW-10,12.5,{bold:true,color:C.dark,lineGap:1});const hh=height(a.headline,leftW-10,12.5,true,1);text(a.detail,x+16,y+52+hh,leftW-10,8.8,{color:C.text,lineGap:1.5});
  const rx=x+leftW+14,rw=cw-leftW-30;doc.rect(rx-8,y+12,.6,h-24).fill(C.border);
  if(key==='sales'){text('Sales trend (last 7 periods)',rx,y+11,rw,7.8,{bold:true,color:C.muted,lineGap:0});sparkline(a.spark,rx+4,y+30,rw-10,50,TONE[a.tone]);text('Last period '+compactMoney(a.previous)+'  ·  6-'+(snapshot.period.type==='weekly'?'week':'period')+' avg '+compactMoney(a.average),rx,y+h-20,rw,7.6,{color:C.muted,lineGap:0});}
  if(key==='newCustomers'){text('New customers won',rx,y+11,rw,7.8,{bold:true,color:C.muted,lineGap:0});let yy=y+26;if(!a.customers.length)text('None this period.',rx,yy,rw,8.8,{color:C.muted});for(const c of a.customers.slice(0,4)){const lh=height(c.name,rw-70,8.3,false,1);text(c.name,rx,yy,rw-72,8.3,{lineGap:1});text(compactMoney(c.value),rx+rw-68,yy,68,8.3,{bold:true,align:'right',lineGap:0});yy+=lh+4;if(yy>y+h-24)break;}if(a.customers.length>4)text('+'+(a.customers.length-4)+' more on the Trading page',rx,y+h-20,rw,7.6,{color:C.muted,lineGap:0});}
  if(key==='workload'){text('RFx per person · past due in red',rx,y+11,rw,7.8,{bold:true,color:C.muted,lineGap:0});const ps=a.persons.slice(0,5),max=Math.max(1,...ps.map(x=>x.total));let yy=y+27;const lw=rw*.38,tw=rw-lw-30;for(const person of ps){text(person.name,rx,yy,lw-4,7.8,{lineGap:0,ellipsis:true,height:10});doc.rect(rx+lw,yy+1,tw*person.total/max,8).fill('#9FCFBF');doc.rect(rx+lw,yy+1,tw*person.overdue/max,8).fill(C.red);text(String(person.total),rx+lw+tw*person.total/max+4,yy,30,7.6,{bold:true,lineGap:0});yy+=17;}}
  y+=h+G;}
 if(e.tender){ensure(40);box(M,y,W(),34,C.white);text('TENDERS',M+14,y+12,70,7.8,{bold:true,color:C.muted,lineGap:0});text(e.tender.text,M+78,y+11,W()-92,9.5,{bold:true,color:C.dark,lineGap:0});y+=34+G;}
 heading('Decisions and follow-ups');
 for(const f of e.followUps.length?e.followUps:['No automatic follow-up for this period. Add management comments in the report remarks.']){const h=height(f,W()-16,9.4);ensure(h+5);doc.circle(M+4,y+5,2.2).fill(C.green);text(f,M+14,y,W()-16,9.4);y+=h+5;}
 const comments=Object.entries(report.remarks||{}).filter(([,v])=>v?.trim());
 if(comments.length){y+=4;heading('Management comments',10.5);const joined=comments.map(([,v])=>v.trim()).join(' ');const shortText=joined.length>360?joined.slice(0,359)+'… (full comments on the remarks page)':joined;const h=height(shortText,W(),9.2);ensure(h+4);text(shortText,M,y,W(),9.2,{color:C.text});y+=h+4;}

 // ---------- One page per area ----------
 for(const key of keys){const s=sections[key],meta=p.modules[key]||{},st=e.sections?.[key];
  newPage(meta.label||s.sourceLabel,'AREA REVIEW');
  if(s.empty){box(M,y,W(),50,C.light);text(s.message||'No records for this period.',M+12,y+12,W()-24,9.5,{color:C.muted});y+=62;continue;}
  if(key==='trading'){const k=s.kpis,status=s.statusSummary||{};
   story(st);
   kpis([['SALES (AWARDED VALUE)',money(k.value),'Customer PO Date'],['WON / LOST',num(status.won)+' / '+num(status.lost),'Win rate '+status.winrate+'%'],['NEW CUSTOMERS',num(e.newCustomers?.customers.length||0),e.newCustomers?.customers.length?compactMoney(e.newCustomers.total)+' won':'First-ever win'],['MARGIN (PROVISIONAL)',k.marginPct==null?'Not available':p.format(k.marginPct,'percent'),k.grossMargin==null?'Estimate only':compactMoney(k.grossMargin)+' estimate']]);
   ensure(170);box(M,y,W(),165);vbars('Sales by period',e.sales?.spark||s.trend.map(t=>({label:t.period.label,value:t.value})),M+14,y+12,W()-28,148,{color:TONE[e.sales?.tone]||C.green});y+=177;
   heading('Top customers this period');table(['#','Customer','Sales (RM)','Won','Share'],s.customers.map(c=>[String(c.rank),c.customer,money(c.value),num(c.count),p.format(c.contribution,'percent')]),[4,52,20,8,10],{align:['left','left','right','right','right']});
   if(e.newCustomers?.customers.length){heading('New customers (first-ever win)');table(['Customer','Company','First won','Sales (RM)'],e.newCustomers.customers.map(c=>[c.name,c.entities,p.date(c.firstWon),money(c.value)]),[52,12,18,18],{align:['left','left','left','right'],max:8});}
  }
  else if(key==='tender'){const k=s.kpis;story(st);
   kpis([['TENDERS CLOSED',num(k.total),'By Closing Date'],['SUBMITTED',num(k.submitted),''],['AWARDED',num(k.awarded),k.awarded?'Win rate '+k.winrate+'%':k.submitted?'No awards yet':'None submitted'],['IN EVALUATION',num(k.evaluation),'Awaiting results']]);
   const ent=s.tables.find(t=>t.title==='Tender Performance by Entity'),idx=h=>ent.headers.indexOf(h);
   const rows=ent.rows.map(r=>({label:r[0],values:[r[idx('Submitted Tenders')],r[idx('Awarded Tenders')],r[idx('In Evaluation')]]}));
   ensure(150);box(M,y,W(),40+rows.length*36);const end=hbars('Tenders by company',rows,M+14,y+12,W()-28,{series:[{label:'Submitted',color:C.green},{label:'Awarded',color:C.teal},{label:'In evaluation',color:C.amber}]});y=Math.max(end,y+40+rows.length*36)+12;
   heading('By company');table(['Company','Closed','Submitted','Awarded','Win rate','In evaluation','In preparation'],ent.rows.map(r=>[r[0],num(r[idx('Total Registered')]),num(r[idx('Submitted Tenders')]),num(r[idx('Awarded Tenders')]),r[idx('Awarded Tenders')]?r[idx('Win Rate %')]+'%':r[idx('Submitted Tenders')]?'No awards yet':'-',num(r[idx('In Evaluation')]),num(r[idx('In Preparation')])]),[14,12,13,12,17,15,17],{align:['left','right','right','right','right','right','right']});
  }
  else if(key==='sourcingQuotation'&&e.workload){const w=e.workload,k=s.kpis;story(st);
   kpis([['RFX RECEIVED',num(k.total),'By Created Date'],['SUBMITTED',num(k.submitted),p.format(k.rate,'percent')+' of RFx'],['PAST DUE',num(k.overdue),'As of '+p.date(w.asOf)],['RFX PER PERSON',num(Math.round(w.perPerson)),w.people+' people in charge']]);
   const rows=w.persons.map(x=>({label:x.name,values:[x.total,x.overdue]}));
   ensure(60+rows.length*26);box(M,y,W(),46+rows.length*26);const end=hbars('Workload by person',rows,M+14,y+12,W()-28,{series:[{label:'RFx received',color:'#58B59B'},{label:'Past due',color:C.red}]});y=Math.max(end,y+46+rows.length*26)+12;
   heading('Per-person workload');table(['Person','RFx','Share','Submitted','Past due','Last period','Flag'],w.persons.map(x=>[x.name,num(x.total),p.format(x.share,'percent'),num(x.submitted),num(x.overdue),w.hasHistory?num(x.previousTotal):'-',x.flags.join('; ')||'-']),[22,9,10,12,11,12,24],{align:['left','right','right','right','right','right','left']});
   text('Flags: more than 50% of all RFx, or past-due count higher than last period. '+w.note,M,y,W(),7.8,{color:C.muted});y+=22;
  }
  else{ // Supplier PO / Customer PO keep a compact view when selected.
   text(s.summary||'',M,y,W(),9.5);y+=height(s.summary||'',W(),9.5)+10;
   kpis(p.cards(s,key).filter(c=>c.format!=='text').slice(0,4).map(c=>[c.label.toUpperCase(),c.display,c.comparison?.label||'']));
   const c=p.compact(s,key);if(c?.rows.length){heading(c.title);table(c.headers,c.rows.map(r=>r.map((v,i)=>p.cell(v,c.headers[i],r,c.title))),c.headers.map((_,i)=>i===0?30:15),{max:8});}
  }
 }

 // ---------- Remarks and notes ----------
 const labels={highlights:'Key highlights',concerns:'Issues / concerns',opportunities:'Opportunities',actions:'Action items'};
 newPage(comments.length?'Remarks and notes':'Notes',comments.length?'MANAGEMENT COMMENTARY':'HOW TO READ THIS REPORT');if(comments.length){for(const [k,v]of comments){heading(labels[k]||k);const words=v.trim().split(/\s+/);let chunk=[];for(const word of words){chunk.push(word);if(chunk.length>=120){const t=chunk.join(' ');const h=height(t,W(),10);ensure(h);text(t,M,y,W(),10);y+=h+2;chunk=[];}}if(chunk.length){const t=chunk.join(' ');const h=height(t,W(),10);ensure(h);text(t,M,y,W(),10);y+=h+8;}}}
 if(comments.length)y+=6;heading('How to read this report',comments.length?11.5:10.5);for(const n of e.notes||[]){const h=height('• '+n,W(),9.5);ensure(h+6);text('• '+n,M,y,W(),9.5,{color:C.text});y+=h+6;}
 const empties=keys.filter(k=>sections[k].empty);if(empties.length){y+=6;heading('Areas without data',10.5);for(const k of empties){const t=(p.modules[k]?.short||k)+': '+sections[k].message;const h=height(t,W(),9);ensure(h+4);text(t,M,y,W(),9,{color:C.muted});y+=h+4;}}

 if(options.appendix){for(const key of keys.filter(k=>!sections[k].empty)){const s=sections[key];newPage(s.sourceLabel+' · supporting tables','APPENDIX');for(const t of s.tables||[]){heading(t.title,10.5);table(t.headers,t.rows.map(r=>r.map((v,i)=>p.cell(v,t.headers[i],r,t.title))),t.headers.map((_,i)=>i===0?2:1),{size:7.8});}}}

 const range=doc.bufferedPageRange();for(let i=0;i<range.count;i++){doc.switchToPage(i);doc.page.margins.bottom=0;const bottom=doc.page.height-30;doc.moveTo(M,bottom-8).lineTo(doc.page.width-M,bottom-8).lineWidth(.5).stroke(C.border);text('LENOG GROUP · '+snapshot.period.label+' · '+report.status,M,bottom,doc.page.width-M*2-90,7.5,{color:C.muted,lineGap:0});text('Page '+(i+1)+' of '+range.count,doc.page.width-M-90,bottom,90,7.5,{align:'right',color:C.muted,lineGap:0});}
 doc.end();await done;if(options.onLayout)options.onLayout({pages:range.count,blocks:audit});res.type('application/pdf').send(Buffer.concat(chunks));
};
