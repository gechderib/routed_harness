#!/usr/bin/env bash
# Run one configuration through Harbor on a list of SWE-rebench task ids.
#   eval/run.sh A    tasks.txt     Pi pinned to the strongest model (no plugin)
#   eval/run.sh B    tasks.txt     Pi pinned to the cheapest model (no plugin)
#   eval/run.sh best tasks.txt     Pi with the routed-harness plugin
# tasks.txt: one task id per line (lines starting with # are ignored).
set -euo pipefail
cd "$(dirname "$0")/.."
config="${1:?usage: eval/run.sh A|B|best <tasks-file> [extra harbor flags]}"; tasks="${2:?tasks file}"; shift 2
set -a; . ./.env; set +a
export OPENROUTER_API_KEY="${OPENROUTER_API_KEY:-$OPEN_ROUTER_API_KEY}"

PI_VERSION=1.8.0
DATASET="${DATASET:-swe-rebench/swe-rebench-leaderboard@1.0.1}"
# The model ids below must match policy.yaml (strong = pinned_model, cheap = tier 1).
STRONG="google/gemini-4-hydrogen"
CHEAP="openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"

include=(); while IFS= read -r id; do [[ -z "$id" || "$id" == \#* ]] || include+=(-i "$id"); done < "$tasks"

case "$config" in
  A)    agent=(-a pi -m "$STRONG") ;;
  B)    agent=(-a pi -m "$CHEAP") ;;
  best) npm run -s bundle
        # Harbor starts Pi on the strong model; the plugin selects router/auto at session start.
        agent=(-a eval.routed_pi:RoutedPi -m "$STRONG") ;;
  *) echo "unknown configuration: $config" >&2; exit 2 ;;
esac

PYTHONPATH="$PWD" harbor run -d "$DATASET" "${agent[@]}" --ak version="$PI_VERSION" \
  --ae OPENROUTER_API_KEY="$OPENROUTER_API_KEY" --ae GEMINI_API_KEY="$GEMINI_API_KEY" \
  "${include[@]}" -n "${CONCURRENCY:-1}" -o runs --job-name "$config" "$@"
