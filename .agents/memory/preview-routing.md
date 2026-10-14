---
name: Preview routing
description: Workflow configuration and public preview port mapping can become inconsistent.
---

Workflow configuration can restore stale port mappings even after a validated configuration replacement. Apply any routing correction after workflow configuration, then confirm the public development URL responds.

**Why:** A healthy server on port 5000 and a running workflow still produced HTTP 502 because the primary external route pointed at port 3000. Configuring the workflow restored that stale mapping after it had been corrected.

**How to apply:** Inspect the current port mappings after workflow changes. Check both the local listener and the public preview URL; a successful local screenshot alone does not verify proxy routing. Use the validated configuration replacement mechanism for routing corrections.
