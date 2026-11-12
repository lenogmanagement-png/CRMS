'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const selectedFile = path.join(__dirname, 'deployment-recovery', 'selected.sqlite');
const fault = code => Object.assign(new Error(code), { code });

function approvedSnapshot(approval, validate, file = selectedFile) {
  if (!approval) return null;
  if (!/^[a-f0-9]{64}$/.test(approval)) throw fault('CRM_RECOVERY_APPROVAL_INVALID');
  let data;
  try { data = fs.readFileSync(file); } catch { throw fault('CRM_RECOVERY_ARTIFACT_MISSING'); }
  const actual = crypto.createHash('sha256').update(data).digest('hex');
  if (actual !== approval) throw fault('CRM_RECOVERY_APPROVAL_MISMATCH');
  if (validate) validate(data);
  return data;
}

// Called only after explicit approval of this exact frozen snapshot. All writes
// are inside one transaction; existing records and unrelated databases are never
// replaced. An existing snapshot always takes precedence over the recovery file.
async function initializeApprovedSnapshot(pool, { approval, validate, file = selectedFile, host, database, expectedHost }) {
  const data = approvedSnapshot(approval, validate, file);
  if (!data) return false;
  // Only an explicitly pinned Replit production database (never heliumdb) may be on `helium`.
  if (require('./persistence-config').isDevelopmentDatabase({ host, database, expectedHost })) throw fault('CRM_RECOVERY_DEVELOPMENT_DATABASE_FORBIDDEN');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL synchronous_commit=on');
    await client.query('SELECT pg_advisory_xact_lock($1)', [726541]);
    const relations = (await client.query("SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','f')")).rows;
    if (relations.some(r => r.schema !== 'public' || !['crm_snapshot', 'crm_recovery_receipts'].includes(r.name))) throw fault('CRM_RECOVERY_DATABASE_NOT_EMPTY');
    const snapshotExists = relations.some(r => r.name === 'crm_snapshot');
    if (snapshotExists) {
      const existing = await client.query('SELECT id FROM public.crm_snapshot');
      if (existing.rows.some(r => r.id === 1)) { await client.query('ROLLBACK'); return false; }
      if (existing.rows.length) throw fault('CRM_RECOVERY_DATABASE_NOT_EMPTY');
    }
    if (relations.some(r => r.name === 'crm_recovery_receipts')) {
      if ((await client.query('SELECT 1 FROM public.crm_recovery_receipts LIMIT 1')).rows.length) throw fault('CRM_RECOVERY_ALREADY_USED');
    }
    if (!snapshotExists) {
      await client.query('CREATE TABLE public.crm_snapshot (id INTEGER PRIMARY KEY,version BIGINT NOT NULL,data BYTEA NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    }
    await client.query('CREATE TABLE IF NOT EXISTS public.crm_recovery_receipts (snapshot_sha256 TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    await client.query('INSERT INTO public.crm_recovery_receipts (snapshot_sha256) VALUES ($1)', [approval]);
    await client.query('INSERT INTO public.crm_snapshot (id,version,data) VALUES (1,1,$1)', [data]);
    const readback = (await client.query('SELECT version,data FROM public.crm_snapshot WHERE id=1')).rows[0];
    if (readback?.version !== '1' || !Buffer.isBuffer(readback.data) || !readback.data.equals(data)) throw fault('CRM_RECOVERY_READBACK_MISMATCH');
    if (validate) validate(readback.data);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

module.exports = { approvedSnapshot, initializeApprovedSnapshot };
