#!/usr/bin/env bash
# Run Pi with the plugin inside a container. Keys reach the container from .env; nothing else of the host does.
#   scripts/sandbox.sh                      interactive Pi with routing on
#   scripts/sandbox.sh pi -p "say hi"       any other command
set -euo pipefail
cd "$(dirname "$0")/.."
npm run -s bundle
docker build -q -t routed-harness-sandbox docker >/dev/null
mkdir -p .scratch/work .scratch/traces
tty_flags=""; [ -t 0 ] && tty_flags="-it"   # no TTY: leave stdin closed, or `pi -p` waits on it forever
if [ $# -eq 0 ]; then set -- pi -e /opt/routed-harness/dist/routed-harness.js --model router/auto; fi
exec docker run --rm $tty_flags --env-file .env --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e ROUTER_TRACE_DIR=/traces ${ROUTER_ENGINE:+-e ROUTER_ENGINE="$ROUTER_ENGINE"} \
  -v "$PWD/dist:/opt/routed-harness/dist:ro" \
  -v "$PWD/policy.yaml:/opt/routed-harness/policy.yaml:ro" \
  -v "$PWD/pricing.yaml:/opt/routed-harness/pricing.yaml:ro" \
  -v "$PWD/.scratch/work:/work" -v "$PWD/.scratch/traces:/traces" \
  routed-harness-sandbox "$@"
