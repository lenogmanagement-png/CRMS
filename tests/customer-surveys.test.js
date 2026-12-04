'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { clean, summarize, rateLimiter } = require('../customer-surveys');

test('survey: valid response is cleaned and optional fields may be empty', () => {
  const r = clean({ entity: 'lsk', overall: '4', recommend: 10, speed: '', improve: '  Faster quotes \r\n please ', email: '' });
  assert.equal(r.overall, 4);
  assert.equal(r.recommend, 10);
  assert.equal(r.speed, null);
  assert.equal(r.improve, 'Faster quotes \n please');
  assert.equal(r.name, '');
});

test('survey: required answers, ranges, lengths and email are enforced', () => {
  assert.throws(() => clean({ overall: 4, recommend: 5 }), /Lenog company/);
  assert.throws(() => clean({ entity: 'lsb', recommend: 5 }), /Overall rating/);
  assert.throws(() => clean({ entity: 'lsb', overall: 6, recommend: 5 }), /between 1 and 5/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 11 }), /between 0 and 10/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2.5 }), /between 0 and 10/);
  assert.throws(() => clean({ entity: 'xx', overall: 3, recommend: 2 }), /Lenog company/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2, improve: 'x'.repeat(2001) }), /too long/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2, email: 'not-an-email' }), /valid email/);
});

test('survey: recommend score is promoters % minus detractors %', () => {
  const rows = [9, 10, 8, 3].map((recommend, i) => ({ recommend, overall: i + 2, speed: i ? 4 : null }));
  const s = summarize(rows);
  assert.equal(s.nps, 25); // 2 promoters, 1 detractor, 4 responses
  assert.equal(s.overall, 3.5);
  assert.equal(s.areas.speed, 4);
  assert.equal(summarize([]).nps, null);
});

test('survey: rate limiter caps each connection per hour', () => {
  let t = 0; const allow = rateLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.ok(allow('a'));
  assert.equal(allow('a'), false);
  assert.ok(allow('b'));
  t = 3600e3 + 1;
  assert.ok(allow('a'));
});
