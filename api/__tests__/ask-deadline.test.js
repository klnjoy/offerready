/**
 * Tests for the /api/ask hard deadline: a hung OpenAI fetch (abort never
 * settling) must still produce a 504 well before Vercel's 60s kill.
 * node --test, no deps.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const handler = require('../ask');
const { withDeadline, fetchJsonDeadline, HARD_DEADLINE_MS } = handler._internal;

test('hard deadline is ~35s, inside the 60s function cap', () => {
  assert.strictEqual(HARD_DEADLINE_MS, 35000);
});

test('withDeadline rejects AbortError when work never settles, and aborts', async () => {
  const controller = new AbortController();
  const t0 = Date.now();
  await assert.rejects(
    withDeadline('test_hang', 30, controller, () => new Promise(() => {})),
    (e) => e.name === 'AbortError' && e.deadline === true,
  );
  assert.ok(Date.now() - t0 < 1000, 'rejected promptly, not at function cap');
  assert.strictEqual(controller.signal.aborted, true);
});

test('withDeadline passes through fast results and real errors', async () => {
  assert.strictEqual(await withDeadline('test_ok', 1000, null, async () => 42), 42);
  await assert.rejects(
    withDeadline('test_err', 1000, null, async () => { throw new TypeError('boom'); }),
    /boom/,
  );
});

test('fetchJsonDeadline times out on a hung fetch + hung json', async () => {
  const realFetch = global.fetch;
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-key';
  try {
    global.fetch = () => new Promise(() => {}); // never settles, ignores abort
    await assert.rejects(
      fetchJsonDeadline('test_fetch_hang', 30, new AbortController(), {}),
      (e) => e.name === 'AbortError',
    );
    global.fetch = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) });
    await assert.rejects(
      fetchJsonDeadline('test_json_hang', 30, new AbortController(), {}),
      (e) => e.name === 'AbortError',
    );
    global.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    assert.deepStrictEqual(
      await fetchJsonDeadline('test_429', 1000, new AbortController(), {}),
      {
        status: 429,
        data: null,
        throttle: {
          payload: {
            error: 'AI assistance is temporarily unavailable. Your existing work is unchanged, and no practice credits were charged for this failed request.',
            code: 'ai_provider_unavailable',
            retryable: false,
          },
          retryAfter: null,
        },
      },
    );
  } finally {
    global.fetch = realFetch;
  }
});
