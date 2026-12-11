/**
 * Probe, not part of the plugin: can a router switch onto a Gemini model mid-task WITHOUT touching
 * Pi's request, by opening a new turn first? After the PROBE_SWITCH_AT-th tool result it sends one
 * user message through Pi's own API (`pi.sendUserMessage`, delivered as a steer message). From the
 * call that sees that message as the latest one, requests go to model B.
 *   PROBE_A=google/gemini-3.1-flash-lite PROBE_B=google/gemini-4-hydrogen PROBE_SWITCH_AT=2
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const split = (s: string) => [s.slice(0, s.indexOf("/")), s.slice(s.indexOf("/") + 1)] as const;
const NOTE = "[router] From here a different model continues this task. Carry on from where it stands.";

export default function (pi: ExtensionAPI) {
	const a = split(process.env.PROBE_A ?? "");
	const b = split(process.env.PROBE_B ?? "");
	const at = Number(process.env.PROBE_SWITCH_AT ?? "2");
	let toolResults = 0;
	let switched = false;
	pi.on("tool_result", () => {
		if (++toolResults === at) pi.sendUserMessage(NOTE, { deliverAs: "steer" });
	});
	pi.registerVirtualModel({
		provider: "probe",
		id: "boundary",
		name: "Boundary probe",
		thinkingLevels: ["medium"],
		route(request, ctx) {
			const last = request.messages.at(-1);
			const lastText = last?.role === "user" ? JSON.stringify(last.content) : "";
			if (lastText.includes("[router]")) switched = true;
			process.stderr.write(`PROBE route: reason=${request.reason} last=${last?.role} note=${lastText.includes("[router]")} -> ${switched ? "B" : "A"}\n`);
			const [provider, id] = switched ? b : a;
			const model = ctx.modelRegistry.find(provider, id);
			if (!model) throw new Error(`probe: ${provider}/${id} not in catalog`);
			return { model, thinkingLevel: "medium" };
		},
	});
}
