'use strict';
const ExcelJS = require('exceljs');
const express = require('express');
const {createHash, randomUUID} = require('node:crypto');
const HEADERS = ['No.', 'BB Reference', 'Tender Reference', 'Registered Company', 'End User / Client', 'ITB Name', 'Owner', 'Deadline', 'Submission Status', 'ITB Status', 'Clarification Deadline', 'Clarification Status', 'Bid / No-bid Decision', 'Internal Approval', 'Scope', 'Notes'];
const FIELDS = ['sourceNo', 'bbRef', 'ref', 'registeredCompany', 'client', 'itbName', 'own', 'close', 'submissionStatus', 'itbStatus', 'clarif', 'clarifStatus', 'bid', 'approvalStatus', 'scope', 'notes'];
const KEY = 'lenog_crm_tenders', COUNTERS = 'lenog_crm_bb_counters';
const norm = v => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const blank = v => ['', '—', '-', 'n/a'].includes(norm(v));
const hash = v => createHash('sha256').update(Buffer.isBuffer(v) ? v : JSON.stringify(v)).digest('hex');
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
const label = f => HEADERS[FIELDS.indexOf(f)] || ({closeDate:'Deadline date', clarifDate:'Clarification date'}[f]) || f;
const statuses = {
  submissionStatus: ['Submitted', 'In preparation', 'Not yet', 'Withdrawn'],
  itbStatus: ['Active', 'Evaluation', 'Awarded', 'Closed', 'Cancelled'],
  clarifStatus: ['Submitted', 'Pending', 'Not submitted', 'Not required'],
  bid: ['Proceed', 'Evaluating', 'No bid'], approvalStatus: ['Approved', 'Pending', 'Rejected']
};
function text(cell) {
  const v = cell.value;
  if (v == null) return '';
  if (cell.isMerged || cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) throw fail('Formula, error and merged cells are not supported. Use plain values.');
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
  if (v.richText) return v.richText.map(t => t.text).join('').trim();
  throw fail('Unsupported cell value. Use plain text or dates.');
}
function date(value) {
  if (blank(value)) return null;
  let iso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) iso = value;
  else if (/^\d+(\.\d+)?$/.test(value)) {
    const n = Number(value);
    if (n < 1 || n > 2958465) throw fail('Invalid Excel date.');
    iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
  } else {
    const m = value.match(/^(\d{1,2})[\s-]+([a-z]+)[\s,-]+(\d{4})$/i);
    const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    if (!m || !months.includes(m[2].slice(0, 3).toLowerCase())) throw fail('Unclear date "'+value+'". Use a date cell, YYYY-MM-DD or day month year.');
    iso = m[3]+'-'+String(months.indexOf(m[2].slice(0, 3).toLowerCase())+1).padStart(2,'0')+'-'+m[1].padStart(2,'0');
  }
  const d = new Date(iso+'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== iso) throw fail('Invalid date "'+value+'".');
  return {iso, display:d.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'})};
}
function entity(company) {
  const c = norm(company).replace(/[().]/g,'').replace(/\s+/g,' ');
  if (['lsb', 'lenog sdn bhd', 'lenog sdn bhd lsb'].includes(c)) return 'lsb';
  if (['lsk', 'lenog sarawak sdn bhd', 'lenog sarawak sdn bhd lsk'].includes(c)) return 'lsk';
  return null;
}
async function parse(buffer, eid) {
  if (!['lsb','lsk'].includes(eid)) throw fail('Select LSB or LSK before uploading.');
  const workbook = await new ExcelJS.Workbook().xlsx.load(buffer);
  const candidates = [];
  for (const sheet of workbook.worksheets) {
    if (sheet.rowCount > 10001 || sheet.columnCount > 256) throw fail('Maximum 10,000 rows and 256 columns per worksheet.');
    for (let n = 1; n <= Math.min(20, sheet.rowCount); n++) {
      const hs = [];
      sheet.getRow(n).eachCell((c,i) => {hs[i] = norm(c.text);});
      if (hs.includes(norm('BB Reference')) && hs.includes(norm('ITB Name'))) candidates.push({sheet, n, hs});
    }
  }
  if (candidates.length !== 1) throw fail('Expected exactly one tender worksheet with the 16 masterlist headers.');
  const {sheet, n, hs} = candidates[0];
  const columns = HEADERS.map(h => {
    const matches = hs.flatMap((v,i) => v === norm(h) ? [i] : []);
    if (matches.length !== 1) throw fail('Expected exactly one '+h+' column.');
    return matches[0];
  });
  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= n || columns.every(c => row.getCell(c).value == null || row.getCell(c).value === '')) return;
    const result = {rowNumber, raw:{}, record:{eid}, warnings:[], errors:[]};
    rows.push(result);
    try {
      FIELDS.forEach((f,i) => {result.raw[f] = text(row.getCell(columns[i]));});
      const {raw, record, warnings} = result;
      if (Object.values(raw).some(v => v.length > 20000)) throw fail('Cell exceeds 20,000 characters.');
      if (entity(raw.registeredCompany) !== eid) throw fail('Registered Company does not match the selected '+eid.toUpperCase()+' entity.');
      if (!raw.itbName || !raw.client) throw fail('ITB Name and End User / Client are required.');
      if (!blank(raw.bbRef)) {
        record.bbRef = raw.bbRef.toUpperCase().replace(/\s+/g,'');
        if (!new RegExp('^'+eid.toUpperCase()+'-BB-\\d+$').test(record.bbRef)) throw fail('BB Reference must match the selected entity, for example '+eid.toUpperCase()+'-BB-001.');
      }
      for (const f of ['ref','itbName','client','own','scope','notes']) if (!blank(raw[f])) record[f] = raw[f];
      for (const f of ['close','clarif']) {
        let d;
        try {d = date(raw[f]);} catch(e) {throw fail(label(f)+': '+e.message);}
        if (d) {record[f] = d.display; record[f === 'close' ? 'closeDate' : 'clarifDate'] = d.iso;}
      }
      for (const [f, values] of Object.entries(statuses)) {
        if (blank(raw[f])) continue;
        let v = norm(raw[f]);
        if (f === 'itbStatus' && v === 'evalution') {v = 'evaluation'; warnings.push('Spelling corrected: Evalution → Evaluation.');}
        if (f === 'submissionStatus' && v === 'not submitted') {
          v = 'not yet'; warnings.push('Review: Not Submitted → Not yet. Confirm this meaning; Withdrawn may apply instead.');
          result.needsReview = true;
        }
        const canonical = values.find(s => norm(s) === v);
        if (!canonical) throw fail('Unmapped '+label(f)+' "'+raw[f]+'". Correct the workbook and upload again.');
        record[f] = canonical;
      }
    } catch(e) {result.errors.push(e.message);}
  });
  if (!rows.length) throw fail('No tender data rows found.');
  return {sheet:sheet.name, headers:HEADERS, fields:FIELDS, rows};
}
function readState(db) {
  const get = k => db.prepare('SELECT value FROM kv_store WHERE key=?').get(k)?.value;
  const stored = get(KEY);
  // The existing page uses kv_store; legacy rows are only a fallback before its first save.
  const records = stored === undefined ? db.prepare('SELECT * FROM tenders ORDER BY id').all().map(({id,...r}) => ({...r,closeW:!!r.closeW})) : JSON.parse(stored);
  const counters = JSON.parse(get(COUNTERS) || '{}');
  if (!Array.isArray(records) || records.some(r => !r || typeof r !== 'object') || !counters || typeof counters !== 'object' || Array.isArray(counters)) throw fail('Stored tender data needs repair before importing.',409);
  return {records, counters};
}
function plan(parsed, records) {
  const rows = structuredClone(parsed.rows);
  const seen = new Map();
  for (const row of rows) {
    row.action = 'invalid';
    if (row.errors.length) continue;
    const r = row.record;
    let matches = r.bbRef ? records.map((t,i)=>({t,i})).filter(({t}) => t.eid === r.eid && norm(t.bbRef) === norm(r.bbRef)) : [];
    const natural = records.map((t,i)=>({t,i})).filter(({t}) => t.eid === r.eid && ((!blank(r.ref) && norm(t.ref) === norm(r.ref)) || (norm(t.itbName) === norm(r.itbName) && norm(t.client) === norm(r.client))));
    if (matches.length > 1) {row.action='review';row.warnings.push('Entity + BB Reference matches multiple saved tenders. All saved records are protected; this row cannot be imported.');continue;}
    if (!matches.length && natural.length) {
      if (!r.bbRef && natural.length === 1) {
        matches = natural; row.needsReview = true;
        row.warnings.push('Missing BB Reference: possible match by Tender Reference or ITB Name + Client. The saved tender is protected; this row cannot be imported.');
      } else {row.action='review';row.warnings.push('Possible existing tender under a different or unclear BB Reference. Saved records are protected; this row cannot be imported.');continue;}
    }
    if (!matches.length && !r.bbRef) {row.errors.push('Missing BB Reference. Supply a unique reference before adding a tender.'); continue;}
    const target = matches[0];
    const key = target ? 'saved:'+target.i : r.eid+':'+norm(r.bbRef);
    if (seen.has(key)) {
      const prior = seen.get(key);
      if (JSON.stringify(prior.record) === JSON.stringify(r)) {row.action = 'duplicate'; continue;}
      prior.action = 'invalid'; prior.errors.push('Conflicting workbook rows for the same tender. Correct the workbook.');
      row.errors.push('Conflicting workbook rows for the same tender. Correct the workbook.'); continue;
    }
    seen.set(key,row);
    if (target) {
      row.targetIndex = target.i; row.existingRef = target.t.bbRef;
      row.changes = Object.entries(r).filter(([f,v]) => !['eid','bbRef'].includes(f) && !blank(v) && norm(v) !== norm(target.t[f])).map(([field,incoming]) => ({field,label:label(field),existing:target.t[field] ?? '',incoming}));
      row.action = 'review';
      row.warnings.push('Existing tender protected. Differences are for review only; imports cannot update this record.');
    } else {row.action = 'add'; row.changes = [];}
  }
  return rows;
}
module.exports = function install(app, db, admin) {
  db.exec(`CREATE TABLE IF NOT EXISTS tender_masterlist_imports (
    id TEXT PRIMARY KEY, filename TEXT NOT NULL, entity TEXT NOT NULL, imported_at TEXT NOT NULL,
    user_email TEXT NOT NULL, hash TEXT NOT NULL, summary_json TEXT NOT NULL, review_json TEXT NOT NULL
  );`);
  const base = '/api/tender-masterlist', pending = new Map();
  const view = admin.requirePerm('tenders','view'), edit = admin.requirePerm('tenders');
  const put = db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt');
  const history = db.prepare('SELECT * FROM tender_masterlist_imports WHERE id=?');
  const summary = rows => ({total:rows.length, added:rows.filter(r=>r.action==='add').length, existingMatches:rows.filter(r=>r.action==='review').length, conflicts:rows.filter(r=>r.action==='review'&&r.changes?.length).length, duplicates:rows.filter(r=>r.action==='duplicate').length, invalid:rows.filter(r=>r.action==='invalid').length, mappingReview:rows.filter(r=>r.needsReview).length});
  let parsing = 0;
  app.get(base+'/imports', view, (req,res) => res.json({imports:db.prepare('SELECT id,filename,entity,imported_at,user_email,summary_json FROM tender_masterlist_imports ORDER BY rowid DESC LIMIT 100').all().map(r=>({...r,summary:JSON.parse(r.summary_json)}))}));
  app.post(base+'/preview', edit, express.raw({type:'application/octet-stream',limit:'10mb'}), async (req,res) => {
    try {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail('Upload a non-empty .xlsx workbook.');
      let filename;
      try {filename = decodeURIComponent(req.get('X-Filename') || 'Tender.xlsx');} catch {throw fail('Invalid filename.');}
      if (!/\.xlsx$/i.test(filename) || filename.length > 250) throw fail('Use an .xlsx workbook with a filename under 250 characters.');
      if (parsing >= 2) throw fail('Another workbook is being read. Try again shortly.',429);
      for (const [id,p] of pending) if (p.expires < Date.now()) pending.delete(id);
      if (pending.size >= 30) throw fail('Too many pending previews. Try again after older previews expire.',429);
      parsing++;
      let parsed;
      try {parsed = await parse(req.body, req.query.entity);} finally {parsing--;}
      if (!db.prepare('SELECT 1 FROM kv_store WHERE key=?').get(KEY)) throw fail('The tender collection is not initialized. Import is blocked to avoid migrating or resetting existing data.',409);
      const state = readState(db), rows = plan(parsed,state.records), token = randomUUID();
      const preview = {token, policy:'new-records-only', entity:req.query.entity, filename, sheet:parsed.sheet, headers:HEADERS, fields:FIELDS, rows, summary:summary(rows)};
      pending.set(token,{...preview, snapshot:hash(state), hash:hash(req.body), owner:req.user.email, expires:Date.now()+30*60*1000});
      res.json(preview);
    } catch(e) {res.status(e.status || 400).json({error:e.message});}
  });
  app.post(base+'/import', edit, (req,res) => {
    try {
      if (req.body.confirm !== true) throw fail('Confirm the preview before importing.');
      const {token} = req.body, saved = history.get(String(token || ''));
      if (saved) {
        if (saved.user_email !== req.user.email) throw fail('This preview belongs to another user.',403);
        return res.json({summary:JSON.parse(saved.summary_json), ...readState(db)});
      }
      const p = pending.get(token);
      if (!p || p.expires < Date.now()) throw fail('Preview expired. Upload the workbook again.',409);
      if (p.owner !== req.user.email) throw fail('This preview belongs to another user.',403);
      const choices = req.body.choices || [];
      if (!Array.isArray(choices)) throw fail('Invalid review choices.');
      const selected = new Map();
      for (const c of choices) {
        const row = p.rows.find(r=>r.rowNumber===c.rowNumber);
        if (!row || selected.has(c.rowNumber) || !['add','skip'].includes(c.action) || (c.action !== 'skip' && c.action !== row.action)) throw fail('Invalid or duplicate review choice.');
        selected.set(c.rowNumber,c.action);
      }
      const result = db.transaction(() => {
        const state = readState(db);
        if (hash(state) !== p.snapshot) throw fail('Tender records changed after preview. Upload again to review the latest values.',409);
        const counts = {added:0,updated:0,unchanged:0,retained:0,skipped:0,duplicates:0,invalid:0};
        const changes = [];
        const existingRecords = JSON.stringify(state.records);
        const existingCount = state.records.length;
        for (const row of p.rows) {
          if (row.action === 'invalid') {counts.invalid++;continue;}
          if (row.action === 'duplicate') {counts.duplicates++;continue;}
          if (row.action === 'review') {counts.retained++;continue;}
          const action = selected.get(row.rowNumber) || 'skip';
          if (action === 'skip') {counts.skipped++;continue;}
          if (action === 'add') {
            const record = {ref:'—', close:'—', closeDate:'', closeW:false, clarif:'—', clarifDate:'', clarifStatus:'—', bid:'Evaluating', own:'—', submissionStatus:'Not yet', itbStatus:'Active', scope:'', notes:'', source:'Imported', siteVisit:'TBC', approvalStatus:'Pending', ...row.record};
            if (state.records.some(t=>t.eid===record.eid && norm(t.bbRef)===norm(record.bbRef))) throw fail('Duplicate tender identity. Upload again.',409);
            state.records.push(record); counts.added++;
            changes.push({rowNumber:row.rowNumber,after:record});
          }
        }
        if (JSON.stringify(state.records.slice(0, existingCount)) !== existingRecords) throw fail('Import blocked: existing tenders must remain unchanged.',409);

        // Keep the manual registration sequence ahead of every saved BB reference.
        if (counts.added) {
          for (const r of state.records) {
            if (r.eid !== p.entity) continue;
            const m = String(r.bbRef).match(/^(LSB|LSK|SP)-BB-(\d+)$/i);
            if (m) {const eid=m[1].toLowerCase();state.counters[eid]=Math.max(Number(state.counters[eid])||0,Number(m[2]));}
          }
          const now = new Date().toISOString();
          put.run(KEY,JSON.stringify(state.records),now);
          put.run(COUNTERS,JSON.stringify(state.counters),now);
        }
        db.prepare('INSERT INTO tender_masterlist_imports VALUES(?,?,?,?,?,?,?,?)').run(token,p.filename,p.entity,new Date().toISOString(),req.user.email,p.hash,JSON.stringify(counts),JSON.stringify({sheet:p.sheet,rows:p.rows,choices,changes}));
        admin.log(req.user,'tenders','import',`Imported ${p.entity.toUpperCase()} tender masterlist: ${counts.added} added, ${counts.retained} existing tenders protected`,{id:token,summary:counts});
        return {summary:counts,...state};
      })();
      pending.delete(token);
      res.json(result);
    } catch(e) {res.status(e.status || 400).json({error:e.message});}
  });
};
module.exports.parse = parse;
module.exports.plan = plan;
module.exports.readState = readState;
module.exports.date = date;
module.exports.HEADERS = HEADERS;
