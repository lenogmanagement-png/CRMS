# User & Access Management — Development verification

Implemented and loaded in the existing Development preview on port 5000. Open **Admin → Access** and refresh the page to load the new editor. No publishing/deployment action was taken.

## Interface

The horizontal permission matrix has been replaced with a searchable user directory and a single-user access editor. The page retains LENOG's green palette, typography, sidebar and account header.

- Total Users, Active Users and Inactive Users cards.
- Name/email search and Active/Inactive filtering.
- Add User dialog; new accounts start with all permissions explicitly disabled.
- Selected user's name, read-only email and active-state control.
- Five collapsible categories: Shared Resources & Pipeline, Database Management, Analytics, Reports and Administration. All 22 requested module entries are present.
- Independent View/Edit controls, category Select All View/Edit, and disabled Edit controls where the module exposes no editing actions.
- Draft changes, explicit Save Changes and Cancel controls, save confirmation and unsaved-change warnings on user selection, CRM navigation, Analytics overlays, sign-out and browser unload. Cancel restores the saved settings.
- Save errors retain the draft. Concurrent account updates return 409 rather than silently overwriting a newer change.
- User removal remains available with explicit confirmation; the backend retains its last-active-administrator safeguard. No existing user was removed or recreated during implementation.

Edit enables View. Clearing View clears Edit. Bulk Edit applies only to modules with supported actions. Activities, Tender Performance, Customer PO Performance and Activities Log currently have no editing operations; Edit is disabled for these rows. Existing stored values are not silently reset merely because a module is read-only. Report actions continue to require the existing reporting capabilities and Reports View/Edit checks.

## Backend authorization and compatibility

The existing `admin.js` authentication, Portal integration, active-account checks, audit trail and JSON permission store are reused. No authentication or Portal code was modified. There are no schema migrations, new tables or columns.

The existing `equipment` permission now labels Machinery & Equipment. Five newly separated keys use the existing `app_users.perms` JSON column:

| New key | Existing guard inherited when the new key is absent on an existing account |
| --- | --- |
| `activities` | Effective Tenders & Trading permission |
| `bapteec_bom` | Effective Database Management (`equipment`) permission |
| `bapteec_inquiry` | Effective Database Management (`equipment`) permission |
| `swec_code` | Effective Database Management (`equipment`) permission |
| `admin_log` | Effective Admin (`admin`) permission |

Explicit new values, including denials, always win. Mapping is performed when records are read; startup does not rewrite users. On an authorized access update, normalized keys are stored while unrelated and unknown permission keys are preserved. New accounts do not inherit these split permissions. `admin` remains User Access, so existing administrator safeguards and report-action compatibility remain intact.

Each database tool now enforces its own permission before reading its tables, history, imports, previews or mutation routes. The activity log API checks `admin_log`. Activities uses a new guarded read-only `/api/activities` projection containing only reference, entity, client and checklist label/date/status fields; granting Activities does not grant the full operational Tenders collection.

The Analytics restrictions from the [initial security enhancement](analytics-access-control.md) remain enforced: individual API guards, independent sidebar/navigation access, authorized section selection, section checks on saved snapshots/history/refresh/finalization/remarks, PDF/Excel exports, and permission rechecks when signed preview receipts are reused. Explicit requests for restricted sections return 403. A consolidated saved report containing any restricted section is denied as a whole, since its summaries and remarks can combine source data.

## Existing records and runtime database files

Before restarting the Development server, a fingerprint was recorded over all columns of all seven existing `app_users` rows. The complete fingerprint and row count matched after restart. No existing account, password/identity column, activation flag or stored permission JSON was changed by the restart. No real-user permission updates were made for the demonstration; browser scenarios used isolated in-memory accounts.

The Development restart checkpointed the existing SQLite WAL into `crm.db`. The live `crm.db`, `crm.db-wal` and `crm.db-shm` are runtime state, not a schema migration or feature deployment artifacts; do not replace them from the source diff.

## Files affected by this restructuring

The earlier Analytics changes are retained; their file list is in the initial security report. This restructuring adds or changes:

| Files | Purpose |
| --- | --- |
| `public/admin-access-ui.js` (new) | User directory, KPIs, account editor, grouped draft permissions, bulk controls, save/cancel, confirmation, activation, creation/removal and unsaved-change protection. |
| `public/admin-access.css` (new) | Responsive LENOG-themed layout, user selection, permission categories and persistent desktop save controls. |
| `public/index.html` | Replace matrix markup with editor mount, load assets, independent sidebar/navigation mappings, separate Activities loading and log-only access. |
| `admin.js` | Grouped module metadata, read-only action metadata, safe legacy mappings, independent Activities/log guards, activity projection and optional optimistic concurrency check on user saves. |
| `bapteec-bom.js`, `bapteec-inquiry.js`, `swec-code.js`, `swec-code-import.js` | Independent database-module API guards. |
| `public/bapteec-bom-ui.js`, `public/bapteec-inquiry-ui.js`, `public/swec-code-ui.js`, `public/swec-code-import-ui.js` | Corresponding independent frontend View/Edit checks. |
| `tests/user-access-management.test.js` (new) | Catalog, migration/preservation, independent database/log/activity guards, narrow activity projection, concurrency, deactivation and last-admin protection. |
| `tests/equipment.test.js` | Updated label and sidebar expectations for the separated database tools. |
| `scripts/test-analytics-access-browser.js` | Full selected-user editing, draft/save/cancel, persistence, restricted-user login, reports/downloads, bulk safeguards, activation, creation/search and desktop/mobile verification. |
| `docs/user-access-management.md` (new), `docs/analytics-access-control.md` | This current report and a link from the initial report to the new interface. |

## Test results

| Check | Result |
| --- | --- |
| `npm test` | **307 tests: 302 passed, 0 failed, 5 skipped.** |
| Additional Portal SSO/OIDC and stability suites with Chromium | **38 passed, 0 failed, 0 skipped.** Covers the three browser cases skipped by the default suite, plus login/logout, outages, concurrency, SQLite lock handling, and crash/restart preservation. |
| New access-management backend tests | Both passed; included in the full suite. |
| Analytics/access-management Chromium script | Passed the requested restriction/save/refresh/login flow, authorized module visibility, blocked navigation/API access, authorized-only generated report sections and PDF/Excel downloads, draft isolation, Cancel, discard warnings, View/Edit dependency, bulk safeguards, activation, adding/searching users and desktop/mobile overflow checks. |
| `npm run build` | Passed: 57 JavaScript files, four inline scripts, runtime dependencies and SQLite native binding. |
| `git diff --check` | Passed. |
| Development health/catalog | Ready; 22 modules in all five requested categories. |
| Existing-user preservation | All seven complete account rows unchanged after Development restart. |

The two production durability rehearsals remain skipped because they require an approved frozen production backup. No production migration, deployment or publishing was performed.

## Development demonstration

The isolated browser demonstration follows the requested sequence: select a user, expand Analytics, disable Trading Performance and Customer PO Performance, save, refresh, sign in as that user, verify those modules are hidden/denied, open the other three Analytics modules, and generate/download a report containing only the authorized sections. Tests verify draft changes do not write until Save.

Screenshots generated using in-memory demo accounts:

- Desktop: `/tmp/lenog-access-preview/desktop.png`
- Mobile: `/tmp/lenog-access-preview/mobile.png`

Reproduce the browser run with installed Playwright and Chromium:

```sh
PLAYWRIGHT_MODULE=/mnt/pid2/node_modules/playwright \
CHROMIUM_PATH=/repl/tools/bin/chromium \
REPORT_CHART_BUNDLE=/tmp/analytics-chart.umd.js \
node scripts/test-analytics-access-browser.js
```

`REPORT_CHART_BUNDLE` points to a local copy of the unchanged Chart.js 4.4.0 asset already used by the CRM. Optional `UAM_ICON_CSS` and `UAM_ICON_FONT` paths supply the existing Tabler stylesheet/font for offline screenshots. `UAM_ARTIFACT_DIR` overrides the screenshot directory. The script starts its own isolated database and local server; it does not write the Development database.
