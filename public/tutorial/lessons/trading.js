/* Lesson 6: Trading performance and PO margin. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var TRADING = L.overlayPlace('t-overlay', 'openTradingView');
  function entityIs(e) { return !!L.$('#t-overlay .t-efp.active[data-te="' + e + '"]'); }

  T.lesson({
    id: 'trading',
    group: t('Performance', 'Prestasi'),
    title: t('Trading performance and PO margin', 'Prestasi dagangan dan margin PO'),
    summary: t('Read the trading win rate, compare companies, find the top client and read the estimated margin on customer POs.',
      'Baca kadar kemenangan dagangan, bandingkan syarikat, cari pelanggan utama dan baca anggaran margin pada PO pelanggan.'),
    minutes: 8,
    startView: 'dashboard',
    steps: [
      {
        id: 'open-trading',
        title: t('Open Trading Performance', 'Buka Trading Performance'),
        body: t('Click **Trading Performance** in the sidebar. It is built from the trading quotation register: every quote, won or lost.', 'Klik **Trading Performance** dalam bar sisi. Ia dibina daripada daftar sebut harga dagangan: setiap sebut harga, menang atau kalah.'),
        target: '#nav-trading',
        page: TRADING,
        check: { kind: 'view' }
      },
      {
        id: 'win-rate',
        title: t('Read the headline', 'Baca angka utama'),
        body: t('With **All entities** selected, what is the **trading win rate**?', 'Dengan **All entities** dipilih, berapakah **kadar kemenangan dagangan**?'),
        target: '#t-kpis',
        page: TRADING,
        check: {
          kind: 'choice',
          options: [t('50%', '50%'), t('63%', '63%'), t('100%', '100%')],
          correct: 1,
          why: t('Win rate is deals won divided by deals won and lost: 5 of 8.', 'Kadar kemenangan ialah urus niaga menang dibahagi menang dan kalah: 5 daripada 8.')
        },
        answer: t('63%: 5 won and 3 lost.', '63%: 5 menang dan 3 kalah.')
      },
      {
        id: 'filter-lsk',
        title: t('Look at one company', 'Lihat satu syarikat'),
        body: t('Click the **LSK** filter at the top.', 'Klik penapis **LSK** di bahagian atas.'),
        target: '#t-overlay .t-efp[data-te="lsk"]',
        page: TRADING,
        check: { kind: 'dom', test: function () { return entityIs('lsk'); } }
      },
      {
        id: 'lsk-rate',
        title: t('LSK on its own', 'LSK sahaja'),
        body: t('What is **LSK**\'s trading win rate?', 'Berapakah kadar kemenangan dagangan **LSK**?'),
        target: '#t-kpis',
        page: TRADING,
        check: {
          kind: 'choice',
          options: [t('50%', '50%'), t('63%', '63%'), t('0%', '0%')],
          correct: 0,
          why: t('Every figure on this screen follows the entity filter.', 'Setiap angka pada skrin ini mengikut penapis entiti.')
        },
        answer: t('50%: LSK won the marine hoses and lost the gaskets.', '50%: LSK menang hos marin dan kalah gasket.')
      },
      {
        id: 'back-all',
        title: t('Back to the whole group', 'Kembali kepada seluruh kumpulan'),
        body: t('Click **All entities** again.', 'Klik **All entities** semula.'),
        target: '#t-overlay .t-efp[data-te="all"]',
        page: TRADING,
        check: { kind: 'dom', test: function () { return entityIs('all'); } }
      },
      {
        id: 'top-client',
        title: t('Top client', 'Pelanggan utama'),
        body: t('Scroll to **Top trading clients / end users**. Which client brings the most won value?', 'Tatal ke **Top trading clients / end users**. Pelanggan manakah membawa nilai kemenangan tertinggi?'),
        target: '#t-client-table-body',
        page: TRADING,
        check: {
          kind: 'choice',
          options: [t('Borneo Gas Terminal', 'Borneo Gas Terminal'), t('Pengerang Terminal', 'Pengerang Terminal'), t('Petrolux Refining', 'Petrolux Refining')],
          correct: 2,
          why: t('The table is ranked by won value, not by number of deals.', 'Jadual disusun mengikut nilai kemenangan, bukan bilangan urus niaga.')
        },
        answer: t('Petrolux Refining: RM 472,000, 53.4% of won value.', 'Petrolux Refining: RM 472,000, 53.4% daripada nilai kemenangan.')
      },
      {
        id: 'margin',
        title: t('Trading PO margin', 'Margin PO dagangan'),
        body: t('Scroll to **Trading PO Margin Analysis**. It matches each customer PO to the supplier POs bought for it.\n\n**Estimated Margin (Provisional)** uses the stored amounts as they are. **Verified Margin** counts a PO only once its amounts, currency and tax are confirmed. What is the **Estimated Gross Profit** for all entities?',
          'Tatal ke **Trading PO Margin Analysis**. Ia memadankan setiap PO pelanggan dengan PO pembekal yang dibeli untuknya.\n\n**Estimated Margin (Provisional)** menggunakan amaun tersimpan seadanya. **Verified Margin** mengira PO hanya apabila amaun, mata wang dan cukainya disahkan. Berapakah **Estimated Gross Profit** untuk semua entiti?'),
        target: '#trading-po-margin .po-margin-cards',
        page: TRADING,
        check: {
          kind: 'choice',
          options: [t('RM 884,000.00', 'RM 884,000.00'), t('RM 724,880.00', 'RM 724,880.00'), t('RM 159,120.00', 'RM 159,120.00')],
          correct: 2,
          why: t('Gross profit is eligible sales less eligible supplier costs.', 'Untung kasar ialah jualan layak tolak kos pembekal layak.')
        },
        answer: t('RM 159,120.00: sales RM 884,000.00 less supplier costs RM 724,880.00, an 18% margin.', 'RM 159,120.00: jualan RM 884,000.00 tolak kos pembekal RM 724,880.00, margin 18%.')
      },
      L.wrapUp('You read the trading win rate for the group and for one company, found the top client and read the estimated PO margin. Trading figures come from the quotation register, so they are only as good as the won and lost status recorded there.',
        'Anda membaca kadar kemenangan dagangan untuk kumpulan dan untuk satu syarikat, menemui pelanggan utama dan membaca anggaran margin PO. Angka dagangan datang daripada daftar sebut harga, jadi ketepatannya bergantung pada status menang dan kalah yang direkodkan di sana.')
    ]
  });
})();
