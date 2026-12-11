'use strict';

// Build checks must not start the app, open crm.db, or connect to PostgreSQL.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

function checkDeployment() {
  // Approval binds a release to the exact frozen artifact, never mutable crm.db.
  // This check reads bytes only and makes no database connection.
  if (process.env.CRM_RECOVERY_APPROVED_SHA256) {
    require('../snapshot-recovery').approvedSnapshot(process.env.CRM_RECOVERY_APPROVED_SHA256);
  }
  let scripts = 0;
  for (const directory of [root, path.join(root, 'public'), path.join(root, 'public/tutorial'), path.join(root, 'public/tutorial/lessons')]) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const filename = path.join(directory, entry.name);
      new vm.Script(fs.readFileSync(filename, 'utf8'), { filename });
      scripts++;
    }
  }

  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  let inline = 0;
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    new vm.Script(match[2], { filename: `public/index.html inline script ${++inline}` });
  }
  if (!inline) throw new Error('The CRM page is missing its application scripts.');

  const dependencies = require(path.join(root, 'package.json')).dependencies;
  for (const name of Object.keys(dependencies)) require(name);

  // Loading the module alone does not load better-sqlite3's native binding.
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  try {
    if (db.prepare('SELECT 1 AS ready').get().ready !== 1) {
      throw new Error('SQLite native binding check failed.');
    }
  } finally {
    db.close();
  }
  console.log(`Deployment build passed: ${scripts} JavaScript files, ${inline} inline scripts, all runtime dependencies and the SQLite native binding.`);
}

try {
  checkDeployment();
} catch (error) {
  console.error('Deployment build failed:', error.stack || error.message);
  process.exitCode = 1;
}
