---
description: "Agentic AI interview Q&A: agent architecture, tools, memory, multi-agent patterns, guardrails, evaluation and reliability in production."
icon: material/robot-industrial
---

# Agentic AI / Agents Interview Q&A — Advanced

*Last reviewed: October 2026*

Deep, senior-level questions on agent systems: architectures, planning, memory,
tool use, multi-agent orchestration, failure modes, evaluation, and running
agents in production. Assumes you know the basics (this is the depth layer).

!!! tip "How to use this page"
    Skim the **60-second talking points** and **rapid-fire** for recall, then
    drill into the collapsible questions. Finish with the **self-quiz**.
    Deep dives: [Agent Engineering](../GenAI-Topics/agent-engineering/index.md) ·
    [LangGraph](../GenAI-Topics/langgraph/index.md) ·
    [A2A Communication](../GenAI-Topics/a2a/index.md) ·
    [MCP Interview Q&A](MCP_Interview_QA.md).

---

## Study checklist

Can you explain each without notes?

- [ ] The agent loop and where each step can fail
- [ ] ReAct vs plan-and-execute vs reflection
- [ ] Short-term vs long-term vs episodic memory, and context engineering
- [ ] Tool design for reliability (schemas, least privilege, gating)
- [ ] Single-agent vs supervisor/multi-agent trade-offs
- [ ] Orchestration as a state machine / graph (LangGraph)
- [ ] Agent failure modes and how to contain each
- [ ] How to evaluate an agent (trajectory + outcome)
- [ ] Guardrails, HITL, and least-privilege execution
- [ ] Cost/latency control and determinism where it matters

---

## 60-second talking points

- **"An agent is an LLM in a loop with tools and a stopping condition."** Plan →
  act → observe until done or capped. Everything hard is in the loop control.
- **"Reliability comes from constraints, not cleverness."** Narrow tools, step
  caps, guardrails, HITL for writes, and tracing — not a smarter prompt.
- **"Only go multi-agent when domains genuinely differ."** Coordination has a
  cost; a well-scoped single agent beats a fragile crowd.

---

## Core concepts — simple, then the nuance

??? note "The agent loop: explain it simply, then go deep"
    **Simple:** The model looks at the goal and current state, decides the next
    action (often a tool call), the system runs it, feeds the result back, and
    repeats until the model says it's done.

    **The nuance:** Each turn is a full LLM inference over accumulated context, so
    the loop drives cost, latency, and drift. Failure points: bad **plan**
    (misreads the goal), wrong **tool/args**, misinterpreting **observations**, and
    never **terminating**. Production loops add a step/iteration cap, a token/cost
    budget, repeated-action detection, timeouts, and an explicit termination signal.

??? note "Planning strategies: simple, then deep"
    **Simple:** Some agents decide one step at a time (ReAct); others make a full
    plan up front, then execute it.

    **The nuance:** **ReAct** (reason+act, interleaved) adapts to observations but
    can wander. **Plan-and-execute** front-loads a plan (cheaper, more predictable,
    parallelizable) but is brittle if reality diverges — so it re-plans on failure.
    **Reflection** adds a self-critique pass to catch errors. Choose by how dynamic
    the environment is: dynamic → ReAct/re-plan; stable multi-step → plan-execute.

---

## Architecture & planning

=== "The loop as a state machine"

    ```text
    START → plan → act(tool) → observe → decide
                       ↑___________________|   (loop, capped)
    decide → {continue | reflect | finish | escalate-to-human}
    guards: step_cap, token_budget, timeout, repeated_action_detector
    ```

=== "Supervisor + specialists"

    ```text
    User → Supervisor (route/plan/compose)
             ├─ Data Agent      (SQL / warehouse tool)
             ├─ Document Agent  (retrieval / RAG tool)
             └─ Action Agent    (write tool, gated)
    Specialists return to supervisor; supervisor composes cited answer.
    ```

??? question "ReAct vs plan-and-execute vs reflection — when do you use each?"
    **ReAct** interleaves reasoning and acting, adapting each step to the last
    observation — best for **dynamic** environments but can loop/wander. **Plan-and-
    execute** builds a plan up front, then runs it — cheaper, more predictable,
    parallelizable, but brittle if reality diverges, so pair it with **re-planning**
    on failure. **Reflection** adds a critique/revision step to catch mistakes before
    finishing — worth it for high-stakes output, at extra cost. Real systems often
    combine them (plan, act with ReAct-style steps, reflect at the end).

??? question "Beyond ReAct: what are tree-of-thoughts and routing, and when are they worth it?"
    **Tree-of-thoughts** explores several candidate reasoning paths, scores them,
    and keeps the best. It can help on puzzles and planning problems with clear
    ways to judge a partial answer, but it multiplies model calls, so it is rarely
    worth it for everyday business tasks. **Routing** sends each request to the
    right model, prompt or specialist agent (a cheap model for simple questions,
    a stronger one or a specialist for hard ones). It is one of the most useful
    patterns in production because it cuts cost and latency. Judge both the same
    way: run them on your evaluation set and keep them only if quality gains
    justify the extra cost.

??? question "How do you decide single-agent vs multi-agent?"
    Default to **single-agent** — fewer moving parts, easier to test and trace. Go
    **multi-agent (supervisor + specialists)** only when domains are genuinely
    distinct (different tools, context, or reasoning per domain) so separation
    improves reliability and each agent's prompt/tool set stays focused. Multi-agent
    adds routing errors, coordination latency, and more failure surface — justify it
    with real separation of concerns, not because it sounds sophisticated.

??? question "How do you choose an agent framework?"
    Start from the task and your constraints, not popularity. Many tasks need
    **no framework**: a model API, a few tools and a short loop are easier to test
    and debug. Reach for a framework when you need what it gives you, such as
    durable state and checkpoints, pause and resume for human approval, streaming,
    tracing or multi-agent coordination. Options differ in style: graph-based
    orchestration with explicit state (LangGraph), role-based agent teams
    (CrewAI), lightweight SDKs from model providers, document-heavy toolkits
    (LlamaIndex), cloud-native kits tied to one platform, and type-safe Python
    libraries. Check that it works with the models you need, supports MCP and
    your tools, has tracing and evaluation hooks, and is actively maintained.
    Whatever you pick, understand the plain agent loop first so you can debug
    what the framework does for you.

??? question "Walk me through your agent project's architecture. Why that design and framework?"
    Interviewers want your reasoning, not a tour of features. Cover, in order:
    the **problem and users**; the **flow** from request to answer (input checks,
    planning, tools, memory, output checks); the **tools** and their permissions
    (read vs write, approvals); **state and memory**; how you **evaluated** it
    (task success, trajectory checks, cost per task); and how it runs in
    **production** (tracing, limits, fallbacks). Then the **alternatives** you
    considered and why you rejected them (a simple workflow, a single agent, a
    different framework), and **one thing you would change** now. Use your own
    real project; if it was a prototype, say so and explain what production
    would need.

??? question "Why model agent orchestration as a graph/state machine (e.g. LangGraph)?"
    A raw while-loop hides state and makes branching, retries, human-in-the-loop
    pauses, and cycles hard to reason about. A **graph** makes nodes (steps) and
    edges (transitions/conditions) explicit, supports **checkpointing** (pause/resume,
    durable state), conditional routing, parallel branches, and clean loops with
    exit conditions. It turns "prompt engineering a loop" into an inspectable,
    testable control-flow you can trace and recover.

??? question "How does a supervisor route to the right specialist reliably?"
    Give the supervisor a **clear tool/agent catalog** with crisp descriptions of
    each specialist's scope, and constrain routing to structured output (pick from an
    enum, not free text). Add a fallback ("unclear → ask a clarifying question"),
    validate the route, and trace it so misroutes are visible. Keep specialist
    boundaries non-overlapping so the choice is unambiguous.

??? question "Walk me through the layers of an AI agent, from request to result."
    **Input** cleans, validates and extracts what arrives (text, files, events)
    and marks outside content as data, not instructions. **Reasoning** (an LLM
    plus a pattern such as ReAct, plan-and-execute or a router) decides the next
    step. **Memory** supplies context beyond one call: the conversation, retrieved
    facts, the user profile. **Tools** reach live data and other systems.
    **Action** does the chosen step: reply, write, notify, hand off. **Output**
    shapes the result for a person or a program (schema, citations). **Feedback**
    checks it (code checks, a judge, the user) and either retries, re-plans or
    stores what was learned. The loop between reasoning and tools, plus feedback,
    is what makes it an agent rather than a single model call.

??? question "What belongs in the input layer of an agent, and why does it matter?"
    Format conversion (OCR, speech to text, payload parsing), validation (types,
    size limits, required fields, with clear errors instead of guessing), privacy
    (mask data you shouldn't keep) and extraction of the intent and IDs. It is also
    the first prompt-injection defence: text from documents, web pages, emails or
    tools is labelled as data and never followed as instructions. Bad input
    handling shows up later as wrong tool calls and invented answers.

??? question "How do you design the action layer so an agent can't do something harmful by mistake?"
    Order actions by risk: reply, draft for approval, write inside the agent's own
    system, change something that matters elsewhere. The riskier the action, the
    more it needs: narrow permissions, policy checks in code, idempotency so a
    retry can't repeat it, an audit log, a way to undo, and human approval above a
    threshold. Ask a clarifying question instead of acting when the request is
    ambiguous and a wrong guess is costly.

??? question "What does the feedback layer do in an agent, and how do you keep it from looping forever?"
    It checks each result and turns the outcome into improvement: code checks
    (schema valid, query ran, totals add up), an LLM judge for qualities code can't
    test, and user signals such as corrections or thumbs down. A failed check
    triggers a retry with a changed approach or a re-plan; lasting preferences go
    to memory. Cap retries at two or three, then return a clear message or hand
    off to a person. Offline, collect failures into an eval set and fix the cause.

??? question "Design a basic agent from scratch. What do you decide, in what order?"
    1) The task in one sentence and what "done" means. 2) Inputs and their limits.
    3) The reasoning pattern plus step, time and cost limits. 4) The minimum memory
    needed. 5) The smallest tool set, reads separate from writes, and which actions
    need approval. 6) The output format for each consumer and the "I don't know"
    path. 7) Feedback before launch: code checks, a retry cap, an eval set of real
    tasks and tracing for every step.

---

## Memory & context

??? question "What kinds of memory does an agent need, and how do you manage the context budget?"
    **Short-term** (the running scratchpad/conversation), **long-term** (durable
    facts/preferences, often in a vector or key-value store, retrieved on demand),
    and **episodic** (summaries of past sessions/tasks). The context window is a
    budget: keep the system prompt + current task + *retrieved* relevant memory +
    recent turns, and **compact** older history into summaries. Don't stuff
    everything — irrelevant context degrades reasoning (distraction,
    lost-in-the-middle) and costs tokens.

??? question "An agent 'forgets' earlier steps in a long task. What's happening and how do you fix it?"
    The relevant info fell out of the context window (truncation) or was buried in
    the middle of a long context the model underweights. Fixes: **summarize/compact**
    completed steps into a running state object, persist key facts to **external
    memory** and retrieve them when needed, keep a structured **scratchpad** of
    decisions/results rather than raw transcript, and checkpoint state so it survives
    across turns. Design the loop to carry a compact state, not the whole history.

??? question "What is context engineering, and how is it different from prompt engineering?"
    Prompt engineering tunes the instructions; **context engineering** designs
    *everything* that lands in the window on each turn: system prompt, tool
    definitions, retrieved documents, memory, prior tool results and the
    conversation. For long-running agents it is the main reliability lever. Core
    techniques: **just-in-time retrieval** (give the agent search/read tools and
    lightweight references such as file paths or IDs instead of pre-loading
    everything); **compaction** (summarize old turns and clear stale tool results
    while keeping decisions and open issues); **structured note-taking** (the agent
    writes a progress/todo file outside the window and re-reads it); **sub-agents**
    with clean windows that return condensed results; and **small, non-overlapping
    tool sets** (every tool definition costs tokens and adds selection confusion).
    Order stable content first so **prompt caching** hits. Measure it: track
    tokens per step and task success as the context grows, since quality degrades
    well before the hard limit ("context rot").

??? question "How do you give an agent durable memory across sessions?"
    Persist facts/outcomes to an external store (vector DB for semantic recall,
    key-value for structured facts) keyed by user/task; at the start of a session,
    retrieve relevant memories into context; write back new learnings at the end.
    Add decay/relevance filtering so memory stays useful, and never treat retrieved
    memory as trusted instructions (injection risk).

---

## Tools & execution

=== "Reliable tool contract"

    ```python
    @tool
    def run_report(region: str, quarter: str) -> dict:
        """Return revenue by product for a region+quarter. READ-ONLY.
        region in {'US','EU','APAC'}; quarter like '2026Q1'.
        Returns {rows:[...], sql_used:'...'} — trimmed, structured."""
        ...
    ```

??? question "What makes agent tools reliable vs a source of failure?"
    Reliable tools are **narrow**, have **typed schemas** with validated args, clear
    **descriptions** (the model reads them as instructions), **least privilege**
    (read vs write separated, writes gated), and return **minimal structured** output
    (not raw dumps that blow the context or confuse the model). Unreliable tools are
    broad, vaguely described, return huge payloads, or let the model trigger
    destructive actions without validation. Validate server-side, don't trust the
    model to self-limit.

??? question "How do you let an agent take write/destructive actions safely?"
    **Human-in-the-loop** approval for destructive ops (the agent proposes, a person
    confirms), or a **policy gate** that checks the action against rules before
    execution. Validate arguments and enforce constraints server-side, make
    operations **idempotent** (safe to retry), scope credentials to least privilege,
    and **log/trace** every action. The agent flags and drafts; the guarded execution
    layer decides.

??? question "How do you handle a tool that fails, times out, or returns garbage?"
    Treat tool calls like any unreliable dependency: timeouts, **retries with
    backoff** for transient errors, and a structured error the agent can reason over
    ("tool failed: reason") so it can retry differently or escalate. Guard against
    loops of the same failing call (detect repeats, cap attempts). Never let a
    failure silently produce a confident wrong answer — surface it.

---

## Failure modes & guardrails

??? question "What are the classic agent failure modes and how do you contain each?"
    - **Infinite/looping** → step cap, repeated-action detection, cost budget.
    - **Goal drift** (wanders off task) → re-anchor to the goal each turn, reflection.
    - **Wrong tool / bad args** → typed schemas, validation, tool-choice constraints.
    - **Prompt injection** via tool/retrieved content → treat as data, gate writes.
    - **Hallucinated success** → verify outcomes against real state, require evidence.
    - **Runaway cost/latency** → budgets, model routing, caching.
    - **Cascading multi-agent errors** → validate hand-offs, bound delegation depth.

??? question "How do you defend an agent against prompt injection through tools/retrieval?"
    Treat **all** tool output and retrieved content as **untrusted data, not
    instructions**; the system prompt instructs the model to ignore embedded
    directives. Separate trusted instructions from untrusted context structurally,
    **gate** any privileged/write action behind validation or approval regardless of
    what the content says, and scope tool credentials so a compromised instruction
    can't do damage. Injection is contained by *least privilege + gating*, not by
    prompt wording alone.

??? question "Where does human-in-the-loop belong in an agent system?"
    At **high-consequence, low-reversibility** decision points: destructive writes,
    financial actions, external communications, anything hard to undo. The agent does
    the analysis and proposes; a human approves/edits/rejects. Also use HITL as a
    fallback when confidence is low or the agent is stuck. Cheap, reversible reads
    don't need it — reserve human attention for where it matters.

---

## Evaluation & production

=== "Evaluate trajectory + outcome"

    ```text
    Outcome eval:    did it reach the correct final answer/state?
    Trajectory eval: were the steps/tool calls sensible and efficient?
    Component eval:  routing accuracy, tool-arg validity, retrieval recall
    Ops:             steps-per-task, cost/task, latency, success rate
    ```

??? question "How do you evaluate an agent — it's not just 'right answer'?"
    Two levels: **outcome** (did it reach the correct result/state?) and
    **trajectory** (were the steps and tool calls sensible, or did it flail and get
    lucky?). Build a labeled task set, score outcome correctness plus efficiency
    (steps/tool-calls per task), and eval components separately: routing accuracy,
    tool-argument validity, retrieval recall. Use **LLM-as-judge** with a rubric for
    trajectory quality, human-calibrated. Track success rate, cost/task, and
    latency over time to catch regressions.

??? question "Design an evaluation harness for a production agent. What goes in it?"
    1. **Task suite** from real traffic and incidents: input, environment
       state, and a *checkable* success criterion (final DB state, test pass, a
       rubric), not just a reference string. Include adversarial and
       prompt-injection cases.
    2. **Graders** in order of preference: code-based checks of the end state,
       then LLM-as-judge with a rubric (calibrated against human labels and
       re-checked when you change the judge model), then human review for a
       sample.
    3. **Multiple trials per task** because agents are non-deterministic: report
       pass@k (succeeds at least once) and pass^k (succeeds every time), since
       production reliability needs the second.
    4. **Trajectory metrics:** tool-call accuracy, wasted steps, policy
       violations, cost and latency per task.
    5. **Sandboxed, reset environments** so runs are isolated and repeatable.
    6. **Gates:** run offline in CI on every prompt/model/tool change, then
       shadow or canary online with tracing; feed production failures back
       into the suite.
    Watch for eval contamination (tasks leaked into prompts) and graders that
    reward a plausible narrative over a verified outcome.

??? question "How do you make an agent's behavior reproducible enough to debug?"
    **Trace every step** (inputs, chosen action, tool args, observation, tokens),
    pin model versions, lower temperature where determinism matters, and persist the
    state at each node (checkpointing) so you can replay from a point. Deterministic
    tools + captured traces let you reproduce a bad run and see exactly which step
    went wrong, instead of "it sometimes fails."

??? question "How do you control cost and latency in an agent?"
    **Step/iteration caps** and a **per-task token budget**; **model routing** (small
    model for routing/simple steps, big model for hard reasoning); **caching**
    (semantic + tool-result); **parallelize** independent sub-tasks; trim context
    aggressively (compact history, retrieve less). Prefer a **fixed chain** over an
    agent when the path is knowable — the cheapest agent step is the one you didn't
    need to take. In 2026 the biggest levers are usually **prompt caching** (keep
    the system prompt and tool definitions stable and first; cached input is billed
    at a fraction of the normal rate), the **batch** APIs for offline work (roughly
    half price), **reasoning-effort / thinking-budget** settings on reasoning
    models, and trimming the tool catalog. Report **cost per successful task**, not
    cost per call, so a cheap model that needs three retries doesn't look like a
    win.

??? question "You're productionizing an agent that sometimes takes destructive actions incorrectly. Design the safeguards."
    Layered: (1) **least-privilege tools** — the agent can't call the destructive op
    directly; it calls a *propose* tool. (2) **Validation/policy gate** checks the
    proposal against rules. (3) **HITL approval** for anything irreversible. (4)
    **Idempotent, logged** execution so retries are safe and everything is auditable.
    (5) **Outcome verification** — confirm the action's effect against real state. (6)
    **Circuit breaker** — halt the agent if it repeats failing/blocked actions. The
    LLM decides *what to propose*; a deterministic guarded layer decides *what
    actually runs*.

---

## Rapid-fire

| Q | A |
|---|---|
| Agent loop? | plan → act → observe, until done or capped |
| ReAct? | interleave reasoning + acting each step |
| Plan-and-execute? | plan up front, then run (re-plan on failure) |
| Reflection? | self-critique/revise before finishing |
| Single vs multi-agent? | single by default; multi only for distinct domains |
| Why a graph (LangGraph)? | explicit state, branching, checkpointing, loops |
| Memory types? | short-term, long-term (external), episodic (summaries) |
| Stop runaway loops? | step cap + cost budget + repeated-action detection |
| Biggest safety risk? | injection via tool/retrieved content → gate writes |
| Eval an agent? | outcome + trajectory + component metrics |
| HITL belongs where? | high-consequence, low-reversibility actions |
| Cheapest agent step? | the one you didn't need (use a fixed chain) |
| Context engineering? | curating everything in the window each turn |
| pass@k vs pass^k? | succeeds once in k tries vs every time in k tries |
| Agent ↔ tools standard? | MCP; agent ↔ agent: A2A |

---

## Pitfalls interviewers probe

- Reaching for multi-agent when a scoped single agent (or fixed chain) works.
- No step cap / budget → runaway loops and cost.
- Stuffing full history into context instead of compacting to a state object.
- Trusting tool/retrieved content as instructions (injection).
- Letting the model call destructive tools directly (no gate/validation).
- Evaluating only final answers, ignoring trajectory quality.
- Non-reproducible runs (no tracing, no version pinning) → undebuggable.

---

## Self-quiz

1. Walk through the agent loop and name a failure mode at each step.
2. ReAct vs plan-and-execute vs reflection — pick one per scenario and justify.
3. When is multi-agent worth the coordination cost?
4. Why model orchestration as a graph instead of a while-loop?
5. An agent forgets earlier steps in a long task — diagnose and fix.
6. Design safe execution for an agent that can take destructive actions.
7. How do you evaluate an agent beyond "was the answer right"?
8. Four levers to cut an agent's cost and latency.
9. How do you make a flaky agent run reproducible enough to debug?
10. How do you contain prompt injection arriving through a tool result?
11. What would you put in an agent's context on turn 50 of a long task, and what would you drop?
12. Why report pass^k rather than a single-run success rate for a customer-facing agent?

!!! note "Cross-links"
    Deep dives: [Agent Engineering](../GenAI-Topics/agent-engineering/index.md) ·
    [LangGraph](../GenAI-Topics/langgraph/index.md) ·
    [A2A Communication](../GenAI-Topics/a2a/index.md) ·
    Related: [AI Engineer Interview Q&A](AI_Engineer_Interview_QA.md) ·
    [MCP Interview Q&A](MCP_Interview_QA.md)

??? question "LLMs vs agents — when do you use each?"

    **Short answer:** A plain LLM call answers in one step; an agent loops — plans, calls tools, checks results and decides what to do next. Use the simplest architecture that fits, because the loop costs latency, money and predictability.

    **In depth:** Use a single LLM call when the task is one transformation: classify, summarise, extract, draft, translate — deterministic, fast, easy to evaluate. Use a fixed workflow (LLM calls in a set sequence) when the steps are known in advance, such as retrieve, then draft, then check — you keep control and the model does not choose the path. Use an agent when the number and order of steps cannot be known upfront, the task needs tools or external actions, and the result of one step decides the next — research, multi-system tasks, troubleshooting. Avoid an agent when errors compound, actions are irreversible, or you cannot evaluate the outcome — more autonomy on an unreliable task just fails more creatively. Example: "Summarise this ticket" is one LLM call; "Resolve this billing dispute across the CRM, billing system and email" is an agent, with human approval before any refund is issued.

    **Follow-up they'll ask:** What does the agent loop actually cost you? Extra model calls, context re-sent every step, and nondeterministic behaviour that is harder to test.

??? question "Why is the agent so slow?"

    **Short answer:** An agent is many LLM calls in a loop, so a chatbot's latency problems multiply — count the calls, then the cost per call, then the wasted loops.

    **In depth:** Too many steps: each plan, tool choice, observation and reflection is another model call, and ten steps at 2 seconds each is 20 seconds before any tool time — cap steps, combine decisions, and use a fixed workflow where the path is known. Context re-sent every step: the full history, tool results and reasoning are reprocessed on each call, so later steps are slower than early ones — summarise history, prune tool outputs, and prompt-cache the stable prefix. Sequential tools: independent tool calls run one after another — call independent tools in parallel, cache tool results, and add timeouts so one slow API does not stall the run. Retries and loops: the agent re-tries a failing tool or loops without progress detection — set retry limits, loop detection, and a clear stopping condition. Wrong model for the job: a frontier model for every routing decision is slow and expensive — use a small, fast model for planning and routing steps and the strong model only for the hard reasoning. Example: a research agent taking 90 seconds was making 14 model calls and re-sending 30,000 tokens each time — summarising after each source and parallelising source fetches cut it to under 30 seconds with the same model.

    **Follow-up they'll ask:** How do you know the agent is looping rather than working? Track steps taken, repeated tool calls with the same arguments, and time per step — and stop on a limit, not on hope.

??? question "Choose RAG or agents — how do you decide?"

    **Short answer:** RAG answers "what do the documents say?" and an agent answers "work through these steps and do something" — decide by knowledge vs action, fixed vs unknown steps, and read-only vs side effects.

    **In depth:** Choose RAG when the user needs accurate answers grounded in a specific, changing knowledge base, with citations — policy Q&A, support, document search; read-only, predictable, easier to evaluate. Choose an agent when the task needs multiple steps, tools or systems, decisions along the way, or real actions — booking, updating records, running an investigation. Choose a workflow in the middle when steps are known but each step needs language understanding — the most common production answer, and the one interviewers want to hear you consider. Use both when the agent needs knowledge: retrieval becomes one of the agent's tools, so "agent with RAG" is normal, not a contradiction. Decide on risk: side effects, irreversibility and evaluation difficulty all rise as you move from RAG to workflow to agent, so earn autonomy with evals and approvals. Example: "Answer questions from our manuals" is RAG; "Diagnose why this order is late and rebook the delivery" is an agent, using RAG over the delivery policy as one step, with approval before rebooking.

    **Follow-up they'll ask:** What if the task needs both knowledge and action? Retrieval as a tool inside the agent, with the agent's steps and approvals around it.

??? question "What is the MAST taxonomy, and what are its 14 multi-agent failure modes?"

    **Short answer:** MAST (Cemri et al., UC Berkeley, 2025) is the first empirically grounded taxonomy of multi-agent failures, built from 200+ annotated traces across seven frameworks: 14 failure modes in three categories — specification issues (5), inter-agent misalignment (6), and task verification (3).

    **In depth:** Specification issues (FC1): disobeying the task specification, disobeying the role specification, step repetition, loss of conversation history, and being unaware of termination conditions. Inter-agent misalignment (FC2): conversation reset, failing to ask for clarification, task derailment, information withholding, ignoring another agent's input, and reasoning-action mismatch. Task verification (FC3): premature termination, no or incomplete verification, and incorrect verification. Use it to diagnose instead of guessing: name the failure, find its category, and fix the category — clearer specs, better coordination, or real verification — rather than blaming the model. The evidence is stark: even well-known systems fail often, with ChatDev only 33% correct on the paper's coding benchmark.

    **Follow-up they'll ask:** Which of the three categories causes most failures in the systems you have built?

??? question "Your agent keeps redoing a step it already finished, then acts outside its role. Which failure modes are these, and how do you fix them?"

    **Short answer:** Step repetition (FM-1.3) and disobeying the role specification (FM-1.2) — both specification-issues failures in the MAST taxonomy. Fix them with explicit state and narrow roles, not a bigger model.

    **In depth:** Step repetition happens when the agent cannot see what is already done, so it re-runs completed work — fix it with a visible plan or checklist in state, idempotent tools, and a done-record the agent reads before acting. Role disobedience happens when one agent does another role's work — fix it with narrow role prompts that state exactly what the agent owns, and tools scoped per role, so an agent cannot do what it cannot call. Both are design failures: the system never told the agent what was done or what its job was. A bigger model repeats the same mistakes faster.

    **Follow-up they'll ask:** How do you make the agent's own progress visible to itself?

??? question "One agent has information another needs, but never shares it, and the second agent ignores what the first says. What is failing?"

    **Short answer:** Information withholding (FM-2.4) and ignored input (FM-2.5) — inter-agent misalignment in the MAST taxonomy. Fix the communication contract: what must be shared, in what form, and an explicit acknowledgement step.

    **In depth:** Withholding happens when agents do not know what others need, or have no channel to share it — fix it with shared state, explicit handoff messages, and prompts that require reporting findings, not just acting on them. Ignored input happens when there is no mechanism to weigh or acknowledge messages — fix it with structured outputs, a coordinator that merges inputs, and a rule that each agent names the inputs it used. The cousin failure is task derailment (FM-2.3): without a shared goal check, the conversation drifts into irrelevant work while everyone stays busy.

    **Follow-up they'll ask:** How do you test whether agents are actually listening to each other?

??? question "Your multi-agent system finishes quickly and confidently — but the work is wrong. What went wrong, and how do you catch it?"

    **Short answer:** Premature termination (FM-3.1) plus no or incorrect verification (FM-3.2 and FM-3.3) — the system stopped before the goal was met and never checked the result. Fix it with explicit completion criteria and an independent verification step.

    **In depth:** Premature termination means ending before the objectives are met — often the agent mistakes having no more tool calls for being done. No verification means nothing checks the output at all; incorrect verification means the check itself is wrong, testing the wrong thing or sharing the same blind spot as the worker. Fix it by defining done in the task specification, adding a verifier that is independent of the worker — a separate agent, deterministic tests, schema validation, or grounding against retrieved sources — and never letting the agent that produced the work be its only judge. The MAST paper's point is that better models do not fix this; structure does.

    **Follow-up they'll ask:** Who verifies the verifier?

??? question "Supervisor, hierarchical, and peer-review orchestration — when do you use each?"

    **Short answer:** Supervisor for one coordinator plus specialists; hierarchical when tasks decompose into sub-teams; peer review when independent solutions should be compared. Choose by coordination cost against error cost.

    **In depth:** A supervisor (star topology) has one agent routing and merging work: simple to reason about, but the supervisor is a bottleneck and a single point of failure. Hierarchical orchestration has planners delegating to sub-agents: it scales to complex tasks, but handoff errors compound at every level. Peer review has agents solve independently, then critique or vote: it catches errors the others miss, but costs two to three times the calls. The rule is to use the simplest topology that fits and add layers only when evals show the simpler one failing in a specific way — never add a layer because the diagram looks more impressive.

    **Follow-up they'll ask:** How do you keep the supervisor from becoming the bottleneck?

??? question "Design an agent that routes each question to document search or a SQL tool. How do you build and guard it?"

    **Short answer:** Treat routing as a small, testable decision before any tool runs: classify the question, send document questions to retrieval and metric questions to a read-only SQL path, and allow both — or neither — when the question needs it.

    **In depth:** Start with state: the question, the chosen route, retrieved evidence, the generated query, and the final answer with sources. A router node returns a structured choice from a fixed set — search, SQL, both, or clarify — never free text the next node has to guess at. Document questions go to retrieval with access control applied before ranking, so the agent only sees documents the user may read. Metric questions go to SQL generation against a known schema with a read-only role, an allowlist of tables and columns, a row limit, a timeout, and validation that rejects writes, stacked statements, and unbounded scans before execution. Questions that need both — "why did renewals fall?" — run retrieval for account notes and SQL for the numbers, then merge with each claim tied to its source, separating what the data shows from what the notes suggest. Low-confidence routes ask one clarifying question instead of guessing, because a wrong route produces a confident answer from the wrong evidence. Measure routing accuracy on a labelled set separately from answer quality, and log route, query, and evidence for every run so failures are replayable.

    **Follow-up they'll ask:** How do you stop generated SQL from being technically valid but answering the wrong question? Show the query and the tables used, sanity-check row counts and date ranges, and test against questions with known answers.

??? question "Your agent gave a confident, polished answer that was wrong. Walk me through how you debug it."

    **Short answer:** Replay the trace step by step and find the first step where reality and the agent diverged — retrieval, tool result, reasoning, or final synthesis — then turn that case into a regression test before changing anything.

    **In depth:** Start from the trace, not the final answer: the exact prompt and model version, every tool call with its arguments, every tool result, and the evidence the answer claims to rest on. Check grounding first — does each claim in the answer actually appear in the retrieved documents or tool output, or did the model fill a gap fluently? Then check the inputs: was the right document retrieved, was the tool result stale or truncated, did a tool return an error the agent treated as data? Then check the reasoning: correct evidence with a wrong conclusion points at the prompt or model; wrong evidence points at retrieval or tool design; a skipped verification step points at the workflow. Reproduce the failure with the recorded inputs before fixing, because a fix you cannot reproduce is a guess. Fix the layer that failed — chunking or access filters for retrieval, schema or validation for tools, clearer completion criteria for reasoning — and add the case, plus near neighbours, to the eval set so the same failure cannot silently return. Finally, ask why nothing caught it: a grounding check, a citation requirement, or a confidence threshold that routes uncertain answers to a human would have turned a wrong answer into a visible one.

    **Follow-up they'll ask:** How do you know your fix did not break other answers? Run the full eval set, not just the failing case, and compare before and after.

??? question "How does an agent actually choose which tool to call, and how do you make that choice reliable?"

    **Short answer:** The model picks from the tool names, descriptions, and argument schemas you give it — so tool selection is an interface-design problem: few, clearly separated tools with precise descriptions and constrained arguments.

    **In depth:** On each step the model sees the available tools and emits a structured call naming one tool with typed arguments; your code validates and executes it, then returns the result as the next observation. Reliability comes from design, not hope: keep the tool set small, because every extra tool is another way to choose wrong; write descriptions that state when to use the tool and, just as importantly, when not to; make argument schemas narrow with enums and required fields so invalid calls fail validation instead of executing; and separate read tools from write tools so a routing mistake cannot cause damage. Where the choice is predictable — a fixed set of intents — route with a classifier or rules first and let the model work inside that boundary. Measure selection accuracy on labelled examples, including near-miss questions designed to tempt the wrong tool, and log chosen tool, arguments, and outcome so misroutes are visible in production. When two tools keep being confused, merge them, rename them, or sharpen the boundary in their descriptions — repeated confusion is a design signal, not a model failure.

    **Follow-up they'll ask:** What do you do when the right answer needs two tools in sequence? Let the loop run with a step budget, pass each result back as an observation, and require the final answer to cite what each tool returned.

??? question "What do you evaluate before deploying an agent, and what do you watch after it ships?"

    **Short answer:** Before deployment, prove it on a labelled set: task success, tool choice, grounding, safety, cost, and latency. After deployment, watch the same signals on real traffic, with thresholds that trigger rollback.

    **In depth:** Pre-deployment evaluation is offline and controlled: a golden set of representative tasks with known-good outcomes, scored for final-answer correctness, correct tool selection, grounded claims with citations, refusal and guardrail behaviour on adversarial inputs, and budget use — steps, tokens, and time per task. Include failure cases from development, not just happy paths, and gate the release on thresholds agreed in advance, so "looks better" is never the criterion. Roll out in stages: shadow mode on real inputs without user-visible actions, then a small canary with human review, then full traffic. Post-deployment monitoring is online and behavioural: success and escalation rates, tool error rates, loop and step-limit hits, latency and cost per task, user corrections and complaints, and sampled human review of traces — because production inputs drift in ways the golden set never predicted. Feed every production failure back into the golden set, so the offline gate keeps getting harder to pass. Define rollback triggers before launch: if error rate, cost, or unsafe-action attempts cross the line, revert to the previous prompt, model, or workflow version automatically rather than debating during an incident.

    **Follow-up they'll ask:** Your offline scores improved but production got worse. What happened? The golden set stopped representing real traffic — rebuild it from production traces and re-gate.

??? question "An AI agent needs to read a user's calendar. Walk me through the OAuth 2 flow, end to end."

    **Short answer:** Register the agent as an OAuth client, send the user to the provider's consent screen for a narrow read-only scope, exchange the returned authorization code for an access token server-side, then call the calendar API with that token — the agent never sees the user's password.

    **In depth:** First, register the client with the authorization server: client ID, redirect URI, and the scopes you may request. When the user asks the agent to check their calendar, the app redirects them to the provider's sign-in and consent screen naming exactly what is being requested — read calendar events, nothing more. The provider returns a short-lived, single-use authorization code to your redirect URI. Your backend exchanges that code, plus the client secret and a PKCE verifier, for an access token; PKCE binds the exchange to the client that started the flow, so an intercepted code is useless. The agent then calls the calendar API with the token as a bearer credential, and the API — not the agent — enforces the scope. Tokens are stored encrypted server-side, never in the prompt or the model's context, refreshed with a rotating refresh token when they expire, and revoked when the user disconnects. Every step is logged: who granted what, when, and which tool call used it.

    **Follow-up they'll ask:** Why not just ask the user for an API key or password? Passwords give all-or-nothing access with no scope, expiry, or revocation; OAuth gives least-privilege, time-boxed, revocable delegation.

??? question "What is incremental authorization, and why does it matter for agents?"

    **Short answer:** Ask for each permission only when a task first needs it — read access to plan the week, write access later if the user asks the agent to book something — instead of demanding every scope up front.

    **In depth:** A consent screen asking for read, write, delete, and contacts on day one trains users to click through or walk away, and it leaves the agent holding broad credentials it rarely needs, which widens the blast radius of any prompt-injection or token leak. Incremental authorization requests the minimum scope for the current task, then runs a second, small consent flow when a new capability is needed, explaining in context why: "to add this event I need permission to create calendar entries." The authorization server issues a token with the added scope, and the agent continues. This keeps standing privilege low, makes each grant understandable, and gives clean audit points. Design for it from the start: map each tool to the scope it requires, detect a missing-scope error, and trigger the consent step as part of the workflow rather than failing the task.

    **Follow-up they'll ask:** What if the user declines the extra scope? The agent should complete what it can read-only, say plainly what it could not do, and offer the manual alternative — never retry the prompt in a loop.

??? question "The user granted calendar write access. Does that mean the agent may change any event? Explain permission versus intent."

    **Short answer:** No. Permission is what the token allows; intent is what the user actually asked for in this task. A safe agent acts only inside both — the narrower of the two wins.

    **In depth:** OAuth scopes are coarse: calendar write may cover creating, editing, and deleting every event the user owns. The user's instruction — "move Thursday's standup to Friday" — authorizes one change to one event. Treating the scope as a blank cheque is how agents delete the wrong meeting after a misread or a prompt injection in an event title. So the harness checks intent separately: parse the requested action, the target object, and the fields changing; verify the tool call matches that intent before executing; and treat instructions found in tool output — event descriptions, emails, documents — as data, never as new intent. Scopes bound what is possible, intent bounds what is acceptable, and confirmation covers the gap when the action is destructive or ambiguous. Log all three: the grant, the instruction, and the executed call, so any change can be traced back to a user request.

    **Follow-up they'll ask:** How do you stop injected instructions in a calendar invite from acting as intent? Only the user's own messages set intent; retrieved content is quoted data, and any action it suggests needs fresh user confirmation.

??? question "When should an agent confirm before making a change, and what makes a good confirmation?"

    **Short answer:** Confirm before writes that are destructive, irreversible, externally visible, or ambiguous — and show the exact change: what will change, from what, to what, and who is affected.

    **In depth:** Reads can run freely inside their scope; writes deserve a gate proportional to risk. Creating a draft is low-risk and reversible, so proceed and report. Sending, deleting, paying, or inviting other people is not, so pause. A good confirmation is specific, not "shall I proceed?": it names the object ("Team standup, Thu 10:00"), the change ("move to Fri 10:00, same attendees"), and the consequence ("12 people get an update email"), with approve, edit, and cancel options. Confirmations must come from the user through the app's own interface, never from text the model generated or content it retrieved. If the user approves, execute exactly what was shown — re-checking that the object has not changed since — and record the approval with the audit log. Over-confirming is also a failure: asking about every trivial step trains users to approve blindly, so reserve the gate for changes that matter and batch related ones into a single review.

    **Follow-up they'll ask:** The user approved, but the event changed in the meantime. What now? Stop, show the new state, and ask again — approval was for the change as displayed, not for whatever it became.

??? question "Where do OAuth checks live in the agent harness, and what must the model never see?"

    **Short answer:** In the harness around the model — tool definitions declare required scopes, the runtime checks the token before every call, and raw tokens never enter the prompt, context, or logs.

    **In depth:** Harness engineering is designing everything around the model: context assembly, tool design, retries, evals, and guardrails — and authorization is a harness responsibility, not a prompting one. Each tool declares the scope it needs; before execution the runtime verifies a valid token with that scope exists, triggers incremental consent if it does not, checks the call against the user's intent, and gates destructive writes behind confirmation. The model receives tool results, never credentials: access tokens stay in server-side storage, are attached to API calls by the runtime, and are redacted from traces. This separation means a prompt injection can at worst ask for a tool call the harness then refuses — it cannot exfiltrate a token it never saw, and it cannot widen its own permissions. Test the harness like code: cases for missing scope, expired token, declined consent, intent mismatch, and injected instructions, all in the eval set with the same release gate as answer quality.

    **Follow-up they'll ask:** Why not put the token in the system prompt so the model can call APIs itself? Anything in context can be leaked by the model; credentials belong in the runtime, where policy is enforced deterministically.
??? question "AI engineer vs agentic AI engineer — what changes in 2027, and how do you prepare?"

    **Short answer:** The foundation is shared — LLMs, retrieval, structured output, evals. The agentic engineer adds the action layer: tools, state, permissions, approvals, recovery, and evaluation of the whole trajectory, measured as cost per completed task.

    **In depth:** An AI engineer builds model features that answer: a college helper that finds the exam-form deadline in the handbook and cites the page. An agentic AI engineer builds systems that act: the same helper checks eligibility, gets consent, registers the student, pays the fee through a payment tool, confirms the result, and can prove each step from its trace. That shift changes the interview: tool and schema design, least-privilege scopes (OAuth, incremental authorization), human approval before irreversible writes, idempotency and rollback when a step fails halfway, loop and budget caps, and trajectory evaluation — did it take the right steps, not just produce a plausible final answer. It also changes judgement: the strong 2027 answer is knowing when not to build an agent. Known steps belong in a fixed workflow; irreversible actions need gates; autonomy you cannot evaluate is a liability. Prepare in layers: retrieval, structured output and evals first, then tool use, state and memory, then permissions, approvals, tracing and cost-per-task on one end-to-end project you can demo and defend.

    **Follow-up they'll ask:** Your agent paid the wrong fee. What failed — permission, intent, or confirmation — and what do you change first?
