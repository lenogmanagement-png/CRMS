---
name: Preview routing
description: Workflow configuration and public preview port mapping can become inconsistent.
---

Workflow configuration can restore stale port mappings even after a validated configuration replacement. Apply any routing correction after workflow configuration, then confirm the public development URL responds.

**Why:** A healthy server on port 5000 and a running workflow still produced HTTP 502 because the primary external route pointed at port 3000. Configuring the workflow restored that stale mapping after it had been corrected.

**How to apply:** Inspect the current port mappings after workflow changes. Check both the local listener and the public preview URL; a successful local screenshot alone does not verify proxy routing. Use the validated configuration replacement mechanism for routing corrections.

For this single-server app, keep the Run button pointed directly at its server workflow rather than an unnecessary parent workflow.

**Why:** Workflow configuration automatically inserts a parent wrapper even when only one service exists. A wrapper has appeared in the file without appearing in the workflow registry, complicating diagnosis of recurring failed status.

**How to apply:** After configuring workflows, inspect both the registry and the Run button target. When investigating recurring startup failures, verify a full stop releases the server port and a subsequent start serves the public preview. Do not assume the wrapper caused the failure without further evidence.

Do not equate a failed workflow status with an application crash when the public preview still returns HTTP 200.

**Why:** Workflow tracking has reported failure without a crash log while the server remained healthy and listening, including after recreating the registration under a different name. A leftover listener can then block a new launch.

**How to apply:** Compare workflow status, the actual listener, and public HTTP responses before changing application code. Report a clean restart as recovery, not proof that the recurring tracking issue is permanently resolved. Renaming or recreating the workflow has not resolved this discrepancy; do not present those approaches as a confirmed fix.

Do not start a second CRM server on the managed workflow's port for manual verification.

**Why:** A separate coding session repeatedly launched the production entry point through `npm start` on port 5000 while the workflow used the development entry point. The separate server served healthy responses but blocked the workflow with `EADDRINUSE`. This explains some, not all, observed failures.

**How to apply:** Inspect the listener's command and parent before treating a healthy response as proof that the managed workflow is running. Use the existing workflow for preview checks, or an isolated temporary port and database for entry-point tests. A competing launch may return if another session is still starting it.

Serve workspace HTML and its JavaScript from the same revision. Do not cache the workspace homepage at startup while serving scripts from disk.

**Why:** Trading Performance crashed when a new script expected reconciliation markup missing from the old homepage, even though the server was ready.

**How to apply:** When a browser error references a missing element that exists on disk, compare the served HTML and JavaScript with the workspace files before editing the UI.

Sign-in cannot complete inside the embedded preview panel. The CRM and LENOG Portal cookies are SameSite=Lax, and the browser drops them in a cross-site frame, so the Portal shows "redirected you too many times".
**Why:** reported by the user on 30 Nov 2026 while the server was healthy (local and public URLs both returned 200).
**How to apply:** tell the user to open the preview in a new browser tab. Don't loosen cookies to SameSite=None to make the frame work; that weakens CSRF protection.

When scaffolding a design preview alongside this npm CRM, verify the original server dependencies and the preview dependencies separately.
**Why:** Automatic preview creation ran pnpm at the repository root, replacing native SQLite bindings and leaving Vite missing from the nested preview.
**How to apply:** Keep the original npm lockfile authoritative, use npm ci at root if needed, install the preview's dependencies from its directory, and check both workflows.
