/* Lesson 1: CRMS Basics. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;

  T.lesson({
    id: 'basics',
    group: t('Getting started', 'Permulaan'),
    title: t('CRMS Basics', 'Asas CRMS'),
    summary: t('Find your way around: the sidebar, shared resources, the entity filter, the dashboard and your profile.',
      'Kenali sistem: bar sisi, sumber dikongsi, penapis entiti, papan pemuka dan profil anda.'),
    minutes: 5,
    startView: 'dashboard',
    steps: [
      {
        id: 'welcome',
        title: t('Welcome to the CRMS tutorial', 'Selamat datang ke tutorial CRMS'),
        body: t('This is the real CRMS, running on **dummy data**. Nothing you do here is saved, so click freely.\n\nEach step tells you what to do and waits until you have done it. The orange ring shows where to click. If you get stuck, press **Show hint**. After three wrong tries the card shows the answer.',
          'Ini ialah CRMS sebenar yang menggunakan **data contoh**. Tiada apa yang anda lakukan di sini disimpan, jadi klik dengan bebas.\n\nSetiap langkah memberitahu apa yang perlu dilakukan dan menunggu sehingga anda melakukannya. Gelang jingga menunjukkan tempat untuk klik. Jika tersekat, tekan **Tunjuk petunjuk**. Selepas tiga percubaan salah, kad akan menunjukkan jawapannya.'),
        check: { kind: 'next' }
      },
      {
        id: 'open-clients',
        title: t('Open a module from the sidebar', 'Buka modul dari bar sisi'),
        body: t('The sidebar on the left lists every module you can use. Click **Clients**.', 'Bar sisi di sebelah kiri menyenaraikan setiap modul yang boleh anda gunakan. Klik **Clients**.'),
        target: '.ni[data-v="clients"]',
        page: 'clients',
        check: { kind: 'view' },
        hint: t('Clients is under "Shared resources" in the sidebar.', 'Clients berada di bawah "Shared resources" dalam bar sisi.')
      },
      {
        id: 'shared',
        title: t('Shared resources', 'Sumber dikongsi'),
        body: t('Clients and Contacts carry a **SHARED** tag, and the entity filter at the top is replaced by "Shared resource, all 3 entities". What does that mean?',
          'Clients dan Contacts mempunyai tanda **SHARED**, dan penapis entiti di atas digantikan dengan "Shared resource, all 3 entities". Apakah maksudnya?'),
        target: '#shared-sel-wrap',
        page: 'clients',
        check: {
          kind: 'choice',
          options: [
            t('Only LSB can see these records', 'Hanya LSB boleh melihat rekod ini'),
            t('LSB, LSK and SP all use the same client and contact list', 'LSB, LSK dan SP menggunakan senarai pelanggan dan kenalan yang sama'),
            t('The records are read only', 'Rekod ini hanya boleh dibaca'),
          ],
          correct: 1,
          why: t('Look at the badge where the entity filter usually is.', 'Lihat lencana di tempat penapis entiti biasanya berada.')
        },
        answer: t('All three entities share one list, so a client is registered once for the whole group.', 'Ketiga-tiga entiti berkongsi satu senarai, jadi pelanggan didaftarkan sekali untuk seluruh kumpulan.')
      },
      {
        id: 'dashboard',
        title: t('Back to the Dashboard', 'Kembali ke Papan Pemuka'),
        body: t('Click **Dashboard** at the top of the sidebar.', 'Klik **Dashboard** di bahagian atas bar sisi.'),
        target: '.ni[data-v="dashboard"]',
        page: 'dashboard',
        check: { kind: 'view' }
      },
      {
        id: 'entity-filter',
        title: t('Filter by entity', 'Tapis mengikut entiti'),
        body: t('Most modules can show one entity at a time. Click **LSK** in the entity filter at the top right.', 'Kebanyakan modul boleh menunjukkan satu entiti pada satu masa. Klik **LSK** pada penapis entiti di kanan atas.'),
        target: '.esp[data-e="lsk"]',
        page: 'dashboard',
        check: { kind: 'dom', test: function () { return L.view() === 'dashboard' && L.entity('dashboard') === 'lsk'; } },
        hint: t('The filter shows All, LSB, LSK and SP beside the word "Entity".', 'Penapis menunjukkan All, LSB, LSK dan SP di sebelah perkataan "Entity".')
      },
      {
        id: 'read-kpi',
        title: t('Read the dashboard', 'Baca papan pemuka'),
        body: t('The cards now show LSK only. What is the **pipeline value** for LSK?', 'Kad kini menunjukkan LSK sahaja. Berapakah **nilai saluran (pipeline value)** untuk LSK?'),
        target: '#dash-kpis',
        page: 'dashboard',
        check: {
          kind: 'choice',
          options: [t('RM 19.4M', 'RM 19.4M'), t('RM 6.4M', 'RM 6.4M'), t('RM 10.4M', 'RM 10.4M')],
          correct: 1,
          why: t('Make sure LSK is selected, then read the first card, "Pipeline value".', 'Pastikan LSK dipilih, kemudian baca kad pertama, "Pipeline value".')
        },
        answer: t('RM 6.4M: the two LSK opportunities, RM 4.5M and RM 1.9M.', 'RM 6.4M: dua peluang LSK, RM 4.5M dan RM 1.9M.')
      },
      {
        id: 'collapse',
        title: t('Make room on a small screen', 'Beri ruang pada skrin kecil'),
        body: t('The button at the top left of the header shrinks the sidebar to icons. Click it now.', 'Butang di kiri atas pengepala mengecilkan bar sisi kepada ikon. Klik sekarang.'),
        target: '#app-sb-toggle',
        check: { kind: 'dom', test: function () { var c = L.$('.crm'); return !!c && (c.classList.contains('sb-collapsed') || c.classList.contains('sb-open')); } }
      },
      {
        id: 'expand',
        title: t('Bring the sidebar back', 'Kembalikan bar sisi'),
        body: t('Click the same button again to show the full sidebar.', 'Klik butang yang sama sekali lagi untuk menunjukkan bar sisi penuh.'),
        target: '#app-sb-toggle',
        check: { kind: 'dom', test: function () { var c = L.$('.crm'); return !!c && !c.classList.contains('sb-collapsed'); } }
      },
      {
        id: 'profile',
        title: t('Your profile', 'Profil anda'),
        body: t('Click your name at the top right. The menu shows your email, your access and **Sign out**.', 'Klik nama anda di kanan atas. Menu menunjukkan e-mel anda, akses anda dan **Sign out**.'),
        target: '#app-user-btn',
        check: { kind: 'dom', test: function () { var m = L.$('#app-user-menu'); return !!m && !m.hidden; } }
      },
      L.wrapUp('You can now move around CRMS. **Home** at the top left takes you back to the LENOG Portal, and the **Tutorial** button beside it opens these lessons at any time.\n\nIn a real session the modules you see depend on your access. During a lesson every module is open.',
        'Anda kini boleh bergerak dalam CRMS. **Home** di kiri atas membawa anda kembali ke LENOG Portal, dan butang **Tutorial** di sebelahnya membuka pelajaran ini pada bila-bila masa.\n\nDalam sesi sebenar, modul yang anda lihat bergantung pada akses anda. Semasa pelajaran, setiap modul dibuka.')
    ]
  });
})();
