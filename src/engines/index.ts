/**
 * Engine registry. Engines are chosen by name (ROUTER_ENGINE env var or /route engine <name>);
 * the policy never knows which one is running.
 */
import type { DecisionEngine } from "../types.ts";
import { HeuristicEngine } from "./heuristic.ts";
import { type CompleteFn, LlmJudgeEngine } from "./llm-judge.ts";

export const ENGINE_NAMES = ["heuristic", "llm-judge"] as const;
export type EngineName = (typeof ENGINE_NAMES)[number];

export function createEngine(name: string, deps: { complete: CompleteFn }): DecisionEngine {
	switch (name) {
		case "heuristic":
			return new HeuristicEngine();
		case "llm-judge":
			return new LlmJudgeEngine(deps.complete);
		default:
			throw new Error(`Unknown engine "${name}". Available: ${ENGINE_NAMES.join(", ")}`);
	}
}
