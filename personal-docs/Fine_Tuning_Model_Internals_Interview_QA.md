---
description: "Fine-tuning and LLM internals interview Q&A: LoRA, SFT data, DPO and RLHF, catastrophic forgetting, attention, KV cache and serving."
icon: material/tune-variant
---

# Fine-tuning & How LLMs Work — Interview Q&A

*Last reviewed: November 2026*

These questions cover adapting a model with your own data and the model internals that interviewers use to check depth: attention, the KV cache and tokens. Each answer starts with the short version you can say aloud, then the detail.


## Fine-tuning: LoRA & supervised fine-tuning data

??? question "What is LoRA, and why is it cheaper than full fine-tuning?"
    **Short answer:** LoRA freezes the original weights and trains small low-rank matrices added to some layers, so you train and store a tiny fraction of the parameters.

    **In depth:** Full fine-tuning updates every weight, which needs optimizer memory several times the model size and produces a full copy per task. LoRA learns a small update expressed as the product of two thin matrices, and the base model stays unchanged. That cuts GPU memory and training time, and an adapter is megabytes instead of gigabytes, so one base model can serve many adapters. The trade-off is that the update is limited by its rank, which is usually fine for style, format and narrow skills, and weaker when you need to change a lot of what the model knows.

    **Follow-up they'll ask:** What is QLoRA? LoRA on a base model stored in 4-bit precision, which lets large models be tuned on a single GPU.

??? question "How do you choose LoRA rank and target modules, and prove the adapter beats prompting or full fine-tuning?"
    **Short answer:** Start with a modest rank on the attention and MLP projections, then compare prompting, the adapter and (if justified) full fine-tuning on the same held-out set — pick by quality, cost and regression risk, not by training loss.

    **In depth:** Rank is adapter capacity: too low underfits the behaviour, too high overfits small data and gives back the memory saving. Target modules decide where the update can act; covering more projections usually helps more than raising rank alone. Keep the prompt format, decoding settings and eval set identical across the three options, and include regression cases outside the tuned skill so catastrophic forgetting is visible. Report cost per successful task and serving shape too: one base with many small adapters is an operational advantage only if adapter switching and versioning are managed. If prompting matches the adapter on held-out data, ship prompting — it is simpler to change and roll back.

    **Follow-up they'll ask:** The adapter wins on your task but loses on general instruction following — what do you do? Lower rank or learning rate, mix in general examples, and gate release on the regression set.

??? question "When is QLoRA the right choice, and how do you check the 4-bit base did not cost you quality?"
    **Short answer:** QLoRA fits when GPU memory is the blocker for tuning a large open model; you check it by evaluating the quantized base and the finished adapter against the unquantized base on held-out cases before trusting it.

    **In depth:** QLoRA freezes the base model in 4-bit precision and trains LoRA adapters on top, so optimizer memory is spent only on the small adapter. That makes single-GPU tuning of a large model practical, but quantization is lossy: rare tokens, numbers and long-context behaviour can degrade first. So measure three things on the same held-out set — unquantized base, quantized base, and quantized base plus adapter — and look at slices, not just the average. Also decide the serving shape up front: merge the adapter for simple deployment, or keep adapters separate for swapping, and confirm the merged or quantized artefact you actually ship is the one you evaluated.

    **Follow-up they'll ask:** QLoRA training worked but serving is still slow — why? Training memory and serving latency are different problems; serving needs its own quantization, batching and KV-cache work.

??? question "How do you prepare data for supervised fine-tuning, and how much do you need?"
    **Short answer:** Quality and consistency matter more than volume: a few hundred to a few thousand clean examples that show exactly the behaviour you want, in the same format you will use in production.

    **In depth:** Each example is an input and the ideal output. Write or review outputs by hand for the first set, remove duplicates and contradictions, cover the real range of inputs including awkward ones, and keep the prompt format identical to what the app will send. Hold out a test set before training and never train on it. Start small, measure against the held-out set and against the base model with a good prompt, then add data where the failures are. If a better prompt gets you the same result, you did not need fine-tuning.

    **Follow-up they'll ask:** Can you use model-generated data? Yes, but sample and check it, because errors and bias in the generator are copied into your model.

## Fine-tuning: preference tuning, forgetting & distillation

??? question "What problem does preference tuning (DPO or RLHF) solve that supervised fine-tuning does not?"
    **Short answer:** Supervised tuning teaches the model to imitate good answers; preference tuning teaches it which of two answers is better, which shapes tone, helpfulness and safety trade-offs.

    **In depth:** Supervised fine-tuning needs one correct output per input. Many qualities are easier to compare than to write: which of two replies is clearer or safer. RLHF trains a reward model from human rankings and then optimizes the language model against it. DPO skips the separate reward model and optimizes directly on pairs of preferred and rejected answers, which is simpler and more stable to run. Both need good preference data, and both can push a model toward what raters like rather than what is true.

    **Follow-up they'll ask:** Would you start here? No, start with prompting and supervised tuning; preference tuning is for refining behaviour afterwards.

??? question "After fine-tuning, the model is better at your task but worse at everything else. What happened and how do you prevent it?"
    **Short answer:** That is catastrophic forgetting: the new data pulled the weights away from general ability. Use a smaller update, mix in general data and test broadly before shipping.

    **In depth:** Training on a narrow set for several epochs overwrites patterns that the model relied on elsewhere. Reduce the learning rate and number of epochs, prefer LoRA or other parameter-efficient methods so the base stays intact, and blend in a share of general examples. Build a regression set with tasks you care about outside the fine-tuned skill, such as safety behaviour, instruction following and formatting, and run it before and after every training run. Keep the previous model available for rollback.

    **Follow-up they'll ask:** How do you know it happened? A broad evaluation set that you ran before training, so you can compare.

??? question "What is distillation, and when would you use it to cut cost?"
    **Short answer:** Distillation trains a smaller, cheaper model to reproduce the outputs of a larger one on your task, so you get most of the quality at lower latency and cost.

    **In depth:** You run the large model on many representative inputs, check or filter the outputs, and use them as training data for a small model. It fits stable, high-volume tasks such as classification, extraction or routing, where the large model is overkill. It does not suit open-ended tasks that need broad knowledge or fresh facts. Compare the small model with the large one on a held-out set, set a quality bar in advance, and check the licence terms of the model whose outputs you train on.

    **Follow-up they'll ask:** What is the main risk? The small model inherits the large model's mistakes and is brittle outside the examples it saw.


## How models work: attention, KV cache & tokens

??? question "Explain attention in plain terms. Why does a long context cost more?"
    **Short answer:** Attention lets each token look at the other tokens and decide how much each one matters for its meaning; every token compared with every other makes the work grow roughly with the square of the length.

    **In depth:** For each token the model builds a query, and compares it with a key from every other token to get weights, then mixes their values by those weights. This is how a word like "it" picks up what it refers to. Because all pairs are compared, doubling the context roughly quadruples the attention compute, and memory grows too. Techniques such as sparse or sliding-window attention and efficient kernels reduce the cost, but long contexts are still slower and more expensive than short ones, which is why retrieval is often cheaper than pasting everything in.

    **Follow-up they'll ask:** Does a bigger context window mean the model uses all of it well? No, models often use information in the middle of a long prompt less reliably.

??? question "What is the KV cache and why does it matter when serving an LLM?"
    **Short answer:** The KV cache stores the keys and values already computed for earlier tokens so each new token does not recompute them; it speeds up generation but takes GPU memory that grows with context length and concurrent users.

    **In depth:** Without a cache, generating each token would reprocess the whole prompt. With it, the model computes only for the new token and reads the stored keys and values. The cache can become the main memory consumer on a busy server: longer prompts and more simultaneous requests mean less room for batching. This is why serving systems manage cache memory carefully, share the cache for a common prompt prefix and limit context length. It also explains why a long system prompt that repeats on every request is worth caching.

    **Follow-up they'll ask:** What do you do when memory runs out? Shorter limits, fewer concurrent requests, a smaller or quantized model, or more GPUs.

??? question "Why do token counts surprise people, and why do they affect cost and quality?"
    **Short answer:** Models read tokens, which are pieces of words, not words or characters; counts vary by language and content, and both price and context limits are measured in tokens.

    **In depth:** A common English word may be one token while a rare word, a name, code or text in some other languages splits into several, so the same message can cost noticeably more in one language than another. Whitespace and formatting also use tokens. Tokenization explains odd failures too: models struggle with counting letters or exact string manipulation because they never see individual characters. Count tokens with the provider's own tokenizer when you budget cost, set context limits or chunk documents, instead of estimating from word counts.

    **Follow-up they'll ask:** How do you estimate cost before launch? Measure real prompts and outputs with the tokenizer and multiply by the price per token.

## How models work: speculative decoding, small models & long context

??? question "What is speculative decoding, and when does it actually speed up LLM serving?"

    **Short answer:** A small draft model guesses the next tokens and the big model checks them all at once — you win when the draft is usually right, and gain nothing when it is not.

    **In depth:** Autoregressive decoding generates one token per forward pass and is memory-bandwidth bound. Speculative decoding uses a cheap draft model to propose several tokens, then the target model verifies them in a single pass and accepts the correct prefix. The speedup comes when the draft's acceptance rate is high, which is the case for easy, predictable text. It helps little on hard, unpredictable text where the draft is wrong often, or when the draft itself is slow. Done correctly it does not change the output distribution — the target model still decides. It is a serving optimisation, not a quality change.

    **Follow-up they'll ask:** Why does speculative decoding not help when the draft model is almost as big as the target?

??? question "When should you use a small language model instead of a frontier model — and what do you give up?"

    **Short answer:** Use a small model when the task is narrow, fast, cheap, or private: classification, extraction, routing, on-device. You give up broad reasoning and generality, so you need evals to prove the small model is good enough.

    **In depth:** Small models win on latency, cost per call, and anywhere data cannot leave your environment. They work for well-defined tasks with clear success criteria: routing, extraction, summarisation of known formats, first-pass triage. They lose on open-ended reasoning, novel problems, and tasks where the failure mode is subtle. The decision is empirical: run the same eval set on both and compare quality against the cost and latency saving — if the small model passes the bar, ship it and keep the frontier model for the hard cases, routing between them. Watch for silent quality decay as inputs drift.

    **Follow-up they'll ask:** How do you decide the small model is good enough?

??? question "Your agent needs a million-token context window. What breaks, and how do you manage it?"

    **Short answer:** A huge window does not mean the model uses it well — attention dilutes, cost and latency explode, and the model still forgets the middle. Manage it with retrieval, summarisation, and strict context budgets.

    **In depth:** Cost grows with context, since every token is priced and the KV cache grows with it; latency grows too, and accuracy on facts buried in the middle drops — the lost-in-the-middle effect. Long context also hides bad retrieval: stuffing everything in feels easier than retrieving well, but the model cannot attend to all of it. Manage it by retrieving first and passing only what matters, summarising history as the run goes on, setting a per-step context budget, and testing with the key fact buried at different positions, not just at the start. A million-token window is a safety net, not a design.

    **Follow-up they'll ask:** How do you test whether the model actually used the middle of a long context?
