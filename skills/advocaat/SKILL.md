---
name: advocaat
license: MIT
description: >
  Integration craft for advocaat, a small zero-dependency TypeScript client for TypeSafe System One
  models (sometimes called Decision Models) such as Jev, which answer typed questions about text,
  images, and application state with calibrated probabilities. Use when building, reviewing, or
  debugging code that calls `ask` or its tags; when writing its questions or state; when replacing
  an LLM prompt-and-parse step, keyword matching, or a brittle heuristic with a typed question; or
  when brainstorming where programmable common sense fits in an app.
---

# Build with advocaat

advocaat is a small client for TypeSafe's **Jev**, the first public **System One model**. Jev
answers typed questions about state your application supplies. State is the text, images, and
application data your code sends with a request. Jev can answer a Choice among options, a Noul (the
probability that a statement is true), a Score on levels you describe, or a Box that locates
something in an image. Each answer comes back as typed data with calibrated probabilities, for your
code to use. One call, `ask(state, questions)`, sends every question about the same state in one
request and resolves to typed answers under the same keys.

The rest of this skill is guidance: patterns that tend to produce reliable integrations. None of it
is absolute. Models change, applications differ, and edge cases exist. When a situation calls for
something else, test the alternative and use your judgment.

## Judgments from Jev, decisions in code

Integrations tend to work best when Jev makes the judgments and code decides what to do with them.
Think of each decision as a **truth table**. Jev supplies the inputs, such as "Does the customer
sound frustrated?" or "Which product is the message about?". Code holds the logic that maps those
inputs to an action.

A question that asks Jev to make the decision, such as "Should this ticket be escalated?" or "What
should the agent do next?", usually means the question is at the wrong layer. Instead, break the
decision into the judgments it depends on, and write the decision itself in code, where it's
visible and testable. Writing out the table often shows gaps in the business logic too. A
combination of judgments with no defined outcome is a design question about the system, and it is
best settled in code.

```ts
import { ask } from "advocaat";

// Judgments: things a person could tell at a glance.
const { refund, frustrated } = await ask(ticket, {
  refund: ask.chance("Does `messages` ask for money back?", {
    true: "The customer asks for a refund or a chargeback.",
    false: "The customer asks how the refund policy works, or about something else.",
  }),
  frustrated: "Does the customer in `messages` sound frustrated?",
});

// Decision: the truth table, in code. `order.paid` is a fact code already knows.
if (refund.chance > 0.7) return ticket.order.paid ? startRefund(ticket) : explainUnpaid(ticket);
if (refund.chance >= 0.3) return askToClarify(ticket);
if (frustrated.chance > 0.7) return escalate(ticket);
return reply(ticket);
```

## Live docs

The advocaat README is the source of truth for the API: tags, answer shapes, options, environment
variables, images, and the Vercel AI Gateway. The live TypeSafe docs are the source of truth for
question types, limits, and current model behavior. Read the relevant pages as part of the task.

- Install with `npx nypm i advocaat`, then read the
  [README](https://github.com/pithings/advocaat/blob/main/README.md) (or
  `node_modules/advocaat/README.md`) and the package types before writing code.
- Start the TypeSafe docs at the [documentation index](https://docs.typesafe.ai/llms.txt). Append
  `.md` to a page path to get the page as Markdown, and resolve relative links against
  `https://docs.typesafe.ai`.
- Question types: [primitives](https://docs.typesafe.ai/go/primitives.md) and each type's own page,
  [structured instructions and criteria](https://docs.typesafe.ai/go/advanced.md), and
  [images](https://docs.typesafe.ai/go/images.md).
- Models, context limits, and rate limits: [models](https://docs.typesafe.ai/go/models.md). Known
  model weak spots and their workarounds are on the
  [jaggedness page](https://docs.typesafe.ai/go/jaggedness.md).
- Architecture: [how to build with TypeSafe](https://docs.typesafe.ai/go/how-to-build.md),
  [patterns](https://docs.typesafe.ai/go/patterns.md), and
  [cookbooks](https://docs.typesafe.ai/go/cookbooks.md). The cookbook closest to your use case is a
  good starting point for a new workflow. Docs and cookbooks show the HTTP API or official SDKs;
  translate their questions into `ask` tags (see [Pick the tag](#pick-the-tag)). The questions and
  answers are the same.

If you can't reach the live docs, use the installed package's README and types, and tell the user
you did. Leave out details that depend on the version rather than guessing them.

## Workflow

1. **Start from the decision logic.** Begin with what the application will show, select, change,
   or hand off. Sketch the truth table or rules that decide it, and list the inputs they need.
   Inputs that need an understanding of language or images make good questions. Arithmetic, dates,
   exact lookups, and policy usually belong in code. Aim for every question to feed the table, and
   give every combination of answers an outcome, including the case where a Noul lands between your
   thresholds. If code alone can already make the decision reliably, tell the user.
2. **Keep all question wording in one place.** Questions, options, criteria, and thresholds are the
   parts of an integration people audit and edit most. Keeping them together in one module makes
   that easier. Questions without interpolated values can be defined once and reused in every `ask`
   call; point them at state with backticked paths. [Design the state](#design-the-state) and
   [Write the questions](#write-the-questions) describe what tends to work.
3. **Probe the live API**: send test requests as described in
   [Test with the live API](#test-with-the-live-api). Use representative cases, hard cases, and
   negative cases. Keep going until the application behaves as intended.
4. **Integrate.** A few habits help here:
   - Expose or log the exact request payload. A custom `fetch` option can log `init.body`; pass
     `compress: false` so the body stays readable JSON.
   - When a call fails, surface it as an error, not as an answer; for example, don't treat a failed
     call as a "no". `ask` rejects with an `APIError` (`status`, `body`, `requestId`) on an error
     response, and throws a `TypeError` before sending on input the API would reject, such as
     `NaN` or `Infinity` anywhere in the request, or a choice outside 2–255 options or a score
     outside 2–10 levels. Send big IDs as strings.
   - advocaat does not retry or log. Add your own retry with backoff on `429` and `529`, and a
     `signal` such as `AbortSignal.timeout(10_000)` where latency matters.
   - Keep API keys on the server. Set `TYPESAFE_API_KEY`, or `AI_GATEWAY_API_KEY` (or
     `VERCEL_OIDC_TOKEN` on Vercel) to go through the Vercel AI Gateway with the same answer
     shapes. The gateway has no images, Box, or `longContext`, and its `confidence` is computed
     locally from `probabilities`.
   - Pass options (`apiKey`, `baseURL`, `model`, `longContext`, `compress`, `provider`, `vercel`,
     `fetch`, `signal`, `headers`) as the last argument of `ask`, of a tag's criteria call, or bound
     with `ask.if(options)` and `ask.box(options)`. Pin a versioned model such as `jev-1.14.0` once
     thresholds are tuned against it, so a new release doesn't shift them. On the gateway,
     `jev-latest` and `jev-preview` map to `typesafe-ai/jev`.

If the user's request is open-ended, offer the few directions from [Cookbooks](#cookbooks) that
best serve their goal, and recommend one. If the request is concrete, build it.

## Design the state

A useful check for any question is the **human test**: could a smart person, shown only this state
and this question, answer quickly by intuition? When a question fails the test, the fix is usually
in the state, not in the wording.

- **Give what a person would look at.** That means who sent each message, the full thread rather
  than a truncated last line, names rather than raw IDs or @-mention markup, and the item the
  question is about rather than the whole catalogue. State facts your code already knows, such as
  "all messages in `replies` were sent after the refund was issued", rather than leaving the model
  to work them out again.
- **Supply facts the model may lack**, such as what an internal product name or codename refers
  to.
- **Ensure every field in the state is relevant.** Irrelevant detail clutters the context and
  reduces accuracy. A field added for one question can sway the answer to another, and the model
  can read an empty list as a signal.
- **Be mindful when truncating.** Truncate long strings only when you need to, and check that the
  cut doesn't remove context the questions need. A request holds 64k tokens (state plus all
  questions) and each question 32k. `longContext: true` raises both to 262k, but requests are
  slower and may be less accurate, so trim first.
- **Structure with named fields.** Pass a JSON object with descriptive keys as the `state` argument
  rather than a string of serialized JSON. It also lets a question refer to each part by its path,
  such as `` `ticket.messages[0].text` ``. Stable names such as `candidates.refund_policy` are
  easier to refer to than array positions. The keys of the `questions` object are for code and are
  not sent to the model.
- **Images go where text can.** A `Blob`, `File`, or `Uint8Array` with PNG or JPEG bytes works as
  the state, inside it (`{ photo }`), or in instructions and criteria. Images and Box are
  experimental and need Jev 1.13 or newer (Box: 1.14). Each place an image appears adds it to what
  the model reads.
- **Consider leaving out what no person could judge**, such as an unreadable crop or a distinction
  experts dispute. The model's answer there tends to be noise, and code will treat that noise as
  signal.

Values interpolated into a tag are sent by type. Text and numbers go into the question text.
Objects, arrays, and images go into the state under `input`, and their slot in the question becomes
the path (`` `input` ``, or `` `input[0]` ``, `` `input[1]` `` with several). Inside `ask`, the
objects of all tags share one `input` added to the state object, and a text, array, or image state
becomes `input[0]`. Bundling bare questions with tags whose objects are close to the text can
dilute the bare answers, so point them at `` `input[0]` `` or pass data as the state or in the
tags, not both. Wrap long text as `${{ message }}` to keep it in the state.

## Write the questions

Break complex judgments or decisions into their parts, and combine the answers in code with
weighted sums, boolean logic, thresholds, or other heuristics to reach the final decision. For
example, rather than asking "Is this fraud?" or "Is this spam?", ask the set of atomic questions
about what might make something fraud or spam. Each question tends to work best when it asks for
**one judgment** that a person could make at a glance.

- **Ask the concrete, observable thing.** Aim for something a person could point to: "Is a SQL
  query built by string concatenation here?" rather than "Are there SQL injection risks?".
- **One judgment per question; beware the "or".** Two conditions joined by "or" or "and" usually
  work better as two questions. Likewise, a list of rules usually works better as one question per
  rule.
- **Anchor intent to the goal.** When the judgment is about what someone wants, it helps to name
  their goal: "Which of these files does the user want copied?" rather than "Which of these names
  the main input?".
- **Name the subject directly.** "Where is the coffee mug in `photo`?" reads better than "Where is
  `target` in `photo`?" with the target defined somewhere else. Context that only one question
  needs, including an image, usually fits best in that question's instructions (the question text)
  or its criteria (the descriptions of its options, its levels, or what yes and no mean), for
  example ``ask.choice("Which logo is on `photo`?", { acme: acmeLogo, globex: globexLogo })``.
  Context that many questions share can go in the state once, and each question can refer to it by
  its exact path in backticks. When you ask the same question about many items, it usually works
  better to put each item into its own question than to give an ID the model has to look up in a
  shared list.
- **Each question is answered on its own.** Questions in a request can't see each other or each
  other's answers. Any context a question relies on belongs in the state or in that question.
- **Write plainly.** A question isn't an LLM prompt. Preambles, "consider X, Y, and Z" lists, and
  output-format instructions add noise. Descriptions of the options belong in the criteria, not in
  the question. Phrase the question so that a true answer means yes. Watch for double negatives,
  and for presuppositions such as "the next step".
- **Name the case that causes confusion.** If answers keep mixing up two outcomes, say in the
  criteria what separates them, using the specific case. For example, for "Is this a refund
  request?", note that a question about the refund policy is not a request. A vague exclusion such
  as "not other kinds of message" helps less, and can draw attention to the wrong answer.

### Pick the tag

| Judgment                          | Tag                                                        | Answer                                                               |
| --------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| Whether a statement is true       | `"Is it …?"`, ``ask.chance`…`({ true: "…", false: "…" })`` | `{ type: "chance", chance }`, the probability of yes (0–1)           |
| A yes/no you act on directly      | `` ask.if`…` ``, ``ask.if({ threshold })`…` ``             | `boolean`: `chance` strictly above `threshold` (default 0.5)         |
| One of a defined set              | ``ask.choice`…`({ a: "…", b: null })``, or `(["a", "b"])`  | `{ type: "choice", choice, confidence, probabilities }`              |
| A label you branch on directly    | ``ask.switch`…`(["a", "b"])``                              | `"a" \| "b"`                                                         |
| A position on levels you describe | ``ask.score`…`(["low …", "mid …", "high …"])``             | `{ type: "score", score, ratio, confidence, legend, probabilities }` |
| Where one thing is in an image    | `` ask.box`…` ``                                           | `{ type: "box", box: { top, bottom, left, right }, confidence }`     |

- A Choice takes 2–255 options and a Score 2–10 levels. A Score's `score` is the probability-weighted
  level from 0 and can be fractional; `ratio` scales it to 0–1. Box edges are fractions of the image
  height and width from its top-left corner, and its `confidence` can be `null`.
- `ask.choice`, `ask.switch`, `ask.score`, and `ask.chance` also take plain arguments when the
  question is built elsewhere: `ask.choice(instructions, criteria, options?)`. `ask.if` and
  `ask.box` are tags only. `ask` also accepts plain question objects
  (`type: "noul" | "choice" | "score" | "box"`). Instructions and criteria
  values can be text, JSON objects or arrays, images, or `null`.
- Awaiting a tag on its own sends it alone; inside `ask` it joins the batch.

### Criteria

- **Ask about the null case separately.** A Box always returns a location and a Choice always picks
  an option, even when nothing fits. Pair either one with a Noul in the same request that asks
  whether anything fits ("Is there a coffee mug in `photo`?", "Does `message` name any of our
  products?"), so code can tell when nothing does. As of Jev 1.14, this
  [companion Noul](https://docs.typesafe.ai/patterns/companion-noul.md) usually works better than a
  "none of the above" option.

  ```ts
  // Both tags share `photo`, so it is uploaded once.
  const { present, mug } = await ask(null, {
    present: ask.chance`Is there a coffee mug in ${photo}?`(),
    mug: ask.box`Where is the coffee mug in ${photo}?`,
  });
  if (present.chance > 0.7) highlight(mug.box);
  ```

- **Option names are sent to the model; question keys are not.** Names that describe the content
  (`refund_request`, `shipping_delay`) help the model. Positional names (`A`, `left`, `option_1`)
  give it nothing meaningful to go on and can bias the answer.
- **Keep options distinct and concrete.** Wording that options share with each other, or with the
  input, can pull probability toward those options. An option that covers several meanings is
  often worth splitting, because its probability can't tell code which meaning applied. Direction
  and magnitude usually work better as separate questions, so that the answer to one doesn't get
  mixed into the other.
- **Describe each Score level as a situation.** Each level should make sense when read on its own:
  "The customer mentions a minor inconvenience" rather than "More upset than the previous level".
  The model does not see level numbers or neighbours.
- **Describe a Noul's `false` criterion as a concrete situation**, such as "the package arrived on
  time", rather than as "not late".
- **Use a Noul per statement when more than one can be true.** A Choice picks one option, so a
  message that is both a refund request and a complaint forces it to split probability between the
  two. Separate Nouls let each one be true on its own.

## Compose requests

**Bundle questions that share state into one `ask` call.** A handy heuristic: if two calls would
send the same state with different questions, they can likely be one call. Questions are cheap and
run in parallel, and the state is read and paid for once. Awaiting tags one by one sends one
request each. See [parallel questions](https://docs.typesafe.ai/cookbooks/parallel_questions.md).

**Ask speculatively**, meaning ask a question before you know whether you'll need its answer. A
question that only matters in some cases can go in the same request as the question that
identifies the case. Ask "Is `order` a return request?" and "Which item in `order.items` is being
returned?" together, and have code read the second answer only when the first is yes. The second
question doesn't need an "if" clause, because code handles the condition. See
[speculative fan-out](https://docs.typesafe.ai/patterns/fan-out.md).

```ts
const { isReturn, item } = await ask(
  { order },
  {
    isReturn: "Is `order` a return request?",
    item: ask.choice(
      "Which item in `order.items` is being returned?",
      Object.fromEntries(order.items.map((i) => [i.name, i.description])),
    ),
  },
);
if (isReturn.chance > 0.7) startReturn(order, item.choice);
```

A second request is usually worth it when:

- code needs an answer to build the next state, fetch evidence, or choose the next options;
- a state field needed for one question measurably misleads another;
- different sets of questions need to be cached or versioned separately.

**Screen with a Noul first** when the later step costs something the first question doesn't: a
bigger state code has to fetch, an LLM call, or a person. Ask one Noul on a small state, run the
expensive step only on a clear yes, and give the unsettled band its own outcome. When the later
questions would use the same state, bundle them instead. See
[Screen with a Noul first](https://docs.typesafe.ai/patterns/noul-screen.md).

```ts
const { chance } = await ask.chance`Is the sender of ${email} waiting for a reply?`({
  true: "The sender asks a question or asks us to do something.",
  false: "A newsletter, a receipt, an automatic notice, or a thank-you that needs no answer.",
});
if (chance < 0.3) return archive(email);
if (chance <= 0.7) return setAside(email);
const account = await loadAccount(email.from);
const answers = await ask({ email, account }, triageQuestions);
```

## Read the answers

### Confidence is rarely the gate

Naive implementations often use an answer's `confidence` as the check that decides whether code
acts. Confidence measures how concentrated an answer's probability distribution is, which is not
the same as how likely the answer is to be correct. Think about what the probabilities should look
like in your use case; another calculation over `probabilities` may suit it better.

### Probabilities and thresholds

- **A probability is the likelihood that an answer is correct.** Jev isn't a calculator for
  probability problems. Ask it for judgments, and do any math on odds or probabilities in code. A
  `chance` near 0.5 usually means the state doesn't settle the question.
- **The top answer is a good default**: the Choice's `choice`, or the Score's `score` (or `ratio`).
  `ask.switch` gives the top label alone when that is all code needs.
- **0.7 and 0.3 make good starting thresholds for a Noul**: above 0.7 reads as yes, below 0.3 as
  no, and the band between means the question isn't settled, which can get its own row in the truth
  table. Read `chance` when the band matters. `ask.if` folds the band into one side, so use it with a
  threshold that fits, such as `ask.if({ threshold: 0.7 })`, when an unsettled answer should count as
  no. Adjust thresholds when the application calls for it, and be wary of over-fitting them to a
  handful of test cases.
- **Look at Score distributions.** The Score's position can get pulled toward the middle and hide
  two-peaked answers, so look at `probabilities` before deciding which value your code reads.

**Route by probability.** For each action code can take, decide how high the probability must be
before taking it. Riskier actions get higher thresholds, and an answer below the threshold gets its
own outcome, such as asking the user to clarify, instead of counting as a yes. See
[Routing by probability](https://docs.typesafe.ai/patterns/probability-routing.md).

```ts
const { known, intent } = await ask(command, {
  known: "Does the user ask to check a balance or to send money?",
  intent: ask.choice("What does the user want to do?", {
    check_balance: "See how much money is in the account.",
    transfer: "Send money to another account or person.",
  }),
});
const p = intent.probabilities[intent.choice];
if (known.chance <= 0.7 || p < 0.7) return handOff(command);
if (intent.choice === "check_balance") return showBalance();
return p > 0.9 ? confirmTransfer(command) : clarify(command);
```

## Test with the live API

Sending test requests to the live API is a great way to test questions against your data. Ask the
user for permission first. Get a budget for experimentation (TypeSafe is very inexpensive, so a
little can go a very long way), disclose what data will be sent (point out any personal or private
data), and say that their `TYPESAFE_API_KEY` (or AI Gateway key) will be used.

- Start with a few representative cases, plus hard ones and some whose answer is "no" or "nothing
  fits".
- Compare wordings by sending each variant as a separate key in one `ask` call, over the same
  state.
- Read individual answers, not only aggregates.
- Keep the exact request payload for each case so any result can be rerun.
- Check each change against cases you didn't use while tuning.

Make sure any agent that sends test requests has network access to the API endpoint.

### When an answer looks wrong

Check these, in this order:

1. the payload as actually sent;
2. the state, against the human test;
3. the options and candidates: is the right answer among them?
4. the scope of the questions: can each one be broken down into smaller judgments?
5. the wording.

If a clear question with complete state still gets an answer you're confident is wrong, check the
[jaggedness page](https://docs.typesafe.ai/go/jaggedness.md) for the model you're using. It lists
known weak spots and how to work around them. At the time of writing they include literal reading
(write the exact condition), counting, math, and numeric representations (keep them in code), date
comparison (extract parts, compare in code), multi-hop indirection (point to the relevant state),
large irrelevant state (filter first), adversarial content in state, instructions that contradict
criteria, a lean toward the first Choice option (reorder and check the answer holds), and
generation (use a generative model). If the behavior isn't listed, the TypeSafe team welcomes
examples through the channel linked on that page. In the meantime, work out an alternative approach
with the user that avoids the weak spot.

### Yellow flags

Typically, a good change is one that makes the definition clearer or improves the state. Check each
change on cases you didn't tune on. Wording written to produce a particular value is **prompt
gymnastics**, and it tends to break on new inputs and on the next model version. Some yellow flags:

- criteria that name specific test items, or that gain a clause for each failing case;
- caveats that explain away a model quirk;
- thresholds fitted to particular cases;
- tests that assert an exact probability;
- code that quietly overrides answers.

The structural fix is usually better state, a separate question, or code.

## Cookbooks

Each of these starting points combines questions to serve one goal. Ideas outside this list are
welcome.

- **Route and fill arguments.** One `ask` call identifies what the user is asking for and which
  values go in each argument. Code then calls the handler. See
  [function calling](https://docs.typesafe.ai/cookbooks/function_calling.md) and
  [intent routing](https://docs.typesafe.ai/patterns/intent-routing.md).
- **Select instead of generate.** Code finds candidate values or spans of text, `ask.choice` picks
  the intended one, and code copies or normalizes it. See
  [value extraction](https://docs.typesafe.ai/cookbooks/pre_parsed_value_extraction_cookbook.md),
  [date extraction](https://docs.typesafe.ai/cookbooks/date_extraction_cookbook.md), and
  [structure recovery](https://docs.typesafe.ai/cookbooks/autoformat.md).
- **Find and judge evidence.** Retrieve candidates and ask how relevant each one is, with one
  `ask.chance` or `ask.score` per candidate. See
  [line-by-line search](https://docs.typesafe.ai/cookbooks/semantic_find.md),
  [re-ranking](https://docs.typesafe.ai/cookbooks/rerank_typesafe.md), and
  [classifying RAG passages](https://docs.typesafe.ai/cookbooks/classifying_rag_passages.md).
- **Turn answers into data.** Score each dimension once, then let code or users change the weights
  and views. If you have labeled outcomes, the answers can become features for a model. See
  [composite scoring](https://docs.typesafe.ai/patterns/composite-scoring.md) and
  [feature discovery](https://docs.typesafe.ai/cookbooks/autoresearch_feature_discovery.md).
- **Verify and escalate.** Check claims or fields against their evidence, and send the cases that
  fail to a person or a reasoning model. See
  [citation checks](https://docs.typesafe.ai/cookbooks/citation_check.md) and
  [extraction cascades](https://docs.typesafe.ai/cookbooks/sde_cascade.md).

The TypeSafe team is constantly adding cookbooks of well-tested patterns to the live documentation.
It's a good idea to check the [cookbooks index](https://docs.typesafe.ai/go/cookbooks.md) for one
that fits the problem you're solving.
