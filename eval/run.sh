#!/usr/bin/env bash
# Run one configuration through Harbor on a list of SWE-rebench task ids.
#   eval/run.sh A    HELDOUT.md    Pi pinned to the strongest model, default effort (no plugin)
#   eval/run.sh B    HELDOUT.md    Pi pinned to the cheapest model (no plugin)
#   eval/run.sh best HELDOUT.md    Pi with the routed-harness plugin (engine: $ROUTER_ENGINE, default heuristic)
# Task file: one task id per line. Blank lines, lines starting with #, Markdown list bullets
# ("- id" or "- `id`") and "id: link" are accepted, so HELDOUT.md can be passed unchanged.
# Environment: DATASET, RUNS_DIR (default runs), CONCURRENCY (default 1), JOB_NAME, ROUTER_ENGINE,
# BUILD_TIMEOUT_MULTIPLIER (default 4: task images are large and the first pull can pass Harbor's 30 minutes).
set -euo pipefail
cd "$(dirname "$0")/.."
config="${1:?usage: eval/run.sh A|B|best <tasks-file> [extra harbor flags]}"; tasks="${2:?tasks file}"; shift 2
set -a; . ./.env; set +a
: "${GEMINI_API_KEY:?GEMINI_API_KEY is missing from .env}" "${GROQ_API_KEY:?GROQ_API_KEY is missing from .env}"

PI_VERSION=1.8.0
DATASET="${DATASET:-swe-rebench/swe-rebench-leaderboard}"
# The pinned models come from policy.yaml, so the runs and the policy cannot disagree.
read -r STRONG CHEAP < <(node eval/pool.mjs)

include=()
while IFS= read -r line; do
  # The id is the first word; "id: link" (the form the program team sent) is accepted.
  id="$(printf '%s' "$line" | sed -E 's/^[[:space:]]*[-*][[:space:]]+//; s/`//g; s/:[[:space:]].*$//; s/[[:space:]]+$//')"
  [[ -z "$id" || "$id" == \#* || "$id" == *" "* || "$id" != *__* ]] && continue
  # Harbor names tasks "<dataset owner>/<id>": accept ids with or without that prefix.
  [[ "$id" == */* ]] || id="${DATASET_OWNER:-swe-rebench}/$id"
  include+=(-i "$id")
done < "$tasks"
[[ ${#include[@]} -gt 0 ]] || { echo "no task ids found in $tasks" >&2; exit 2; }

npm run -s bundle
# A and B are Harbor's own Pi adapter with nothing added. Only when pricing.yaml sets a per-minute
# limit (free-tier keys) do they load eval/pacer.ts, which waits under that limit and changes nothing else.
baseline=pi; grep -q '^[[:space:]]*rate_limit:' pricing.yaml && baseline=eval.routed_pi:PacedPi
case "$config" in
  A)    agent=(-a "$baseline" -m "$STRONG") ;;
  B)    agent=(-a "$baseline" -m "$CHEAP") ;;
  best)         # Harbor starts Pi on the strong model; the plugin selects router/auto at session start.
        agent=(-a eval.routed_pi:RoutedPi -m "$STRONG") ;;
  *) echo "unknown configuration: $config" >&2; exit 2 ;;
esac

# Harbor writes the keys into the job's config files as ${NAME} placeholders, not values
# (checked on a smoke run), so runs/ can be committed.
PYTHONPATH="$PWD" harbor run -d "$DATASET" "${agent[@]}" --ak version="$PI_VERSION" \
  --ae GEMINI_API_KEY="$GEMINI_API_KEY" --ae GROQ_API_KEY="$GROQ_API_KEY" \
  --environment-build-timeout-multiplier "${BUILD_TIMEOUT_MULTIPLIER:-4}" \
  "${include[@]}" -n "${CONCURRENCY:-1}" -o "${RUNS_DIR:-runs}" --job-name "${JOB_NAME:-$config}" "$@"
