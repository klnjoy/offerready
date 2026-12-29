---
icon: material/card-text
---

<div class="or-portal-hero" markdown>

<p class="or-portal-eyebrow">INTERVIEW PREP · QUICK REVISION</p>

# Master Cheat Sheets

Recall the essentials across 15 topics, then reopen a deep dive when you need more detail. Use these as recall prompts, not a substitute for the full guides.

<div class="or-portal-actions" markdown>

[Start quick revision](#llm-fundamentals){ .md-button .md-button--primary }
[Browse question banks](Interview_Guide_Overview.md#all-question-banks){ .md-button }
[30-day prep plan](Interview_30_Day_Plan.md){ .md-button }

</div>

<p class="or-portal-reviewed">Selected accuracy corrections: December 2026 · original review: October 2026</p>

</div>

<div class="or-revision-nav" markdown>

**Choose what you need to revise**

<div class="or-revision-nav-group" markdown>

**AI engineering**

[LLM](#llm-fundamentals) · [RAG](#rag) · [Agents](#agents) · [MCP](#mcp) · [AI security](#ai-security)

</div>

<div class="or-revision-nav-group" markdown>

**Data engineering**

[Snowflake](#snowflake) · [Databricks / Spark](#databricks-spark-delta) · [SQL](#sql) · [Python](#python)

</div>

<div class="or-revision-nav-group" markdown>

**Production engineering**

[Kubernetes](#kubernetes) · [DevOps](#devops-ci-cd) · [LLMOps](#llmops-agentops) · [Reliability](#reliability) · [Cost](#cost-performance) · [System design](#system-design-the-shape-of-an-answer)

</div>

</div>

!!! tip "Use the night before"
    Explain each point in one sentence without notes. If you get stuck, open the deep dive below the card, then return and try again.

<div class="or-revision-grid" markdown>

<div class="or-revision-card" markdown>

## LLM fundamentals

- **Token** = sub-word unit; cost + context are counted in tokens.
- **Temperature** 0 = near-deterministic (not guaranteed identical); higher = more random. **top-p/top-k** = nucleus/rank sampling. Reasoning models: where supported, tune **reasoning effort** instead; check how the provider bills reasoning tokens.
- **Context window** = model-specific token limit for input and output; larger does not always mean better (context utilization, retrieval quality, cost). Check the model’s documented limits.
- **Structured output** = provider JSON-schema mode; validate anyway.
- **Function/tool calling** = model emits structured args for a described tool.
- **RAG vs fine-tune:** RAG = facts/fresh/cited; fine-tune = behavior/format/style.
- Model choice: compare quality, latency, cost, context, tool-use and safety against the actual task.

<div class="or-revision-deep" markdown>

**Dive deeper:** [LLM Fundamentals](../GenAI-Topics/llm-fundamentals/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## RAG

- Pipeline: chunk → embed → **hybrid** search (vector+keyword) → **rerank** → assemble (budget) → grounded answer + citations.
- Chunk to **semantic units**; overlap preserves context.
- Same embedding model for docs + queries.
- Eval retrieval (recall@k/MRR) **separately** from answers (faithfulness).
- Unsupported answers can come from retrieval misses **or** generation/grounding errors. Check whether required evidence is retrieved, then validate the answer against it.
- Retrieval down → degrade honestly, never hallucinate.

<div class="or-revision-deep" markdown>

**Dive deeper:** [RAG](../GenAI-Topics/rag/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Agents

- Loop: **plan → act → observe** until done or capped.
- Patterns: ReAct · plan-execute · reflection · router · supervisor/multi-agent · evaluator-optimizer.
- Reliability: **step cap + cost budget + repeated-action detection**.
- Least privilege: authorize **both reads and writes** to the user’s scope; validate tool inputs and gate sensitive writes.
- Single-agent by default; multi-agent only for truly distinct domains.
- Eval **outcome + trajectory**, not just final answer; run k trials (pass@k vs pass^k).
- **Context engineering**: just-in-time retrieval, compaction, notes, sub-agents, small tool sets.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Agent Principles](../GenAI-Topics/agent-principles/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## MCP

- Standard protocol: **tools, resources, prompts**; client (app) ↔ server (exposes).
- MCP vs function calling: protocol/transport vs model capability (complementary).
- MCP vs A2A: agent→tools vs agent↔agent.
- Current spec **2026-07-28**: stateless (no `initialize`/sessions), `server/discover`, MRTR; Sampling/Roots/Logging deprecated. Remote = **Streamable HTTP**; protected MCP servers use **OAuth 2.1** (resource indicators, no token passthrough).
- Risks: malicious server, **tool poisoning** (description), rug pull, excessive perms, exfiltration.
- Controls: allowlist, pin/sign, least-privilege short-lived creds (in server), sandbox+egress, audit.

<div class="or-revision-deep" markdown>

**Dive deeper:** [MCP](../GenAI-Topics/mcp/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## AI Security

- **Core principle:** **untrusted text ≠ instructions; contain by architecture.**
- **Indirect injection** (via retrieved/tool content) is the agent killer.
- Insecure output handling = model output into SQL/shell/HTML/`eval` unchecked.
- Controls: least-privilege gated tools, input+output guardrails, egress allowlist, secrets in a manager, audit.
- Threat model: assets→actors→boundaries→surface→threats→controls→detect/respond.

<div class="or-revision-deep" markdown>

**Dive deeper:** [AI Security](../AI-Security/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Snowflake

- Decoupled **storage/compute**; standard tables use micro-partitions and pruning. Secondary indexes are available for supported standard-table access patterns; hybrid tables use index-based access.
- Scale **up** = bigger warehouse (heavy query); **out** = multi-cluster (concurrency).
- Time Travel: normally 1 day; permanent tables on Enterprise Edition or higher can be configured up to 90 days. Fail-safe is 7 days for permanent tables (not transient/temporary). Zero-copy clones share existing storage initially.
- Streams+Tasks (imperative CDC) vs Dynamic Tables (declarative).
- **Cortex** = GenAI services: AI functions (`AI_COMPLETE`, `AI_CLASSIFY`, `AI_FILTER`…), Search = retrieval, Analyst = NL→SQL over semantic views; **Cortex Agents** orchestrate tools. Cortex Search runs with service-owner rights, not caller source-table row rights: isolate services and enforce trusted filters; check cross-region inference.
- Slow query → Query Profile: pruning, spill, exploding joins.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Snowflake](../Technologies/snowflake/index.md) · [Snowflake Q&A](Snowflake_Interview_QA.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Databricks / Spark / Delta

- Lazy transforms build a DAG; **actions** trigger; **shuffle** is the cost.
- Data **skew** → AQE skew-join / **broadcast** small side / **salt** the key.
- `repartition` (full shuffle) vs `coalesce` (no full shuffle).
- Delta: **transaction log** → ACID/time-travel/MERGE; **OPTIMIZE** (small files) + **VACUUM**.
- Liquid clustering (`CLUSTER BY` / `AUTO`) replaces partitioning + Z-order where supported; verify table/runtime eligibility and the workspace’s automatic-upgrade settings. Medallion: bronze/silver/gold.
- DLT → **Lakeflow Declarative Pipelines** (Spark Declarative Pipelines in OSS).

<div class="or-revision-deep" markdown>

**Dive deeper:** [Databricks Q&A](Databricks_Interview_QA.md)

</div>

</div>

<div class="or-revision-card" markdown>

## SQL

- `ROW_NUMBER` (unique) vs `RANK` (ties+gap) vs `DENSE_RANK` (ties+no gap).
- Window ≠ GROUP BY (keeps row detail). Dedup: ROW_NUMBER over key ORDER BY ts DESC, stable_unique_id DESC = 1; a tie-breaker makes the survivor deterministic.
- Scalar `NOT IN` with NULL in the right-hand set: a matching value is false; an unmatched value is unknown, so neither passes WHERE. Use `NOT EXISTS` with explicit left-key NULL handling. `WHERE` before group, `HAVING` after.
- A function on a filter column can prevent efficient index use or pruning; verify the optimizer plan and prefer sargable predicates when appropriate.
- Gaps-and-islands: `date − ROW_NUMBER()` = group key. SCD2 = versioned rows.

<div class="or-revision-deep" markdown>

**Dive deeper:** [SQL Q&A](SQL_Interview_QA.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Python

- **GIL**: in default GIL-enabled CPython, threads do not parallelize Python bytecode; use processes/native code or a compatible free-threaded build. I/O-bound → threads/asyncio.
- Generators stream (flat memory); lists materialize.
- Mutable default arg = shared state bug (use `None`). `is` = identity, `==` = value.
- Idempotent ETL = keyed upsert + atomic swap + checkpoint.
- Pydantic validates at boundaries.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Python Q&A](Python_Interview_QA.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Kubernetes

- Pod (unit) · Deployment (replicas) · Service (LB) · Ingress (HTTP) · HPA (scale).
- **Requests** schedule; **limits** cap (CPU throttle / mem OOMKill).
- AI: request GPUs explicitly; **generous readiness delay** for model load; autoscale on GPU/queue, not CPU.
- Secrets: Kubernetes stores them unencrypted by default; configure encryption at rest (KMS when appropriate), least-privilege access and safe mounts; never in images. Batch = Job/CronJob.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Kubernetes](../GenAI-Topics/kubernetes/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## DevOps / CI-CD

- Everything as code; build **one immutable image** (SHA tag), promote it; externalize config.
- Rolling vs blue/green vs **canary** (use when traffic splitting, eval gates and rollback are safe). Feature flags decouple deploy from release.
- IaC: plan→review→apply, state locking, watch drift.
- **Kiro** = AI-assisted dev; **Jenkins** = production CI/CD gate (complementary, not a replacement).
- AI change gate: **golden + regression eval + injection suite**, not just unit tests.

<div class="or-revision-deep" markdown>

**Dive deeper:** [DevOps for AI](../GenAI-Topics/devops-ai/index.md) · [DevOps Q&A](DevOps_Interview_QA.md)

</div>

</div>

<div class="or-revision-card" markdown>

## LLMOps / AgentOps

- Managed API (fast, no ops) vs self-host vLLM/TGI (control, fixed cost, data-in).
- Cost levers: **routing** + **caching** (prompt/semantic) + **token budgets** + **batch APIs** (provider-specific discounts) + reasoning-effort tuning; track **cost per successful task**.
- Version + eval-gate **prompts, models, datasets, retrieval config** as code.
- Safe upgrade: pin → eval → canary → monitor → rollback (models drift).
- AgentOps adds: tool registry, trajectory eval, loop/cost guards, HITL queues, replay.

<div class="or-revision-deep" markdown>

**Dive deeper:** [LLMOps](../GenAI-Topics/llmops/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Reliability

- Design for remote call failure: **timeout + bounded retry (backoff+jitter) + circuit-break + fallback**.
- **Jitter** prevents thundering herd. Retry transient failures only when safe and bounded; honor Retry-After, avoid retrying permanent/quota errors, and require idempotency for ambiguous writes.
- **Idempotency** makes retries/agent actions safe. Bulkhead isolates pools.
- Backpressure > unbounded buffering. Provider down → circuit-break → fallback.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Reliability](../GenAI-Topics/reliability/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## Cost & performance

- Estimate cost = uncached input tokens × input rate + cached input tokens × cache rate + output tokens × output rate + tools/infrastructure. Use each provider’s billing units; cache hits are not dollars. Watch context size + agent loops.
- Levers: routing, caching, trim *relevant* context, batch, stream (perceived latency).
- Prove no regression with **regression eval**; balance quality/latency/reliability/cost.

<div class="or-revision-deep" markdown>

**Dive deeper:** [Cost Optimization](../GenAI-Topics/cost-optimization/index.md)

</div>

</div>

<div class="or-revision-card" markdown>

## System design (the shape of an answer)

1. **Clarify** scale, latency, data sensitivity **first**.
2. Data & identity (SSO, per-user access at retrieval).
3. Architecture (model/RAG/agent/tools).
4. **Security** (indirect injection, gated writes, egress).
5. Reliability + observability (timeouts/fallback, tracing, SLOs).
6. Cost + scale.
7. Governance + DR.
8. Verify + roll out (eval-gated, canary).

Every box: **mechanism + trade-off + how I'd verify.**

<div class="or-revision-deep" markdown>

**Dive deeper:** [Requirements → Production](Interview_Requirements_to_Production.md) · [Case Studies](../Case-Studies/index.md)

</div>

</div>

</div>

??? note "Primary references for selected accuracy corrections"
    - [MCP specification (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28) · [Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
    - [Snowflake: Time Travel](https://docs.snowflake.com/en/user-guide/data-time-travel) · [Secondary indexes](https://docs.snowflake.com/en/user-guide/search-optimization/secondary-indexes) · [Cortex Search execution rights](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-search/query-cortex-search-service)
    - [Databricks liquid clustering](https://docs.databricks.com/aws/en/tables/clustering) · [Automatic upgrades](https://docs.databricks.com/aws/en/tables/automatic-upgrades)
    - [PostgreSQL: subquery expressions](https://www.postgresql.org/docs/current/functions-subquery.html) · [Databricks: ROW_NUMBER](https://docs.databricks.com/aws/en/sql/language-manual/functions/row_number)
    - [Python: threading](https://docs.python.org/3/library/threading.html) · [Kubernetes Secret security](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)
    - [Example token billing rates (OpenAI)](https://platform.openai.com/pricing/)

!!! note "Related"
    [Master Interview Simulator](Interview_Master_Simulator.md) ·
    [30-Day Prep Plan](Interview_30_Day_Plan.md) ·
    [Level Comparison](Interview_Level_Comparison.md) ·
    [Overview & Study Path](Interview_Guide_Overview.md)
