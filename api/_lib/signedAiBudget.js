/**
 * Authenticated AI emergency budget, independent of successful-use plan and
 * mock credits. Reserve the maximum number of provider attempts BEFORE work
 * (including bounded internal retries). Denials/outages never contact OpenAI.
 * Only an HMAC of the verified account id is stored; never prompts, raw ids
 * or email. No automatic reservation retry or refund.
 */
'use strict';
const { createHmac } = require('node:crypto');
const { send } = require('./http');
const { retryAfterUtcDay } = require('./publicHelpBudget');
const DEFAULT_TOTAL = 1500;
const DEFAULT_ACCOUNT = 200;
const TIMEOUT_MS = 3000;

function limit(value, fallback) {
  if (value == null || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= 10000 ? n : null;
}

function accountKey(id, secret) {
  return createHmac('sha256', secret).update('offerready:signed-ai:v1:' + id).digest('hex');
}

async function reserve(userId, units = 1, { env = process.env, fetchImpl = global.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const total = limit(env.AI_SIGNED_MAX_PER_DAY, DEFAULT_TOTAL);
  const perAccount = limit(env.AI_SIGNED_MAX_PER_ACCOUNT, DEFAULT_ACCOUNT);
  if (!userId || typeof userId !== 'string' || ![1,2].includes(units)) return 'unavailable';
  if (total === 0 || perAccount === 0) return 'limited';
  if (!url || !key || total == null || perAccount == null) return 'unavailable';
  const controller = new AbortController();
  let timer;
  try {
    const body = JSON.stringify({
      p_account_key: accountKey(userId, env.AI_SIGNED_RATE_SALT || key),
      p_per_account: perAccount,
      p_per_day: total,
      p_units: units,
    });
    return await Promise.race([
      (async () => {
        const resp = await fetchImpl(url + '/rest/v1/rpc/take_signed_ai', {
          method:'POST', signal:controller.signal,
          headers:{ apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json' },
          body,
        });
        if (!resp.ok) return 'unavailable';
        const v = await resp.json();
        return v === true ? 'allowed' : v === false ? 'limited' : 'unavailable';
      })(),
      new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve('unavailable'); }, timeoutMs); }),
    ]);
  } catch (_) { return 'unavailable'; }
  finally { clearTimeout(timer); }
}

async function enforce(res, userId, units = 1) {
  const result = await module.exports.reserve(userId, units);
  if (result === 'allowed') return true;
  res.setHeader('Cache-Control','no-store');
  if (result === 'limited') {
    res.setHeader('Retry-After', String(retryAfterUtcDay()));
    send(res, 429, { code:'ai_daily_safety_limit', error:'AI practice has reached a daily safety limit. Your saved work and practice credits are unchanged. Please try again tomorrow.' });
  } else {
    send(res, 503, { code:'ai_temporarily_unavailable', error:'AI practice is temporarily unavailable. Your saved work and practice credits are unchanged. Please try again later.' });
  }
  return false;
}

module.exports = { reserve, enforce, accountKey, DEFAULT_TOTAL, DEFAULT_ACCOUNT };
