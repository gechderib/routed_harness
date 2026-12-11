# Claims

Each claim names the file that supports it. A claim about held-out results points to a run file
under `runs/`; a claim about behaviour points to a test or a probe. What I cannot support is in
[KNOWN_GAPS.md](KNOWN_GAPS.md), not here.

## Behaviour (supported by tests and probes)

| # | Claim | Evidence | How sure |
|---|---|---|---|
| 1 | Task text cannot lower a floor: the floor rule runs after the engine's advice and every other rule | `tests/policy.test.ts`; `src/policy/decide.ts` (rule `sensitive-floor`) | Tested |
| 2 | The engine can be swapped without touching the policy; one engine uses no LLM | `tests/router.test.ts`; `src/engines/` | Tested |
| 3 | Every decision is priced as stay and as switch before the call, and the provider's token counts are logged beside it after | `tests/estimator.test.ts`, `tests/router.test.ts`; any line of `traces/` | Tested; visible in every trace line |
| 4 | A model change takes effect at the next LLM call | `eval/probes/results/2026-12-08_gemini-then-nemotron_switch-works.jsonl`, `2026-12-09_switch-into-gemini_repaired.decisions.jsonl` | Observed twice, one direction each |
| 5 | A switch from the cheap model into Gemini after tool calls is accepted once the history is repaired; before the repair Gemini refused it with HTTP 400 | Before: `2026-12-08_switch-into-gemini_fails.jsonl`. After: `2026-12-09_switch-into-gemini_repaired.decisions.jsonl` (3 tool calls marked, 5 Gemini calls answered) | Observed once on a small task |
| 6 | The repair changes no text and no order, and gives the same bytes each time | `tests/repair.test.ts` | Tested |
| 7 | A refused call (429, 503) is not counted as a call: it adds no cost and does not move the prefix; two in a row move the retry to the other model unless a floor forbids it | `tests/failures.test.ts` | Tested; not yet seen live |
| 8 | Every recorded decision can be re-derived from its own trace line | `npm run replay -- <trace>` reproduces 14 of 14 probe decisions | Tested on probes |
| 9 | Both providers report cached tokens through Pi | `2026-12-08_gemini-pinned_cache-and-quota.jsonl` (7,247 to 7,584 cached tokens per call), `2026-12-08_gemini-then-nemotron_switch-works.jsonl` (8,768) | Observed on one prefix size each |
| 10 | On one 8-call probe the estimate was within 6% of reported usage once a session was running on Gemini, and under-priced the cheap model, whose cache the estimator wrongly assumed warm on 3 calls | `npm run estimates -- eval/probes/results/2026-12-09_switch-into-gemini_repaired.decisions.jsonl` (median absolute error 19% whole call, 13% input side) | Low: one short probe, made before the observed-cache and appended-tokens corrections |
| 11 | The one change the plugin makes to Pi's request can be switched off from the policy file | `policy.yaml` (`context.gemini_tool_call_repair`), `src/index.ts`, [POLICY.md](POLICY.md) | Read from code; not tested with the setting off |
| 12 | The plugin loads in a Harbor run: Harbor started Pi 1.8.0 on the strong model, the plugin selected `router/auto`, and wrote its loaded marker, decision trace and receipt into Harbor's output | `eval/probes/results/2026-12-10_harbor-smoke-plugin-loaded/` (`loaded.jsonl`, 5 decisions, receipt, Harbor's `harbor-trial-result.json`) | Observed once; the run was capped at 4 model turns, so its 0.0 reward says nothing about quality |

## Held-out results

These are filled from `RESULTS.md`, which `npm run collect` (`eval/collect.ts`) writes from the files under `runs/`.
No number appears here without a run file behind it.
