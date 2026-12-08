#!/usr/bin/env bash
# Run the switch probe in the sandbox and print one line per LLM call.
#   eval/probes/run_probe.sh <modelA> <modelB> <switch-at> [effortB]
set -euo pipefail
cd "$(dirname "$0")/../.."
A="$1"; B="$2"; AT="$3"; EB="${4:-medium}"
mkdir -p .scratch/work
[ -f .scratch/work/notes.txt ] || python3 -c "
import random; random.seed(1)
w=['ledger','settle','refund','invoice','batch','currency','audit','payout','merchant','token']
open('.scratch/work/notes.txt','w').write('\n'.join(' '.join(random.choice(w) for _ in range(14)) for _ in range(1500)))"
TASK='Do these steps in order, exactly one tool call per step, and continue even when a step fails. 1) run: head -c 60000 notes.txt  2) run: echo one  3) run: echo two  4) run: echo three  5) run: echo four  6) run: echo five  7) run: echo six. Then answer with the first word of notes.txt.'
docker run --rm --env-file .env --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e PROBE_A="$A" -e PROBE_B="$B" -e PROBE_SWITCH_AT="$AT" -e PROBE_EFFORT_B="$EB" \
  -v "$PWD/eval/probes:/probes:ro" -v "$PWD/.scratch/work:/work" routed-harness-sandbox \
  pi -p --mode json --no-session -e /probes/switch_probe.ts --model probe/switch "$TASK" </dev/null 2>&1 |
python3 -I -c '
import json,sys
n=0
for l in sys.stdin:
    try: e=json.loads(l)
    except Exception: continue
    m=e.get("message") or {}
    if e.get("type")=="message_end" and m.get("role")=="assistant":
        n+=1; u=m.get("usage") or {}
        print(json.dumps({"call":n,"provider":m.get("provider"),"model":m.get("model"),"effort":m.get("thinkingLevel"),"input":u.get("input"),"cacheRead":u.get("cacheRead"),"cacheWrite":u.get("cacheWrite"),"output":u.get("output"),"stop":m.get("stopReason"),"error":(m.get("errorMessage") or "")[:160] or None}))
'
