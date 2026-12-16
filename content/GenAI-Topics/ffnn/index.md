---
icon: material/graph-outline
description: "Feed-forward neural networks explained: neurons, layers, activations, loss, backpropagation, and how FFNs sit inside modern transformer models."
---

# Feed-Forward Neural Networks (FFNN)

*Last reviewed: December 2026*

A feed-forward neural network is the simplest useful neural network: inputs
flow in one direction through layers of neurons to an output, with no loops
and no memory of previous inputs. It sounds basic, and it is — but the same
building block reappears inside every transformer, where a feed-forward
network processes each token after attention has mixed information between
tokens. If you can explain an FFNN clearly, you can explain most of how a
modern model computes. The question bank version is in
[ML Fundamentals Q&A](../../Personal-SourceCode/ML_Fundamentals_Interview_QA.md).

## The shape of the network

```mermaid
flowchart LR
    subgraph Input
      X1((x1))
      X2((x2))
      X3((x3))
    end
    subgraph Hidden["Hidden layer"]
      H1((h1))
      H2((h2))
      H3((h3))
      H4((h4))
    end
    subgraph Output
      Y((y))
    end
    X1 --> H1 & H2 & H3 & H4
    X2 --> H1 & H2 & H3 & H4
    X3 --> H1 & H2 & H3 & H4
    H1 & H2 & H3 & H4 --> Y
```

Each neuron computes a weighted sum of its inputs, adds a bias, and passes
the result through a non-linear **activation function**:

`output = activation(w1·x1 + w2·x2 + ... + bias)`

The weights are what training adjusts. A layer with many neurons computes
many different weighted sums of the same inputs, so each neuron can learn to
respond to a different pattern. Stacking layers lets later neurons combine
patterns found by earlier ones — edges into shapes, words into phrases,
features into decisions.

## Why the activation function matters

Without a non-linear activation, stacked layers collapse into a single linear
transformation: no matter how deep the network, it could only draw straight
decision boundaries. The activation is what lets the network bend.

| Activation | Shape | Where you meet it |
|------------|-------|-------------------|
| **ReLU** | Zero for negative input, identity above | Default in many vision and MLP models; cheap, but neurons can die at zero |
| **GELU** | Smooth, probabilistic gating of the input | Common in transformers |
| **SwiGLU** | Gated variant: one branch scales another | Common in recent open-weight LLMs |
| **Sigmoid / softmax** | Squashes to probabilities | Output layer for classification, not hidden layers |

## How it learns

1. **Forward pass** — inputs flow through the layers to a prediction.
2. **Loss** — a number scoring how wrong the prediction is (cross-entropy for
   classification, squared error for regression). The loss is what training
   minimises; it is related to, but not identical to, the metric you report.
3. **Backpropagation** — calculus (the chain rule) computes how much each
   weight contributed to the loss: the gradient.
4. **Gradient descent** — each weight moves a small step against its
   gradient. The **learning rate** sets the step size: too large and training
   diverges, too small and it crawls. Optimizers such as Adam adapt the step
   per weight.
5. Repeat over **mini-batches** of examples for several **epochs** (full
   passes over the data), checking performance on held-out validation data
   to catch overfitting.

Backpropagation does not decide what the network should learn — the data and
loss do that. It only assigns credit and blame efficiently, which is why
training a large network is feasible at all.

## The FFN inside a transformer

A transformer block alternates two operations: **attention**, which lets
tokens exchange information, and a **feed-forward network**, which processes
each token independently. The FFN typically expands the token vector to a
wider hidden size (often around four times wider in classic designs), applies
an activation, and projects back down. Because it is applied per token with
the same weights, it behaves like a large key–value memory of patterns the
model learned in training — a large share of a transformer's parameters live
in these FFN layers, which is why techniques such as Mixture-of-Experts
route each token to a subset of FFN "experts" instead of using all of them.
See [LLM Fundamentals](../llm-fundamentals/index.md) for how this fits the
full model, and
[Fine-tuning & LLM Internals Q&A](../../Personal-SourceCode/Fine_Tuning_Model_Internals_Interview_QA.md)
for attention and serving questions.

## What FFNNs are good and bad at

| Strength | Limitation |
|----------|------------|
| Tabular data, embeddings, classification heads | No notion of order or sequence — use attention or recurrence for that |
| Fast, parallel, easy to batch | No weight sharing across positions, unlike convolutions for images |
| Universal building block inside larger models | Needs enough data; small datasets often suit gradient-boosted trees better |
| Smooth, differentiable end to end | Deep plain stacks suffer vanishing gradients without residual connections and normalisation |

Modern networks rarely ship as a bare FFNN. They add **residual connections**
(skip paths that let gradients flow), **normalisation** (keeping activations
at a stable scale), and **dropout or weight decay** (regularisation against
overfitting). Naming those three fixes, and the problem each solves, is
usually the difference between a memorised and an understood answer.

## Interview questions

??? question "What does a single neuron compute, and why is the activation non-negotiable?"
    A weighted sum plus bias, passed through a non-linear activation. Without
    the non-linearity, any stack of layers is mathematically one linear map,
    so depth buys nothing and the network cannot model curved relationships.

??? question "Explain backpropagation without equations."
    After a prediction, we know how wrong it was. Backpropagation walks the
    network backwards asking each weight: if you had been slightly larger,
    would the error have grown or shrunk, and by how much? Those answers —
    the gradients — tell gradient descent which way to nudge every weight.
    It is bookkeeping with the chain rule, done efficiently.

??? question "Where does a feed-forward network appear in an LLM?"
    Inside every transformer block, after attention. Attention mixes
    information across tokens; the FFN then transforms each token's vector
    independently, expanding to a wider hidden layer and projecting back.
    Much of the model's parameter count — and stored knowledge — sits there.

---

## Interview deep dive

### 60-second talking points

- **"Layers of weighted sums plus non-linearity."** That one sentence, plus
  why the non-linearity matters, answers most FFNN questions.
- **"Training is credit assignment."** Loss scores the error, backpropagation
  assigns blame, gradient descent nudges weights.
- **"The FFN is half of every transformer block."** Attention communicates;
  the feed-forward network computes and stores.

### Scenario & system-design questions

??? question "Your MLP overfits a small tabular dataset. What do you change first?"
    Check the baseline first — gradient-boosted trees often win on small
    tabular data. If staying with the network: shrink hidden layers, add
    weight decay or dropout, use early stopping on validation loss, and get
    more or better features before adding depth.

### Pitfalls interviewers probe

- Saying depth alone creates expressive power, forgetting the activation.
- Confusing the loss being optimised with the business metric reported.
- Describing backpropagation as the network "learning rules" rather than
    computing gradients for an optimizer.
- Forgetting that the transformer FFN acts per token, while attention is the
    only part that moves information between tokens.

### Rapid-fire

| Q | A |
|---|---|
| Neuron computes? | Activation of weighted sum plus bias |
| Why non-linear? | Otherwise stacked layers collapse to one linear map |
| Backpropagation gives? | Gradient of the loss for every weight |
| Learning rate too high? | Loss oscillates or diverges |
| FFN in a transformer? | Per-token expand–activate–project after attention |

Next: [LLM Fundamentals](../llm-fundamentals/index.md) ·
[Embedding Models](../embeddings/index.md) ·
[ML Fundamentals Q&A](../../Personal-SourceCode/ML_Fundamentals_Interview_QA.md)
