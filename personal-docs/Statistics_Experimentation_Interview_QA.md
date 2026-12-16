---
icon: material/chart-bell-curve
---

# Statistics & Experimentation Interview Q&A

*Last reviewed: December 2026*

A/B tests, metrics, and the statistical traps interviewers use to separate
people who ship experiments from people who only read dashboards. Every answer
should name the metric, the unit of randomisation, and what would make you
distrust the result.

!!! tip "How to use this page"
    Answer out loud before opening each question. Related:
    [ML Fundamentals Interview Q&A](ML_Fundamentals_Interview_QA.md) ·
    [Product Manager Interview Q&A](AI_Product_Manager_Interview_QA.md) ·
    [SQL Interview Q&A](SQL_Interview_QA.md).

---

## Designing experiments

??? question "How do you design an A/B test end to end, and what do you write down before it starts?"
    Start from the decision: the hypothesis, the primary metric that decides
    ship or no-ship, and the minimum effect worth detecting. Choose the unit
    of randomisation (usually the user, sometimes the account or session) so
    treatment cannot leak between arms, then size the test from baseline
    variance, power, and significance level to get a runtime you commit to in
    advance. Pre-register guardrail metrics — latency, errors, revenue,
    complaints — and the analysis plan, including segments you will and will
    not look at. Writing it down first is what stops the team from
    metric-shopping after the data arrives.

??? question "What is statistical power, and why do underpowered tests mislead even when they reach significance?"
    Power is the probability a test detects an effect of a given size if it is
    real; it rises with sample size and effect size and falls with variance.
    An underpowered test that happens to cross significance usually does so by
    luck, so the measured effect is inflated — the winner's curse — and the
    next test or the launch shows a much smaller gain. It also produces false
    negatives that kill good ideas. The fix is boring and correct: power the
    test for the smallest effect you would act on, reduce variance with
    pre-period covariates (CUPED) or better metrics, and report confidence
    intervals, not just p-values.

??? question "Your A/B test is significant on day two. Why is stopping early a problem, and what do you do instead?"
    Checking repeatedly and stopping at the first significant peek inflates the
    false-positive rate far above the nominal level, because random noise
    crosses thresholds early and often. Decide the runtime or sample size in
    advance and analyse once, or use sequential methods (alpha-spending or
    always-valid p-values) designed for continuous monitoring. If the business
    needs an early read, report it as directional with wide intervals, check
    guardrails and sample-ratio mismatch, and keep the test running to the
    planned end before making the ship decision.

??? question "What is a sample ratio mismatch, and what does it tell you about your experiment?"
    A sample ratio mismatch is when the observed split between arms differs
    from the designed split more than chance allows — say 48/52 when you
    randomised 50/50 with a million users. It is a data-quality alarm, not a
    result: something in assignment, logging, filtering, or bot removal is
    treating the arms differently, so every metric comparison is suspect.
    Stop, find the cause (a redirect that drops users, an eligibility filter
    applied after assignment, a logging bug on one variant), fix it, and
    restart. Never explain away an SRM and ship on the numbers anyway.

## Reading results

??? question "The treatment wins on clicks but loses on revenue per user. How do you decide?"
    Go back to the pre-registered primary metric: if revenue per user was the
    decision metric, clicks are diagnostic, not decisive. Decompose the
    revenue drop — fewer buyers, smaller baskets, more refunds — and check
    whether the click gain is low-quality traffic the change attracted.
    Segment by new versus returning users only if that split was planned, and
    look at guardrails and longer-term retention before concluding. If the
    trade-off is real, the decision is a product call with numbers attached:
    state the size and uncertainty of both effects and what you would test
    next to keep the clicks without the revenue loss.

??? question "Explain Simpson's paradox with an experiment example, and how you guard against it."
    Simpson's paradox is when a trend holds in every subgroup but reverses in
    the aggregate, usually because the mix differs between arms. Example: a
    new checkout wins conversion on both mobile and desktop, but loses
    overall because the treatment arm happened to get proportionally more
    mobile traffic, which converts lower. Guard by randomising at the right
    unit, checking arm balance on key covariates, and pre-specifying the
    segments that matter. When aggregate and segment results disagree, trust
    the within-segment comparison and find what shifted the mix.

??? question "When you cannot randomise, how do you estimate the effect of a launch honestly?"
    Use the strongest quasi-experiment the setting allows and state its
    assumptions. Difference-in-differences compares the change in a treated
    group with the change in a similar untreated group, assuming parallel
    trends — show the pre-period trends to defend it. Interrupted time series
    fits when everyone launches at once and you model seasonality from history.
    Synthetic controls and matching help when one region or customer launches.
    Whatever you choose, report sensitivity: how big an unmeasured confounder
    would have to be to erase the effect, and avoid causal language the design
    cannot support.

---

!!! note "Cross-links"
    Related: [ML Fundamentals Interview Q&A](ML_Fundamentals_Interview_QA.md) ·
    [Product Manager Interview Q&A](AI_Product_Manager_Interview_QA.md) ·
    [Data Engineering Interview Q&A](DataEngineering_Interview_QA.md) ·
    [Interview Guide](Interview_Guide_Overview.md)
