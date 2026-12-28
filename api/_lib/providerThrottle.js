/** Provider 429s are not all retryable. Interpret only documented exact codes.
 * Never log or return the provider error body, message, account or API key.
 * https://developers.openai.com/api/docs/guides/error-codes
 */
'use strict';

const { send } = require('./http');
const MAX_BODY_BYTES = 16 * 1024;
const BODY_TIMEOUT_MS = 500;
const SPEND_CODES = new Set([
  'credit_balance_exhausted', 'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded', 'insufficient_quota',
  'billing_hard_limit_reached',
]);
const RATE_CODES = new Set(['rate_limit_exceeded', 'slow_down']);

function header(resp, key) {
  try { return resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get(key) : null; }
  catch (_) { return null; }
}

// Bound reads even if an upstream error body stalls or is unexpectedly large.
// Real fetch responses have a ReadableStream. The json() fallback supports
// existing offline fixtures only (there is no raw provider content log).
async function errorEnvelope(resp, timeoutMs = BODY_TIMEOUT_MS) {
  let timer, reader, timedOut = false;
  try {
    return await Promise.race([
      (async () => {
        if (!resp.body || typeof resp.body.getReader !== 'function') {
          return typeof resp.json === 'function' ? await resp.json() : null;
        }
        reader = resp.body.getReader();
        let bytes = 0;
        let body = '';
        const decoder = new TextDecoder();
        while (!timedOut) {
          const next = await reader.read();
          if (next.done) return JSON.parse(body + decoder.decode());
          bytes += next.value.byteLength;
          if (bytes > MAX_BODY_BYTES) return null;
          body += decoder.decode(next.value, { stream: true });
        }
        return null;
      })(),
      new Promise((resolve) => { timer = setTimeout(() => { timedOut = true; resolve(null); }, timeoutMs); }),
    ]);
  } catch (_) { return null; }
  finally {
    clearTimeout(timer);
    if (reader) {
      try { Promise.resolve(reader.cancel()).catch(() => {}); } catch (_) {}
    }
  }
}

/** Follow an explicit server delay for a transient throttle only. Return a
 * normalized integer (no raw untrusted header). */
function retrySeconds(resp, now = Date.now()) {
  const ms = header(resp, 'retry-after-ms');
  const after = header(resp, 'retry-after');
  const bounded = (v) => Number.isSafeInteger(v) && v >= 1 && v <= 2592000 ? v : null;
  if (typeof ms === 'string' && /^[0-9]{1,10}$/.test(ms)) {
    const val = bounded(Math.max(1, Math.ceil(Number(ms) / 1000)));
    if (val !== null) return val;
  }
  if (typeof after !== 'string' || after.length > 80) return null;
  if (/^[0-9]{1,9}$/.test(after)) return bounded(Math.max(1, Number(after)));
  // Strict HTTP-date shape; Date.parse on arbitrary input accepts surprising values.
  if (!/^[A-Za-z]{3}, [0-9]{2} [A-Za-z]{3} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/.test(after)) return null;
  return bounded(Math.max(1, Math.ceil((Date.parse(after) - now) / 1000)));
}

/** Public contract intentionally keeps HTTP 429 to preserve client compatibility.
 * A confirmed spending/billing stop is not a user's plan limit. Unknown
 * responses are treated as unavailable, not assumed to be a spend stop or
 * given a promise that retrying will work. */
async function classify429(resp, timeoutMs) {
  const envelope = await errorEnvelope(resp, timeoutMs);
  const e = envelope && envelope.error;
  const code = e && typeof e.code === 'string' ? e.code : '';
  const type = e && typeof e.type === 'string' ? e.type : '';
  const noRetry = header(resp, 'x-should-retry') === 'false';
  const spend = SPEND_CODES.has(code) || type === 'insufficient_quota';
  const rate = !spend && !noRetry && (RATE_CODES.has(code) || type === 'rate_limit_error');
  const reason = spend ? (SPEND_CODES.has(code) ? code : 'insufficient_quota')
    : rate ? (RATE_CODES.has(code) ? code : 'rate_limit_error')
    : noRetry ? 'provider_no_retry' : 'unclassified_429';
  const id = header(resp, 'x-request-id');
  // Only allow documented codes and a conventional short request ID in logs.
  console.warn('[ai-provider] 429 reason=' + reason + (typeof id === 'string' && /^req_[a-zA-Z0-9]{8,64}$/.test(id) ? ' request_id=' + id : ''));
  if (spend) return { payload: {
    error: 'AI assistance is currently paused. Your existing work is unchanged, and no practice credits were charged for this failed request.',
    code: 'ai_provider_paused', retryable: false,
  }, retryAfter: null };
  if (rate) {
    const retryAfter = retrySeconds(resp);
    return { payload: {
      error: 'The AI service is busy. Wait before trying again. No practice credits were charged for this failed request.',
      code: 'ai_provider_rate_limited', retryable: true,
    }, retryAfter };
  }
  return { payload: {
    error: 'AI assistance is temporarily unavailable. Your existing work is unchanged, and no practice credits were charged for this failed request.',
    code: 'ai_provider_unavailable', retryable: false,
  }, retryAfter: null };
}

function sendThrottle(res, throttle) {
  res.setHeader('Cache-Control', 'no-store');
  if (throttle.retryAfter !== null) res.setHeader('Retry-After', String(throttle.retryAfter));
  send(res, 429, throttle.payload);
}

module.exports = { classify429, sendThrottle, retrySeconds };
