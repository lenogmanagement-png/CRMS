/* Lesson 2: Clients and Contacts. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var CLIENT = 'Kuantan Fertiliser Sdn Bhd (DEMO)';

  T.lesson({
    id: 'clients-contacts',
    group: t('Shared resources', 'Sumber dikongsi'),
    title: t('Clients and contacts', 'Pelanggan dan kenalan'),
    summary: t('Find a client, read its linked contacts, register a new client and add its first contact.',
      'Cari pelanggan, baca kenalan yang dipautkan, daftar pelanggan baharu dan tambah kenalan pertamanya.'),
    minutes: 7,
    startView: 'clients',
    steps: [
      {
        id: 'open-clients',
        title: t('Open Clients', 'Buka Clients'),
        body: t('Click **Clients** in the sidebar. This is the one client list shared by LSB, LSK and SP.', 'Klik **Clients** dalam bar sisi. Ini ialah satu senarai pelanggan yang dikongsi oleh LSB, LSK dan SP.'),
        target: '.ni[data-v="clients"]',
        page: 'clients',
        check: { kind: 'view' }
      },
      {
        id: 'search',
        title: t('Search for a client', 'Cari pelanggan'),
        body: t('Type **Borneo** in the search box above the table.', 'Taip **Borneo** dalam kotak carian di atas jadual.'),
        target: '#cli-f-search',
        page: 'clients',
        check: { kind: 'dom', test: function () { return L.has(L.val('#cli-f-search'), 'borneo'); } }
      },
      {
        id: 'open-client',
        title: t('Open the client', 'Buka pelanggan'),
        body: t('Click **Borneo Gas Terminal Sdn Bhd (DEMO)** to open its details.', 'Klik **Borneo Gas Terminal Sdn Bhd (DEMO)** untuk membuka butirannya.'),
        target: { selector: '#cli-tbody tr', text: 'Borneo Gas' },
        page: 'clients',
        check: { kind: 'dom', test: function () { return L.open('#client-drawer') && L.has(L.text('#cd-hd-name'), 'borneo gas'); } }
      },
      {
        id: 'linked-contacts',
        title: t('Linked contacts', 'Kenalan yang dipautkan'),
        body: t('The panel lists the people we know at this client. How many contacts are linked to Borneo Gas Terminal?', 'Panel menyenaraikan orang yang kita kenali di pelanggan ini. Berapa ramai kenalan dipautkan kepada Borneo Gas Terminal?'),
        target: '#cd-contacts-list',
        check: {
          kind: 'choice',
          options: [t('One', 'Satu'), t('Two', 'Dua'), t('Four', 'Empat')],
          correct: 1,
          why: t('Count the contact cards in the open panel.', 'Kira kad kenalan dalam panel yang dibuka.')
        },
        answer: t('Two: Rajesh Kumar and Siti Aminah Yusof.', 'Dua: Rajesh Kumar dan Siti Aminah Yusof.')
      },
      {
        id: 'add-client',
        title: t('Register a new client', 'Daftar pelanggan baharu'),
        body: t('Close the panel, then press **Add client** at the top right of the page.', 'Tutup panel, kemudian tekan **Add client** di kanan atas halaman.'),
        target: '#v-clients [onclick="openAddClient()"]',
        page: 'clients',
        check: { kind: 'dom', test: function () { return L.open('#client-drawer') && L.shown('#cd-edit-mode'); } }
      },
      {
        id: 'save-client',
        title: t('Fill in the new client', 'Isi maklumat pelanggan baharu'),
        body: t('Enter these details, then press **Save changes**:\n\nCompany name: **' + CLIENT + '**\nIndustry: **Fertiliser**\nLocation: **Kuantan, Pahang**\nCategory: **Prospect**\nPriority: **Tier 2**\nAccount owner: **Eric Sao**',
          'Masukkan butiran ini, kemudian tekan **Save changes**:\n\nNama syarikat: **' + CLIENT + '**\nIndustri: **Fertiliser**\nLokasi: **Kuantan, Pahang**\nKategori: **Prospect**\nKeutamaan: **Tier 2**\nPemilik akaun: **Eric Sao**'),
        target: '#cd-edit-mode',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_clients'),
          when: function (req) { return !L.onlyBlankAdded('lenog_crm_clients', function (c) { return c.name === 'New Client'; })(req); },
          validate: function (req) {
            var c = L.find(L.next(req), function (x) { return L.has(x.name, 'kuantan fertiliser'); });
            if (!c) return [t('No client named "' + CLIENT + '" was saved. Type the company name exactly.', 'Tiada pelanggan bernama "' + CLIENT + '" disimpan. Taip nama syarikat dengan tepat.')];
            return L.rules([
              [L.has(c.industry, 'fertili'), t('Industry should be "Fertiliser".', 'Industri sepatutnya "Fertiliser".')],
              [L.has(c.location, 'kuantan'), t('Location should be "Kuantan, Pahang".', 'Lokasi sepatutnya "Kuantan, Pahang".')],
              [c.cat === 'Prospect', t('Category should be Prospect: we have not worked for them yet.', 'Kategori sepatutnya Prospect: kita belum pernah bekerja untuk mereka.')],
              [c.pri === 'Tier 2', t('Priority should be Tier 2.', 'Keutamaan sepatutnya Tier 2.')],
              [c.owner === 'Eric Sao', t('Account owner should be Eric Sao.', 'Pemilik akaun sepatutnya Eric Sao.')]
            ]);
          }
        },
        hint: t('A wrong save is refused with a red message. Correct the fields in the same form and press Save changes again. If the form has closed, open the client and press Edit client.', 'Simpanan yang salah ditolak dengan mesej merah. Betulkan medan dalam borang yang sama dan tekan Save changes sekali lagi. Jika borang telah ditutup, buka pelanggan dan tekan Edit client.'),
        answer: t('Name "' + CLIENT + '", Industry "Fertiliser", Location "Kuantan, Pahang", Category Prospect, Priority Tier 2, Owner Eric Sao.', 'Nama "' + CLIENT + '", Industri "Fertiliser", Lokasi "Kuantan, Pahang", Kategori Prospect, Keutamaan Tier 2, Pemilik Eric Sao.')
      },
      {
        id: 'open-contacts',
        title: t('Open Contacts', 'Buka Contacts'),
        body: t('Now add the person we deal with there. Click **Contacts** in the sidebar.', 'Sekarang tambah orang yang kita berurusan di sana. Klik **Contacts** dalam bar sisi.'),
        target: '.ni[data-v="contacts"]',
        page: 'contacts',
        check: { kind: 'view' }
      },
      {
        id: 'add-contact',
        title: t('Add a contact', 'Tambah kenalan'),
        body: t('Press **Add contact**.', 'Tekan **Add contact**.'),
        target: '#v-contacts [onclick="openAddContact()"]',
        page: 'contacts',
        check: { kind: 'dom', test: function () { return L.open('#contact-drawer') && L.shown('#cod-edit-mode'); } }
      },
      {
        id: 'save-contact',
        title: t('Link the contact to the new client', 'Pautkan kenalan kepada pelanggan baharu'),
        body: t('Enter these details, then press **Save changes**:\n\nFull name: **Nurul Huda Rahman**\nCompany: **' + CLIENT + '**\nTitle: **Procurement Manager**\nDecision maker: **Yes**\nRelationship: **New**',
          'Masukkan butiran ini, kemudian tekan **Save changes**:\n\nNama penuh: **Nurul Huda Rahman**\nSyarikat: **' + CLIENT + '**\nJawatan: **Procurement Manager**\nPembuat keputusan: **Yes**\nHubungan: **New**'),
        target: '#cod-edit-mode',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_contacts'),
          when: function (req) { return !L.onlyBlankAdded('lenog_crm_contacts', function (c) { return c.name === 'New Contact'; })(req); },
          validate: function (req) {
            var c = L.find(L.next(req), function (x) { return L.has(x.name, 'nurul huda'); });
            if (!c) return [t('No contact named "Nurul Huda Rahman" was saved.', 'Tiada kenalan bernama "Nurul Huda Rahman" disimpan.')];
            return L.rules([
              [c.company === CLIENT, t('Company should be ' + CLIENT + ', the client you just registered.', 'Syarikat sepatutnya ' + CLIENT + ', pelanggan yang baru anda daftarkan.')],
              [L.has(c.title, 'procurement manager'), t('Title should be "Procurement Manager".', 'Jawatan sepatutnya "Procurement Manager".')],
              [c.dm === true, t('Decision maker should be Yes.', 'Pembuat keputusan sepatutnya Yes.')],
              [c.rel === 'New', t('Relationship should be New.', 'Hubungan sepatutnya New.')]
            ]);
          }
        },
        hint: t('The Company list shows every client, including the one you just added.', 'Senarai Company menunjukkan setiap pelanggan, termasuk yang baru anda tambah.'),
        answer: t('Name Nurul Huda Rahman, Company ' + CLIENT + ', Title Procurement Manager, Decision maker Yes, Relationship New.', 'Nama Nurul Huda Rahman, Syarikat ' + CLIENT + ', Jawatan Procurement Manager, Pembuat keputusan Yes, Hubungan New.')
      },
      L.wrapUp('You found a client, read its contacts, registered a new client and linked its first contact.\n\nRemember: clients and contacts are shared by all three entities, so check the list before you add a company, to avoid duplicates.',
        'Anda telah mencari pelanggan, membaca kenalannya, mendaftar pelanggan baharu dan memautkan kenalan pertamanya.\n\nIngat: pelanggan dan kenalan dikongsi oleh ketiga-tiga entiti, jadi semak senarai sebelum menambah syarikat untuk mengelakkan pendua.')
    ]
  });
})();
