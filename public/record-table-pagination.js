(function () {
  'use strict';
  // Call after rendering a filtered/sorted table. Row numbers stay continuous.
  window.paginateRecordTable = function (bodyId, label) {
    const body = document.getElementById(bodyId);
    if (!body) return;
    const scroll = body.closest('table').parentElement;
    const rows = Array.from(body.rows).filter(row => row.cells.length > 1);
    const pageSize = 10;
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    let page = 1;
    let nav = document.getElementById(bodyId + '-pagination');
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = bodyId + '-pagination';
      nav.setAttribute('aria-label', label + ' pages');
      nav.style.cssText = 'display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px;';
      scroll.after(nav);
    }
    nav.replaceChildren();
    const previous = document.createElement('button');
    const next = document.createElement('button');
    const status = document.createElement('span');
    previous.type = next.type = 'button';
    previous.className = next.className = 'ten-act-btn';
    previous.textContent = 'Previous';
    next.textContent = 'Next';
    previous.setAttribute('aria-label', label + ': previous page');
    next.setAttribute('aria-label', label + ': next page');
    previous.setAttribute('aria-controls', bodyId);
    next.setAttribute('aria-controls', bodyId);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    nav.append(previous, status, next);
    function show() {
      const start = (page - 1) * pageSize;
      rows.forEach((row, index) => {
        row.hidden = index < start || index >= start + pageSize;
        // Explicit display also protects against existing table CSS.
        row.style.display = row.hidden ? 'none' : '';
      });
      status.textContent = rows.length
        ? `Rows ${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length} · Page ${page} of ${pages}`
        : '0 records';
      previous.disabled = page === 1;
      next.disabled = page === pages;
      scroll.scrollTop = 0;
    }
    previous.onclick = () => { if (page > 1) { page--; show(); } };
    next.onclick = () => { if (page < pages) { page++; show(); } };
    show();
  };
})();
