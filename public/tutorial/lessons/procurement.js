/* Lesson 7: Supplier PO, Customer PO and Sourcing vs Quotation performance. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var IN = (T.captured && T.captured.inputs) || {};
  var NOTE = IN.followUp || '';
  var LATE_PO = 'SPO-DEMO-002';
  var notePath = T.captured && T.captured.saves && T.captured.saves['supplier-note'] ? T.captured.saves['supplier-note'].path : '';
  function dialogOpen() { var d = document.getElementById('spp-delivery-dialog'); return !!(d && d.open); }

  T.lesson({
    id: 'procurement',
    group: t('Performance', 'Prestasi'),
    title: t('Supplier PO, customer PO and sourcing', 'PO pembekal, PO pelanggan dan perolehan'),
    summary: t('Filter supplier POs by PIC, add a follow up remark on a late PO, check which customer POs have no supplier PO yet, and read sourcing workload.',
      'Tapis PO pembekal mengikut PIC, tambah catatan susulan pada PO lewat, semak PO pelanggan yang belum ada PO pembekal, dan baca beban kerja perolehan.'),
    minutes: 10,
    startView: 'dashboard',
    steps: [
      {
        id: 'open-spp',
        title: t('Open Supplier PO Performance', 'Buka Supplier PO Performance'),
        body: t('Click **Supplier PO Performance** in the sidebar. It tracks delivery of every PO we place with suppliers, from the PO Monitoring workbook procurement uploads.', 'Klik **Supplier PO Performance** dalam bar sisi. Ia menjejak penghantaran setiap PO yang kita buat dengan pembekal, daripada buku kerja PO Monitoring yang dimuat naik oleh perolehan.'),
        target: '.ni[data-v="supplier-po-performance"]',
        page: 'supplier-po-performance',
        check: { kind: 'view' }
      },
      {
        id: 'pic-filter',
        title: t('Filter by PIC', 'Tapis mengikut PIC'),
        body: t('Set **Procurement PIC** to **Lim Wei Ken**.', 'Tetapkan **Procurement PIC** kepada **Lim Wei Ken**.'),
        target: '#spp-pic',
        page: 'supplier-po-performance',
        check: { kind: 'dom', test: function () { return L.val('#spp-pic') === 'Lim Wei Ken'; } }
      },
      {
        id: 'pic-count',
        title: t('Read the workload', 'Baca beban kerja'),
        body: t('How many supplier POs does **Lim Wei Ken** handle?', 'Berapa banyak PO pembekal yang dikendalikan oleh **Lim Wei Ken**?'),
        target: '#spp-kpis',
        page: 'supplier-po-performance',
        check: {
          kind: 'choice',
          options: [t('2', '2'), t('3', '3'), t('5', '5')],
          correct: 0,
          why: t('Read Total Supplier POs after the filter: every card and chart follows the filters.', 'Baca Total Supplier POs selepas penapis: setiap kad dan carta mengikut penapis.')
        },
        answer: t('Two: ' + LATE_PO + ' and SPO-DEMO-004.', 'Dua: ' + LATE_PO + ' dan SPO-DEMO-004.')
      },
      {
        id: 'show-supplier-orders',
        title: t('Show the orders', 'Paparkan pesanan'),
        body: t('Expand **Supplier PO records** to see the filtered orders.', 'Buka **Supplier PO records** untuk melihat pesanan yang ditapis.'),
        target: '#spp-records-panel > summary',
        page: 'supplier-po-performance',
        check: { kind: 'dom', test: function () { return document.getElementById('spp-records-panel').open; } }
      },
      {
        id: 'open-details',
        title: t('Open a late PO', 'Buka PO yang lewat'),
        body: t('**' + LATE_PO + '** is past its expected delivery date. In **Supplier PO records**, press **View details / notes** on that row.', '**' + LATE_PO + '** telah melepasi tarikh jangkaan penghantaran. Dalam **Supplier PO records**, tekan **View details / notes** pada baris itu.'),
        target: { selector: '#spp-records tr', text: LATE_PO, then: '[data-po-details]' },
        page: 'supplier-po-performance',
        check: { kind: 'dom', test: function () { return dialogOpen() && L.has(L.text('#spp-delivery-po'), LATE_PO); } }
      },
      {
        id: 'add-remark',
        title: t('Record the follow up', 'Rekod susulan'),
        body: t('You called the supplier. Under **Add remark**, type:\n\n**' + NOTE + '**\n\nthen press **Save remark**. Remarks are kept in order with your name and the time, and management sees the latest one in the follow up list.',
          'Anda telah menelefon pembekal. Di bawah **Add remark**, taip:\n\n**' + NOTE + '**\n\nkemudian tekan **Save remark**. Catatan disimpan mengikut turutan dengan nama anda dan masa, dan pengurusan melihat yang terkini dalam senarai susulan.'),
        target: '#spp-note-form',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/supplier-po-performance\/records\/[^/]+\/notes$/,
          validate: function (req) {
            var b = req.body || {};
            return L.rules([
              [req.path === notePath, t('Add the remark on ' + LATE_PO + '.', 'Tambah catatan pada ' + LATE_PO + '.')],
              [L.norm(b.note) === L.norm(NOTE), t('Type the remark exactly as shown: ' + NOTE, 'Taip catatan tepat seperti yang ditunjukkan: ' + NOTE)]
            ]);
          }
        }
      },
      {
        id: 'close-details',
        title: t('Close the details', 'Tutup butiran'),
        body: t('Your remark is at the top of the history. Press **Cancel** to close the details.', 'Catatan anda berada di atas sejarah. Tekan **Cancel** untuk menutup butiran.'),
        target: '#spp-delivery-cancel',
        check: { kind: 'dom', test: function () { return !dialogOpen(); } }
      },
      {
        id: 'open-cpp',
        title: t('Open Customer PO Performance', 'Buka Customer PO Performance'),
        body: t('Click **Customer PO Performance** in the sidebar. It lists the POs our clients gave us, taken from won deals in Trading Performance.', 'Klik **Customer PO Performance** dalam bar sisi. Ia menyenaraikan PO yang diberi oleh pelanggan kita, diambil daripada urus niaga yang dimenangi dalam Trading Performance.'),
        target: '.ni[data-v="customer-po-performance"]',
        page: 'customer-po-performance',
        check: { kind: 'view' }
      },
      {
        id: 'show-breakdown',
        title: t('Open the supplier breakdown', 'Buka pecahan pembekal'),
        body: t('The page starts with customer jobs and their deadlines. Scroll down and expand **RFQ Awarded · Financial & supplier breakdown** to see the POs behind them.', 'Halaman ini bermula dengan kerja pelanggan dan tarikh akhirnya. Tatal ke bawah dan buka **RFQ Awarded · Financial & supplier breakdown** untuk melihat PO di sebaliknya.'),
        target: '#cj-financial > summary',
        page: 'customer-po-performance',
        check: { kind: 'dom', test: function () { return document.getElementById('cj-financial').open; } }
      },
      {
        id: 'not-linked',
        title: t('Which POs have no supplier PO?', 'PO manakah tiada PO pembekal?'),
        body: t('Look at **Customer PO delivery status**. How many customer POs are **not linked yet** to a supplier PO?', 'Lihat **Customer PO delivery status**. Berapa banyak PO pelanggan yang **belum dipautkan** kepada PO pembekal?'),
        target: '.cpp-delivery-panel',
        page: 'customer-po-performance',
        check: {
          kind: 'choice',
          options: [t('1', '1'), t('3', '3'), t('5', '5')],
          correct: 1,
          why: t('"Not linked yet" means no supplier PO in Supplier PO Performance carries that customer PO number.', '"Not linked yet" bermaksud tiada PO pembekal dalam Supplier PO Performance yang membawa nombor PO pelanggan itu.')
        },
        answer: t('Three. Ask procurement to record the customer PO number on the supplier PO so delivery can be tracked.', 'Tiga. Minta perolehan merekodkan nombor PO pelanggan pada PO pembekal supaya penghantaran boleh dijejak.')
      },
      {
        id: 'open-sourcing',
        title: t('Open Sourcing vs Quotation', 'Buka Sourcing vs Quotation'),
        body: t('Click **Sourcing vs Quotation Performance** in the sidebar. It compares RFx sourcing with the quotations we actually submitted.', 'Klik **Sourcing vs Quotation Performance** dalam bar sisi. Ia membandingkan perolehan RFx dengan sebut harga yang sebenarnya kita hantar.'),
        target: '.ni[data-v="sourcing-quotation-performance"]',
        page: 'sourcing-quotation-performance',
        check: { kind: 'view' }
      },
      {
        id: 'sq-pic',
        title: t('Filter by PIC', 'Tapis mengikut PIC'),
        body: t('Under **Reporting filters**, set **PIC** to **Lim Wei Ken**.', 'Di bawah **Reporting filters**, tetapkan **PIC** kepada **Lim Wei Ken**.'),
        target: '#sq-pic',
        page: 'sourcing-quotation-performance',
        check: { kind: 'dom', test: function () { return L.val('#sq-pic') === 'Lim Wei Ken'; } }
      },
      {
        id: 'sq-count',
        title: t('Count the RFx', 'Kira RFx'),
        body: t('How many RFx records does **Lim Wei Ken** have? The count is in the line above the filters.', 'Berapa banyak rekod RFx yang dimiliki oleh **Lim Wei Ken**? Kiraannya ada pada baris di atas penapis.'),
        target: '#v-sourcing-quotation-performance .sq-workspace',
        page: 'sourcing-quotation-performance',
        check: {
          kind: 'choice',
          options: [t('1', '1'), t('2', '2'), t('4', '4')],
          correct: 1,
          why: t('The line reads "X of 4 database records" and follows the filters.', 'Baris itu tertulis "X of 4 database records" dan mengikut penapis.')
        },
        answer: t('Two: RFX-DEMO-302 and RFX-DEMO-304.', 'Dua: RFX-DEMO-302 dan RFX-DEMO-304.')
      },
      L.wrapUp('You filtered supplier POs by PIC, recorded a follow up on a late PO, found customer POs that no supplier PO is linked to, and read sourcing workload by PIC. These screens are filled from Excel uploads, so keep the PO Monitoring and RFx workbooks up to date.',
        'Anda menapis PO pembekal mengikut PIC, merekod susulan pada PO lewat, menemui PO pelanggan yang tiada PO pembekal dipautkan, dan membaca beban kerja perolehan mengikut PIC. Skrin ini diisi daripada muat naik Excel, jadi pastikan buku kerja PO Monitoring dan RFx sentiasa dikemas kini.')
    ]
  });
})();
