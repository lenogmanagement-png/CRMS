'use strict';
// Durability and TLS assessment shared by the runtime, import tool and inspector.
const test = require('node:test');
const assert = require('node:assert/strict');
const { assessDurability, assessTransport } = require('../persistence-config');

const NEON = 'ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech';
const neon = { fsync: 'off', synchronous_commit: 'on', full_page_writes: 'off', synchronous_standby_names: 'walproposer', neon_safekeepers: 'sk-1:5454,sk-2:5454,sk-3:5454' };

test('standard PostgreSQL still requires fsync=on and synchronous commit', () => {
  assert.deepEqual(assessDurability({ fsync: 'on', synchronous_commit: 'on' }, 'db.example'), { ok: true, mode: 'local-fsync' });
  assert.equal(assessDurability({ fsync: 'on', synchronous_commit: 'remote_apply' }, 'db.example').ok, true);
  for (const s of [{ fsync: 'off', synchronous_commit: 'on' }, { fsync: 'on', synchronous_commit: 'off' }, { fsync: 'on', synchronous_commit: 'local' }, {}])
    assert.equal(assessDurability(s, 'db.example').code, 'CRM_DATABASE_DURABILITY_UNVERIFIED', JSON.stringify(s));
});

test('Neon fsync=off accepted only with every safekeeper signal on a real neon.tech direct host', () => {
  assert.deepEqual(assessDurability(neon, NEON), { ok: true, mode: 'neon-safekeepers' });
  const refused = {
    'generic host with Neon-like settings': [neon, 'db.example'],
    'look-alike host': [neon, 'ep-x.neon.tech.attacker.example'],
    'suffix without dot': [neon, 'evilneon.tech'],
    'pooler endpoint': [neon, 'ep-x-pooler.c-2.ap-southeast-1.aws.neon.tech'],
    'no safekeepers': [{ ...neon, neon_safekeepers: '' }, NEON],
    'safekeepers unknown': [{ ...neon, neon_safekeepers: null }, NEON],
    'not walproposer': [{ ...neon, synchronous_standby_names: '' }, NEON],
    'async commit': [{ ...neon, synchronous_commit: 'off' }, NEON],
    'local commit': [{ ...neon, synchronous_commit: 'local' }, NEON],
  };
  for (const [name, [s, host]] of Object.entries(refused)) assert.equal(assessDurability(s, host).ok, false, name);
});

test('TLS is verified on the client side of the actual connection', () => {
  const client = stream => ({ connection: { stream } });
  assert.equal(assessTransport(client({ encrypted: true, authorized: true, getProtocol: () => 'TLSv1.3' }), NEON).ok, true);
  assert.equal(assessTransport(client({ encrypted: true, authorized: false }), NEON).code, 'CRM_DATABASE_TLS_CERTIFICATE_UNVERIFIED');
  assert.equal(assessTransport(client({}), NEON).code, 'CRM_DATABASE_TLS_NOT_IN_USE');
  assert.equal(assessTransport(null, NEON).code, 'CRM_DATABASE_TLS_NOT_IN_USE');
  const local = assessTransport(client({}), '127.0.0.1');
  assert.equal(local.ok, true); assert.equal(local.loopback, true, 'only loopback test fixtures are exempt');
  assert.equal(assessTransport(client({}), 'helium').ok, false);
});
