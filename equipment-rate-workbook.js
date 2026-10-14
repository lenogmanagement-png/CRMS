'use strict';
const ExcelJS = require('exceljs');
const {createHash} = require('node:crypto');
const norm = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const hash = value => createHash('sha256').update(value).digest('hex');
const header = value => norm(value).replace(/[^a-z0-9]/g, '');
const text = cell => typeof cell.value === 'object' && cell.value?.richText ? cell.value.richText.map(part => part.text).join('') : String(cell.value ?? '').trim();

function checkArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 10 * 1024 * 1024) throw new Error('Upload one .xlsx workbook of at most 10 MB.');
  // Check declared expanded sizes before loading the workbook into memory.
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0) throw new Error('The file is not a valid .xlsx workbook.');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16), total = 0;
  if (count > 2000) throw new Error('Workbook contains too many archive entries.');
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Workbook archive is invalid or unsupported.');
    total += buffer.readUInt32LE(offset + 24);
    if (total > 40 * 1024 * 1024) throw new Error('Workbook expanded size exceeds 40 MB.');
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

function numericReader(sheet) {
  const memo = new Map(), visiting = new Set();
  function read(address, depth = 0) {
    address = address.replace(/\$/g, '').toUpperCase();
    if (depth > 40 || visiting.has(address)) throw new Error('Circular or excessively nested formula at ' + address);
    if (memo.has(address)) return memo.get(address);
    const cell = sheet.getCell(address);
    let result;
    if (cell.formula) {
      visiting.add(address);
      try { result = evaluate(cell.formula.replace(/^=/, ''), depth + 1); }
      finally { visiting.delete(address); }
    } else {
      const value = cell.value;
      if (value == null || value === '') result = null;
      else if (typeof value === 'number') result = value;
      else if (typeof value === 'string' && /^(?:RM\s*|MYR\s*)?\d+(?:,\d{3})*(?:\.\d+)?$/i.test(value.trim())) result = Number(value.trim().replace(/^(RM|MYR)\s*/i, '').replace(/,/g, ''));
      else throw new Error('Expected a numeric cost at ' + address);
    }
    if (result != null && !Number.isFinite(result)) throw new Error('Non-finite formula result at ' + address);
    memo.set(address, result);
    return result;
  }
  function evaluate(formula, depth) {
    if (formula.length > 1000) throw new Error('Formula is too long.');
    const tokens = formula.match(/\$?[A-Za-z]{1,3}\$?[1-9]\d*|[A-Za-z]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[+\-*/(),]/g) || [];
    if (tokens.join('').toUpperCase() !== formula.replace(/\s/g, '').toUpperCase() || tokens.length > 250) throw new Error('Unsupported formula: ' + formula);
    let index = 0, nesting = 0;
    function factor() {
      if (++nesting > 40) throw new Error('Formula nesting is too deep.');
      try {
        const token = tokens[index++];
        if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * factor();
        if (token === '(') { const value = expression(); if (tokens[index++] !== ')') throw new Error('Unclosed formula parentheses.'); return value; }
        if (/^\$?[A-Za-z]{1,3}\$?[1-9]\d*$/.test(token || '')) return read(token, depth) ?? 0;
        if (/^(SUM|MIN|MAX)$/i.test(token || '')) {
          if (tokens[index++] !== '(') throw new Error('Invalid formula function.');
          const values = [expression()];
          while (tokens[index] === ',') { index++; values.push(expression()); }
          if (tokens[index++] !== ')') throw new Error('Invalid formula arguments.');
          return token.toUpperCase() === 'SUM' ? values.reduce((a, b) => a + b, 0) : token.toUpperCase() === 'MIN' ? Math.min(...values) : Math.max(...values);
        }
        if (token != null && /^\d|^\.\d/.test(token)) return Number(token);
        throw new Error('Unsupported formula: ' + formula);
      } finally { nesting--; }
    }
    function term() { let value = factor(); while (['*', '/'].includes(tokens[index])) { const op = tokens[index++], next = factor(); value = op === '*' ? value * next : value / next; } return value; }
    function expression() { let value = term(); while (['+', '-'].includes(tokens[index])) { const op = tokens[index++], next = term(); value = op === '+' ? value + next : value - next; } return value; }
    const value = expression();
    if (index !== tokens.length || !Number.isFinite(value)) throw new Error('Invalid formula result.');
    return value;
  }
  return read;
}

async function parseWorkbook(buffer) {
  checkArchive(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('Equipment');
  if (!sheet) throw new Error('Required worksheet "Equipment" was not found.');
  if (sheet.rowCount > 5000 || sheet.columnCount > 100) throw new Error('Equipment worksheet exceeds 5,000 rows or 100 columns.');
  let headerRow = 0, columns;
  for (let r = 1; r <= Math.min(sheet.rowCount, 30); r++) {
    const values = sheet.getRow(r).values.map(value => header(typeof value === 'object' ? '' : value));
    if (['no', 'description', 'uom', 'quantity', 'total'].every(name => values.includes(name))) {
      headerRow = r;
      columns = Object.fromEntries(['no', 'description', 'uom', 'quantity', 'total'].map(name => [name, values.indexOf(name)]));
      if (Object.keys(columns).some(name => values.filter(value => value === name).length !== 1)) throw new Error('Duplicate Equipment headers.');
      break;
    }
  }
  if (!headerRow) throw new Error('Equipment headers No., Description, UOM, Quantity and Total are required.');
  const second = sheet.getRow(headerRow + 1).values.map(value => header(typeof value === 'object' ? '' : value));
  const pairs = [];
  for (let slot = 1; slot <= 5; slot++) {
    const costName = 'cost' + slot + 'rm', supplierName = 'supplier' + slot;
    if (second.filter(value => value === costName).length !== 1 || second.filter(value => value === supplierName).length !== 1) throw new Error('Cost ' + slot + ' (RM) and Supplier ' + slot + ' headers are required and must be unique.');
    pairs.push({slot, cost: second.indexOf(costName), supplier: second.indexOf(supplierName)});
  }
  const number = numericReader(sheet), lines = [], warnings = [], seen = new Map(), quantities = new Map();
  for (let r = headerRow + 2; r <= sheet.rowCount; r++) {
    const description = text(sheet.getCell(r, columns.description));
    const no = text(sheet.getCell(r, columns.no)), uom = text(sheet.getCell(r, columns.uom));
    const hasCost = pairs.some(pair => sheet.getCell(r, pair.cost).value != null);
    if (!description && !no && !uom && !hasCost) continue;
    const errors = [], quotes = [], source = {};
    for (let c = 1; c <= sheet.columnCount; c++) {
      const cell = sheet.getCell(r, c);
      if (cell.value != null) source[cell.address] = {value: cell.value, formula: cell.formula || null, result: cell.result ?? null, numberFormat: cell.numFmt || null};
    }
    const match = description.match(/^(.*?)\s+-\s+(Mob\s*&\s*Demob\s*-\s*Per Unit|Rental\s*-\s*24\s*hrs\/day|Rental\s*-\s*7\s*days\/week|Rental\s*-\s*30\s*days\/month)\s*$/i);
    const equipment = match ? match[1].trim() : description;
    const suffix = match ? norm(match[2]).replace(/\s/g, '') : '';
    const chargeType = suffix.startsWith('mob') ? 'Mobilisation / demobilisation' : suffix.includes('24hrs') ? 'Daily (24 hrs/day)' : suffix.includes('7days') ? 'Weekly (7 days/week)' : suffix.includes('30days') ? 'Monthly (30 days/month)' : '';
    if (!match || !equipment) errors.push('Description must identify equipment and one of the four supported charge types.');
    if (!uom) errors.push('UOM is required.');
    let quantity = null;
    try { quantity = number(sheet.getCell(r, columns.quantity).address); if (quantity == null || quantity <= 0) errors.push('Quantity must be positive.'); }
    catch (e) { errors.push(e.message); }
    const itemKey = hash(JSON.stringify([norm(equipment), norm(chargeType), norm(uom)]));
    if (quantities.has(itemKey) && quantities.get(itemKey) !== quantity) errors.push('Conflicting quantities for the same equipment, charge type and UOM.');
    else quantities.set(itemKey, quantity);
    for (const pair of pairs) {
      const costCell = sheet.getCell(r, pair.cost), supplierCell = sheet.getCell(r, pair.supplier);
      const supplier = text(supplierCell);
      if (costCell.value == null && !supplier) continue;
      try {
        if (!supplier || typeof supplierCell.value === 'object' && !supplierCell.value?.richText) throw new Error('A supplier name is required for ' + costCell.address);
        const cost = number(costCell.address);
        if (cost != null && (cost < 0 || !Number.isSafeInteger(Math.round(cost * 100)) || Math.abs(cost * 100 - Math.round(cost * 100)) > 0.00001)) throw new Error('Use a nonnegative RM cost with at most two decimal places at ' + costCell.address);
        const rateMinor = cost == null ? null : Math.round(cost * 100);
        const quoteKey = hash(JSON.stringify([itemKey, norm(supplier)]));
        const quote = {quoteKey, supplier, rateMinor, slot: pair.slot, costCell: costCell.address};
        if (seen.has(quoteKey)) {
          if (seen.get(quoteKey) !== rateMinor) errors.push('Conflicting costs for the same equipment, charge type, UOM and supplier.');
          else { warnings.push('Repeated identical quotation at row ' + r + ', supplier ' + supplier + ' will be skipped.'); continue; }
        } else seen.set(quoteKey, rateMinor);
        if (costCell.formula && typeof costCell.result === 'number' && Math.abs(costCell.result - cost) > .000001) warnings.push(costCell.address + ': cached Excel result differs; the formula was recalculated.');
        quotes.push(quote);
      } catch (e) { errors.push(e.message); }
    }
    const positive = quotes.filter(quote => quote.rateMinor > 0).map(quote => quote.rateMinor);
    lines.push({rowNumber: r, no, itemKey, equipment, description, chargeType, uom, quantity, quotes, source, errors, lowestMinor: positive.length ? Math.min(...positive) : null});
  }
  if (!lines.length) throw new Error('No equipment rate rows were found.');
  return {lines, warnings, sheets: workbook.worksheets.map(sheet => ({name: sheet.name, rows: sheet.rowCount, columns: sheet.columnCount})), headerRow, pairs};
}
module.exports = {parseWorkbook, norm, hash};
