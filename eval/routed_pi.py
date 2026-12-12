"""Harbor agent: Harbor's own Pi adapter, plus our plugin.

Harbor 0.28.0's Pi adapter has no option to load an extension, so this subclass
  1. uploads the bundled plugin, policy.yaml and pricing.yaml into the task container,
  2. writes run.json (task id, trace folder, engine) for this trial,
  3. adds `--extension <bundle>` to the `pi` command line.
Everything else (install, invocation, token accounting, trajectory) is Harbor's unmodified code.

Use:  harbor run -a eval.routed_pi:RoutedPi ...        (configuration Best)
      harbor run -a eval.routed_pi:PacedPi ...         (configurations A and B: no plugin)

PacedPi is Harbor's Pi with one extension that only waits (eval/pacer.ts): it keeps requests under
the provider's per-minute limits listed in pricing.yaml, as the plugin does for Best. On a
free-tier key Pi otherwise ends a task at its first 429. It does not route or change requests.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

from harbor.agents.installed.pi import Pi

REPO = Path(__file__).resolve().parent.parent
REMOTE_HOME = "/tmp/routed-harness"


class RoutedPi(Pi):
    BUNDLE = "routed-harness.js"

    @staticmethod
    def name() -> str:
        return "pi-routed-harness"

    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        return f"{flags} --extension {REMOTE_HOME}/dist/{self.BUNDLE}".strip()

    async def run(self, instruction, environment, context) -> None:
        bundle = REPO / "dist" / self.BUNDLE
        if not bundle.exists():
            raise FileNotFoundError(f"{bundle} is missing: run `npm run bundle` first")
        await self.exec_as_root(environment, command=f"mkdir -p {REMOTE_HOME}/dist && chmod -R 777 {REMOTE_HOME}")
        await environment.upload_file(bundle, f"{REMOTE_HOME}/dist/{self.BUNDLE}")
        await environment.upload_file(REPO / "policy.yaml", f"{REMOTE_HOME}/policy.yaml")
        await environment.upload_file(REPO / "pricing.yaml", f"{REMOTE_HOME}/pricing.yaml")
        settings = {
            "taskId": environment.environment_name,
            # Under Harbor's agent log folder, so the traces come back with the run output.
            "traceDir": str(self.environment_logs_dir / "router"),
            "engine": os.environ.get("ROUTER_ENGINE", "heuristic"),
            "autoselect": "1",
        }
        with tempfile.TemporaryDirectory() as tmp:
            local = Path(tmp) / "run.json"
            local.write_text(json.dumps(settings))
            await environment.upload_file(local, f"{REMOTE_HOME}/run.json")
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE_HOME}")
        await super().run(instruction, environment, context)


class PacedPi(RoutedPi):
    """Configurations A and B: stock Pi on one pinned model, plus the wait-only extension."""

    BUNDLE = "pacer.js"

    @staticmethod
    def name() -> str:
        return "pi-paced"
