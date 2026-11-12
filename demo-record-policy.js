'use strict';
// Exact user-confirmed prototype copies, retained in storage until deletion approval.
// The manifest is a denylist, never a source of business records or a fallback.
const { isDeepStrictEqual } = require('node:util');
const records = [
  {
    "ref": "PRO-2025-047",
    "eid": "lsb",
    "name": "Refinery TA Maintenance 2026",
    "client": "PETRONAS Carigali",
    "v": 8.5,
    "sub": "5 May 2026",
    "subDate": "2026-05-05",
    "dl": "30 May 2026",
    "dlDate": "2026-05-30",
    "dlw": true,
    "rev": "Rev 1",
    "st": "Submitted",
    "sc": "bs",
    "apr": "Approved",
    "aprc": "bs",
    "own": "Mars Tan",
    "linkedOppId": "OPP-014",
    "linkedVisitId": "",
    "commNotes": "Standard TA proposal. CCO reviewed.",
    "techNotes": ""
  },
  {
    "ref": "PRO-2025-043",
    "eid": "lsb",
    "name": "Vessel Drydock Maintenance Services",
    "client": "MISC Berhad",
    "v": 4.1,
    "sub": "—",
    "subDate": "",
    "dl": "22 Jun 2026",
    "dlDate": "2026-06-22",
    "dlw": false,
    "rev": "Rev 0",
    "st": "Internal review",
    "sc": "bw",
    "apr": "Pending — blocked",
    "aprc": "bw",
    "own": "Jason Ng",
    "linkedOppId": "OPP-011",
    "linkedVisitId": "",
    "commNotes": "Blocked — CCO approval required before submission.",
    "techNotes": ""
  },
  {
    "ref": "PRO-2025-039",
    "eid": "lsk",
    "name": "Plant Maintenance Contract Ext.",
    "client": "PTTEP International",
    "v": 6.3,
    "sub": "1 Apr 2026",
    "subDate": "2026-04-01",
    "dl": "—",
    "dlDate": "",
    "dlw": false,
    "rev": "Rev 2",
    "st": "Accepted",
    "sc": "bs",
    "apr": "Approved",
    "aprc": "bs",
    "own": "Cheok Jia Jun",
    "linkedOppId": "OPP-009",
    "linkedVisitId": "",
    "commNotes": "Second revision accepted. Awaiting PO.",
    "techNotes": ""
  },
  {
    "ref": "PRO-2025-035",
    "eid": "lsk",
    "name": "Subsea Pipeline Inspection Services",
    "client": "Shell Malaysia",
    "v": 3.2,
    "sub": "—",
    "subDate": "",
    "dl": "TBC",
    "dlDate": "",
    "dlw": false,
    "rev": "Rev 0",
    "st": "Draft",
    "sc": "bn",
    "apr": "Not submitted",
    "aprc": "bn",
    "own": "Cheok Jia Jun",
    "linkedOppId": "OPP-008",
    "linkedVisitId": "",
    "commNotes": "",
    "techNotes": ""
  },
  {
    "ref": "PRO-2025-029",
    "eid": "sp",
    "name": "Hook-up & Commissioning Jerneh",
    "client": "ExxonMobil Malaysia",
    "v": 12.8,
    "sub": "10 May 2026",
    "subDate": "2026-05-10",
    "dl": "15 Jun 2026",
    "dlDate": "2026-06-15",
    "dlw": true,
    "rev": "Rev 1",
    "st": "Submitted",
    "sc": "bs",
    "apr": "Approved",
    "aprc": "bs",
    "own": "Mars Tan",
    "linkedOppId": "OPP-006",
    "linkedVisitId": "",
    "commNotes": "H&C Jerneh — bid under evaluation.",
    "techNotes": ""
  }
];
const key = 'lenog_crm_proposals';
function confirmed(record) {
  return records.some(sample => isDeepStrictEqual(record, sample));
}
function visibleValue(storeKey, value) {
  if (storeKey !== key) return value;
  const list = JSON.parse(value);
  return Array.isArray(list) ? JSON.stringify(list.filter(record => !confirmed(record))) : value;
}
function preservePending(storeKey, oldValue, newValue) {
  if (storeKey !== key || !oldValue) return newValue;
  const previous = JSON.parse(oldValue);
  const pending = Array.isArray(previous) ? previous.filter(confirmed) : [];
  if (!pending.length) return newValue;
  const next = newValue == null ? null : JSON.parse(newValue);
  if (!Array.isArray(next) || next.some(record => pending.some(p => p.ref === record.ref) && !confirmed(record))) {
    throw Object.assign(new Error('Confirmed prototype proposals are retained pending database deletion approval. Use a new proposal reference.'), { status: 409 });
  }
  return JSON.stringify([...next.filter(record => !confirmed(record)), ...pending]);
}
module.exports = { confirmed, visibleValue, preservePending };
