---
icon: material/map-marker-path
---

# Tracing in Practice

*Last reviewed: December 2026*

A user says the assistant gave a wrong answer, or took twenty seconds, or cost
five dollars instead of five cents. The final answer alone can't tell you why.
A **trace** records every step that produced it, so you can point at the step
that broke instead of guessing.

This page is the hands-on companion to
[Observability & Evaluation](../observability/index.md): how traces are
structured, how to read one, and three debugging cases you will meet in real
projects and in interviews.

<!-- RELATED-MODULE -->

## Why LLM apps need this more than normal apps

A normal web request follows code you wrote: the same input takes the same
path. An LLM app doesn't.

- **The model chooses the path.** An agent decides which tool to call, how many
  times, and with what arguments. Two similar questions can take very different
  routes.
- **Failures look like success.** A bad retrieval still produces a fluent,
  confident answer. There is no exception and no error code.
- **Cost and speed vary per request.** One long tool loop can use fifty times
  the tokens of a normal request.

Logs tell you *that* something happened. A trace shows the whole chain of
cause and effect for one request.

## The four words you need

```mermaid
flowchart TB
    P[Project<br/>one app or environment] --> TH[Thread<br/>one conversation]
    TH --> T1[Trace<br/>one user turn, end to end]
    TH --> T2[Trace<br/>the next turn]
    T1 --> R1[Run: build prompt]
    T1 --> R2[Run: retrieve documents]
    T1 --> R3[Run: model call]
    T1 --> R4[Run: parse output]
```

| Term | What it is | Example |
|---|---|---|
| **Project** | A bucket for one app or environment | `support-bot-prod`, `support-bot-staging` |
| **Thread** | All the turns of one conversation | A customer's chat about a refund |
| **Trace** | Everything that happened for one request | "Where is my refund?" from question to answer |
| **Run** (or span) | One step inside a trace, with its own inputs, outputs, time and tokens | The retriever call, the model call, a tool call |

Runs nest: an agent run contains model runs and tool runs, and a tool run can
contain its own HTTP call. OpenTelemetry calls the same idea a **span**, and the
GenAI semantic conventions standardise the attributes (model name, input and
output tokens, tool name) so any backend can read them.

## What to record on every run

- **Inputs and outputs.** The exact prompt sent and the exact text returned,
  not a summary. Most bugs are visible here.
- **Timing.** Start, end, and time to first token for streamed calls.
- **Tokens and cost.** Input and output tokens per model call; cost is derived
  from them.
- **Metadata.** User or tenant id (hashed if needed), app version, prompt
  version, model name, feature flag. This is what lets you filter "all traces
  from version 1.4 for enterprise customers".
- **Errors and retries.** Retries hide inside a "slow" request unless you
  record them.

!!! warning "Privacy"
    Traces contain whatever users typed. Mask personal data before it leaves
    your service, set a retention period, and limit who can open production
    traces. Never put API keys or secrets in prompts or metadata.

## Turning tracing on

Most frameworks trace automatically once an environment variable and a key
are set. Anything outside the framework (your own loaders, database calls,
business logic) needs to be wrapped so it shows up as a run too. With
LangSmith's Python SDK the wrapper is a decorator:

```python
from langsmith import traceable

@traceable(name="fetch_order")            # appears as its own run
def fetch_order(order_id: str) -> dict:
    return orders_db.get(order_id)

@traceable(name="answer_refund_question")  # parent run for the request
def answer(question: str, order_id: str) -> str:
    order = fetch_order(order_id)                 # child run
    policy = policy_retriever.invoke(question)    # traced by the framework
    return llm_chain.invoke({"q": question, "order": order, "policy": policy})
```

Other tools work the same way: Langfuse, Arize Phoenix, Datadog and cloud
tracing all accept OpenTelemetry spans, so instrumenting with OTel keeps you
free to switch backends.

!!! tip "Trace the slow parts you didn't write"
    Document loading, chunking and embedding often happen once at start-up, and
    frameworks don't trace them by default. If a request is slow on a cold
    start, that's where the time went. Wrap those steps too.

## Case 1: "It's slow"

A resume-tailoring assistant takes 18 seconds. The user only sees the spinner.

**Read the trace as a waterfall.** Each run is a bar; the long bar is your
answer.

```mermaid
gantt
    dateFormat X
    axisFormat %s s
    section One request
    Parse job post          :0, 1
    Search past projects    :1, 3
    Match skills (model)    :3, 6
    Write draft (model)     :6, 15
    Proofread (model)       :15, 18
```

What to check, in order:

1. **Which run is longest?** Here the draft step takes 9 of 18 seconds.
2. **Is it the model or waiting?** Compare time to first token with total
   time. A long wait before the first token points to the provider or a huge
   prompt; a long stream points to a long answer.
3. **Are steps running in sequence that could run together?** Searching
   projects and parsing the job don't depend on each other.
4. **Any hidden retries?** Three tries of a 3-second call look like one
   9-second call unless retries are recorded.

Typical fixes: run independent steps in parallel, stream the long answer, use
a smaller model for the proofread, cap output length, cache repeated lookups.

## Case 2: "Some requests cost 50× more"

A research-summary agent usually costs a few cents per question. A handful of
questions cost several dollars.

**Sort traces by cost and open the expensive ones.** The pattern is almost
always one of these:

- **A loop.** The agent calls the search tool again and again because the
  results never satisfy it. Count the tool runs per trace.
- **Context growth.** Every turn re-sends the whole history plus every
  retrieved document, so input tokens climb with each step.
- **The wrong model.** A routing rule sent a simple question to the largest
  model.
- **Huge tool output.** A tool returned a 40-page document and all of it went
  into the prompt.

Typical fixes: a hard limit on tool calls per request, summarising or trimming
history, truncating tool output, routing by difficulty, and an alert on cost
per trace above a threshold.

## Case 3: "It made something up"

An internal policy assistant tells an employee they get 30 days of leave. The
policy says 25. Was it the retriever or the model?

```mermaid
flowchart LR
    Q[Question] --> R[Retriever]
    R -->|which chunks?| G[Model]
    G --> A[Answer]
```

**Open the retriever run first.**

- **The right chunk is missing.** Retrieval failed: wrong embedding, chunk
  too large or too small, an outdated document indexed, or a filter that
  excluded the right region. Fix the index or retrieval, not the prompt.
- **The right chunk is there, but so is an old version.** Two policies
  disagree and the model picked one. Remove stale documents or add a
  "newest wins" rule with dates in the metadata.
- **The right chunk is there and alone, and the answer is still wrong.** The
  model ignored or misread it. Tighten the prompt ("answer only from the
  sources, quote the line"), lower temperature, or use a stronger model.

This split, retrieval versus generation, is the single most useful habit in
RAG debugging, and interviewers ask for it directly.

## Agents and graphs

For an agent, the trace is a record of decisions:

- **Which tool did it choose, and with what arguments?** Wrong tool or wrong
  arguments is the most common agent bug.
- **What did the tool return, and did the agent use it?** Agents sometimes
  call the right tool and then answer from memory anyway.
- **How many steps did it take?** Compare against what a person would need.

With a graph framework such as LangGraph, each node becomes a run and the
trace shows the path taken through the graph, including loops back to an
earlier node. That makes it easy to see a review-and-revise loop that never
ends, or a branch that is never taken.

## From traces to evaluation

Traces are also your test data.

1. **Save bad traces to a dataset.** When you fix a bug, keep the input that
   caused it.
2. **Re-run the dataset on every change** to prompts, models or retrieval, and
   score the results (exact checks, LLM-as-judge, or human review).
3. **Score a sample of live traffic** the same way, and alert when quality,
   latency or cost drifts.

That loop (trace, find, fix, add to the dataset, re-test) is how teams stop
the same bug coming back.

## A small project to build

Build a customer-support assistant for a fictional online store and make every
step visible:

1. A retriever over a few policy documents (returns, shipping, warranty).
2. Two tools: look up an order, and check refund status.
3. Tracing on, with your own functions wrapped and metadata for app version
   and a hashed customer id.
4. Break it on purpose, three ways: index an outdated returns policy, add a
   2-second delay to the order lookup, and let the agent call the refund tool
   in a loop.
5. Use the traces to find each problem, fix it, and save the three inputs as a
   regression dataset.

Writing up what each trace showed is a strong portfolio piece and gives you
concrete stories for interviews.

## Interview deep dive

### 60-second talking points

- A trace is one request end to end; runs (spans) are its steps, each with
  inputs, outputs, time and tokens.
- LLM apps need tracing because the model picks the path and failures look
  like fluent answers.
- For RAG, first ask: did retrieval bring the right chunk? That splits every
  bug into a retrieval fix or a generation fix.
- Cost spikes are usually loops, growing context, routing to the wrong model,
  or oversized tool output; cap and alert on cost per trace.
- Instrument with OpenTelemetry where you can, mask personal data, and turn bad
  traces into a regression dataset.

### Scenario questions

??? question "Users say answers got worse after last week's release. How do you investigate?"
    Filter traces by app version and compare before and after on the same kinds
    of question. Check what changed: prompt version, model, retrieval settings,
    indexed documents. Re-run a saved dataset against both versions and score
    them. If retrieval changed, compare which chunks each version returned for
    the same questions.

??? question "The agent sometimes takes 40 seconds. Where do you start?"
    Sort traces by latency and open the slowest. Look at the waterfall: count
    tool calls, find the longest run, check for retries and for steps running
    in sequence that could run in parallel. Then decide between capping steps,
    parallelising, caching, streaming, or a faster model for that step.

??? question "How would you keep tracing safe in a regulated company?"
    Mask or tokenise personal data before export, store traces in-region,
    restrict access by role, set retention limits, log who opened a trace,
    and keep secrets out of prompts and metadata entirely.

### Rapid-fire

- **Trace vs log?** A log is a line; a trace links every step of one request
  with timing and parent-child structure.
- **What is time to first token for?** Separating waiting time from generation
  time in streamed responses.
- **Why save failing traces?** They become regression tests, so the same bug
  can't return unnoticed.
- **OpenTelemetry's role?** A vendor-neutral format for spans, so you can
  change tracing backends without re-instrumenting.
