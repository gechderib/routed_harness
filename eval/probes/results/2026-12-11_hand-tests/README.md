# Hand tests, 11 December 2026 (policy 1.3.1 to 1.4.0)

Seven Pi sessions run by hand with `scripts/sandbox.sh`, copied unchanged from `.scratch/traces/`.
Each has `decisions-<session>.jsonl` (one record per decision: engine input and output, rule,
stay and switch estimates, actual usage) and `receipt-<session>.txt` / `.json`. `loaded.jsonl` holds
the plugin-loaded lines of these seven sessions, filtered from the full file: it shows the policy
version and model pool each one ran with.

These are **not** held-out runs and have no verifier, so every record's `outcome` is `null`. They
show how the rules behave; they say nothing about pass rate or savings.

| Session | Task | What it shows | Receipt |
|---|---|---|---|
| `01a265ae-aeff-7082-8e91-37e6d6821f45` | hello-world HTTP server and test | Gemini 3.8 Flash refused twice (503), `provider-trouble-fallback` to the Groq backup, `backup-return` to Flash | backup x4, cheap x2 |
| `01a265b9-c00c-746e-b76c-ee4f58e9c797` | greet.py and test | same fallback; then the Groq model wrote an invalid tool call ("Failed to parse tool call arguments as JSON"), which Pi does not retry (KNOWN_GAPS 20) | backup x3 |
| `01a265eb-6bf2-7795-9943-4df588afd576` | fix `durations.py` until 7 tests pass | no switch on a 10-call task: only one failed test run, so `step-up-on-signals` did not fire; one retry after a 503 | cheap x10, cache hit rate 47.9% |
| `01a265f5-5ddb-732b-b36a-31582b464342` | add `payments/ledger.py` and a test | 503 fallback to Groq, then `sensitive-floor` moved the run onto `gemini-4-hydrogen` after the task touched `payments/`; a switch from Groq onto Gemini with the history repair on | backup x2, strong x4 |
| `01a265c7-7214-73bc-9b05-7d07286f5650` | `payments/ledger.py` and a test, strong model `gemini-4-argon` (policy 1.3.1) | `sensitive-floor` moved the run to the strong model, which answered 404 "no longer available to new users" (record 5, kind `rejected`); Pi does not retry it | cheap x5 |
| `01a265cf-22fa-76b7-8038-4d72a53caf43` | same task, strong model `gemini-4-carbon` (policy 1.3.2) | the strong model answered 429 quota exceeded (record 2). The trace keeps the first 300 characters of an error; the rest of the message, seen on the terminal, named a free-tier limit of 0 for that model | cheap x2 |
| `01a2661f-1565-778e-bb1b-1f464cb0fd5d` | add a docstring in `payments/ledger.py`, run the test (policy 1.4.0, the current pool) | `sensitive-floor` moved the run from `gemini-3.1-flash-lite` to `gemini-4-hydrogen`; two 503 refusals were retried on the same model because the floor leaves no other; then Hydrogen accepted the repaired history (2 tool calls marked) and finished the task | cheap x2, strong x3 |

Sessions before policy 1.4.0 ran with `gemini-3.8-flash` as the cheap model.

Records are priced at the list prices in `pricing.yaml` of that day. Nothing in this folder was
edited after the run.
