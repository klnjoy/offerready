'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../premium/scenarios');

test('scenarios dispatcher preserves list/generate/slug routes', () => {
  assert.equal(handler._route({ url: '/api/premium/scenarios', query: {} }), 'list');
  assert.equal(handler._route({ url: '/api/premium/scenarios?op=list', query: { op: 'list' } }), 'list');
  assert.equal(handler._route({ url: '/api/premium/scenarios?op=generate', query: { op: 'generate' } }), 'generate');
  assert.equal(handler._route({ url: '/api/premium/scenarios/generate', query: {} }), 'generate');
  const req = { url: '/api/premium/scenarios?op=slug&slug=abc', query: { op: 'slug', slug: 'abc' } };
  assert.equal(handler._route(req), 'slug');
  assert.equal(req.query.slug, 'abc');
  const direct = { url: '/api/premium/scenarios/my%20slug', query: {} };
  assert.equal(handler._route(direct), 'slug');
  assert.equal(direct.query.slug, 'my slug');
});
