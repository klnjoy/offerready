---
icon: material/table-large
---

# Data Modeling Interview Q&A

*Last reviewed: December 2026*

Grains, dimensions, facts, and the modelling decisions that decide whether
analysts trust the warehouse. Every answer starts by declaring the grain —
most modelling arguments are grain arguments in disguise.

!!! tip "How to use this page"
    Answer out loud before opening each question. Related:
    [SQL Interview Q&A](SQL_Interview_QA.md) ·
    [Data Engineering Interview Q&A](DataEngineering_Interview_QA.md) ·
    [dbt Interview Q&A](dbt_Interview_QA.md).

---

## Core modelling

??? question "What does declaring the grain of a fact table mean, and what breaks when you skip it?"
    The grain is the exact meaning of one row: one row per order line, per
    account per day, per click event. Declaring it before building forces you
    to decide which measures are additive at that level and which dimensions
    can join without multiplying rows. Skip it and you get the classic
    warehouse bugs: joins that fan out and double-count revenue, measures
    summed at the wrong level, and two teams reporting different totals from
    the same table. The test is simple — anyone should be able to finish the
    sentence one row per … and predict what a SUM over the table means.

??? question "How do you model a many-to-many relationship, such as students and courses, for analytics?"
    With a bridge (junction) table between the two dimensions, or by making
    the relationship itself the fact. If the event matters — an enrolment, a
    claim with multiple diagnoses — model one fact row per pairing with its
    own measures and dates, joining to both dimensions. If it is purely an
    attribute grouping, a bridge table with a weighting factor lets measures
    allocate across members without double-counting, and the weights must sum
    to one per fact row. The trap is joining dimensions directly to each other
    in queries, which fans out silently; the model should make the correct
    join the easy join.

??? question "Conformed dimensions — what are they and why do they matter more as the warehouse grows?"
    A conformed dimension is one shared, identically defined dimension table —
    the same customer, product, and date dimensions, with the same keys and
    attributes — used by every fact table that needs it. It is what lets you
    compare sales and support tickets by the same customer segment and get
    numbers that reconcile. Without conformance each team builds its own
    customer table, definitions drift, and cross-domain questions become
    reconciliation projects. The cost is governance: someone owns the shared
    dimension, changes are versioned, and local needs extend rather than fork
    it.

??? question "How do you model slowly changing dimensions beyond Type 2 — when are Types 1, 3, or 6 right?"
    Type 1 overwrites history and fits corrections or attributes nobody
    analyses historically, such as a fixed typo. Type 2 keeps full history
    with effective dates and is the default for attributes that change
    meaningfully, like a customer's segment or a product's category. Type 3
    keeps only current and previous value, enough for before/after comparisons
    but lossy. Type 6 combines them: Type 2 rows plus a current-value column
    updated on every row, so analysts can report both as-was and as-is without
    a self-join. Choose per attribute, not per table, and say which reporting
    question each choice answers.

## Events, snapshots, and change

??? question "Accumulating snapshot versus periodic snapshot versus transaction fact — when does each fit?"
    A transaction fact records each event once — an order placed, a payment
    taken — and suits volume and revenue questions. A periodic snapshot
    records state at regular intervals — account balance per day, inventory
    per week — and suits trend and point-in-time questions where summing
    across time is meaningless. An accumulating snapshot follows one process
    through its milestones — order placed, paid, shipped, delivered — updating
    one row per process, which makes cycle-time and funnel analysis trivial.
    Pick by the question shape, and expect mature warehouses to use all three
    over the same underlying events.

??? question "How do you model event data from a product (clicks, page views) so analysts can actually use it?"
    Land raw events immutably with event name, timestamp, user and session
    keys, and a properties payload, then model curated event tables per event
    type with typed columns for the properties that matter. Keep an identity
    model that stitches anonymous and logged-in IDs, and a session definition
    everyone shares. The modelling work is mostly governance: a tracking plan
    with owned event definitions, schema checks at ingestion so a renamed
    property fails loudly, and deprecation paths when events change. Analysts
    abandon event data when definitions drift silently, not when tables are
    merely wide.

??? question "A source system reuses IDs and deletes rows. How does your model stay correct?"
    Never trust the source key alone: build surrogate keys in the warehouse
    from the natural key plus source system, and keep the natural key as an
    attribute. Land data append-only with load timestamps so deletes and
    updates arrive as new versions you can replay, and use change-data-capture
    or soft-delete flags rather than physical deletes in curated tables.
    Reused IDs then become distinct surrogate rows separated by effective
    dates, and any historical report can be reproduced as of a past load. Add
    reconciliation counts against the source so silent row loss is caught by
    a test, not by Finance.

---

!!! note "Cross-links"
    Related: [SQL Interview Q&A](SQL_Interview_QA.md) ·
    [Data Engineering Interview Q&A](DataEngineering_Interview_QA.md) ·
    [Snowflake Interview Q&A](Snowflake_Interview_QA.md) ·
    [Interview Guide](Interview_Guide_Overview.md)
