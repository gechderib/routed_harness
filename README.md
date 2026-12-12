# Routed Harness

A model router for the [Pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent).
Before every LLM call it chooses a model and a reasoning effort from a readable policy, prices the
switch before making it, and writes down why.

- What the router may do: [POLICY.md](POLICY.md) (the rules) and [policy.yaml](policy.yaml) (the numbers).
- How it works: [DESIGN.md](DESIGN.md).
- What was measured: [RESULTS.md](RESULTS.md), with [CLAIMS.md](CLAIMS.md) and [KNOWN_GAPS.md](KNOWN_GAPS.md).
- What failed, against what I predicted: [FAILURES.md](FAILURES.md) and [PREDICTIONS.md](PREDICTIONS.md).
- One-page recommendation: [MEMO.md](MEMO.md).

## Versions

| Item | Version |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` 1.8.0 |
| Harbor | 0.28.0, agent adapter `pi`; ours is `eval/routed_pi.py` (a subclass that loads the plugin) |
| Dataset | `swe-rebench/swe-rebench-leaderboard` at `sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca` |
| Node | 22.19 or newer |
| Policy | 1.5.0 |

## Models

| Name | Provider | Model | List price per million tokens (input / output) |
|---|---|---|---|
| `cheap` | Google | `gemini-3.1-flash-lite` | $0.25 / $1.50 |
| `strong` | Google | `gemini-4-hydrogen` | $1.50 / $7.50 |
| `backup` | Groq | `openai/gpt-oss-120b` | $0.33 / $0.71 |

The strong model costs 6 times the cheap one on input, 5 times on output and 3 times on cached
input, which meets the brief's "at least three times" for the pool. `backup` is never chosen by an engine or a step
rule: it only stands in when Google keeps refusing calls (rule `provider-trouble-fallback`) and
hands back after a few calls (rule `backup-return`). Costs in this repository are computed at the
list prices in [pricing.yaml](pricing.yaml); the held-out runs used a paid Gemini key (prepaid credit), and Groq runs
on its free tier.

## Install

Pi has no permission prompts, so run it in a container. Keys go in `.env` (see `.env.example`):
`GEMINI_API_KEY` and `GROQ_API_KEY`.

One command installs the plugin into Pi 1.8.0:

```bash
pi install git:github.com/gechderib/routed_harness
```

Then start Pi with routing on:

```bash
pi --model router/auto
```

To try it without installing anything on your machine, `scripts/sandbox.sh` builds a container with
Pi 1.8.0, loads the plugin and starts Pi with routing on.

## Quick start (a new developer, from nothing)

```bash
git clone https://github.com/gechderib/routed_harness && cd routed_harness
cp .env.example .env            # then put your GEMINI_API_KEY and GROQ_API_KEY in it
npm install
npm test                        # 85 tests, no network; one recomputes RESULTS.md from runs/ and fails on any drift
scripts/sandbox.sh              # builds the container, starts Pi with routing on
```

In Pi, type a small task, for example `build a hello-world HTTP server in Python`. You will see
one short line whenever the router changes the model, for example
`router: model changed gemini-3.1-flash-lite → gemini-4-hydrogen (medium) · rule step-up-on-signals · /route explains`.
It never asks you anything: the decision happens in the background. The footer always shows the
current `route: <model>/<effort>`. Type `/route` for the reasons and `/route receipt` for the cost.
With `pi -p` (no screen) the same lines go to stderr.

## Use

| Command | What it does |
|---|---|
| `/route` | Explains the latest decisions: rule, reason, price of staying and of switching |
| `/route off` | Switches routing off and pins Pi to the strong model |
| `/route on` | Resumes routing |
| `/route receipt` | Models used, cost, cache hit rate, estimated cost if pinned |
| `/route engine heuristic` or `llm-judge` | Swaps the decision engine; the policy is unchanged |

## Run a configuration through Harbor

One command runs one configuration on a list of task ids:

```bash
eval/run.sh A    HELDOUT.md    # Pi pinned to the strong model, medium effort (no plugin)
eval/run.sh B    HELDOUT.md    # Pi pinned to the cheap model (no plugin)
eval/run.sh best HELDOUT.md    # Pi with this plugin; `heuristic` is the engine I name as best (ROUTER_ENGINE)
```

A and B are Harbor's stock `pi` agent with no extension. On a free-tier key, add a `rate_limit`
entry per model in `pricing.yaml`: all three configurations then hold requests back to stay under
it (A and B load only that wait, `eval/pacer.ts`), because Pi ends a task at Google's free-tier 429.
The held-out runs set no limit, so nothing waited.

Harbor writes each job to `runs/<config>/`. Then:

```bash
npm run collect                # copies traces to traces/, fills in pass or fail, writes RESULTS.md
npm run replay -- traces/best/*/decisions-*.jsonl    # re-derives every decision from its trace line
```

## Develop

```bash
npm install
npm test          # unit tests, no network and no Pi
npm run typecheck
npm run lint
```

## Layout

```
policy.yaml  pricing.yaml     the policy and the price table (the only two files a non-engineer edits)
src/index.ts                  Pi adapter: the only file that imports Pi
src/router.ts                 one decision: signals -> engine -> estimate -> policy -> trace
src/signals/  src/engines/  src/cost/  src/policy/  src/subtask/  src/observe/
eval/run.sh  eval/routed_pi.py  eval/collect.ts  eval/replay.ts
eval/probes/                  small experiments on switching and caching, with their raw results
interim/                      the Week 1 interim: a simulated world and three failure scenarios
runs/  traces/                Harbor's output and the router's decision traces for the held-out runs
```

## Credits

- **Pi** (Earendil Works, MIT). `src/subtask/run.ts` follows the process handling of Pi's example
  `examples/extensions/subagent`; the router is registered through Pi's virtual-model API, described
  in Pi's `docs/virtual-models.md`.
- **Harbor** runs the tasks; `eval/routed_pi.py` subclasses its `Pi` agent.
- **SWE-rebench** (Nebius AI R&D) supplies the tasks.
- The `llm-judge` engine is my own stand-in for a hosted decision model. I did not use Jev: its API
  has no free tier.
- Google's thought-signature documentation explains why a switch onto Gemini is only made at the
  start of a turn (POLICY.md, `switch-waits-for-turn`). The plugin does not change Pi's requests.

Everything else in `src/`, `eval/` and `tests/` is my own work, written with an AI coding assistant.
