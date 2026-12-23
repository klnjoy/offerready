# Study-notes evals

Deterministic quality checks for the OfferReady study library (`content/**/*.md`),
following the method in Hamel Husain's
[evals FAQ](https://hamel.dev/blog/posts/evals-faq/): start from an **error
taxonomy** of real failure modes, express each check as a **binary pass/fail**
(no vague 1–5 "quality" score), keep **labelled golden examples** — including
held-out ones — so the checker itself is measured, run **code checks before
any LLM judge**, and **log versions** with every report so runs are comparable.

This is offline tooling only: it reads notes, it never changes content,
branding, or UI.

## Run

```bash
node evals/study-notes/run.js            # scan content/**/*.md, report only
node evals/study-notes/run.js --golden   # check the checker against golden.json
node evals/study-notes/run.js --strict   # exit 1 on any critical failure
node evals/study-notes/run.js content/GenAI-Topics/chunking/index.md
node --test evals/study-notes/checks.test.js
```

Every run writes `evals/study-notes/last-report.json` (or `--report <path>`)
with `eval_version`, `taxonomy_version`, `golden_version`, the git SHA, the
golden result (visible and held-out separately), per-check and per-taxonomy
pass/fail counts, and every failure with evidence. Report-only is the default:
the failure counts by taxonomy are the error-analysis backlog. Fix the biggest
real failure mode first; use `--strict` (critical checks only) as a CI gate
once the backlog is clean.

## Error taxonomy

| Taxonomy | Failure mode | Binary checks |
|----------|--------------|---------------|
| `accuracy` | Wrong, placeholder, or unqualified claims a reader would trust | `no_placeholder`, `no_unqualified_absolute` |
| `invented_facts` | Invented salary figures or company claims presented as real | `no_unlabelled_salary`, `no_unsourced_company_claim` *(critical)* |
| `links` | Broken, placeholder, or insecure links | `no_placeholder` *(critical)*, `external_https`, `internal_resolve` *(critical)*, `anchors_resolve` |
| `headings` | Structure that breaks navigation, anchors, or scanning | `single_h1`, `no_skipped_levels`, `has_sections` |
| `structure` | Malformed markdown that renders broken | `code_fences_balanced` *(critical)*, `tables_wellformed` |
| `completeness` | Thin notes | `min_substance`, `has_example_or_practice`, `last_reviewed_present`, `description_present` |

Full check ids are `<taxonomy>.<check>`; the registry lives in `checks.js`.

## The invented-facts rule

OfferReady never invents salaries, companies, or job details. So a salary
figure or a named-company claim ("Google asks…", "Amazon requires…") **fails**
unless the same paragraph either labels it a sample/example/illustrative case
or links a source. Per-token inference costs are not salary figures and pass.
These are heuristics: a failure means "a human should look and label or source
this", not "this note is proven wrong". Widen the company list or the claim
verbs in `checks.js` when a real failure slips through — and add it to the
golden set first.

## Golden examples

`golden.json` holds labelled notes: `expect_fail` lists checks that must fail,
`expect_pass` lists checks that must pass. A known-bad note passing is a
**false pass**; a known-good pattern failing is a **false fail**; either one
fails the run in every mode. Cases marked `held_out` are reported separately —
do not tune the checker directly against them. When a real note fails in the
wild, add it as a new labelled case (that is the error-analysis loop), fix the
checker or the note, and bump `version` in `golden.json`.

## Versioning

`EVAL_VERSION` and `TAXONOMY_VERSION` in `checks.js`, plus `version` in
`golden.json`, are written into every report. Bump the eval version when check
behaviour changes, the taxonomy version when failure modes are added/renamed,
and the golden version when cases change — otherwise two reports cannot be
compared honestly.

## Not here (on purpose)

No LLM judge, no eval vendor, no generic "quality score", and no accuracy
claim about the library. If a judge is added later for claims code cannot
check (e.g. "is this explanation actually correct?"), it sits on top of these
binary checks, is itself measured against the golden set, and its model/prompt
versions get logged in the same report.
