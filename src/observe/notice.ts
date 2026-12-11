import type { Decision, ModelChoice, PoolModel } from "../types.ts";

/**
 * The one-line notice an engineer sees when the router changes something. It never asks anything:
 * the router decides in the background and only tells. Returns null when nothing changed
 * (a plain "stay" is shown only in the status line).
 */
export function liveNotice(decision: Decision, before: ModelChoice | null, lookup: (key: string) => PoolModel): string | null {
	const to = decision.choice;
	const toId = lookup(to.model).id;
	if (decision.action === "start") return `router: started on ${toId} (${to.effort}) · rule ${decision.rule} · /route explains`;
	if (decision.action === "switch_model" && before) {
		return `router: model changed ${lookup(before.model).id} → ${toId} (${to.effort}) · rule ${decision.rule} · /route explains`;
	}
	if (decision.action === "change_effort" && before) return `router: effort ${before.effort} → ${to.effort} on ${toId} · rule ${decision.rule}`;
	return null;
}
