/* Lesson 8: Reports. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var P = (T.captured && T.captured.posts && T.captured.posts['report-preview'] && T.captured.posts['report-preview'].body) || { type: 'monthly', year: new Date().getFullYear(), month: 10 };
  var MONTH = P.year + '-' + String(P.month).padStart(2, '0');
  function label(lang) {
    return new Date(Date.UTC(P.year, P.month - 1, 1)).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  var EN = label('en'), MS = label('ms');

  T.lesson({
    id: 'reports',
    group: t('Performance', 'Prestasi'),
    title: t('Management reports', 'Laporan pengurusan'),
    summary: t('Generate a monthly management report preview, read it, and find saved reports in Report History.',
      'Jana pratonton laporan pengurusan bulanan, membacanya, dan cari laporan tersimpan dalam Report History.'),
    minutes: 6,
    startView: 'dashboard',
    steps: [
      {
        id: 'open-reports',
        title: t('Open Reports', 'Buka Reports'),
        body: t('Click **Reports** in the sidebar. Reports pull Trading, Tender, Supplier PO, Customer PO and Sourcing figures into one management report.', 'Klik **Reports** dalam bar sisi. Laporan menarik angka Trading, Tender, Supplier PO, Customer PO dan Sourcing ke dalam satu laporan pengurusan.'),
        target: '.ni[data-v="reports"]',
        page: 'reports',
        check: { kind: 'view' }
      },
      {
        id: 'type',
        title: t('Choose the report type', 'Pilih jenis laporan'),
        body: t('Set **Report Type** to **Monthly Report**. Biweekly reports split a month into two halves.', 'Tetapkan **Report Type** kepada **Monthly Report**. Laporan dua minggu membahagikan bulan kepada dua bahagian.'),
        target: '#rep-type',
        page: 'reports',
        check: { kind: 'dom', test: function () { return L.val('#rep-type') === 'monthly'; } }
      },
      {
        id: 'month',
        title: t('Choose the period', 'Pilih tempoh'),
        body: t('Set the month to **' + EN + '**. The list under it shows which months have trading data.', 'Tetapkan bulan kepada **' + MS + '**. Senarai di bawahnya menunjukkan bulan yang mempunyai data dagangan.'),
        target: '#rep-month',
        page: 'reports',
        check: { kind: 'dom', test: function () { return L.val('#rep-month') === MONTH; } }
      },
      {
        id: 'generate',
        title: t('Generate the preview', 'Jana pratonton'),
        body: t('Leave **Trading Performance** ticked under **Include in report** (the other sections can stay as they are), then press **Generate Report**. A preview is not saved: it is worked out from the live figures.', 'Biarkan **Trading Performance** ditanda di bawah **Include in report** (bahagian lain boleh kekal seperti sedia ada), kemudian tekan **Generate Report**. Pratonton tidak disimpan: ia dikira daripada angka semasa.'),
        target: 'button[type="submit"][form="rep-form"]',
        page: 'reports',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/reports\/preview$/,
          validate: function (req) {
            var b = req.body || {};
            return L.rules([
              [b.type === 'monthly', t('Report Type should be Monthly Report.', 'Report Type sepatutnya Monthly Report.')],
              [Number(b.year) === P.year && Number(b.month) === P.month, t('The month should be ' + EN + '.', 'Bulan sepatutnya ' + MS + '.')],
              [Array.isArray(b.sections) && b.sections.indexOf('trading') >= 0, t('Keep Trading Performance ticked: the next question is about it.', 'Kekalkan Trading Performance ditanda: soalan seterusnya mengenainya.')]
            ]);
          }
        }
      },
      {
        id: 'read',
        title: t('Read the report', 'Baca laporan'),
        body: t('The report opens with an **Executive Overview**, then one section per area. In the **Trading Performance** section, what is the total trading value for ' + EN + '?', 'Laporan dibuka dengan **Executive Overview**, kemudian satu bahagian bagi setiap bidang. Dalam bahagian **Trading Performance**, berapakah jumlah nilai dagangan untuk ' + MS + '?'),
        target: '#rep-preview',
        page: 'reports',
        check: {
          kind: 'choice',
          options: [t('RM 61,000.00', 'RM 61,000.00'), t('RM 884,000.00', 'RM 884,000.00'), t('No trading this month', 'Tiada dagangan bulan ini')],
          correct: 0,
          why: t('A monthly report counts only won deals whose customer PO is dated in that month.', 'Laporan bulanan hanya mengira urus niaga menang yang PO pelanggannya bertarikh dalam bulan itu.')
        },
        answer: t('RM 61,000.00: the fire hoses order for Pengerang Terminal.', 'RM 61,000.00: pesanan hos kebakaran untuk Pengerang Terminal.')
      },
      {
        id: 'outputs',
        title: t('Saving and exporting', 'Menyimpan dan mengeksport'),
        body: t('Outside the tutorial, people with the right access press **Save as Draft**, add **Management remarks**, and **Finalize** the report, which locks it as a snapshot. **Print / Download PDF** and **Download Excel** give you a file to send. Saving and exports are switched off here.',
          'Di luar tutorial, mereka yang mempunyai akses yang betul menekan **Save as Draft**, menambah **Management remarks**, dan **Finalize** laporan, yang menguncinya sebagai rakaman. **Print / Download PDF** dan **Download Excel** memberi anda fail untuk dihantar. Menyimpan dan eksport dimatikan di sini.'),
        target: ['#rep-preview [data-rep-action="pdf"]', '#rep-download-pdf'],
        page: 'reports',
        check: { kind: 'next' }
      },
      {
        id: 'history',
        title: t('Report History', 'Sejarah laporan'),
        body: t('Click the **Report History** tab. Saved drafts and final reports are listed here, with filters by type, status, entity and year.', 'Klik tab **Report History**. Draf tersimpan dan laporan muktamad disenaraikan di sini, dengan penapis mengikut jenis, status, entiti dan tahun.'),
        target: '#rep-tab-history',
        page: 'reports',
        check: { kind: 'dom', test: function () { var b = L.$('#rep-tab-history'); return !!(b && b.getAttribute('aria-selected') === 'true'); } }
      },
      L.wrapUp('You generated a monthly report preview for ' + EN + ', read its trading figure, and found Report History. A preview is worked out from the live figures each time; a finalized report keeps the figures it had when it was finalized.',
        'Anda menjana pratonton laporan bulanan untuk ' + MS + ', membaca angka dagangannya, dan menemui Report History. Pratonton dikira daripada angka semasa setiap kali; laporan muktamad mengekalkan angka semasa ia dimuktamadkan.')
    ]
  });
})();
