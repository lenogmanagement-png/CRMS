(function(){
  'use strict';
  const el = id => document.getElementById('equipment-rates-' + id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => value == null ? 'Not quoted' : 'RM ' + (value / 100).toLocaleString('en-MY', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const canEdit = () => window.lenogCanEdit('equipment');
  const chargeTypes = ['Mobilisation / demobilisation', 'Daily (24 hrs/day)', 'Weekly (7 days/week)', 'Monthly (30 days/month)'];
  let records = [], preview = null, generation = 0, loadGeneration = 0, importing = false, reading = false, editing = null, saving = false;
  function status(message, error = false) { el('status').textContent = message; el('status').classList.toggle('error', error); }
  async function api(path, options = {}) {
    const response = await fetch('/api/equipment/rates' + path, {...options, headers: {'X-User-Email': window.__LENOG_USER__?.email || '', ...options.headers}});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Equipment rate request failed (' + response.status + ').');
    return result;
  }
  function quotation(quote, withAction = false) {
    const displayRate = withAction && quote.action === 'retained' ? quote.previousRateMinor : quote.rateMinor;
    return '<div class="equipment-quote' + (!(displayRate > 0) ? ' equipment-unavailable' : '') + '"><b>' + esc(quote.supplier) + '</b>: ' + esc(money(displayRate)) +
      (!(displayRate > 0) ? ' · unavailable' : '') + (withAction ? ' · ' + esc(quote.action) + (['changed', 'retained'].includes(quote.action) ? (quote.action === 'retained' ? ' (blank source price)' : ' (was ' + esc(money(quote.previousRateMinor)) + ')') : '') : ' · v' + quote.version + '<br><small>Effective ' + esc(quote.effectiveDate) + '</small>') + '</div>';
  }
  function render() {
    const query = el('search').value.trim().toLowerCase();
    const supplier = el('supplier').value, charge = el('charge').value, availability = el('availability').value;
    const period = chargeTypes.indexOf(charge);
    const visible = records.filter(row => {
      const rates = period < 0 ? row.rates : [row.rates[period]];
      return (!supplier || row.supplier === supplier) && (!charge || row.versions[period] != null || !row.supplier) &&
        (!availability || (availability === 'available' ? rates.some(rate => rate > 0) : !rates.some(rate => rate > 0))) &&
        (!query || [row.equipment, row.supplier, row.uom, ...row.rates.map(money), ...chargeTypes].join(' ').toLowerCase().includes(query));
    });
    el('count').textContent = visible.length + ' of ' + records.length + ' supplier records · shared across all entities';
    el('add').disabled = !canEdit();
    el('rows').innerHTML = visible.length ? visible.map(row => '<tr><td>' + row.no + '</td><td>' + esc(row.supplier || 'Not quoted') + '</td><td>' + esc(row.equipment) + '</td><td>' + esc(row.uom) + '</td>' + row.rates.map((rate, i) => '<td' + (rate > 0 && rate === row.lowest[i] ? ' class="equipment-lowest"' : '') + '>' + esc(money(rate)) + (rate > 0 && rate === row.lowest[i] ? '<br><small>Lowest available</small>' : '') + '</td>').join('') + '<td>' + (canEdit() && row.supplier ? '<button class="ten-act-btn equipment-edit-only" data-rate-edit="' + row.id + '">Edit</button> ' : '') + '<button class="ten-act-btn" data-rate-history="' + row.id + '">View history</button></td></tr>').join('') : '<tr><td class="equipment-empty" colspan="9">' + (query || supplier || charge || availability ? 'No equipment rates match your search or filters.' : 'No equipment rates saved yet.') + '</td></tr>';
  }
  function filterOptions() {
    for (const [id, label, values] of [
      ['supplier', 'All suppliers', records.map(row => row.supplier).filter(Boolean)],
      ['charge', 'All charge types', chargeTypes]
    ]) {
      const selected = el(id).value;
      const options = [...new Set(values)].sort((a, b) => a.localeCompare(b));
      el(id).innerHTML = '<option value="">' + label + '</option>' + options.map(value => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join('');
      el(id).value = options.includes(selected) ? selected : '';
    }
  }
  async function load() {
    if (!window.lenogCanView('equipment')) return;
    const own = ++loadGeneration;
    el('count').textContent = 'Loading rates…';
    try {
      const [data, history] = await Promise.all([api(''), api('/imports')]);
      if (own !== loadGeneration) return;
      records = data.rentalRecords; filterOptions(); render();
      el('imports').innerHTML = history.imports.length ? history.imports.map(i => '<tr><td>' + esc(i.filename) + '</td><td>' + esc(i.uploadedAt.replace('T', ' ').replace('Z', '')) + '</td><td>' + esc(i.effectiveDate) + '</td><td>' + esc(i.userEmail) + '</td><td>' + i.summary.newItems + ' new lines · ' + i.summary.newQuotes + ' new quotes · ' + i.summary.changedQuotes + ' changes · ' + i.summary.unchangedQuotes + ' unchanged</td><td><button class="ten-act-btn" data-rate-download="' + esc(i.id) + '">Download</button></td></tr>').join('') : '<tr><td class="equipment-empty" colspan="6">No imports yet.</td></tr>';
    } catch (error) {
      if (own !== loadGeneration) return;
      records = [];
      el('count').textContent = 'Rates unavailable';
      el('rows').innerHTML = '<tr><td class="equipment-empty" colspan="9">' + esc(error.message) + '</td></tr>';
      el('imports').innerHTML = '<tr><td class="equipment-empty" colspan="6">Could not load import history. Use Refresh to retry.</td></tr>';
    }
  }
  async function discard() {
    const old = preview; preview = null; generation++;
    el('preview').hidden = true; el('confirm').disabled = true;
    if (old?.token) await api('/preview/' + encodeURIComponent(old.token), {method: 'DELETE'}).catch(() => {});
  }
  function lock(busy) { el('file').disabled = busy || !canEdit(); el('cancel').disabled = busy; el('confirm').disabled = busy || !canEdit() || !preview?.token; el('drop').setAttribute('aria-disabled', String(busy || !canEdit())); }
  async function readFile(file) {
    if (!canEdit() || importing || reading) return;
    reading = true; lock(true);
    await discard();
    if (!file) { reading = false; lock(false); return; }
    if (!/\.xlsx$/i.test(file.name) || file.size > 10 * 1024 * 1024) { reading = false; lock(false); status('Select one .xlsx workbook of at most 10 MB.', true); return; }
    const own = generation;
    status('Validating ' + file.name + '…');
    try {
      const result = await api('/preview', {method: 'POST', headers: {'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name)}, body: file});
      if (own !== generation) { if (result.token) await api('/preview/' + result.token, {method: 'DELETE'}); return; }
      preview = result;
      const s = result.summary;
      el('preview-summary').textContent = s.rows + ' source rows · ' + s.newItems + ' new rate lines · ' + s.newQuotes + ' new quotations · ' + s.changedQuotes + ' price changes · ' + s.unchangedQuotes + ' unchanged · ' + s.unavailable + ' unavailable · ' + s.invalid + ' invalid rows';
      el('preview-date').textContent = 'Shared across LSB, LSK and SP · Effective ' + result.effectiveDate + ' · Uploaded ' + result.uploadedAt + '. RM0 is preserved and excluded from comparisons. Blank or omitted prices retain saved quotations. Lowest prices show the result after import, including retained quotations; changed prices retain their history.';
      el('preview-warnings').textContent = result.warnings.join('\n');
      el('preview-rows').innerHTML = result.rows.map(row => '<tr><td>' + row.rowNumber + '</td><td>' + esc(row.equipment) + '</td><td>' + esc(row.chargeType) + ' / ' + esc(row.uom) + '</td><td>' + (row.quotes.map(q => quotation(q, true)).join('') || 'No supplier quotations') + '</td><td>' + esc(row.lowestMinor == null ? 'Unavailable' : money(row.lowestMinor)) + '</td><td>' + esc(row.errors.join('; ') || 'Valid') + '</td></tr>').join('');
      el('preview').hidden = false;
      status(s.invalid ? 'Correct the invalid rows in Excel, then upload again. Nothing has been saved.' : 'Preview ready. Review the supplier quotations before confirming. Nothing has been saved.', !!s.invalid);
    } catch (error) { status(error.message, true); }
    finally { reading = false; lock(false); }
  }
  async function confirm() {
    if (!canEdit() || !preview?.token || importing || reading) return;
    importing = true; lock(true); status('Saving equipment rates…');
    try {
      const result = await api('/import', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token: preview.token, confirm: true})});
      preview = null; generation++; el('preview').hidden = true;
      records = result.rentalRecords; filterOptions(); render(); await load();
      const s = result.summary;
      status('Import saved: ' + s.newItems + ' new rate lines · ' + s.newQuotes + ' new quotations · ' + s.changedQuotes + ' price changes · ' + s.unchangedQuotes + ' unchanged. Historical prices and the original workbook are retained.');
    } catch (error) { status(error.message, true); }
    finally { importing = false; lock(false); }
  }
  async function showHistory(id) {
    el('history-content').textContent = 'Loading supplier history…'; el('history').showModal();
    const row = records.find(row => row.id === id);
    el('history-title').textContent = row ? row.equipment + ' · ' + (row.supplier || 'No supplier') : 'Supplier price history';
    try {
      const results = await Promise.all(row.itemIds.map(itemId => api('/' + encodeURIComponent(itemId) + '/history')));
      const normalized = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
      const versions = results.flatMap(result => result.versions).filter(v => !row.supplier || normalized(v.supplier) === normalized(row.supplier));
      el('history-content').innerHTML = versions.length ? versions.map(v => '<details><summary>' + esc(v.supplier) + ' · ' + esc(v.chargeType) + ' · v' + v.version + ' · ' + esc(money(v.rateMinor)) + ' · effective ' + esc(v.effectiveDate) + '</summary><p>Changed ' + esc(v.uploadedAt) + ' by ' + esc(v.changedBy) + ' · ' + esc(v.filename) + '</p><pre>' + esc(JSON.stringify(v.source, null, 2)) + '</pre></details>').join('') : 'No supplier quotation versions. Original row values remain in the retained import workbook.';
    } catch (error) { el('history-content').textContent = error.message; }
  }
  function openEditor(id) {
    if (!canEdit()) return;
    editing = id ? records.find(row => row.id === id) : null;
    el('form').reset(); el('editor-error').textContent = '';
    el('editor-title').textContent = editing ? 'Edit Equipment Rates' : 'Add Equipment';
    for (const field of ['supplier', 'equipment', 'uom']) {
      el('input-' + field).value = editing?.[field] || '';
      el('input-' + field).readOnly = !!editing;
    }
    for (let i = 0; i < 4; i++) el('input-' + i).value = editing?.rates[i] == null ? '' : (editing.rates[i] / 100).toFixed(2);
    el('editor').showModal();
  }
  async function save(event) {
    event.preventDefault();
    if (saving || !canEdit() || !el('form').reportValidity()) return;
    saving = true; el('save').disabled = true; el('editor-cancel').disabled = true;
    const input = {rates: [0, 1, 2, 3].map(i => el('input-' + i).value || null)};
    for (const field of ['supplier', 'equipment', 'uom']) input[field] = el('input-' + field).value.trim();
    if (editing) input.revision = editing.revision;
    try {
      const result = await api('/records' + (editing ? '/' + editing.id : ''), {method: editing ? 'PUT' : 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(input)});
      loadGeneration++; records = result.rentalRecords; filterOptions(); render(); el('editor').close();
      status(result.changed ? 'Equipment saved. Rates and revision history are synchronized.' : 'No changes to save.');
    } catch (error) { el('editor-error').textContent = error.message; }
    finally { saving = false; el('save').disabled = false; el('editor-cancel').disabled = false; }
  }
  async function download(id) {
    try {
      const response = await fetch('/api/equipment/rates/imports/' + encodeURIComponent(id) + '/workbook', {headers: {'X-User-Email': window.__LENOG_USER__.email}});
      if (!response.ok) throw new Error('Could not download the original workbook.');
      const url = URL.createObjectURL(await response.blob()), link = document.createElement('a');
      const filename = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''(.+)$/)?.[1];
      link.href = url; link.download = filename ? decodeURIComponent(filename) : 'Equipment-Rates.xlsx'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { status(error.message, true); }
  }
  SHARED.push('equipment-rates'); curEntity['equipment-rates'] = 'all';
  TITLES['equipment-rates'] = 'Machinery & Equipment Rental Rate'; RENDERERS['equipment-rates'] = load;
  el('search').addEventListener('input', render); el('refresh').addEventListener('click', load);
  ['supplier', 'charge', 'availability'].forEach(id => el(id).addEventListener('change', render));
  el('file').addEventListener('change', event => { readFile(event.target.files[0]); event.target.value = ''; });
  el('drop').addEventListener('dragover', event => { event.preventDefault(); if (canEdit() && !importing && !reading) el('drop').classList.add('dragging'); });
  el('drop').addEventListener('dragleave', () => el('drop').classList.remove('dragging'));
  el('drop').addEventListener('drop', event => { event.preventDefault(); el('drop').classList.remove('dragging'); if (event.dataTransfer.files.length !== 1) { status('Drop one workbook at a time.', true); return; } readFile(event.dataTransfer.files[0]); });
  el('confirm').addEventListener('click', confirm); el('cancel').addEventListener('click', () => { if (!importing) { discard(); status('Preview cancelled. Nothing was saved.'); } });
  el('rows').addEventListener('click', event => {
    const button = event.target.closest('[data-rate-history]'); if (button) showHistory(button.dataset.rateHistory);
    const edit = event.target.closest('[data-rate-edit]'); if (edit) openEditor(edit.dataset.rateEdit);
  });
  el('add').addEventListener('click', () => openEditor());
  el('form').addEventListener('submit', save);
  el('editor-cancel').addEventListener('click', () => { if (!saving) el('editor').close(); });
  el('editor').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  el('imports').addEventListener('click', event => { const button = event.target.closest('[data-rate-download]'); if (button) download(button.dataset.rateDownload); });
  el('history-close').addEventListener('click', () => el('history').close());
  function synchronize() {
    if (!document.hidden && document.getElementById('v-equipment-rates').classList.contains('active') && !saving && !importing && !reading) load();
  }
  window.addEventListener('focus', synchronize);
  setInterval(synchronize, 30000);
  lock(false);
})();
