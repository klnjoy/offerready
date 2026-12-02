'use strict';
const test = require('node:test');
const assert = require('node:assert');
const handler = require('../me/plan.js');

function call(req) {
  return new Promise((resolve) => {
    const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; return this; },
      status(c) { this.statusCode = c; return this; }, end(b) { resolve({ status: this.statusCode, body: b ? JSON.parse(b) : null }); } };
    handler(Object.assign({ headers: {}, query: {} }, req), res);
  });
}

test('push-key: 503 until VAPID keys are set, then the public key', async () => {
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  assert.strictEqual((await call({ method: 'GET', query: { op: 'push-key' } })).status, 503);
  process.env.VAPID_PUBLIC_KEY = 'BPub'; process.env.VAPID_PRIVATE_KEY = 'priv';
  const r = await call({ method: 'GET', query: { op: 'push-key' } });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.publicKey, 'BPub');
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
});

test('daily-push needs the cron secret', async () => {
  process.env.CRON_SECRET = 's3cret';
  assert.strictEqual((await call({ method: 'GET', query: { op: 'daily-push' } })).status, 401);
  assert.strictEqual((await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer nope' } })).status, 401);
  delete process.env.CRON_SECRET;
  assert.strictEqual((await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer undefined' } })).status, 401);
});

test('saving a subscription needs sign-in', async () => {
  const r = await call({ method: 'POST', query: { op: 'push' }, body: { subscription: { endpoint: 'https://push.example.com/abc123456' } } });
  assert.strictEqual(r.status, 401);
});

test('daily cron asks Vercel for the website rebuild first, even without push keys', async () => {
  process.env.CRON_SECRET = 's3cret';
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  const realFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, opts) => { calls.push([String(url), opts && opts.method]); return { ok: true, json: async () => ({}) }; };
  try {
    delete process.env.SITE_DEPLOY_HOOK;
    let r = await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer s3cret' } });
    assert.strictEqual(r.body.rebuild, 'off');
    assert.strictEqual(calls.length, 0);
    process.env.SITE_DEPLOY_HOOK = 'https://evil.example.com/hook';
    r = await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer s3cret' } });
    assert.strictEqual(r.body.rebuild, 'off');
    process.env.SITE_DEPLOY_HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_x/abc';
    r = await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer s3cret' } });
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.body.rebuild, 'requested');
    assert.deepStrictEqual(calls[0], ['https://api.vercel.com/v1/integrations/deploy/prj_x/abc', 'POST']);
    global.fetch = async () => { throw new Error('down'); };
    r = await call({ method: 'GET', query: { op: 'daily-push' }, headers: { authorization: 'Bearer s3cret' } });
    assert.strictEqual(r.body.rebuild, 'failed');
  } finally {
    global.fetch = realFetch; delete process.env.SITE_DEPLOY_HOOK; delete process.env.CRON_SECRET;
  }
});
