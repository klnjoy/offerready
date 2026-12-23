---
description: "AI evals theory: error analysis, binary checks, golden datasets, held-out sets, LLM-as-judge validation, and CI gates for LLM, RAG and agent systems."
icon: material/clipboard-check-outline
---

# AI Evals — Theory

*Last reviewed: December 2026*

An **eval** is a repeatable test that tells you whether your AI system did
the job you actually care about — on inputs that resemble real use. A model
benchmark (a public leaderboard score) tells you how a model does on someone
else's tasks. A **product eval** tells you how *your* system — model +
prompt + retrieval + tools + code — does on *your* users' tasks. Interviews
probe the second kind: anyone can quote a benchmark; fewer people can say
how they know their own system works.

For the production side — traces, dashboards, alerts — see
[Observability & Eval](../observability/index.md) and
[Tracing in Practice](../tracing/index.md). This page is the theory:
how to design the tests themselves.

<!-- RELATED-MODULE -->

## Start with failures, not metrics

The most common eval mistake is picking a metric first ("we track
helpfulness, 1–5") and then discovering it does not match any real problem.
The reliable order is the reverse:

1. **Look at real outputs.** Read 20–50 actual traces or responses by hand.
   Note every place the system did something you would not ship.
2. **Group the failures.** Cluster your notes into a short taxonomy —
   for example: invented fact, wrong tool chosen, correct answer but
   missing citation, refused a valid request, leaked another user's data.
   Count how often each type appears and how much it hurts.
3. **Turn the important failures into tests.** A failure type that is
   frequent or expensive becomes an eval. A rare, harmless one may just
   stay on a watch list.
4. **Fix, then re-run.** The eval set is your regression suite: after a
   prompt, model or retrieval change, the same tests tell you whether you
   improved, broke something else, or merely moved the problem.

This loop — observe, classify, test, fix — is sometimes called **error
analysis**, and it is where most of the value is. Tooling comes after;
a spreadsheet of labelled examples beats a dashboard nobody trusts.

## Binary checks beat vague scores

Asking a judge (human or model) for a 1–5 "quality" score produces numbers
that drift between reviewers and hide *why* something failed. Prefer
**binary pass/fail checks**, each about one observable behaviour:

| Vague score | Binary checks instead |
| --- | --- |
| "Answer quality: 3/5" | Cites a source? · Source supports the claim? · Numbers match the source? · Refuses when the source is silent? |
| "Agent did well: 4/5" | Picked the right tool? · Arguments valid? · Stayed within budget/steps? · Final state correct? |
| "Summary is good" | Covers all three required points? · Adds nothing not in the input? · Under the length limit? |

Binary checks are easier to agree on, easier to automate, and when one
flips from pass to fail you know exactly what regressed. If leadership
wants one headline number, report the **pass rate per check** and the
overall pass rate — never average away a failing safety check inside a
good-looking mean.

Some checks need no model at all. **Deterministic (code) checks** — valid
JSON, schema match, exact totals, quoted text really present in the
source, forbidden words absent, latency under a limit — are cheap, exact
and should run first. Reserve model judgement for things code cannot
decide, like whether an explanation is actually correct.

## The dataset: golden, dev and held-out

An eval is only as good as its examples.

- **Golden set** — examples with a known-good expected outcome, labelled
  by someone who understands the domain. Small and correct beats large
  and noisy.
- **Dev set** — the examples you look at while iterating. You will
  (consciously or not) tune prompts to pass these.
- **Held-out (test) set** — examples nobody tunes against, used only for
  the verdict. If dev scores climb while held-out scores stall, you are
  overfitting to your own test.

Practical rules:

- **Sample from reality.** Production traces (with consent and redaction),
  support tickets and real user phrasing beat invented examples. Synthetic
  examples are useful for *finding* failure types and covering rare
  corners, but they cannot tell you how *often* a failure happens.
- **Cover the corners deliberately.** Build a small grid — task type ×
  difficulty × known failure type — and make sure each cell has examples,
  including empty inputs, adversarial phrasing and out-of-scope requests.
- **Label the decision, not just the text.** For a screening or triage
  system, record the expected decision. Then report errors by direction:
  a **false accept** and a **false reject** usually have very different
  costs, and one agreement percentage hides both.
- **Refresh the set.** Products and users drift. Retire examples that no
  longer represent real use, add fresh failures from production, and keep
  a frozen slice so scores stay comparable over time.

How many examples? Enough that a change you care about is visible above
noise. A 10-example set is a smoke test, not proof; a few dozen labelled
examples per important failure type is a reasonable working target, and
high-stakes decisions (hiring, money, health) deserve more, plus human
review of the labels themselves.

## LLM-as-judge: validate the judge

Using a model to grade outputs scales review, but an unvalidated judge is
just another unmeasured system. Treat the judge like a classifier:

1. **Give it one job.** One check per judge prompt, with a clear rubric:
   what passes, what fails, and borderline examples of each.
2. **Ask for evidence.** Require the judge to quote the exact span that
   supports its verdict, and verify the quote exists in the output with
   code. A verdict whose evidence cannot be found is discarded, not
   trusted.
3. **Measure agreement with humans.** Label a sample by hand, run the
   judge on the same sample, and compare — including *which direction*
   it disagrees. A judge that is too lenient on the expensive error is
   worse than no judge.
4. **Watch for bias.** Judges can favour longer answers, their own
   model's style, or the first option presented. Randomise order, hide
   authorship, and re-check agreement after any model or prompt change.
5. **Version everything.** Record judge model, prompt version and rubric
   version with every score, so a score from last month can be explained
   — or reproduced — today.

If the judge cannot agree with careful human labels after honest rubric
work, the check is probably not well-defined yet. Split it into smaller
binary checks rather than forcing a score.

## Evals by system type

**RAG.** Split retrieval from generation. Retrieval checks: did the right
passages come back (recall of known-relevant chunks, rank of the first
relevant one)? Generation checks: is every claim supported by the
retrieved text (groundedness), and does the system say "not in the
sources" when retrieval fails? A fluent answer built on the wrong chunk
is a retrieval failure wearing a generation costume. See
[RAG](../rag/index.md) and [Retrieval Tuning](../retrieval-tuning/index.md).

**Agents.** The final answer is not enough; evaluate the **trajectory**:
tool choice, argument correctness, number of steps, recovery from tool
errors, and whether the end state (file written, ticket updated, money
moved) is actually correct. Cap steps and cost in the eval the same way
you cap them in production. See
[Agent Engineering](../agent-engineering/index.md).

**Classification / screening.** Report the confusion matrix, not just
accuracy. With imbalanced classes, 95% accuracy can mean "always says
no". State false-accept and false-reject rates separately and tie the
threshold to the real cost of each error.

**Generation (summaries, drafts, code).** Check required content present,
forbidden content absent, format valid, and — for code — tests actually
pass when executed. Executing beats eyeballing.

## Evals in the delivery pipeline

- **CI (every change):** deterministic checks + a fast golden subset.
  Cheap, exact, blocking.
- **Release gate (prompt/model/retrieval change):** the full dev set plus
  judge-based checks; compare against the previous version's scores, not
  against a magic threshold.
- **Production monitoring:** sample live traffic, run the same checks
  asynchronously, alert on pass-rate drops, and feed new failures back
  into the dataset. This is where evals meet
  [observability](../observability/index.md).
- **Overrides are labels.** When a human overturns the system's decision,
  capture the reason. A stream of reasoned overrides is the cheapest
  high-quality labelling you will ever get — and a rising override rate
  is an eval result in itself.

Guardrails are different from evals: a guardrail *blocks or fixes* a bad
output in the moment; an eval *measures* how often bad outputs happen.
You need both, and the eval tells you whether the guardrail works.

## Worked mini-example

A support assistant answers billing questions from help-centre articles.

1. Error analysis on 40 real chats finds: 6 answers cite an article that
   does not contain the claimed refund window; 3 invent a phone number;
   2 refuse valid questions.
2. Taxonomy → checks: *citation supports claim* (judge + quote verified by
   code), *no phone number unless present in source* (code), *answers
   in-scope questions* (labelled set).
3. Golden set: 60 labelled questions, 15 held out. Baseline pass rates
   recorded per check.
4. Fix: retrieval now returns the refund article; prompt requires quoting
   the window. Dev pass rate rises; held-out confirms it is real.
5. CI runs the code checks on every change; a weekly sample of live chats
   is judged and trended. New failure types go back to step 1.

Notice what is absent: no generic "helpfulness" score, no vendor
dashboard, no claim of accuracy from ten examples.

## Interview questions

??? question "1. How do you know your LLM feature works?"
    Name the failure types you found by reading real outputs, the binary
    checks you built from them, the labelled set (size, source, held-out
    split), current pass rates per check, and what runs in CI vs
    production monitoring. "We tested it and it looked good" is the
    answer this question is designed to catch.

??? question "2. Why binary checks instead of a 1–5 quality score?"
    Binary checks are observable, reviewers agree on them, regressions
    point at a specific behaviour, and pass rates are comparable over
    time. A 1–5 score mixes several behaviours, drifts between judges,
    and hides which part broke.

??? question "3. How do you validate an LLM-as-judge?"
    Label a sample by hand, measure agreement and disagreement direction,
    require quoted evidence verified in code, test for length/order/self
    bias, and re-validate after any judge model or prompt change.
    Version the judge with every score.

??? question "4. Dev set vs held-out set — why both?"
    You tune against the dev set, so its scores inflate. The held-out set
    is never tuned against and gives the honest verdict. Divergence
    between the two is the signature of overfitting to your own tests.

??? question "5. Your eval pass rate is 100%. Good news?"
    Probably the set is too easy or stale. A useful eval set keeps
    finding failures; add harder and fresher examples from production,
    especially recent overrides and complaints.

??? question "6. How do you evaluate a RAG system?"
    Separately: retrieval (right passages back? rank?) and generation
    (claims grounded in retrieved text? honest refusal when sources are
    silent?). End-to-end scores alone cannot tell you which half failed.

??? question "7. How do you evaluate an agent?"
    Trajectory plus end state: tool choice, argument validity, steps and
    cost within caps, recovery from tool errors, and the final state
    actually correct — not just a plausible final message.

??? question "8. Accuracy is 95% — ship it?"
    Ask for the confusion matrix and class balance. Report false-accept
    and false-reject rates separately and set the threshold from the
    cost of each error, especially in hiring, money or health flows.

??? question "9. Synthetic data for evals: yes or no?"
    Yes for discovering failure types and covering rare corners; no for
    measuring how often failures occur or for final accuracy claims.
    Prevalence and verdicts need real, labelled examples.

??? question "10. Evals vs guardrails vs observability?"
    Observability shows what happened (traces). Evals measure how often
    it was right. Guardrails block or repair bad outputs live. The eval
    is how you prove the other two are working.
