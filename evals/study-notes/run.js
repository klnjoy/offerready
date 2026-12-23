#!/usr/bin/env node
/**
 * Study-notes eval runner: binary code checks over the library notes.
 *
 *   node evals/study-notes/run.js                  # scan content/ markdown notes, report only
 *   node evals/study-notes/run.js --golden         # check the checker against golden.json
 *   node evals/study-notes/run.js --strict         # exit 1 on any critical-check failure
 *   node evals/study-notes/run.js content/GenAI-Topics/chunking/index.md
 *   node evals/study-notes/run.js --report /tmp/report.json
 *
 * Report-only by default: existing notes will have completeness/heading
 * failures, and those counts by taxonomy are the error-analysis backlog —
 * fix the biggest real failure mode first, then consider --strict in CI for
 * the critical checks (invented salary/company claims, broken links,
 * placeholders, unbalanced fences). The golden set always gates: if the
 * checker false-passes a known-bad note or false-fails a known-good pattern,
 * exit code is 1 in every mode.
 *
 * Writes evals/study-notes/last-report.json (or --report <path>) with the
 * eval, taxonomy and golden versions plus the git SHA when available, so
 * reports from different runs are comparable.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const {
  EVAL_VERSION, TAXONOMY_VERSION, TAXONOMY, CHECKS,
  evaluateNote, evaluateGolden, summarize,
} = require('./checks');

const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const goldenOnly = args.includes('--golden');
const reportIdx = args.indexOf('--report');
const reportPath = reportIdx >= 0
  ? path.resolve(args[reportIdx + 1])
  : path.join(__dirname, 'last-report.json');
const targets = args.filter((a, i) => !a.startsWith('--') && i !== reportIdx + 1);

function gitSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
  } catch (_) {
    return null;
  }
}

function collect(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function main() {
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden.json'), 'utf8'));
  const goldenResult = evaluateGolden(golden);
  console.log(
    `golden: ${goldenResult.ok}/${goldenResult.cases} ok ` +
    `(visible ${goldenResult.visible.ok}/${goldenResult.visible.cases}, ` +
    `held-out ${goldenResult.held_out.ok}/${goldenResult.held_out.cases}) ` +
    `[${goldenResult.golden_version}]`,
  );
  for (const row of goldenResult.rows.filter((r) => !r.ok)) {
    console.log(`  GOLDEN FAIL ${row.id}: false-pass [${row.false_pass}] false-fail [${row.false_fail}]`);
  }

  let results = [];
  if (!goldenOnly) {
    const files = targets.length
      ? targets.map((t) => path.resolve(ROOT, t))
      : collect(path.join(ROOT, 'content'), []);
    results = files.map((file) => evaluateNote({
      path: path.relative(ROOT, file).split(path.sep).join('/'),
      text: fs.readFileSync(file, 'utf8'),
      exists: (p) => fs.existsSync(path.join(ROOT, p)),
    }));
    const summary = summarize(results);
    console.log(`\nnotes: ${results.length} scanned, ${results.filter((r) => r.pass).length} pass every check`);
    for (const [taxonomy, counts] of Object.entries(summary.per_taxonomy)) {
      console.log(`  ${taxonomy.padEnd(16)} pass ${counts.pass}  fail ${counts.fail}  — ${TAXONOMY[taxonomy]}`);
    }
    const critical = [];
    for (const r of results) {
      for (const c of r.checks) {
        if (!c.pass && c.critical) critical.push(`${r.path} [${c.id}] ${c.evidence}`);
      }
    }
    console.log(`critical failures: ${critical.length}`);
    for (const line of critical.slice(0, 25)) console.log(`  ${line}`);
    if (critical.length > 25) console.log(`  … and ${critical.length - 25} more (see report)`);
    var reportSummary = summary;
    var criticalFailures = critical;
  }

  const report = {
    at: new Date().toISOString(),
    eval_version: EVAL_VERSION,
    taxonomy_version: TAXONOMY_VERSION,
    golden_version: goldenResult.golden_version,
    git_sha: gitSha(),
    node: process.version,
    mode: goldenOnly ? 'golden' : strict ? 'strict' : 'report',
    checks: CHECKS.map((c) => c.id),
    golden: goldenResult,
    notes_scanned: results.length,
    notes_passing_all: results.filter((r) => r.pass).length,
    summary: typeof reportSummary !== 'undefined' ? reportSummary : null,
    critical_failures: typeof criticalFailures !== 'undefined' ? criticalFailures : [],
    // Failures only: a full pass/fail matrix for every note bloats the report
    // and hides the error analysis. Counts above keep the denominators.
    failures: results.flatMap((r) => r.checks
      .filter((c) => !c.pass)
      .map((c) => ({ path: r.path, check: c.id, taxonomy: c.taxonomy, critical: c.critical, evidence: c.evidence }))),
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 1));
  console.log(`\nreport: ${path.relative(ROOT, reportPath)} [${EVAL_VERSION}, ${TAXONOMY_VERSION}, git ${report.git_sha || 'unknown'}]`);

  if (goldenResult.ok !== goldenResult.cases) process.exitCode = 1;
  if (strict && report.critical_failures.length) process.exitCode = 1;
}

main();
