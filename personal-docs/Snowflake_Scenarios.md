---
description: "Ten worked Snowflake scenarios with 50 practice prompts: diagnosis, design, SQL, trade-offs and what to measure next, with model answers."
icon: material/snowflake
---

# Snowflake Scenarios — 10 Worked Cases, 50 Practice Prompts

*Last reviewed: December 2026*

*Original practice scenarios. Answer each prompt out loud before opening the
model answer. Product names follow current Snowflake documentation —
[Snowflake CoWork](https://docs.snowflake.com/en/user-guide/snowflake-cortex/snowflake-cowork)
(formerly Snowflake Intelligence) and
[Cortex AI Functions](https://docs.snowflake.com/en/user-guide/snowflake-cortex/aisql)
(formerly AISQL); verify feature availability against docs.snowflake.com.*

This page complements [Snowflake Interview Q&A](Snowflake_Interview_QA.md):
that page teaches the concepts, this page makes you defend decisions under
realistic production pressure. Each scenario has five prompts — diagnosis,
design, SQL, trade-offs, and what you would measure next.

!!! tip "How to practise"
    Read the setup, then answer prompts 1–5 in order without opening them.
    A strong answer names the evidence you would check first, the change you
    would make, and the metric that proves it worked.

---

## Scenario 1 — The dashboard that got 10x slower

**Setup:** A sales dashboard filtered by `event_date` was fast at 200 GB.
The table is now 2 TB, loaded in arrival order from many regions, and the
dashboard times out every morning.

??? question "A Snowflake dashboard filtered by event_date was fast at 200 GB and times out at 2 TB. Where do you look first, and what evidence separates a pruning problem from a warehouse-size problem?"
    Start in `QUERY_HISTORY`, then open the Query Profile in Snowsight.
    `partitions_scanned ≈ partitions_total` means pruning is failing — a
    data-layout problem. Spill to local or remote storage on sort/join/
    aggregate nodes means the warehouse is memory-starved — a sizing problem.
    They need different fixes, so measure before changing anything.

    ```sql
    SELECT query_id, total_elapsed_time, partitions_scanned, partitions_total,
           bytes_spilled_to_local_storage, bytes_spilled_to_remote_storage
    FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY
    WHERE query_text ILIKE '%sales%' AND start_time > DATEADD('day', -1, CURRENT_TIMESTAMP())
    ORDER BY total_elapsed_time DESC LIMIT 20;
    ```

??? question "A 2 TB Snowflake table is filtered by event_date but loaded in arrival order, so queries scan almost everything. What do you change?"
    Micro-partitions prune on min/max metadata, and arrival-order loading
    makes every partition span almost every date, so nothing prunes. Add a
    cluster key on the selective filter column (often `event_date`, sometimes
    truncated to month) so automatic clustering reorganises partitions, or
    fix load order if the pipeline allows it. Verify with
    `SYSTEM$CLUSTERING_INFORMATION` before and after.

    ```sql
    SELECT SYSTEM$CLUSTERING_INFORMATION('sales', '(event_date)');
    ALTER TABLE sales CLUSTER BY (event_date);
    ```

??? question "When would adding a cluster key to a Snowflake table make performance or cost worse instead of better?"
    If the table were small, the key low-cardinality, or writes so frequent
    that reclustering credits exceed read savings. Clustering is a paid
    background service; it earns its keep on large tables with selective
    predicates on the cluster key. Always compare reclustering cost against
    query savings in `ACCOUNT_USAGE`.

??? question "A Snowflake query profile shows a join outputting far more rows than either input. How do you prove the cause and fix it?"
    Compare input vs output rows on the join node: output far above both
    inputs means duplicate keys at the wrong grain. Prove it by counting
    duplicates per key, then deduplicate to the intended grain (for example
    `QUALIFY ROW_NUMBER() OVER (PARTITION BY id ORDER BY updated_at DESC) = 1`)
    before joining, and add a uniqueness test so it cannot regress silently.

??? question "After fixing a slow Snowflake dashboard query, what before-and-after evidence do you report back?"
    Before/after from `QUERY_HISTORY`: elapsed time, partitions scanned vs
    total, spill bytes, and credits per dashboard run. State the ongoing
    cost too — reclustering credits and any warehouse resize — so the team
    sees net effect, not just speed.

---

## Scenario 2 — The bill doubled overnight

**Setup:** Finance reports Snowflake credits doubled this month. No new
product launch. You own the platform and must explain and stop the bleed.

??? question "Snowflake credits doubled this month with no new product launch. How do you attribute the increase in the first hour?"
    Rank credit burn by warehouse and by query over time. The usual suspects:
    a warehouse left running with a high `AUTO_SUSPEND`, multi-cluster
    scaling out under a retry storm, a frequent full-scan report, or a new
    AI-function backfill. Attribute first; guessing wastes the hour.

    ```sql
    SELECT warehouse_name, SUM(credits_used) AS credits
    FROM SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY
    WHERE start_time > DATEADD('day', -30, CURRENT_TIMESTAMP())
    GROUP BY 1 ORDER BY 2 DESC;
    ```

??? question "A Snowflake BI warehouse burns credits at 3 a.m. with no users. Why is it awake, and what is the fix?"
    Something is waking it — a scheduled extract, a BI tool's metadata
    refresh, or a long `AUTO_SUSPEND` keeping it alive after the last query.
    Check `QUERY_HISTORY` for the wake-up queries, set `AUTO_SUSPEND = 60`,
    and separate scheduled jobs onto their own warehouse so they cannot keep
    the BI cluster warm.

    ```sql
    ALTER WAREHOUSE bi_wh SET AUTO_SUSPEND = 60 AUTO_RESUME = TRUE;
    ```

??? question "How do you cap Snowflake spend with resource monitors without killing production workloads?"
    Resource monitors with graduated triggers: notify at 75%, suspend
    non-critical warehouses at quota, notify-only for critical ones so you
    never kill prod silently. Pair monitors with workload isolation —
    separate warehouses per team/workload — so one team's runaway query
    cannot consume everyone's budget or concurrency.

??? question "Snowflake storage cost climbs while table sizes look flat. What is consuming the storage?"
    Time Travel and Fail-safe retain historical micro-partitions; heavy
    update/delete churn multiplies retained versions, and clones hold
    references to shared partitions. Check `TABLE_STORAGE_METRICS` for
    `time_travel_bytes` and `failsafe_bytes`, shorten retention on
    high-churn tables, and use transient tables for staging (no Fail-safe).

??? question "After a Snowflake bill doubles once, what permanent cost guardrails do you leave behind?"
    Warehouse-per-workload with resource monitors and alerts, tight
    auto-suspend defaults, query tagging so cost maps to teams, and a weekly
    top-queries-by-credits review. The goal is that the next doubling is
    caught by an alert on day one, not by Finance at month end.

---

## Scenario 3 — CDC orders arrive late, duplicated, and out of order

**Setup:** Order changes stream from an operational database into a staging
table. Events can repeat, arrive late, or land out of order. Analytics needs
a current-state orders table refreshed every five minutes.

??? question "Order changes stream from an operational database into Snowflake staging; events repeat, arrive late, and land out of order. Design a current-state orders table refreshed every five minutes."
    Land raw changes append-only in staging (never update in place), capture
    changes with a Stream, and run a scheduled Task that MERGEs into the
    current-state table. Keep an archive/snapshot of prior versions for
    audit. Raw-first means any bug in the merge can be replayed from staging.

??? question "How do you make a Snowflake CDC merge idempotent against duplicate and late-arriving events?"
    Deduplicate staging to one row per key per batch, keeping the latest
    event timestamp, and only apply a change if it is newer than the stored
    version. Re-running the same batch then changes nothing — the property
    you need when tasks retry.

    ```sql
    MERGE INTO current.orders tgt
    USING (
      SELECT * FROM staging.order_changes
      QUALIFY ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY event_ts DESC) = 1
    ) src
      ON tgt.order_id = src.order_id
    WHEN MATCHED AND src.event_ts > tgt.event_ts AND src.op = 'DELETE' THEN DELETE
    WHEN MATCHED AND src.event_ts > tgt.event_ts THEN UPDATE SET
      tgt.status = src.status, tgt.amount = src.amount, tgt.event_ts = src.event_ts
    WHEN NOT MATCHED AND src.op <> 'DELETE' THEN INSERT (order_id, status, amount, event_ts)
      VALUES (src.order_id, src.status, src.amount, src.event_ts);
    ```

??? question "For a five-minute current-state orders table fed by CDC in Snowflake, Streams plus Tasks or a Dynamic Table — which, and why?"
    A Dynamic Table is attractive when the current-state logic is a plain
    query: declare the target and `TARGET_LAG`, and Snowflake refreshes
    incrementally. Choose Streams + Tasks when you need imperative control —
    custom delete handling, multi-step DAGs, side effects, or exact
    idempotency rules like the timestamp guard above.

??? question "How does a source UPDATE appear in a standard Snowflake stream, and why does that matter for your merge logic?"
    As a DELETE + INSERT pair flagged with `metadata$isupdate`. If your merge
    treats the DELETE half as a real deletion, rows flicker or vanish.
    Handle the pair explicitly: apply the INSERT half as the new version and
    ignore the paired DELETE, or dedupe by key and timestamp as in 3.2.

??? question "How do you prove to Analytics that a Snowflake CDC pipeline's current-state table is correct?"
    Reconciliation counts: staging distinct keys vs current-state rows,
    checksum/amount totals by day vs source extracts, and a late-event
    report showing how many events arrived after their event time. Publish
    freshness (max `event_ts` applied) so consumers know the lag they are
    reading.

---

## Scenario 4 — Snowpipe ingestion is failing and falling behind

**Setup:** A partner drops CSV files into S3 every minute. Snowpipe loads a
staging table, but row counts are short, some files error, and latency is
growing.

??? question "Snowpipe loads partner CSVs from S3 every minute, but row counts are short and some files error. How do you find which files failed and why?"
    Query the pipe's load history and `COPY_HISTORY` / `LOAD_HISTORY` in
    `ACCOUNT_USAGE`, and use `VALIDATE` on the staged files to see row-level
    errors. Separate file-level failures (bad format, wrong delimiter) from
    row-level rejects (type casts, nulls in required columns).

    ```sql
    SELECT file_name, status, row_count, error_count, first_error_message
    FROM SNOWFLAKE.ACCOUNT_USAGE.COPY_HISTORY
    WHERE table_name = 'STAGING_ORDERS' AND last_load_time > DATEADD('day', -1, CURRENT_TIMESTAMP())
    ORDER BY last_load_time DESC;
    ```

??? question "A partner drops thousands of 40 KB files per hour for Snowpipe to load. Why is that a problem, and what do you change?"
    Snowpipe has per-file overhead; many tiny files cost more and load slower
    than fewer, larger files (roughly 100–250 MB compressed is the usual
    guidance for parallel loading). Ask the partner to batch, or land files
    and compact them before loading. File sizing is an ingestion design
    decision, not an afterthought.

??? question "For minute-by-minute partner CSV files landing in S3, COPY INTO vs Snowpipe vs Snowpipe Streaming — which do you pick and why?"
    `COPY INTO` suits scheduled bulk batches you control. Snowpipe suits
    continuous file arrival with minute-level latency. Snowpipe Streaming
    suits row-level, low-latency ingestion without files. Here, files already
    exist, so Snowpipe is right — fix file size and error handling rather
    than re-platforming.

??? question "How do you load the good rows from error-prone files into Snowflake without losing the bad ones?"
    Load with an error policy that continues on error into staging, capture
    rejects (for example via `VALIDATE` or an error table pattern), and
    alert on reject rate. Never silently skip: quarantined rows with the
    error message let the partner fix the source while good data flows.

    ```sql
    COPY INTO staging.orders
    FROM @partner_stage/orders/
    FILE_FORMAT = (TYPE = CSV FIELD_OPTIONALLY_ENCLOSED_BY = '"' SKIP_HEADER = 1)
    ON_ERROR = 'CONTINUE';
    ```

??? question "What monitoring do you add to a Snowpipe ingestion pipeline so failures are caught in minutes?"
    Pipe status and pending-file count, load-history error rate, and
    freshness of the staging table (max load time) with alerts on lag and
    rejects. Ingestion without a freshness alert is how dashboards quietly
    go stale.

---

## Scenario 5 — JSON events with drifting schema

**Setup:** A product emits JSON clickstream events. New fields appear without
notice, some events nest arrays of items, and analysts want typed columns
for the fields that matter.

??? question "A product emits JSON clickstream events with drifting schema and nested item arrays into Snowflake. How do you land and query this data?"
    Land raw JSON in a `VARIANT` column with load timestamp and source file,
    then build typed views/tables for stable fields. Raw-first preserves
    everything for reprocessing when questions change; typed layers give
    analysts speed and clarity.

    ```sql
    SELECT
      payload:user_id::STRING      AS user_id,
      payload:event_type::STRING   AS event_type,
      payload:ts::TIMESTAMP_NTZ    AS event_ts
    FROM raw.events;
    ```

??? question "How do you explode a nested items array inside Snowflake VARIANT clickstream events into rows?"
    Use `LATERAL FLATTEN` on the array path, keeping the parent event key on
    every output row so items join back to their event.

    ```sql
    SELECT e.payload:event_id::STRING AS event_id,
           item.value:sku::STRING     AS sku,
           item.value:qty::NUMBER     AS qty
    FROM raw.events e,
         LATERAL FLATTEN(input => e.payload:items) item;
    ```

??? question "In a Snowflake JSON event pipeline, a new field appears and an old field changes type. What breaks, and what protects you?"
    Casts in typed views can start failing or silently nulling. Protect with
    `TRY_CAST`-style defensive extraction for unstable fields, schema-drift
    monitoring (new paths appearing in sampled payloads), and contract tests
    on the fields analysts depend on. Raw VARIANT landing means no data is
    lost while you adapt.

??? question "When do you promote fields out of a Snowflake VARIANT column into real typed columns?"
    When a field is queried constantly, filtered on (pruning needs real
    columns with metadata), or joined at scale. Semi-structured access is
    flexible but repeated path extraction on billions of rows costs compute;
    materialise the hot fields, keep the long tail in VARIANT.

??? question "How do you keep Snowflake JSON clickstream storage and querying affordable at high volume?"
    Cluster/partition the raw table by event date so queries prune, avoid
    `SELECT payload` scans in BI tools, aggregate early into typed marts,
    and set retention on raw data deliberately. Volume plus `SELECT *` is
    the classic silent cost driver.

---

## Scenario 6 — Someone deleted production data

**Setup:** A bad deployment ran an `UPDATE` without a `WHERE` clause on the
customers table 40 minutes ago. Support is getting calls. You are on call.

??? question "A bad deployment ran an UPDATE without a WHERE clause on a Snowflake customers table 40 minutes ago. You are on call — what is your first move?"
    Stop further writes to the table if you can, note the exact time of the
    bad statement from `QUERY_HISTORY`, and inspect the pre-incident state
    with Time Travel before changing anything. Diagnosis first: you need the
    statement ID/timestamp to recover precisely.

    ```sql
    SELECT COUNT(*) FROM customers AT (OFFSET => -60 * 45);  -- ~45 minutes ago
    ```

??? question "How do you safely restore a Snowflake table after an UPDATE without a WHERE clause overwrote it?"
    Clone the table as it was before the incident, validate it, then swap —
    an atomic cutover with the damaged table preserved for forensics.

    ```sql
    CREATE TABLE customers_restore CLONE customers
      BEFORE (STATEMENT => '<bad_statement_id>');
    -- validate row counts / spot-check customers
    ALTER TABLE customers SWAP WITH customers_restore;
    ```

??? question "Snowflake Time Travel vs Fail-safe vs zero-copy clone — what is each for?"
    Time Travel is self-serve historical access within the retention window
    (1 day by default, up to 90 on Enterprise). Fail-safe is a 7-day,
    Snowflake-managed disaster-recovery window you cannot query directly.
    Zero-copy clone is an instant metadata copy for testing, blue/green
    changes, and safe cutovers. Treating Time Travel as your only backup is
    a pitfall: retention is finite and account-level mistakes need more.

??? question "A production Snowflake table was dropped rather than updated. How do you recover it?"
    `UNDROP TABLE` restores it within the retention window, including its
    data and grants history as of the drop. Then find who/what dropped it in
    `QUERY_HISTORY` and fix the permission or pipeline that allowed it.

??? question "After an accidental UPDATE overwrote a Snowflake production table, what do you change so it cannot recur?"
    Least-privilege roles (pipelines cannot run unscoped DML on prod),
    safe-deployment patterns (clone → validate → swap), retention set
    deliberately per table criticality, and alerts on large row-count
    changes. Recovery speed matters, but prevention is the real fix.

---

## Scenario 7 — PII across 500 tables, many tenants

**Setup:** A SaaS platform stores customer PII in hundreds of tables. Analysts
need aggregate access, support needs row-level access for their region only,
and a partner needs a live feed of their own data.

??? question "A SaaS platform stores customer PII in hundreds of Snowflake tables. How do you mask it without editing every table?"
    Classify once with tags, then attach tag-based masking policies so
    protection follows the classification as new tables adopt the tag.
    Privileged roles see cleartext; everyone else sees masked values.

    ```sql
    CREATE MASKING POLICY mask_email AS (val STRING) RETURNS STRING ->
      CASE WHEN CURRENT_ROLE() IN ('PII_READER') THEN val
           ELSE REGEXP_REPLACE(val, '.+@', '****@') END;
    ALTER TAG governance.pii SET MASKING POLICY mask_email;
    ```

??? question "How do you enforce region-only row access for a support team in Snowflake?"
    A row access policy on the tenant/region column that checks the current
    role against an entitlement mapping table. Policies evaluate at query
    time, so the same table safely serves every region without copies.

??? question "A partner needs a live feed of only their own data from a multi-tenant Snowflake platform, with no copies. How do you share it?"
    Secure Data Sharing: create a share, grant the secure view (only their
    rows/columns), add their account — or a reader account if they are not
    on Snowflake. They query live micro-partitions; you pay storage, they
    pay compute. No ETL, no stale extracts.

??? question "Describe the RBAC design for a multi-tenant Snowflake platform where analysts need aggregates, support needs regional rows, and a partner needs only their data."
    Privileges go to roles, never users. Functional roles (analyst, support,
    pipeline) inherit access roles per database/schema; future grants keep
    new objects governed automatically; `ACCOUNTADMIN` is break-glass only.
    Ownership is separated from usage so teams cannot grant themselves more.

??? question "How do you audit who saw which PII in Snowflake, and how do you prove it after an incident?"
    `ACCOUNT_USAGE.ACCESS_HISTORY` and `QUERY_HISTORY` show which objects and
    columns each query touched. Combine with masking-policy coverage reports
    (tagged columns without policies) so governance gaps are visible before
    an auditor finds them.

---

## Scenario 8 — 9 a.m. concurrency collapse

**Setup:** Every weekday at 9 a.m., 200 analysts open dashboards and queries
queue for minutes. Overnight ETL on the same warehouse runs fine.

??? question "Every weekday at 9 a.m., 200 analysts open Snowflake dashboards and queries queue for minutes, while overnight ETL runs fine. Scale up or scale out — which problem is this?"
    Queueing under many concurrent queries is a concurrency problem: scale
    **out** with multi-cluster warehouses so extra clusters absorb the peak,
    then scale back. Scaling **up** (bigger warehouse) helps one heavy query
    that spills; it does not add concurrency slots the same way.

    ```sql
    ALTER WAREHOUSE bi_wh SET
      WAREHOUSE_SIZE = 'MEDIUM'
      MIN_CLUSTER_COUNT = 1
      MAX_CLUSTER_COUNT = 6
      SCALING_POLICY = 'STANDARD'
      AUTO_SUSPEND = 60 AUTO_RESUME = TRUE;
    ```

??? question "Why separate ETL and BI onto different Snowflake warehouses, and what does workload isolation buy you?"
    Workload isolation: ETL cannot starve dashboards of concurrency or cache,
    BI peaks cannot delay pipelines, and cost attributes cleanly per
    workload. One giant warehouse for everything is a classic pitfall.

??? question "How does Snowflake result caching help a 9 a.m. dashboard peak, and what defeats the cache?"
    The 24-hour result cache returns identical deterministic queries with
    zero compute if data is unchanged; the warehouse SSD data cache speeds
    repeated scans. Non-deterministic functions like `CURRENT_TIMESTAMP()`
    in dashboard queries defeat result caching — push such logic to the BI
    layer or accept the compute cost knowingly.

??? question "Snowflake multi-cluster STANDARD vs ECONOMY scaling policy — how do you choose?"
    STANDARD adds clusters aggressively to minimise queueing; ECONOMY waits
    longer before adding clusters to save credits, accepting some queueing.
    Choose per workload: executive dashboards STANDARD, ad-hoc exploration
    ECONOMY, and measure queue time vs credits either way.

??? question "After fixing Snowflake 9 a.m. query queueing, what evidence shows the fix worked?"
    Queue time and elapsed time percentiles from `QUERY_HISTORY` for the
    9 a.m. window, cluster count over time, and credits for the peak.
    Success is queueing near zero at a credit cost Finance accepts — not
    just "it feels faster".

---

## Scenario 9 — Migrate a warehouse and keep data open-format

**Setup:** A company is moving from an on-premise warehouse to Snowflake.
Some data must also be readable by Spark for ML. Leadership wants no
big-bang cutover.

??? question "A company is moving from an on-premise warehouse to Snowflake with no big-bang cutover. How do you sequence the migration?"
    Inventory objects and workloads, land raw data first, rebuild transforms
    incrementally domain by domain, dual-run with reconciliation, then cut
    over per domain. Big-bang migrations fail on unknown dependencies;
    strangler-style migration keeps a working system at every step.

??? question "How do you validate data migrated from an on-premise warehouse to Snowflake before trusting it?"
    Row counts, checksums/aggregate totals per table and day, and sampled
    row-level diffs between source and target. Reconciliation is a gate for
    cutover, not a report you read afterwards.

    ```sql
    SELECT COUNT(*) AS rows_, SUM(amount) AS total_amount,
           HASH_AGG(order_id, amount, status) AS fingerprint
    FROM migrated.orders;
    ```

??? question "Where do Apache Iceberg tables fit in a Snowflake platform that Spark must also read for ML?"
    For data both Snowflake and Spark must read: Iceberg tables store Parquet
    plus Iceberg metadata in your cloud storage, readable via an Iceberg REST
    catalog. Pick one writer of record per table to avoid catalog conflicts,
    and accept that some native-table optimisations differ. Native tables
    remain simpler when only Snowflake touches the data.

??? question "How do you cut over a critical table to Snowflake safely during a warehouse migration?"
    Build and validate the new table beside the old, then
    `ALTER TABLE ... SWAP WITH` for an atomic switch, keeping the old table
    for instant rollback. Zero-copy clones make rehearsal cheap: practise
    the whole cutover on a clone first.

??? question "What usually surprises teams after migrating a warehouse to Snowflake?"
    Cost shape changes (per-second compute rewards workload isolation and
    auto-suspend discipline), clustering replaces manual indexing habits,
    and governance (tags, masking, row policies) should be designed in from
    the start rather than retrofitted. Also: result-cache and pruning
    behaviour make some "slow" legacy queries fast and expose others.

---

## Scenario 10 — Add GenAI to support tickets without moving data

**Setup:** Support wants ticket summarisation, sentiment/routing
classification, and a chat assistant over product docs plus ticket metrics.
Data must stay inside the Snowflake governance boundary.

??? question "Support wants ticket summarisation, sentiment and routing classification, and a chat assistant over product docs plus ticket metrics, all inside Snowflake. Which Cortex capability fits each requirement?"
    AI functions (`AI_COMPLETE`, `AI_CLASSIFY`, `AI_SUMMARIZE_AGG`,
    `AI_EXTRACT`) for in-SQL summarisation and classification; Cortex Search
    for retrieval over unstructured docs; Cortex Analyst for natural-language
    questions over structured metrics via a semantic view; Cortex Agents to
    orchestrate Search and Analyst as tools in one assistant.

    ```sql
    SELECT ticket_id,
           AI_CLASSIFY(body, ['billing', 'bug', 'how-to', 'other']) AS category
    FROM support.tickets
    WHERE created_at > DATEADD('day', -1, CURRENT_TIMESTAMP());
    ```

??? question "How do you stop a Snowflake Cortex AI backfill over support tickets from burning the monthly budget?"
    AI functions bill per token in credits, separate from warehouse compute.
    Estimate with `AI_COUNT_TOKENS` on a sample, filter rows before the LLM
    sees them, prefer task-specific functions or smaller models where
    accuracy allows, and attribute spend via the Cortex usage views in
    `ACCOUNT_USAGE` by function, model, and query.

??? question "What keeps a Snowflake Cortex support-ticket assistant inside the data governance boundary?"
    Cortex runs within Snowflake under existing RBAC, masking, and tags, so
    a role that cannot see PII columns cannot get them through an AI
    function either. Still check cross-region inference settings if data
    residency matters, and restrict which roles/models are allowed.

??? question "How do you evaluate a Snowflake Cortex ticket assistant's quality before launch?"
    Build a labelled sample of tickets, measure classification accuracy and
    summary faithfulness against human judgements, and test the assistant on
    real questions with known answers (including "should refuse / don't
    know" cases). Ship behind a pilot group with feedback capture; GenAI
    without an eval set is a demo, not a product.

??? question "Cortex Analyst vs Cortex Search — when does a support assistant need both?"
    Analyst answers structured questions ("how many billing tickets last
    week?") by generating governed SQL from a semantic view. Search answers
    unstructured ones ("what does the runbook say about refunds?") via hybrid
    retrieval. Real support questions mix both, which is why an agent
    orchestrating the two tools beats either alone.

---

## Score yourself

- **40–50 confident answers:** interview-ready; polish the stories with your
  own production examples.
- **25–39:** reread [Snowflake Interview Q&A](Snowflake_Interview_QA.md) for
  the weak scenarios, then retry out loud.
- **Under 25:** start with the Q&A page's study checklist and rapid-fire,
  then return here.

!!! note "Cross-links"
    Concepts: [Snowflake Interview Q&A](Snowflake_Interview_QA.md) ·
    Deep dive: [Technologies → Snowflake](../Technologies/snowflake/index.md) ·
    AI: [Snowflake Cortex](../Snowflake-Cortex/index.md) ·
    [Interview Guide](Interview_Guide_Overview.md)
