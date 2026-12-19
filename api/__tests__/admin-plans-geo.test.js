/**
 * Admin dashboard extras: GET /api/me/plan?op=geo (coarse location from
 * Vercel headers, no sign-in) and plans/geo in op=metrics (migration 0022,
 * optional until applied). node --test, global fetch stubbed.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
}

function withEnv(env, fn) {
  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] == null) delete process.env[k]; else process.env[k] = env[k]; }
  const restore = () => { for (const k of Object.keys(saved)) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; } };
  return Promise.resolve().then(fn).finally(restore);
}

const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

function mockRes() {
  let out = null;
  return {
    statusCode: 200, headers: {},
    status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    end(b) { if (b) out = JSON.parse(b); }, json(b) { out = b; return this; }, send(b) { out = typeof b === 'string' ? JSON.parse(b) : b; return this; },
    get out() { return out; },
  };
}

test('op=geo returns only country, region and city, cleaned, without sign-in', async () => {
  const plan = require('../me/plan');
  global.fetch = async () => { throw new Error('no network needed'); };
  let res = mockRes();
  await plan({ method: 'GET', headers: { 'x-vercel-ip-country': 'US', 'x-vercel-ip-country-region': 'ks', 'x-vercel-ip-city': 'Wichita', 'x-forwarded-for': '1.2.3.4' }, query: { op: 'geo' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual(res.out, { country: 'US', region: 'KS', city: 'Wichita' });
  res = mockRes();
  await plan({ method: 'GET', headers: { 'x-vercel-ip-country': '<script>', 'x-vercel-ip-country-region': 'toolongvalue' }, query: { op: 'geo' } }, res);
  assert.deepStrictEqual(res.out, { country: '', region: '', city: '' });
});

test('op=metrics includes plans and geo when migration 0022 is applied, null when not', async () => {
  const plan = require('../me/plan');
  const extra = { plans: [{ plan: 'free', users: 10, with_credits: 0 }, { plan: 'trial', users: 3, with_credits: 0 }], geo: [{ country: 'US', region: 'KS', people: 4, visitors: 3 }] };
  let missing = false;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return json(200, { id: 'u1', email: 'boss@example.com' });
    if (u.includes('/rpc/admin_metrics')) return json(200, { people: 1, events: [] });
    if (u.includes('/rpc/admin_plans_geo')) return missing ? json(404, { code: 'PGRST202' }) : json(200, extra);
    return json(200, []);
  };
  await withEnv({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ADMIN_EMAILS: 'boss@example.com' }, async () => {
    let res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.out.plans, extra.plans);
    assert.deepStrictEqual(res.out.geo, extra.geo);
    missing = true;
    res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.strictEqual(res.statusCode, 200, 'the dashboard still loads before 0022 is applied');
    assert.strictEqual(res.out.plans, null);
    assert.strictEqual(res.out.geo, null);
  });
});

test('op=metrics includes the funnel when migration 0025 is applied, null when not', async () => {
  const plan = require('../me/plan');
  const f = { visited: 9, opened_add: 4, submitted: 3, asked_sign_in: 3, signed_in: 1, saw_analysis: 1, saved_job: 1, practised: 0, came_back: 2 };
  let missing = false;
  let body = null;
  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return json(200, { id: 'u1', email: 'boss@example.com' });
    if (u.includes('/rpc/admin_funnel2')) { body = JSON.parse(init.body); return missing ? json(404, { code: 'PGRST202' }) : json(200, f); }
    if (u.includes('/rpc/admin_metrics')) return json(200, { people: 1, events: [] });
    return json(200, []);
  };
  await withEnv({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ADMIN_EMAILS: 'boss@example.com' }, async () => {
    let res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.deepStrictEqual(res.out.funnel, f);
    assert.deepStrictEqual(body.p_exclude, ['boss@example.com'], 'the team is left out');
    missing = true;
    res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.out.funnel, null);
  });
});

test('op=metrics uses admin_plans_geo3 (real people, quick visits apart) when 0037 is applied, else falls back', async () => {
  const plan = require('../me/plan');
  const g3 = { plans: [], geo: [{ country: 'US', region: 'OR', people: 2, visitors: 2, quick: 225 }] };
  const g2 = { plans: [], geo: [{ country: 'US', region: 'OR', people: 227, visitors: 227 }] };
  let has3 = true;
  const called = [];
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return json(200, { id: 'u1', email: 'boss@example.com' });
    if (u.includes('/rpc/admin_metrics')) return json(200, { people: 1, events: [] });
    const m = u.match(/\/rpc\/(admin_plans_geo\w*)/);
    if (m) { called.push(m[1]); if (m[1] === 'admin_plans_geo3') return has3 ? json(200, g3) : json(404, { code: 'PGRST202' }); return json(200, g2); }
    return json(200, []);
  };
  await withEnv({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ADMIN_EMAILS: 'boss@example.com' }, async () => {
    let res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.deepStrictEqual(res.out.geo, g3.geo);
    assert.strictEqual(res.out.geo_real, true);
    has3 = false;
    res = mockRes();
    await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
    assert.deepStrictEqual(res.out.geo, g2.geo, 'before 0037: the old counts');
    assert.strictEqual(res.out.geo_real, false);
    assert.ok(called.includes('admin_plans_geo2'));
  });
});

test('migration 0037 stores nothing new: same table, a person needs a second page or any other event', () => {
  const sql = require('fs').readFileSync(require('path').join(__dirname, '../../supabase/migrations/0037_admin_real_people.sql'), 'utf8');
  assert.match(sql, /create or replace function public\.admin_plans_geo3/);
  assert.doesNotMatch(sql, /create table|alter table|insert into/i);
  assert.match(sql, /count\(\*\) filter \(where event = 'page_view'\) >= 2/);
  assert.match(sql, /grant execute on function public\.admin_plans_geo3\(timestamptz, text\[\]\) to service_role/);
  assert.match(sql, /revoke all on function public\.admin_plans_geo3\(timestamptz, text\[\]\) from public, anon, authenticated/);
});

test('op=metrics counts real people in the funnel and Top pages when 0038 is applied, else falls back', async () => {
  const plan = require('../me/plan');
  const f2 = { visited: 90, opened_add: 4 };
  const f3 = { visited: 10, opened_add: 4, quick: 80 };
  const all = [{ route: '/practice/bank', views: 60, people: 50 }];
  const real = [{ route: '/practice/bank', views: 9, people: 5, quick: 45 }];
  let has38 = true;
  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return json(200, { id: 'u1', email: 'boss@example.com' });
    const m = u.match(/\/rpc\/(admin_funnel\w*|admin_pages3)/);
    if (m) {
      assert.deepStrictEqual(JSON.parse(init.body).p_exclude, ['boss@example.com']);
      if (m[1] === 'admin_funnel2') return json(200, f2);
      if (!has38) return json(404, { code: 'PGRST202' });
      return json(200, m[1] === 'admin_funnel3' ? f3 : { pages: real });
    }
    if (u.includes('/rpc/admin_metrics')) return json(200, { people: 1, events: [], pages: all });
    return json(200, []);
  };
  await withEnv({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', ADMIN_EMAILS: 'boss@example.com' }, async () => {
    const get = async () => {
      const res = mockRes();
      await plan({ method: 'GET', headers: { authorization: 'Bearer tok' }, query: { op: 'metrics', days: '30' } }, res);
      return res.out;
    };
    let out = await get();
    assert.deepStrictEqual([out.funnel, out.funnel_real, out.metrics.pages, out.pages_real], [f3, true, real, true]);
    has38 = false;
    out = await get();
    assert.deepStrictEqual([out.funnel, out.funnel_real, out.metrics.pages, out.pages_real], [f2, false, all, false], 'before 0038: the old counts');
  });
});

test('migration 0038 stores nothing new and leaves hidden visitors out everywhere it counts', () => {
  const sql = require('fs').readFileSync(require('path').join(__dirname, '../../supabase/migrations/0038_admin_real_funnel.sql'), 'utf8');
  assert.doesNotMatch(sql, /create table|alter table|insert into|delete from|drop /i);
  for (const fn of ['admin_funnel3', 'admin_pages3', 'admin_metrics2', 'admin_monthly']) {
    const body = sql.slice(sql.indexOf('create or replace function public.' + fn + '('));
    assert.match(body.slice(0, body.indexOf('\n$$;')), /admin_hidden_visitors/, fn);
    assert.match(sql, new RegExp('revoke all on function public\\.' + fn + '\\([^)]*\\[\\]\\) from public, anon, authenticated'));
    assert.match(sql, new RegExp('grant execute on function public\\.' + fn + '\\([^)]*\\[\\]\\) to service_role'));
  }
});
