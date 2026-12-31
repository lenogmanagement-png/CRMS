/*
 * LENOG CRM tutorial: dummy data for the browser sandbox.
 *
 * Every company is invented and marked "(DEMO)"; every person is invented,
 * except the CRM's fixed owner list, which the screens only accept as is.
 * Dates are set relative to today, so "overdue" and "due soon" always show.
 *
 * The CRM's own collections (clients, contacts, opportunities, proposals,
 * tenders, visits, trading) are what /api/store serves. Screens with their own
 * server module read the captured responses in fixtures-captured.js, which
 * scripts/tutorial-capture.js regenerates from the real server code.
 */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T || !T.active) return;

  function day(offset) {
    var d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + offset);
    return d.toISOString().slice(0, 10);
  }
  function show(iso) { return iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; }
  var YEAR = new Date().getFullYear();
  T.day = day;

  // ── Clients and contacts (shared by all three entities) ───────────────────
  var CLIENTS = [
    { id: 1, name: 'Petrolux Refining Sdn Bhd (DEMO)', init: 'PR', industry: 'Oil and gas refining', segment: 'Downstream', location: 'Kerteh, Terengganu', cat: 'Strategic Account', catCls: 'bs', pri: 'Tier 1', dot: 'dot-r', owner: 'Mars Tan', notes: 'Main turnaround client. Annual maintenance contract renews in March.' },
    { id: 2, name: 'Borneo Gas Terminal Sdn Bhd (DEMO)', init: 'BG', industry: 'LNG terminal', segment: 'Midstream', location: 'Bintulu, Sarawak', cat: 'Active Client', catCls: 'bs', pri: 'Tier 1', dot: 'dot-r', owner: 'Cheok Jia Jun', notes: 'Marine and jetty works handled by LSK.' },
    { id: 3, name: 'Straits Chemicals Bhd (DEMO)', init: 'SC', industry: 'Petrochemical', segment: 'Downstream', location: 'Pasir Gudang, Johor', cat: 'Active Client', catCls: 'bs', pri: 'Tier 2', dot: 'dot-a', owner: 'Eric Sao', notes: '' },
    { id: 4, name: 'Pengerang Terminal Sdn Bhd (DEMO)', init: 'PT', industry: 'Storage terminal', segment: 'Midstream', location: 'Pengerang, Johor', cat: 'Prospect', catCls: 'bw', pri: 'Tier 2', dot: 'dot-a', owner: 'Martin Prashant', notes: 'First tender invitation received this year.' },
    { id: 5, name: 'Kemaman Power Sdn Bhd (DEMO)', init: 'KP', industry: 'Power generation', segment: 'Utilities', location: 'Kemaman, Terengganu', cat: 'Dormant', catCls: 'bn', pri: 'Tier 3', dot: 'dot-g', owner: 'Jason Ng', notes: '' }
  ];
  var CONTACTS = [
    { id: 1, name: 'Farid Iskandar', init: 'FI', company: CLIENTS[0].name, title: 'Head of Maintenance', dept: 'Maintenance', email: 'farid.iskandar@petrolux.example', phone: '+60 9 000 0101', whatsapp: '+60 12 000 0101', linkedin: '', dm: true, influence: 'High', rel: 'Strong' },
    { id: 2, name: 'Melissa Ong', init: 'MO', company: CLIENTS[0].name, title: 'Contracts Engineer', dept: 'Contracts', email: 'melissa.ong@petrolux.example', phone: '', whatsapp: '+60 12 000 0102', linkedin: '', dm: false, influence: 'Medium', rel: 'Developing' },
    { id: 3, name: 'Rajesh Kumar', init: 'RK', company: CLIENTS[1].name, title: 'Turnaround Manager', dept: 'Operations', email: 'rajesh.kumar@borneogas.example', phone: '+60 86 000 0103', whatsapp: '', linkedin: '', dm: true, influence: 'High', rel: 'Developing' },
    { id: 4, name: 'Siti Aminah Yusof', init: 'SA', company: CLIENTS[1].name, title: 'Procurement Executive', dept: 'Procurement', email: 'siti.aminah@borneogas.example', phone: '', whatsapp: '+60 13 000 0104', linkedin: '', dm: false, influence: 'Medium', rel: 'New' },
    { id: 5, name: 'Daniel Wong', init: 'DW', company: CLIENTS[2].name, title: 'Plant Manager', dept: 'Operations', email: 'daniel.wong@straitschem.example', phone: '+60 7 000 0105', whatsapp: '', linkedin: '', dm: true, influence: 'High', rel: 'Strong' },
    { id: 6, name: 'Hafiz Rahim', init: 'HR', company: CLIENTS[3].name, title: 'Terminal Engineer', dept: 'Engineering', email: 'hafiz.rahim@pengerangterminal.example', phone: '', whatsapp: '', linkedin: '', dm: false, influence: 'Low', rel: 'New' }
  ];

  // ── Pipeline ──────────────────────────────────────────────────────────────
  // LSB pipeline RM 10.4M (Negotiation is its largest stage), LSK RM 6.4M, SP RM 2.6M.
  function opp(id, name, eid, client, svc, v, p, st, own, nxt, nxtDate, extra) {
    var o = { id: id, name: name, eid: eid, client: client, svc: svc, v: v, p: p, st: st, sc: { New: 'bn', Contacted: 'bn', Qualified: 'bi', Proposal: 'bs', Tender: 'bw', Negotiation: 'bs', Lost: 'bd' }[st] || 'bn', own: own, nxt: nxt, nxtDate: nxtDate, source: 'Direct inquiry', dateReceived: day(-30), urgency: 'Medium', desc: '', lossReason: '', nc: '' };
    for (var k in (extra || {})) o[k] = extra[k];
    return o;
  }
  var OPPS = [
    opp('OPP-021', 'Flare Line Inspection (DEMO)', 'lsb', CLIENTS[0].name, 'Inspection', 3.2, 60, 'Qualified', 'Mars Tan', 'Site walk with the maintenance team', day(5), { urgency: 'High' }),
    opp('OPP-022', 'Heat Exchanger Cleaning (DEMO)', 'lsb', CLIENTS[2].name, 'H&C', 1.8, 40, 'Contacted', 'Eric Sao', 'Send capability statement', day(3)),
    opp('OPP-023', 'Jetty Fender Repair (DEMO)', 'lsk', CLIENTS[1].name, 'Marine repair', 4.5, 70, 'Proposal', 'Cheok Jia Jun', 'Follow up on the proposal review', day(7)),
    opp('OPP-024', 'Compressor Overhaul (DEMO)', 'lsk', CLIENTS[1].name, 'Rotating equipment', 1.9, 30, 'New', 'Cheok Jia Jun', 'Qualify the scope with operations', day(10)),
    opp('OPP-025', 'Tank Cleaning Package (DEMO)', 'sp', CLIENTS[3].name, 'Tank cleaning', 2.6, 50, 'Tender', 'Martin Prashant', 'Prepare the tender clarifications', day(4)),
    opp('OPP-026', 'Boiler Tube Replacement (DEMO)', 'lsb', CLIENTS[4].name, 'Plant maintenance', 5.4, 80, 'Negotiation', 'Jason Ng', 'Agree the final rates', day(2), { urgency: 'High' })
  ];
  function pro(ref, eid, name, client, v, st, apr, own, opp, dl) {
    var cls = { Draft: 'bn', 'Internal review': 'bw', Submitted: 'bs', Revised: 'bi', Accepted: 'bs', Rejected: 'bd' };
    var acls = { Approved: 'bs', 'In progress': 'bw', Pending: 'bn', 'Not submitted': 'bn', Rejected: 'bd' };
    var diff = Math.ceil((new Date(dl + 'T00:00:00') - new Date(new Date().toDateString())) / 86400000);
    return { ref: ref, eid: eid, name: name, client: client, v: v, sub: '—', subDate: '', dl: show(dl), dlDate: dl, dlw: diff >= 0 && diff <= 14, rev: 'Rev 0', st: st, sc: cls[st] || 'bn', apr: apr, aprc: acls[apr] || 'bn', own: own, linkedOppId: opp, linkedVisitId: '', commNotes: '', techNotes: '' };
  }
  var PROPOSALS = [
    pro('PRO-' + YEAR + '-048', 'lsk', 'Jetty Fender Repair (DEMO)', CLIENTS[1].name, 4.5, 'Internal review', 'In progress', 'Cheok Jia Jun', 'OPP-023', day(10)),
    pro('PRO-' + YEAR + '-049', 'lsb', 'Boiler Tube Replacement (DEMO)', CLIENTS[4].name, 5.4, 'Draft', 'Pending', 'Jason Ng', 'OPP-026', day(20)),
    pro('PRO-' + YEAR + '-050', 'sp', 'Tank Cleaning Package (DEMO)', CLIENTS[3].name, 2.6, 'Draft', 'Pending', 'Martin Prashant', 'OPP-025', day(25))
  ];

  // ── Tenders ───────────────────────────────────────────────────────────────
  function item(label, due, status) { return { label: label, status: status || 'yet-to-start', custom: false, dueDate: due || '' }; }
  function tender(bbRef, ref, eid, itbName, client, close, own, sub, itb, bid, extra) {
    var diff = Math.ceil((new Date(close + 'T00:00:00') - new Date(new Date().toDateString())) / 86400000);
    var t = { bbRef: bbRef, ref: ref, eid: eid, itbName: itbName, client: client, close: show(close), closeDate: close, closeW: diff >= 0 && diff <= 14, clarif: '—', clarifDate: '', clarifStatus: 'Not submitted', bid: bid, own: own, submissionStatus: sub, itbStatus: itb, scope: '', source: 'Direct ITB', siteVisit: '', approvalStatus: 'Pending', notes: '' };
    for (var k in (extra || {})) t[k] = extra[k];
    return t;
  }
  var TENDERS = [
    tender('LSB-BB-001', 'ITB/PRL/' + YEAR + '/011', 'lsb', 'Turnaround Mechanical Works (DEMO)', CLIENTS[0].name, day(9), 'Mars Tan', 'In preparation', 'Active', 'Proceed', {
      scope: 'Mechanical works for the refinery turnaround.',
      checklist: {
        commercial: [item('Commercial Proposal Cover Letter', day(6)), item('Schedule of Rate (Priced)', day(-2))],
        technical: [item('Technical Proposal Cover Letter', day(6), 'on-going'), item('HSE Plan', day(-4)), item('Key Personnel CV / Resume with relevant certificates', day(3)), item('Company Experience', '', 'completed')]
      }
    }),
    tender('LSB-BB-002', 'ITB/SCB/' + YEAR + '/004', 'lsb', 'Cooling Water Pump Repair (DEMO)', CLIENTS[2].name, day(-40), 'Eric Sao', 'Submitted', 'Awarded', 'Proceed'),
    tender('LSB-BB-003', 'ITB/KPS/' + YEAR + '/002', 'lsb', 'Boiler Inspection Services (DEMO)', CLIENTS[4].name, day(-25), 'Jason Ng', 'Submitted', 'Evaluation', 'Proceed'),
    tender('LSK-BB-001', 'ITB/BGT/' + YEAR + '/021', 'lsk', 'Jetty Maintenance Contract (DEMO)', CLIENTS[1].name, day(-60), 'Cheok Jia Jun', 'Submitted', 'Awarded', 'Proceed'),
    tender('LSK-BB-002', 'ITB/BGT/' + YEAR + '/027', 'lsk', 'Marine Loading Arm Overhaul (DEMO)', CLIENTS[1].name, day(-15), 'Cheok Jia Jun', 'Submitted', 'Closed', 'Proceed'),
    tender('LSK-BB-003', 'ITB/BGT/' + YEAR + '/030', 'lsk', 'Gas Detector Calibration (DEMO)', CLIENTS[1].name, day(12), 'Dwayne Marshall Labangka', 'Not yet', 'Active', 'Evaluating', {
      checklist: { commercial: [item('Commercial Proposal Cover Letter', day(-1))], technical: [item('Letter of Compliance to SOW', day(5))] }
    }),
    tender('SP-BB-001', 'ITB/PTS/' + YEAR + '/003', 'sp', 'Tank Farm Inspection (DEMO)', CLIENTS[3].name, day(-30), 'Martin Prashant', 'Submitted', 'Awarded', 'Proceed'),
    tender('SP-BB-002', 'ITB/PTS/' + YEAR + '/006', 'sp', 'Fire Water Line Replacement (DEMO)', CLIENTS[3].name, day(-20), 'Martin Prashant', 'Submitted', 'Cancelled', 'Proceed'),
    tender('SP-BB-003', 'ITB/PTS/' + YEAR + '/009', 'sp', 'Tank Cleaning Package (DEMO)', CLIENTS[3].name, day(16), 'Martin Prashant', 'Not yet', 'Active', 'Evaluating')
  ];
  var COUNTERS = { lsb: 3, lsk: 3, sp: 3 };
  var OWNERS = {
    lsb: { bdHead: 'Mars Tan', phone: '+60 3 000 0001', email: 'bd.lsb@lenog.example' },
    lsk: { bdHead: 'Cheok Jia Jun', phone: '+60 82 000 0002', email: 'bd.lsk@lenog.example' },
    sp: { bdHead: 'Martin Prashant', phone: '+60 7 000 0003', email: 'bd.sp@lenog.example' }
  };

  // ── Client visits ─────────────────────────────────────────────────────────
  var VISITS = [
    { id: 11, date: day(-12), dateDisplay: show(day(-12)), reps: ['Mars Tan'], client: CLIENTS[0].name, contacts: [{ name: 'Farid Iskandar', position: 'Head of Maintenance', email: 'farid.iskandar@petrolux.example' }], purpose: 'Turnaround planning for next year', keyPoints: 'Client expects a bigger scope for mechanical works.', impact: 'Positive', opportunity: 'Flare line inspection', competitor: '', actions: 'Arrange a site walk.', support: '', status: 'Pending Follow-up' },
    { id: 12, date: day(-5), dateDisplay: show(day(-5)), reps: ['Cheok Jia Jun', 'Dwayne Marshall Labangka'], client: CLIENTS[1].name, contacts: [{ name: 'Rajesh Kumar', position: 'Turnaround Manager', email: 'rajesh.kumar@borneogas.example' }], purpose: 'Jetty fender condition review', keyPoints: 'Three fenders need replacement before the monsoon.', impact: 'Positive', opportunity: 'Jetty fender repair', competitor: '', actions: 'Submit the proposal.', support: '', status: 'Completed' }
  ];

  // ── Trading quotations (RFx and RFQ registers) ────────────────────────────
  function quote(no, entity, client, title, created, po, quoted, awarded, status, extra) {
    var mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(created.slice(5, 7)) - 1];
    var q = { id: 'TQ-DEMO-' + no, no: no, type: 'RFQ', category: 'Valves', brand: 'DEMO Brand', customerPo: po ? 'PO-' + no : '', title: title, client: client, createdDate: created, dueDate: '', poDate: po || '', month: mon, year: Number(created.slice(0, 4)), entity: entity, source: 'Trading-DEMO.xlsx', uploadedAt: day(-1) + 'T09:00:00', status: status, quotationAmount: quoted };
    if (status === 'Won') { q.awardedAmount = awarded; q.value = awarded / 1e6; q.jobNo = 'JOB-' + no; q.pic = 'Mars Tan'; } else { q.value = quoted / 1e6; }
    for (var k in (extra || {})) q[k] = extra[k];
    return q;
  }
  // The trading register matches the year the module data was recorded in
  // (fixtures-captured.js), so PO margins and reports line up with it.
  var y = String(T.captured && T.captured.capturedAt ? Number(T.captured.capturedAt.slice(0, 4)) : YEAR);
  var TRADING = [
    quote('Q' + y + '-101', 'lsb', CLIENTS[0].name, 'Gate valves 6 inch (DEMO)', y + '-01-14', y + '-02-03', 180000, 172000, 'Won'),
    quote('Q' + y + '-102', 'lsb', CLIENTS[2].name, 'Pressure gauges (DEMO)', y + '-02-10', '', 42000, null, 'Lost'),
    quote('Q' + y + '-103', 'lsk', CLIENTS[1].name, 'Marine hoses (DEMO)', y + '-03-05', y + '-03-28', 260000, 255000, 'Won'),
    quote('Q' + y + '-104', 'lsk', CLIENTS[1].name, 'Gaskets and studs (DEMO)', y + '-04-18', '', 35000, null, 'Lost'),
    quote('Q' + y + '-105', 'sp', CLIENTS[3].name, 'Tank level sensors (DEMO)', y + '-05-07', y + '-05-30', 98000, 96000, 'Won'),
    quote('Q' + y + '-106', 'lsb', CLIENTS[0].name, 'Safety relief valves (DEMO)', y + '-06-21', y + '-07-15', 310000, 300000, 'Won'),
    quote('Q' + y + '-107', 'lsb', CLIENTS[4].name, 'Boiler tubes (DEMO)', y + '-08-02', '', 450000, null, 'Lost'),
    quote('Q' + y + '-108', 'sp', CLIENTS[3].name, 'Fire hoses (DEMO)', y + '-09-12', y + '-10-01', 64000, 61000, 'Won')
  ];

  var store = {
    lenog_crm_clients: CLIENTS,
    lenog_crm_contacts: CONTACTS,
    lenog_crm_opps: OPPS,
    lenog_crm_opps_ctr: '30',
    lenog_crm_proposals: PROPOSALS,
    lenog_crm_pro_ctr: '50',
    lenog_crm_tenders: TENDERS,
    lenog_crm_bb_counters: COUNTERS,
    lenog_tenders_v20260824: '1',
    lenog_crm_entity_owners: OWNERS,
    lenog_crm_visits_v3: VISITS,
    lenog_crm_visit_counter: '12',
    lenog_crm_trading: TRADING
  };
  T.fixtures.store = store;
  T.fixtures.get = T.fixtures.get || {};

  // ── Screens built from the collections above ──────────────────────────────
  function tenders() { return T.storeValue('lenog_crm_tenders') || []; }
  T.route('GET', /^\/api\/activities$/, function () {
    return { status: 200, body: { records: tenders().map(function (t) {
      var checklist = {};
      ['commercial', 'technical'].forEach(function (type) {
        checklist[type] = ((t.checklist && t.checklist[type]) || []).map(function (i) { return { label: i.label, dueDate: i.dueDate, status: i.status }; });
      });
      return { eid: t.eid, bbRef: t.bbRef, client: t.client, checklist: checklist };
    }) } };
  });
  T.route('GET', /^\/api\/tender-performance$/, function () { return { status: 200, body: { records: tenders() } }; });
  T.route('GET', /^\/api\/trading-analytics$/, function (req) {
    if (req.query.get('mode') === 'records') return { status: 200, body: { records: T.storeValue('lenog_crm_trading') || [] } };
    return null;
  });
  // Customer jobs (customer-jobs.js), one for each quotation we won.
  T.route('GET', /^\/api\/customer-jobs$/, function () {
    var progress = { 101: [true, -120], 103: [true, -60], 105: [true, -20], 106: [false, -6], 108: [false, 12] };
    var jobs = TRADING.filter(function (q) { return q.status === 'Won'; }).map(function (q) {
      var p = progress[q.no.slice(-3)], done = p[0];
      return { id: q.entity + ':' + q.jobNo, entity: q.entity, job: q.jobNo, type: q.type, category: q.category, brands: q.brand, order: q.customerPo, date: q.poDate, title: q.title,
        client: q.client, rfq: '', pic: q.pic, due: day(p[1]), pr: 1, po: done ? 1 : 0, invoice: done ? 1 : 0, do: done ? 1 : 0, done: done, lines: 1, mixed: false,
        match: 'order', amount: Math.round(q.awardedAmount * 100), quotes: [q.no] };
    });
    return { status: 200, body: { jobs: jobs, imports: {}, notes: [], available: true, today: day(0) } };
  });
  // ── Module screens recorded from the real server (fixtures-captured.js) ────
  var C = T.captured;
  if (!C) return;
  var live = clone(C.get || {});
  T.capturedLive = live;
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function ok(body) { return { status: 200, body: clone(body) }; }
  function refuse(text) { return { status: 403, body: { error: text } }; }
  var NOT_THIS_STEP = 'In the tutorial this save only works at the step that asks for it. Nothing was saved.';
  function esc(re) { return re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // A recorded save answers only when the lesson step that asks for it has
  // accepted the request; the screens it changes then show the recorded result.
  Object.keys(C.saves || {}).forEach(function (key) {
    var s = C.saves[key];
    T.route(s.method, new RegExp('^' + esc(s.path) + '$'), function (req) {
      if (T.pendingRequest !== req) return refuse(NOT_THIS_STEP);
      Object.keys(s.get || {}).forEach(function (p) { live[p] = clone(s.get[p]); });
      return ok(s.response);
    });
  });

  // Previews change nothing, so they answer whenever the inputs match the demo.
  var posts = C.posts || {};
  if (posts['equipment-preview']) {
    T.route('POST', /^\/api\/equipment\/rates\/preview$/, function (req) {
      var name = decodeURIComponent((req.headers && req.headers['x-filename']) || '');
      if (name !== 'Equipment-Rates-DEMO.xlsx') return { status: 422, body: { error: 'In the tutorial, upload the demo workbook Equipment-Rates-DEMO.xlsx (the lesson card has a link to download it). Nothing was saved.' } };
      return ok(posts['equipment-preview'].response);
    });
  }
  T.route('DELETE', /^\/api\/[a-z-]+(\/[a-z-]+)?\/preview\/[^/]+$/, function () { return { status: 200, body: { ok: true } }; });
  if (posts['report-preview']) {
    var rb = posts['report-preview'].body;
    T.route('POST', /^\/api\/reports\/preview$/, function (req) {
      var b = req.body || {};
      if (b.type !== rb.type || Number(b.year) !== rb.year || Number(b.month) !== rb.month) {
        var label = new Date(Date.UTC(rb.year, rb.month - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
        return { status: 422, body: { error: 'The tutorial has demo data for one report only: Monthly, ' + label + '. Choose that period to see the preview.' } };
      }
      return ok(posts['report-preview'].response);
    });
  }
  T.route('GET', /^\/api\/reports$/, function () { return ok({ reports: [] }); });

  // Imports, saved reports and exports are switched off in the tutorial.
  T.route('POST', /^\/api\/.+\/(import|confirm)$/, function () { return refuse('Importing is switched off in the tutorial. In the real CRM this button saves the reviewed rows. Nothing was saved.'); });
  T.route('POST', /^\/api\/reports(\/.*)?$/, function (req) {
    if (/\/export\//.test(req.path)) return refuse('Exports are switched off in the tutorial. Outside the tutorial this downloads the report as a file.');
    return refuse('Saving reports is switched off in the tutorial. Nothing was saved.');
  });

  // The one off SWEC masterlist migration review is an administrator task, not daily work.
  T.route('GET', /^\/api\/swec-code\/migration$/, function () { return { status: 404, body: { error: 'The SWEC migration review is not part of the tutorial.' } }; });

  // Everything else the module screens read comes from the recording.
  T.route('GET', /^\/api\//, function (req) {
    var full = req.path + (req.search || '');
    if (Object.prototype.hasOwnProperty.call(live, full)) return ok(live[full]);
    if (Object.prototype.hasOwnProperty.call(live, req.path)) return ok(live[req.path]);
    return null;
  });
})();
