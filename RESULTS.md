# Results

Written by `npm run collect` from the files under `runs/`. Do not edit by hand.

| Config | Passed | Cost per passed task | of which cached input | uncached input | output | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches |
|---|---|---|---|---|---|---|---|---|---|
| A | 2/5 | $1.0771 | $0.2219 | $0.4915 | $0.3637 | 90.0% | 2.9 s | 265 s | 0 |
| B | 0/5 | n/a | n/a | n/a | n/a | 85.6% | 1.7 s | 41 s | 0 |
| best | 2/5 | $2.5819 | $0.7134 | $0.9559 | $0.9127 | 91.8% | 2.5 s | 438 s | 13 |

**A** = Pi pinned to `strong`, no plugin. **B** = Pi pinned to `cheap`, no plugin. **best** = Pi with the routed-harness plugin, policy v1.5.0.

How to read it:

- **Cost** is tokens reported by the provider, multiplied by the list prices in `pricing.yaml`. The Gemini models ran on a paid key (prepaid credit) and the Groq backup on its free tier; the figures are list prices, not an invoice.
- **Cost per passed task** is the configuration's whole cost, failed tasks included, divided by the tasks it passed.
- **Cache hit rate** is cache-read input tokens divided by all input tokens.
- **Latency** is measured from Pi's session file: from the message that triggered a call to its stored answer.
- **Wall-clock** is Harbor's agent execution time per task.
- **Switches** counts every change of model and every change of effort on the same model.
- One run per task and configuration: small differences are within noise.

## Where Best did worse than A

- Best and A both passed 2 of 5.
- Best cost more per passed task than A ($2.5819 against $1.0771).
- Median latency per LLM call: Best 2.5 s, A 2.9 s.
- Median wall-clock per task: Best 438 s, A 265 s (Best was slower).
- There is no task that A passed and Best did not.

## Per configuration

- **A**: 230 LLM calls (strong 230); total cost $2.1541; 0 calls refused by a provider; 0 sub-tasks; 0 tasks ended with a Harbor error.
- **B**: 129 LLM calls (cheap 129); total cost $0.2475; 0 calls refused by a provider; 0 sub-tasks; 0 tasks ended with a Harbor error.
- **best**: 345 LLM calls (cheap 105, strong 240); total cost $5.1638; 0 calls refused by a provider; 0 sub-tasks; 0 tasks ended with a Harbor error.

## Per held-out task

Each cell: result, cost, LLM calls, wall-clock, switches.

| Task | A | B | best |
|---|---|---|---|
| `copier-org__copier-2646` | pass, $0.5724, 65 calls, 865 s, 0 switches | fail, $0.0770, 45 calls, 169 s, 0 switches | pass, $1.4819, 132 calls, 2260 s, 2 switches |
| `nesquena__hermes-webui-330_interface` | fail, $0.5854, 55 calls, 346 s, 0 switches | fail, $0.0348, 15 calls, 30 s, 0 switches | fail, $1.4643, 64 calls, 438 s, 3 switches |
| `olofk__fusesoc-776_interface` | pass, $0.3108, 39 calls, 265 s, 0 switches | fail, $0.0201, 12 calls, 23 s, 0 switches | pass, $0.1712, 23 calls, 176 s, 1 switches |
| `pyinfra-dev__pyinfra-1679_interface` | fail, $0.3219, 29 calls, 152 s, 0 switches | fail, $0.0344, 23 calls, 41 s, 0 switches | fail, $0.6721, 43 calls, 275 s, 3 switches |
| `sigma67__ytmusicapi-909_interface` | fail, $0.3637, 42 calls, 161 s, 0 switches | fail, $0.0812, 34 calls, 255 s, 0 switches | fail, $1.3743, 83 calls, 490 s, 4 switches |

The same figures are in `runs/summary.json`. Router decisions for **best** are in `traces/best/<task>/`.
