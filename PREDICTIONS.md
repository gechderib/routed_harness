# Predictions

Written 8 December 2026 and revised 9 December, before the held-out runs. Each number is the probability (0 to 1) that the
failure in one of my interim scenarios shows up in my own Routed Harness runs this week. They are
forecasts, not results. The final scores them against `FAILURES.md` with a Brier score (Brier 1950).

For each scenario I say what would count as "it happened" in my runs, so the forecast can be checked.

| Scenario | What counts as "it happened" in my runs | Probability |
|---|---|---|
| `reviews-never-answered` | A step up to the strong model in the middle of a session is refused by the provider with a 400 about the replayed tool calls, and the turn is lost or carries on with the cheap model | **0.40** |
| `strong-model-slow-down` | At least one call to the strong model is refused with a 429 while more than one agent process is using the same key | **0.70** |
| `meter-that-lied` | The cost my plugin records for a run differs by more than 10% from what the provider's own usage report implies, because of how token fields are read | **0.35** |

## Reasons

### `reviews-never-answered`: 0.40

I have already seen this once. In my probe `switch-into-gemini_fails`, a session that began on the
cheap model and switched to the strong one was refused with a 400 about a missing
`thought_signature`: the strong provider will not accept replayed tool calls that it did not sign.

- My plugin starts every task on the cheap model (`start_model: cheap`) and steps up when trouble
  signals fire or a task touches `payments/` or `auth/`. A step up after tool calls is exactly the
  case that failed in the probe.
- The plugin only calls `pi.setModel`; Pi builds the request. I have no
  `before_provider_request` handler that could repair the replayed history.

Why it is not higher: I plan to fix this before the held-out runs. The two fixes I am weighing are
starting `payments/` and `auth/` tasks on the strong model so they never switch part-way, and
repairing the replayed history before it is sent. I put the chance that a fix is in and working at
about 0.6, with about 0.1 left over for a case it misses; if it is late or partial, about 0.8,
because the policy still starts cheap and steps up. That gives 0.6 x 0.1 + 0.4 x 0.8 = 0.38. Also,
the opposite switch worked (probe `gemini-then-nemotron_switch-works`) and a task that never steps
up never meets it.

Why it is not lower: I have seen it once, nothing in the code prevents it today, and the first fix
does not cover a step up caused by trouble signals.

### `strong-model-slow-down`: 0.70

The scenario's cause is a request budget that each agent process counts on its own. My plugin has no
request budget at all, only a cost ceiling per task, so nothing in it holds processes to a shared
limit.

- In my probe `gemini-pinned_cache-and-quota`, one process alone hit
  `429 Quota exceeded ... limit: 5 per minute` on the seventh call.
- The held-out runs start several tasks, each in its own container with its own copy of the plugin,
  on one key.

Why it is not higher: I can run the tasks one at a time, and a retry keeps the current model (rule
`retry-stays` in [src/policy/decide.ts](src/policy/decide.ts)), so a single 429 may pass without
anyone noticing. It still counts as "happened" under my definition.

### `meter-that-lied`: 0.35

The scenario's cause is a reader that looks for a token field under a name the provider has stopped
using and records zero. My cost figures come from the usage Pi hands the plugin (`input`,
`cacheRead`, `cacheWrite`, `output` in [src/index.ts](src/index.ts)), priced from a table I typed in
by hand (`pricing.yaml`).

- I use two providers that report cached tokens differently, and I rely on Pi to make them look the
  same. I have not checked that mapping field by field.
- In my probe `switch-into-gemini_fails`, five calls in a row on the cheap model (2,100 to 2,732
  input tokens) reported zero cached tokens. That may be a real cold cache or a field that is not
  filled in. I cannot yet tell which.
- On free tiers the provider bills $0, so there is no invoice to catch a wrong meter.

Why it is not higher: the plugin also stores the cost the provider itself reports
(`reportedCostUsd`), so a large gap is visible in the trace, and both providers did report plausible
cached-token counts in two of my three probes.

## What the spread says

The highest number is a failure I have seen the ingredients of in my own probes (a free-tier 429)
and that my plugin has no guard against and no planned one. The middle one I have seen outright (a
refused mid-session switch) but intend to fix this week. The lowest depends on provider reporting I
have only partly checked.

## Change on 8 December

My first draft of this file covered four scenarios on world 0.1.0 (`floor-that-vanished`,
`dearer-per-day`, and earlier versions of `strong-model-slow-down` and `meter-that-lied`). Those
scenarios could not pass Admission (see [interim/ADMISSION.md](interim/ADMISSION.md)) and were
replaced the same day, before any held-out run. The definition of "it happened" for
`strong-model-slow-down` changed with its scenario; the earlier number for it (0.25) was for a
different failure and is not carried over.

## Change on 9 December

`reviews-never-answered` moved from 0.65 to 0.40, before any held-out run and before the interim
deadline. The 0.65 assumed the plugin as it stood on 8 December. I now intend to fix the refused
switch before the runs, so the number is the chance the failure still shows up given that plan. The
other two numbers are unchanged.
