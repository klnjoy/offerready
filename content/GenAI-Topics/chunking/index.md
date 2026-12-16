---
icon: material/content-cut
description: "Chunking for RAG explained: fixed, recursive, structural and semantic strategies, chunk size and overlap, metadata, and how to evaluate the choice."
---

# Chunking for RAG

*Last reviewed: December 2026*

Chunking splits documents into the pieces a retrieval system can find and a
model can read. It is the first quality decision in a RAG pipeline: if the
right passage is split across two chunks, buried inside a huge chunk, or
stripped of the heading that gave it meaning, no embedding model or reranker
can fully repair it later. Start from the [RAG pipeline](../rag/index.md),
then use this page to defend the chunking choice itself.

## Where chunking sits in the pipeline

```mermaid
flowchart LR
    D[Documents] --> P[Parse: text, tables, headings]
    P --> C[Chunk]
    C --> M[Attach metadata: source, section, date, access]
    M --> E[Embed]
    E --> V[(Vector store)]
    Q[User question] --> R[Retrieve]
    V --> R
    R --> RR[Rerank]
    RR --> A[Grounded answer with citations]
```

Parsing comes first. Chunking over badly extracted text — tables flattened
into word salad, headers and footers repeated on every page — produces tidy
chunks of garbage. Keep the document structure (title, headings, page or
section) through parsing so chunks can inherit it as metadata and context.

## The main strategies

| Strategy | How it splits | Strength | Weakness |
|----------|---------------|----------|----------|
| **Fixed size** | Every N tokens/characters, usually with overlap | Simple, predictable cost | Cuts sentences and ideas mid-thought |
| **Recursive** | Try paragraph, then sentence, then word boundaries until pieces fit | Respects natural breaks; good default | Still blind to topic changes inside a paragraph |
| **Structural** | By heading, section, table, code block or record | Chunks match how authors organised meaning; citations point to a real section | Section sizes vary widely; long sections need a second pass |
| **Semantic** | Split where embedding similarity between neighbouring sentences drops | Boundaries follow topic shifts | Extra embedding cost; thresholds need tuning per corpus |
| **Parent–child** | Retrieve small child chunks, return the larger parent section to the model | Precise matching plus enough context to answer | Two levels to store and keep in sync |
| **Contextual** | Prepend a short document/section summary to each chunk before embedding | Chunk stays meaningful out of context | Extra model calls at indexing time |

A strong default for prose documentation is **structural first, recursive
second**: split by heading, then recursively split any section that is too
long, and merge tiny fragments into their neighbours. Reserve semantic or
contextual chunking for corpora where evaluation shows the default losing
recall — they cost more to build and rebuild.

## Size and overlap

- **Smaller chunks** match queries more precisely and waste fewer prompt
  tokens, but can lose the sentence that defines a term or the condition that
  limits a rule.
- **Larger chunks** carry more context and fewer, cheaper vectors, but dilute
  the embedding across topics and push irrelevant text into the prompt.
- **Overlap** (repeating the tail of one chunk at the start of the next)
  protects facts that straddle a boundary. Around 10–20% is a common starting
  point; overlap also duplicates content in the index and can return near-
  duplicate chunks, so deduplicate or cap per-document results at query time.
- Size in **tokens**, not characters, and stay comfortably inside the
  embedding model's input limit — text past the limit is truncated silently,
  which looks exactly like a retrieval bug.

There is no universal best size. The honest interview answer names a starting
point, then the evaluation that would move it: measure recall of the gold
passage at several sizes on real questions from the corpus.

## Metadata is part of the chunk

Store with every chunk: source document, section heading path, position in
the document, version or date, and the access-control labels needed to filter
before ranking. Metadata does three jobs — filtering (tenant, date, product),
citation (show the user the exact section), and debugging (when an answer is
wrong, you can see precisely which text the model was given). Filtering and
ranking after retrieval are covered in
[Retrieval Tuning](../retrieval-tuning/index.md), including the
[reranking step](../retrieval-tuning/index.md#reranking) that reorders the
candidates chunking made findable.

## Evaluating a chunking change

1. Build a small golden set: real questions paired with the passage that
   should answer each one.
2. Change one variable at a time — strategy, size, or overlap — and re-index.
3. Measure **recall@k** (is the gold passage in the retrieved set?) and
   context precision (how much retrieved text is irrelevant?).
4. Check answer quality only after retrieval improves; generation metrics
   cannot tell you which stage failed.
5. Watch index size and re-indexing cost: a strategy that needs a full
   rebuild for every document edit may be too expensive to keep fresh.

## Common failure modes

- Chunking before cleaning: navigation text, cookie notices and repeated
  headers become retrievable "facts".
- Splitting tables row by row without repeating the header row, so numbers
  lose their column meanings.
- One strategy for every source: code, tickets, contracts and wiki pages
  have different natural units.
- Changing chunking without re-embedding everything, leaving two generations
  of chunks competing in one index.
- Judging by a few hand-picked questions instead of a golden set.

## Interview questions

??? question "How do you choose a chunking strategy for a new corpus?"
    Look at the document structure first. If authors used headings, chunk
    structurally and recursively split long sections; if the text is flat,
    start recursive with modest overlap. Then evaluate recall@k on a golden
    set at a few sizes and keep the cheapest setting that retrieves the gold
    passage reliably. Name the corpus properties that drove the choice —
    that is what the interviewer is scoring.

??? question "Retrieval returns the right document but the answer is still wrong. Is chunking the problem?"
    Possibly. Check whether the retrieved chunk actually contains the full
    fact, including its conditions and definitions, or whether the answer
    was split across a boundary or diluted inside an oversized chunk. If the
    chunk is complete but ranked below noise, the fix is filtering or
    [reranking](../retrieval-tuning/index.md#reranking), not re-chunking.

??? question "When is parent–child chunking worth the complexity?"
    When precise matching and complete context pull in opposite directions —
    for example support articles where a one-line symptom should match, but
    the model needs the whole procedure. You pay with a second index level
    and more moving parts, so adopt it when evaluation shows small chunks
    retrieving well but answering incompletely.

---

## Interview deep dive

### 60-second talking points

- **"Chunking decides what retrieval can find."** Boundaries, size and
  metadata set the ceiling; embeddings and reranking work within it.
- **"Structure first, then size."** Split where authors split, then fit to
  the embedding and prompt budgets.
- **"Evaluate recall before answers."** A golden set with recall@k separates
  chunking problems from generation problems.

### Scenario & system-design questions

??? question "Design ingestion for 50,000 internal wiki pages with access control."
    Parse preserving heading structure, chunk by section with recursive
    splitting for long sections, attach source, section path, updated date
    and access labels as metadata, embed and index. Filter by the asker's
    permissions before ranking, rerank candidates, and cite the section in
    the answer. Re-index incrementally on page edit and gate chunking or
    embedding changes on recall@k over a golden set.

### Pitfalls interviewers probe

- Treating chunk size as a magic number instead of an evaluated trade-off.
- Forgetting that overlap duplicates content and can crowd the top-k.
- Losing heading context, so "the limit is 30 days" retrieves without saying
  which limit.
- Re-chunking without re-embedding, or mixing embedding models in one index.

### Rapid-fire

| Q | A |
|---|---|
| Default strategy for docs? | Structural by heading, recursive split for long sections |
| Why overlap? | Protects facts that straddle a chunk boundary |
| Chunk too big? | Diluted embedding, wasted prompt tokens |
| Chunk too small? | Missing definitions and conditions |
| First metric to check? | Recall@k against a golden set |

Next: [Embedding Models](../embeddings/index.md) ·
[Retrieval Tuning: top-K, filtering & reranking](../retrieval-tuning/index.md) ·
[RAG & LLMOps Q&A](../../Personal-SourceCode/RAG_LLMOps_Interview_QA.md)
