# Can the router switch onto a Gemini model without changing Pi's request? (11 December 2026)

Every block is the command's output as printed, one line per LLM call. Key: free-tier Gemini key,
Pi 1.8.0 in the sandbox container. Probe extensions: `eval/probes/switch_probe.ts`,
`eval/probes/gemini_openai_provider.ts`, `eval/probes/boundary_probe.ts`.

## 1. Inside one turn, unrepaired: refused (also between two Gemini models)

`eval/probes/run_probe.sh google/gemini-3.1-flash-lite google/gemini-4-hydrogen 3` is saved as
`../2026-12-11_flash-lite-then-hydrogen_unrepaired-fails.jsonl` (call 4: HTTP 400, missing `thought_signature`).

`eval/probes/run_probe.sh google/gemini-3.1-flash-lite google/gemini-3-flash-preview 1`:

```
{"call": 1, "provider": "google", "model": "gemini-3.1-flash-lite", "effort": "medium", "input": 1363, "cacheRead": 0, "cacheWrite": 0, "output": 200, "stop": "toolUse", "error": null}
{"call": 2, "provider": "google", "model": "gemini-3-flash-preview", "effort": "medium", "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0, "stop": "error", "error": "{\"error\":{\"message\":\"{\\n  \\\"error\\\": {\\n    \\\"code\\\": 400,\\n    \\\"message\\\": \\\"Function call is missing a thought_signature in functio
```

Older models that might not check are closed to this key: `gemini-2.5-flash-lite`, `gemini-2.5-flash`
and `gemini-2.5-pro` each answered 404 "no longer available to new users".

## 2. Google's OpenAI-compatible endpoint: the same check

Flash-Lite registered behind `https://generativelanguage.googleapis.com/v1beta/openai` (Pi's
`openai-completions` API, which carries no Gemini signatures). The second call of the same model
was refused:

```
{"call": 1, "provider": "google-openai", "model": "gemini-3.1-flash-lite", "input": 1312, "cacheRead": 0, "output": 24, "stop": "stop", "error": null}
{"call": 2, "provider": "google-openai", "model": "gemini-3.1-flash-lite", "input": 0, "cacheRead": 0, "output": 0, "stop": "error", "error": "400 [{\"error\":{\"code\":400,\"message\":\"Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly, and missing thought_signature may lead to degraded model performance. Additional data, function call `default_api:bash` , position 2. Please refer to"}
```

## 3. At a new user message, unrepaired: accepted

One session, two prompts (`pi -p --session-dir`, then `pi -p --continue` with another `--model`).
Turn 1 on Flash-Lite made two tool calls; turn 2 on Hydrogen read that history and made its own:

```
== turn 1 (flash-lite, with tool calls)
{"provider": "google", "model": "gemini-3.1-flash-lite", "input": 1294, "output": 20, "stop": "toolUse", "error": null}
{"provider": "google", "model": "gemini-3.1-flash-lite", "input": 1327, "output": 20, "stop": "toolUse", "error": null}
{"provider": "google", "model": "gemini-3.1-flash-lite", "input": 1360, "output": 2, "stop": "stop", "error": null}
== turn 2 (hydrogen, new user message, same session)
{"provider": "google", "model": "gemini-4-hydrogen", "input": 1443, "output": 42, "stop": "toolUse", "error": null}
{"provider": "google", "model": "gemini-4-hydrogen", "input": 1505, "output": 5, "stop": "stop", "error": null}
```

## 4. A turn opened by the router in the middle of a task: accepted

`boundary_probe.ts` sends one user message through `pi.sendUserMessage(..., {deliverAs: "steer"})`
after the second tool result and routes to Hydrogen from the call that sees it. Pi delivered the
message before the next request; Hydrogen answered (after one 503, retried) and finished the task:

```
USER MESSAGE: [{"type": "text", "text": "Do these steps in order, exactly one bash tool call per step, and continue even when a step f
PROBE route: reason=user last=user note=false -> A
{"call": 1, "model": "gemini-3.1-flash-lite", "input": 1326, "cacheRead": 0, "output": 20, "stop": "toolUse", "error": null}
PROBE route: reason=continuation last=toolResult note=false -> A
{"call": 2, "model": "gemini-3.1-flash-lite", "input": 1359, "cacheRead": 0, "output": 20, "stop": "toolUse", "error": null}
USER MESSAGE: [{"type": "text", "text": "[router] From here a different model continues this task. Carry on from where it stands."}]
PROBE route: reason=user last=user note=true -> B
{"call": 3, "model": "gemini-4-hydrogen", "input": 0, "cacheRead": 0, "output": 0, "stop": "error", "error": "{\"error\":{\"message\":\"{\\n  \\\"error\\\": {\\n    \\\"code\\\": 503,\\n    \\\"message\\\": \\\"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.\\\",\\n   "}
PROBE route: reason=retry last=user note=true -> B
{"call": 4, "model": "gemini-4-hydrogen", "input": 1478, "cacheRead": 0, "output": 104, "stop": "toolUse", "error": null}
PROBE route: reason=continuation last=toolResult note=false -> B
{"call": 5, "model": "gemini-4-hydrogen", "input": 1602, "cacheRead": 0, "output": 32, "stop": "toolUse", "error": null}
PROBE route: reason=continuation last=toolResult note=false -> B
{"call": 6, "model": "gemini-4-hydrogen", "input": 1654, "cacheRead": 0, "output": 32, "stop": "toolUse", "error": null}
PROBE route: reason=continuation last=toolResult note=false -> B
{"call": 7, "model": "gemini-4-hydrogen", "input": 1706, "cacheRead": 0, "output": 17, "stop": "stop", "error": null}
```

## 5. The plugin itself (policy 1.5.0, no request change)

`decisions-01a26631-…jsonl` in this folder: a task that touches `payments/`. Record 2 is the switch
from Flash-Lite to Hydrogen under `sensitive-floor`, on a call that opens a turn (`turnOpen: true`)
which the router opened with its note (`handoffNote: true`). Hydrogen answered four calls and the
task's three tests passed. No record has a `contextRepair` field: that code no longer exists.
