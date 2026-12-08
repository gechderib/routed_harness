/**
 * The one place this plugin assembles context: the written spec a sub-task receives
 * INSTEAD of the parent's history. Everything the child knows is in this text.
 */
import { createHash } from "node:crypto";

export interface SubtaskRequest {
	goal: string;
	files: string[];
	known_facts: string;
	constraints: string;
	done_when: string;
}

export const MAX_SPEC_CHARS = 12_000;

export function buildSpec(r: SubtaskRequest): string {
	const spec = [
		"You are doing one self-contained sub-task for another engineer's coding session.",
		"You do NOT have that session's history. Everything you need is below; do not go looking for more context than the listed files.",
		"",
		"## Goal",
		r.goal.trim(),
		"",
		"## Files involved",
		r.files.length ? r.files.map((f) => `- ${f}`).join("\n") : "- (none listed: find the smallest set yourself)",
		"",
		"## What is already known (do not rediscover this)",
		r.known_facts.trim() || "(nothing provided)",
		"",
		"## Constraints",
		r.constraints.trim() || "(none)",
		"",
		"## Done when",
		r.done_when.trim(),
		"",
		"When finished, reply with: what you changed (files and a one-line reason each), what you verified and how, and anything left undone.",
	].join("\n");
	return spec.length > MAX_SPEC_CHARS ? `${spec.slice(0, MAX_SPEC_CHARS)}\n[spec truncated at ${MAX_SPEC_CHARS} characters]` : spec;
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Rough token count for pricing a spec before it is sent (about 4 characters per token). */
export const approxTokens = (text: string) => Math.ceil(text.length / 4);
