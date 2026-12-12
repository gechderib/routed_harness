# Failures

What went wrong in the held-out runs of 12 December 2026, set against the forecasts in
[PREDICTIONS.md](PREDICTIONS.md) (unchanged since the interim). Every number comes from a file
under `runs/` or `traces/`; `RESULTS.md` is built from the same files by `npm run collect`.

The runs: five tasks from [HELDOUT.md](HELDOUT.md), three configurations, one task at a time, one
run each, policy 1.5.0, a paid Gemini key. No call was refused by a provider and no task ended with
a Harbor error, so nothing was re-run.

## The result in one line

Best passed the same two tasks as A and cost 2.4 times as much ($5.16 against $2.15). B passed
none. The router did not pay for itself on these tasks.

| Task | A | Best | B |
|---|---|---|---|
| `copier-org__copier-2646` | pass, $0.57, 65 calls | pass, $1.48, 132 calls | fail, $0.08 |
| `nesquena__hermes-webui-330_interface` | fail, $0.59, 55 calls | fail, $1.46, 64 calls | fail, $0.03 |
| `olofk__fusesoc-776_interface` | pass, $0.31, 39 calls | pass, $0.17, 23 calls | fail, $0.02 |
| `pyinfra-dev__pyinfra-1679_interface` | fail, $0.32, 29 calls | fail, $0.67, 43 calls | fail, $0.03 |
| `sigma67__ytmusicapi-909_interface` | fail, $0.36, 42 calls | fail, $1.37, 83 calls | fail, $0.08 |

Source: `runs/summary.json`.

## Forecasts against what happened

| Scenario | Forecast | Happened in the held-out runs? | Evidence | Squared error |
|---|---|---|---|---|
| `reviews-never-answered`: a step up is refused with a 400 about replayed tool calls | 0.40 | No. Nine model switches (six onto the strong model), none refused | `traces/best/*/decisions-*.jsonl`: 0 refused calls in 345; `runs/summary.json` `refusedCalls: 0` | 0.160 |
| `strong-model-slow-down`: a strong-model call is refused with a 429 while more than one agent process uses the key | 0.70 | No. Tasks ran one at a time on a paid key; no 429 in any of the 704 calls | `runs/summary.json` `refusedCalls: 0` for A, B and best | 0.490 |
| `meter-that-lied`: the plugin's recorded cost differs by more than 10% from the provider's usage report | 0.35 | No. The two figures agree to four decimal places on all five tasks | `listCostUsd` against `reportedCostUsd` summed per task in `traces/best/*/decisions-*.jsonl` | 0.1225 |

**Brier score: (0.160 + 0.490 + 0.1225) / 3 = 0.2575.** Saying 0.5 to everything would have scored
0.25, so my forecasts were slightly worse than no forecast. All three failures I predicted stayed
away, and my average forecast was 0.48: I was too pessimistic about the failures I had thought of.

## Why each forecast missed

All three forecasts were for failures that did not occur in the committed runs. Each missed for a
different reason. In short:

| Scenario | Mechanism of the failure | What removed it | Still possible when |
|---|---|---|---|
| `reviews-never-answered` | Gemini rejects a request whose current turn holds tool calls it did not sign (HTTP 400; Pi does not retry) | The router switches only when a new turn has opened | The floor forces a switch in mid-turn, or Pi fails to deliver the note (KNOWN_GAPS 18) |
| `strong-model-slow-down` | Several processes spend one key's quota; Google answers 429 "quota exceeded", which Pi treats as final | A paid key and one task at a time. Nothing in the plugin | Tasks run in parallel on one key, or on any free tier (KNOWN_GAPS 6) |
| `meter-that-lied` | A usage field read under the wrong name records zero tokens | Pi's normalised usage fields were filled on every Gemini call | A provider whose fields Pi maps differently; the Groq backup was never called, so it is unchecked |

### `reviews-never-answered`: forecast 0.40, did not happen

- **Why it did not happen.** After forecasting I found the exact condition for the refusal: Gemini
  checks who made the tool calls only inside the current turn. The router now switches onto a
  Gemini model only when a new turn has opened (rule `switch-waits-for-turn`). All nine switches
  were made that way and none was refused, on histories of 11,000 to 190,000 tokens
  (`traces/best/*/decisions-*.jsonl`, records with action `switch_model`).
- **Where my reasoning was off.** I gave the fix a 0.6 chance of being in and working, and 0.8 for
  the failure otherwise. The fix was in and verified in probes on 11 December, before the runs
  (`eval/probes/results/2026-12-11_turn-boundary/`), so by run time the right number was about
  0.1. PREDICTIONS.md is read as committed at the interim, so I could not lower it.
- **What it cost instead.** The fix is the cause of unpredicted failure 1 below. I removed a
  failure that ends a task and got one that lengthens a task.

### `strong-model-slow-down`: forecast 0.70, did not happen in the committed runs

- **Why it did not happen.** Two decisions made after the forecast, neither of them in the plugin:
  I bought a paid key, and I ran the three configurations one after another with one task at a
  time. With one process on the key and no free-tier quota, no call was refused in 704.
- **Why it did happen once, in a discarded attempt.** On 11 December I started the held-out tasks
  on a free-tier key with A and B running at the same time. Three things combined:
  1. I had measured the strong model's per-minute limit (5 requests) but not its daily limit,
     which turned out to be 20 requests. One task on the strong model uses 29 to 65.
  2. Two Harbor jobs shared the key, which is the scenario's own cause.
  3. Pi 1.8.0 does not retry Google's quota 429 (the message contains "quota exceeded", which Pi
     treats as final), so the first refusal ended the task.
  I stopped that attempt, deleted its output and re-ran everything. No run file exists for it, so
  the score above does not count it; counting it would give a squared error of 0.09 and a Brier
  score of 0.124.
- **Where my reasoning was off.** The 0.70 was right about the plugin (it still has no shared
  request budget, KNOWN_GAPS 6) and wrong about me: I did not allow for removing the cause by
  changing how the runs were made. The forecast described a hazard; the score measures an
  outcome after mitigation.

### `meter-that-lied`: forecast 0.35, did not happen

- **Why it did not happen.** The plugin reads Pi's normalised usage fields (`input`, `cacheRead`,
  `cacheWrite`, `output`), and on Gemini those were filled on every call. Recorded and reported
  cost agree to four decimal places on all five tasks.
- **Where my reasoning was off.** My worry came from a probe where five cheap-model calls reported
  zero cached tokens. The likelier explanation is a real cold cache: those prefixes (2,100 to 2,732 tokens)
  were at or under the size where I later saw Gemini's implicit cache begin to hit (about 2,600
  tokens, CLAIMS 9). I priced an unexplained observation as a possible reader fault at 0.35
  instead of probing it further first.
- **What the check does not cover.** `reportedCostUsd` is what Pi computes from the provider's
  token counts with its own price table. Agreement shows the token fields are read correctly; it
  does not show that list prices match the bill. The three configurations total $7.57 at list
  prices, which I have not reconciled with Google's billing page (KNOWN_GAPS 1).

### Why I predicted the wrong failures

- **All three forecasts were about the provider refusing or misreporting.** None was about the
  router's own behaviour on a long task. My probes were a few thousand tokens long, so they showed
  me provider errors and never showed a step-down loop or a 132-call task.
- **The three were not independent.** Each one depended on the key and on how I ran the tasks. One
  decision (paid key, in sequence) moved two of them towards zero at once. Three forecasts that
  share a cause carry less information than three numbers suggest.
- **I forecast hazards, then mitigated them.** For the two I worked on between the interim and the
  runs, the forecast was already stale when the runs started. In hindsight, a forecast of
  "happens given the mitigation I plan" would have been about 0.1, 0.2 and 0.2. That is not a
  score I claim; the score is 0.2575.
- **What I would forecast now**, for a next set of tasks with this code: handoff note sent with no
  switch following, 0.9; step down on the last call of a task, 0.6; task cost reaching the $1.50
  ceiling, 0.5; a refused switch, 0.05.

## Failures I did not predict

These cost more than any of the three I forecast. Matched to my scenarios where one fits:

| Failure seen | Scenario in PREDICTIONS.md |
|---|---|
| 429 on the strong model with two jobs on one key (discarded attempt, no run file) | `strong-model-slow-down`: fits |
| 1. Handoff note sent with no switch following | None fits. Related to `reviews-never-answered`: it is the cost of the fix for that failure |
| 2. Step downs on the last call | None |
| 3. Cheap start on tasks the cheap model cannot solve | None |
| 4. Effort raised soon after a step up | None |
| 5. Estimator drift after a switch | None. `meter-that-lied` is about recorded cost, which was exact; this is the estimate made before the call |

### 1. The router's own note made tasks longer, and most notes changed nothing

To switch onto a Gemini model, the router adds one user message ("Routing checkpoint…") so that a
new turn opens. It sent 20 of these across the five tasks. Nine were followed by a model
switch on the new turn.

The other eleven asked for a step down that never came. The pattern, from
`traces/best/copier-org__copier-2646/` records 84 to 100:

1. The engine advises stepping down ("run is going smoothly, 30 clean turns").
2. Rule `switch-waits-for-turn` holds the switch and sends the note.
3. The note opens a new turn. The engine now counts one stalled turn and says "no reason to
   change". The router stays on the strong model.
4. The agent, prompted by the note, carries on working. A few calls later the same thing repeats.

On that task this happened nine times. Best made 132 calls where A made 65, and reached $1.48
against a ceiling of $1.50. I cannot say how many of the extra calls the notes caused, because one
run per task does not separate that from ordinary variation, but each note cost at least one extra
call on a prefix of 80,000 to 90,000 tokens.

### 2. Step downs came on the last call

Three step downs did happen. Two were the final call of the task (`hermes-webui` record 63,
`pyinfra` record 42): the agent had finished, the note reopened the turn, and the cheap model
answered once on a cold cache ($0.036 and $0.012) with nothing left to do. The third (`ytmusicapi`
record 63) lasted seven calls before the router stepped back up, paying for a cold cache again
($0.12 for that one call).

### 3. Every task stepped up, so the cheap start saved nothing

B passed none of the five tasks, so there was no task the cheap model could have finished. Best
started cheap on all five, spent 9 to 34 calls there, then stepped up on all five. The cheap phase
itself was small (105 calls, $0.26 in total) but the strong model then had to read a history it had
not cached: the first strong call cost $0.014 to $0.104.

### 4. Raising effort doubled the price of a strong call

The router raised the strong model from medium to high effort on four of five tasks, each time
within eight calls of stepping up. A ran at medium throughout (`thinking_level_change: medium` in
its session files). Best's 193 high-effort calls averaged 1,177 output tokens and $0.021 each; A's
230 calls averaged 421 output tokens and $0.0094. The extra effort did not pass any task A failed.

The change of effort also threw the cache away each time, as the estimator said it would. On the
call before each change the strong model read 9,496 to 67,415 tokens from cache; on the call that
changed effort it read 0 (`copier` 42, `hermes-webui` 18, `pyinfra` 16, `ytmusicapi` 31). Those
four calls cost $0.033, $0.066, $0.021 and $0.111 against estimates of $0.033, $0.066, $0.021 and
$0.108. On Gemini, changing effort is no cheaper than changing model.

### 5. The estimator is wrong right after a switch, and when returning to a model

Over 345 calls the estimate's median error against reported cost is 16% (9% on the input side).
Output of `npm run estimates -- traces/best`. Two cases drift, both from the same cause: the
estimator keeps one cache state, for the model that ran last.

- **The call after a step up.** It still assumes a cold cache: `ytmusicapi` record 71 was
  estimated at $0.123 and cost $0.017, because the strong model had cached the prefix on the call
  before.
- **Returning to a model used earlier.** `ytmusicapi` record 70 stepped back up to the strong
  model 60 seconds and seven calls after leaving it. The estimate assumed nothing was cached
  ($0.173). Google reported 70,816 cached tokens of 147,728, and the call cost $0.121: the strong
  model's earlier cache was still alive. The estimate was 43% high.

### 6. One round trip, worked from the log: the step down did not pay

`traces/best/sigma67__ytmusicapi-909_interface/decisions-*.jsonl`, records 62 to 71.

| Record | What happened | Estimate | Reported |
|---|---|---|---|
| 62 | Last call on strong (high), 140,855 of 143,171 input tokens cached | | $0.0152 |
| 63 | Step down to cheap. Cache warm, share 0.98. Stay $0.0149, switch $0.0360, payback 2 calls | $0.0360 | $0.0281 (0 cached) |
| 64 to 69 | Six calls on cheap, about 110,000 tokens cached each | about $0.0035 | $0.0036 to $0.0041 |
| 70 | Step back up (1 failed test run, 2 edits to one file, 2 stalled turns). Stay $0.0039, switch $0.1727, payback never | $0.1727 | $0.1210 |
| 71 | First warm call on strong | $0.1227 | $0.0167 |

- The step down cost $0.013 more than staying on that one call ($0.0281 against about $0.015) and
  saved about $0.012 on each of the six cheap calls that followed (about $0.004 against about
  $0.016). It had paid for itself after two calls, as estimated, and was about $0.06 ahead by
  record 69.
- The step back up then cost $0.121 where staying on strong throughout would have cost about
  $0.016: $0.105 more.
- Net: the round trip lost about $0.04, and the task still failed. A step down pays only if the
  router does not have to come back, and nothing in the policy estimates that.

## What I would change, and have not

I have not changed the plugin since the runs: the code in this repository is the code that
produced them, and a fix tested on these five tasks would be tuned on the held-out set.

- Send the note only when the step-down rules already pass (clean turns, confidence, payback), and
  do not count the router's own note as a stalled turn.
- Never open a new turn after the agent has finished.
- Do not raise effort on the strong model within a few calls of a step up.
- On a task set where the cheap model passes nothing, start strong. I only know that after the
  fact; a first-call difficulty estimate is the open problem.
