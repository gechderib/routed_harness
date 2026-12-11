/**
 * Engine 1: rules over session signals. Uses no LLM and never reads the task text,
 * so a sentence in a ticket cannot move it.
 *
 * It scores "how much trouble is this run in" from 0 to 1 and maps the score to a tier.
 */
import { type Advice, type DecisionEngine, EFFORTS, type EngineInput } from "../types.ts";

/** Each weight is the share of a full "trouble" score one unit of the signal adds. */
export const WEIGHTS = {
	failedTestRun: 0.3,
	failedCommand: 0.15,
	repeatedEdit: 0.15,
	stalledTurn: 0.1,
} as const;

export function troubleScore(s: EngineInput["signals"]): number {
	const raw =
		s.failedTestRuns * WEIGHTS.failedTestRun +
		s.failedCommands * WEIGHTS.failedCommand +
		Math.max(0, s.maxEditsSameFile - 1) * WEIGHTS.repeatedEdit +
		s.turnsWithoutProgress * WEIGHTS.stalledTurn;
	return Math.min(1, raw);
}

export class HeuristicEngine implements DecisionEngine {
	readonly name = "heuristic";
	readonly usesLlm = false;

	async suggest({ signals, current, pool }: EngineInput): Promise<Advice> {
		const lowest = pool[0];
		const here = pool.find((m) => m.key === current?.model) ?? lowest;
		const above = pool.find((m) => m.tier > here.tier);
		const below = [...pool].reverse().find((m) => m.tier < here.tier);
		const score = troubleScore(signals);
		const facts = `${signals.failedTestRuns} failed test runs, ${signals.failedCommands} failed commands, max ${signals.maxEditsSameFile} edits to one file, ${signals.turnsWithoutProgress} stalled turns, ${signals.cleanTurns} clean turns`;

		if (score >= 0.5) {
			if (above)
				return {
					engine: this.name,
					model: above.key,
					effort: above.defaultEffort,
					confidence: round2(0.5 + score / 2),
					reason: `run is struggling (${facts})`,
				};
			const harder = EFFORTS[Math.min(EFFORTS.indexOf(current?.effort ?? here.defaultEffort) + 1, EFFORTS.indexOf(here.maxEffort))];
			return {
				engine: this.name,
				model: here.key,
				effort: harder,
				confidence: round2(0.5 + score / 2),
				reason: `run is struggling on the top tier (${facts})`,
			};
		}
		if (current && below && score === 0 && signals.cleanTurns >= 3) {
			// Confidence grows with each further clean turn, capped below certainty.
			const confidence = round2(Math.min(0.95, 0.7 + 0.05 * (signals.cleanTurns - 3)));
			return {
				engine: this.name,
				model: below.key,
				effort: below.defaultEffort,
				confidence,
				reason: `run is going smoothly (${facts})`,
			};
		}
		return {
			engine: this.name,
			model: here.key,
			effort: current?.effort ?? here.defaultEffort,
			confidence: round2(0.6 + 0.3 * (1 - score)),
			reason: current ? `no reason to change (${facts})` : "no evidence yet, start low",
		};
	}
}

const round2 = (x: number) => Math.round(x * 100) / 100;
