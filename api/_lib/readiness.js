/**
 * api/_lib/readiness.js — server-side persistence for the job-rooted readiness
 * data (gap analysis, generated questions, progress metrics).
 * ---------------------------------------------------------------------------
 * Every row belongs to a job (job_id) AND a user (user_id). Writes use the
 * Supabase SERVICE-ROLE key (bypasses RLS) but ALWAYS scope by user_id, which
 * the caller derives from a verified JWT — so a user can only ever touch their
 * own rows. Mirrors the conventions in _lib/jobs.js.
 *
 * SECURITY / FAIL-CLOSED:
 *   - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (server-only).
 *   - ownsJob() must pass before any write attributes data to a job_id.
 *   - Any error / missing config / non-2xx => null/[]/false; callers map that
 *     to a safe HTTP response.
 *
 * No external deps (global fetch on the Vercel Node runtime).
 */

'use strict';

const TIMEOUT_MS = 8000;

function serviceHeaders(extra) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return Object.assign(
    { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    extra || {}
  );
}

function restBase() {
  const url = process.env.SUPABASE_URL;
  if (!url) return null;
  return url.replace(/\/+$/, '') + '/rest/v1';
}

async function restFetch(path, opts) {
  const base = restBase();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(base + path, Object.assign({ signal: controller.signal }, opts));
  } finally {
    clearTimeout(timer);
  }
}

const enc = encodeURIComponent;

/**
 * Probe whether the Phase-1.5 practice schema (migration 0006) is applied.
 * Selects a 0006-only column (practice_sessions.session_id); PostgREST returns
 * 400 ("column ... does not exist") when 0006 hasn't been applied, 200 when it
 * has. Read-only, cheap, fail-closed. Used ONLY to turn an opaque write failure
 * into an actionable "schema not deployed" signal — never to gate writes.
 * Returns true/false, or null when the probe itself couldn't run (config/net).
 */
async function practiceSchemaReady() {
  try {
    const resp = await restFetch('/practice_sessions?select=session_id&limit=0',
      { method: 'GET', headers: serviceHeaders() });
    if (resp.ok) return true;
    // 400 => the 0006-only column doesn't exist. 404 => the practice_sessions
    // table (or its PostgREST route) doesn't exist at all. Both mean migration
    // 0006 hasn't been applied, so report schema-missing (not a vague server
    // error) and give the user the actionable "apply 0006" message. Any other
    // non-2xx (401/403/5xx) is inconclusive -> null.
    if (resp.status === 400 || resp.status === 404) return false;
    return null;
  } catch (_e) {
    return null;
  }
}

/** True iff `jobId` exists and is owned by `userId`. Fail-closed. */
async function ownsJob(userId, jobId) {
  if (!userId || !jobId) return false;
  try {
    const qs = `id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}&select=id&limit=1`;
    const resp = await restFetch('/jobs?' + qs, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return false;
    const rows = await resp.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch (_e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// gap_analysis — one latest row per job (we replace on re-run).
// ---------------------------------------------------------------------------

/**
 * Upsert-by-replace: delete prior gap rows for this job, insert the new one.
 * `result` is the validated gap object (matchScore + sub-scores + arrays).
 * Returns the saved row or null.
 */
async function saveGapAnalysis(userId, jobId, result, model) {
  if (!userId || !jobId || !result) return null;
  const row = {
    user_id: userId,
    job_id: jobId,
    match_score: int(result.matchScore),
    technical_score: int(result.technicalScore),
    behavioral_score: int(result.behavioralScore),
    architecture_score: int(result.architectureScore),
    domain_score: int(result.domainScore),
    result: result,
    model: model || null,
  };
  try {
    // Keep one gap row per job: remove old ones first.
    await restFetch(`/gap_analysis?job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}`,
      { method: 'DELETE', headers: serviceHeaders() });
    const resp = await restFetch('/gap_analysis', {
      method: 'POST',
      headers: serviceHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(row),
    });
    if (!resp.ok) return null;
    const rows = await resp.json();
    return (Array.isArray(rows) && rows[0]) || null;
  } catch (_e) {
    return null;
  }
}

/** Latest gap_analysis row for a job (or null). */
async function getGapAnalysis(userId, jobId) {
  if (!userId || !jobId) return null;
  try {
    const qs = `job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}` +
      `&select=*&order=created_at.desc&limit=1`;
    const resp = await restFetch('/gap_analysis?' + qs, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return null;
    const rows = await resp.json();
    return (Array.isArray(rows) && rows[0]) || null;
  } catch (_e) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// questions — the generated set for a job (we replace the whole set on re-gen).
// ---------------------------------------------------------------------------

/**
 * Replace this job's question set with `questions` (array of {category,
 * difficulty, prompt, model_answer?, signals?}). Returns the count saved.
 */
async function saveQuestions(userId, jobId, questions) {
  if (!userId || !jobId || !Array.isArray(questions) || !questions.length) return 0;
  const rows = questions.slice(0, 60).map((q, i) => ({
    user_id: userId,
    job_id: jobId,
    category: String(q.category || 'technical').slice(0, 40),
    difficulty: String(q.difficulty || 'medium').slice(0, 20),
    prompt: String(q.prompt || '').slice(0, 600),
    model_answer: q.model_answer ? String(q.model_answer).slice(0, 2000) : null,
    signals: Array.isArray(q.signals) ? q.signals : [],
    sort_order: i,
    area: q.area ? String(q.area).slice(0, 60) : null,
  }));
  try {
    await restFetch(`/questions?job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}`,
      { method: 'DELETE', headers: serviceHeaders() });
    const post = (body) => restFetch('/questions', {
      method: 'POST',
      headers: serviceHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify(body),
    });
    let resp = await post(rows);
    // Before migration 0028 there is no "area" column: save without it.
    if (!resp.ok) resp = await post(rows.map(({ area, ...r }) => r)); // eslint-disable-line no-unused-vars
    return resp.ok ? rows.length : 0;
  } catch (_e) {
    return 0;
  }
}

/** All questions for a job, ordered (or []). */
async function getQuestions(userId, jobId) {
  if (!userId || !jobId) return [];
  try {
    const base = `job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}&order=sort_order.asc&select=category,difficulty,prompt,model_answer,signals,sort_order,created_at`;
    let resp = await restFetch('/questions?' + base + ',area', { method: 'GET', headers: serviceHeaders() });
    // Before migration 0028 there is no "area" column.
    if (!resp.ok) resp = await restFetch('/questions?' + base, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return [];
    const rows = await resp.json();
    return Array.isArray(rows) ? rows : [];
  } catch (_e) {
    return [];
  }
}

/**
 * Recent question prompts from the user's OTHER jobs (newest first), so a new
 * job's set doesn't repeat what they already practise elsewhere. [] on error.
 */
async function getOtherJobPrompts(userId, jobId, limit) {
  if (!userId) return [];
  try {
    const qs = `user_id=eq.${enc(userId)}` + (jobId ? `&job_id=neq.${enc(jobId)}` : '') +
      `&select=prompt&order=created_at.desc&limit=${Math.max(1, Math.min(60, limit || 30))}`;
    const resp = await restFetch('/questions?' + qs, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return [];
    const rows = await resp.json();
    return Array.isArray(rows) ? rows.map((r) => r && r.prompt).filter(Boolean) : [];
  } catch (_e) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// progress_metrics — append-only snapshots per job (for the readiness trend).
// ---------------------------------------------------------------------------

/**
 * Insert a readiness snapshot for a job (append-only trend point).
 * snap may carry:
 *   - source: 'gap_analysis_completed' | 'practice_session_completed'
 *   - dedupeKey: idempotency key. When present we upsert on
 *     (user_id, job_id, dedupe_key) so retries never append a duplicate point.
 * Returns the row or null. Requires the 0006 columns (source, dedupe_key) when
 * a dedupeKey is supplied; without 0006 the on_conflict target won't exist and
 * the write fails closed (null) rather than silently duplicating.
 */
async function saveProgressSnapshot(userId, jobId, snap) {
  if (!userId || !jobId || !snap) return null;
  const row = {
    user_id: userId,
    job_id: jobId,
    overall_readiness: int(snap.overall),
    technical_score: int(snap.technical),
    behavioral_score: int(snap.behavioral),
    architecture_score: int(snap.architecture),
    domain_score: int(snap.domain),
    questions_practiced: int(snap.questionsPracticed),
    avg_answer_score: int(snap.avgAnswerScore),
    detail: snap.detail || {},
  };
  if (snap.source) row.source = String(snap.source).slice(0, 60);
  if (snap.dedupeKey) row.dedupe_key = String(snap.dedupeKey).slice(0, 200);
  try {
    // With a dedupe key, resolve on the unique index (idempotent). The
    // merge-duplicates preference means a retry updates the same trend point
    // instead of creating a second one.
    const path = snap.dedupeKey
      ? '/progress_metrics?on_conflict=user_id,job_id,dedupe_key'
      : '/progress_metrics';
    const prefer = snap.dedupeKey
      ? 'return=representation,resolution=merge-duplicates'
      : 'return=representation';
    const resp = await restFetch(path, {
      method: 'POST',
      headers: serviceHeaders({ Prefer: prefer }),
      body: JSON.stringify(row),
    });
    if (!resp.ok) {
      let body = '';
      try { body = (await resp.text() || '').slice(0, 500); } catch (_) { /* ignore */ }
      console.error('[saveProgressSnapshot] non-OK', JSON.stringify({ status: resp.status, body: body }));
      return null;
    }
    const rows = await resp.json();
    return (Array.isArray(rows) && rows[0]) || null;
  } catch (_e) {
    return null;
  }
}

/** Progress snapshots for a job, newest first (capped). */
async function getProgress(userId, jobId, limit) {
  if (!userId || !jobId) return [];
  try {
    const qs = `job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}` +
      `&select=*&order=recorded_at.desc&limit=${int(limit) || 30}`;
    const resp = await restFetch('/progress_metrics?' + qs, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return [];
    const rows = await resp.json();
    return Array.isArray(rows) ? rows : [];
  } catch (_e) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// practice_sessions — job-scoped practice completions (Phase 1.5).
// Writes go through the authenticated /api/jobs/:id endpoint; the user_id and
// job_id are set from the verified JWT + ownership-checked route, never trusted
// from the client. Idempotent on (user_id, job_id, session_id).
// ---------------------------------------------------------------------------

function clamp(n, lo, hi) {
  const v = Math.round(Number(n));
  if (!isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Insert (or idempotently upsert) a completed practice session for a job.
 * `session` fields are already validated by the caller. Returns the saved row
 * or null. Requires the 0006 columns (job_id, session_id).
 */
async function savePracticeSession(userId, jobId, session) {
  if (!userId || !jobId || !session) return null;
  const row = {
    user_id: userId,
    job_id: jobId,
    session_id: session.sessionId ? String(session.sessionId).slice(0, 200) : null,
    content_slug: session.contentSlug ? String(session.contentSlug).slice(0, 200) : null,
    category: session.category ? String(session.category).slice(0, 60) : null,
    mode: session.mode ? String(session.mode).slice(0, 40) : null,
    score: clamp(session.score, 0, 100),
    completed: session.completed === false ? false : true,
    completed_at: session.completedAt || new Date().toISOString(),
  };
  try {
    const path = row.session_id
      ? '/practice_sessions?on_conflict=user_id,job_id,session_id'
      : '/practice_sessions';
    const prefer = row.session_id
      ? 'return=representation,resolution=merge-duplicates'
      : 'return=representation';
    const resp = await restFetch(path, {
      method: 'POST',
      headers: serviceHeaders({ Prefer: prefer }),
      body: JSON.stringify(row),
    });
    if (!resp.ok) {
      let body = '';
      try { body = (await resp.text() || '').slice(0, 500); } catch (_) { /* ignore */ }
      console.error('[savePracticeSession] non-OK', JSON.stringify({ status: resp.status, body: body }));
      return null;
    }
    const rows = await resp.json();
    return (Array.isArray(rows) && rows[0]) || null;
  } catch (_e) {
    return null;
  }
}

/**
 * Recent completed practice sessions for a job, newest first (capped).
 * Scoped by user_id AND job_id — legacy null-job rows are naturally excluded
 * because they don't match job_id=eq.<jobId>.
 */
async function getPracticeSessions(userId, jobId, limit) {
  if (!userId || !jobId) return [];
  try {
    const qs = `job_id=eq.${enc(jobId)}&user_id=eq.${enc(userId)}` +
      `&select=id,category,mode,content_slug,score,completed,completed_at` +
      `&order=completed_at.desc&limit=${int(limit) || 10}`;
    const resp = await restFetch('/practice_sessions?' + qs, { method: 'GET', headers: serviceHeaders() });
    if (!resp.ok) return [];
    const rows = await resp.json();
    return Array.isArray(rows) ? rows : [];
  } catch (_e) {
    return [];
  }
}

/**
 * Latest scored attempt per distinct practiced question, from server rows.
 * A question is a completed, scored session whose content_slug starts with
 * "question:" (the slug the Questions / Practice Hub clients send, e.g.
 * "question:<key>"). Returns a Map slug -> { score, at, dated } holding the
 * LATEST attempt's score per question (by completed_at; rows without a
 * usable timestamp keep input order, so a newest-first list still resolves
 * to the first row seen). Repeats collapse to one entry; Defend drills
 * (scenario slugs), voice mocks ("voice-mock-*") and slug-less legacy rows
 * never enter the map.
 */
function latestScoresByQuestion(practiceSessions) {
  const bySlug = new Map();
  const list = Array.isArray(practiceSessions) ? practiceSessions : [];
  for (const s of list) {
    if (!s || s.completed === false || s.score == null) continue;
    const slug = typeof s.content_slug === 'string' ? s.content_slug : '';
    if (!slug.startsWith('question:')) continue;
    const at = Date.parse(s.completed_at || '');
    const dated = isFinite(at);
    const prev = bySlug.get(slug);
    if (!prev) {
      bySlug.set(slug, { score: clamp(s.score, 0, 100), at: dated ? at : 0, dated });
    } else if (dated && (!prev.dated || at >= prev.at)) {
      bySlug.set(slug, { score: clamp(s.score, 0, 100), at, dated: true });
    }
  }
  return bySlug;
}

/**
 * Compute the current readiness for a job from SERVER-LOADED records only
 * (never from client-submitted scores). Mirrors the client weightedOverall():
 *   overall = 0.5*match + 0.3*practiceAvg + 0.2*completion
 * practiceAvg = mean of the LATEST score per DISTINCT practiced question
 *   (0-100). Re-answering a question moves its score; it never adds a
 *   second question.
 * completion  = min(distinctQuestions, 10) * 10  (0-100).
 * Only sessions whose content_slug starts with "question:" count. A Defend
 * drill completion or a voice mock does NOT inflate "Questions practiced".
 * Sub-scores derive from the gap row, nudged by practiceAvg when present.
 * Returns a snapshot-shaped object { overall, technical, behavioral,
 * architecture, domain, questionsPracticed, avgAnswerScore, detail }.
 */
function computeReadiness(gap, practiceSessions) {
  const latest = latestScoresByQuestion(practiceSessions);
  const scores = Array.from(latest.values(), (v) => v.score);
  const practiceCount = scores.length;
  const practiceAvg = practiceCount
    ? Math.round(scores.reduce((a, b) => a + b, 0) / practiceCount)
    : 0;
  const completion = Math.min(practiceCount, 10) * 10;
  const match = gap ? int(gap.match_score) : 0;

  const overall = (!gap && !practiceAvg)
    ? 0
    : clamp(0.5 * match + 0.3 * practiceAvg + 0.2 * completion, 0, 100);

  const sub = (base) => {
    if (!gap && !practiceAvg) return 0;
    const b = int(base);
    return clamp(practiceAvg ? 0.7 * b + 0.3 * practiceAvg : b, 0, 100);
  };

  return {
    overall,
    technical: sub(gap && gap.technical_score),
    behavioral: sub(gap && gap.behavioral_score),
    architecture: sub(gap && gap.architecture_score),
    domain: sub(gap && gap.domain_score),
    questionsPracticed: practiceCount,
    avgAnswerScore: practiceAvg,
    detail: { match_score: match, practice_count: practiceCount },
  };
}

// ---------------------------------------------------------------------------
// prep_progress — a real share of the job page's 12 steps (app:
// src/components/JobSteps.tsx jobSteps()), computed from signals the SERVER
// can see. NOT a stage flag: the old hardcoded 75 on practice completion
// (and 25 on gap save / 50 on question generation in api/ai.js) is gone
// from this file's callers; this replaces it where the server writes it.
// ---------------------------------------------------------------------------

/** The job page's step count; the denominator of the prep share. */
const PREP_TOTAL_STEPS = 12;

/** True when the saved job row carries a real analysis (role summary or
 * skills/technologies), i.e. step 1 "Job analysis" is done even before any
 * gap row exists. Pure. */
function jobHasAnalysis(job) {
  if (!job || typeof job !== 'object') return false;
  if (typeof job.skills_count === 'number' && job.skills_count > 0) return true;
  const a = job.analysis;
  if (!a || typeof a !== 'object') return false;
  if (typeof a.roleSummary === 'string' && a.roleSummary.trim()) return true;
  if (Array.isArray(a.coreSkills) && a.coreSkills.length) return true;
  if (Array.isArray(a.technologies) && a.technologies.length) return true;
  return false;
}

/**
 * Share of the 12 job steps done, from server-visible signals only.
 * `job` is the saved-job row (getJob), `gap` the latest gap_analysis row
 * (or null), `practiceSessions` the job's completed sessions (any order).
 *
 *   1 analysis   done when a gap row exists OR the job row carries an analysis
 *   2 fit        done when a gap_analysis row exists
 *   3 tailor     NO server signal (tailored copies live on the device)
 *   4 questions  done at >= 3 DISTINCT practiced questions (question:* slugs)
 *   5 drills     done when a drill completed: mode 'scenario', not a mock
 *   6 coding     NO server signal (coding practice is device-local)
 *   7 stories    NO server signal (stories live on the device)
 *   8 mock       done when a voice mock completed (category 'voice_mock',
 *                slug 'voice-mock-*', or mode 'mock')
 *   9 date       NO server signal (interview dates live on the device)
 *  10 final      NO server signal (needs the interview date)
 *  11 notes      NO server signal (debriefs live on the device)
 *  12 offer      NO server signal (offers live on the device)
 *
 * Steps without a server signal count as NOT done, so the share is honest
 * about what the server knows — and its ceiling is 5/12 (42%) until those
 * steps get server-side records. Do NOT "fix" the ceiling by shrinking the
 * denominator: that would report 100% prep while 7 steps are undone.
 * Returns { done, total: 12, percent, steps: { <stepKey>: boolean } }.
 */
function computePrepProgress(job, gap, practiceSessions) {
  const sessions = Array.isArray(practiceSessions) ? practiceSessions : [];
  const questions = latestScoresByQuestion(sessions);
  let hasDrill = false;
  let hasMock = false;
  for (const s of sessions) {
    if (!s || s.completed === false || s.score == null) continue;
    const slug = typeof s.content_slug === 'string' ? s.content_slug : '';
    const category = typeof s.category === 'string' ? s.category : '';
    const mode = typeof s.mode === 'string' ? s.mode : '';
    if (slug.startsWith('question:')) continue; // counted in `questions`
    // Mocks first: voice mocks arrive with the default mode 'scenario', so
    // mode alone cannot tell a mock from a drill — the category/slug can.
    if (category === 'voice_mock' || slug.startsWith('voice-mock-') || mode === 'mock') {
      hasMock = true;
      continue;
    }
    if (mode === 'scenario') hasDrill = true;
  }
  const steps = {
    analysis: !!gap || jobHasAnalysis(job),
    fit: !!gap,
    tailor: false,
    questions: questions.size >= 3,
    drills: hasDrill,
    coding: false,
    stories: false,
    mock: hasMock,
    date: false,
    final: false,
    notes: false,
    offer: false,
  };
  const done = Object.values(steps).filter(Boolean).length;
  return {
    done,
    total: PREP_TOTAL_STEPS,
    percent: Math.round((done / PREP_TOTAL_STEPS) * 100),
    steps,
  };
}

/**
 * Atomic practice completion via the Postgres RPC public.complete_practice
 * (added in migration 0006). Records the practice session AND the readiness
 * snapshot in ONE transaction, so the "session saved but snapshot missing"
 * partial state cannot occur. Returns { session, snapshot, readiness } on
 * success, or null if the RPC is unavailable / errored (caller then falls back
 * to the two-step savePracticeSession + saveProgressSnapshot path).
 *
 * Ownership is re-verified inside the function; we still pass the server-
 * derived userId + the ownership-checked jobId (never client-trusted).
 */
async function completePracticeAtomic(userId, jobId, session) {
  if (!userId || !jobId || !session || !session.sessionId) return null;
  const args = {
    p_user_id: userId,
    p_job_id: jobId,
    p_session_id: String(session.sessionId).slice(0, 200),
    p_category: session.category ? String(session.category).slice(0, 60) : null,
    p_mode: session.mode ? String(session.mode).slice(0, 40) : null,
    p_content_slug: session.contentSlug ? String(session.contentSlug).slice(0, 200) : null,
    p_score: clamp(session.score, 0, 100),
    p_completed_at: session.completedAt || new Date().toISOString(),
  };
  try {
    const resp = await restFetch('/rpc/complete_practice', {
      method: 'POST',
      headers: serviceHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(args),
    });
    if (!resp.ok) {
      // Log the REAL PostgREST/Postgres error so a persistence failure is
      // diagnosable in the Vercel logs (missing column, RLS, type mismatch,
      // function absent, ownership 42501, etc.) instead of a silent fallback.
      let body = '';
      try { body = (await resp.text() || '').slice(0, 500); } catch (_) { /* ignore */ }
      console.error('[complete_practice RPC] non-OK', JSON.stringify({ status: resp.status, body: body }));
      return null;  // fall back to the two-step write
    }
    const out = await resp.json();
    // PostgREST returns the function's jsonb result (object), possibly wrapped.
    const r = Array.isArray(out) ? out[0] : out;
    if (!r || !r.session || !r.snapshot) return null;
    return r;
  } catch (_e) {
    return null;
  }
}

function int(v) {
  const n = Math.round(Number(v));
  return isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------------------
// Readiness for every job at once (the Readiness overview). Two indexed reads
// instead of one per job, so 400 jobs cost the same as 4.
// ---------------------------------------------------------------------------

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * { [jobId]: { score, match, practiced, at, week_ago } } for the user's jobs.
 *   score     latest saved readiness, else half the resume match (the formula
 *             the job page uses before any practice), else absent
 *   week_ago  the score a week ago (latest snapshot at least 7 days old), for
 *             the change arrow; null when there's no history that old
 * Bounded reads (newest 5000 snapshots, 2000 gap rows): a job outside them
 * just shows no score. Returns {} on storage errors.
 */
async function readinessByJob(userId, nowMs) {
  if (!userId) return {};
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const out = {};
  try {
    const [pr, gr] = await Promise.all([
      restFetch(`/progress_metrics?user_id=eq.${enc(userId)}&select=job_id,overall_readiness,questions_practiced,recorded_at&order=recorded_at.desc&limit=5000`,
        { method: 'GET', headers: serviceHeaders() }),
      restFetch(`/gap_analysis?user_id=eq.${enc(userId)}&select=job_id,match_score,created_at&order=created_at.desc&limit=2000`,
        { method: 'GET', headers: serviceHeaders() }),
    ]);
    const prog = pr.ok ? await pr.json() : [];
    const gaps = gr.ok ? await gr.json() : [];
    for (const g of Array.isArray(gaps) ? gaps : []) {
      if (!g || !g.job_id || out[g.job_id]) continue;
      const match = Math.max(0, Math.min(100, Math.round(Number(g.match_score) || 0)));
      out[g.job_id] = { score: Math.round(match / 2), match, practiced: 0, at: g.created_at || null, week_ago: null };
    }
    const seen = new Set();
    for (const p of Array.isArray(prog) ? prog : []) {
      if (!p || !p.job_id) continue;
      const v = Math.max(0, Math.min(100, Math.round(Number(p.overall_readiness) || 0)));
      const t = Date.parse(p.recorded_at || '');
      if (!seen.has(p.job_id)) {
        seen.add(p.job_id);
        const cur = out[p.job_id] || { match: null, week_ago: null };
        out[p.job_id] = { score: v, match: cur.match, practiced: Number(p.questions_practiced) || 0, at: p.recorded_at || null, week_ago: null };
      } else if (out[p.job_id].week_ago == null && isFinite(t) && now - t >= WEEK_MS) {
        out[p.job_id].week_ago = v;
      }
    }
  } catch (_e) {
    return {};
  }
  return out;
}

/**
 * { [jobId]: string[] } — the skills each of the user's jobs said were missing
 * (newest gap analysis per job). Read-only, bounded to 2000 rows; {} on errors.
 * The app joins this with the saved-jobs list, so a deleted job just drops out.
 */
async function gapsByJob(userId) {
  if (!userId) return {};
  const out = {};
  try {
    const r = await restFetch(`/gap_analysis?user_id=eq.${enc(userId)}&select=job_id,result,created_at&order=created_at.desc&limit=2000`,
      { method: 'GET', headers: serviceHeaders() });
    const rows = r.ok ? await r.json() : [];
    for (const g of Array.isArray(rows) ? rows : []) {
      if (!g || !g.job_id || out[g.job_id]) continue;
      const list = g.result && Array.isArray(g.result.missingSkills) ? g.result.missingSkills : [];
      out[g.job_id] = list.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 12);
    }
  } catch (_e) {
    return {};
  }
  return out;
}

module.exports = {
  readinessByJob, gapsByJob,
  ownsJob, practiceSchemaReady,
  saveGapAnalysis, getGapAnalysis,
  saveQuestions, getQuestions, getOtherJobPrompts,
  saveProgressSnapshot, getProgress,
  savePracticeSession, getPracticeSessions, computeReadiness,
  computePrepProgress, PREP_TOTAL_STEPS,
  completePracticeAtomic,
};
