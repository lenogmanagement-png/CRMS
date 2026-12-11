/* Lesson 3: Opportunities and proposals. */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.L) return;
  var L = T.L, t = L.t;
  var NAME = 'Cooling Tower Refurbishment (DEMO)';
  var BORNEO = 'Borneo Gas Terminal Sdn Bhd (DEMO)';
  var YEAR = new Date().getFullYear();
  var BOILER = 'PRO-' + YEAR + '-049';

  T.lesson({
    id: 'pipeline',
    group: t('Pipeline', 'Saluran jualan'),
    title: t('Opportunities and proposals', 'Peluang dan cadangan'),
    summary: t('Read the pipeline by entity, record a new opportunity, mark one as lost, raise a proposal for it and submit an approved proposal.',
      'Baca saluran mengikut entiti, rekod peluang baharu, tandakan satu sebagai kalah, sediakan cadangan untuknya dan hantar cadangan yang diluluskan.'),
    minutes: 10,
    startView: 'opportunities',
    steps: [
      {
        id: 'open-opps',
        title: t('Open Opportunities', 'Buka Opportunities'),
        body: t('Click **Opportunities** in the sidebar. Every enquiry we are chasing lives here, from first contact to negotiation.', 'Klik **Opportunities** dalam bar sisi. Setiap pertanyaan yang kita kejar berada di sini, dari hubungan pertama hingga rundingan.'),
        target: '.ni[data-v="opportunities"]',
        page: 'opportunities',
        check: { kind: 'view' }
      },
      {
        id: 'filter-lsb',
        title: t('Show one entity', 'Tunjuk satu entiti'),
        body: t('Click **LSB** in the entity buttons above the table.', 'Klik **LSB** pada butang entiti di atas jadual.'),
        target: '#opp-efilt .efp[data-fe="lsb"]',
        page: 'opportunities',
        check: { kind: 'dom', test: function () { return L.view() === 'opportunities' && L.entity('opportunities') === 'lsb'; } }
      },
      {
        id: 'read-stages',
        title: t('Read the stage bar', 'Baca bar peringkat'),
        body: t('The bar above the table counts opportunities and value per stage. Which stage holds the most **LSB** pipeline value?', 'Bar di atas jadual mengira peluang dan nilai bagi setiap peringkat. Peringkat manakah yang memegang nilai saluran **LSB** paling tinggi?'),
        target: '#opp-stages',
        page: 'opportunities',
        check: {
          kind: 'choice',
          options: [t('Qualified', 'Qualified'), t('Negotiation', 'Negotiation'), t('Contacted', 'Contacted')],
          correct: 1,
          why: t('Compare the RM value under each stage name, with LSB selected.', 'Bandingkan nilai RM di bawah setiap nama peringkat, dengan LSB dipilih.')
        },
        answer: t('Negotiation: RM 5.4M for the boiler tube replacement.', 'Negotiation: RM 5.4M untuk penggantian tiub dandang.')
      },
      {
        id: 'new-opp',
        title: t('Record a new opportunity', 'Rekod peluang baharu'),
        body: t('Press **New opportunity**.', 'Tekan **New opportunity**.'),
        target: '#v-opportunities [onclick="openAddOpp()"]',
        page: 'opportunities',
        check: { kind: 'dom', test: function () { return L.open('#opp-drawer') && L.shown('#od-edit-mode'); } }
      },
      {
        id: 'save-opp',
        title: t('Fill in the opportunity', 'Isi maklumat peluang'),
        body: t('Enter these details, then press **Save changes**:\n\nName: **' + NAME + '**\nEntity: **LSK**\nClient: **' + BORNEO + '**\nValue (RM M): **2.4**\nStage: **Qualified**\nNext action: **Arrange a site survey**, with any date',
          'Masukkan butiran ini, kemudian tekan **Save changes**:\n\nNama: **' + NAME + '**\nEntiti: **LSK**\nPelanggan: **' + BORNEO + '**\nNilai (RM juta): **2.4**\nPeringkat: **Qualified**\nTindakan seterusnya: **Arrange a site survey**, dengan sebarang tarikh'),
        target: '#od-edit-mode',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_opps'),
          when: function (req) { return !L.onlyBlankAdded('lenog_crm_opps', function (o) { return !o.name; })(req); },
          validate: function (req) {
            var o = L.find(L.next(req), function (x) { return L.has(x.name, 'cooling tower'); });
            if (!o) return [t('No opportunity named "' + NAME + '" was saved.', 'Tiada peluang bernama "' + NAME + '" disimpan.')];
            return L.rules([
              [o.eid === 'lsk', t('Entity should be LSK.', 'Entiti sepatutnya LSK.')],
              [o.client === BORNEO, t('Client should be ' + BORNEO + '.', 'Pelanggan sepatutnya ' + BORNEO + '.')],
              [Math.abs(Number(o.v) - 2.4) < 0.001, t('Value should be 2.4 (the value is in RM millions).', 'Nilai sepatutnya 2.4 (nilai dalam RM juta).')],
              [o.st === 'Qualified', t('Stage should be Qualified.', 'Peringkat sepatutnya Qualified.')],
              [L.has(o.nxt, 'site survey') && !!o.nxtDate, t('Next action should be "Arrange a site survey" with a date.', 'Tindakan seterusnya sepatutnya "Arrange a site survey" dengan tarikh.')]
            ]);
          },
          onPass: function (req, res, memory) {
            var o = L.find(L.next(req), function (x) { return L.has(x.name, 'cooling tower'); });
            memory.oppId = o && o.id;
          }
        },
        hint: t('Every open stage needs a next action, or the form will not save. The value field takes millions, so RM 2.4 million is 2.4.', 'Setiap peringkat terbuka memerlukan tindakan seterusnya, atau borang tidak akan disimpan. Medan nilai dalam juta, jadi RM 2.4 juta ialah 2.4.'),
        answer: t('Name ' + NAME + ', Entity LSK, Client ' + BORNEO + ', Value 2.4, Stage Qualified, Next action "Arrange a site survey" with a date.', 'Nama ' + NAME + ', Entiti LSK, Pelanggan ' + BORNEO + ', Nilai 2.4, Peringkat Qualified, Tindakan seterusnya "Arrange a site survey" dengan tarikh.')
      },
      {
        id: 'lost',
        title: t('Close an opportunity as lost', 'Tutup peluang sebagai kalah'),
        body: t('Borneo Gas has dropped the compressor job. Close the panel, open **Compressor Overhaul (DEMO)**, press **Edit opportunity**, set Stage to **Lost**, enter the loss reason **Client deferred the budget** and press **Save changes**.',
          'Borneo Gas telah membatalkan kerja pemampat. Tutup panel, buka **Compressor Overhaul (DEMO)**, tekan **Edit opportunity**, tetapkan Peringkat kepada **Lost**, masukkan sebab kalah **Client deferred the budget** dan tekan **Save changes**.'),
        target: [{ selector: '#opp-tbody tr', text: 'Compressor Overhaul' }, '#od-edit-mode', '#opp-efilt .efp[data-fe="all"]'],
        page: 'opportunities',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_opps'),
          validate: function (req) {
            var o = L.find(L.next(req), function (x) { return x.id === 'OPP-024'; });
            if (!o || o.st !== 'Lost') return [t('Compressor Overhaul (DEMO) should be set to Lost.', 'Compressor Overhaul (DEMO) sepatutnya ditetapkan kepada Lost.')];
            return L.rules([[L.has(o.lossReason, 'deferred'), t('Loss reason should be "Client deferred the budget".', 'Sebab kalah sepatutnya "Client deferred the budget".')]]);
          }
        },
        hint: t('The table shows LSB only. Compressor Overhaul is an LSK opportunity: switch the entity buttons to All or LSK first.', 'Jadual menunjukkan LSB sahaja. Compressor Overhaul ialah peluang LSK: tukar butang entiti kepada All atau LSK dahulu.'),
        answer: t('Click All entities, open Compressor Overhaul (DEMO), Edit opportunity, Stage Lost, Loss reason "Client deferred the budget", Save changes.', 'Klik All entities, buka Compressor Overhaul (DEMO), Edit opportunity, Peringkat Lost, Sebab kalah "Client deferred the budget", Save changes.')
      },
      {
        id: 'open-proposals',
        title: t('Open Proposals', 'Buka Proposals'),
        body: t('Click **Proposals** in the sidebar.', 'Klik **Proposals** dalam bar sisi.'),
        target: '.ni[data-v="proposals"]',
        page: 'proposals',
        check: { kind: 'view' }
      },
      {
        id: 'new-proposal',
        title: t('Raise a proposal', 'Sediakan cadangan'),
        body: t('Press **New proposal**.', 'Tekan **New proposal**.'),
        target: '#v-proposals [onclick="openAddProposal()"]',
        page: 'proposals',
        check: { kind: 'dom', test: function () { return L.open('#pro-drawer') && L.shown('#pd-edit-mode'); } }
      },
      {
        id: 'save-proposal',
        title: t('Link the proposal to its opportunity', 'Pautkan cadangan kepada peluangnya'),
        body: t('Enter these details, then press **Save changes**:\n\nProposal name: **' + NAME + '**\nEntity: **LSK**\nClient: **' + BORNEO + '**\nValue (RM M): **2.4**\nDeadline: any date\nLinked to: **Opportunity**, then choose the **Cooling Tower Refurbishment** opportunity you just recorded',
          'Masukkan butiran ini, kemudian tekan **Save changes**:\n\nNama cadangan: **' + NAME + '**\nEntiti: **LSK**\nPelanggan: **' + BORNEO + '**\nNilai (RM juta): **2.4**\nTarikh akhir: sebarang tarikh\nDipautkan kepada: **Opportunity**, kemudian pilih peluang **Cooling Tower Refurbishment** yang baru anda rekodkan'),
        target: '#pd-edit-mode',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_proposals'),
          when: function (req) { return !L.onlyBlankAdded('lenog_crm_proposals', function (p) { return !p.name; })(req); },
          validate: function (req, memory) {
            var p = L.find(L.next(req), function (x) { return L.has(x.name, 'cooling tower'); });
            if (!p) return [t('No proposal named "' + NAME + '" was saved.', 'Tiada cadangan bernama "' + NAME + '" disimpan.')];
            return L.rules([
              [p.eid === 'lsk', t('Entity should be LSK.', 'Entiti sepatutnya LSK.')],
              [p.client === BORNEO, t('Client should be ' + BORNEO + '.', 'Pelanggan sepatutnya ' + BORNEO + '.')],
              [Math.abs(Number(p.v) - 2.4) < 0.001, t('Value should be 2.4.', 'Nilai sepatutnya 2.4.')],
              [!!p.dlDate, t('Choose a deadline date.', 'Pilih tarikh akhir.')],
              [!!p.linkedOppId && p.linkedOppId === memory.oppId, t('Link it to the opportunity you recorded (' + (memory.oppId || 'Cooling Tower Refurbishment') + ').', 'Pautkan kepada peluang yang anda rekodkan (' + (memory.oppId || 'Cooling Tower Refurbishment') + ').')]
            ]);
          }
        },
        hint: t('Under "Linked to", press the Opportunity button, then pick the opportunity from the list that appears.', 'Di bawah "Linked to", tekan butang Opportunity, kemudian pilih peluang daripada senarai yang muncul.')
      },
      {
        id: 'submit',
        title: t('Submit only what is approved', 'Hantar hanya yang diluluskan'),
        body: t('Management has approved **' + BOILER + '**, Boiler Tube Replacement. Close the panel, open it, press **Edit proposal** and set Approval to **Approved**, Status to **Submitted** and the Submitted date to today. Then press **Save changes**.\n\nTry setting Submitted first: the CRM refuses until the approval is in.',
          'Pihak pengurusan telah meluluskan **' + BOILER + '**, Boiler Tube Replacement. Tutup panel, bukanya, tekan **Edit proposal** dan tetapkan Approval kepada **Approved**, Status kepada **Submitted** dan tarikh Submitted kepada hari ini. Kemudian tekan **Save changes**.\n\nCuba tetapkan Submitted dahulu: CRM menolak sehingga kelulusan diperoleh.'),
        target: [{ selector: '#pro-tbody tr', text: BOILER }, '#pd-edit-mode'],
        page: 'proposals',
        check: {
          kind: 'request', method: 'PUT', path: L.store('lenog_crm_proposals'),
          when: function (req) { var p = L.find(L.next(req), function (x) { return x.ref === BOILER; }); return !!p && (p.st !== 'Draft' || p.apr !== 'Pending'); },
          validate: function (req) {
            var p = L.find(L.next(req), function (x) { return x.ref === BOILER; });
            return L.rules([
              [p.apr === 'Approved', t('Approval should be Approved.', 'Kelulusan sepatutnya Approved.')],
              [p.st === 'Submitted', t('Status should be Submitted.', 'Status sepatutnya Submitted.')],
              [p.subDate === T.day(0), t('The Submitted date should be today.', 'Tarikh Submitted sepatutnya hari ini.')]
            ]);
          }
        },
        answer: t('Open ' + BOILER + ', Edit proposal, Approval Approved, Status Submitted, Submitted date today, Save changes.', 'Buka ' + BOILER + ', Edit proposal, Kelulusan Approved, Status Submitted, tarikh Submitted hari ini, Save changes.')
      },
      L.wrapUp('You read the pipeline by entity, recorded an opportunity, closed one as lost with a reason, linked a proposal to its opportunity and submitted an approved proposal.\n\nThe dashboard pipeline and win rates are built from these records, so keep stages and next actions up to date.',
        'Anda telah membaca saluran mengikut entiti, merekod peluang, menutup satu sebagai kalah dengan sebab, memautkan cadangan kepada peluangnya dan menghantar cadangan yang diluluskan.\n\nSaluran dan kadar kemenangan di papan pemuka dibina daripada rekod ini, jadi pastikan peringkat dan tindakan seterusnya sentiasa dikemas kini.')
    ]
  });
})();
