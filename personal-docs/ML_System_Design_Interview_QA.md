---
icon: material/sitemap-outline
---

# ML System Design Interview Q&A

*Last reviewed: December 2026*

Designing machine-learning systems under interview pressure: framing the
problem, data and features, training, serving, feedback loops, and monitoring.
A strong answer moves from the product metric to the model and back, and names
the failure mode at each stage.

!!! tip "How to use this page"
    Answer out loud before opening each question. Related:
    [System Design Interview Q&A](System_Design_Interview_QA.md) ·
    [ML / AI Platform Interview Q&A](ML_AI_Platform_Interview_QA.md) ·
    [ML Fundamentals Interview Q&A](ML_Fundamentals_Interview_QA.md).

---

## Framing and data

??? question "How do you structure an ML system design answer in the first five minutes?"
    Clarify the product goal and the metric that matters, then translate it
    into a prediction problem: what is predicted, for whom, at what moment,
    and what action follows. Pin down scale and latency (requests per second,
    freshness, online or batch), the data you can actually get and its labels,
    and the constraints — privacy, fairness, cost, existing platform. Only
    then sketch the pipeline: data, features, training, serving, feedback.
    Interviewers score the framing heavily because a precise problem statement
    makes every later trade-off defensible, while jumping to a model
    architecture usually designs the wrong system well.

??? question "Design a recommendation system for a content feed. Where do candidate generation and ranking split?"
    Split retrieval from ranking. Candidate generation narrows millions of
    items to hundreds using cheap signals — followed accounts, popularity,
    embedding nearest-neighbours, topic affinity — optimised for recall.
    Ranking scores those hundreds with a heavier model using user, item, and
    context features, optimised for the objective you chose, such as meaningful
    engagement rather than raw clicks. Add business rules and diversity
    re-ranking after scoring, log every impression with position so you can
    correct position bias in training, and close the loop with online
    experiments, because offline metrics only proxy the feed people experience.

??? question "How do you choose training labels when the true outcome is delayed or only partly observed?"
    Name the gap between the label you want and the label you have. Delayed
    outcomes (a loan defaulting, a churn next quarter) force a trade-off:
    train on matured cohorts and accept staleness, or use a proxy label that
    arrives sooner and validate its correlation with the real outcome.
    Partly observed outcomes — you only see clicks on items you showed — need
    position-bias correction and some exploration traffic so the model does
    not just reinforce its own past choices. Document label definition,
    maturity window, and known biases in the model card; most production ML
    failures are label failures wearing a modelling costume.

## Serving and feedback

??? question "Batch scoring, online inference, or streaming features — how do you choose for a fraud model?"
    Let latency and feature freshness decide. Fraud decisions happen during a
    transaction, so scoring is online with a strict latency budget; features
    split into precomputed batch aggregates (account history), streaming
    features (transactions in the last ten minutes), and request-time features
    (amount, device). Train-serving skew is the enemy, so compute features
    once in a feature store that serves both training and inference with
    point-in-time correctness. Design the fallback too: if the model or a
    feature times out, the system needs a rules-based decision, not an error,
    and every decision is logged for later labels and disputes.

??? question "How do you monitor an ML system in production, and what alerts actually matter?"
    Monitor four layers. Inputs: feature distributions, missing rates, and
    schema changes, because silent upstream breakage is the top cause of model
    decay. Outputs: prediction distribution and score calibration against
    delayed labels. System: latency, error rate, and cost per prediction.
    Business: the metric the model exists to move, sliced by segment so a
    healthy average cannot hide a broken cohort. Alert on changes that need a
    human — drift beyond a threshold, calibration breaking, a segment
    collapsing — and route the rest to dashboards, because alert fatigue means
    the real incident gets ignored.

??? question "Your model performs well offline but degrades after launch. Walk through the causes you check."
    First suspect the data, not the model: training-serving skew from features
    computed differently online, label leakage that inflated offline scores, or
    a train/test split that ignored time so the model memorised the future.
    Then check feedback loops — the model's own decisions shaping the data it
    now sees — and distribution shift in users, seasonality, or an upstream
    product change. Compare live feature and prediction distributions with
    training, replay logged requests through the training pipeline, and
    segment errors by cohort. Fix the pipeline and evaluation before reaching
    for a bigger model.

??? question "When is a simple model or even rules better than a complex ML system?"
    When data is scarce, labels are noisy, latency or audit requirements are
    strict, or the cost of a wrong automated decision is high. A logistic
    regression or gradient-boosted tree with clean features beats a deep model
    trained on leaky data, and rules win where policy is explicit — sanctions
    screening, eligibility cut-offs, safety blocks. Start with the simplest
    baseline that could work, measure it in production, and add complexity only
    when the measured gain pays for the operational cost: more failure modes,
    harder debugging, and slower iteration. Interviewers reward this ordering
    because it mirrors how reliable systems actually get built.

---

!!! note "Cross-links"
    Related: [System Design Interview Q&A](System_Design_Interview_QA.md) ·
    [ML / AI Platform Interview Q&A](ML_AI_Platform_Interview_QA.md) ·
    [Statistics & Experimentation Interview Q&A](Statistics_Experimentation_Interview_QA.md) ·
    [Interview Guide](Interview_Guide_Overview.md)
