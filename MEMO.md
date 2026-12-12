# Memo

**To:** VP of Engineering, Copperline
**From:** Getachew Derib
**Date:** 12 December 2026
**Subject:** Should we route coding-agent calls between a cheap and a strong model?

## Recommendation

**Not yet. Keep the agent pinned to the strong model.** On the five shared test tasks my router
solved the same two tasks as the pinned strong model and cost 2.4 times as much ($5.16 against $2.15). The cheap model
alone solved none. I would not ship the router as it stands, and I would not pin the cheap model
either.

## What I measured

Five held-out SWE-rebench tasks, one run each, on 12 December. Costs are provider-reported tokens
at list prices.

| Configuration | Tasks passed | Total cost | Cost per passed task | Median time per task |
|---|---|---|---|---|
| A: pinned to Gemini 4 Hydrogen (strong) | 2 of 5 | $2.15 | $1.08 | 265 s |
| B: pinned to Gemini 3.1 Flash-Lite (cheap) | 0 of 5 | $0.25 | none passed | 41 s |
| Best: my router, starting cheap | 2 of 5 | $5.16 | $2.58 | 438 s |

Source: [RESULTS.md](RESULTS.md), built from the files in `runs/`.

## Why the router lost

1. **There was nothing for the cheap model to win.** It failed all five tasks on its own, so the
   router stepped up to the strong model on every task. Starting cheap only delayed that.
2. **Switching is not free.** The strong model had to read the whole conversation uncached when
   it took over: $0.01 to $0.10 for that one call, against about $0.01 for a normal one.
3. **The router made the agent work longer.** To switch safely it adds a short message to the
   conversation. It sent 20; 11 led to no switch, and the agent kept going each time. One task took
   132 calls where the pinned model took 65.
4. **It turned the strong model's effort up** on four tasks. Those calls cost about twice as much
   and did not solve anything the pinned model missed.

Details and trace references are in [FAILURES.md](FAILURES.md).

## What routing saved and cost

It saved $0.14 on one task (`fusesoc`: $0.17 against $0.31) and cost $3.15 more on the other four.
It lost no task the pinned model passed. Nine model switches were made and the provider refused
none.

## What an engineer sees, and how to turn it off

- One line whenever the model changes, with the rule that caused it, and the current model in
  the status bar. `/route` explains the latest decisions in plain words.
- A receipt at the end of each task: model mix, cost, cache hit rate, and an estimate of the
  pinned cost.
- `/route off` stops routing and pins the session to one model; `/route on` resumes. Removing
  the plugin returns Pi to exactly what you run today.
- Every decision is logged with its reason and cost, and all 345 replay to the same choice. That
  is how I can say where the money went.

## How sure I am

Five tasks, one run each: one task either way moves a pass rate by 20 points, so I do not claim
the router matches the strong model on quality. I am confident of the direction on cost, because
it comes from mechanisms visible in the logs. I have not fixed or re-tested anything since the
runs; testing fixes on the same five tasks would not be a fair test.

## What would change my answer

- A task mix where the cheap model passes a real share on its own. Here it was zero. Measure it
  on our own tickets first.
- A router that switches at most once, never raises effort by itself, and adds no message unless
  it is going to switch, then tested on fresh tasks.
