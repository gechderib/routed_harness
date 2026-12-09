# Sources

For each mechanism in the interim scenarios: where the behaviour is documented, cited by the alias
used in the Week 1 brief, and where I observed it myself. "Observed" means a file under
[eval/probes/results/](../eval/probes/results/) from my own runs on 8 December 2026.

## Mechanisms

| Scenario | Mechanism (engine catalogue) | Caused by | Documented in | Observed by me |
|---|---|---|---|---|
| `reviews-never-answered` | `poison-message` on the routing plugin: after a release that moves a session up to the strong model part-way through, the replayed tool calls are refused by the strong provider every time, and the call is dead after three tries | Plugin (the switch), meeting a provider rule | Pi extensions (a plugin changes the model with `pi.setModel`; Pi replays the session history to the new provider) | Yes. Probe `switch-into-gemini_fails`: a session that switched from the cheap model to the strong one was refused with a 400 about a missing `thought_signature` |
| `strong-model-slow-down` | `rate-limit-per-process` on the routing plugin: each agent process counts the request budget on its own, so together they send more than the plan allows and the provider answers 429 | Plugin | Gateway free-tier limits (a limit is per key, whatever number of clients share it) | Partly. Probe `gemini-pinned_cache-and-quota`: one process hit `429 Quota exceeded ... limit: 5 per minute` on call 7. I have not yet run several processes on one key. My plugin has no request budget, so it has no protection against this |
| `meter-that-lied` | `renamed-field-read-as-default` on Pi's usage exporter: the provider's usage schema renames the cached-input field; the reader built into Pi still looks for the old name, finds nothing and records zero, so every call is priced as uncached | Pi (triggered by a provider change) | Prompt caching prices A; Prompt caching prices B (the two providers report cached tokens under different field names; cached input is billed at a fraction of the input price) | Partly. My plugin prices from the usage fields Pi passes it ([src/index.ts](../src/index.ts)). In probe `switch-into-gemini_fails` the cached-token field was zero on five calls where my price table expected caching; I cannot yet tell a cold cache from an unfilled field |

The close-but-wrong answers in each rubric (`old-schema-version`, `provider-rate-limit`,
`backlog-from-traffic-spike`) are catalogue mechanisms used only as near misses. They are not claims
about real systems.

## How the world maps to my code

| World component | In my repository |
|---|---|
| Pi agent sessions | Pi, the host the extension loads into |
| Pi turn loop (model-call queue) | Pi's agent loop: one model call per turn |
| Routing plugin | [src/index.ts](../src/index.ts), [src/router.ts](../src/router.ts), [src/policy/decide.ts](../src/policy/decide.ts), `policy.yaml` |
| Gemini API / OpenRouter (called frontier-large / economy-small up to world 0.3.0) | `models.strong` (tier 2) and `models.cheap` (tier 1) in `policy.yaml` |
| Policy repo: POLICY.md | `policy.yaml`: the `payments/` and `auth/` floor, step-up signals, step-down payback, switch limit, cost ceiling, `retry-stays` |
| Routing decision log | `pi.appendEntry("routed-harness.decision", ...)` and [src/observe/trace.ts](../src/observe/trace.ts) |
| Usage records, Pi usage exporter, cost ledger | The usage Pi reports on `message_end`, [src/cost/estimator.ts](../src/cost/estimator.ts), [src/observe/receipt.ts](../src/observe/receipt.ts) |
| Decision trace store | [src/observe/trace.ts](../src/observe/trace.ts): `decisions-<session>.jsonl`, one line per decision, and the receipt files |
| Decision engines (plugin config) | [src/engines/heuristic.ts](../src/engines/heuristic.ts), [src/engines/llm-judge.ts](../src/engines/llm-judge.ts); the engine advises, [src/policy/decide.ts](../src/policy/decide.ts) decides |
| The `/route` command (policy repo doc) | The `/route` command in [src/index.ts](../src/index.ts): off, on, receipt, engine |
| Model prices and prompt cache behaviour (policy repo doc) | `pricing.yaml`, and my probe results in `eval/probes/results/` |
| CI for plugin and policy | The `typecheck`, `lint`, `test` and `replay` scripts in `package.json` |
| Cost dashboard | No counterpart in my repository. It stands for the board a team would put over the ledger |

## Where the world simplifies

Admission only accepts fix checks on the simulator's built-in units (queues, workers, external
APIs), so the world is drawn in those. That costs some likeness:

- **The routing rule.** The world routes by task type: review and plan calls go to the strong model,
  summaries to the cheap one. My plugin routes by signals: sensitive paths touched, failed commands
  and tests, repeated edits, turns without progress, and engine advice, with step-up, step-down and
  switch limits. Those rules appear in the world only as text (POLICY.md and the plugin's config
  panel); the simulation does not run them.
- **Who sends the call.** In the world the plugin delivers calls to the providers. In my code the
  plugin only sets the model; Pi sends the call.
- **A queue with retries and dead calls.** Pi has no such queue. It stands for Pi's turn loop, with
  "dead after three tries" standing for a turn that gives up.
- **A request budget.** The world's plugin has a per-minute request limiter (30 a minute, four
  processes). Mine has none, only a cost ceiling per task. `strong-model-slow-down` therefore shows a
  failure my plugin is exposed to, not a bug in a limiter it has.
- **The LLM gateway and the usage exporter.** Both are invented so the usage-rename fault has a
  writer and a reader. In my setup usage comes straight from Pi's message object.
- **Releases.** The world's plugin has releases r7 and r8 and can be rolled back. Mine is one local
  extension.
- **Limits and money.** The world's limit is 30 requests a minute; the free-tier limit I observed was
  5. The world's ledger is in abstract units; my real runs bill $0 and every cost figure is computed
  at list prices from `pricing.yaml`.
- **CI, traces and the dashboard are static.** The CI run log and the decision trace sample in each
  scenario are tables I wrote in the shape of my real CI scripts and trace lines; the simulation does
  not produce them. The cost dashboard is a live board over the two providers and the ledger, but it
  counts calls, not money. None of the three is listed as diagnostic evidence in a sealed half.
- **Prices.** The prices and cache figures in the world's docs are the ones in my `pricing.yaml`.
  The model ids are shortened (`nemotron-3-ultra` for `nvidia/nemotron-3-ultra-550b-a55b:free`).
- **Not modelled.** A floor lost to a misread policy key, a prompt prefix that stops being cached,
  compaction resetting a cache, and a ticket's wording pushing the decision engine toward a cheaper
  model have no scenario here. The first two were drafted and dropped because no catalogue mechanism
  fits them (see [ADMISSION.md](ADMISSION.md)).

## Reference list (aliases as in the brief)

- **Pi extensions**: Pi, Extension API. `pi.setModel`, `model_select`, `before_provider_request`.
- **Prompt caching prices A**: Anthropic, Prompt caching, Claude developer documentation.
- **Prompt caching prices B**: OpenAI, Prompt caching, API documentation.
- **Gateway free-tier limits**: OpenRouter, API limits.
- **Brier 1950**: Glenn W. Brier, Verification of forecasts expressed in terms of probability.
- **Gemini thought signatures**: Google, Gemini API documentation, "Thought signatures"
  (ai.google.dev/gemini-api/docs/generate-content/thought-signatures). A function call sent back
  without its signature is refused with a 400; validation cannot be switched off. Read 9 December 2026.
- **Gemini rate limits**: Google, Gemini API documentation, "Rate limits"
  (ai.google.dev/gemini-api/docs/rate-limits). Limits are applied per project, not per API key; past
  them the API answers 429. Read 9 December 2026.
- **Vendor usage fields**: NVIDIA AIPerf documentation, "Vendor usage field reference". OpenAI style
  `prompt_tokens_details.cached_tokens`, Anthropic `cache_read_input_tokens`, Gemini
  `usageMetadata.cachedContentTokenCount`. Read 9 December 2026.

The last three are also quoted inside the world, in the policy-repo doc "Vendor behaviour the router
depends on", so that a responder (and the platform's grader) can see each mechanism's basis without
this file.
