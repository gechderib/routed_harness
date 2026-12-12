# Claims

Each claim names the file that supports it. A claim about held-out results points to a run file
under `runs/`; a claim about behaviour points to a test, a probe or a hand test. Probes and hand
tests are in `eval/probes/results/` and are not held-out runs: they show what a rule does, never a
pass rate or a saving. What I cannot support is in [KNOWN_GAPS.md](KNOWN_GAPS.md), not here.

## Behaviour (supported by tests, probes and hand tests)

| # | Claim | Evidence | How sure |
|---|---|---|---|
| 1 | Task text cannot lower a floor: the floor rule runs after the engine's advice and every other rule | `tests/policy.test.ts`, `tests/backup.test.ts`; `src/policy/decide.ts` (rule `sensitive-floor`); live in `2026-12-11_hand-tests` session `01a265f5` (record 4) | Tested; seen live once |
| 2 | The engine can be swapped without touching the policy; one engine uses no LLM | `tests/router.test.ts`; `src/engines/` | Tested |
| 3 | Every decision is priced as stay and as switch before the call, and the provider's token counts are logged beside it after | `tests/estimator.test.ts`, `tests/router.test.ts`; every record in `2026-12-11_hand-tests` | Tested; visible in every trace line |
| 4 | A model change takes effect at the next LLM call | `2026-12-08_gemini-then-nemotron_switch-works.jsonl`, `2026-12-09_switch-into-gemini_repaired.decisions.jsonl`; `2026-12-11_hand-tests` session `01a265f5` (records 3 to 4: Groq, then Gemini); `2026-12-11_turn-boundary` (record 2) | Observed four times, on small tasks |
| 5 | Gemini refuses a history whose tool calls another model made inside the current turn (HTTP 400), also between two Gemini models and on Google's OpenAI-compatible endpoint; it accepts the same history once a new turn has opened | `2026-12-11_turn-boundary/probes.md` (sections 1 to 4), `2026-12-08_switch-into-gemini_fails.jsonl`, `2026-12-11_flash-lite-then-hydrogen_unrepaired-fails.jsonl` | Refused four times, accepted twice; on histories of a few thousand tokens |
| 6 | The plugin does not change the request Pi builds: it switches onto Gemini only on a call that opens a turn, and opens one itself with a single user message when the policy needs it | `tests/turn.test.ts`, `tests/policy-doc.test.ts` (fails if `src/index.ts` handles `before_provider_request`); `2026-12-11_turn-boundary/decisions-01a26631-…jsonl` record 2 (`turnOpen`, `handoffNote`, rule `sensitive-floor`, then four Hydrogen calls answered) | Tested; seen live once, on a short task |
| 7 | A refused call (429, 503) is not counted as a call: it adds no cost and does not move the prefix; two in a row move the retry to a model on another provider unless a floor forbids it | `tests/failures.test.ts`, `tests/backup.test.ts`; live in `2026-12-11_hand-tests` sessions `01a265ae`, `01a265b9`, `01a265f5` | Tested; seen live three times |
| 8 | Every recorded decision can be re-derived from its own trace line | `npm run replay -- <trace>` under policy 1.5.0 reproduces 67 of 67 decisions in nine trace files: `2026-12-09_switch-into-gemini_repaired`, the seven sessions of `2026-12-11_hand-tests` and `2026-12-11_turn-boundary` | Tested on probes and hand tests only |
| 9 | Gemini's implicit cache returns partial hits: 20% to 71% of the input on seven calls in a row, starting from an input of about 2,600 tokens | `2026-12-11_hand-tests/decisions-01a265eb-…jsonl`, records 4 to 10 (`actual.cacheRead` against `actual.uncachedInput`) | Observed in one session on one model (Gemini 3.8 Flash) |
| 10 | Before policy 1.4.0 the estimate priced a warm prefix as fully cached and was 43% to 86% too low on the input side of the last six of those calls; pricing only the observed share would have been 6% to 45% too high on the same six | Old estimates: `npm run estimates -- eval/probes/results/2026-12-11_hand-tests`. New rule: `tests/estimator.test.ts`; the re-pricing of those six calls is my own arithmetic from the trace, not a logged estimate | Low: six calls, and the new rule has not yet been checked on a logged run |
| 11 | The note the router adds is one line, set in the policy file, sent after a tool result and never placed before earlier messages | `policy.yaml` (`context.handoff_note`), `src/index.ts` (`openTurn`); `2026-12-11_turn-boundary/probes.md` section 4 shows where Pi puts it | Read from code and one probe; its effect on the cache is not measured |
| 12 | The plugin loads in a Harbor run: Harbor started Pi 1.8.0, the plugin selected `router/auto`, and wrote its loaded marker, decision trace and receipt into Harbor's output | `2026-12-10_harbor-smoke-plugin-loaded/` (`loaded.jsonl`, 5 decisions, receipt, `harbor-trial-result.json`) | Observed once, with the earlier model pool; the run was capped at 4 model turns, so its 0.0 reward says nothing about quality |
| 13 | `pi install git:github.com/gechderib/routed_harness` installs the plugin into Pi 1.8.0 and the plugin loads and routes | `2026-12-11_pi-install-git.txt` | Observed once, on the commit published that day (policy 1.2.0) |
| 14 | Every rule id the code can write into a trace has a paragraph in POLICY.md, and the reverse | `tests/policy-doc.test.ts` | Tested on every `npm test` |

## What I found that nobody asked about

| Finding | Evidence |
|---|---|
| On Gemini, changing reasoning effort is no cheaper than changing model: it reset the cache on all four occasions in the held-out runs, so "prefer an effort change because it keeps the cache" does not hold for this provider | claim H14 |
| Gemini's thought-signature check also applies between two Gemini models (Pi keeps a signature only for the same provider and model) and on Google's OpenAI-compatible endpoint, where Pi sends no signatures at all, so even one model fails on its second tool step there. It does not apply to earlier turns, which lets a router switch without touching the request | `2026-12-11_turn-boundary/probes.md` |
| Implicit caching is partial and starts lower than the minimum I had read: hits from about 2,600 input tokens, and never the whole prefix | claim 9 |
| A model listed with a price can still be closed to a key: `gemini-4-argon` answered 404 "no longer available to new users" and `gemini-4-carbon` 429 with a free-tier limit of 0 | `2026-12-11_hand-tests` sessions `01a265c7` (record 5: the 404) and `01a265cf` (record 2: the 429; the "limit: 0" detail was on the terminal and is not in the trace) |
| Groq's `openai/gpt-oss-120b` three times in one session produced tool-call arguments that were not valid JSON; Pi does not retry that error, so the task ends | `2026-12-11_hand-tests/decisions-01a265b9-…jsonl` (records 4, 5 and 9, error kind `other`) |
| The receipt's "if pinned" estimate ignored the caching minimum and showed a pinned run as cheaper than it could be on small tasks | fixed in `src/cost/estimator.ts` (`estimatePinnedCost`), test in `tests/estimator.test.ts` |

## Held-out results

Five tasks ([HELDOUT.md](HELDOUT.md)), one run per task and configuration, 12 December 2026, policy 1.5.0,
paid Gemini key, tasks one at a time. `npm run collect` (`eval/collect.ts`) writes `RESULTS.md` and
`runs/summary.json` from the files under `runs/`. No number appears here without a run file behind it.

| # | Claim | Evidence | How sure |
|---|---|---|---|
| H1 | Best passed 2 of 5, A passed 2 of 5 (the same two tasks), B passed 0 of 5 | `runs/{A,B,best}/result.json`; `runs/summary.json` | Measured once. With five tasks, one task is 20 points; I do not claim Best equals A in general |
| H2 | Best cost $5.16, A $2.15, B $0.25 at list prices; Best cost 2.4 times A | `runs/summary.json` (`cost.total`); `RESULTS.md` | Measured. Token counts are the provider's; prices are `pricing.yaml`, not an invoice |
| H3 | The router did not save money on this task set, and I do not claim it would on another | H1, H2; [FAILURES.md](FAILURES.md) | Measured for these five tasks only |
| H4 | No call was refused by a provider in any configuration (704 calls), and no task ended with a Harbor error | `runs/summary.json` (`refusedCalls`, `error`); `runs/*/result.json` | Measured |
| H5 | Nine model switches were made in Best and all were accepted, six of them onto the strong model after the cheap model had made tool calls | `traces/best/*/decisions-*.jsonl` (action `switch_model`) | Measured. This extends claim 5 from small probes to histories of 11,000 to 190,000 tokens |
| H6 | All 345 Best decisions are reproduced from their trace by policy 1.5.0 | `npm run replay -- traces/best/<task>/decisions-*.jsonl` (132, 64, 23, 43, 83) | Measured |
| H7 | The plugin's recorded cost equals the cost Pi reports, per task, to four decimal places | `listCostUsd` and `reportedCostUsd` in `traces/best/*/decisions-*.jsonl` | Measured. Both use the same price table, so this checks the token fields, not the prices |
| H8 | The pre-call cost estimate had a median error of 16% against reported cost (9% on input) and was worst on the call after a step up | `npm run estimates -- traces/best` | Measured on 345 calls |
| H9 | The router sent 20 handoff notes; 9 were followed by a switch and 11 were not | `traces/best/*/decisions-*.jsonl` (records with `reason: user` after the first); "Routing checkpoint" in the session files under `runs/best/*/agent/` | Measured. That the notes lengthened the tasks is my reading, not a measurement: one run per task cannot separate it from chance |
| H10 | Best's strong calls at high effort averaged 1,177 output tokens and $0.021; A's calls averaged 421 output tokens and $0.0094 | `traces/best/*/decisions-*.jsonl`; session files under `runs/A/*/agent/` | Measured |
| H11 | A step down on a warm 143,000-token cache was estimated at $0.0360 against $0.0149 staying, with payback in 2 calls; it cost $0.0281 and the next six cheap calls cost about $0.004 each against about $0.016 on strong | `traces/best/sigma67__ytmusicapi-909_interface/decisions-*.jsonl` records 62 to 69; worked in FAILURES.md section 6 | Measured, one case. The payback held; the round trip still lost about $0.04 because the router stepped back up at record 70 |
| H12 | Returning to the strong model 60 seconds after leaving it read 70,816 tokens from its earlier cache, where the estimator assumed none | same file, record 70 (`actual.cacheRead`, `estimate.switchUsd` $0.1727, `actual.listCostUsd` $0.1210) | Measured once. I do not claim how long that cache survives |
| H13 | `RESULTS.md`, `runs/summary.json` and the decision records in `traces/` are exactly what `eval/collect.ts` produces from the raw Harbor output, for the five ids in `HELDOUT.md` and A, B and best only | `tests/results.test.ts` (run by `npm test` and by `.github/workflows/ci.yml`) | Tested on every run of the suite |
| H14 | Raising effort on the same Gemini model reset its cache every time: 0 cached tokens on all four effort-change calls, after 9,496 to 67,415 cached on the call before. The switch estimate for those calls was within 3% of the reported cost | `traces/best/` records `copier` 42, `hermes-webui` 18, `pyinfra` 16, `ytmusicapi` 31 and the record before each (`actual.cacheRead`, `estimate.switchUsd`, `actual.listCostUsd`) | Measured four times, on one model (`gemini-4-hydrogen`), medium to high only |

What I do not claim: that `heuristic` is the better engine (the `llm-judge` engine was not run on the
held-out tasks), that the router is cheaper than pinning, that it is as good as the strong model
beyond these two tasks, that the step-down rule works (three step downs, two on the last call of a
task), or that the pacer mattered here (no limits were set for these runs; it was exercised only on
a free-tier practice task that is not a held-out run).
