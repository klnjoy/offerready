'use strict';
/**
 * Study-notes quality evals — deterministic code checks first.
 *
 * Method (Hamel Husain's evals FAQ, https://hamel.dev/blog/posts/evals-faq/):
 * start from an error taxonomy of real failure modes, express each check as a
 * binary pass/fail (no vague 1-5 "quality" score), keep labelled golden
 * examples — including held-out ones — to catch the checker itself
 * false-passing or false-failing, and log versions with every report so a
 * result can be compared across changes. An LLM judge, if added later, sits
 * on top of these code checks, never instead of them.
 *
 * A binary FAIL means "a human should look", not "this note is wrong": the
 * salary/company checks are heuristics that require a figure or claim to be
 * labelled as a sample/example or carry a source link in the same paragraph.
 */

const EVAL_VERSION = 'study-notes-evals/1.0.0';
const TAXONOMY_VERSION = 'study-notes-taxonomy/1.0.0';

/** Error taxonomy: the failure modes these checks exist to catch. */
const TAXONOMY = {
  accuracy: 'Wrong, placeholder, or unqualified claims a reader would trust.',
  invented_facts: 'Invented salary figures or company claims presented as real.',
  links: 'Broken, placeholder, or insecure links.',
  headings: 'Heading structure that breaks navigation, anchors, or scanning.',
  structure: 'Malformed markdown (fences, tables) that renders broken.',
  completeness: 'Thin notes: no substance, no example/practice, no freshness date.',
};

/** Check registry. `critical` checks fail a --strict run. */
const CHECKS = [
  { id: 'accuracy.no_placeholder', taxonomy: 'accuracy', critical: true },
  { id: 'accuracy.no_unqualified_absolute', taxonomy: 'accuracy', critical: false },
  { id: 'invented_facts.no_unlabelled_salary', taxonomy: 'invented_facts', critical: true },
  { id: 'invented_facts.no_unsourced_company_claim', taxonomy: 'invented_facts', critical: true },
  { id: 'links.no_placeholder', taxonomy: 'links', critical: true },
  { id: 'links.external_https', taxonomy: 'links', critical: false },
  { id: 'links.internal_resolve', taxonomy: 'links', critical: true },
  { id: 'links.anchors_resolve', taxonomy: 'links', critical: false },
  { id: 'headings.single_h1', taxonomy: 'headings', critical: false },
  { id: 'headings.no_skipped_levels', taxonomy: 'headings', critical: false },
  { id: 'headings.has_sections', taxonomy: 'headings', critical: false },
  { id: 'structure.code_fences_balanced', taxonomy: 'structure', critical: true },
  { id: 'structure.tables_wellformed', taxonomy: 'structure', critical: false },
  { id: 'completeness.min_substance', taxonomy: 'completeness', critical: false },
  { id: 'completeness.has_example_or_practice', taxonomy: 'completeness', critical: false },
  { id: 'completeness.last_reviewed_present', taxonomy: 'completeness', critical: false },
  { id: 'completeness.description_present', taxonomy: 'completeness', critical: false },
];

const COMPANIES = [
  'Google', 'Amazon', 'Microsoft', 'Meta', 'Apple', 'Netflix', 'OpenAI',
  'Anthropic', 'Uber', 'Airbnb', 'Stripe', 'Databricks', 'Snowflake',
  'Nvidia', 'Tesla', 'LinkedIn', 'Salesforce', 'Oracle', 'Adobe',
];
const CLAIM_VERBS = /\b(pays?|salar(?:y|ies)|hires?|hiring|requires?|asks?|interviews?|uses?|expects?|offers?)\b/i;
const SAMPLE_LABEL = /\b(sample|example|illustrative|hypothetical|fictional|for instance)\b/i;

function stripCode(text) {
  return text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
}
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  return m ? m[1] : '';
}
function body(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}
function headings(text) {
  const out = [];
  let inFence = false;
  for (const line of body(text).split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) out.push({ level: m[1].length, title: m[2].trim() });
  }
  return out;
}
function slug(title) {
  return title.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
}
function links(text) {
  const out = [];
  const re = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(stripCode(body(text))))) out.push({ label: m[1], target: m[2] });
  return out;
}
function paragraphs(text) {
  return stripCode(body(text)).split(/\n\s*\n/);
}
function snippet(s) {
  return s.replace(/\s+/g, ' ').trim().slice(0, 140);
}

/**
 * Evaluate one note. Pure: no filesystem, no network.
 * @param {{path?: string, text: string, exists?: (resolvedPath: string) => boolean}} note
 *   `exists` receives a repo-relative posix path for internal link targets;
 *   when omitted, internal-link resolution is reported as passing with
 *   evidence "not checked" so unit fixtures stay self-contained.
 * @returns {{path: string, pass: boolean, checks: Array<{id, taxonomy, critical, pass, evidence}>}}
 */
function evaluateNote(note) {
  const text = String(note.text || '');
  const path = note.path || '(inline)';
  const prose = stripCode(body(text));
  const hs = headings(text);
  const ls = links(text);
  const paras = paragraphs(text);
  const results = {};
  const set = (id, pass, evidence) => { results[id] = { pass: !!pass, evidence: evidence || '' }; };

  // accuracy
  const placeholder = prose.match(/\b(TODO|TBD|FIXME|XXX|lorem ipsum|as an AI language model|placeholder text)\b/i);
  set('accuracy.no_placeholder', !placeholder, placeholder ? `found "${placeholder[0]}"` : '');
  const absolute = prose.match(/\b(guarantee[sd]? (?:you|a|an|the|success)|will definitely|100% of (?:companies|interviewers|candidates)|every (?:company|interviewer) (?:asks|requires|expects)|always asked|never asked)\b/i);
  set('accuracy.no_unqualified_absolute', !absolute, absolute ? `unqualified claim: "${snippet(absolute[0])}"` : '');

  // invented facts: salary figures must be labelled sample/example or sourced
  const salaryHits = [];
  for (const p of paras) {
    const re = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?([kKmM])?\b/g;
    let m;
    while ((m = re.exec(p))) {
      const amount = parseFloat(m[1].replace(/,/g, ''));
      const isCompScale = (m[2] && m[2].toLowerCase() === 'k' && amount >= 50) || amount >= 50000;
      const near = p.slice(Math.max(0, m.index - 120), m.index + 120);
      const compContext = /\b(salary|salaries|compensation|annual|per year|\/year|base pay|total comp|tc\b)/i.test(near);
      if (!isCompScale && !compContext) continue; // e.g. "$0.15 per 1M tokens" is a cost, not pay
      if (SAMPLE_LABEL.test(p) || /\]\(https?:\/\//.test(p)) continue;
      salaryHits.push(snippet(p));
    }
  }
  set('invented_facts.no_unlabelled_salary', salaryHits.length === 0,
    salaryHits.length ? `unlabelled/unsourced salary figure: "${salaryHits[0]}"` : '');

  const companyHits = [];
  for (const p of paras) {
    if (SAMPLE_LABEL.test(p) || /\]\(https?:\/\//.test(p)) continue;
    for (const sentence of p.split(/(?<=[.!?])\s+/)) {
      const company = COMPANIES.find((c) => new RegExp(`\\b${c}\\b`).test(sentence));
      if (company && CLAIM_VERBS.test(sentence)) companyHits.push(snippet(sentence));
    }
  }
  set('invented_facts.no_unsourced_company_claim', companyHits.length === 0,
    companyHits.length ? `unsourced company claim: "${companyHits[0]}"` : '');

  // links
  const badLink = ls.find((l) => !l.target || l.target === '#' || /example\.(com|org)|localhost|127\.0\.0\.1/i.test(l.target));
  set('links.no_placeholder', !badLink, badLink ? `placeholder link: (${badLink.target})` : '');
  const httpLink = ls.find((l) => /^http:\/\//i.test(l.target));
  set('links.external_https', !httpLink, httpLink ? `insecure link: ${httpLink.target}` : '');

  const internal = ls.filter((l) => !/^(https?:|mailto:|#)/i.test(l.target));
  if (typeof note.exists === 'function') {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const broken = [];
    for (const l of internal) {
      const clean = decodeURIComponent(l.target.split('#')[0].split('?')[0]);
      if (!clean) continue;
      const parts = (clean.startsWith('/') ? clean.slice(1) : `${dir}/${clean}`).split('/');
      const stack = [];
      for (const part of parts) {
        if (part === '..') stack.pop();
        else if (part && part !== '.') stack.push(part);
      }
      const resolved = stack.join('/');
      const alt = resolved.endsWith('.html') ? `${resolved.slice(0, -5)}.md` : null;
      if (!note.exists(resolved) && !(alt && note.exists(alt))) broken.push(`${l.target} -> ${resolved}`);
    }
    set('links.internal_resolve', broken.length === 0, broken.length ? `broken: ${broken.join('; ')}` : '');
  } else {
    set('links.internal_resolve', true, 'not checked (no exists callback)');
  }

  const slugs = new Set(hs.map((h) => slug(h.title)));
  const badAnchor = ls.find((l) => l.target.startsWith('#') && l.target.length > 1 && !slugs.has(l.target.slice(1).toLowerCase()));
  set('links.anchors_resolve', !badAnchor, badAnchor ? `anchor has no heading: ${badAnchor.target}` : '');

  // headings
  const h1s = hs.filter((h) => h.level === 1);
  set('headings.single_h1', h1s.length === 1, `found ${h1s.length} H1 heading(s)`);
  let skipped = '';
  for (let i = 1; i < hs.length; i++) {
    if (hs[i].level > hs[i - 1].level + 1) { skipped = `"${hs[i - 1].title}" -> "${hs[i].title}"`; break; }
  }
  if (hs.length && hs[0].level !== 1) skipped = skipped || `first heading is H${hs[0].level}: "${hs[0].title}"`;
  set('headings.no_skipped_levels', !skipped, skipped ? `skipped level: ${skipped}` : '');
  set('headings.has_sections', hs.some((h) => h.level === 2), 'no H2 section heading');

  // structure
  const fences = (body(text).match(/^\s*```/gm) || []).length;
  set('structure.code_fences_balanced', fences % 2 === 0, `${fences} code fence(s)`);
  let tableProblem = '';
  const lines = body(text).split('\n');
  for (let i = 0; i + 1 < lines.length && !tableProblem; i++) {
    if (!/^\s*\|.*\|\s*$/.test(lines[i])) continue;
    if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) || !lines[i + 1].includes('-')) continue;
    const cols = (s) => s.trim().replace(/^\||\|$/g, '').split('|').length;
    if (cols(lines[i]) !== cols(lines[i + 1])) tableProblem = `header/separator column mismatch near "${snippet(lines[i])}"`;
    for (let j = i + 2; j < lines.length && /^\s*\|.*\|\s*$/.test(lines[j]); j++) {
      if (cols(lines[j]) !== cols(lines[i])) { tableProblem = `row column mismatch: "${snippet(lines[j])}"`; break; }
    }
  }
  set('structure.tables_wellformed', !tableProblem, tableProblem);

  // completeness
  const words = prose.replace(/[#>*|[\]()]/g, ' ').split(/\s+/).filter(Boolean).length;
  set('completeness.min_substance', words >= 120, `${words} prose words (min 120)`);
  set('completeness.has_example_or_practice',
    /\b(example|practice|exercise|try it|interview question|worked example)\b/i.test(prose),
    'no example/practice material found');
  set('completeness.last_reviewed_present',
    /\b(last reviewed|last updated|reviewed)\s*:?\s*(january|february|march|april|may|june|july|august|september|october|november|december|\d{4})/i.test(text),
    'no "Last reviewed: <month year>" line');
  const fm = frontmatter(text);
  set('completeness.description_present', /^description:\s*\S/m.test(fm), 'no frontmatter description');

  const checks = CHECKS.map((c) => ({ ...c, pass: results[c.id].pass, evidence: results[c.id].evidence }));
  return { path, pass: checks.every((c) => c.pass), checks };
}

/**
 * Run the labelled golden set against the checker itself.
 * A case asserts checks that MUST fail (expect_fail) and checks that MUST
 * pass (expect_pass); anything else is a checker bug: a false pass means a
 * known-bad note slipped through, a false fail means a known-good pattern
 * is being flagged. Held-out cases are reported separately so tuning on the
 * visible set cannot silently overfit.
 */
function evaluateGolden(golden) {
  const rows = (golden.cases || []).map((c) => {
    const existing = new Set(c.existing_paths || []);
    const result = evaluateNote({
      path: c.path || 'content/golden/index.md',
      text: c.note,
      exists: (p) => existing.has(p),
    });
    const byId = Object.fromEntries(result.checks.map((x) => [x.id, x.pass]));
    const falsePass = (c.expect_fail || []).filter((id) => byId[id] !== false);
    const falseFail = (c.expect_pass || []).filter((id) => byId[id] !== true);
    return {
      id: c.id, held_out: !!c.held_out, label: c.label || '',
      ok: falsePass.length === 0 && falseFail.length === 0,
      false_pass: falsePass, false_fail: falseFail,
      failed_checks: result.checks.filter((x) => !x.pass).map((x) => x.id),
    };
  });
  const subset = (heldOut) => {
    const r = rows.filter((x) => x.held_out === heldOut);
    return { cases: r.length, ok: r.filter((x) => x.ok).length };
  };
  return {
    golden_version: golden.version || 'unversioned',
    cases: rows.length,
    ok: rows.filter((x) => x.ok).length,
    visible: subset(false),
    held_out: subset(true),
    rows,
  };
}

/** Aggregate per-check and per-taxonomy pass counts for a report. */
function summarize(results) {
  const perCheck = {};
  const perTaxonomy = {};
  for (const c of CHECKS) perCheck[c.id] = { taxonomy: c.taxonomy, critical: c.critical, pass: 0, fail: 0 };
  for (const t of Object.keys(TAXONOMY)) perTaxonomy[t] = { pass: 0, fail: 0 };
  for (const r of results) {
    for (const c of r.checks) {
      perCheck[c.id][c.pass ? 'pass' : 'fail'] += 1;
      perTaxonomy[c.taxonomy][c.pass ? 'pass' : 'fail'] += 1;
    }
  }
  return { per_check: perCheck, per_taxonomy: perTaxonomy };
}

module.exports = {
  EVAL_VERSION, TAXONOMY_VERSION, TAXONOMY, CHECKS,
  evaluateNote, evaluateGolden, summarize,
};
