/**
 * Prep writers in api/ai.js (audit fix B1 follow-up).
 *
 * The gap-analysis save and the question-generation save used to write
 * hardcoded stage flags to the My Jobs card — prepProgress: 25 and
 * prepProgress: 50 — overwriting the computed value on every re-run /
 * regeneration, whatever the user had done. Both writers now route through
 * computePrepProgress() (the real 12-step share), like api/jobs/[id].js.
 *
 * The HTTP handlers need a live OpenAI key + Supabase, so — like the
 * validatePractice mirror tests in practice-readiness.test.js — the wiring
 * is asserted against the handler source, and the values the writers now
 * produce are pinned through the pure function.
 *
 * Node built-in runner (node --test), no external deps.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { computePrepProgress } = require('../_lib/readiness');

const AI_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'ai.js'), 'utf8');

test('ai.js: no hardcoded prepProgress stage flag remains (25 on gap save, 50 on question generation)', () => {
  assert.doesNotMatch(AI_SOURCE, /prepProgress:\s*25\b/, 'gap-analysis save still writes prepProgress: 25');
  assert.doesNotMatch(AI_SOURCE, /prepProgress:\s*50\b/, 'question generation still writes prepProgress: 50');
});

test('ai.js: both writers route through computePrepProgress and write its percent', () => {
  assert.match(AI_SOURCE, /computePrepProgress,\s*saveProgressSnapshot/, 'computePrepProgress is not imported from ./_lib/readiness');
  const calls = AI_SOURCE.match(/computePrepProgress\(/g) || [];
  assert.ok(calls.length >= 2, 'expected computePrepProgress() calls in both the gap and questions writers, found ' + calls.length);
  const writes = AI_SOURCE.match(/prepProgress:\s*prep\.percent/g) || [];
  assert.ok(writes.length >= 2, 'expected every prepProgress write in ai.js to use prep.percent, found ' + writes.length);
});

test('ai.js: no 50-row practice window remains — the gap snapshot reads 500 like api/jobs/[id].js', () => {
  assert.doesNotMatch(AI_SOURCE, /getPracticeSessions\([^)]*,\s*50\s*\)/, 'a 50-row practice read remains; it undercounts distinct questions past 50 sessions');
  assert.match(AI_SOURCE, /getPracticeSessions\(user\.id, jobId, 500\)/, 'expected the 500-row practice window');
});

const JOB_WITH_ANALYSIS = { skills_count: 5, analysis: { roleSummary: 'Solutions Architect at AWS' } };
const GAP = { match_score: 80 };
const Q = (slug, score) => ({ completed: true, score, content_slug: 'question:' + slug });
const DRILL = { completed: true, score: 95, content_slug: 'ai-service-failing-in-production', category: 'ai-service-failing-in-production', mode: 'scenario' };
const MOCK = { completed: true, score: 88, content_slug: 'voice-mock-behavioral', category: 'voice_mock' };

test('gap re-run keeps the computed prep value instead of resetting to 25', () => {
  // User with gap + 3 distinct questions practiced + drill + mock: 5 of 12.
  const p = computePrepProgress(JOB_WITH_ANALYSIS, GAP, [Q('q1', 90), Q('q2', 80), Q('q3', 70), DRILL, MOCK]);
  assert.equal(p.percent, 42);
  assert.notEqual(p.percent, 25);
});

test('question regeneration keeps the computed prep value instead of resetting to 50', () => {
  // User with a gap but no practice yet: 2 of 12 — generating questions
  // adds no step (the questions step counts practiced questions).
  const p = computePrepProgress(JOB_WITH_ANALYSIS, GAP, []);
  assert.equal(p.percent, 17);
  assert.notEqual(p.percent, 50);
});
