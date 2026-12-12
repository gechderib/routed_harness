# Design

A Pi plugin that picks a model and reasoning effort before every LLM call, from a readable policy,
and prices each switch before making it. Platform: Pi `@earendil-works/pi-coding-agent` 1.8.0,
run through Harbor 0.28.0 with its `pi` agent adapter (`eval/routed_pi.py` subclasses it only to
load the plugin).

```
Pi events -> signals -> engine -> cost estimate -> POLICY -> model + effort -> Pi
                                                              \-> trace line, receipt, /route
```

Only `src/index.ts` imports Pi. Signals, engines, cost, policy and trace are pure functions, so any
decision can be replayed from its trace line (`npm run replay`).

## Engines and policy

Every engine implements `suggest({signals, current, pool, taskText}) -> {model, effort, confidence,
reason}`. `heuristic` uses no LLM and never reads task text: it scores trouble from failed tests and
commands, repeated edits and stalled turns. `llm-judge` asks the cheap model once per user message and
abstains (confidence 0) on any failure. The engine's answer is advice. `policy.yaml` holds every
threshold and `src/policy/decide.ts` applies them in the order [POLICY.md](POLICY.md) lists; the
sensitive-path floor runs last, so neither an engine nor task text can go under it. A test
(`tests/policy-doc.test.ts`) fails if a rule id exists in the code and not in POLICY.md, or the
reverse.

## Switch cost

Before each call the estimator (`src/cost/estimator.ts`) prices staying and switching:

```
warm stay = prefix x share x cache_read + (prefix x (1 - share) + appended) x input + out x output
cold stay = (prefix + appended) x cache_write                                       + out x output
switch    = (prefix + appended) x cache_write(candidate)               + out x output(candidate)
```

`prefix` is the previous call's reported input plus output (on the first call, the request's size).
`appended` is tool output added since, at 4 characters per token. `out` is the session's median
output. The cache is warm only if the last call was on the same model, ended inside the provider's
cache lifetime, Pi has not compacted, and the provider did not report zero cached tokens on its
last call. `share` is the part of the prefix the last call actually read from cache (1 before any
observation): Gemini's implicit cache returned 20% to 71% of the prefix in my traces, not all of
it. Prices and lifetimes are in `pricing.yaml`. The estimate is logged with the decision, the
provider's cached, uncached and output tokens after the call; `npm run estimates` compares them.

When a switch pays, at the list prices here (cheap $0.25 in, $0.025 cached, $1.50 out; strong $1.50,
$0.075, $7.50), for a 60,000-token prefix and 300 output tokens:

| Move | Staying costs | Switching costs | Pays back |
|---|---|---|---|
| Down, strong cache fully warm | $0.0068 | $0.0155 (2.3 times dearer) | after 2 more calls |
| Down, strong cache 70% warm (as observed) | $0.0324 | $0.0155 | at once |
| Down, cache cold (idle, compaction) | $0.0923 | $0.0155 | at once |
| Up, cheap cache fully warm | $0.0020 | $0.0923 (47 times dearer) | never on price: it buys quality |

## Two levels of routing

| | Between LLM calls | Sub-task (`delegate_subtask`) |
|---|---|---|
| Context received | Pi's whole conversation, rebuilt by Pi | Only a written spec: goal, files, known facts, constraints, done-when |
| Cost | Prefix re-billed as a cache write on the new model | Cold start on the spec alone; parent history not sent |
| Policy | All rules | Default sub-task model, raised to the parent's floor |

## What a switch loses, and compaction

A model switch loses the warm cache and the previous model's thinking blocks, which Pi drops when it
rebuilds the request; both are listed in the trace record (`loses`). Changing effort on the same
model also resets the cache on Gemini (documented; all four effort changes in the held-out runs
read 0 cached tokens) and is assumed to elsewhere. Compaction replaces
the history with a summary, so it is treated as a cache reset: the next estimate is cold, and the
compaction request itself never changes model (`direct-stays`).

The plugin never changes the request Pi builds; a test fails if `src/index.ts` ever handles
`before_provider_request`. That needed a design, because Gemini refuses tool calls another model
made inside the current turn (HTTP 400, also between two Gemini models and on Google's
OpenAI-compatible endpoint) yet accepts them from earlier turns. So a switch onto a Gemini model is
only made on a call that opens a turn (rule `switch-waits-for-turn`). When a tool result makes
such a switch due, the router opens a turn itself with one user message (`context.handoff_note`)
sent through Pi's own message API. Pi appends it like any user message, so nothing before it
changes. Probes and a plugin run: `2026-12-11_turn-boundary/`.

## Does a model change take effect at the next call?

Yes. Pi calls `route()` before every request and sends it to the model returned. Tested with a probe
extension that sends the first N requests to model A and the rest to model B, read from Pi's
assistant messages (`2026-12-08_gemini-then-nemotron_switch-works`), and seen with the current pool
in `2026-12-11_turn-boundary` (record 2: Flash-Lite, then Hydrogen on the next call).

## Run signals and provider trouble

Step up needs two of four signals (failed commands, failed test runs, repeated edits to one file,
turns without progress). Step down needs three clean turns, a confident engine and a payback within
six calls, or a cold cache. Two refused calls (429, 503) in a row move the retry to a backup model
on another provider unless a floor forbids it; the router returns once the first model has not
refused a call for five minutes. Where `pricing.yaml` lists a per-minute limit (free tiers), requests
wait to stay under it (`src/pace.ts`); the held-out runs set none.

## What the engineer sees

One line when the model changes; `/route` explains the latest decisions with rule ids; `/route off`
pins Pi to the strong model; `/route receipt` and the end-of-task receipt show the model mix, cost,
cache hit rate and an estimate, labelled as one, of the cost had the task stayed pinned.
