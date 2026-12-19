'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { _geoFromHeaders } = require('../me/plan');

test('geo returns decoded city, no IP', () => {
  assert.deepEqual(_geoFromHeaders({
    'x-vercel-ip-country': 'US',
    'x-vercel-ip-country-region': 'NC',
    'x-vercel-ip-city': 'San%20Francisco',
    'x-forwarded-for': '203.0.113.7',
  }), { country: 'US', region: 'NC', city: 'San Francisco' });
});

test('geo city absent or invalid is empty', () => {
  assert.equal(_geoFromHeaders({}).city, '');
  assert.equal(_geoFromHeaders({ 'x-vercel-ip-city': '<script>' }).city, '');
  assert.equal(_geoFromHeaders({ 'x-vercel-ip-city': 'Z%C3%BCrich' }).city, 'Zürich');
});
