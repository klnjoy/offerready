---
icon: material/snowflake
---

# Snowflake Cortex Interview Q&A

*Last reviewed: December 2026*

The Cortex questions from the deep-dive pages, gathered as one practice set:
agents, AISQL functions, Analyst and Search, governance and cost, and system
design. Each section links back to the page that teaches it in depth.

!!! tip "How to use this page"
    Answer out loud before opening each question. Deep dives:
    [Snowflake Cortex](../Snowflake-Cortex/index.md) ·
    [Snowflake Interview Q&A](Snowflake_Interview_QA.md) ·
    [Snowflake Scenarios](Snowflake_Scenarios.md).


---

## Agents

Teach layer: [Agents](../Snowflake-Cortex/agents.md).

??? question "Walk me through what happens when a user asks a Cortex Agent a multi-part question."
    The orchestrator LLM runs a loop. **Plan:** it parses intent, disambiguates,
    and splits the question into subtasks (say, one structured metric + one
    document lookup), choosing a tool per subtask. **Use tools:** it calls Cortex
    Analyst (which generates SQL over the semantic view) for the metric and
    Cortex Search for the document part, maybe the code sandbox to combine them.
    **Reflect and respond:** it evaluates the results, decides whether it needs
    another tool call or a clarifying question, and only then composes the final
    answer with citations. The loop repeats until it can answer or gives up.

??? question "Cortex Agent vs. building your own agent with LangGraph on top of Snowflake — when each?"
    Use **Cortex Agents** when the data lives in Snowflake and governance matters:
    you can use its governance controls and don't operate an orchestration
    runtime or sandbox. Verify each tool's execution identity, Search service
    access, and regional processing rather than assuming every tool inherits
    the caller's row policies. Reach for a **custom framework** when you
    need orchestration logic Cortex doesn't express, heavy non-SQL glue, or a
    multi-cloud/multi-source topology where Snowflake is just one participant —
    and even then you can expose Cortex Analyst/Search as tools (including over
    MCP) rather than reimplementing them.

??? question "How does an agent combine structured and unstructured data in one answer?"
    Through two tools: **Cortex Analyst** turns natural language into governed
    SQL over a **semantic view** (structured), and **Cortex Search** does hybrid
    retrieval over a text corpus (unstructured). The orchestrator calls both,
    then reflects over the combined results — e.g. "revenue for accounts whose
    contracts mention an early-termination clause" needs Search to find the
    clause and Analyst to sum the revenue.

??? question "A user says the agent 'can't see' data a colleague can. Why?"
    Check **role-based access** and the execution identity of each tool.
    Inaccessible-tool handling can let an agent continue with tools the role
    can invoke; that does not prove row-level isolation. **Cortex Search uses
    the service owner's rights**: a role with sufficient service privileges
    can query the indexed rows even if that caller cannot read the source
    table. Compare grants, policies, indexed corpus, and the app's trusted
    authorization filters before changing access.

??? question "How do you stop an agent from taking a destructive action?"
    Don't give it unilateral write power. Keep mutating **custom tools**
    least-privileged, require human approval (human-in-the-loop) for
    irreversible actions, and separate read tools from write tools. Combine with
    audit logging so every tool call is traceable. This is *excessive agency*
    containment from the AI-security threat model.

??? question "Where does prompt injection enter a Cortex Agent, and how do you contain it?"
    Through any tool that returns attacker-influenceable text — **Cortex Search**
    over documents, **web search**, or **MCP** tool responses. Contain it by
    treating all retrieved content as untrusted **data** (never instructions),
    gating write-capable tools, validating outputs before serving, and reviewing
    tool/skill definitions (tool poisoning) before enabling them.


---

## AISQL functions and the Agents API

Teach layer: [AISQL functions and the Agents API](../Snowflake-Cortex/aisql-functions-api.md).

??? question "What's the difference between `COMPLETE` and `AI_COMPLETE`?"
    Same governed, in-perimeter LLM execution; `AI_COMPLETE` is the newer,
    consolidated `AI_*` surface with a cleaner signature, multimodal input
    (images/docs/audio via FILE objects), and structured outputs. The legacy
    `SNOWFLAKE.CORTEX.COMPLETE` still works. I'd write new code against
    `AI_COMPLETE` and treat the old name as a supported alias — confirming
    current availability per region.

??? question "How do you get reliable JSON out of a Cortex completion instead of parsing prose?"
    Use **structured outputs**: pass a JSON schema (or a SQL `TYPE` literal) so
    the model must conform, and set `temperature` to 0 and a sufficient
    `max_tokens` so it isn't truncated. That removes brittle regex parsing and
    integrates with systems needing deterministic shapes — the Cortex equivalent
    of a `response_format: json` contract.

??? question "You need retrieval but don't want Cortex Search — how, in Snowflake?"
    Chunk the text (e.g. `SPLIT_TEXT_RECURSIVE_CHARACTER` with overlap), embed
    each chunk with `AI_EMBED` into a `VECTOR(FLOAT, n)` column matching the
    model's dimensions, and query with `VECTOR_COSINE_SIMILARITY` ordered
    descending. I'd only DIY this when I need control over the index/scoring;
    otherwise Cortex Search manages hybrid retrieval and freshness. Budget for
    refresh warehouse compute, embedding, and continuous serving costs even
    while a resumed service is idle.

??? question "An app team wants to embed a Cortex Agent in their product. What's the integration?"
    `POST /api/v2/cortex/agent:run` with auth (key-pair JWT / OAuth), a body of
    messages + tools, consuming the **SSE stream** of plan/tool/response events.
    Pass a **thread id** so Snowflake maintains conversation state. For long jobs
    set `background: true` and reconnect via the stream endpoint. For a SQL-only
    path there's `AGENT_RUN`, but it returns a single JSON value and can't
    stream, so it's for scripts, not interactive apps.

??? question "A batch `AI_COMPLETE` job is returning cut-off JSON. Why, and fix?"
    `max_tokens` is too low, so the output is **truncated** mid-JSON and won't
    parse. Raise `max_tokens`, tighten the prompt/schema so the response is
    smaller, and use structured outputs for schema validation. `AI_COMPLETE`
    returns `NULL` on a failed input row by default; use
    `return_error_details => TRUE` for value/error diagnostics and route failed
    rows to controlled retry or review. Legacy `TRY_COMPLETE` is a separate
    function, not a wrapper for `AI_COMPLETE`.


---

## Analyst, semantic models and Search

Teach layer: [Analyst, semantic models and Search](../Snowflake-Cortex/analyst-search-rag.md).

??? question "Why not just do naive text-to-SQL against the raw schema?"
    Because the model has to guess table names, joins, and business definitions,
    so it's confidently wrong on anything nontrivial. A **semantic view** encodes
    metrics, relationships, synonyms, and verified queries, so Analyst generates
    correct, governed SQL. The semantic model is where you invest; it's the
    difference between a demo and production.

??? question "How is Cortex Search different from rolling your own RAG with a vector DB?"
    It's a **managed, governed, hybrid** retrieval service: Snowflake handles
    embedding, indexing, freshness (target lag), and combines vector + keyword
    retrieval with attribute filtering. Search uses service-owner rights: a
    caller with sufficient service privileges can query any indexed data,
    regardless of the caller's source-table privileges. Restrict which rows
    are indexed and who can use the service; enforce trusted authorization
    filters before results reach the model. Trade-off: no separate retrieval
    infrastructure, but less index control and ongoing service costs.

??? question "When would you choose AISQL batch enrichment over a Cortex Agent?"
    When the work is **set-based and predictable** — enrich or classify many rows
    on a schedule (Streams + Tasks), then query with plain SQL. Agents are for
    **interactive, multi-step, unpredictable** questions. Batch is cheaper and
    more testable when you know the query shape; agents shine when you don't.

??? question "How do you improve a Cortex Analyst that keeps getting one metric wrong?"
    Fix the **semantic model**, not the prompt: define the metric explicitly
    (formula, filters), add the correct **relationships/join keys**, add
    **synonyms** for how users phrase it, and add a **verified query** for the
    exact question. Then confirm by inspecting the SQL Analyst returns.

??? question "A query fails because a user typed 'Acme' but the data says 'Acme Supplies Inc.' — fix?"
    Use the **Search↔Analyst literal-search integration**: a Cortex Search
    service over that column resolves the fuzzy user term to the exact stored
    literal, which Analyst then uses in its `WHERE` clause. It turns brittle
    exact-match filters into robust ones.


---

## Governance, cost and observability

Teach layer: [Governance, cost and observability](../Snowflake-Cortex/governance-cost-observability.md).

??? question "The monthly Cortex bill tripled overnight. What happened and what do you do?"
    **Diagnose:** check `CORTEX_AI_FUNCTIONS_USAGE_HISTORY` (token credits by
    user, model, and query) and warehouse metering — look for a new job calling an
    LLM function over a large column,
    a lowered Search target lag causing constant re-indexing, or an agent stuck
    looping. **Mitigate:** pause the offending task, cancel running queries, switch the
    call to a smaller model. **Prevent:** alerts on the Cortex usage views,
    per-user AI limits, resource monitors on the warehouses, pre-inference SQL
    filters, model routing, and a cost-per-question dashboard so drift is visible
    before invoice time.

??? question "Cortex Analyst started returning wrong numbers after a schema change. Fix?"
    **Diagnose:** inspect the SQL Analyst generated — a renamed column, changed
    join key, or altered metric definition likely broke the semantic view.
    **Mitigate:** update the semantic view (relationships, metric formulas,
    synonyms) to match the new schema; add a verified query for the failing
    question. **Prevent:** treat the semantic view as governed code — version it,
    run the eval set in CI on schema changes, and alert when generated SQL
    references dropped objects.

??? question "An agent leaked data one user shouldn't see. How is that possible and how do you contain it?"
    **Diagnose:** check the authorization path: excess grants, missing masking
    or row policies, a custom tool's elevated identity, or Cortex Search
    exposing an owner-readable index to a caller without source-row access.
    **Mitigate:** revoke over-broad access; narrow the indexed corpus or
    disable affected service access; apply missing policies. **Prevent:**
    least-privilege tool and service roles, mandatory trusted application
    filters, audit review, and negative tests for unauthorized retrieval.

??? question "Retrieval quality dropped — the agent cites stale/irrelevant docs. Diagnose."
    **Diagnose:** check the Search service freshness (target lag vs. how fast the
    corpus changes), whether ingestion is failing, and whether attribute filters
    are too broad/narrow. **Mitigate:** tighten target lag, fix ingestion,
    add/adjust attribute filters, curate the corpus. **Prevent:** monitor
    groundedness in the eval set, alert on ingestion failures, and validate
    source trust to prevent knowledge-base poisoning.

??? question "A retrieved document contained hidden instructions and the agent followed them. Root cause?"
    **Indirect prompt injection.** The agent treated retrieved *content* as
    *instructions*. **Mitigate immediately:** gate/disable any write-capable
    tools the injection could trigger, quarantine the source. **Prevent:**
    enforce "retrieved content is data, not instructions," keep write tools
    least-privileged and human-approved, validate outputs, and vet the ingestion
    pipeline. This is the flagship AI-security failure mode — see
    [AI Security](../AI-Security/index.md).


---

## System design and mock interview

Teach layer: [System design and mock interview](../Snowflake-Cortex/system-design-mock.md).

??? question "In two sentences, what is Snowflake Cortex and why does it matter?"
    Cortex provides managed inference, semantic search and agentic workflows
    integrated with Snowflake governance. It reduces infrastructure work, but
    production requires explicit checks of execution identity, Search owner
    rights, policies, auditability and regional inference/data boundaries.

??? question "Name the Cortex layers and when you use each."
    AISQL/LLM functions for set-based enrichment; Cortex Search for unstructured
    retrieval (native RAG); Cortex Analyst for text-to-SQL over a semantic view;
    Cortex Agents to orchestrate tools for multi-step, cross-domain questions.

??? question "Design text-to-SQL over our sales data that non-analysts can trust. Walk me through it."
    Cortex Analyst over a curated **semantic view**: define logical tables,
    metrics (with formulas), relationships/join keys, synonyms, and verified
    queries. Return the generated SQL for transparency. Iterate from real failing
    questions by adding verified queries. Emphasize the semantic model is the
    product; the LLM is the easy part.

??? question "How would you add document Q&A without standing up a vector database?"
    Create a **Cortex Search service** over the text column — it handles
    embedding, hybrid (vector + keyword) retrieval, and freshness via target lag,
    with attribute filtering. Scope the indexed corpus and service grants:
    Cortex Search uses owner rights, so the caller's source-table permissions
    are not a retrieval boundary. Apply trusted authorization filters before
    results enter the model. Trade-off: less index control than DIY.

??? question "A single question needs both the tickets and the revenue table. How?"
    A Cortex **Agent** with Search and Analyst as tools. It plans the split,
    calls Search to find relevant accounts and Analyst to compute the metric,
    reflects over both, and answers with citations. Threads keep state so
    follow-ups work.

??? question "How do you keep this within a monthly credit budget?"
    Token volume × model tier is the driver. Filter with cheap SQL before
    inference, route easy questions to small models, batch enrichment with
    Streams/Tasks, tune Search target lag to real needs, put resource monitors on
    the warehouses, and alert on `CORTEX_AI_FUNCTIONS_USAGE_HISTORY` with
    per-user limits, because resource monitors don't cap AI token credits.

??? question "Users report the assistant gives a colleague more data than them. Debug it."
    Trace the authorization decision for each tool. Compare role grants,
    masking, row-access policies and the tool's execution identity. Inaccessible
    tool handling controls invocation, not row visibility. For Cortex Search,
    check the service owner's indexed corpus and trusted caller filters; the
    caller's source-table permissions alone do not protect indexed rows.

??? question "Where can this system be attacked, and what's your top control?"
    The unstructured path (Search/web/MCP) carries indirect prompt injection. Top
    control: treat all retrieved content as **data, not instructions**, and keep
    write-capable tools least-privileged and human-gated. Add output validation
    and ingestion vetting.

??? question "The demo works; what would you fix before production?"
    Add an **eval set** in CI (guarding the semantic view and model choice),
    Cortex usage alerts + cost-per-question dashboard, masking/row-access on every
    sensitive column, audit review, output validation before serving, and
    monitoring of tool latency/failure. Then a rollback plan for model/semantic
    changes.


---

!!! note "Cross-links"
    Related: [Snowflake Interview Q&A](Snowflake_Interview_QA.md) ·
    [Snowflake Scenarios](Snowflake_Scenarios.md) ·
    [Snowflake Cortex deep dives](../Snowflake-Cortex/index.md) ·
    [Interview Guide](Interview_Guide_Overview.md)

**Technical references:** [Cortex Search access control](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-search/query-cortex-search-service)

**Technical references:** [Cortex Search costs](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-search/cortex-search-costs) · [AI_COMPLETE error handling](https://docs.snowflake.com/en/sql-reference/functions/ai_complete)
