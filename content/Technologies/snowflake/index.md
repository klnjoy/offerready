---
description: "Snowflake deep dive for interviews: warehousing, SQL, Cortex AI, performance, cost control and governance, with scenario questions."
icon: material/snowflake
---

# Snowflake

*Last reviewed: October 2026*

*Sources: Snowflake's official documentation (docs.snowflake.com); verify against it before an interview. Content was rephrased for compliance with licensing restrictions.*

!!! info "What's changed recently"
    - **Cortex grew into an agent platform.** Cortex Agents orchestrate Cortex
      Analyst, Cortex Search, code execution, custom tools, and MCP connectors.
      End users reach them in **Snowflake CoWork** (renamed from Snowflake
      Intelligence in June 2026). See the [Snowflake Cortex section](../../Snowflake-Cortex/index.md).
    - **The SQL AI surface is now "Cortex AI Functions"** (`AI_COMPLETE`,
      `AI_CLASSIFY`, `AI_FILTER`, `AI_AGG`, `AI_EXTRACT`, `AI_PARSE_DOCUMENT`,
      `AI_TRANSCRIBE`, `AI_REDACT`, and more). The older `SNOWFLAKE.CORTEX.*`
      functions still work.
    - **Document AI was decommissioned on March 16, 2026.** Use `AI_EXTRACT`
      instead. **Snowflake Copilot is being replaced by Snowflake CoCo** (formerly
      Cortex Code, renamed June 2026), the AI coding assistant in Snowsight.
    - **A Snowflake-managed MCP server** (GA November 2025) exposes Cortex
      Analyst, Search, and agents to external MCP clients.

Snowflake is a cloud data platform with a **multi-cluster, shared-data**
architecture that separates storage, compute, and cloud services so each scales
independently. This page covers the architecture, SQL patterns, the newer
**Cortex AI** features, performance/cost tuning, governance, and interview prep.

## Architecture at a glance

```mermaid
flowchart TB
    subgraph CS[Cloud Services Layer]
        A[Authentication & Access] 
        M[Metadata & Optimizer]
        T[Transactions & Security]
    end
    subgraph CW[Compute - Virtual Warehouses]
        W1[Warehouse XS]
        W2[Warehouse L multi-cluster]
        W3[Warehouse for ML/Cortex]
    end
    subgraph ST[Centralized Storage]
        D[(Micro-partitions / columnar)]
    end
    CS --> CW
    CW --> ST
```

Three independent layers:

| Layer | What it does | Why it matters |
|-------|--------------|----------------|
| **Cloud Services** | Auth, metadata, query optimization, security | The "brain"; you don't size it |
| **Compute (Virtual Warehouses)** | Run queries; T-shirt sized (XS→6XL); multi-cluster for concurrency | Scale up for big queries, out for concurrency; per-second billing |
| **Storage** | Columnar micro-partitions in cloud object storage | Compressed, immutable, auto-managed; enables Time Travel & cloning |

Key differentiators: **separation of storage & compute**, **zero-copy cloning**,
**Time Travel** (query/restore past data), **data sharing** (no copies), and
**automatic micro-partition pruning**.

## Core SQL patterns

=== "Window functions"

    ```sql
    -- Rank employees by salary within each department
    SELECT
        first_name, last_name, department, salary,
        RANK()       OVER (PARTITION BY department ORDER BY salary DESC) AS rnk,
        AVG(salary)  OVER (PARTITION BY department)                     AS dept_avg
    FROM employees;
    ```

=== "CTE + aggregation"

    ```sql
    WITH dept_max AS (
        SELECT department, MAX(salary) AS max_salary
        FROM employees
        GROUP BY department
    )
    SELECT department, max_salary
    FROM dept_max
    WHERE max_salary > 70000;
    ```

=== "MERGE (upsert)"

    ```sql
    MERGE INTO current_state tgt
    USING staged_changes src
      ON tgt.key = src.key
    WHEN MATCHED AND src.op = 'D' THEN DELETE
    WHEN MATCHED THEN UPDATE SET tgt.val = src.val, tgt.updated = src.ts
    WHEN NOT MATCHED THEN INSERT (key, val, updated) VALUES (src.key, src.val, src.ts);
    ```

## Pattern: Snapshot + Current-State tables (CDC/Merge)

A production pattern for keeping a fast "current" table while retaining full
history — splitting a large table into a **Current State** table (recent data)
and a **Snapshot/History** table (older versions with timestamps).

```mermaid
flowchart LR
    SRC[Source system] -->|batch load| STG[Staging]
    STG -->|CDC detect changes| MRG{MERGE}
    MRG -->|upsert latest| CUR[(Current State Table)]
    MRG -->|archive prior versions| SNAP[(Snapshot / History Table)]
    CUR --> RPT[Operational reporting]
    SNAP --> AUD[Compliance / audit]
    CUR -. UNION/VIEW .-> FULL[Full dataset when needed]
    SNAP -. UNION/VIEW .-> FULL
```

- **Load → Merge → Insert:** batch-load into staging, detect changes via CDC,
  `MERGE` the latest into the Current State table, and move prior versions into
  the Snapshot table at weekly/monthly intervals.
- **Current State** = latest version per key for operational efficiency.
- **Snapshot** = full historical records with timestamps for reporting/compliance.
- Combine with `UNION`/`JOIN`/`VIEW` when a complete dataset is needed.
- Apply **object tags** for governance (e.g. `Confidentiality`, compliance flags)
  directly on the history table so classification travels with the data.

!!! note "From real work"
    This mirrors a metering/measurement history design (e.g. a `*_MSRMT_HIST`
    table tagged for confidentiality and regulatory compliance) — snapshot tables
    keep audit history while the current-state table stays lean for downstream
    processing.

## Cortex — AI built into Snowflake

Snowflake **Cortex** brings LLMs and ML to your data, governed by the same RBAC —
no data movement required.

```mermaid
flowchart TB
    DATA[(Your Snowflake data)] --> CORTEX
    subgraph CORTEX[Snowflake Cortex]
      LLM[Cortex AI Functions]
      SEARCH[Cortex Search - RAG retrieval]
      ANALYST[Cortex Analyst - text to SQL]
      AISQL[AI_EXTRACT / AI_PARSE_DOCUMENT]
      AGENTS[Cortex Agents]
      CODE[Snowflake CoCo]
    end
    CORTEX --> APPS[CoWork / Streamlit apps / BI / your app via REST or MCP]
```

| Feature | What it does | Example |
|---------|--------------|---------|
| **Cortex AI Functions** | Call LLMs in SQL: complete, classify, filter, aggregate, summarize, translate, sentiment, redact | `SELECT AI_CLASSIFY(review, ['praise','complaint']) FROM feedback;` |
| **Cortex Search** | Managed hybrid (vector + keyword) retrieval — the RAG engine | Powers semantic search & grounding for chatbots |
| **Cortex Analyst** | Natural-language → SQL over a semantic model | "What were Q3 sales by region?" returns governed SQL |
| **`AI_EXTRACT` / `AI_PARSE_DOCUMENT`** | Extract structured fields or layout-aware text from PDFs/images (replaces Document AI) | Pull totals/dates from invoices into tables |
| **Cortex Agents** | Managed agents that combine Analyst, Search, code, and custom/MCP tools | "Why did churn rise in EMEA, and what do contracts say?" |
| **Snowflake CoCo** | AI coding assistant in Snowsight, formerly Cortex Code (replacing Snowflake Copilot) | "Write a query for top 10 customers by revenue" |

```sql
-- LLM functions run right in SQL, on governed data
SELECT
    id,
    AI_SENTIMENT(comment)                                      AS sentiment,
    SNOWFLAKE.CORTEX.SUMMARIZE(comment)                        AS summary,  -- legacy name, still works
    AI_COMPLETE('claude-sonnet-4-5',                           -- model availability varies by region
        'Classify this ticket: ' || comment)                  AS category
FROM support_tickets;
```

Why it matters for a Solutions Architect: you can add **GenAI capabilities
without moving data out of the governance boundary** — RBAC, masking policies,
and tags still apply, which is exactly the security/compliance story enterprises
need.

### CoCo vs CoWork — two different agents, one governed foundation

Snowflake split its AI agents by user: **CoCo builds, CoWork analyzes**.
CoCo is the new name for Cortex Code — same product, renamed at Summit 2026.
Both run on governed Snowflake data, under the same RBAC and policies.

| | **Snowflake CoCo** | **Snowflake CoWork** |
|---|---|---|
| **What it is** | AI coding agent for development and operational work in Snowflake | Personal work agent — a natural-language experience for asking complex questions, analyzing governed enterprise data, and completing business-oriented work |
| **Best for** | Data engineers, analysts, developers, and admins building or operating on Snowflake | Business users and knowledge workers who need insights, analysis, reports, and action without building the underlying code |
| **Where it works** | Snowsight / Workspaces, Desktop, CLI | Snowflake CoWork UI, Cortex Agents API |
| **In practice** | Authors SQL, explores data assets, builds pipelines and apps, works with project files, handles admin and operational tasks, uses diff / code-aware workflows | Asks business questions, analyzes structured and unstructured data, generates charts and reports, explores dashboards, uses role-aware agents and profiles |
| **Automation & context** | Plans and executes multi-step work, uses Snowflake context and tools, supports repeatable automations | Supports recurring analysis through automations, role-aware routing through profiles, and context that personalizes work |
| **Typical use cases** | Build or refactor SQL; create data pipelines; develop Streamlit / apps; data migration and modernization; troubleshoot Snowflake workloads | Sales performance analysis; finance and operations reporting; document-aware research; recurring management reports; decision support |
| **Common misconception** | Not just a SQL assistant — built for builder workflows and multi-step execution | Not a coding IDE — optimized for governed business analysis, recommendations, and knowledge-worker workflows |

**Shared foundations:** governed Snowflake data, RBAC & policies, Cortex Agents
ecosystem, semantic context, Skills / MCP connectors, auditability.

**In short: CoCo helps teams build and operate; CoWork helps teams analyze,
decide, and act.**

## Performance & cost tuning

- **Right-size warehouses**: scale **up** for heavy single queries, **out**
  (multi-cluster) for concurrency. Set `AUTO_SUSPEND` low and `AUTO_RESUME` on.
- **Pruning**: cluster keys / natural load order so micro-partition pruning skips
  data. Check `SYSTEM$CLUSTERING_INFORMATION`.
- **Result cache**: identical queries return instantly for 24h with no compute
  (the window resets on reuse, up to 31 days).
- **Avoid** `SELECT *`, exploding joins, and tiny frequent warehouses; use
  `QUERY_HISTORY` and the Query Profile to find spillage and scan bottlenecks.
- **Separate warehouses** per workload (ETL vs BI vs ML) so they don't contend.

## Governance & security

- **RBAC** with role hierarchies; grant to roles, not users.
- **Dynamic Data Masking** and **Row Access Policies** for column/row security.
- **Object Tags** for classification (confidentiality, compliance) + **tag-based
  masking**.
- **Data lineage & Access History** for audit; **GDPR/CCPA** support via masking
  and retention.

## Loading data

Snowflake supports batch and continuous ingestion:

| Method | Use for |
|--------|---------|
| **`COPY INTO`** from a **stage** | Bulk batch loads from S3/Azure/GCS or internal stage |
| **Snowpipe** | Continuous, near-real-time file ingestion (auto-triggered) |
| **Snowpipe Streaming** | Low-latency row-level streaming |
| **External tables** | Query files in cloud storage without loading |
| **Connectors** (Kafka, Spark, drivers) | Stream/ETL from apps |

```sql
-- Stage -> table batch load
CREATE OR REPLACE STAGE my_stage
  URL='s3://bucket/path/' STORAGE_INTEGRATION = my_int
  FILE_FORMAT = (TYPE = CSV SKIP_HEADER = 1);

COPY INTO raw.events
  FROM @my_stage
  ON_ERROR = 'CONTINUE';
```

## Time Travel & cloning

- **Time Travel** — query or restore data as of a past time (default 1 day, up to
  90 on Enterprise): `SELECT * FROM t AT (OFFSET => -3600);` or `UNDROP TABLE t;`.
- **Fail-safe** — 7-day non-configurable recovery after Time Travel (disaster only).
- **Zero-copy clone** — instant metadata copy that shares micro-partitions until
  changed: `CREATE TABLE dev_t CLONE prod_t;`. Great for dev/test and backups.

## Streams & Tasks (CDC + scheduling)

The native way to build the CDC/Merge pipeline described above:

- **Stream** — tracks row-level changes (inserts/updates/deletes) on a table (a
  change-data-capture "bookmark").
- **Task** — scheduled SQL (or a DAG of tasks) that can run when a stream has data.

```sql
CREATE OR REPLACE STREAM s_orders ON TABLE staging.orders;

CREATE OR REPLACE TASK t_merge_orders
  WAREHOUSE = etl_wh
  SCHEDULE = '5 MINUTE'
  WHEN SYSTEM$STREAM_HAS_DATA('s_orders')
AS
  MERGE INTO current.orders tgt
  USING s_orders src ON tgt.id = src.id
  WHEN MATCHED THEN UPDATE SET tgt.val = src.val
  WHEN NOT MATCHED THEN INSERT (id, val) VALUES (src.id, src.val);
```

## Data sharing & Marketplace

- **Secure Data Sharing** — share live data with other Snowflake accounts with
  **no copying** (consumers query your micro-partitions, you pay only storage).
- **Marketplace** — publish/consume datasets and native apps.
- **Reader accounts** — share with non-Snowflake customers.

## Key objects reference

| Object | Purpose |
|--------|---------|
| **Database → Schema → Table/View** | Standard containment hierarchy |
| **Virtual Warehouse** | Compute cluster (sizing/scaling) |
| **Stage** | Pointer to files for load/unload |
| **Storage Integration** | Secure cloud-storage credential object |
| **Stream / Task** | CDC tracking / scheduled execution |
| **Materialized View** | Precomputed, auto-maintained results |
| **Dynamic Table** | Declarative, auto-refreshing transformation |
| **Masking / Row Access Policy** | Column/row security |
| **Tag** | Classification metadata (governance) |

## Interview questions

??? question "Explain Snowflake's architecture and why storage/compute separation matters."
    Three layers — cloud services (metadata/optimizer/security), compute (virtual
    warehouses), and centralized storage. Separating storage and compute means you
    can scale them independently, run many warehouses on the same data with no
    contention, pay per-second for compute only when used, and clone data with
    zero copy.

??? question "How do you handle slowly changing / historical data at scale?"
    Snapshot + Current-State pattern: CDC into staging, `MERGE` latest into a lean
    current-state table, archive prior versions into a timestamped snapshot/history
    table on an interval. Query current for operations, snapshot for audit, and
    `UNION`/views for the full picture.

??? question "What is zero-copy cloning and when do you use it?"
    A metadata-only copy of a table/schema/database that shares micro-partitions
    until modified. Great for instant dev/test environments and pre-deployment
    backups with no extra storage cost.

??? question "How would you add GenAI to a Snowflake platform securely?"
    Use **Cortex** (LLM functions, Cortex Search for RAG, Cortex Analyst for
    text-to-SQL) so processing happens inside Snowflake under existing RBAC,
    masking, and tags — no data egress, governance preserved.

??? question "How do you optimize a slow query?"
    Read the Query Profile: look for full scans (add clustering / better filters),
    spillage to disk (size up the warehouse), exploding joins (fix grain/keys), and
    leverage the result cache. Avoid `SELECT *`.

---

## Interview deep dive

### 60-second talking points

Crisp framings to sound fluent, not memorized:

- **"Snowflake decouples storage and compute."** One copy of data, many
  independent warehouses — scale up for a heavy query, out for concurrency, pay
  per second, and clone with zero copy.
- **"Micro-partitions + pruning are the performance story."** Data is stored in
  immutable columnar micro-partitions (50–500 MB of uncompressed data each,
  stored compressed) with min/max metadata, so the optimizer skips partitions
  that can't match — no manual indexes.
- **"Cortex means governed GenAI with no data egress."** LLM functions, Search,
  and Analyst run inside the RBAC/masking/tag boundary.

### Scenario & system-design questions

??? question "Design a near-real-time pipeline that keeps a lean 'current' table plus full history."
    Land files → **Snowpipe** into staging → **Stream** captures row changes → a
    scheduled **Task** runs `MERGE` into the Current-State table and archives prior
    versions into a timestamped Snapshot table. Query current for operations,
    snapshot for audit, and a `UNION`/view for the full set. Tag the history table
    for confidentiality/compliance. (This is the metering-history pattern.)

??? question "A dashboard got slow after data volume grew 10x. Walk me through diagnosis."
    Open the **Query Profile**: check for (1) full table scans → add a **cluster
    key** aligned to filters or fix load order; (2) **spilling to local/remote
    disk** → size the warehouse up; (3) **exploding joins** → verify grain/keys;
    (4) low **partition pruning** → check `SYSTEM$CLUSTERING_INFORMATION`. Confirm
    the **result cache** isn't being defeated by non-deterministic functions.

??? question "How would you control cost on a Snowflake account used by many teams?"
    Separate **warehouses per workload** (ETL/BI/ML) with tight `AUTO_SUSPEND`;
    use **resource monitors** with credit quotas and alerts on warehouses (they
    don't cap serverless or Cortex AI token spend, so add budgets and
    usage-history alerts for those); right-size (start
    small, scale on evidence); enable **multi-cluster** only where concurrency
    demands it; review `WAREHOUSE_METERING_HISTORY` and the most expensive queries
    in `QUERY_HISTORY`.

??? question "How do you implement column-level security for PII across many tables?"
    **Tag** PII columns once (e.g. `pii = 'email'`), then attach a **tag-based
    masking policy** so masking follows the classification automatically. Combine
    with **row access policies** for tenant/row isolation and role hierarchies so
    only authorized roles see cleartext.

??? question "Explain how you'd share data with an external partner without copying it."
    **Secure Data Sharing**: create a share, grant on the objects, add the
    consumer account (or a **reader account** if they're not on Snowflake). They
    query your micro-partitions live; you pay storage, they pay their own compute.
    No ETL, no stale copies.

### Pitfalls interviewers probe

- Thinking warehouses store data (they don't — storage is separate).
- Over-clustering small/low-cardinality tables (cost > benefit).
- Using one giant warehouse for everything (contention); or too many tiny ones.
- Forgetting `AUTO_SUSPEND`, leaving warehouses running idle.
- Assuming Time Travel = backup (Fail-safe is 7 days, disaster-only, not
  self-serve).

### Rapid-fire

| Q | A |
|---|---|
| Default Time Travel window? | 1 day (up to 90 on Enterprise) |
| What's Fail-safe? | 7-day, non-configurable, Snowflake-managed recovery |
| Scale **up** vs **out**? | Up = bigger warehouse (heavy query); out = more clusters (concurrency) |
| Result cache duration? | 24 hours if underlying data unchanged |
| Micro-partition size? | 50–500 MB of uncompressed data (stored compressed, smaller), columnar |
| Document AI replacement? | `AI_EXTRACT` (Document AI decommissioned Mar 2026) |
