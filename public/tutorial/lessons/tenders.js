/* Lesson 4: Tenders, activities and client visits. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var ITB = 'Tank Farm Painting (DEMO)';
  var PENGERANG = 'Pengerang Terminal Sdn Bhd (DEMO)';
  function tender(list, ref) { return L.find(list, function (x) { return x.bbRef === ref; }); }
  function sorItem(t0) { return t0 && t0.checklist && L.find(t0.checklist.commercial, function (i) { return /schedule of rate \(priced\)/i.test(i.label); }); }
  // A tender's own fields, without its document checklist.
  function fields(t0) { var o = {}; for (var k in t0) if (k !== 'checklist') o[k] = t0[k]; return JSON.stringify(o); }

  T.lesson({
    id: 'tenders',
    group: t('Pipeline', 'Saluran jualan'),
    title: t('Tenders, activities and client visits', 'Tender, aktiviti dan lawatan pelanggan'),
    summary: t('Register a tender, work its document checklist, find overdue documents, read tender performance and log a client visit.',
      'Daftar tender, uruskan senarai semak dokumen, cari dokumen tertunggak, baca prestasi tender dan log lawatan pelanggan.'),
    minutes: 12,
    startView: 'tenders',
    steps: [
      {
        id: 'open-tenders',
        title: t('Open Tenders', 'Buka Tenders'),
        body: t('Click **Tenders** in the sidebar. Every invitation to bid (ITB) is registered here with a BB reference per company.', 'Klik **Tenders** dalam bar sisi. Setiap jemputan bida (ITB) didaftarkan di sini dengan rujukan BB bagi setiap syarikat.'),
        target: '.ni[data-v="tenders"]',
        page: 'tenders',
        check: { kind: 'view' }
      },
      {
        id: 'register-open',
        title: t('Register a tender', 'Daftar tender'),
        body: t('Press **Register tender**.', 'Tekan **Register tender**.'),
        target: '#v-tenders [onclick="openRegisterTender()"]',
        page: 'tenders',
        check: { kind: 'dom', test: function () { return L.overlay('reg-tender-modal'); } }
      },
      {
        id: 'register-save',
        title: t('Fill in the tender', 'Isi maklumat tender'),
        body: t('Enter these details, then press **Register tender**:\n\nRegistered company: **SP Pengerang Engineering (SP)**\nITB name: **' + ITB + '**\nEnd user / client: **' + PENGERANG + '**\nOwner: **Martin Prashant**\nClosing date: any date in the next month',
          'Masukkan butiran ini, kemudian tekan **Register tender**:\n\nSyarikat berdaftar: **SP Pengerang Engineering (SP)**\nNama ITB: **' + ITB + '**\nPengguna akhir / pelanggan: **' + PENGERANG + '**\nPemilik: **Martin Prashant**\nTarikh tutup: sebarang tarikh dalam sebulan akan datang'),
        target: '#reg-tender-modal .modal-box, #reg-tender-modal',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_tenders'),
          validate: function (req) {
            var x = L.find(L.next(req), function (y) { return L.has(y.itbName, 'tank farm painting'); });
            if (!x) return [t('No tender named "' + ITB + '" was registered.', 'Tiada tender bernama "' + ITB + '" didaftarkan.')];
            return L.rules([
              [x.eid === 'sp', t('Registered company should be SP Pengerang Engineering (SP).', 'Syarikat berdaftar sepatutnya SP Pengerang Engineering (SP).')],
              [L.has(x.client, 'pengerang terminal'), t('End user should be ' + PENGERANG + '.', 'Pengguna akhir sepatutnya ' + PENGERANG + '.')],
              [x.own === 'Martin Prashant', t('Owner should be Martin Prashant.', 'Pemilik sepatutnya Martin Prashant.')],
              [!!x.closeDate && x.closeDate >= T.day(0), t('The closing date should be in the future.', 'Tarikh tutup sepatutnya pada masa hadapan.')]
            ]);
          },
          onPass: function (req, res, memory) {
            var x = L.find(L.next(req), function (y) { return L.has(y.itbName, 'tank farm painting'); });
            memory.bbRef = x && x.bbRef;
          }
        },
        hint: t('A wrong registration is refused. Open the new tender from the list, correct it in the panel and press Save changes.', 'Pendaftaran yang salah ditolak. Buka tender baharu daripada senarai, betulkan dalam panel dan tekan Save changes.')
      },
      {
        id: 'bb-ref',
        title: t('The BB reference', 'Rujukan BB'),
        body: t('The CRM numbers every tender per registered company. Find your tender in the list: which BB reference did it get?', 'CRM menomborkan setiap tender mengikut syarikat berdaftar. Cari tender anda dalam senarai: rujukan BB apakah yang diberikan?'),
        target: { selector: '#ten-tbody tr', text: 'Tank Farm Painting' },
        page: 'tenders',
        check: {
          kind: 'choice',
          options: [t('LSB-BB-004', 'LSB-BB-004'), t('SP-BB-001', 'SP-BB-001'), t('SP-BB-004', 'SP-BB-004')],
          correct: 2,
          why: t('The prefix comes from the registered company, and the number follows the last SP tender.', 'Awalan datang daripada syarikat berdaftar, dan nombor mengikut tender SP yang terakhir.')
        },
        answer: t('SP-BB-004: SP already had three tenders.', 'SP-BB-004: SP sudah mempunyai tiga tender.')
      },
      {
        id: 'checklist',
        title: t('Work the document checklist', 'Uruskan senarai semak dokumen'),
        body: t('Open **LSB-BB-001, Turnaround Mechanical Works (DEMO)**. The priced Schedule of Rate is ready. In the Commercial checklist, click the status of **Schedule of Rate (Priced)** until it shows **Completed** (Yet to start, then On-going, then Completed).',
          'Buka **LSB-BB-001, Turnaround Mechanical Works (DEMO)**. Jadual Kadar berharga sudah siap. Dalam senarai semak Commercial, klik status **Schedule of Rate (Priced)** sehingga menunjukkan **Completed** (Yet to start, kemudian On-going, kemudian Completed).'),
        target: [{ selector: '#td-checklist-wrap .tcl-item', text: 'Schedule of Rate (Priced)' }, { selector: '#ten-tbody tr', text: 'LSB-BB-001' }],
        page: 'tenders',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_tenders'),
          when: function (req) { var i = sorItem(tender(L.next(req), 'LSB-BB-001')); return !!i && i.status === 'completed'; }
        },
        hint: t('Each click on the status moves it one stage on. Two clicks take it from Yet to start to Completed.', 'Setiap klik pada status menggerakkannya satu peringkat. Dua klik membawanya dari Yet to start ke Completed.')
      },
      {
        id: 'clarification',
        title: t('Update the tender status', 'Kemas kini status tender'),
        body: t('The clarification questions went in today. In the same panel, set **Clarification status** to **Submitted** and press **Save changes**.', 'Soalan penjelasan dihantar hari ini. Dalam panel yang sama, tetapkan **Clarification status** kepada **Submitted** dan tekan **Save changes**.'),
        target: ['#td-clarif-sel', { selector: '#ten-tbody tr', text: 'LSB-BB-001' }],
        page: 'tenders',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_tenders'),
          when: function (req) {
            var before = tender(L.prev('lenog_crm_tenders'), 'LSB-BB-001'), after = tender(L.next(req), 'LSB-BB-001');
            return !!before && !!after && fields(before) !== fields(after);
          },
          validate: function (req) {
            var x = tender(L.next(req), 'LSB-BB-001');
            return L.rules([[x.clarifStatus === 'Submitted', t('Clarification status of LSB-BB-001 should be Submitted.', 'Status penjelasan LSB-BB-001 sepatutnya Submitted.')]]);
          }
        }
      },
      {
        id: 'activities',
        title: t('Find overdue documents', 'Cari dokumen tertunggak'),
        body: t('Close the panel and click **Activities** in the sidebar. It lists every checklist document that is overdue or due within a week.', 'Tutup panel dan klik **Activities** dalam bar sisi. Ia menyenaraikan setiap dokumen senarai semak yang tertunggak atau perlu siap dalam seminggu.'),
        target: '.ni[data-v="activities"]',
        page: 'activities',
        check: { kind: 'view' }
      },
      {
        id: 'most-overdue',
        title: t('What needs attention first?', 'Apa yang perlu diberi perhatian dahulu?'),
        body: t('Which document is the **most overdue**?', 'Dokumen manakah yang **paling lama tertunggak**?'),
        target: '#v-activities .doc-deadline-panel',
        page: 'activities',
        check: {
          kind: 'choice',
          options: [t('Schedule of Rate (Priced), LSB-BB-001', 'Schedule of Rate (Priced), LSB-BB-001'), t('HSE Plan, LSB-BB-001', 'HSE Plan, LSB-BB-001'), t('Commercial Proposal Cover Letter, LSK-BB-003', 'Commercial Proposal Cover Letter, LSK-BB-003')],
          correct: 1,
          why: t('The list is sorted with the oldest due date first. A completed document no longer appears.', 'Senarai disusun dengan tarikh akhir paling lama dahulu. Dokumen yang selesai tidak lagi dipaparkan.')
        },
        answer: t('HSE Plan for LSB-BB-001, four days overdue. The priced Schedule of Rate left the list when you completed it.', 'HSE Plan untuk LSB-BB-001, tertunggak empat hari. Jadual Kadar berharga keluar daripada senarai apabila anda menyelesaikannya.')
      },
      {
        id: 'tender-performance',
        title: t('Tender performance', 'Prestasi tender'),
        body: t('Click **Tender Performance** under Analytics in the sidebar.', 'Klik **Tender Performance** di bawah Analytics dalam bar sisi.'),
        target: '#nav-tenderperf',
        page: L.overlayPlace('tw-overlay', 'openTenderWinView'),
        check: { kind: 'view' }
      },
      {
        id: 'awarded',
        title: t('Read the win record', 'Baca rekod kemenangan'),
        body: t('How many tenders have been **awarded** across all entities?', 'Berapa banyak tender telah **dianugerahkan** bagi semua entiti?'),
        target: '#tw-kpis',
        page: L.overlayPlace('tw-overlay', 'openTenderWinView'),
        check: {
          kind: 'choice',
          options: [t('Two', 'Dua'), t('Three', 'Tiga'), t('Six', 'Enam')],
          correct: 1,
          why: t('Read the "Awarded" card at the top of Tender Performance.', 'Baca kad "Awarded" di bahagian atas Tender Performance.')
        },
        answer: t('Three: one each for LSB, LSK and SP.', 'Tiga: satu setiap satu untuk LSB, LSK dan SP.')
      },
      {
        id: 'open-visits',
        title: t('Open Client Visits', 'Buka Client Visits'),
        body: t('Close Tender Performance and click **Client Visits** in the sidebar.', 'Tutup Tender Performance dan klik **Client Visits** dalam bar sisi.'),
        target: ['.ni[data-v="visits"]'],
        page: 'visits',
        check: { kind: 'view' }
      },
      {
        id: 'visit-open',
        title: t('Log a visit', 'Log lawatan'),
        body: t('You met Straits Chemicals today. Press **Log visit**.', 'Anda bertemu Straits Chemicals hari ini. Tekan **Log visit**.'),
        target: '#v-visits [onclick="openRegisterVisit()"]',
        page: 'visits',
        check: { kind: 'dom', test: function () { return L.overlay('reg-visit-modal'); } }
      },
      {
        id: 'visit-save',
        title: t('Record what happened', 'Rekod apa yang berlaku'),
        body: t('Enter these details, then press **Save visit**:\n\nDate: **today**\nClient: **Straits Chemicals Bhd (DEMO)**\nLENOG representative: tick **Eric Sao**\nContact 1: **Daniel Wong**, Plant Manager\nPurpose: **Heat exchanger cleaning scope**\nStatus: **Pending Follow-up**',
          'Masukkan butiran ini, kemudian tekan **Save visit**:\n\nTarikh: **hari ini**\nPelanggan: **Straits Chemicals Bhd (DEMO)**\nWakil LENOG: tandakan **Eric Sao**\nKenalan 1: **Daniel Wong**, Plant Manager\nTujuan: **Heat exchanger cleaning scope**\nStatus: **Pending Follow-up**'),
        target: '#reg-visit-modal .modal-box, #reg-visit-modal',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_visits_v3'),
          validate: function (req) {
            var v = L.find(L.next(req), function (x) { return L.has(x.client, 'straits'); });
            if (!v) return [t('No visit to Straits Chemicals Bhd (DEMO) was saved.', 'Tiada lawatan ke Straits Chemicals Bhd (DEMO) disimpan.')];
            return L.rules([
              [v.date === T.day(0), t('The visit date should be today.', 'Tarikh lawatan sepatutnya hari ini.')],
              [(v.reps || []).indexOf('Eric Sao') >= 0, t('Tick Eric Sao as the LENOG representative.', 'Tandakan Eric Sao sebagai wakil LENOG.')],
              [(v.contacts || []).some(function (c) { return L.has(c.name, 'daniel wong'); }), t('Contact 1 should be Daniel Wong.', 'Kenalan 1 sepatutnya Daniel Wong.')],
              [L.has(v.purpose, 'heat exchanger'), t('Purpose should be "Heat exchanger cleaning scope".', 'Tujuan sepatutnya "Heat exchanger cleaning scope".')],
              [v.status === 'Pending Follow-up', t('Status should be Pending Follow-up.', 'Status sepatutnya Pending Follow-up.')]
            ]);
          }
        },
        hint: t('A wrong visit is refused. Open it from the list, correct it in the panel and save again.', 'Lawatan yang salah ditolak. Bukanya daripada senarai, betulkan dalam panel dan simpan semula.')
      },
      L.wrapUp('You registered a tender and saw how its BB reference is made, worked its checklist, found the most overdue document, read tender performance and logged a client visit.\n\nActivities and the dashboard\'s "Overdue follow-ups" read the tender checklists, so mark documents as they are done.',
        'Anda telah mendaftar tender dan melihat cara rujukan BB dibuat, menguruskan senarai semaknya, mencari dokumen paling tertunggak, membaca prestasi tender dan log lawatan pelanggan.\n\nActivities dan "Overdue follow-ups" di papan pemuka membaca senarai semak tender, jadi tandakan dokumen apabila siap.')
    ]
  });
})();
