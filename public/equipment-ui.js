(function(){
  'use strict';
  const directories = {
    'equipment-rates': { path: 'rates', title: 'Machinery & Equipment Rental Rate', columns: ['entity','equipment','category','supplier','billingUnit','rate','effectiveFrom','effectiveTo'] },
    'equipment-costs': { path: 'costs', title: 'Equipment Rental Cost Register', columns: ['entity','reference','equipment','supplier','project','rentalFrom','rentalTo','cost'] }
  };
  const records = {}, generations = {};
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function renderRows(view){
    const config = directories[view];
    const body = document.getElementById(view + '-rows');
    const search = document.getElementById(view + '-search').value.trim().toLowerCase();
    const entity = curEntity[view] || 'all';
    const visible = (records[view] || []).filter(row =>
      (entity === 'all' || row.entity === entity) &&
      (!search || config.columns.some(key => String(row[key] == null ? '' : row[key]).toLowerCase().includes(search))));
    document.getElementById(view + '-count').textContent = visible.length + ' records';
    body.innerHTML = visible.length ? visible.map(row => '<tr>' + config.columns.map(key => '<td>' + esc(row[key] == null ? '—' : key === 'entity' ? row[key].toUpperCase() : row[key]) + '</td>').join('') + '</tr>').join('') :
      '<tr><td class="equipment-empty" colspan="' + config.columns.length + '">' + (search ? 'No equipment records match your search.' : 'No equipment records for ' + (entity === 'all' ? 'the selected entities' : entity.toUpperCase()) + '. Excel imports will be available in a future update.') + '</td></tr>';
  }

  async function loadDirectory(view){
    if (!window.lenogCanView('equipment')) return;
    const generation = generations[view] = (generations[view] || 0) + 1;
    const body = document.getElementById(view + '-rows');
    const count = document.getElementById(view + '-count');
    records[view] = [];
    count.textContent = 'Loading records…';
    body.innerHTML = '<tr><td class="equipment-empty" colspan="8">Loading equipment records…</td></tr>';
    try {
      const response = await fetch('/api/equipment/' + directories[view].path + '?entity=' + encodeURIComponent(curEntity[view] || 'all'), {
        headers: {'X-User-Email': window.__LENOG_USER__.email}
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load equipment records.');
      if (generations[view] !== generation) return;
      records[view] = result.records;
      renderRows(view);
    } catch (error) {
      if (generations[view] !== generation) return;
      count.textContent = 'Records unavailable';
      body.innerHTML = '<tr><td class="equipment-empty" colspan="8">' + esc(error.message) + '</td></tr>';
    }
  }

  Object.entries(directories).forEach(([view, config]) => {
    curEntity[view] = 'all';
    TITLES[view] = config.title;
    RENDERERS[view] = () => loadDirectory(view);
    document.getElementById(view + '-search').addEventListener('input', () => {
      if (window.lenogCanView('equipment')) renderRows(view);
    });
    // An inactive drop target must also prevent the browser opening the file.
    const drop = document.getElementById(view + '-drop');
    ['dragover','drop'].forEach(event => drop.addEventListener(event, ev => ev.preventDefault()));
  });
})();
