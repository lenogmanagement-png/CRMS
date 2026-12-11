/* Lesson 5: Database management (Machinery & Equipment, BAPTEEC BOM, BAPTEEC Inquiry, SWEC Code). */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  // The values the recorded saves were made with (scripts/tutorial-capture.js).
  var IN = (T.captured && T.captured.inputs) || { equipment: { rates: [] }, inquiry: {}, swec: {} };
  var EQ = IN.equipment, INQ = IN.inquiry, SW = IN.swec;
  var DEMO_BOOK = 'Equipment-Rates-DEMO.xlsx';
  function same(a, b) { return L.norm(a) === L.norm(b); }
  function amount(a, b) { return a !== '' && a != null && b != null && Number(a) === Number(b); }
  function blank(v) { return v == null || String(v).trim() === ''; }
  function isOpen(id) { var d = document.getElementById(id); return !!(d && d.open); }

  T.lesson({
    id: 'database',
    group: t('Database management', 'Pengurusan pangkalan data'),
    title: t('Equipment rates, BOM, inquiries and SWEC codes', 'Kadar peralatan, BOM, pertanyaan dan kod SWEC'),
    summary: t('Find the lowest equipment rate, add a quotation, review an Excel upload without importing it, look up a BOM part, and add an inquiry and a SWEC code.',
      'Cari kadar peralatan terendah, tambah sebut harga, semak muat naik Excel tanpa mengimportnya, cari bahagian BOM, dan tambah pertanyaan serta kod SWEC.'),
    minutes: 15,
    startView: 'dashboard',
    steps: [
      {
        id: 'open-equipment',
        title: t('Open Machinery & Equipment', 'Buka Machinery & Equipment'),
        body: t('Click **Machinery & Equipment** in the sidebar. It holds supplier rental quotations shared by LSB, LSK and SP.', 'Klik **Machinery & Equipment** dalam bar sisi. Ia menyimpan sebut harga sewaan pembekal yang dikongsi oleh LSB, LSK dan SP.'),
        target: '.ni[data-v="equipment-rates"]',
        page: 'equipment-rates',
        check: { kind: 'view' }
      },
      {
        id: 'search-crane',
        title: t('Search the rates', 'Cari kadar'),
        body: t('Type **crane** in the **Search** box.', 'Taip **crane** dalam kotak **Search**.'),
        target: '#equipment-rates-search',
        page: 'equipment-rates',
        check: { kind: 'dom', test: function () { return L.has(L.val('#equipment-rates-search'), 'crane'); } }
      },
      {
        id: 'lowest-crane',
        title: t('Who is cheapest?', 'Siapa paling murah?'),
        body: t('Two suppliers quote the **Mobile crane 50 tonne**. Which one has the lowest **daily** rental?', 'Dua pembekal memberi sebut harga **Mobile crane 50 tonne**. Yang manakah mempunyai sewaan **harian** terendah?'),
        target: '#equipment-rates-rows',
        page: 'equipment-rates',
        check: {
          kind: 'choice',
          options: [t('Mega Hoist Rental, RM 3,200.00', 'Mega Hoist Rental, RM 3,200.00'), t('Borneo Heavy Lift, RM 2,950.00', 'Borneo Heavy Lift, RM 2,950.00'), t('Borneo Heavy Lift, RM 1,800.00', 'Borneo Heavy Lift, RM 1,800.00')],
          correct: 1,
          why: t('Look in the Daily Rental column. The CRM marks the lowest positive rate in each column with "Lowest available".', 'Lihat lajur Daily Rental. CRM menandakan kadar positif terendah dalam setiap lajur dengan "Lowest available".')
        },
        answer: t('Borneo Heavy Lift at RM 2,950.00 a day. RM 1,800.00 is its mobilisation charge, not the daily rate.', 'Borneo Heavy Lift pada RM 2,950.00 sehari. RM 1,800.00 ialah caj mobilisasi, bukan kadar harian.')
      },
      {
        id: 'add-equipment',
        title: t('Add a new quotation', 'Tambah sebut harga baharu'),
        body: t('A third supplier has quoted the crane. Press **+ Add Equipment**.', 'Pembekal ketiga telah memberi sebut harga kren. Tekan **+ Add Equipment**.'),
        target: '#equipment-rates-add',
        page: 'equipment-rates',
        check: { kind: 'dom', test: function () { return isOpen('equipment-rates-editor'); } }
      },
      {
        id: 'save-equipment',
        title: t('Enter the quotation', 'Masukkan sebut harga'),
        body: t('Enter these details, leave the other rates blank, then press **Save**:\n\nSupplier: **' + EQ.supplier + '**\nEquipment: **' + EQ.equipment + '**\nUOM: **' + EQ.uom + '**\nDaily rental: **2800**\n\nBlank means "not quoted". Enter 0 only when the supplier says the item is unavailable.',
          'Masukkan butiran ini, biarkan kadar lain kosong, kemudian tekan **Save**:\n\nPembekal: **' + EQ.supplier + '**\nPeralatan: **' + EQ.equipment + '**\nUOM: **' + EQ.uom + '**\nSewaan harian: **2800**\n\nKosong bermaksud "tiada sebut harga". Masukkan 0 hanya apabila pembekal menyatakan item tidak tersedia.'),
        target: '#equipment-rates-form',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/equipment\/rates\/records$/,
          validate: function (req) {
            var b = req.body || {}, r = b.rates || [];
            return L.rules([
              [same(b.supplier, EQ.supplier), t('Supplier should be ' + EQ.supplier + '.', 'Pembekal sepatutnya ' + EQ.supplier + '.')],
              [same(b.equipment, EQ.equipment), t('Equipment should be ' + EQ.equipment + ', spelled as shown so it lines up with the other crane quotations.', 'Peralatan sepatutnya ' + EQ.equipment + ', dieja seperti yang ditunjukkan supaya sejajar dengan sebut harga kren lain.')],
              [same(b.uom, EQ.uom), t('UOM should be ' + EQ.uom + '.', 'UOM sepatutnya ' + EQ.uom + '.')],
              [amount(r[1], 2800), t('Daily rental should be 2800.', 'Sewaan harian sepatutnya 2800.')],
              [blank(r[0]) && blank(r[2]) && blank(r[3]), t('Leave Mob & Demob, Weekly and Monthly blank: this supplier has not quoted them.', 'Biarkan Mob & Demob, Weekly dan Monthly kosong: pembekal ini belum memberi sebut harga.')]
            ]);
          }
        },
        hint: t('The CRM compares quotations by equipment and UOM, so both must match the existing crane lines exactly.', 'CRM membandingkan sebut harga mengikut peralatan dan UOM, jadi kedua-duanya mesti sama dengan baris kren sedia ada.')
      },
      {
        id: 'upload-preview',
        title: t('Upload a rate schedule', 'Muat naik jadual kadar'),
        body: t('Suppliers usually send rates in Excel. Download the demo workbook, then choose it under **Upload equipment schedule of rates** (or drag it onto the box):\n\n[' + DEMO_BOOK + '](/tutorial/demo/' + DEMO_BOOK + ')\n\nThe CRM checks the workbook and shows a preview. Nothing is saved yet.',
          'Pembekal biasanya menghantar kadar dalam Excel. Muat turun buku kerja demo, kemudian pilihnya di bawah **Upload equipment schedule of rates** (atau seret ke kotak):\n\n[' + DEMO_BOOK + '](/tutorial/demo/' + DEMO_BOOK + ')\n\nCRM menyemak buku kerja dan memaparkan pratonton. Belum ada apa-apa yang disimpan.'),
        target: '#equipment-rates-drop',
        page: 'equipment-rates',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/equipment\/rates\/preview$/,
          validate: function (req) {
            var name = decodeURIComponent((req.headers && req.headers['x-filename']) || '');
            return name === DEMO_BOOK ? [] : [t('Choose the demo workbook ' + DEMO_BOOK + ' from the link above.', 'Pilih buku kerja demo ' + DEMO_BOOK + ' daripada pautan di atas.')];
          }
        }
      },
      {
        id: 'read-preview',
        title: t('Review before importing', 'Semak sebelum mengimport'),
        body: t('Read the preview. Which existing price does this workbook **change**?', 'Baca pratonton. Harga sedia ada manakah yang **diubah** oleh buku kerja ini?'),
        target: '#equipment-rates-preview',
        page: 'equipment-rates',
        check: {
          kind: 'choice',
          options: [t('Boom lift 20 metre, weekly rental', 'Boom lift 20 metre, sewaan mingguan'), t('Forklift 3 tonne, daily rental: RM 450.00 to RM 480.00', 'Forklift 3 tonne, sewaan harian: RM 450.00 kepada RM 480.00'), t('Scissor lift 12 metre, daily rental', 'Scissor lift 12 metre, sewaan harian')],
          correct: 1,
          why: t('A changed price says "changed (was ...)". The scissor lift is new, and the boom lift is unchanged.', 'Harga yang berubah tertulis "changed (was ...)". Scissor lift adalah baharu, dan boom lift tidak berubah.')
        },
        answer: t('The forklift daily rate, from RM 450.00 to RM 480.00. The old price stays in the history.', 'Kadar harian forklift, daripada RM 450.00 kepada RM 480.00. Harga lama kekal dalam sejarah.')
      },
      {
        id: 'cancel-preview',
        title: t('Cancel the upload', 'Batalkan muat naik'),
        body: t('In real work you would press **Confirm rate import** once the preview looks right. Importing is switched off in the tutorial, so press **Cancel preview** to discard it.', 'Dalam kerja sebenar anda akan menekan **Confirm rate import** apabila pratonton kelihatan betul. Import dimatikan dalam tutorial, jadi tekan **Cancel preview** untuk membuangnya.'),
        target: '#equipment-rates-cancel',
        page: 'equipment-rates',
        check: { kind: 'dom', test: function () { var p = L.$('#equipment-rates-preview'); return !!(p && p.hidden) && L.has(L.text('#equipment-rates-status'), 'cancelled'); } }
      },
      {
        id: 'open-bom',
        title: t('Open BAPTEEC BOM', 'Buka BAPTEEC BOM'),
        body: t('Click **BAPTEEC BOM** in the sidebar. It is the bill of materials for BAPTEEC equipment: every part, by serial and drawing number.', 'Klik **BAPTEEC BOM** dalam bar sisi. Ia ialah senarai bahan untuk peralatan BAPTEEC: setiap bahagian, mengikut nombor siri dan lukisan.'),
        target: '.ni[data-v="bapteec-bom"]',
        page: 'bapteec-bom',
        check: { kind: 'view' }
      },
      {
        id: 'bom-search',
        title: t('Find a part', 'Cari bahagian'),
        body: t('A client asks about mechanical seal part number **MS-2045**. Type it in **Search records**. Which equipment uses it?', 'Pelanggan bertanya tentang nombor bahagian mechanical seal **MS-2045**. Taipkannya dalam **Search records**. Peralatan manakah yang menggunakannya?'),
        target: '#bom-search',
        page: 'bapteec-bom',
        check: {
          kind: 'choice',
          options: [t('Serial BP-1001, TAG P-101A', 'Siri BP-1001, TAG P-101A'), t('Serial BP-1002, TAG C-201', 'Siri BP-1002, TAG C-201'), t('Both', 'Kedua-duanya')],
          correct: 0,
          why: t('After the search, only the matching equipment stays highlighted.', 'Selepas carian, hanya peralatan yang sepadan kekal diserlahkan.')
        },
        answer: t('Serial BP-1001 (TAG P-101A, model BX-200).', 'Siri BP-1001 (TAG P-101A, model BX-200).')
      },
      {
        id: 'open-inquiry',
        title: t('Open BAPTEEC Inquiry', 'Buka BAPTEEC Inquiry'),
        body: t('Click **BAPTEEC Inquiry** in the sidebar. Each enquiry item is recorded with its cost and the price we submitted.', 'Klik **BAPTEEC Inquiry** dalam bar sisi. Setiap item pertanyaan direkodkan dengan kos dan harga yang kita hantar.'),
        target: '.ni[data-v="bapteec-inquiry"]',
        page: 'bapteec-inquiry',
        check: { kind: 'view' }
      },
      {
        id: 'add-inquiry',
        title: t('Add an inquiry item', 'Tambah item pertanyaan'),
        body: t('Press **+ Add Inquiry**.', 'Tekan **+ Add Inquiry**.'),
        target: '#inq-add',
        page: 'bapteec-inquiry',
        check: { kind: 'dom', test: function () { return isOpen('inq-editor'); } }
      },
      {
        id: 'save-inquiry',
        title: t('Enter the item', 'Masukkan item'),
        body: t('Enter these details, leave Material No blank, then press **Save**:\n\nEnquiry Number: **' + INQ.enquiry + '**\nItem Name: **' + INQ.itemName + '**\nItem Part / Name: **' + INQ.itemPart + '**\nModel Number: **' + INQ.model + '**\nPart Number: **' + INQ.part + '**\nCost: **1850**\nPrice Submitted: **2400**',
          'Masukkan butiran ini, biarkan Material No kosong, kemudian tekan **Save**:\n\nEnquiry Number: **' + INQ.enquiry + '**\nItem Name: **' + INQ.itemName + '**\nItem Part / Name: **' + INQ.itemPart + '**\nModel Number: **' + INQ.model + '**\nPart Number: **' + INQ.part + '**\nCost: **1850**\nPrice Submitted: **2400**'),
        target: '#inq-form',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/bapteec-inquiry\/records$/,
          validate: function (req) {
            var b = req.body || {};
            return L.rules([
              [same(b.enquiry, INQ.enquiry), t('Enquiry Number should be ' + INQ.enquiry + '.', 'Enquiry Number sepatutnya ' + INQ.enquiry + '.')],
              [same(b.itemName, INQ.itemName), t('Item Name should be ' + INQ.itemName + '.', 'Item Name sepatutnya ' + INQ.itemName + '.')],
              [same(b.itemPart, INQ.itemPart), t('Item Part / Name should be ' + INQ.itemPart + '.', 'Item Part / Name sepatutnya ' + INQ.itemPart + '.')],
              [same(b.model, INQ.model), t('Model Number should be ' + INQ.model + '.', 'Model Number sepatutnya ' + INQ.model + '.')],
              [same(b.part, INQ.part), t('Part Number should be ' + INQ.part + '.', 'Part Number sepatutnya ' + INQ.part + '.')],
              [blank(b.material), t('Leave Material No blank.', 'Biarkan Material No kosong.')],
              [amount(b.cost, 1850), t('Cost should be 1850.', 'Kos sepatutnya 1850.')],
              [amount(b.price, 2400), t('Price Submitted should be 2400.', 'Price Submitted sepatutnya 2400.')]
            ]);
          }
        },
        hint: t('Type amounts without "RM" or commas. Leave a price blank when it is not known yet; 0 is kept as a real zero.', 'Taip amaun tanpa "RM" atau koma. Biarkan harga kosong jika belum diketahui; 0 disimpan sebagai sifar sebenar.')
      },
      {
        id: 'open-swec',
        title: t('Open SWEC Code', 'Buka SWEC Code'),
        body: t('Click **SWEC Code** in the sidebar. It tracks supplier registrations and when each one expires.', 'Klik **SWEC Code** dalam bar sisi. Ia menjejak pendaftaran pembekal dan bila setiap satu tamat tempoh.'),
        target: '.ni[data-v="swec-code"]',
        page: 'swec-code',
        check: { kind: 'view' }
      },
      {
        id: 'create-swec',
        title: t('Create a SWEC code', 'Cipta kod SWEC'),
        body: t('Press **+ Create SWEC Code**.', 'Tekan **+ Create SWEC Code**.'),
        target: '#swec-create',
        page: 'swec-code',
        check: { kind: 'dom', test: function () { return isOpen('swec-editor'); } }
      },
      {
        id: 'save-swec',
        title: t('Enter the registration', 'Masukkan pendaftaran'),
        body: t('Enter these details, leave the rest blank, then press **Create SWEC Code**:\n\nSupplier Code: **' + SW.supplierCode + '**\nEntity: **LSK**\nService: **' + SW.service + '**\nApplication Status: **' + SW.applicationStatus + '**\nValidity Date: **' + SW.validUntil + '**\nManufacturer / Supplier Name: **' + SW.manufacturer + '**',
          'Masukkan butiran ini, biarkan selebihnya kosong, kemudian tekan **Create SWEC Code**:\n\nSupplier Code: **' + SW.supplierCode + '**\nEntity: **LSK**\nService: **' + SW.service + '**\nApplication Status: **' + SW.applicationStatus + '**\nValidity Date: **' + SW.validUntil + '**\nManufacturer / Supplier Name: **' + SW.manufacturer + '**'),
        target: '#swec-form',
        check: {
          kind: 'request', method: 'POST', path: /^\/api\/swec-code\/records$/,
          validate: function (req) {
            var b = req.body || {};
            var extra = ['moo', 'manufacturerRemarks', 'additionalRequirements', 'detailsNeeded', 'appliedDate', 'applicationRemarks', 'additionalNotes'].filter(function (k) { return !blank(b[k]); });
            return L.rules([
              [same(b.supplierCode, SW.supplierCode), t('Supplier Code should be ' + SW.supplierCode + '.', 'Supplier Code sepatutnya ' + SW.supplierCode + '.')],
              [b.entity === SW.entity, t('Entity should be LSK.', 'Entiti sepatutnya LSK.')],
              [same(b.service, SW.service), t('Service should be ' + SW.service + '.', 'Service sepatutnya ' + SW.service + '.')],
              [same(b.applicationStatus, SW.applicationStatus), t('Application Status should be ' + SW.applicationStatus + '.', 'Application Status sepatutnya ' + SW.applicationStatus + '.')],
              [b.validUntil === SW.validUntil, t('Validity Date should be ' + SW.validUntil + '.', 'Validity Date sepatutnya ' + SW.validUntil + '.')],
              [same(b.manufacturer, SW.manufacturer), t('Manufacturer / Supplier Name should be ' + SW.manufacturer + '.', 'Manufacturer / Supplier Name sepatutnya ' + SW.manufacturer + '.')],
              [!extra.length, t('Leave the other fields blank for this exercise.', 'Biarkan medan lain kosong untuk latihan ini.')]
            ]);
          }
        },
        hint: t('The Validity Date drives the status chart: the CRM warns as the date gets close and marks the code expired after it.', 'Validity Date menentukan carta status: CRM memberi amaran apabila tarikh hampir dan menandakan kod tamat tempoh selepasnya.')
      },
      L.wrapUp('You searched supplier rates and found the lowest one, added a quotation, reviewed an Excel upload and cancelled it, looked up a BOM part, and added an inquiry item and a SWEC code. Every change keeps its history, and each module has an import history with the original workbooks.',
        'Anda mencari kadar pembekal dan menemui yang terendah, menambah sebut harga, menyemak muat naik Excel dan membatalkannya, mencari bahagian BOM, dan menambah item pertanyaan serta kod SWEC. Setiap perubahan menyimpan sejarahnya, dan setiap modul mempunyai sejarah import dengan buku kerja asal.')
    ]
  });
})();
