/**
 * Model answers for generated questions (Fix 6B):
 * - validateQuestions keeps a model_answer when the model returns one,
 *   and a set still validates when it is missing (the app shows its
 *   outline instead).
 * - validateModelAnswers (backfill) matches answers to saved questions by
 *   exact prompt and drops anything that does not match.
 * node --test, no external deps.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const r = require('../_lib/readinessAi.js');

function baseSet(withAnswer) {
  const qs = [];
  const add = (category, n) => {
    for (let i = 0; i < n; i++) {
      const q = {
        category, difficulty: 'medium', area: 'Retrieval and RAG',
        prompt: category + ' question ' + i,
        points: ['Chunking and embeddings', 'Hybrid search'],
      };
      if (withAnswer) q.model_answer = 'Sample answer for ' + category + ' question ' + i + '. It names the real service and the steps, trade-offs and checks.';
      qs.push(q);
    }
  };
  add('technical', 4); add('behavioral', 3); add('system_design', 2); add('leadership', 1);
  return qs;
}

test('validateQuestions keeps a model answer with the question', () => {
  const v = r.validateQuestions({ questions: baseSet(true) });
  assert.ok(v.ok);
  assert.match(v.questions[0].model_answer, /Sample answer for technical question 0/);
  assert.strictEqual(v.questions.length, 10);
});

test('validateQuestions still validates when no model answer is present', () => {
  const v = r.validateQuestions({ questions: baseSet(false) });
  assert.ok(v.ok);
  assert.strictEqual(v.questions[0].model_answer, undefined);
});

test('validateQuestions slices an over-long model answer to 2000 chars', () => {
  const qs = baseSet(true);
  qs[0].model_answer = 'x'.repeat(2500);
  const v = r.validateQuestions({ questions: qs });
  assert.ok(v.ok);
  assert.strictEqual(v.questions[0].model_answer.length, 2000);
});

test('validateQuestions drops a whitespace-only model answer', () => {
  const qs = baseSet(true);
  qs[0].model_answer = '   \n  ';
  const v = r.validateQuestions({ questions: qs });
  assert.ok(v.ok);
  assert.strictEqual(v.questions[0].model_answer, undefined);
});

test('the generation prompt asks for a model answer and forbids inventing history', () => {
  const p = r.QUESTIONS_SYSTEM_PROMPT;
  assert.match(p, /"model_answer": string/);
  assert.match(p, /never invent the candidate's employers/);
  assert.match(p, /3-5 sentences, roughly 120 words/);
});

const SAVED = [
  { category: 'technical', difficulty: 'medium', prompt: 'How would you design retrieval for 10m documents?', signals: ['Chunking'] },
  { category: 'behavioral', difficulty: 'medium', prompt: 'Tell me about a time you led a migration.', signals: ['Scope'] },
];

test('validateModelAnswers matches answers to saved questions by exact prompt', () => {
  const v = r.validateModelAnswers({ answers: [
    { prompt: 'How would you design retrieval for 10m documents?', model_answer: 'Use OpenSearch with chunking and a reranker.' },
    { prompt: 'Tell me about a time you led a migration.', model_answer: 'Situation: the team needed to move off a legacy store.' },
  ] }, SAVED);
  assert.ok(v.ok);
  assert.strictEqual(v.answers.length, 2);
  // Each entry carries the SAVED prompt verbatim, so the caller merges by it.
  assert.strictEqual(v.answers[0].prompt, SAVED[0].prompt);
  assert.strictEqual(v.answers[1].prompt, SAVED[1].prompt);
});

test('validateModelAnswers drops answers for questions that were not saved', () => {
  const v = r.validateModelAnswers({ answers: [
    { prompt: 'How would you design retrieval for 10m documents?', model_answer: 'Use OpenSearch.' },
    { prompt: 'A question nobody asked.', model_answer: 'An answer to nothing.' },
  ] }, SAVED);
  assert.ok(v.ok);
  assert.strictEqual(v.answers.length, 1);
  assert.strictEqual(v.answers[0].prompt, SAVED[0].prompt);
});

test('validateModelAnswers drops empty answers and keeps the first of a duplicate', () => {
  const v = r.validateModelAnswers({ answers: [
    { prompt: 'How would you design retrieval for 10m documents?', model_answer: 'First answer.' },
    { prompt: 'How would you design retrieval for 10m documents?', model_answer: 'Second answer.' },
    { prompt: 'Tell me about a time you led a migration.', model_answer: '   ' },
  ] }, SAVED);
  assert.ok(v.ok);
  assert.strictEqual(v.answers.length, 1);
  assert.strictEqual(v.answers[0].model_answer, 'First answer.');
});

test('validateModelAnswers fails closed when nothing matches', () => {
  assert.strictEqual(r.validateModelAnswers({ answers: [{ prompt: 'Nope.', model_answer: 'x' }] }, SAVED).ok, false);
  assert.strictEqual(r.validateModelAnswers({ answers: [] }, SAVED).ok, false);
  assert.strictEqual(r.validateModelAnswers(null, SAVED).ok, false);
});

test('buildModelAnswersUserMessage lists the exact saved questions with their points', () => {
  const m = r.buildModelAnswersUserMessage({
    jobTitle: 'Solutions Architect', company: 'Amazon Web Services, Inc.',
    jobDescription: 'Design solutions on AWS.',
    questions: SAVED,
  });
  assert.match(m, /How would you design retrieval for 10m documents\?/);
  assert.match(m, /Strong answer covers: Chunking/);
  assert.match(m, /JOB DESCRIPTION:/);
});
