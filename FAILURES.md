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

### What the score hides

- **`strong-model-slow-down` did happen, in an attempt I threw away.** On 11 December I started the
  held-out tasks on a free-tier key with A and B running at the same time. The strong model's daily
  limit (20 requests) ran out, calls were refused with 429 and tasks ended. I discarded that
  attempt as invalid, deleted its output and re-ran everything on a paid key one configuration at
  a time. There is no run file for it, so I score the forecast against the runs that are
  committed. Counting it would make the squared error 0.09 and the Brier score 0.124. The failure
  is real; what removed it was paying for a key and running in sequence, not anything in the
  plugin, which still has no shared request budget (KNOWN_GAPS 6).
- **`reviews-never-answered` stayed away because of a fix I made after forecasting.** The forecast
  said 0.40 on the assumption that a fix had a 0.6 chance of being in and working. It was in:
  switches now wait for a new turn (rule `switch-waits-for-turn`). The fix is also what caused the
  largest failure below.
- **`meter-that-lied` is checked against Pi's figure, not an invoice.** `reportedCostUsd` is what
  Pi computes from the provider's token counts. Agreement shows my reader takes the right fields;
  it does not show the list prices match the bill. The three configurations add up to $7.57 at list
  prices, which can be compared with the credit Google deducted.

## Failures I did not predict

These cost more than any of the three I forecast.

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

### 5. The estimator is wrong right after a switch

Over 345 calls the estimate's median error against reported cost is 16% (9% on the input side).
The worst cases are the call after a step up, where the estimator still assumes a cold cache:
`ytmusicapi` record 71 was estimated at $0.123 and cost $0.017. Output of `npm run estimates --
traces/best`.

## What I would change, and have not

I have not changed the plugin since the runs: the code in this repository is the code that
produced them, and a fix tested on these five tasks would be tuned on the held-out set.

- Send the note only when the step-down rules already pass (clean turns, confidence, payback), and
  do not count the router's own note as a stalled turn.
- Never open a new turn after the agent has finished.
- Do not raise effort on the strong model within a few calls of a step up.
- On a task set where the cheap model passes nothing, start strong. I only know that after the
  fact; a first-call difficulty estimate is the open problem.
