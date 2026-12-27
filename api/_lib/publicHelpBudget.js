/**
 * Durable request reservation for the unmetered public help lane only.
 * A pre-provider reservation is consumed even if the provider fails: a
 * timeout/retry must not create an unlimited payable path. Existing plan
 * allowances, anonymous JD preview and signed-in interview features are separate.
 * Never store raw IPs, credentials, account identifiers or content in this store.
 */
'use strict';

const { createHmac } = require('node:crypto');
const { clientIp } = require('./rateLimit');

const DEFAULT_TOTAL = 300;
const DEFAULT_NETWORK = 40;
const MAX_LIMIT = 10000;
const TIMEOUT_MS = 3000;

function limit(value, fallback) {
  if (value == null || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= MAX_LIMIT ? n : null;
}

function networkKey(req, secret, now = new Date()) {
  // Daily rotating, domain-separated pseudonym. Unknown sources share one
  // network bucket; the aggregate limit also holds if the address is spoofed.
  const ip = clientIp(req);
  return createHmac('sha256', secret)
    .update('offerready:public-help:v1:' + now.toISOString().slice(0, 10) + ':' + ip)
    .digest('hex');
}

// Strictly fail closed when the limiter cannot be verified. No automatic
// retry: a timed-out reservation might already have been committed.
async function reserve(req, { env = process.env, fetchImpl = global.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const total = limit(env.AI_HELP_MAX_PER_DAY, DEFAULT_TOTAL);
  const perNetwork = limit(env.AI_HELP_MAX_PER_NETWORK, DEFAULT_NETWORK);
  if (total === 0 || perNetwork === 0) return 'limited';
  if (!url || !key || total == null || perNetwork == null) return 'unavailable';
  const salt = env.AI_HELP_RATE_SALT || env.ANON_PREVIEW_SALT || key;
  const controller = new AbortController();
  let timer;
  try {
    const body = JSON.stringify({
      p_network_key: networkKey(req, salt),
      p_per_key: perNetwork,
      p_per_day: total,
    });
    const result = await Promise.race([
      (async () => {
        const resp = await fetchImpl(url + '/rest/v1/rpc/take_ai_help', {
          method: 'POST',
          signal: controller.signal,
          headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body,
        });
        if (!resp.ok) return 'unavailable';
        const permitted = await resp.json();
        return permitted === true ? 'allowed' : permitted === false ? 'limited' : 'unavailable';
      })(),
      new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve('unavailable'); }, timeoutMs);
      }),
    ]);
    return result;
  } catch (_) {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}

function retryAfterUtcDay(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

module.exports = { reserve, networkKey, retryAfterUtcDay, DEFAULT_TOTAL, DEFAULT_NETWORK };
