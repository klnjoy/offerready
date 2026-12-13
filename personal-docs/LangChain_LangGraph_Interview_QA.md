---
icon: material/link-variant
---

# LangChain / LangGraph Interview Q&A — Advanced

*Last reviewed: October 2026*

Senior questions on the LangChain ecosystem and LangGraph: chains vs graphs,
state and memory, tools, streaming, and productionizing. Assumes basics; this is
the depth layer. Study at a glance, then open each question for depth.

!!! tip "How to use this page"
    Skim the **60-second talking points** and **rapid-fire** for recall, then
    drill into the collapsible questions. Finish with the **self-quiz**.
    Deep dives: [LangChain](../GenAI-Topics/langchain/index.md) ·
    [LangGraph](../GenAI-Topics/langgraph/index.md) ·
    Related: [Agents](Agents_Interview_QA.md) · [AI Engineer](AI_Engineer_Interview_QA.md).

---

## Study checklist

Can you explain each without notes?

- [ ] What LangChain is (and isn't) vs the raw model API
- [ ] LCEL / composition and why it matters
- [ ] Chains vs agents vs graphs
- [ ] LangGraph state, nodes, edges, conditional routing
- [ ] Checkpointing / persistence and human-in-the-loop
- [ ] Memory options and their limits (checkpointer vs store)
- [ ] LangChain 1.x `create_agent` and middleware
- [ ] Tools / structured output
- [ ] Streaming tokens and intermediate steps
- [ ] Tracing/eval (LangSmith) and why
- [ ] When NOT to use the framework

---

## 60-second talking points

- **"LangChain is orchestration glue; the LLM is the engine."** It standardizes
  models, prompts, tools, retrievers, and memory so you compose instead of wiring.
- **"LangGraph adds durable, cyclic state machines."** When you need loops,
  branching, persistence, and human-in-the-loop, a graph beats a linear chain.
- **"Reach for the framework for speed, drop it when it hides too much."** Thin
  needs may not need it.

---

## Core concepts — simple, then the nuance

??? note "LangChain vs LangGraph: explain it simply, then go deep"
    **Simple:** LangChain helps you build a **pipeline** of LLM steps and tools.
    LangGraph helps you build a **stateful loop/graph** where the flow can branch,
    cycle, pause, and resume.

    **The nuance:** LangChain (with **LCEL**, the expression language) composes
    components into runnables — good for linear RAG/tool chains. LangGraph models
    the app as a **graph**: nodes mutate a shared **state**, edges (including
    **conditional** ones) route flow, and it supports **checkpointing** (durable
    state, pause/resume, human-in-the-loop), cycles, and parallel branches. Agents
    with loops/HITL → LangGraph; straight-through chains → LangChain.

??? note "State in LangGraph: simple, then deep"
    **Simple:** There's a shared state object; each node reads it, does work, and
    returns updates to it.

    **The nuance:** State is typed (e.g. a TypedDict), and nodes return partial
    updates that are merged (reducers control how, e.g. append vs overwrite for
    message lists). Edges can be conditional functions of the state. A
    **checkpointer** persists state per thread, enabling resume-after-crash,
    time-travel debugging, and pausing for human approval — the things a bare loop
    can't do cleanly.

---

## Composition & graphs

=== "LCEL chain (LangChain)"

    ```python
    from langchain_core.prompts import ChatPromptTemplate
    from langchain_core.output_parsers import StrOutputParser

    prompt = ChatPromptTemplate.from_template("Summarize: {text}")
    chain = prompt | model | StrOutputParser()      # composable runnable
    chain.invoke({"text": doc})
    ```

=== "LangGraph state machine"

    ```python
    from langgraph.graph import StateGraph, START, END

    def plan(state):   ...   # returns {"steps": [...]}
    def act(state):    ...   # calls a tool, returns {"observation": ...}
    def route(state):  return "act" if not state["done"] else END

    g = StateGraph(AgentState)
    g.add_node("plan", plan); g.add_node("act", act)
    g.add_edge(START, "plan")            # (older code: set_entry_point)
    g.add_conditional_edges("plan", route, {"act": "act", END: END})
    g.add_edge("act", "plan")           # loop back
    app = g.compile(checkpointer=saver) # durable state, resumable
    ```

!!! example "Worked scenario: chain works, but you need approval before a write"
    **Symptom:** A linear LangChain pipeline drafts an action, but you now must have
    a human approve before it executes.

    **Reasoning:**
    1. A linear chain can't cleanly **pause and resume** for input — move to
       **LangGraph**.
    2. Call `interrupt(...)` inside the "execute" node (or compile with
       `interrupt_before=["execute"]`); the graph pauses with state checkpointed.
       In LangChain 1.x `create_agent`, the prebuilt human-in-the-loop middleware
       does the same for chosen tools.
    3. A human approves/edits; you **resume** with `Command(resume=...)` on the same
       `thread_id`.
    4. The execute node runs only after approval; everything is traced.

    **Talking point:** "Human-in-the-loop and resume-after-pause are exactly why you
    graduate from a chain to a graph."

??? question "Chains vs agents vs graphs — when each?"
    **Chain**: fixed sequence of steps, deterministic flow — simplest, best when the
    path is known. **Agent**: the model decides steps/tools dynamically — for
    open-ended tasks. **Graph (LangGraph)**: explicit stateful control flow with
    branching, cycles, persistence, and HITL — when you need reliable loops and
    resumability. Escalate only as complexity demands.

??? question "Why LangGraph over a hand-written agent loop?"
    A raw while-loop hides state and makes branching, retries, cycles, pausing for
    humans, and recovery hard. LangGraph makes **nodes/edges/state explicit**, adds
    **checkpointing** (durable, resumable, time-travel debug), conditional routing,
    and parallelism — turning "prompt-engineering a loop" into inspectable, testable
    control flow.

??? question "How does memory work and what are its limits?"
    In current LangChain/LangGraph (1.x), **short-term memory** is the thread's
    message state persisted by a **checkpointer** (keyed by `thread_id`), and
    **long-term memory** lives in a **store** (namespaced key-value/vector items
    shared across threads). The old `ConversationBufferMemory`-style classes are
    legacy (moved to `langchain-classic`). Limits: raw history blows the context
    window; summaries lose detail; vector memory can retrieve irrelevant chunks.
    Treat memory as a **context-budget** problem — keep recent turns + retrieved
    relevant facts + a compacted summary (e.g. summarization middleware), not
    everything.

??? question "How do you do structured/tool output reliably?"
    Bind tools/schemas to the model (function calling) and use structured-output
    parsers (or Pydantic models) so results are typed and validated; retry on parse
    failure. Keep tool descriptions crisp (the model reads them), validate args, and
    return minimal structured data. Treat tool output as untrusted (injection).

---

## Production

??? question "How do you stream responses and intermediate steps?"
    LangChain/LangGraph support streaming tokens and streaming **events**
    (intermediate node outputs, tool calls). Stream tokens to cut perceived latency;
    stream intermediate steps to show progress in agent UIs. Wire it to your
    transport (e.g. WebSocket/SSE) so the client renders as chunks arrive.

??? question "Why use LangSmith (or equivalent tracing)?"
    Agent/chain behavior is hard to debug blind. **Tracing** captures every step
    (inputs, prompts, tool calls, tokens, latency), so you can see where a run went
    wrong, compare versions, and build **eval** datasets from real traces.
    Observability + eval is how you ship changes on evidence, not vibes.

??? question "What changed in LangChain 1.0 and what is `create_agent`?"
    LangChain 1.0 (with LangGraph 1.0, late 2025) slimmed the `langchain` package to
    agents, messages, tools, models and embeddings, moving legacy chains,
    retrievers and memory classes to `langchain-classic`. **`create_agent`** is the
    standard agent constructor (replacing `langgraph.prebuilt.create_react_agent`):
    a model-calls-tools loop built on LangGraph, so persistence, streaming and HITL
    come for free. You customize it with **middleware** — hooks before/after model
    calls and around model/tool calls — with prebuilt ones for summarization, PII
    redaction and human approval of sensitive tools. Messages also expose standard
    `content_blocks` (text, reasoning, tool calls) across providers. Drop to raw
    LangGraph when you need custom topology beyond that loop.

??? question "When should you NOT use LangChain/LangGraph?"
    When the task is a single model call or a thin, stable pipeline — the framework's
    abstractions add indirection and version churn for little gain. Also when you need
    tight control/perf and the abstraction hides too much. Use it when composition,
    tools, memory, or stateful agent control genuinely save you work; drop it when
    it's just overhead.

??? question "How do you evaluate a LangGraph agent?"
    Trace runs, build a labeled task set, and score **outcome** (correct final
    state) and **trajectory** (sensible steps/tool calls, efficiency). Eval
    components (routing accuracy, tool-arg validity, retrieval recall). Use
    LLM-as-judge with a rubric for trajectory quality, human-calibrated. Pin
    versions and re-run before shipping changes.

---

??? question "How do you design human-in-the-loop approvals in LangGraph without stalling the run?"

    **Short answer:** Use interrupts to pause before a side effect, with the state checkpointed — a human approves, edits, or rejects, and the run resumes from exactly where it stopped.

    **In depth:** Put the interrupt before irreversible actions — sending, paying, deleting — not before every step, or approvals make the agent useless. LangGraph's interrupt pauses the graph and persists state through the checkpointer, so the run can resume hours later. Design the approval payload for a human: show the action, its inputs, and the reasoning, not a raw JSON blob. Handle timeouts explicitly: what happens if nobody approves — expire, escalate, or auto-reject, never auto-approve. And handle edits: let the human correct the action and resume with the corrected value, rather than forcing a restart.

    **Follow-up they'll ask:** What do you do when the approver is offline for hours?
??? question "Your LangGraph agent crashes mid-run. How does it recover without redoing everything?"

    **Short answer:** Checkpointing persists the state after every step — on restart, the graph resumes from the last checkpoint instead of starting over.

    **In depth:** A checkpointer saves the full state — messages, tool results, current node — after each step, so a crash loses at most the step in flight. On restart you reload the thread and resume; steps already done are not re-run, so you do not double-charge or double-send. Design for it: make tools idempotent, because a crash mid-tool-call followed by a resume must be safe to repeat; keep state serialisable; and store the thread id with the user request so the run can be found again. Without checkpoints, a crash means starting over — or worse, re-doing side effects you cannot undo.

    **Follow-up they'll ask:** What breaks if a tool is not idempotent and the run resumes after it?
??? question "When do you split a LangGraph agent into subgraphs, and what does it cost you?"

    **Short answer:** Split when a distinct sub-task has its own state, tools, or team — a subgraph is a graph you call as a node. It costs a shared-state boundary and harder debugging.

    **In depth:** Good splits are a research sub-agent, a code-review pass, or a tool-heavy workflow with its own retries: each subgraph owns its state schema and can be tested alone. The costs are real: state has to cross the boundary explicitly because parent and child schemas differ, traces get deeper, and errors inside a child are harder to attribute. Do not split for a single node or for symmetry — a flat graph is easier to read, test, and trace, and most agents never need more than one level.

    **Follow-up they'll ask:** How do you share state between a parent graph and a subgraph?
??? question "What belongs in LangGraph state, and what goes wrong when state gets too big?"

    **Short answer:** State is what every node needs to decide the next step: messages, the plan, key results. Everything else is passed as input or stored outside. Bloated state slows every step and blows the context budget.

    **In depth:** Keep in state the message history or a summary of it, the current plan, and compact results that later nodes depend on. Keep out full tool outputs — summarise them or store them by reference — large documents, which should be fetched on demand, and anything only one node uses, which should be that node's input. Use reducers to append rather than overwrite, and prune as the run goes on: summarise old messages and drop superseded results. The symptoms of bloat are unmistakable: every step gets slower, costs climb, and the model starts ignoring the early context.

    **Follow-up they'll ask:** How do you decide between state, a store, and just re-fetching?

??? question "Two parallel LangGraph branches return evidence. How do you merge their state without losing results or hiding a failed branch?"

    **Short answer:** Define what each branch returns, merge the evidence with an explicit reducer, and route to synthesis only when the required inputs are accounted for.

    **In depth:** Use typed state with stable evidence IDs and a separate status for each branch. Have nodes return partial updates rather than mutate shared state. A reducer can merge evidence by ID so duplicate results do not accumulate and branch order does not determine the answer. Distinguish an empty successful result from a failure or timeout. Let the join use a bounded retry or produce a clearly labeled partial result if the missing branch is optional. Test reversed completion order, duplicate IDs, and one failed branch.

    **Follow-up they'll ask:** Both branches return the same source ID with different content. How would you make that conflict visible?

## Rapid-fire

| Q | A |
|---|---|
| LangChain in one line? | orchestration glue for LLM apps (models, prompts, tools, memory) |
| LCEL? | expression language that composes runnables with the pipe operator |
| LangGraph in one line? | stateful graph/state-machine for cyclic, durable agent flows |
| Chain vs graph? | fixed sequence vs branching/cyclic stateful flow |
| Checkpointer? | persists graph state → resume, HITL, time-travel debug |
| Conditional edge? | route based on a function of state |
| Memory risk? | context bloat / irrelevant retrieval |
| Structured output? | bind schema/tools + validate (Pydantic) |
| Tracing tool? | LangSmith (traces + eval datasets) |
| Agent constructor in 1.x? | `create_agent` + middleware |
| Long-term memory in LangGraph? | a store (cross-thread), not the checkpointer |
| When to skip it? | single call / thin stable pipeline |

---

## Pitfalls interviewers probe

- Using an agent/graph where a simple chain suffices (or vice versa).
- Hand-rolling a loop that needs LangGraph's state/persistence.
- Dumping full history into memory (context bloat).
- Trusting tool output as instructions (injection).
- No tracing → undebuggable agent behavior.
- Fighting the abstraction instead of dropping it when it hides too much.

---

## Self-quiz

1. Chain vs agent vs graph — pick one per scenario and justify.
2. Why graduate from a LangChain chain to LangGraph?
3. Explain LangGraph state, edges, and the checkpointer.
4. Add human-in-the-loop approval before a write step — how?
5. Memory options and their failure modes.
6. How do you get reliable structured/tool output?
7. What does tracing (LangSmith) buy you?
8. When is the framework the wrong choice?

!!! note "Cross-links"
    Deep dives: [LangChain](../GenAI-Topics/langchain/index.md) ·
    [LangGraph](../GenAI-Topics/langgraph/index.md) ·
    Related: [Agents Interview Q&A](Agents_Interview_QA.md) ·
    [AI Engineer Interview Q&A](AI_Engineer_Interview_QA.md)
