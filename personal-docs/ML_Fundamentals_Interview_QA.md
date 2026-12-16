---
description: "ML fundamentals interview Q&A: overfitting, metrics, leakage, regularization, neural networks, gradient descent, CNNs, RNNs and transformers."
icon: material/chart-bell-curve
---

# ML Fundamentals — Interview Q&A

*Last reviewed: November 2026*

AI engineer interviews often start with the basics of machine learning before moving to LLMs. These answers give the short version first, then the reasoning and a follow-up to expect.


## Core: overfitting, bias-variance & metrics

??? question "What is overfitting, how do you detect it, and what do you do about it?"
    **Short answer:** Overfitting is when a model learns the training data, noise included, and does worse on new data; you see it as a growing gap between training and validation performance.

    **In depth:** Training error keeps falling while validation error stops improving or rises. Fixes include more or better data, a simpler model, regularization, early stopping, dropout for neural networks, and data augmentation. The reverse problem, underfitting, shows as poor performance on both sets and calls for a more expressive model or better features. Always judge on data the model has not seen, and keep a final test set that you use only once.

    **Follow-up they'll ask:** Which would you try first? More data or a simpler model, because both address the cause directly.

??? question "Explain the bias-variance trade-off."
    **Short answer:** Bias is error from a model that is too simple to capture the pattern; variance is error from a model so flexible that it changes a lot with the particular training sample. Reducing one tends to raise the other.

    **In depth:** A linear model on a curved relationship has high bias: it is consistently wrong in the same way. A very deep tree has high variance: small changes in the data give a different model. The aim is the level of complexity where total error on new data is lowest. Ensembles help: bagging reduces variance by averaging many models, and boosting reduces bias by fitting the remaining errors step by step. More data lowers variance without raising bias.

    **Follow-up they'll ask:** How do you tell which one you have? High training error means bias; a big train-validation gap means variance.

??? question "Precision versus recall: how do you decide which matters more?"
    **Short answer:** Precision is how many of the items you flagged were right; recall is how many of the real cases you caught. Choose by the cost of each kind of mistake.

    **In depth:** Where a missed case is costly, such as screening for a serious disease or detecting fraud for manual review, favour recall and accept more false alarms. Where a false alarm is costly, such as automatically blocking a customer's payment or sending a legal notice, favour precision. The threshold on the model's score moves you along the trade-off, so the decision is made by choosing a threshold with the business, not by the model. F1 combines the two, but only when you value them equally, which is rarely true.

    **Follow-up they'll ask:** What is the precision-recall curve for? It shows the trade-off at every threshold and is more informative than accuracy on imbalanced data.

## Core: class imbalance, leakage & validation

??? question "Only 1% of transactions are fraud. Why is 99% accuracy meaningless, and what do you do instead?"
    **Short answer:** A model that always says "not fraud" is 99% accurate and useless; use precision, recall and the precision-recall curve, and handle the imbalance in training or in the threshold.

    **In depth:** Accuracy is dominated by the majority class. Evaluate with metrics that focus on the rare class and choose a threshold from the cost of missed fraud against the cost of review. To help training, try class weights, resampling, or models that handle imbalance well, and gather more examples of the rare class. Be careful to resample only the training data and never the validation or test sets, which must reflect the real mix.

    **Follow-up they'll ask:** Is oversampling always good? No, copying rare examples can cause overfitting to them; check on untouched validation data.

??? question "What is data leakage and what are common examples?"
    **Short answer:** Leakage is when information that would not be available at prediction time gets into training, so results look great and then fail in production.

    **In depth:** Common causes: a feature built from the outcome or from something that happens after it, such as a "refund issued" field when predicting churn; preprocessing like scaling or imputation fitted on the whole dataset before splitting; duplicates or the same customer in both train and test; and random splits on time-ordered data so the model sees the future. Prevent it by splitting first, fitting every transformation on the training part only, splitting by time or by entity where that matches use, and asking of each feature whether it exists at the moment of prediction.

    **Follow-up they'll ask:** How would you notice it? Results that are too good, or one feature with suspiciously high importance.

??? question "When is cross-validation the right tool, and when does it mislead?"
    **Short answer:** Cross-validation gives a steadier estimate when data is limited by training and testing on several different splits; it misleads when rows are not independent, as in time series or grouped data.

    **In depth:** In k-fold validation each part of the data is held out once, and you average the scores, which also shows the spread. Use stratified folds for imbalanced classes. For time series use forward-chaining splits that always train on the past and test on the future. For several rows per customer or patient, split by that group so one person never appears in both sides. Keep a separate final test set for the last check, and do not tune repeatedly against it.

    **Follow-up they'll ask:** Do you use it for large datasets? Often a single validation split is enough and far cheaper.

## Core: regularization & deployment gaps

??? question "What is regularization, and how do L1 and L2 differ?"
    **Short answer:** Regularization adds a penalty on model complexity to reduce overfitting; L2 shrinks all weights smoothly and L1 pushes some weights to exactly zero.

    **In depth:** L2 (ridge) penalizes the squared size of weights, which spreads influence across correlated features and keeps them small. L1 (lasso) penalizes the absolute size, which tends to remove features and so acts as feature selection, giving sparser and easier to explain models. The strength of the penalty is a hyperparameter set with validation data. Features should be on a similar scale first, or the penalty treats them unevenly. Other forms include dropout, early stopping and limiting tree depth.

    **Follow-up they'll ask:** When would you choose L1? When you expect only a few features to matter, or you want a smaller, interpretable model.

??? question "A model has a good AUC but performs badly once deployed. What could be wrong?"
    **Short answer:** AUC measures ranking, not whether scores are calibrated or the chosen threshold suits the business; the data may also differ from what the model was tested on.

    **In depth:** Check these in order. The threshold: AUC does not say where to cut off, and the right cut-off depends on costs. Calibration: a score of 0.8 should mean about 80% of such cases are positive if people or systems use the score as a probability. Data shift: the live inputs may differ from the test data, or the class mix may have changed. Leakage: the test result may have been too optimistic. Finally, measure the metric the business cares about, such as cost saved or cases caught, on live traffic or a shadow run before judging the model.

    **Follow-up they'll ask:** How do you fix poor calibration? Recalibrate with a method such as Platt scaling or isotonic regression on held-out data.

## Core: self-supervised & reinforcement learning

??? question "What is self-supervised learning, and why is it the reason LLMs exist at scale?"

    **Short answer:** Self-supervised learning trains a model on unlabeled data by inventing the labels from the data itself — hide part of the input and ask the model to predict it — which removes the labelling bottleneck entirely.

    **In depth:** Supervised learning needs humans to label every example; self-supervised learning creates its own supervision signal from the raw data, and the error is the training signal. For language models the classic task is next-token prediction — given the words so far, predict the next word — and for earlier BERT-style models it was masked-word prediction, hiding a word and guessing it from context. The task itself is not the point; the representations the model builds to solve it are. Train once on a huge unlabeled corpus, then adapt the result: fine-tune it, align it with human feedback, or prompt it — almost all of the model's knowledge comes from this pretraining stage, while fine-tuning mostly teaches format and behaviour, not new facts. Example: train on "The capital of France is blank" and the model must learn geography to predict "Paris"; do that billions of times over books, code and web pages, and the model absorbs a working model of the world with no labels required. Limits: self-supervision learns what is in the data, including its biases, errors and staleness; it does not verify facts and cannot learn what never appears in the corpus, which is why grounding through RAG and evals still matter after pretraining.

    **Follow-up they'll ask:** If pretraining teaches the facts, what does fine-tuning actually add? Mostly format and behaviour — how to answer, follow instructions and match the product's style — not new knowledge.

??? question "What is reinforcement learning, and where does it show up in building LLMs?"

    **Short answer:** Reinforcement learning is learning by trial and error from rewards — an agent takes actions, receives a reward signal, and updates its policy to maximise total reward — and in LLMs it is the alignment step, RLHF.

    **In depth:** The loop is agent, action, environment, reward, update the policy, repeated millions of times; the policy is what the agent learns and the reward is the only feedback about what "good" means. The core tension is exploration versus exploitation: try new actions that might be better, or stick with what already works — good RL balances the two, for example by decaying exploration over time. In LLMs, RL shows up mainly as RLHF, reinforcement learning from human feedback: humans rank model answers, a reward model learns what humans prefer, and the LLM is optimized against that reward model, classically with PPO and increasingly with simpler methods such as DPO or reinforcement fine-tuning with verifiable rewards, like whether the code passes the tests. The base model provides capability; RLHF shapes behaviour. Example: a model trained with RLHF learns to give helpful, harmless answers because human rankings rewarded those — but the same mechanism can go wrong: if the reward model prefers long answers, the LLM learns to pad everything, optimizing the reward rather than the real goal. That failure is called reward hacking, and mitigation includes better reward design, verifiable rewards where possible, KL penalties that keep the model close to its starting point, and human evals that check the real goal rather than the proxy.

    **Follow-up they'll ask:** Your RLHF model has become sycophantic — agreeing with the user even when wrong — what happened? The reward model learned that agreement scores well, so the policy optimized for approval; fix the reward signal and check against human evals of correctness, not just preference.


## Neural network basics: networks & neurons

??? question "What is a neural network, in plain words?"

    **Short answer:** A function built from layers of small units, where each unit takes numbers in, weighs them and passes one number on. Training adjusts the weights until the output is useful.

    **In depth:** The input is numbers: pixels, word vectors, a row of a table. Each layer turns the previous layer's numbers into new ones, and the last layer gives the answer, such as a class or a price. Nothing in the structure says what the answer should be. The weights start random, and training nudges them, thousands of times, so the answers on known examples get closer to the right ones.

    **Follow-up they'll ask:** Why "deep"? More layers let it build simple features first and combine them into richer ones, for example edges, then shapes, then objects.

??? question "What does a single neuron compute, and why do we need an activation function?"

    **Short answer:** It multiplies each input by a weight, adds them up with a bias, and passes the total through an activation function. Without the activation, a stack of layers would collapse into one linear function.

    **In depth:** The weighted sum is a straight-line relationship. Two straight lines combined are still one straight line, so ten layers without activations could not learn anything a single layer could not. A non-linear activation, such as ReLU (zero for negatives, the number itself for positives), is what lets layers bend the relationship and learn curves, interactions and thresholds.

    **Follow-up they'll ask:** Why is ReLU so common? It is cheap to compute and, for positive inputs, it does not squash the signal the way older S-shaped activations did.

## Neural network basics: loss, gradient descent & backpropagation

??? question "What is a loss function, and how is it different from the metric you report?"

    **Short answer:** The loss is the number training tries to push down; the metric is the number people care about. They are often different because the loss has to be smooth enough to optimize.

    **In depth:** Training needs to know which way to move each weight, so the loss must change smoothly. Accuracy jumps from right to wrong and gives no direction, so classifiers train on cross-entropy loss and are judged on accuracy, precision or recall. A model can lower its loss while the metric stays flat, which is a signal that the loss and the goal have drifted apart.

    **Follow-up they'll ask:** What would you check first if the loss falls but the metric does not move? Whether the loss matches the real goal, whether the classes are imbalanced, and whether the validation set looks like production data.

??? question "Explain gradient descent. What does the learning rate do?"

    **Short answer:** Gradient descent repeats one step: work out which direction makes the loss smaller, and move the weights a little that way. The learning rate is how big that step is.

    **In depth:** Picture standing on a foggy hill and feeling which way is downhill under your feet. The gradient is that slope, and each step goes against it. Too large a learning rate overshoots the bottom and the loss bounces or blows up; too small a rate makes progress slow enough to look stuck. Many teams start with a recommended default, then lower the rate as training goes on.

    **Follow-up they'll ask:** Does it find the best possible weights? Not guaranteed: it finds a place where the loss stops falling, and in large networks that is usually good enough.

??? question "What does backpropagation do, and what does it not do?"

    **Short answer:** Backpropagation computes how much each weight contributed to the error, by working backwards through the layers with the chain rule. It does not change the weights itself: the optimizer does that with the numbers it produces.

    **In depth:** A training step has three parts. The forward pass runs the input through the network and gives a prediction; the loss compares it with the right answer; backpropagation then passes the error backwards and gives every weight its own gradient. The optimizer, plain gradient descent or something smarter, takes those gradients and updates the weights. Mixing up backpropagation with the learning algorithm is a common slip.

    **Follow-up they'll ask:** Why is it efficient? It reuses the values from the forward pass instead of recomputing, so the cost is about the same as one more forward pass.

## Neural network basics: batches, vanishing gradients & explaining learning

??? question "Epoch, batch and iteration: what is the difference, and why use mini-batches?"

    **Short answer:** An epoch is one pass over the whole training set, a batch is the group of examples used for one weight update, and an iteration is one such update. Mini-batches give a good gradient estimate without waiting for all the data.

    **In depth:** With 100,000 examples and a batch of 100, one epoch is 1,000 iterations. A single example gives a noisy gradient; the full data set gives a precise one but is slow and may not fit in memory. A mini-batch is the compromise, and a bit of noise even helps the weights escape poor spots. Batch size also affects memory, speed and how high the learning rate can go.

    **Follow-up they'll ask:** What happens if the batch is very large? Each step is steadier but you take fewer of them per epoch, and you usually need to retune the learning rate.

??? question "What are vanishing gradients, and how do modern networks avoid them?"

    **Short answer:** In a deep network the error signal can shrink as it travels back through the layers, so the early layers barely learn. Better activations, residual connections, normalization and careful initialization keep the signal alive.

    **In depth:** Backpropagation multiplies many small numbers together, and a product of many numbers below one tends towards zero. Using ReLU-style activations, adding skip connections that let the signal bypass a layer, normalizing the numbers between layers and starting the weights at a sensible scale all keep the gradient usable. The opposite problem, exploding gradients, is handled by clipping the gradient to a maximum size.

    **Follow-up they'll ask:** How would you notice it? Loss that barely moves, and early layers whose weights stay almost unchanged.

??? question "How would you explain how a neural network learns to someone with no maths background?"

    **Short answer:** It is like a student marking practice papers: it guesses, sees how wrong it was, adjusts what it pays attention to, and repeats with thousands of examples until the guesses are mostly right.

    **In depth:** Say the three steps in everyday words: guess, measure how far off the guess was, adjust. Use one concrete example, such as learning to tell cats from dogs in photos, and avoid the words gradient and derivative until the listener asks. Then be honest about the limits: it learns patterns in the examples it was shown, so unusual cases it has never seen can fool it.

    **Follow-up they'll ask:** Is it really learning like a person? It improves at a task from examples, but it does not understand in the human sense, and it can be confidently wrong.


## Deep learning next steps: CNNs, pooling & transfer learning

??? question "What does a convolutional layer do, and why is it good for images?"

    **Short answer:** A convolutional layer slides a small set of weights, called a filter, across the image and records how strongly each patch matches it. The same filter is reused everywhere, so the layer finds a pattern wherever it appears.

    **In depth:** Early filters tend to pick up simple things such as edges and corners, and later layers combine them into shapes and then whole objects. Reusing one small filter across the image means far fewer weights than a layer wired to every pixel, and it builds in a sensible assumption: a cat is a cat whether it is in the left or the right of the picture.

    **Follow-up they'll ask:** Why not a plain fully connected layer? It would need a weight for every pixel pair, which is huge, and it would have to learn the same pattern again at every position.

??? question "What are pooling and stride, and what do they buy you?"

    **Short answer:** Both shrink the picture as it moves through the network. Stride is how many pixels a filter jumps each step; pooling replaces each small window with one number, often the biggest, so later layers see a smaller, summarised version.

    **In depth:** Shrinking the image cuts the compute and memory needed, and it makes the result less sensitive to exactly where a feature sat, since a small shift often leaves the pooled value the same. The cost is lost detail, which is why tasks that need precise positions, such as outlining objects, keep more resolution or add the detail back later.

    **Follow-up they'll ask:** Is pooling still used? Many modern designs shrink with strided convolutions instead, and finish with a global average, but the idea of summarising is the same.

??? question "Why did transfer learning change how people build image models?"

    **Short answer:** A network trained on a large, general image set has already learned useful building blocks, such as edges and textures. Starting from it and adjusting for your task needs far less data and time than training from scratch.

    **In depth:** The usual recipe is to keep the early layers, replace the last layer with one for your classes, and train that first, then optionally unfreeze more layers with a small learning rate. It works best when your images are reasonably like the original set. If they are very different, such as medical scans, fewer of the old layers help and more of them need retraining.

    **Follow-up they'll ask:** What can go wrong? A large learning rate can wipe out what the old layers knew, so the fine-tuning rate is kept small.

## Deep learning next steps: RNNs, LSTMs & transformers

??? question "What problem do recurrent networks solve, and what goes wrong with a plain one?"

    **Short answer:** Recurrent networks read a sequence one step at a time and carry a hidden state forward, so each step can use what came before. A plain one forgets long-range information because the signal fades over many steps.

    **In depth:** Text, audio and sensor readings all have order, and a normal feed-forward network treats every input as unrelated. A recurrent network reuses the same weights at each step and passes its summary of the past along. Training sends the error back through every step, which is where the vanishing-gradient problem returns: after a long stretch the early words have almost no influence.

    **Follow-up they'll ask:** How long a gap can a plain one handle? Only a few steps in practice, which is why gated versions were invented.

??? question "How does an LSTM keep information for longer, and why did transformers largely replace it?"

    **Short answer:** An LSTM adds a separate memory lane controlled by gates that decide what to write, keep and read, so useful information can travel many steps without fading. Transformers took over because they look at the whole sequence at once and train much faster in parallel.

    **In depth:** The gates are small learned switches. Because the memory lane changes only a little at each step, the error signal can flow back along it. Even so, an LSTM still reads word by word, so training cannot be spread across the sequence, and very long dependencies stay hard. Attention lets any position look directly at any other, which is the main reason it won out for language. LSTMs and similar models are still used where data arrives as a stream or compute is tight.

    **Follow-up they'll ask:** When might you still pick one? Small devices, streaming data and small datasets.

## Deep learning next steps: optimizers & batch normalization

??? question "SGD versus Adam: how do they differ, and which would you choose?"

    **Short answer:** SGD moves every weight by the same learning rate times its gradient, often with momentum. Adam keeps a running average of each weight's gradients and their size, and scales each step per weight, so it usually trains faster with less tuning.

    **In depth:** Adam is a sensible default for transformers and for quick experiments. Well-tuned SGD with momentum is still common for image models and sometimes generalises a little better, but it is more sensitive to the learning rate and its schedule. Whatever the optimizer, the learning rate matters most, and many setups warm it up at the start and lower it later.

    **Follow-up they'll ask:** What is momentum? A running average of past gradients that smooths the path, like a ball rolling downhill rather than stopping at each bump.

??? question "What does batch normalization do, and when is it a poor fit?"

    **Short answer:** It rescales the numbers inside a layer, using the mean and spread of the current mini-batch, so each layer receives inputs on a steady scale. That lets you train deeper networks faster and with a larger learning rate.

    **In depth:** At test time there is no batch to measure, so the layer uses averages collected during training. It behaves poorly with very small batches, where the statistics are noisy, and with sequences of varying length. Layer normalization, which works on each example alone, is the usual choice in transformers for that reason.

    **Follow-up they'll ask:** Is it a regularizer? It has a mild one as a side effect, because the batch noise changes what each example sees.

## Deep learning next steps: papers, reproduction & explaining models

??? question "How do you read a machine-learning paper efficiently when you are short on time?"

    **Short answer:** Read the abstract, the figures and the conclusion first to get the claim, then the method and the results tables to judge it, and leave the proofs and appendix for last or skip them.

    **In depth:** Ask four things as you go: what problem is it solving, what is new compared with the closest earlier work, what evidence supports it, and what the authors admit it does not do. Check what it was compared against and on which data. Write two or three sentences in your own words afterwards; if you cannot, you have not understood it yet.

    **Follow-up they'll ask:** How do you judge whether to trust it? Look for ablations, more than one dataset, shared code, and gains larger than the run-to-run noise.

??? question "How would you try to reproduce a result from a paper, and what do you do when you cannot?"

    **Short answer:** Start from the authors' code if it exists, run it unchanged on their data to match their number, and only then change things. If you cannot match it, hunt for the difference one setting at a time.

    **In depth:** Common culprits are a different data split, preprocessing, random seed, library version or an unreported setting such as the learning-rate schedule. Run it several times so you know how much the number moves by chance. If it still does not match, say so plainly: report what you ran, what you got and what you tried, rather than quietly adjusting until it looks right.

    **Follow-up they'll ask:** What if there is no code? Rebuild from the description, start with a small version, and note every guess you had to make.

??? question "How would you explain a trained model's behaviour to a non-expert, honestly?"

    **Short answer:** Describe what it was trained to do, what data it learned from, how well it does on cases it has not seen, and where it tends to fail, using examples rather than formulas.

    **In depth:** Tools such as feature importance or example-based explanations can show what a prediction leaned on, but they describe the model's behaviour, not a reason in the human sense, so say that. Show a few correct cases and a few mistakes, give one honest accuracy figure with what it was measured on, and name the situations where a person should double-check the output.

    **Follow-up they'll ask:** Should you share the uncertainty? Yes, a range or a confidence level is more honest than a single confident-looking number.
