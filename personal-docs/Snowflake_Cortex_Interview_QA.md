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
    you inherit RBAC/masking/audit, avoid egress, and don't operate an
    orchestration runtime or sandbox. Reach for a **custom framework** when you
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
    Almost certainly **role-based access**: tools run under the caller's
    privileges and each tool's execution context, and Snowflake supports
    continuing a run with only the tools a role can access
    (inaccessible-tool handling). The colleague's role can use a tool or see rows
    (via row-access/masking policies) that this user's role cannot. Diagnose by
    comparing granted roles and policies, not by "fixing the agent."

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
    otherwise Cortex Search gives managed hybrid retrieval and freshness for
    free.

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
    smaller, and use structured outputs so the shape is bounded. Also wrap in
    `TRY_COMPLETE` so a single bad row returns `NULL` instead of failing the whole
    statement.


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
    retrieval — inside the perimeter, respecting access controls, with attribute
    filtering. You skip standing up, securing, and syncing a separate vector
    store. Trade-off: less control over the index internals than a DIY stack.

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
    **Diagnose:** almost always a **governance gap**, not a model bug — a role
    with too-broad grants, a missing row-access/masking policy on a column the
    tool reached, or a custom tool running with elevated privileges.
    **Mitigate:** revoke the over-broad grant, apply the missing policy, review
    custom-tool execution context. **Prevent:** least-privilege roles, tag-based
    masking so PII is protected by classification, and audit review via Access
    History. Verify tools run under the caller's context, not a service role that
    sees everything.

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
    Cortex runs LLM inference, semantic search, and agentic workflows on governed
    data inside Snowflake's perimeter. It matters because you inherit RBAC,
    masking, and audit and avoid data egress — the security/compliance boundary
    already exists around the data.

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
    inside the perimeter with attribute filtering. No separate store to secure or
    sync. Trade-off: less low-level index control than DIY.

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
    Governance, not the model: tools run under the caller's role; compare granted
    roles, row-access policies, and masking. Inaccessible-tool handling means a
    run continues with only the tools a role can use. Fix grants/policies, verify
    tools don't run under an elevated service role.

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
