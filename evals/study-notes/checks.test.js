'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  EVAL_VERSION, TAXONOMY_VERSION, TAXONOMY, CHECKS,
  evaluateNote, evaluateGolden, summarize,
} = require('./checks');

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden.json'), 'utf8'));
const byId = (result) => Object.fromEntries(result.checks.map((c) => [c.id, c]));

test('versions are logged and taxonomy covers every check', () => {
  assert.match(EVAL_VERSION, /^study-notes-evals\//);
  assert.match(TAXONOMY_VERSION, /^study-notes-taxonomy\//);
  for (const check of CHECKS) assert.ok(TAXONOMY[check.taxonomy], check.id);
  assert.equal(new Set(CHECKS.map((c) => c.id)).size, CHECKS.length, 'check ids are unique');
});

test('golden set: checker neither false-passes nor false-fails, incl. held-out', () => {
  const result = evaluateGolden(golden);
  assert.equal(result.golden_version, golden.version);
  assert.ok(result.held_out.cases >= 3, 'held-out cases exist');
  assert.deepEqual(
    result.rows.filter((r) => !r.ok),
    [],
    'every labelled golden case must match its expect_fail/expect_pass',
  );
  assert.equal(result.ok, result.cases);
});

test('known-good golden note passes every binary check', () => {
  const good = golden.cases.find((c) => c.id === 'good-note');
  const result = evaluateNote({
    path: good.path,
    text: good.note,
    exists: (p) => good.existing_paths.includes(p),
  });
  assert.deepEqual(result.checks.filter((c) => !c.pass), []);
  assert.equal(result.pass, true);
});

test('salary heuristic: figures need a sample label or a source, costs do not', () => {
  const check = (text) => byId(evaluateNote({ text }))['invented_facts.no_unlabelled_salary'].pass;
  assert.equal(check('# T\n\n## S\n\nThe role pays $210K a year.\n'), false);
  assert.equal(check('# T\n\n## S\n\nSample: the role might pay $210K a year.\n'), true);
  assert.equal(check('# T\n\n## S\n\nMedian pay is $210K ([source](https://example.gov/data)).\n'), true);
  assert.equal(check('# T\n\n## S\n\nInference costs $0.40 per million tokens.\n'), true);
});

test('company heuristic: unsourced named-company claims fail, sourced pass', () => {
  const check = (text) => byId(evaluateNote({ text }))['invented_facts.no_unsourced_company_claim'].pass;
  assert.equal(check('# T\n\n## S\n\nAmazon requires a bar raiser in every loop.\n'), false);
  assert.equal(check('# T\n\n## S\n\nExample: a fictional loop at Amazon requires a bar raiser.\n'), true);
  assert.equal(check('# T\n\n## S\n\nRetrieval quality decides the answer quality.\n'), true);
});

test('headings and links are binary with evidence', () => {
  const result = evaluateNote({
    path: 'content/a/index.md',
    text: '# One\n\n# Two\n\n### Skipped\n\n[broken](../missing/index.md) [dead](#nope)\n',
    exists: () => false,
  });
  const checks = byId(result);
  assert.equal(checks['headings.single_h1'].pass, false);
  assert.match(checks['headings.single_h1'].evidence, /2 H1/);
  assert.equal(checks['headings.no_skipped_levels'].pass, false);
  assert.equal(checks['links.internal_resolve'].pass, false);
  assert.match(checks['links.internal_resolve'].evidence, /content\/missing\/index\.md/);
  assert.equal(checks['links.anchors_resolve'].pass, false);
  assert.equal(result.pass, false);
});

test('internal .html links resolve to the .md source (mkdocs swap)', () => {
  const result = evaluateNote({
    path: 'content/a/index.md',
    text: '# T\n\n## S\n\n[next](../b/index.html)\n',
    exists: (p) => p === 'content/b/index.md',
  });
  assert.equal(byId(result)['links.internal_resolve'].pass, true);
});

test('summarize aggregates per check and per taxonomy', () => {
  const results = [
    evaluateNote({ text: '# T\n\n## S\n\nTODO\n' }),
    evaluateNote({ text: '# T\n\n## S\n\nClean text.\n' }),
  ];
  const summary = summarize(results);
  assert.equal(summary.per_check['accuracy.no_placeholder'].fail, 1);
  assert.equal(summary.per_check['accuracy.no_placeholder'].pass, 1);
  assert.ok(summary.per_taxonomy.accuracy.fail >= 1);
});
