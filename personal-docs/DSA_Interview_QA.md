---
icon: material/graph-outline
---

# Data Structures & Algorithms Interview Q&A — Basics

*Last reviewed: December 2026*

The fundamentals behind coding rounds for data, AI, and platform roles:
complexity, hashing, sorting, trees, graphs, and dynamic programming. Answer
with the trade-off and the complexity, then code it — interviewers are scoring
how you think, not whether you memorised a snippet.

!!! tip "How to use this page"
    Answer out loud before opening each question, then implement it in the
    language you interview in. Related:
    [Python Interview Q&A](Python_Interview_QA.md) ·
    [FDE Coding Prep](FDE_Coding_Interview_Prep.md).

---

## Complexity and core structures

??? question "How do you analyse time and space complexity, and what do interviewers actually listen for?"
    State how runtime and memory grow with input size, in Big-O terms, for
    your solution and the obvious alternative. They listen for whether you
    spot the dominant term (the nested loop, the sort), whether extra memory
    buys speed (a hash set turning O(n²) scans into O(n) lookups), and whether
    you know the input constraints well enough to say a solution is fast
    enough. Mention average versus worst case where it matters — hash tables,
    quicksort — and never claim O(1) for something that scans. A correct
    complexity argument with slightly imperfect code usually beats silent,
    perfect code.

??? question "When is a hash map the right tool, and what are its failure modes?"
    Reach for a hash map when you need fast lookup, counting, grouping, or
    deduplication by key: frequency counts, two-sum, first non-repeating
    character, caching results. Average lookup is O(1), but the failure modes
    are real: worst-case collisions degrade toward O(n) per operation, keys
    must be hashable and effectively immutable, iteration order is not a
    contract you should rely on across languages, and the map costs memory
    proportional to the data. In data work the same idea appears as a hash
    join — build a hash table on the smaller side, probe with the larger —
    which is why the concept matters beyond coding rounds.

??? question "Array versus linked list versus balanced tree — how do you choose?"
    Arrays win on cache locality and random access by index, and lose when you
    insert or delete in the middle often. Linked lists make insertion and
    deletion at a known node cheap but access is a linear walk and each node
    costs pointer memory, so they rarely beat arrays in practice. A balanced
    binary search tree keeps data sorted with O(log n) search, insert, and
    delete, which is what you want for ordered data with frequent updates —
    range queries, leaderboards, scheduling. Choose by the operation mix, and
    say so: the data structure follows the access pattern, not fashion.

## Algorithms

??? question "How do you choose between sorting approaches, and when do you avoid sorting altogether?"
    Comparison sorts bottom out at O(n log n); use the language's built-in
    sort (Timsort in Python, introsort variants elsewhere) unless the question
    is about implementing one. Choose quicksort-style partitioning when you
    need in-place speed, merge sort when stability or linked data matters, and
    counting or radix sort when keys are bounded integers. Avoid a full sort
    when you only need the top k — a heap does that in O(n log k) — or when a
    hash map answers the question in one pass. In interviews, naming the
    constraint that makes sorting unnecessary is often the insight being
    tested.

??? question "Binary search beyond sorted arrays — what is the general pattern?"
    Binary search works on any monotonic predicate: a function that is false,
    false, false, then true, true, true over an ordered space. That turns
    optimisation questions into decision questions — can we ship within D
    days with this capacity, what is the smallest rate that finishes in time —
    and you binary-search the answer, checking feasibility in O(n) each step.
    The craft is in the boundaries: define the invariant, use a mid that
    cannot overflow, and decide whether you want the first true or last false.
    Most binary-search bugs are off-by-one boundary bugs, so state the
    invariant out loud before coding.

??? question "BFS versus DFS — how do you pick for graph and tree problems?"
    Breadth-first search explores level by level with a queue and finds
    shortest paths in unweighted graphs, which suits nearest-exit, word-ladder,
    and level-order problems. Depth-first search dives down one path with a
    stack or recursion and suits exhaustive exploration: connected components,
    cycle detection, topological order, backtracking searches like subsets
    and permutations. Both are O(V + E); the difference is memory shape and
    what you learn first. Watch recursion depth on deep graphs — convert to an
    explicit stack — and always track visited nodes, because cycles turn a
    traversal into an infinite loop.

??? question "How do you recognise a dynamic programming problem and structure the solution?"
    DP fits when a problem has overlapping subproblems and optimal
    substructure: the answer builds from answers to smaller versions of itself,
    as in knapsack, edit distance, coin change, and longest subsequence.
    Structure it in four steps — define the state in one sentence, write the
    recurrence, set base cases, then decide evaluation order or memoise the
    recursion. Start top-down with memoisation to prove correctness, then
    convert to a table if you need the space or speed. If you cannot state
    what dp[i] means in plain words, you do not have the solution yet, however
    much code you write.

---

!!! note "Cross-links"
    Related: [Python Interview Q&A](Python_Interview_QA.md) ·
    [FDE Coding Prep](FDE_Coding_Interview_Prep.md) ·
    [System Design Interview Q&A](System_Design_Interview_QA.md) ·
    [Interview Guide](Interview_Guide_Overview.md)
