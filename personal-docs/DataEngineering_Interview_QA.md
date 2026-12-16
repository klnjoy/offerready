---
description: "Data engineering interview Q&A with model answers: pipelines, modeling, warehousing, streaming, quality and platform trade-offs."
icon: material/pipe
---

# Data Engineering Interview Q&A — System Design & Scenarios

*Last reviewed: October 2026*

Senior data-engineering questions focused on **pipeline and system design**:
batch vs streaming, CDC, idempotency, data quality, schema evolution, and
end-to-end architecture. Study at a glance, then open each question for depth.

!!! tip "How to use this page"
    Skim the **60-second talking points** and **rapid-fire** for recall, then
    drill into the design questions. Finish with the **self-quiz**.
    Related: [SQL](SQL_Interview_QA.md) · [Snowflake](Snowflake_Interview_QA.md) ·
    [Databricks](Databricks_Interview_QA.md) · [AWS](AWS_Interview_QA.md).

---

## Study checklist

Can you explain each without notes?

- [ ] ETL vs ELT and why ELT dominates modern warehouses
- [ ] Batch vs streaming vs micro-batch trade-offs
- [ ] CDC approaches (log-based vs query-based)
- [ ] Idempotency and exactly-once vs at-least-once
- [ ] Backfills and reprocessing safely
- [ ] Schema evolution / drift handling
- [ ] Data quality checks and where they go
- [ ] Partitioning and file sizing
- [ ] Orchestration + dependency/retry design
- [ ] Medallion / layered architecture
- [ ] Open table formats (Iceberg, Delta) and catalogs
- [ ] Pipelines that feed RAG and agents (unstructured data)

---

## 60-second talking points

- **"ELT over ETL: load raw, transform in the warehouse."** Cheap storage +
  elastic compute make in-warehouse transforms simpler and reprocessable.
- **"Idempotent by design."** Upserts on keys, atomic swaps, checkpoints — so any
  step can safely re-run.
- **"Ground data quality in tests, not hope."** Freshness, uniqueness,
  referential, volume checks — gated in CI/pipeline.

---

## Core concepts — simple, then the nuance

??? note "ETL vs ELT: explain it simply, then go deep"
    **Simple:** ETL transforms data *before* loading; ELT loads raw first, then
    transforms *inside* the warehouse.

    **The nuance:** ELT wins in cloud warehouses because storage is cheap and compute
    is elastic — you keep raw data (reprocessable), push transforms to SQL (dbt),
    and get lineage/tests for free. ETL still fits when you must transform/mask
    before landing (compliance) or when the target can't transform. Modern default:
    ELT with a layered (bronze/silver/gold) model.

??? note "Idempotency: simple, then deep"
    **Simple:** Running a step twice produces the same result as running it once —
    no duplicates, no double-counting.

    **The nuance:** Achieve it with **upserts/MERGE** keyed on a natural or hash key
    (not blind INSERT), **atomic** writes (write temp → swap), **checkpoints**, and
    **idempotency keys** for external side effects. It's what makes retries and
    backfills safe. Distinguish **at-least-once** (may duplicate → need idempotent
    sink) from **exactly-once** (checkpoint + idempotent sink together).

---

## Pipeline design

=== "CDC → current + history"

    ```text
    source → CDC (log-based) → landing (raw, append)
      → MERGE upsert → CURRENT table (latest per key)
      → archive prior versions → HISTORY table (timestamped)
    query: current for ops, history for audit, view/UNION for full picture
    ```

=== "Data quality gates"

    ```text
    ingest → [freshness check] → transform
      → [unique/not-null/relationship tests] → publish
      → [volume/anomaly check] → BI
    fail closed on critical checks; warn on soft ones; DLQ bad records
    ```

!!! example "Worked scenario: design an Oracle → warehouse near-real-time pipeline"
    **Requirements:** low-latency sync, keep history, survive retries.

    **Design:**
    1. **Extract:** log-based **CDC** (not full-table query) to capture inserts/
       updates/deletes with low source load.
    2. **Land:** raw change events append to a staging table (bronze).
    3. **Merge:** a scheduled job **MERGEs** latest per key into a **current-state**
       table; prior versions archived to a **timestamped history** table (SCD2).
    4. **Idempotent:** keyed upserts + checkpoints so re-runs don't duplicate.
    5. **Quality:** uniqueness/freshness tests gate publish; bad records to a DLQ.
    6. **Serve:** current for operational queries, history for audit, a view for the
       full set. Tag history for compliance.

    **Talking point:** "Log-based CDC + idempotent MERGE + current/history split is
    the reusable backbone — latency and tooling vary, the shape doesn't."

??? question "ETL vs ELT — which and why?"
    **ELT** by default in modern warehouses: land raw, transform in-warehouse (dbt),
    keep reprocessable raw data with lineage and tests. **ETL** when you must
    transform/mask before landing (compliance) or the target can't transform. The
    shift is driven by cheap storage + elastic compute.

??? question "Batch vs streaming vs micro-batch — how do you choose?"
    **Batch**: simplest, highest latency, cheapest — nightly/hourly loads.
    **Streaming**: lowest latency, most complex (state, ordering, exactly-once) —
    real-time needs. **Micro-batch**: small frequent batches, a pragmatic middle
    (e.g. every few minutes). Choose by the **actual latency requirement** — don't
    build streaming for data consumed once a day.

??? question "Log-based vs query-based CDC?"
    **Log-based** reads the DB transaction log — low source load, captures deletes,
    near-real-time; needs log access/tooling. **Query-based** polls with a
    watermark column (`updated_at`) — simpler, but misses hard deletes, adds source
    load, and can miss rows without a reliable timestamp. Prefer log-based for
    fidelity and low impact where available.

??? question "How do you make a pipeline idempotent and retry-safe?"
    Keyed **upsert/MERGE** (not blind insert); **atomic** writes (temp then swap);
    **checkpoint** progress; **idempotency keys** for external side effects; and a
    **DLQ** for poison records. Then retries with backoff and backfills are safe and
    won't duplicate or corrupt.

??? question "How do you run a backfill without breaking prod or double-counting?"
    Backfill into a **separate/partitioned target** or use idempotent upserts so
    re-processing a window overwrites rather than appends. Bound the backfill to
    specific partitions/date ranges, run on an isolated warehouse to avoid
    contention, validate row counts against the source, then swap/merge in. Never
    blind-insert a backfill into a live append-only table.

---

## Quality, schema, scale

??? question "What data-quality checks do you build, and where?"
    **Freshness** (is upstream current?), **uniqueness/not-null** on keys,
    **referential** (FK relationships), **accepted values/ranges**, and **volume/
    anomaly** (row count within expected bounds). Put them at layer boundaries
    (source → staging → marts), run in CI on PRs and in the pipeline; **fail closed**
    on critical checks, warn on soft ones, and DLQ bad records.

??? question "How do you handle schema evolution / drift?"
    Prefer **additive** changes (new nullable columns) and explicit contracts so
    breaking changes fail fast. Handle new columns with `on_schema_change` (dbt) or
    schema-merge (Delta). Version schemas, decouple producers/consumers with a
    contract, and keep raw data so you can reprocess when the schema changes. Alert
    on unexpected drift rather than silently absorbing it.

??? question "How do you decide partitioning and file sizing?"
    Partition on a **low-cardinality, frequently-filtered** column (usually date) —
    enough to prune, not so much you create the small-file problem. Target file/
    partition sizes around **100 MB–1 GB** (columnar). Compact small files
    (OPTIMIZE) and avoid over-partitioning. Align partitioning with the dominant
    query filter and the write cadence.

??? question "Design orchestration for a DAG with retries and dependencies."
    Model tasks as a **DAG** with explicit dependencies (Airflow/Dagster/dbt/Step
    Functions). Each task: **idempotent**, with **retries + backoff**, timeouts,
    and clear success criteria. Trigger on schedule or upstream completion (or data
    availability/sensors). Isolate failures (one branch failing shouldn't corrupt
    others), alert on SLA misses, and make reruns safe.

??? question "Why are open table formats like Apache Iceberg everywhere now, and what are the catches?"
    Iceberg (and Delta, with UniForm/interop) put ACID tables on object storage
    in an open format, so Snowflake, Databricks, Spark, Trino, Flink and cloud
    services such as S3 Tables can share **one copy** of the data instead of
    copying between platforms. Features: snapshot isolation, schema and
    partition evolution, hidden partitioning, time travel. **The catalog is the
    real control point:** an Iceberg REST catalog (Polaris/Snowflake Open Catalog,
    Unity Catalog, AWS Glue, Nessie) decides where table metadata lives and who
    may write. Catches: one writer of record per table (multi-engine writes need
    care), table maintenance (compaction, snapshot expiry, orphan-file cleanup)
    is your job unless managed, governance policies may not follow the data to
    every engine, and engine feature support varies by spec version.

??? question "Design the data pipeline behind an enterprise RAG assistant."
    1. **Ingest** from sources (SharePoint, Confluence, tickets, PDFs) with
       incremental sync and **source ACLs captured** alongside content.
    2. **Parse** with layout-aware extraction (tables, headings, OCR for scans);
       keep document IDs, versions and timestamps.
    3. **Chunk** on structure, attach metadata (source, section, ACL, effective
       date), dedupe near-duplicates.
    4. **Embed and index** into a vector/hybrid index, versioned by embedding
       model so you can re-embed without downtime.
    5. **Handle deletes and updates** (CDC for documents): a removed or
       permission-changed document must leave the index quickly.
    6. **Quality gates:** parse-failure rates, empty chunks, PII scanning, and a
       retrieval eval set re-run after every pipeline change.
    7. **Serve** with permission filtering at query time, so the assistant never
       retrieves what the user couldn't open. Treat it like any other data
       product: freshness SLAs, lineage, owners.

---

## More scenario questions

??? question "How do you design late-arriving and out-of-order event handling in a pipeline?"
    Decide the watermark: how late data can arrive and still update published
    results, and what happens after that — restate, append a correction, or
    drop with an alert. Land raw events append-only with both event time and
    ingestion time, deduplicate on a stable event ID, and make downstream
    models rebuild the affected partitions when late data lands inside the
    window. Publish freshness and completeness alongside the data so consumers
    know whether today is final or provisional. The design fails when lateness
    is handled by hope: every source has a real delay distribution, so measure
    it and set the watermark from evidence.

??? question "What is a data contract, and how do you enforce one between producers and consumers?"
    A data contract is the agreed schema, semantics, freshness, and quality
    guarantees for a dataset, owned by the producing team and versioned like
    an API. Enforce it in the producer's CI: schema checks that fail on
    breaking changes such as dropped or retyped columns, compatibility rules
    for additive changes, and quality tests on keys, nulls, and volumes before
    publish. Consumers register against the contract so breaking changes need
    a new version and a migration window. Without enforcement a contract is a
    wiki page; with it, the 2 a.m. breakage moves to a pull-request comment.

??? question "How do you choose between a warehouse, a lakehouse, and a streaming platform for a new use case?"
    Start from access pattern and latency. SQL analytics with many concurrent
    business users points to a warehouse or lakehouse SQL engine. Large-scale
    ML training, unstructured data, or multi-engine access to open files
    points to a lakehouse on object storage. Sub-minute decisions on events —
    fraud, alerting, live personalisation — justify a streaming platform, with
    its higher operational cost. Most real platforms combine them: stream for
    the hot path, lakehouse for history and training, warehouse semantics for
    serving. Beware choosing streaming for batch-shaped problems; the
    complexity bill arrives monthly.

??? question "A pipeline's cost doubled while data volume grew only 10 percent. Where do you look?"
    Look for work amplification: full-table rescans where incremental loads
    used to run, a join that lost its partition filter, small files forcing
    thousands of tiny tasks, or a model rebuilding history every run. Compare
    bytes scanned, task counts, and runtime per run over time, and attribute
    cost to the exact job and query rather than the platform total. Then fix
    the biggest amplifier first — partition pruning, clustering, incremental
    models, file compaction — and add a cost-per-run alert with a threshold,
    because cost regressions are silent until Finance finds them.

??? question "How do you handle personally identifiable information (PII) across a data platform?"
    Classify columns at ingestion, minimise what you collect, and separate raw
    PII into a restricted zone with tight, audited access. Tokenise or hash
    identifiers for analytics joins, mask or aggregate for broad audiences,
    and enforce purpose-based access through roles rather than per-table
    grants. Retention and deletion must be designed in: know which tables hold
    a person's data so an erasure request is a query, not an archaeology
    project, including backups and derived tables. Prove it with lineage and
    access logs; regulators and customers ask for evidence, not intentions.

??? question "How do you make a pipeline observable enough that on-call trusts its alerts?"
    Instrument the four signals that matter: freshness (how old is the newest
    data), volume (row counts versus expected range), schema (unexpected
    changes), and quality (key tests on the output). Emit them as metrics with
    history, alert on sustained breaches rather than single blips, and attach
    runbooks and lineage to every alert so the responder knows the blast
    radius. Track pipeline SLOs the way services do — for example, core tables
    fresh by 7 a.m. on 99 percent of days — and review misses. Alerts people
    trust are few, specific, and almost always real.

---

## Rapid-fire

| Q | A |
|---|---|
| ETL vs ELT? | transform-before-load vs load-raw-then-transform (ELT default) |
| Idempotent write? | keyed upsert/MERGE + atomic swap |
| At-least-once needs? | an idempotent sink to dedupe |
| Log vs query CDC? | log = low-impact, captures deletes; query = simpler, misses deletes |
| Poison record? | route to DLQ, keep processing |
| Small-file fix? | compact (OPTIMIZE), control write parallelism |
| Freshness check? | is upstream data current enough to publish |
| Backfill safely? | partitioned/idempotent target, validate counts |
| Medallion layers? | bronze (raw) → silver (clean) → gold (marts) |
| Partition on? | low-cardinality frequent filter (usually date) |
| Iceberg's control point? | the catalog (REST catalog decides metadata + writes) |
| RAG pipeline must-have? | ACL-aware indexing + delete propagation |

---

## Pitfalls interviewers probe

- Blind INSERTs → duplicates on retry/backfill.
- Building streaming for data consumed daily (needless complexity).
- Query-based CDC missing hard deletes.
- No data-quality gates → bad data reaches BI.
- Over-partitioning → small-file problem.
- No DLQ/idempotency → fragile, un-rerunnable pipelines.

---

## Self-quiz

1. Design an Oracle → warehouse near-real-time pipeline with history.
2. ETL vs ELT — justify a choice for a given constraint.
3. Batch vs streaming vs micro-batch — pick one and defend it.
4. Make a pipeline idempotent — what concretely do you do?
5. Run a safe backfill without double-counting.
6. What quality checks, and where do they run?
7. Handle a breaking schema change from an upstream team.
8. Choose partitioning + file sizing for a large fact table.
9. Two engines need to write the same Iceberg table. What could go wrong?
10. A document is deleted in SharePoint. How fast does it leave your RAG index, and how do you prove it?

!!! note "Cross-links"
    Related: [SQL](SQL_Interview_QA.md) · [Snowflake](Snowflake_Interview_QA.md) ·
    [Databricks](Databricks_Interview_QA.md) · [AWS](AWS_Interview_QA.md) ·
    [dbt](dbt_Interview_QA.md)
