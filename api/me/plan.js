/**
 * GET /api/me/plan  (Vercel serverless function)
 * ---------------------------------------------------------------------------
 * The signed-in user's plan and this month's usage, for the app's plan card,
 * meters and upgrade prompts. Read-only; enforcement lives in each endpoint
 * via api/_lib/plans.js checkQuota.
 *
 * Auth: Supabase bearer <redacted> (same as every other user endpoint) -> 401 without.
 *
 * 200 {
 *   plan: 'free' | 'pro',
 *   usage: { [feature]: { used: number, limit: number|null } | { used: null, limit, unknown: true } },
 *   usage_known: boolean,          // false until migration 0010 is applied / on storage errors
 *   limits: { free: {...}, pro: {...} },
 *   period_start: ISO,             // first instant of this UTC month
 *   period_end: ISO,               // when monthly counters reset
 *   plan_known: boolean,           // false if the entitlement lookup itself failed
 *   pass: { kind, kinds, starts_at, expires_at, since } | null,  // live one-time pass(es)
 *   credits: { voice_mock: number },  // mock pack credits left (never expire)
 *   mock_costs: { text, voice },      // mock credits one session costs (passes.MOCK_COSTS)
 *   billing: {
 *     options: ('job'|'pass30'|'pass90'|'pass365'|'mock10'|'monthly'|'annual')[],  // Checkout options this deployment sells
 *     portal: boolean,                           // a Stripe customer exists -> POST /api/billing/portal works
 *     pro_source: 'subscription'|'pass'|'sprint'|null,  // what currently pays for Pro
 *     pass_kind / pass_kinds: the pass in effect now / every live pass
 *     pro_expires_at: ISO|null,                  // renewal / end of the period, or the sprint's end
 *     pro_interval: 'month'|'year'|null,         // subscriptions only
 *     cancel_at_period_end: boolean
 *   }
 * }
 *
 * GET /api/me/plan?op=costs&days=30  (admins only: ADMIN_EMAILS env var)
 * GET /api/me/plan?op=people&days=30 (admins only) -> { days, since, people: { users, visitors } }
 *   (SQL function admin_people, migration 0021).
 * GET /api/me/plan?op=visits&days=30 (admins only) -> { days, since, capped, visitors: [{ id, release,
 *   visits, events: [{ at, event, route, visit, props: { country, region, city, ref, src, … } }] }] }:
 *   what each not-signed-in browser opened, tapped and how far it scrolled, and when
 *   (product_events). Visitors an admin hid are left out (migration 0024), and so is
 *   every browser a team account has signed in on.
 * POST|DELETE /api/me/plan?op=hide-visitor { id } (admins only): mark an 8-char visitor
 *   id as the team's own, or undo it; all admin numbers then leave it out (0024).
 * GET /api/me/plan?op=metrics&days=30 (admins only) -> { days, since, metrics, costs, plans, geo, funnel }:
 *   funnel = browsers reaching each step (admin_funnel2, migration 0025; null until applied);
 *   with migration 0038, funnel and metrics.pages count real people only (funnel_real /
 *   pages_real true) and report quick visits (one page, nothing else) as `quick`;
 *   people, sign-ups, events, page views, feedback, usage and passes sold
 *   (SQL function admin_metrics, migration 0019) plus the AI cost summary.
 *   200 { days, since, rows: [{ feature, calls, users, input_tokens, cached_tokens,
 *         output_tokens, cost_usd, avg_cost_usd, avg_ms, failed }] }
 *   403 for everyone else; 503 { setup: true } until migration 0017 is applied.
 * Emails (migration 0027, api/_lib/emails.js):
 *   GET /api/cron/emails -> ?op=lifecycle-emails (Vercel cron, Bearer <redacted>): the daily
 *     welcome / follow-up / monthly update run; a dry run until LIFECYCLE_EMAILS=on,
 *     RESEND_API_KEY and EMAIL_POSTAL_ADDRESS are set.
 * Daily publish (no migration): GET /api/cron/daily-publish -> ?op=daily-publish-trigger
 *   (Vercel cron, Bearer <CRON_SECRET>): starts the daily-publish.yml workflow in
 *   klnjoy/offerready-app (research + trends + events + build + one PR, never merges).
 *   Needs GH_PUBLISH_TOKEN (fine-grained PAT: only offerready-app, Actions read+write).
 *   POST ?op=welcome-email (signed in): the welcome right after sign-in, same rules.
 *   GET|POST ?op=unsubscribe&u=&t= (signed link, no sign-in): the unsubscribe page / action.
 *   GET ?op=email-status, GET ?op=email-preview&kind=, POST ?op=email-test { kind } (admins only).
 *   GET|POST ?op=daily-email { on } (signed in): the opt-in daily next-step email (migration 0031).
 *   GET|POST ?op=role-email { on, cc } (signed in): opt-in new-role match emails (migration 0032).
 *   GET /api/me/plan?op=referral (signed in): your invite code, how many friends joined with it, and how many mock credits it earned (migration 0035, api/_lib/referrals.js).
 *   POST /api/me/plan?op=referral-redeem { code } (signed in): redeem a friend's invite code — +1 mock credit for you and for them, once per account, never for your own code.
 *   GET|POST ?op=lead-signup { email, family, cc } (no sign-in): optional weekly new-roles email for
 *     visitors without an account; double opt-in (migration 0033, api/_lib/leadEmails.js, EMAIL_LEADS=on).
 *     GET ?op=lead-signup -> { available }. Always answers { ok: true } so it can't be used to probe addresses.
 *   GET|POST ?op=lead-confirm&i=&t= / ?op=lead-unsub&i=&t= (signed links): confirm page + button, one-click unsubscribe.
 *   POST ?op=review-notify (signed in): emails ADMIN_EMAILS when your review was just saved and is waiting.
 * Lives here (not its own file) to stay within the Vercel Hobby function limit.
 *
 * Never fails because usage storage is missing: the plan still comes back with
 * usage marked unknown, so the app falls back to "allowed".
 */

'use strict';

const { setCors, send } = require('../_lib/http');
const { getUser } = require('../_lib/supabaseAuth');
const { getUsageSummary, LIMITS, periodStart } = require('../_lib/plans');
const billing = require('../_lib/billing');
const aiCost = require('../_lib/aiCost');
const push = require('../_lib/push');
const emails = require('../_lib/emails');
const monthlyUpdate = require('../_lib/monthlyUpdate');
const roleEmails = require('../_lib/roleEmails');
const leads = require('../_lib/leadEmails');
const rateLimit = require('../_lib/rateLimit');
const referrals = require('../_lib/referrals');

/** The billing block; never throws (storage errors just hide the portal). */
async function billingBlock(userId) {
  const options = billing.availableOptions();
  let st = null;
  try { st = await billing.getBillingState(userId); } catch (_) { st = null; }
  return {
    options,
    portal: !!(process.env.STRIPE_SECRET_KEY && st && st.customerId),
    pro_source: st ? st.proSource : null,
    pro_expires_at: st ? st.proExpiresAt : null,
    pro_interval: st ? st.interval : null,
    cancel_at_period_end: !!(st && st.cancelAtPeriodEnd),
    pass_kind: st ? st.passKind || null : null,
    pass_kinds: st ? st.passKinds || [] : [],
  };
}

// ---- daily question push --------------------------------------------------

function svc(extra) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return Object.assign({ apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, extra || {});
}
function restUrl(path) {
  const url = process.env.SUPABASE_URL;
  return url && process.env.SUPABASE_SERVICE_ROLE_KEY ? url.replace(/\/+$/, '') + '/rest/v1' + path : null;
}

/** POST { subscription } saves this device; DELETE { endpoint } removes it. */
async function savePush(req, res, user) {
  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});
  const sub = body.subscription || {};
  const endpoint = String((req.method === 'DELETE' ? body.endpoint : sub.endpoint) || '');
  if (!/^https:\/\/[^\s]{10,2000}$/.test(endpoint)) { send(res, 400, { error: 'A push subscription is required.' }); return; }
  const url = restUrl(req.method === 'DELETE'
    ? '/push_subscriptions?endpoint=eq.' + encodeURIComponent(endpoint) + '&user_id=eq.' + encodeURIComponent(user.id)
    : '/push_subscriptions?on_conflict=endpoint');
  if (!url) { send(res, 503, { error: 'Storage isn’t configured.', setup: true }); return; }
  try {
    const r = req.method === 'DELETE'
      ? await fetch(url, { method: 'DELETE', headers: svc({ Prefer: 'return=minimal' }) })
      : await fetch(url, {
        method: 'POST',
        headers: svc({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify({ endpoint, user_id: user.id, p256dh: (sub.keys && sub.keys.p256dh) || null, auth: (sub.keys && sub.keys.auth) || null, fail_count: 0 }),
      });
    if (r.status === 404) { send(res, 503, { error: 'Daily notifications need a database update (migration 0018).', setup: true }); return; }
    if (!r.ok) { send(res, 502, { error: 'Couldn’t save that. Please try again.' }); return; }
    send(res, 200, { ok: true, on: req.method !== 'DELETE' });
  } catch (_e) {
    send(res, 502, { error: 'Couldn’t save that. Please try again.' });
  }
}

function safeJson(s) { try { return JSON.parse(s); } catch (_e) { return {}; } }

/** Asks Vercel for one fresh production build of the website
 * (getofferready.app), whose build fetches the open roles, H-1B data, site
 * stats and exchange rates. SITE_DEPLOY_HOOK is the app project's Deploy Hook
 * URL (Vercel → offerready-app → Settings → Git → Deploy Hooks). Runs from the
 * daily Vercel cron below, so the daily refresh needs no GitHub Actions.
 * Returns 'requested', 'off' (no hook set) or 'failed'. */
async function siteRebuild(fetchImpl) {
  const hook = String(process.env.SITE_DEPLOY_HOOK || '').trim();
  if (!/^https:\/\/api\.vercel\.com\//.test(hook)) return 'off';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await (fetchImpl || fetch)(hook, { method: 'POST', signal: ctrl.signal });
    return r.ok ? 'requested' : 'failed';
  } catch (_e) { return 'failed'; } finally { clearTimeout(t); }
}

/** Vercel cron (GET /api/cron/daily-question, Bearer <redacted>): one push
 * per device, and first the daily website rebuild (siteRebuild). */
async function dailyPush(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = (req.headers && req.headers.authorization) || '';
  if (!secret || auth !== 'Bearer ' + secret) { send(res, 401, { error: 'Unauthorized.' }); return; }
  const rebuild = await siteRebuild();
  if (rebuild === 'failed') console.error('[cron] site rebuild request failed');
  if (!push.configured()) { send(res, 503, { error: 'VAPID keys are not set.', rebuild }); return; }
  const listUrl = restUrl('/push_subscriptions?select=endpoint,fail_count&limit=5000');
  if (!listUrl) { send(res, 503, { error: 'Storage isn’t configured.' }); return; }
  let subs = [];
  try { const r = await fetch(listUrl, { headers: svc() }); subs = r.ok ? await r.json() : []; } catch (_e) { subs = []; }
  let sent = 0, removed = 0, failed = 0;
  const now = new Date().toISOString();
  for (let i = 0; i < subs.length; i += 20) {
    await Promise.all(subs.slice(i, i + 20).map(async (s) => {
      let out;
      try { out = await push.sendPush(s.endpoint); } catch (_e) { out = { ok: false, gone: false }; }
      const where = restUrl('/push_subscriptions?endpoint=eq.' + encodeURIComponent(s.endpoint));
      try {
        if (out.gone || (!out.ok && (s.fail_count || 0) >= 4)) { removed++; await fetch(where, { method: 'DELETE', headers: svc() }); }
        else if (out.ok) { sent++; await fetch(where, { method: 'PATCH', headers: svc(), body: JSON.stringify({ last_sent_at: now, fail_count: 0 }) }); }
        else { failed++; await fetch(where, { method: 'PATCH', headers: svc(), body: JSON.stringify({ fail_count: (s.fail_count || 0) + 1 }) }); }
      } catch (_e) { /* bookkeeping is best-effort */ }
    }));
  }
  send(res, 200, { ok: true, devices: subs.length, sent, removed, failed, rebuild });
}

/** Vercel cron (GET /api/cron/daily-publish, Bearer <CRON_SECRET>): trigger the
 *  daily news + trends + events publish. The cron only starts the GitHub
 *  Actions workflow (daily-publish.yml in klnjoy/offerready-app); the workflow
 *  does the research, the build and the PR — one cron invocation could never
 *  do that work inside the function limits. Needs GH_PUBLISH_TOKEN
 *  (fine-grained PAT: only klnjoy/offerready-app, Actions read and write). */
async function dailyPublishTrigger(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = (req.headers && req.headers.authorization) || '';
  if (!secret || auth !== 'Bearer ' + secret) { send(res, 401, { error: 'Unauthorized.' }); return; }
  const token = process.env.GH_PUBLISH_TOKEN;
  if (!token) { send(res, 503, { error: 'Daily publish is not configured (GH_PUBLISH_TOKEN).', setup: true }); return; }
  let r;
  try {
    r = await fetch('https://api.github.com/repos/klnjoy/offerready-app/actions/workflows/daily-publish.yml/dispatches', {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
  } catch (err) {
    console.error('[daily-publish trigger]', err && err.message);
    send(res, 502, { error: 'Could not reach GitHub.' });
    return;
  }
  if (r.status === 204) { send(res, 200, { ok: true, dispatched: true, workflow: 'daily-publish.yml' }); return; }
  let detail = '';
  try { detail = await r.text(); } catch (_e) { /* ignore */ }
  console.error('[daily-publish trigger] GitHub refused the dispatch:', r.status, detail.slice(0, 300));
  send(res, 502, { error: 'GitHub refused the dispatch (' + r.status + ').' });
}


// ---- welcome, follow-up and monthly update emails (migration 0027) ---------

/** People who may get an email (email_people(), migration 0027). */
async function emailPeople(userId, includeTeam) {
  const url = restUrl('/rpc/email_people');
  if (!url) throw new Error('Supabase not configured');
  const r = await fetch(url, {
    method: 'POST', headers: svc(),
    body: JSON.stringify({ p_since: '1970-01-01T00:00:00Z', p_exclude: includeTeam ? [] : teamEmails(), p_user: userId || null }),
  });
  if (!r.ok) throw new Error('email_people ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

/** Claims (user, kind) in email_sends before sending; false if already sent. */
async function claimEmail(userId, kind) {
  const r = await fetch(restUrl('/email_sends?on_conflict=user_id,kind'), {
    method: 'POST', headers: svc({ Prefer: 'resolution=ignore-duplicates,return=representation' }),
    body: JSON.stringify({ user_id: userId, kind }),
  });
  if (!r.ok) throw new Error('email_sends ' + r.status);
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) && rows.length === 1;
}

/** After a send: keep the provider id, or free the claim so a later run retries. */
async function settleEmail(userId, kind, out) {
  const where = restUrl('/email_sends?user_id=eq.' + encodeURIComponent(userId) + '&kind=eq.' + encodeURIComponent(kind));
  try {
    if (out.ok) { if (out.id) await fetch(where, { method: 'PATCH', headers: svc(), body: JSON.stringify({ provider_id: out.id }) }); }
    else await fetch(where, { method: 'DELETE', headers: svc() });
  } catch (_e) { /* best-effort */ }
}

/** Claims, sends and settles one email. Returns true when it went out. */
async function deliverEmail(person, kind) {
  const msg = emails.build(kind, person, monthlyUpdate);
  if (!msg) return false;
  if (!(await claimEmail(person.user_id, kind))) return false;
  const out = await emails.sendEmail(person.email, msg, person.user_id);
  await settleEmail(person.user_id, kind, out);
  if (!out.ok) console.warn('[emails] send failed', kind, out.status);
  return out.ok;
}

/** People who opted in to the daily next-step email (migration 0031). */
async function dailyPeople(userId, includeTeam) {
  const url = restUrl('/rpc/daily_step_people');
  if (!url) throw new Error('Supabase not configured');
  const r = await fetch(url, { method: 'POST', headers: svc(), body: JSON.stringify({ p_exclude: includeTeam ? [] : teamEmails(), p_user: userId || null }) });
  if (!r.ok) throw new Error('daily_step_people ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

/** People who opted in to new-role match emails (migration 0032). */
async function rolePeople(userId) {
  const url = restUrl('/rpc/role_match_people');
  if (!url) throw new Error('Supabase not configured');
  // Asked for in Account / Open roles, so the team gets it too.
  const r = await fetch(url, { method: 'POST', headers: svc(), body: JSON.stringify({ p_exclude: [], p_user: userId || null }) });
  if (!r.ok) throw new Error('role_match_people ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

/** Who would get which email on a run now: [{ person, kind }]. */
async function plannedEmails(now) {
  const people = await emailPeople(null, false);
  const out = [];
  for (const p of people) { const kind = emails.pickEmail(p, now, monthlyUpdate); if (kind) out.push({ person: p, kind }); }
  // The opt-in daily next step (EMAIL_DAILY=on): never on a day the person
  // already gets another email. Without migration 0031 it's simply skipped.
  if (emails.dailyOn()) {
    const busy = new Set(out.map((x) => x.person.user_id));
    let daily = [];
    // Team accounts are left out of the onboarding emails, but this one is
    // asked for in Account, so anyone who ticked it gets it, the team too.
    try { daily = await dailyPeople(null, true); } catch (err) { console.warn('[emails daily]', err && err.message); }
    for (const p of daily) { if (busy.has(p.user_id)) continue; const kind = emails.pickDaily(p, now); if (kind) out.push({ person: p, kind }); }
  }
  // New-role matches (EMAIL_ROLES=on): one digest a day when there's a new
  // strongest match for the synced resume. Skipped without migration 0032.
  if (roleEmails.rolesOn()) {
    let people = [];
    try { people = await rolePeople(null); } catch (err) { console.warn('[emails roles]', err && err.message); }
    if (people.length) {
      const feed = await roleEmails.fetchRoles();
      for (const p of people) {
        const pick = roleEmails.pickRoles(p, feed, now);
        if (pick) out.push({ person: Object.assign({}, p, { roles: pick.roles, roles_total: pick.total }), kind: pick.kind });
      }
    }
  }
  // Onboarding emails first, then the daily next step and role matches, the monthly update last, within the daily cap.
  const order = (k) => (/^monthly:/.test(k) ? 2 : /^(daily|roles):/.test(k) ? 1 : 0);
  out.sort((a, b) => order(a.kind) - order(b.kind));
  return out;
}

/** Signed-in person's new-role email choice: GET → { on, cc, available, has_resume }, POST { on, cc } → saves it. */
async function roleChoice(req, res, user) {
  const where = restUrl('/email_roles_optin?user_id=eq.' + encodeURIComponent(user.id));
  if (!where) { send(res, 503, { error: 'Storage isn’t configured.' }); return; }
  const hasResume = async () => {
    const r = await fetch(restUrl('/user_state?user_id=eq.' + encodeURIComponent(user.id) + '&key=eq.offerready.resume.v1&select=key'), { headers: svc() });
    const rows = r.ok ? await r.json() : [];
    return Array.isArray(rows) && rows.length > 0;
  };
  try {
    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const on = !!body.on;
      const cc = /^[A-Za-z]{2}$/.test(String(body.cc || '')) ? String(body.cc).toUpperCase() : '';
      const r = on
        ? await fetch(restUrl('/email_roles_optin?on_conflict=user_id'), { method: 'POST', headers: svc({ Prefer: 'resolution=merge-duplicates' }), body: JSON.stringify({ user_id: user.id, cc }) })
        : await fetch(where, { method: 'DELETE', headers: svc() });
      if (!r.ok) throw new Error('email_roles_optin ' + r.status);
      send(res, 200, { ok: true, on, cc, available: roleEmails.rolesOn(), has_resume: await hasResume() });
      return;
    }
    const r = await fetch(where + '&select=cc', { headers: svc() });
    if (!r.ok) throw new Error('email_roles_optin ' + r.status);
    const rows = await r.json();
    const row = Array.isArray(rows) && rows[0];
    send(res, 200, { on: !!row, cc: row ? row.cc : '', available: roleEmails.rolesOn(), has_resume: await hasResume() });
  } catch (err) {
    console.error('[role email]', err && err.message);
    send(res, 503, { error: 'Role emails need migration 0032_role_match_emails.sql.', setup: true });
  }
}

/** Signed-in person's daily-email choice: GET → { on, available }, POST { on } → saves it. */
async function dailyChoice(req, res, user) {
  const where = restUrl('/email_daily_optin?user_id=eq.' + encodeURIComponent(user.id));
  if (!where) { send(res, 503, { error: 'Storage isn’t configured.' }); return; }
  try {
    if (req.method === 'POST') {
      const on = !!(req.body && req.body.on);
      const r = on
        ? await fetch(restUrl('/email_daily_optin?on_conflict=user_id'), { method: 'POST', headers: svc({ Prefer: 'resolution=ignore-duplicates' }), body: JSON.stringify({ user_id: user.id }) })
        : await fetch(where, { method: 'DELETE', headers: svc() });
      if (!r.ok) throw new Error('email_daily_optin ' + r.status);
      send(res, 200, { ok: true, on, available: emails.dailyOn() });
      return;
    }
    const r = await fetch(where + '&select=user_id', { headers: svc() });
    if (!r.ok) throw new Error('email_daily_optin ' + r.status);
    const rows = await r.json();
    send(res, 200, { on: Array.isArray(rows) && rows.length > 0, available: emails.dailyOn() });
  } catch (err) {
    console.error('[daily email]', err && err.message);
    send(res, 503, { error: 'Daily emails need migration 0031_daily_step_emails.sql.', setup: true });
  }
}

// ---- optional email sign-up for visitors (migration 0033) -------------------

const LEAD_COLS = 'id,email,family,cc,status,created_at,confirm_sent_at,confirmed_at,last_sent_at';
function leadsReady() { return leads.leadsOn() && emails.missingSettings().length === 0; }
async function leadByEmail(email) {
  const r = await fetch(restUrl('/email_leads?email=eq.' + encodeURIComponent(email) + '&select=' + LEAD_COLS), { headers: svc() });
  if (!r.ok) throw new Error('email_leads ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
async function leadById(id) {
  const r = await fetch(restUrl('/email_leads?id=eq.' + encodeURIComponent(id) + '&select=' + LEAD_COLS), { headers: svc() });
  if (!r.ok) throw new Error('email_leads ' + r.status);
  const rows = await r.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
async function patchLead(id, fields, extraQuery) {
  const r = await fetch(restUrl('/email_leads?id=eq.' + encodeURIComponent(id) + (extraQuery || '')), { method: 'PATCH', headers: svc({ Prefer: 'return=representation' }), body: JSON.stringify(fields) });
  if (!r.ok) throw new Error('email_leads ' + r.status);
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

/** Emails the confirmation link, at most once a day per address. Frees the claim if the send fails.
 * Returns 'sent', 'skipped' (already sent within a day) or 'failed' (the mail service refused it). */
async function sendLeadConfirm(lead) {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86400000).toISOString();
  const claimed = await patchLead(lead.id, { confirm_sent_at: now.toISOString() }, '&or=(confirm_sent_at.is.null,confirm_sent_at.lt.' + dayAgo + ')');
  if (!claimed.length) return 'skipped';
  const out = await emails.sendEmail(lead.email, leads.confirmMessage(lead), lead.id, leads.unsubUrl(lead.id));
  if (!out.ok) { await patchLead(lead.id, { confirm_sent_at: lead.confirm_sent_at || null }).catch(() => {}); console.error('[leads] confirmation email NOT sent, Resend status', out.status, '(0 = no answer; 401/403 = key or sending domain not verified; 422 = From address)'); return 'failed'; }
  return 'sent';
}

/** POST ?op=lead-signup { email, family, cc, website }. GET -> { available }. */
async function leadSignup(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') { send(res, 200, { available: leadsReady() }); return; }
  if (req.method !== 'POST') { send(res, 405, { error: 'Use POST.' }); return; }
  if (!rateLimit.enforce(req, res, { scope: 'lead-signup', perIp: 6 })) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.website) { send(res, 200, { ok: true }); return; } // hidden field: only bots fill it
  if (!leadsReady()) { send(res, 200, { ok: false, available: false }); return; }
  const email = leads.cleanEmail(body.email);
  if (!email) { send(res, 400, { error: 'That email doesn’t look right. Check it and try again.' }); return; }
  const family = leads.cleanFamily(body.family);
  const cc = leads.cleanCc(body.cc);
  try {
    let lead = await leadByEmail(email);
    if (!lead) {
      const r = await fetch(restUrl('/email_leads?on_conflict=email'), { method: 'POST', headers: svc({ Prefer: 'resolution=ignore-duplicates,return=representation' }), body: JSON.stringify({ email, family, cc }) });
      if (!r.ok) throw new Error('email_leads ' + r.status);
      const rows = await r.json().catch(() => []);
      lead = Array.isArray(rows) && rows[0] ? rows[0] : await leadByEmail(email);
    } else if (lead.status === 'confirmed') {
      send(res, 200, { ok: true }); return; // already on the list; nothing changes without a new confirmation
    } else {
      // pending or unsubscribed: a new request starts over, and needs a fresh confirmation
      const rows = await patchLead(lead.id, { family, cc, status: 'pending', unsubscribed_at: null });
      lead = rows[0] || Object.assign(lead, { family, cc, status: 'pending' });
    }
    if (lead && (await sendLeadConfirm(lead)) === 'failed') {
      // The mail service refused it: say so (this doesn't depend on whether the address was known), and the retry is allowed.
      send(res, 502, { error: 'We couldn’t send the confirmation email just now. Please try again in a few minutes.' });
      return;
    }
    send(res, 200, { ok: true });
  } catch (err) {
    console.error('[leads signup]', err && err.message);
    send(res, 503, { error: 'We couldn’t sign you up just now. Please try again in a minute.' });
  }
}

/** GET|POST ?op=lead-confirm|lead-unsub&i=&t= (signed link, no sign-in). GET shows a page; POST does it. */
async function leadLink(req, res, op) {
  const q = req.query || {};
  const id = String(q.i || '');
  const t = String(q.t || '');
  const purpose = op === 'lead-confirm' ? 'confirm' : 'unsub';
  const html = (status, state) => {
    res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(leads.page(state, leads[purpose === 'confirm' ? 'confirmUrl' : 'unsubUrl'](id)));
  };
  if (!/^[0-9a-f-]{36}$/i.test(id) || !leads.checkToken(purpose, id, t)) { html(400, 'bad'); return; }
  try {
    const lead = await leadById(id);
    if (!lead) { html(purpose === 'unsub' ? 200 : 400, purpose === 'unsub' ? 'unsubbed' : 'bad'); return; }
    if (purpose === 'confirm') {
      if (lead.status === 'unsubscribed') { html(400, 'bad'); return; }
      if (req.method === 'GET') { html(200, lead.status === 'confirmed' ? 'confirmed' : 'confirm'); return; }
      if (req.method !== 'POST') { html(405, 'bad'); return; }
      if (lead.status === 'pending') await patchLead(id, { status: 'confirmed', confirmed_at: new Date().toISOString() }, '&status=eq.pending');
      html(200, 'confirmed'); return;
    }
    if (req.method === 'GET') { html(200, lead.status === 'unsubscribed' ? 'unsubbed' : 'unsub'); return; }
    if (req.method !== 'POST') { html(405, 'bad'); return; }
    if (lead.status !== 'unsubscribed') await patchLead(id, { status: 'unsubscribed', unsubscribed_at: new Date().toISOString() });
    html(200, 'unsubbed');
  } catch (err) {
    console.error('[leads link]', err && err.message);
    html(503, 'later');
  }
}

/** Confirmed leads who are due a digest on a run now: [{ lead, pick }]. [] when the table isn't there yet. */
async function plannedLeadDigests(now) {
  if (!leads.leadsOn()) return [];
  let rows = [];
  try {
    const r = await fetch(restUrl('/email_leads?status=eq.confirmed&select=' + LEAD_COLS + '&limit=5000'), { headers: svc() });
    if (!r.ok) throw new Error('email_leads ' + r.status);
    rows = await r.json();
  } catch (err) { console.warn('[leads run]', err && err.message); return []; }
  if (!Array.isArray(rows) || !rows.length) return [];
  const feed = await roleEmails.fetchRoles();
  const out = [];
  for (const lead of rows) { const pick = leads.pickDigest(lead, feed, now); if (pick) out.push({ lead, pick }); }
  return out;
}

/** Claims (last_sent_at), sends and settles one digest. True when it went out. */
async function deliverLeadDigest(lead, pick, now) {
  const weekAgo = new Date(now - (leads.EVERY_DAYS * 86400000 - 3600000)).toISOString();
  const claimed = await patchLead(lead.id, { last_sent_at: new Date(now).toISOString() }, '&status=eq.confirmed&or=(last_sent_at.is.null,last_sent_at.lt.' + weekAgo + ')');
  if (!claimed.length) return false;
  const out = await emails.sendEmail(lead.email, leads.digestMessage(lead, pick), lead.id, leads.unsubUrl(lead.id));
  if (!out.ok) { await patchLead(lead.id, { last_sent_at: lead.last_sent_at || null }).catch(() => {}); console.warn('[leads] digest send failed', out.status); }
  return out.ok;
}

/** Deletes sign-ups nobody confirmed within PENDING_DAYS. */
async function dropStaleLeads(now) {
  const cutoff = new Date(now - leads.PENDING_DAYS * 86400000).toISOString();
  try { await fetch(restUrl('/email_leads?status=eq.pending&created_at=lt.' + encodeURIComponent(cutoff)), { method: 'DELETE', headers: svc() }); } catch (_e) { /* best-effort */ }
}

function countKinds(list) {
  const c = {};
  for (const x of list) c[x.kind] = (c[x.kind] || 0) + 1;
  return c;
}

/** Vercel cron (GET /api/cron/emails, Bearer <redacted>). Dry run unless fully set up. */
async function emailRun(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = (req.headers && req.headers.authorization) || '';
  if (!secret || auth !== 'Bearer ' + secret) { send(res, 401, { error: 'Unauthorized.' }); return; }
  let planned;
  try { planned = await plannedEmails(Date.now()); }
  catch (err) { console.error('[emails run]', err && err.message); send(res, 503, { error: 'Emails need migration 0027_lifecycle_emails.sql.', setup: true }); return; }
  const leadPlan = await plannedLeadDigests(Date.now());
  const missing = emails.missingSettings();
  if (missing.length) { send(res, 200, { ok: true, dry_run: true, missing, would_send: countKinds(planned), leads_would_send: leadPlan.length }); return; }
  const batch = planned.slice(0, emails.dailyCap());
  let sent = 0, skipped = 0, failed = 0;
  for (let i = 0; i < batch.length; i += 5) {
    await Promise.all(batch.slice(i, i + 5).map(async (x) => {
      try { (await deliverEmail(x.person, x.kind)) ? sent++ : skipped++; }
      catch (err) { failed++; console.error('[emails run]', err && err.message); }
    }));
  }
  // Weekly digests for confirmed sign-ups without an account (EMAIL_LEADS=on), same daily cap.
  let leadsSent = 0, leadsFailed = 0;
  const leadBatch = leadPlan.slice(0, emails.dailyCap());
  const now = Date.now();
  for (let i = 0; i < leadBatch.length; i += 5) {
    await Promise.all(leadBatch.slice(i, i + 5).map(async (x) => {
      try { (await deliverLeadDigest(x.lead, x.pick, now)) && leadsSent++; }
      catch (err) { leadsFailed++; console.error('[leads run]', err && err.message); }
    }));
  }
  if (leads.leadsOn()) await dropStaleLeads(now);
  send(res, 200, { ok: true, dry_run: false, sent, skipped, failed, left_for_tomorrow: planned.length - batch.length, kinds: countKinds(batch), leads_sent: leadsSent, leads_failed: leadsFailed });
}

/** GET|POST /api/me/plan?op=unsubscribe&u=&t= (no sign-in; signed link). */
async function unsubscribe(req, res) {
  const q = req.query || {};
  const userId = String(q.u || '');
  const token = String(q.t || '');
  const html = (status, state) => {
    res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(emails.unsubPage(state, userId, token));
  };
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !emails.checkUnsubToken(userId, token)) { html(400, 'bad'); return; }
  if (req.method === 'GET') { html(200, 'ask'); return; }
  if (req.method !== 'POST') { html(405, 'bad'); return; }
  const undo = q.undo === '1';
  try {
    const r = undo
      ? await fetch(restUrl('/email_unsubscribes?user_id=eq.' + encodeURIComponent(userId)), { method: 'DELETE', headers: svc() })
      : await fetch(restUrl('/email_unsubscribes?on_conflict=user_id'), {
        method: 'POST', headers: svc({ Prefer: 'resolution=ignore-duplicates,return=minimal' }),
        body: JSON.stringify({ user_id: userId, source: 'link' }),
      });
    if (!r.ok) throw new Error('email_unsubscribes ' + r.status);
    html(200, undo ? 'back' : 'done');
  } catch (err) {
    console.error('[emails unsubscribe]', err && err.message);
    html(503, 'later');
  }
}

/** A person row for previews and test sends: the admin's own, or a sample. */
async function sampleEmailPerson(user) {
  let row = null;
  try { row = (await emailPeople(user.id, true))[0] || null; } catch (_e) { row = null; }
  return Object.assign({
    user_id: user.id, email: user.email, first_name: null, confirmed_at: new Date().toISOString(),
    job_id: null, job_title: null, job_company: null, practised: false, paid: false, sent: [],
  }, row || {}, row && row.job_id ? {} : { job_id: '00000000-0000-0000-0000-000000000000', job_title: 'Machine Learning Engineer', job_company: 'Example Co' }, {
    // For previewing the new-role email: sample roles, labelled as such.
    roles: [
      { title: 'Data Engineer (Sample)', company: 'Example Co', location: 'Remote, US', tags: ['Python', 'SQL', 'Airflow'] },
      { title: 'Analytics Engineer (Sample)', company: 'Sample Labs', location: 'Austin, TX', tags: ['SQL', 'dbt'] },
    ],
    roles_total: 2,
  });
}

function previewKind(k) {
  const kind = String(k || '');
  if (emails.KINDS.includes(kind)) return kind;
  if (kind === 'monthly') return 'monthly:' + monthlyUpdate.month;
  if (kind === 'daily') return 'daily:' + emails.utcDay(Date.now());
  if (kind === 'roles') return 'roles:' + emails.utcDay(Date.now());
  return null;
}

/** Country (ISO code), region code and city from Vercel's geo headers; '' when absent. City arrives URL-encoded. No IP is read or returned. */
function geoFromHeaders(h) {
  const clean = (v, re) => { let x = String(v || '').trim(); try { x = decodeURIComponent(x); } catch (_e) { /* keep raw */ } return re.test(x) ? x : ''; };
  return {
    country: clean(h['x-vercel-ip-country'], /^[A-Z]{2}$/).toUpperCase(),
    region: clean(h['x-vercel-ip-country-region'], /^[A-Za-z0-9]{1,3}$/).toUpperCase(),
    city: clean(h['x-vercel-ip-city'], /^[\p{L}][\p{L} .'-]{0,79}$/u),
  };
}

/**
 * Team accounts left out of the admin numbers so the dashboard shows real
 * users only: everyone in ADMIN_EMAILS plus METRICS_EXCLUDE_EMAILS
 * (comma-separated, lower-cased). Admin access is unchanged.
 */
/** ?months= for the monthly view: 1–24, default 12. */
function monthsParam(v) { return Math.max(1, Math.min(24, Math.round(Number(v) || 12))); }

function teamEmails() {
  const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return Array.from(new Set(list(process.env.ADMIN_EMAILS).concat(list(process.env.METRICS_EXCLUDE_EMAILS))));
}

/** User ids of the team accounts (teamEmails), via the auth admin API. */
async function teamUserIds() {
  const emails = new Set(teamEmails());
  if (!emails.size) return [];
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url + '/auth/v1/admin/users?page=1&per_page=1000', {
      signal: controller.signal, headers: { apikey: key, Authorization: 'Bearer ' + key },
    });
    if (!resp.ok) return [];
    const j = await resp.json();
    const users = Array.isArray(j && j.users) ? j.users : [];
    return users.filter((u) => u && emails.has(String(u.email || '').toLowerCase())).map((u) => u.id);
  } finally { clearTimeout(timer); }
}

/**
 * Calls the team-excluding function from migration 0023 (<fn>2); until that
 * migration is applied, falls back to the original function so the
 * dashboard keeps working (team activity then still counts).
 */
async function adminRpcExcludingTeam(fn, since) {
  try { return await adminRpc(fn + '2', since, { p_exclude: teamEmails() }); }
  catch (err) {
    console.warn('[me/plan] ' + fn + '2 unavailable, using ' + fn + ':', err && err.message);
    return adminRpc(fn, since);
  }
}

/**
 * Plan counts and visitor locations. admin_plans_geo3 (migration 0037) counts
 * only real people per place and reports quick visits (one page, nothing else)
 * apart; until it's applied, the older functions (0022/0023/0024) answer.
 */
async function adminPlansGeo(since) {
  try { return Object.assign({ real_people: true }, await adminRpc('admin_plans_geo3', since, { p_exclude: teamEmails() })); }
  catch (err) {
    console.warn('[me/plan] admin_plans_geo3 unavailable:', err && err.message);
    return adminRpcExcludingTeam('admin_plans_geo', since);
  }
}

/**
 * The funnel and Top pages. Migration 0038 counts real people only, with quick
 * visits apart; until it's applied, admin_funnel2 (0025) answers and Top pages
 * stay as admin_metrics returns them (every browser).
 */
async function adminFunnel(since) {
  const body = { p_exclude: teamEmails() };
  const f = await adminRpc('admin_funnel3', since, body).catch(() => null);
  if (f && typeof f.visited === 'number') return { funnel: f, real: true };
  const f2 = await adminRpc('admin_funnel2', since, body).catch(() => null);
  return { funnel: f2 && typeof f2.visited === 'number' ? f2 : null, real: false };
}
async function adminRealPages(since) {
  const r = await adminRpc('admin_pages3', since, { p_exclude: teamEmails() }).catch(() => null);
  return r && Array.isArray(r.pages) ? r.pages : null;
}

/** All admin dashboard numbers for a period (admin_metrics(), migrations 0019/0023). */
async function adminMetrics(since) { return adminRpcExcludingTeam('admin_metrics', since); }

/** Who the people are (accounts + anonymous visitors), admin_people() (migrations 0021/0023). */
async function adminPeople(since) { return adminRpcExcludingTeam('admin_people', since); }

/**
 * Every event from browsers that weren't signed in, in the period, grouped by
 * browser: what each anonymous visitor opened and when, for the admin's
 * "Not signed in" list (time spent is worked out from these times in the app).
 * Reads product_events directly with the service role: no migration needed.
 * Only the short codes the app already stores are returned (route, country,
 * region, where the visit came from); visitors are keyed by the same 8-char
 * id as admin_people. Capped at 5,000 events, newest periods first if over.
 */
const VISIT_PROPS = ['country', 'region', 'city', 'ref', 'src', 'med', 'camp', 'first_ref', 'first_src', 'label', 'to', 'depth'];
async function adminVisits(since) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const q = 'select=anon_id,session_id,created_at,event,route,props,release'
    + '&user_id=is.null&created_at=gte.' + encodeURIComponent(since)
    + '&order=created_at.desc&limit=5000';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let rows;
  try {
    const resp = await fetch(url + '/rest/v1/product_events?' + q, {
      signal: controller.signal,
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
    });
    if (!resp.ok) throw new Error('product_events ' + resp.status);
    rows = await resp.json();
  } finally { clearTimeout(timer); }
  const by = new Map();
  for (const r of (Array.isArray(rows) ? rows : []).slice().reverse()) {
    const anon = String(r.anon_id || '');
    if (!anon) continue;
    const id = anon.slice(0, 8);
    let v = by.get(id);
    if (!v) { v = { id, release: null, sessions: [], events: [] }; by.set(id, v); }
    let visit = v.sessions.indexOf(r.session_id);
    if (visit < 0) { v.sessions.push(r.session_id); visit = v.sessions.length - 1; }
    const props = {};
    const p = r.props && typeof r.props === 'object' ? r.props : {};
    for (const k of VISIT_PROPS) if (p[k] != null && p[k] !== '') props[k] = String(p[k]).slice(0, 60);
    if (r.release) v.release = String(r.release).slice(0, 64);
    v.events.push({ at: r.created_at, event: String(r.event || ''), route: r.route == null ? null : String(r.route).slice(0, 300), visit: visit + 1, props });
  }
  const hidden = await hiddenVisitors().catch(() => null);
  for (const id of hidden || []) by.delete(id);
  const team = await teamUserIds().then(teamBrowsers).catch(() => new Set());
  for (const anon of team) by.delete(String(anon).slice(0, 8));
  return {
    hide_ready: hidden !== null,
    capped: Array.isArray(rows) && rows.length >= 5000,
    visitors: Array.from(by.values()).map((v) => ({ id: v.id, release: v.release, visits: v.sessions.length, events: v.events })),
  };
}

/**
 * Browsers a team account has ever signed in on, so their signed-out visits are
 * left out too (the same rule the SQL functions use).
 */
async function teamBrowsers(teamIds) {
  if (!teamIds || !teamIds.length) return new Set();
  const rows = await eventRows('select=anon_id&user_id=in.(' + teamIds.map(encodeURIComponent).join(',') + ')&order=created_at.desc&limit=5000');
  return new Set(rows.map((r) => r.anon_id).filter(Boolean));
}

/** Service-role read of product_events (no migration needed). */
async function eventRows(query) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url + '/rest/v1/product_events?' + query, {
      signal: controller.signal,
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
    });
    if (!resp.ok) throw new Error('product_events ' + resp.status);
    const rows = await resp.json();
    return Array.isArray(rows) ? rows : [];
  } finally { clearTimeout(timer); }
}

const SEARCH_HOSTS = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|yandex|baidu|startpage|qwant)\./i;

/** Where a visit came from, in the dashboard's buckets. Exported for tests. */
function sourceBucket(props) {
  const p = props && typeof props === 'object' ? props : {};
  const src = String(p.src || '').toLowerCase();
  const ref = String(p.ref || '').toLowerCase();
  if (/linkedin|lnkd/.test(src) || /linkedin\.|lnkd\.in/.test(ref)) return 'LinkedIn';
  if (SEARCH_HOSTS.test(ref + '.') || /^(google|bing|duckduckgo|search)$/.test(src)) return 'Search';
  if (src) return 'Other: ' + src.slice(0, 40);
  if (!ref || ref === 'direct') return 'Direct';
  return 'Other: ' + ref.slice(0, 40);
}

/**
 * Detail sections for the admin dashboard, counted from product_events only
 * (no invented numbers): where visits came from (the first page view of each
 * visit, which carries the source the app has logged since attribution was
 * added), and which taps and scroll depths happened on which screen (the
 * label/destination/screen each tap already logs). Team browsers an admin hid
 * are left out, as are team accounts and every browser they signed in on. Capped at 5,000 rows each.
 */
async function adminBreakdown(since, teamIds) {
  const base = '&created_at=gte.' + encodeURIComponent(since) + '&order=created_at.desc&limit=5000';
  const [entries, acts, hidden, mine] = await Promise.all([
    eventRows('select=anon_id,user_id,created_at,props&event=eq.page_view&props->>entry=eq.1' + base),
    eventRows('select=anon_id,user_id,event,route,props&event=in.(tap,scrolled)' + base),
    hiddenVisitors().catch(() => []),
    teamBrowsers(teamIds).catch(() => new Set()),
  ]);
  const hide = new Set(hidden || []);
  const team = new Set(teamIds || []);
  const keep = (r) => !hide.has(String(r.anon_id || '').slice(0, 8)) && !mine.has(r.anon_id) && !(r.user_id && team.has(r.user_id));
  const src = new Map();
  let first = null;
  for (const r of entries.filter(keep)) {
    const b = sourceBucket(r.props);
    src.set(b, (src.get(b) || 0) + 1);
    if (!first || r.created_at < first) first = r.created_at;
  }
  const taps = new Map();
  for (const r of acts.filter(keep)) {
    const p = r.props && typeof r.props === 'object' ? r.props : {};
    const screen = String(r.route || '?').split('?')[0].slice(0, 80);
    const k = r.event === 'tap'
      ? 'tap · ' + screen + ' · ' + String(p.label || p.to || 'link').slice(0, 60)
      : 'scrolled ' + (String(p.depth) === '100' ? 'to the end' : 'half way') + ' · ' + screen;
    taps.set(k, (taps.get(k) || 0) + 1);
  }
  const top = (m, n) => Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ k, v }));
  return {
    sources: top(src, 12), sources_from: first,
    actions: top(taps, 20),
    capped: entries.length >= 5000 || acts.length >= 5000,
  };
}

/** The admin period: ?since=<ISO time> (a start the admin picked, e.g. local
 * midnight of Nov 1) or ?days=N. A since in the future, unparseable, or older
 * than maxDays falls back to days. Returns { days, since }, where days is the
 * whole days the period spans (at least 1), for summaries that take a count. */
function periodParam(query, maxDays, defDays) {
  const now = Date.now();
  const raw = query && typeof query.since === 'string' ? query.since : '';
  const t = raw && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/.test(raw) ? Date.parse(raw) : NaN;
  if (Number.isFinite(t) && t <= now && now - t <= maxDays * 86400000) {
    return { days: Math.max(1, Math.ceil((now - t) / 86400000)), since: new Date(t).toISOString() };
  }
  const days = Math.max(1, Math.min(maxDays, Math.round(Number(query && query.days) || defDays)));
  return { days, since: new Date(now - days * 86400000).toISOString() };
}

/** Service-role read of one person's own review (migration 0030). */
async function ownReview(userId) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const q = '/rest/v1/reviews?select=rating,quote,display_name,display_role,status,updated_at&user_id=eq.' + encodeURIComponent(userId) + '&limit=1';
    const resp = await fetch(url + q, { signal: controller.signal, headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    if (!resp.ok) throw new Error('reviews ' + resp.status);
    const rows = await resp.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } finally { clearTimeout(timer); }
}
const REVIEW_NOTICE_GAP = 10 * 60 * 1000;
const reviewNoticeSent = new Map();

/** Service-role REST call on admin_hidden_visitors (migration 0024). */
async function hiddenRest(method, query, body) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url + '/rest/v1/admin_hidden_visitors' + (query ? '?' + query : ''), {
      method, signal: controller.signal,
      headers: Object.assign({ apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
        body ? { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!resp.ok) throw new Error('admin_hidden_visitors ' + resp.status);
    return method === 'GET' ? await resp.json() : null;
  } finally { clearTimeout(timer); }
}

/** The 8-char ids an admin marked as the team's own ("this is me"). */
async function hiddenVisitors() {
  const rows = await hiddenRest('GET', 'select=id');
  return (Array.isArray(rows) ? rows : []).map((r) => String(r.id || '')).filter(Boolean);
}

/** Recent client errors (client_errors, migration 0013), grouped by message:
 * count, first/last seen, top routes and releases. No user ids, browsers or
 * full stacks leave the server; only the stack's first frame. */
async function adminErrors(since) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let rows;
  try {
    const q = '/rest/v1/client_errors?select=created_at,route,message,stack,release&created_at=gte.' + encodeURIComponent(since) + '&order=created_at.desc&limit=1000';
    const resp = await fetch(url + q, { signal: controller.signal, headers: { apikey: key, Authorization: 'Bearer ' + key } });
    if (!resp.ok) throw new Error('client_errors ' + resp.status);
    rows = await resp.json();
  } finally { clearTimeout(timer); }
  return groupErrors(Array.isArray(rows) ? rows : []);
}

/** Group error rows by a normalized message (numbers and ids folded). */
function groupErrors(rows) {
  const norm = (m) => String(m || '').replace(/https?:\/\/\S+/g, '<url>').replace(/\b[0-9a-f]{8,}\b/gi, '<id>').replace(/\d+/g, 'N').replace(/\s+/g, ' ').trim().slice(0, 200);
  const groups = new Map();
  for (const r of rows) {
    const k = norm(r.message);
    if (!k) continue;
    let g = groups.get(k);
    if (!g) { g = { message: String(r.message || '').slice(0, 300), count: 0, first_seen: r.created_at, last_seen: r.created_at, routes: {}, releases: {}, frame: '' }; groups.set(k, g); }
    g.count++;
    if (r.created_at < g.first_seen) g.first_seen = r.created_at;
    if (r.created_at > g.last_seen) g.last_seen = r.created_at;
    const route = String(r.route || '?').split('?')[0].slice(0, 80);
    g.routes[route] = (g.routes[route] || 0) + 1;
    if (r.release) g.releases[String(r.release).slice(0, 12)] = (g.releases[String(r.release).slice(0, 12)] || 0) + 1;
    if (!g.frame && r.stack) { const line = String(r.stack).split('\n').map((x) => x.trim()).find((x) => /^at |@/.test(x)); g.frame = (line || '').replace(/https?:\/\/[^/]+/g, '').slice(0, 160); }
  }
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ k, n }));
  const list = [...groups.values()].sort((a, b) => b.count - a.count || (a.last_seen < b.last_seen ? 1 : -1)).slice(0, 30)
    .map((g) => ({ message: g.message, count: g.count, first_seen: g.first_seen, last_seen: g.last_seen, routes: top(g.routes), releases: top(g.releases), frame: g.frame }));
  return { total: rows.length, groups: list, capped: rows.length >= 1000 };
}

async function adminRpc(fn, since, extra) {
  return adminRpcBody(fn, Object.assign({ p_since: since }, extra || {}));
}

async function adminRpcBody(fn, body) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url + '/rest/v1/rpc/' + fn, {
      method: 'POST', signal: controller.signal,
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) throw new Error(fn + ' ' + resp.status);
    return await resp.json();
  } finally { clearTimeout(timer); }
}
module.exports = async function handler(req, res) {
  setCors(res, req.headers && req.headers.origin);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const op = req.query && req.query.op;

  // Daily question push (lives here to stay within the Hobby function limit).
  if (op === 'daily-push') { await dailyPush(req, res); return; }
  // Welcome, follow-up and monthly update emails (migration 0027).
  if (op === 'lifecycle-emails') { await emailRun(req, res); return; }
  // Daily publish trigger (lives here to stay within the Hobby function limit).
  if (op === 'daily-publish-trigger') { await dailyPublishTrigger(req, res); return; }
  if (op === 'unsubscribe') { await unsubscribe(req, res); return; }
  if (op === 'tech-feed' && req.method === 'GET') {
    // Latest headlines from official tech news feeds (techFeed.js). Public,
    // nothing about the visitor is used; cached at the edge for 30 minutes.
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
    try { send(res, 200, await require('../_lib/techFeed').techFeed()); }
    catch (err) { console.error('[tech-feed]', err && err.message); send(res, 200, { updated: null, items: [], sources: [] }); }
    return;
  }
  if (op === 'support-reply' && req.method === 'GET') {
    // The automatic reply to people who email us, for the owner's Gmail script,
    // plus the Gmail signature. Fixed wording, no personal data, so it's public.
    res.setHeader('Cache-Control', 'public, max-age=300');
    send(res, 200, Object.assign({ from: emails.supportEmail(), signature: emails.gmailSignature() }, emails.supportReply()));
    return;
  }
  if (op === 'lead-signup') { await leadSignup(req, res); return; }
  if (op === 'lead-confirm' || op === 'lead-unsub') { await leadLink(req, res, op); return; }
  if (op === 'welcome-email' && req.method === 'POST') {
    // The app calls this once after sign-in so the welcome arrives right away;
    // the daily run sends it otherwise. Same rules: confirmed, not team, not
    // unsubscribed, only once, only when emails are switched on.
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (emails.missingSettings().length) { send(res, 200, { ok: true, sent: false }); return; }
    try {
      const p = (await emailPeople(u.id, false))[0];
      const sent = !!p && emails.pickEmail(p, Date.now(), null) === 'welcome' && await deliverEmail(p, 'welcome');
      send(res, 200, { ok: true, sent });
    } catch (err) {
      console.error('[emails welcome]', err && err.message);
      send(res, 200, { ok: true, sent: false });
    }
    return;
  }
  if (op === 'email-test' && req.method === 'POST') {
    // Admin: send one email to your own address to see it in a real inbox.
    // Not recorded, so it doesn't change what you'd get later.
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (!aiCost.isAdmin(u.email)) { send(res, 403, { error: 'Only admins can send test emails.' }); return; }
    if (!process.env.RESEND_API_KEY) { send(res, 503, { error: 'Add RESEND_API_KEY in Vercel first.', setup: true }); return; }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.kind === 'support') {
      const m = emails.supportReply();
      const o = await emails.sendNotice(u.email, Object.assign({}, m, { subject: '[Test] ' + m.subject }));
      if (!o.ok) { send(res, 502, { error: 'Resend didn’t accept it (' + (o.status || 'no answer') + '). Check the key and that your domain is verified.' }); return; }
      send(res, 200, { ok: true, to: u.email, kind: 'support' });
      return;
    }
    const kind = previewKind(body.kind);
    if (!kind) { send(res, 400, { error: 'Unknown email.' }); return; }
    const person = await sampleEmailPerson(u);
    const msg = emails.build(kind, person, monthlyUpdate);
    const out = await emails.sendEmail(u.email, Object.assign({}, msg, { subject: '[Test] ' + msg.subject }), u.id);
    if (!out.ok) { send(res, 502, { error: 'Resend didn’t accept it (' + (out.status || 'no answer') + '). Check the key and that your domain is verified.' }); return; }
    send(res, 200, { ok: true, to: u.email, kind });
    return;
  }
  if (op === 'role-email' && (req.method === 'GET' || req.method === 'POST')) {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    await roleChoice(req, res, u);
    return;
  }
  if (op === 'daily-email' && (req.method === 'GET' || req.method === 'POST')) {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    await dailyChoice(req, res, u);
    return;
  }
  if (op === 'push-key' && req.method === 'GET') {
    if (!push.configured()) { send(res, 503, { error: 'Daily notifications aren’t set up on this deployment yet.', setup: true }); return; }
    send(res, 200, { publicKey: process.env.VAPID_PUBLIC_KEY }); return;
  }
  if (op === 'push' && (req.method === 'POST' || req.method === 'DELETE')) {
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in to turn on daily notifications.' }); return; }
    await savePush(req, res, u); return;
  }

  // Invite friends (migration 0035): your personal code, and +1 mock credit
  // for you and for each friend who signs up with it (api/_lib/referrals.js).
  if (op === 'referral' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (!referrals.configured()) { send(res, 503, { error: 'Invites aren’t set up on this deployment yet.', setup: true }); return; }
    try {
      const code = await referrals.getOrCreateCode(u.id);
      const stats = await referrals.referralStats(u.id);
      send(res, 200, { code, invited: stats.invited, credits_earned: stats.credits_earned, mock_credits: referrals.REFERRAL_MOCK_CREDITS });
    } catch (err) {
      console.error('[me/plan referral]', err && err.message);
      send(res, 503, { error: 'Invites aren’t set up yet. Run migration 0035_referrals.sql in Supabase.', setup: true });
    }
    return;
  }
  if (op === 'referral-redeem' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (!rateLimit.enforce(req, res, { scope: 'referral-redeem', userId: u.id, perUser: 6 })) return;
    if (!referrals.configured()) { send(res, 503, { error: 'Invites aren’t set up on this deployment yet.', setup: true }); return; }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const out = await referrals.redeemCode(u.id, body.code);
      send(res, 200, out);
    } catch (err) {
      console.error('[me/plan referral-redeem]', err && err.message);
      send(res, 503, { error: 'Invites aren’t set up yet. Run migration 0035_referrals.sql in Supabase.', setup: true });
    }
    return;
  }

  // Location for first-party analytics: country, region and city from the
  // headers Vercel adds to every request. No IP address is returned or
  // stored, and no sign-in is needed.
  if (op === 'geo' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'private, no-store');
    send(res, 200, geoFromHeaders(req.headers || {}));
    return;
  }

  // Admin: mark a not-signed-in visitor as the team's own (POST) or undo it
  // (DELETE). Every admin number then leaves that browser out (migration 0024).
  if (op === 'hide-visitor' && (req.method === 'POST' || req.method === 'DELETE')) {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (!aiCost.isAdmin(u.email)) { send(res, 403, { error: 'Only admins can hide visitors.' }); return; }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const id = String(body.id || (req.query && req.query.id) || '').toLowerCase();
    if (!/^[a-z0-9]{8}$/.test(id)) { send(res, 400, { error: 'That visitor id isn’t valid.' }); return; }
    try {
      if (req.method === 'POST') await hiddenRest('POST', '', { id, hidden_by: String(u.email || '').toLowerCase().slice(0, 200) });
      else await hiddenRest('DELETE', 'id=eq.' + id);
      send(res, 200, { ok: true, id, hidden: req.method === 'POST' });
    } catch (err) {
      console.error('[me/plan hide-visitor]', err && err.message);
      send(res, 503, { error: 'Hiding visitors isn’t set up yet. Run migration 0024_admin_hidden_visitors.sql in Supabase.', setup: true });
    }
    return;
  }

  // After someone saves a review, the app asks us to tell the team. We read
  // their review ourselves (never trusting the request body) and email
  // ADMIN_EMAILS only when it is waiting and was saved in the last 10 minutes.
  // At most one notice per person per 10 minutes per server instance.
  if (op === 'review-notify' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'private, no-store');
    const u = await getUser(req);
    if (!u) { send(res, 401, { error: 'Sign in first.' }); return; }
    const admins = String(process.env.ADMIN_EMAILS || '').split(',').map((x) => x.trim()).filter((x) => /.+@.+\..+/.test(x));
    if (!process.env.RESEND_API_KEY || !admins.length) { send(res, 200, { ok: true, sent: false }); return; }
    const last = reviewNoticeSent.get(u.id) || 0;
    if (Date.now() - last < REVIEW_NOTICE_GAP) { send(res, 200, { ok: true, sent: false }); return; }
    try {
      const r = await ownReview(u.id);
      const fresh = r && r.status === 'pending' && Date.now() - Date.parse(r.updated_at) < REVIEW_NOTICE_GAP;
      if (!fresh) { send(res, 200, { ok: true, sent: false }); return; }
      reviewNoticeSent.set(u.id, Date.now());
      const msg = emails.reviewNotice(r);
      let sent = 0;
      for (const to of admins.slice(0, 5)) { const out = await emails.sendNotice(to, msg); if (out.ok) sent++; else console.warn('[review-notify] send failed', out.status); }
      send(res, 200, { ok: true, sent: sent > 0 });
    } catch (err) {
      console.error('[review-notify]', err && err.message);
      send(res, 200, { ok: true, sent: false });
    }
    return;
  }

  // Reviews (migration 0030): admins see every review and approve or hide it.
  // Only approved ones reach the website (public_reviews()).
  if (op === 'reviews') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET' && req.method !== 'POST') { send(res, 405, { error: 'Method not allowed.' }); return; }
    const user = await getUser(req);
    if (!user) { send(res, 401, { error: 'Sign in first.' }); return; }
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can manage reviews.' }); return; }
    try {
      if (req.method === 'POST') {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const id = Math.round(Number(body.id));
        const status = String(body.status || '');
        if (!(id > 0) || !['pending', 'approved', 'hidden'].includes(status)) { send(res, 400, { error: 'Pick a review and a status.' }); return; }
        await adminRpcBody('admin_review_set', { p_id: id, p_status: status });
      }
      const rows = await adminRpcBody('admin_reviews', {});
      send(res, 200, { reviews: Array.isArray(rows) ? rows : [] });
    } catch (err) {
      console.error('[me/plan reviews]', err && err.message);
      send(res, 503, { error: 'Reviews aren’t set up yet. Run migration 0030_reviews.sql in the Supabase SQL editor.', setup: true });
    }
    return;
  }

  if (req.method !== 'GET') { send(res, 405, { error: 'Method not allowed.' }); return; }

  const user = await getUser(req);
  if (!user) { send(res, 401, { error: 'Sign in to see your plan.' }); return; }

  if (op === 'email-status' || op === 'email-preview') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see emails.' }); return; }
    if (op === 'email-preview') {
      if (req.query.kind === 'support') { send(res, 200, Object.assign({ kind: 'support', signature: emails.gmailSignature() }, emails.supportReply())); return; }
      const kind = previewKind(req.query.kind);
      if (!kind) { send(res, 400, { error: 'Unknown email.' }); return; }
      send(res, 200, Object.assign({ kind }, emails.build(kind, await sampleEmailPerson(user), monthlyUpdate)));
      return;
    }
    const base = { missing: emails.missingSettings(), daily_cap: emails.dailyCap(), plans_paused: !emails.plansOn(), daily_paused: !emails.dailyOn(), roles_paused: !roleEmails.rolesOn(), monthly: { month: monthlyUpdate.month, ready: !!monthlyUpdate.ready, subject: monthlyUpdate.subject } };
    try {
      const planned = await plannedEmails(Date.now());
      send(res, 200, Object.assign(base, { ready: true, would_send: countKinds(planned), next: planned.slice(0, 50).map((x) => ({ email: x.person.email, kind: x.kind })) }));
    } catch (err) {
      console.error('[emails status]', err && err.message);
      send(res, 200, Object.assign(base, { ready: false, setup: 'Run migration 0027_lifecycle_emails.sql in Supabase.' }));
    }
    return;
  }

  if (op === 'costs') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see AI costs.' }); return; }
    try { send(res, 200, await aiCost.summary(req.query.days)); }
    catch (err) { console.error('[me/plan costs]', err && err.message); send(res, 503, { error: 'Cost log isn’t set up yet. Apply migration 0017_ai_costs.sql in Supabase.', setup: true }); }
    return;
  }

  if (op === 'people') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see people.' }); return; }
    const { days, since } = periodParam(req.query, 365, 30);
    try { send(res, 200, { days, since, people: await adminPeople(since) }); }
    catch (err) { console.error('[me/plan people]', err && err.message); send(res, 503, { error: 'The people list isn’t set up yet. Run migration 0021_admin_people.sql in Supabase.', setup: true }); }
    return;
  }

  if (op === 'breakdown') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see this.' }); return; }
    const { days, since } = periodParam(req.query, 365, 30);
    try { send(res, 200, Object.assign({ days, since }, await adminBreakdown(since, await teamUserIds().catch(() => [])))); }
    catch (err) { console.error('[me/plan breakdown]', err && err.message); send(res, 503, { error: 'Couldn’t read this right now.' }); }
    return;
  }

  if (op === 'visits') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see visits.' }); return; }
    const { days, since } = periodParam(req.query, 365, 30);
    try { send(res, 200, Object.assign({ days, since }, await adminVisits(since))); }
    catch (err) { console.error('[me/plan visits]', err && err.message); send(res, 503, { error: 'Couldn’t read visits right now.' }); }
    return;
  }

  if (op === 'errors') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see errors.' }); return; }
    const days = Math.max(1, Math.min(90, Math.round(Number(req.query.days) || 7)));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    try { send(res, 200, Object.assign({ days, since }, await adminErrors(since))); }
    catch (err) { console.error('[me/plan errors]', err && err.message); send(res, 503, { error: 'Couldn’t read errors right now.' }); }
    return;
  }

  if (op === 'monthly') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see metrics.' }); return; }
    const months = monthsParam(req.query.months);
    const team = req.query.team === '1';
    try {
      const rows = await adminRpcBody('admin_monthly', { p_months: months, p_exclude: team ? [] : teamEmails() });
      send(res, 200, { months, team, rows: Array.isArray(rows) ? rows : [] });
    } catch (err) {
      console.error('[me/plan monthly]', err && err.message);
      send(res, 503, { error: 'Monthly numbers aren’t set up yet. Run migration 0029_admin_monthly.sql in the Supabase SQL editor.', setup: true });
    }
    return;
  }

  if (op === 'metrics') {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!aiCost.isAdmin(user.email)) { send(res, 403, { error: 'Only admins can see metrics.' }); return; }
    const { days, since } = periodParam(req.query, 365, 30);
    const [m, costs, extra, fun, pages] = await Promise.all([
      adminMetrics(since).catch((err) => { console.error('[me/plan metrics]', err && err.message); return null; }),
      aiCost.summary(days).catch(() => null),
      // Optional until migration 0022 is applied: the rest of the page still loads.
      adminPlansGeo(since).catch(() => null),
      // Optional until migrations 0025 / 0038 are applied.
      adminFunnel(since),
      adminRealPages(since),
    ]);
    if (!m) { send(res, 503, { error: 'Metrics aren’t set up yet. Apply migration 0019_admin_metrics.sql in Supabase.', setup: true, costs }); return; }
    if (pages) m.pages = pages;
    send(res, 200, { days, since, metrics: m, costs, plans: extra ? extra.plans || [] : null, geo: extra ? extra.geo || [] : null, geo_real: !!(extra && extra.real_people), funnel: fun.funnel, funnel_real: fun.real, pages_real: !!pages });
    return;
  }

  try {
    const [summary, bill] = await Promise.all([getUsageSummary(user.id), billingBlock(user.id)]);
    res.setHeader('Cache-Control', 'private, no-store');
    send(res, 200, Object.assign({}, summary, { billing: bill }, aiCost.isAdmin(user.email) ? { is_admin: true } : {}));
  } catch (err) {
    // getUsageSummary already fails open internally; this is a last resort.
    console.error('[me/plan] failure:', err && err.name);
    send(res, 200, { plan: 'free', plan_known: false, usage: {}, usage_known: false, limits: LIMITS, period_start: periodStart(), billing: { options: billing.availableOptions(), portal: false, pro_source: null, pro_expires_at: null, pro_interval: null, cancel_at_period_end: false, pass_kind: null, pass_kinds: [] }, pass: null, credits: { voice_mock: 0 }, mock_costs: require('../_lib/passes').MOCK_COSTS });
  }
};

module.exports._teamEmails = teamEmails;
module.exports._monthsParam = monthsParam;
module.exports._groupErrors = groupErrors;
module.exports._sourceBucket = sourceBucket;
module.exports._periodParam = periodParam;
module.exports._geoFromHeaders = geoFromHeaders;
