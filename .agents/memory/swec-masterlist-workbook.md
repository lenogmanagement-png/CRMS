---
name: SWEC masterlist workbook facts
description: Structure of the user's SWEC Masterlist (LSB, LSK, SP) workbook and how it relates to CRM SWEC data
---
- The workbook has these tabs: Full PLMS List (master: 1136 unique codes, 1880 Code+MOO rows, 12 MOO types, Category Level 1-3, Description), LSB / LSK / SP (approved active Code+MOO per entity), and All Entities (formula view of the Code+MOO combinations held by at least one entity).
- The user states that "Full PLMS List" is where the main database starts. The expected totals are 1136 unique codes and 1880 Code+MOO rows.
- Validity is one PETRONAS licence expiry date per entity (in cell D3 of each entity tab), not a date per code. All 206 approved CRM SWEC records carry LSB's licence date.
- The CRM's existing 228 SWEC records match the workbook's LSB tab (206 codes overlap), so they are LSB data. The user has not yet confirmed this explicitly.
- The workbook has no BM %, MTR, principal or approval dates.

**Why:** The user provided the workbook as the source of truth for the multi-entity SWEC redesign.
**How to apply:** Import PLMS as master/MOO. Import the entity tabs as registrations keyed by Entity+Code+MOO. Derive the All Entities view instead of storing it.
