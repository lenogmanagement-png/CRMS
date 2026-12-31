'use strict';
// Runs the unit and runtime test suite with LENOG Portal sign-in switched off.
// Replit workspaces hold the SSO_* / CRM_OIDC_* / CRM_PORTAL_* secrets, which put
// admin.js in Portal mode. Tests sign in with the legacy X-User-Email header, so
// with those secrets present they all fail with 401. Tests that need Portal mode
// set their own values explicitly.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// REPLIT_DEV_DOMAIN and DEV_LOGIN_* would switch on the preview sign-in (dev-login.js).
const AUTH_ENV = /^(SSO_|CRM_OIDC_|CRM_PORTAL_|CRM_AUTH_MODE$|REPLIT_DEV_DOMAIN$|DEV_LOGIN_)/;
const env = { ...process.env };
const removed = Object.keys(env).filter(name => AUTH_ENV.test(name)).sort();
for (const name of removed) delete env[name];
if (removed.length) console.log(`run-tests: ignoring Portal sign-in settings for tests (${removed.join(', ')})`);

const dir = path.join(__dirname, '..', 'tests');
const requested = process.argv.slice(2);
const files = requested.length ? requested : fs.readdirSync(dir).filter(name => name.endsWith('.test.js')).sort().map(name => path.join('tests', name));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env, cwd: path.join(__dirname, '..') });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
