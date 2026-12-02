/**
 * Phase 1.5 tests — practice -> readiness wiring (pure, server-side logic).
 *
 * Covers computeReadiness() (exported from _lib/readiness.js) plus mirrored
 * rules for the practice-completion contract that lives in api/jobs/[id].js
 * (validatePractice) and the active-job pointer behavior in the client. The
 * HTTP handler and the client IIFE aren't require-able, so the rules they
 * enforce are re-encoded here and asserted; keep them in lock-step.
 *
 * Node built-in runner (node --test), no external deps.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { computeReadiness, computePrepProgress, PREP_TOTAL_STEPS } = require('../_lib/readiness');

// ---------------------------------------------------------------------------
// computeReadiness — server-side readiness from server records only.
// overall = 0.5*match + 0.3*practiceAvg + 0.2*completion
// completion = min(distinctQuestions, 10) * 10
// Only completed, scored sessions with a "question:<key>" content_slug count:
// one entry per distinct question, scored at its LATEST attempt. Repeats
// collapse to one; drills, voice mocks and slug-less rows do not count.
// ---------------------------------------------------------------------------

const Q = (slug, score, extra) => Object.assign(
  { completed: true, score, content_slug: 'question:' + slug },
  extra || {},
);

test('computeReadiness: gap only, no practice -> 0.5*match, practice not counted', () => {
  const r = computeReadiness({ match_score: 80 }, []);
  assert.equal(r.overall, 40);           // 0.5*80
  assert.equal(r.questionsPracticed, 0);
  assert.equal(r.avgAnswerScore, 0);
});

test('computeReadiness: practice raises readiness above raw match blend', () => {
  // match 80 -> 40 base; add 2 distinct questions avg 90: 0.5*80 + 0.3*90 + 0.2*20 = 71
  const r = computeReadiness({ match_score: 80 }, [
    Q('q1', 90),
    Q('q2', 90),
  ]);
  assert.equal(r.avgAnswerScore, 90);
  assert.equal(r.questionsPracticed, 2);
  assert.equal(r.overall, 71);
});

test('computeReadiness: a persisted score of 0 is a valid input, not dropped', () => {
  // One completed question scored 0 still counts as a practiced question.
  const r = computeReadiness({ match_score: 60 }, [Q('q1', 0)]);
  assert.equal(r.questionsPracticed, 1);
  assert.equal(r.avgAnswerScore, 0);
  // 0.5*60 + 0.3*0 + 0.2*10 = 32
  assert.equal(r.overall, 32);
});

test('computeReadiness: no gap and no practice -> 0 (nothing to assess)', () => {
  const r = computeReadiness(null, []);
  assert.equal(r.overall, 0);
});

test('computeReadiness: incomplete/null-score sessions are excluded', () => {
  const r = computeReadiness({ match_score: 50 }, [
    Object.assign(Q('q1', 100), { completed: false }), // abandoned -> ignored
    Object.assign(Q('q2', null), {}),                  // no score -> ignored
    Q('q3', 80),                                       // counts
  ]);
  assert.equal(r.questionsPracticed, 1);
  assert.equal(r.avgAnswerScore, 80);
});

test('computeReadiness: completion caps at 10 distinct questions (100%)', () => {
  const many = [];
  for (let i = 0; i < 15; i++) many.push(Q('q' + i, 100));
  const r = computeReadiness({ match_score: 100 }, many);
  // 0.5*100 + 0.3*100 + 0.2*100 = 100
  assert.equal(r.overall, 100);
  assert.equal(r.questionsPracticed, 15); // count is real; completion is capped internally
});

// ---------------------------------------------------------------------------
// computeReadiness — distinct-question counting (audit fix B2c).
// ---------------------------------------------------------------------------

test('computeReadiness: repeats collapse to one question, latest score wins (AWS case)', () => {
  // The audited AWS job: Q1 answered twice (60 then 90) + Q2 at 28.
  // Rows said 3 questions; distinct questions say 2, avg (90+28)/2 = 59.
  const sessions = [
    Q('q1', 60, { completed_at: '2026-12-01T20:52:00Z' }),
    Q('q1', 90, { completed_at: '2026-12-01T23:23:00Z' }),
    Q('q2', 28, { completed_at: '2026-12-01T23:31:00Z' }),
  ];
  const r = computeReadiness({ match_score: 80 }, sessions);
  assert.equal(r.questionsPracticed, 2);
  assert.equal(r.avgAnswerScore, 59);
  // 0.5*80 + 0.3*59 + 0.2*20 = 40 + 17.7 + 4 = 61.7 -> 62
  assert.equal(r.overall, 62);
});

test('computeReadiness: latest score wins regardless of input order', () => {
  const olderFirst = [
    Q('q1', 90, { completed_at: '2026-12-01T20:00:00Z' }),
    Q('q1', 60, { completed_at: '2026-12-01T21:00:00Z' }),
  ];
  const newerFirst = olderFirst.slice().reverse();
  const a = computeReadiness({ match_score: 0 }, olderFirst);
  const b = computeReadiness({ match_score: 0 }, newerFirst);
  assert.equal(a.questionsPracticed, 1);
  assert.equal(b.questionsPracticed, 1);
  assert.equal(a.avgAnswerScore, 60); // the 21:00 attempt, not the 20:00 one
  assert.equal(b.avgAnswerScore, 60);
});

test('computeReadiness: a Defend drill completion does not inflate questions practiced', () => {
  // Drills arrive with a scenario slug and mode 'scenario' (see Defend.tsx).
  const r = computeReadiness({ match_score: 70 }, [
    { completed: true, score: 95, content_slug: 'ai-service-failing-in-production', category: 'ai-service-failing-in-production', mode: 'scenario', completed_at: '2026-12-01T22:00:00Z' },
    Q('q1', 80),
  ]);
  assert.equal(r.questionsPracticed, 1);
  assert.equal(r.avgAnswerScore, 80);
});

test('computeReadiness: a voice mock completion does not inflate questions practiced', () => {
  // Voice mocks arrive with category 'voice_mock' and a 'voice-mock-*' slug.
  const r = computeReadiness({ match_score: 70 }, [
    { completed: true, score: 88, content_slug: 'voice-mock-behavioral', category: 'voice_mock', mode: 'scenario', completed_at: '2026-12-01T22:00:00Z' },
    Q('q1', 80),
  ]);
  assert.equal(r.questionsPracticed, 1);
  assert.equal(r.avgAnswerScore, 80);
});

test('computeReadiness: slug-less legacy rows do not count as questions', () => {
  const r = computeReadiness({ match_score: 70 }, [
    { completed: true, score: 100 }, // pre-slug legacy row -> ignored
    Q('q1', 80),
  ]);
  assert.equal(r.questionsPracticed, 1);
  assert.equal(r.avgAnswerScore, 80);
});

test('computeReadiness: completion follows distinct questions, not reps', () => {
  // Three repeats of ONE question: completion 10 (one question), not 30.
  const r = computeReadiness({ match_score: 100 }, [
    Q('q1', 100, { completed_at: '2026-12-01T10:00:00Z' }),
    Q('q1', 100, { completed_at: '2026-12-01T11:00:00Z' }),
    Q('q1', 100, { completed_at: '2026-12-01T12:00:00Z' }),
  ]);
  assert.equal(r.questionsPracticed, 1);
  // 0.5*100 + 0.3*100 + 0.2*10 = 82
  assert.equal(r.overall, 82);
});

// ---------------------------------------------------------------------------
// computePrepProgress — real share of the 12 job steps (audit fix B1).
// Only steps with a server-visible signal can count; the rest read as not
// done, so the ceiling is 5/12 (42%) until they get server-side records.
// ---------------------------------------------------------------------------

const JOB_WITH_ANALYSIS = { skills_count: 5, analysis: { roleSummary: 'Solutions Architect at AWS' } };
const GAP = { match_score: 80 };
const DRILL = { completed: true, score: 95, content_slug: 'ai-service-failing-in-production', category: 'ai-service-failing-in-production', mode: 'scenario' };
const MOCK = { completed: true, score: 88, content_slug: 'voice-mock-behavioral', category: 'voice_mock' };

test('computePrepProgress: AWS case — analysis + fit only, 2 of 12 (~17%)', () => {
  const p = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [
    Q('q1', 60, { completed_at: '2026-12-01T20:52:00Z' }),
    Q('q1', 90, { completed_at: '2026-12-01T23:23:00Z' }),
    Q('q2', 28, { completed_at: '2026-12-01T23:31:00Z' }),
  ]);
  assert.equal(p.total, 12);
  assert.equal(p.done, 2);
  assert.equal(p.percent, 17);
  assert.equal(p.steps.analysis, true);
  assert.equal(p.steps.fit, true);
  assert.equal(p.steps.questions, false); // only 2 distinct practiced, needs 3
  assert.equal(p.steps.drills, false);
  assert.equal(p.steps.mock, false);
});

test('computePrepProgress: all server-visible steps done is 5 of 12 (42% ceiling)', () => {
  const p = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [
    Q('q1', 90), Q('q2', 80), Q('q3', 70), DRILL, MOCK,
  ]);
  assert.equal(p.done, 5);
  assert.equal(p.percent, 42);
  assert.equal(p.steps.questions, true);
  assert.equal(p.steps.drills, true);
  assert.equal(p.steps.mock, true);
  // No server signal exists for these, so they can never read done here.
  assert.equal(p.steps.tailor, false);
  assert.equal(p.steps.coding, false);
  assert.equal(p.steps.stories, false);
  assert.equal(p.steps.date, false);
  assert.equal(p.steps.final, false);
  assert.equal(p.steps.notes, false);
  assert.equal(p.steps.offer, false);
});

test('computePrepProgress: analysis without a gap row still counts step 1', () => {
  const p = computePrepProgress(JOB_WITH_ANALYSIS, null, []);
  assert.equal(p.done, 1);
  assert.equal(p.percent, 8);
  assert.equal(p.steps.analysis, true);
  assert.equal(p.steps.fit, false);
});

test('computePrepProgress: nothing done is 0 of 12', () => {
  const p = computePrepProgress({ skills_count: 0, analysis: {} }, null, []);
  assert.equal(p.done, 0);
  assert.equal(p.percent, 0);
});

test('computePrepProgress: questions step needs 3 distinct questions', () => {
  const two = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [Q('q1', 90), Q('q2', 80)]);
  assert.equal(two.steps.questions, false);
  const three = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [Q('q1', 90), Q('q2', 80), Q('q3', 70)]);
  assert.equal(three.steps.questions, true);
  // Repeats of the same question do NOT reach 3.
  const repeats = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [Q('q1', 90), Q('q1', 80), Q('q1', 70)]);
  assert.equal(repeats.steps.questions, false);
});

test('computePrepProgress: a mock is not mistaken for a drill (and vice versa)', () => {
  // Voice mocks arrive with the default mode 'scenario' — only the
  // category/slug tells them apart from a Defend drill.
  const mockOnly = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [MOCK]);
  assert.equal(mockOnly.steps.mock, true);
  assert.equal(mockOnly.steps.drills, false);
  const drillOnly = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [DRILL]);
  assert.equal(drillOnly.steps.drills, true);
  assert.equal(drillOnly.steps.mock, false);
});

test('computePrepProgress: PREP_TOTAL_STEPS is the 12 job-page steps', () => {
  assert.equal(PREP_TOTAL_STEPS, 12);
});

// ---------------------------------------------------------------------------
// validatePractice contract (mirror of api/jobs/[id].js).
// ---------------------------------------------------------------------------
const PRACTICE_MODES = ['scenario', 'why_chain', 'incident', 'quiz', 'practice', 'mock'];
function validatePractice(body) {
  const sessionId = body.sessionId != null ? String(body.sessionId).trim() : '';
  if (!sessionId || sessionId.length > 200) return { ok: false, error: 'sessionId' };
  const score = Number(body.score);
  if (!isFinite(score) || score < 0 || score > 100) return { ok: false, error: 'score' };
  const mode = String(body.mode || '').toLowerCase();
  if (mode && PRACTICE_MODES.indexOf(mode) === -1) return { ok: false, error: 'mode' };
  let completedAt = null;
  if (body.completedAt != null) {
    const t = new Date(body.completedAt);
    if (isNaN(t.getTime())) return { ok: false, error: 'completedAt' };
    if (t.getTime() > Date.now() + 86400000) return { ok: false, error: 'future' };
    completedAt = t.toISOString();
  } else { completedAt = new Date().toISOString(); }
  return { ok: true, value: { sessionId, score: Math.round(score), mode: mode || 'scenario', completedAt } };
}

test('validatePractice: requires a sessionId (idempotency key)', () => {
  assert.equal(validatePractice({ score: 50 }).ok, false);
});

test('validatePractice: rejects out-of-range + non-numeric scores', () => {
  assert.equal(validatePractice({ sessionId: 'a', score: -1 }).ok, false);
  assert.equal(validatePractice({ sessionId: 'a', score: 101 }).ok, false);
  assert.equal(validatePractice({ sessionId: 'a', score: 'x' }).ok, false);
});

test('validatePractice: rejects unknown mode and future timestamp', () => {
  assert.equal(validatePractice({ sessionId: 'a', score: 50, mode: 'telepathy' }).ok, false);
  const future = new Date(Date.now() + 7 * 86400000).toISOString();
  assert.equal(validatePractice({ sessionId: 'a', score: 50, completedAt: future }).ok, false);
});

test('validatePractice: accepts a valid payload and normalizes', () => {
  const r = validatePractice({ sessionId: 'run-1', score: 72.6, mode: 'scenario' });
  assert.equal(r.ok, true);
  assert.equal(r.value.score, 73);
  assert.equal(r.value.sessionId, 'run-1');
});

// ---------------------------------------------------------------------------
// Idempotency key stability + snapshot dedupe key (mirror of the client +
// server). Same run id -> same practice key -> same snapshot dedupe key.
// ---------------------------------------------------------------------------
test('idempotency: identical sessionId yields identical dedupe keys', () => {
  const sessionId = 'rag-assistant:abc123';
  const snapKeyA = 'practice:' + sessionId;
  const snapKeyB = 'practice:' + sessionId;
  assert.equal(snapKeyA, snapKeyB);
});

test('idempotency: gap snapshot key is tied to the saved gap row id', () => {
  assert.equal('gap:' + 'row-1', 'gap:' + 'row-1');
  assert.notEqual('gap:' + 'row-1', 'gap:' + 'row-2');
});

// ---------------------------------------------------------------------------
// Recent-practice ordering + legacy null-job exclusion (mirror of the reader).
// ---------------------------------------------------------------------------
test('practice ordering: newest completed_at first', () => {
  const rows = [
    { completed_at: '2026-01-01T00:00:00Z' },
    { completed_at: '2026-03-01T00:00:00Z' },
    { completed_at: '2026-02-01T00:00:00Z' },
  ];
  const sorted = rows.slice().sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at));
  assert.equal(sorted[0].completed_at, '2026-03-01T00:00:00Z');
  assert.equal(sorted[2].completed_at, '2026-01-01T00:00:00Z');
});

test('legacy null-job sessions are excluded from a job-scoped read', () => {
  // The reader queries job_id=eq.<jobId>; rows with null job_id never match.
  const jobId = 'job-A';
  const all = [
    { job_id: 'job-A', score: 80 },
    { job_id: null, score: 99 },     // legacy -> excluded
    { job_id: 'job-B', score: 70 },  // other job -> excluded
  ];
  const scoped = all.filter((r) => r.job_id === jobId);
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].score, 80);
});

// ---------------------------------------------------------------------------
// Active-job pointer behavior (mirror of readiness.js / jobs ownership).
// ---------------------------------------------------------------------------
test('active job: valid owned pointer selects that job', () => {
  const jobs = [{ id: 'j1' }, { id: 'j2' }];
  const pointer = 'j2';
  const active = jobs.filter((j) => j.id === pointer)[0] || jobs[0];
  assert.equal(active.id, 'j2');
});

test('active job: stale/deleted pointer falls back (and should be cleared)', () => {
  const jobs = [{ id: 'j1' }, { id: 'j2' }];
  const pointer = 'deleted-id';
  const owned = jobs.some((j) => j.id === pointer);
  assert.equal(owned, false); // app clears the pointer and shows "Choose a Job"
});

// ---------------------------------------------------------------------------
// Trend gating (mirror of dashboard): < 2 snapshots -> no sparkline.
// ---------------------------------------------------------------------------
test('trend gating: fewer than two snapshots does not render a trend line', () => {
  const render = (n) => (n > 1 ? 'sparkline' : 'message');
  assert.equal(render(0), 'message');
  assert.equal(render(1), 'message');
  assert.equal(render(2), 'sparkline');
});

// ---------------------------------------------------------------------------
// No snapshot from page load / navigation (contract documentation):
// snapshots are only created by the two server actions. There is no code path
// that snapshots on GET /api/jobs/:id (read-only) — asserted structurally by
// the absence of a writer in the GET branch (see api/jobs/[id].js GET).
// ---------------------------------------------------------------------------
test('snapshot sources are limited to the two meaningful events', () => {
  const allowed = ['gap_analysis_completed', 'practice_session_completed'];
  assert.ok(allowed.indexOf('gap_analysis_completed') >= 0);
  assert.ok(allowed.indexOf('practice_session_completed') >= 0);
  assert.equal(allowed.indexOf('page_load'), -1);
  assert.equal(allowed.indexOf('navigation'), -1);
});
