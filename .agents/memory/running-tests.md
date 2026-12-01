---
name: Running server tests locally
description: Why API tests return 401 in this workspace and how to run them
---
API tests that sign in with the X-User-Email header fail with 401 when the workspace's SSO_* secrets are present, because auth then runs in portal mode.
**Why:** admin.js only trusts the header outside portal mode.
**How to apply:** run tests with `env -u SSO_ISSUER -u SSO_PORTAL_URL -u SSO_CLIENT_ID -u SSO_CLIENT_SECRET -u SSO_REDIRECT_URI node --test ...`. The browser checks use `/repl/tools/bin/chromium`.
