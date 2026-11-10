'use strict';

function required(env = process.env) {
  return !!env.REPLIT_DEPLOYMENT || env.CRM_PERSIST === '1';
}

function configuration(env = process.env) {
  const source = env.CRM_SNAPSHOT_DATABASE_URL ? 'CRM_SNAPSHOT_DATABASE_URL' : 'DATABASE_URL';
  const connectionString = env[source] || '';
  let host = null, provider = 'unconfigured', valid = false;
  try {
    const url = new URL(connectionString);
    valid = ['postgres:', 'postgresql:'].includes(url.protocol) && !!url.hostname && !!url.pathname.slice(1);
    if (valid) {
      host = url.hostname;
      provider = host === 'helium' ? 'replit-helium' : host.endsWith('.neon.tech') ? 'neon' : 'postgresql';
    }
  } catch {}
  return { required: required(env), production: !!env.REPLIT_DEPLOYMENT, source, connectionString, host, provider, valid, recoveryApproval: env.CRM_RECOVERY_APPROVED_SHA256 || '' };
}

// Driver messages can contain connection strings or SQL values. Log codes only.
function safeError(error) {
  return { code: /^[A-Z0-9_]{1,64}$/.test(error?.code || '') ? error.code : 'CRM_PERSISTENCE_ERROR' };
}

module.exports = { required, configuration, safeError };
