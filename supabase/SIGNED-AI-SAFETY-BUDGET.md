# Candidate Prep signed-in AI safety ceiling

This is a server-side abuse/cost circuit breaker, independent of plan limits,
credits and successful-use history. It covers authenticated AI calls through
`/api/ai`, `/api/ask`, grading, all mock turns, scenario generation,
résumé tailoring and application kits. Existing free public Help and anonymous
JD preview use their separate durable guards. Ordinary reads, job import,
saved work and offline library content are not charged.

## Defaults and behavior

- `AI_SIGNED_MAX_PER_DAY`: 1500 reserved provider attempts across all accounts
  per UTC day.
- `AI_SIGNED_MAX_PER_ACCOUNT`: 200 reserved provider attempts per account per
  UTC day. Both may be set to zero to pause the signed-in AI lane; supported
  values are integers 0–10000. Invalid configuration fails closed.
- `AI_SIGNED_RATE_SALT`: optional stable server-only secret; otherwise the
  existing service-role key is used. Rotating the secret changes account
  pseudonyms, but does not reset the global counter.
- Routes with a bounded single retry reserve two attempts; all other routes
  reserve one. This intentionally overestimates costs when the retry is not
  needed. No refund on model error, timeout or invalid output. They are safety
  reservations, not billed tokens or deducted plan credits.
- 429 with UTC reset hint on exhaustion; 503 if the reservation cannot be
  verified. No provider request, no successful-use metering on those paths.
  Existing model success, persistence and credit accounting are unchanged.
- Only a short-lived day, HMAC of server-verified account ID and counts are
  stored; no email, résumé, prompt, answer, raw identifiers or IP. On the next
  admitted reservation, dates older than seven days are deleted.
- Aggregate row locking serializes reservation checks across instances. The
  service-role-only RPC, invoker function, RLS, explicit table privileges and
  pinned search path protect the data. The ceiling counts reserved attempts,
  not dollars, and isn't proof of exact atomic monthly plan/pack metering.
  Monthly quota fail-open behavior/concurrent success-ledger races remain
  separate issues; the hard daily guard bounds exposure even then.

## Provider hard spend limits and rate responses

These local ceilings do not configure a provider dollar cap. Before setting a
hard spend limit, verify the paying provider project/key and whether production,
preview, Employer Assessments and QA share that scope; review recent actual
spend. Keep alerts and enforce any separately approved cap only on the intended
scope. Key rotation requires checking the new key's limit. Tracked spend and
hard-limit enforcement can lag slightly.

All Candidate Prep provider routes keep HTTP 429 for compatibility, but expose
a deliberately generic machine-readable result:
- `ai_provider_paused`, `retryable:false`: confirmed provider spend, usage or
  depleted-credit stop. Do not retry until the operator resolves that limit;
  this does not indicate that a Candidate Prep account needs to upgrade.
- `ai_provider_rate_limited`, `retryable:true`: identified transient provider
  throttle. Honor the normalized Retry-After header when present.
- `ai_provider_unavailable`, `retryable:false`: unknown/malformed 429 cause or
  an explicit provider do-not-retry signal. Do not assume repeated requests will
  fix it.

The API does not reissue a 429 request. Existing bounded corrective retries can
still be used for malformed successful generations; if that corrective request
is rejected, report the provider stop, except that a usable first answer may
still be returned by Coach. Failed requests do not consume successful-use
credits or replace saved results. The earlier safety reservation remains
consumed. Server logs retain only allowlisted error codes and a conventionally
formatted provider request ID when available, never the raw error body/message.
Browser clients should display the supplied message and avoid automatic retry
on `retryable:false`.

Provider documentation: [error codes](https://developers.openai.com/api/docs/guides/error-codes)
and [spend limits](https://developers.openai.com/api/docs/guides/spend-limits).
No provider budget or key change is part of this repository change.

## Safe rollout and rollback

1. Verify the exact PR, API CI and isolated SQL check. Apply
   `supabase/migrations/0048_signed_ai_abuse_guard.sql` to Candidate Prep's
   production project only, **before** deploying the backend. This is an
   additive migration; no existing tables or user balances are modified.
2. Read catalog grants, RLS, invoker and function definition; no live model
   call is necessary. Confirm guest/member execution is denied and service
   execution granted. The new table is empty initially.
3. Merge/deploy only after verification. It is intentionally fail-closed when
   the migration is missing. Verify exact deployed commit and use read-only
   aggregate `where bucket = 'all'` for monitoring. Never read user buckets for
   ordinary analytics.
4. If a deployment problem blocks legitimate AI use, revert the API commit
   first. Leave the additive table and function in place while investigating;
   don't drop them while any instance depends on them. Adjust ceilings only
   with explicit operator approval. No live model test or charges by default.

Run all mocked endpoint tests with `npm test`. For isolated SQL semantics,
install the pinned PGlite 0.6.2 test dependency in a scratch directory and
run `PGLITE_MODULE=/path/to/pglite/dist/index.js node evals/check-signed-ai-budget.mjs`.
The embedded test checks grants, RLS, limits, rollback and repeat application;
it is not a multi-connection PostgreSQL stress test.
