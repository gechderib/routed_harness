/**
 * Probe, not part of the plugin: answers "what happens when the model changes mid-run?"
 * Registers probe/switch, which sends the first PROBE_SWITCH_AT requests to model A and the rest to model B.
 *   PROBE_A=google/gemini-4-hydrogen PROBE_B=openrouter/<id> PROBE_SWITCH_AT=3 PROBE_EFFORT_B=medium
 *   pi -p --mode json -e switch_probe.ts --model probe/switch "<multi-step task>"
 * Read the result from the assistant `message_end` events: provider, model, usage, stopReason, errorMessage.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const split = (s: string) => [s.slice(0, s.indexOf("/")), s.slice(s.indexOf("/") + 1)] as const;

export default function (pi: ExtensionAPI) {
	const a = split(process.env.PROBE_A ?? "");
	const b = split(process.env.PROBE_B ?? process.env.PROBE_A ?? "");
	const at = Number(process.env.PROBE_SWITCH_AT ?? "3");
	const effortA = (process.env.PROBE_EFFORT_A ?? "medium") as "medium";
	const effortB = (process.env.PROBE_EFFORT_B ?? "medium") as "medium";
	let n = 0;
	pi.registerVirtualModel({
		provider: "probe",
		id: "switch",
		name: "Switch probe",
		thinkingLevels: ["medium"],
		route(_request, ctx) {
			const useB = n++ >= at;
			const [provider, id] = useB ? b : a;
			const model = ctx.modelRegistry.find(provider, id);
			if (!model) throw new Error(`probe: ${provider}/${id} not in catalog`);
			return { model, thinkingLevel: useB ? effortB : effortA };
		},
	});
}
