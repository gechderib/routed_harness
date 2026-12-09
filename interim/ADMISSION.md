# Admission

World: `software/copperline-routed-pi` version 0.3.0
(`sha256:bbc8b65f61c8b489ed920fcf1c811f71f1ecc3fd9a745987840cf0fe7fd51fe8`), saved as a draft on Sim Hours.

## Status on 9 December 2026

| Scenario | Version | Hash (as saved) | Engine check before saving | Admission on the Project card |
|---|---|---|---|---|
| `reviews-never-answered` | 1.1.0 | `sha256:10f177b33dc51528b56f79d9ec43bed5df23993d16845cbd31dacec09e56e4e0` | 6 of 6 checks passed | **Admitted** |
| `meter-that-lied` | 2.1.0 | `sha256:19f8fb4fc0e6dad577c13d81fadb0a0eb476d0b1dfceef22705d0e15bbb1036b` | 6 of 6 checks passed | **Admitted** |
| `strong-model-slow-down` | 2.1.0 | `sha256:0af581498bce42097ec7c76b69c5094f23ce96e6809ff543cef4a5c05275fbc0` | 6 of 6 checks passed | **Admitted** |

These versions are pinned to world 0.3.0. They differ from the versions below only in added evidence
(CI runs, a sample of decision traces, the cost dashboard, and the prices, `/route` and ownership
docs). Faults, milestones, fix checks, decoys, unsafe actions and rubrics are unchanged.

Engine check for these versions (`scenario_check`, engine 0.39.0 to 0.40.2, grader 2.1.0, units-only
form of world 0.3.0): all six checks passed for each. Oracle 5 of 5 at tier high; 3 of 3 baselines
score 0; texts scanned for sealed strings 326, 323 and 350, with 0 hits. Report hashes
`sha256:99f35ada…216f91`, `sha256:e6ef361b…1002b8`, `sha256:8ef57a77…366f8f`.

## Status on 8 December 2026 (world 0.2.0, superseded)

| Scenario | Version | Hash (as saved) | Engine check before saving | Admission on the Project card |
|---|---|---|---|---|
| `reviews-never-answered` | 1.0.0 | `sha256:bd26c6f9feaea0ac6270cce4789cd6efcb3a023f70716b2d90c1013293a8bdd1` | 6 of 6 checks passed | **Admitted** |
| `meter-that-lied` | 2.0.0 | `sha256:4d22196ae80161a7528af6e93236f8fa45657f3d50f2fc49579a20ba0e666a9d` | 6 of 6 checks passed | **Admitted** |
| `strong-model-slow-down` | 2.0.0 | `sha256:eefb6a394826af59d1c639f44862f2177ecee4470826b877cc7a277fde87f3ca` | 6 of 6 checks passed | **Admitted** |

## The engine check before saving

Each scenario was run through the engine's in-memory check (`scenario_check`, engine
0.38.6, grader 2.1.0) before it was saved. That check runs the same six Admission checks and keeps
nothing. It only accepts a world written as built-in units, so it ran against the units-only form of
the world; the saved world differs in one unfaulted node (see "Limits" below).

| Check | `reviews-never-answered` | `meter-that-lied` | `strong-model-slow-down` |
|---|---|---|---|
| Schema and lints | 0 errors, 0 warnings | 0 errors, 0 warnings | 0 errors, 0 warnings |
| Oracle 5 times | 5 of 5 at tier high, composite 100, root cause matched, symptom seen at the page, repaired at the end | same | same |
| No-op, no drift | fault-free world healthy throughout; faulted world still broken at the end | same | same |
| Baselines fail | 3 of 3 baselines score 0 | 3 of 3 score 0 | 3 of 3 score 0 |
| Browser = headless | 4 sequences match | 4 sequences match | 4 sequences match |
| No leak | 290 texts scanned, 0 hits | 287 texts scanned, 0 hits | 314 texts scanned, 0 hits |
| Report hash | `sha256:b150d5e4…979e2f` | `sha256:854713bf…fdce1a` | `sha256:82b120e0…3c9e9a` |

Diagnostic evidence that reads differently with the fault than without it: 2 of 2 reads, 3 of 3 and
4 of 4.

### Limits of that check

- It ran on the units-only form of the world. The saved world keeps `pi-sessions` as the composed
  `software/task-runner` component, because a world of built-in units alone cannot be stored under a
  `software/` id. No fault, check or evidence generator in the three scenarios touches that node
  (one page message is attached to it).
- For the first two scenarios it ran before the world's display text was aligned with my code
  (tier names, policy lines, config panels). `strong-model-slow-down` was checked after.
- The Project card's Admission is the result that counts. The table above records it.

## What failed first, and why

The first version of this project (world 0.1.0, four scenarios) failed Admission on 8 December:

| Reason given | Code | Cause |
|---|---|---|
| The answer key solves it: no fix checks to observe the symptom | `no_symptom_checks` | The scenarios were diagnose-only. Admission needs fix checks that fail while the fault is active |
| Doing nothing leaves it broken: no fix checks to observe drift | `no_symptom_checks` | Same |
| No sealed text leaks: a tool result or view carries sealed content | `sealed_string_in_tool_result` | Not pinned down. My best guess is the milestone ids `m-1` and `m-2` matching a component's default model name, `medium-1`. The new scenarios use ids that cannot collide |

World 0.1.0 was made of composed components. Every fix check in the catalogue belongs to a built-in
unit, and the one check that fits any component (`probe_value`) is refused outside real-infrastructure
scenarios (`recorded_check_without_stack`). So the world was rebuilt on built-in units and the
scenarios rewritten on catalogue fault mechanisms:

| Old scenario | What happened to it |
|---|---|
| `floor-that-vanished` | Dropped. No catalogue mechanism models a policy key read as "no floor" |
| `dearer-per-day` | Dropped. No catalogue mechanism models a prompt prefix that stops being cached |
| `strong-model-slow-down` 1.x | Rewritten as 2.0.0 on `rate-limit-per-process` |
| `meter-that-lied` 1.x | Rewritten as 2.0.0 on `renamed-field-read-as-default` |
| (new) `reviews-never-answered` | Written on `poison-message`, from my own failed-switch probe |

The two dropped scenarios are still listed on the Project card as "re-check needed" against world
0.1.0. They are not part of this submission.

HTTP 504 from the Check button on 8 December was a platform problem (reported by another author in
the cohort channel and acknowledged by staff), not a property of these scenarios.

## Change log

- World 0.1.0, scenarios 1.0.0 to 1.0.3: first drafts, diagnose-only. Failed Admission.
- World 0.2.0: task lane and usage lane on built-in units.
- `reviews-never-answered` 1.0.0, `meter-that-lied` 2.0.0, `strong-model-slow-down` 2.0.0: each with
  fix checks, a fix the solver can carry out, a decoy and at least one unsafe action.
- World 0.3.0 (9 December): adds CI, the cost dashboard and the decision trace store; the decision
  engines and the `/route` command on the plugin; docs for model prices and cache behaviour, `/route`
  and who owns what. No change to the task lane or the usage lane.
- `reviews-never-answered` 1.1.0, `meter-that-lied` 2.1.0, `strong-model-slow-down` 2.1.0: re-pinned
  to world 0.3.0 with the added evidence. Saving was slow on 9 December: the platform timed out for
  about an hour and the first save calls never returned.
