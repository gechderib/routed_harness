/**
 * Probe only: registers Gemini behind Google's OpenAI-compatible endpoint as provider "google-openai".
 * Pi builds the request itself (api "openai-completions"); nothing here touches a request.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	const model = (id: string, input: number, output: number, cacheRead: number) => ({
		id,
		name: `${id} (OpenAI-compatible endpoint)`,
		reasoning: false,
		input: ["text"] as ("text" | "image")[],
		cost: { input, output, cacheRead, cacheWrite: 0 },
		contextWindow: 1048576,
		maxTokens: 65536,
		// Verified difference of this endpoint: it rejects the "store" field (HTTP 400).
		compat: { supportsStore: false, supportsDeveloperRole: false },
	});
	pi.registerProvider("google-openai", {
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		apiKey: "$GEMINI_API_KEY",
		api: "openai-completions",
		models: [model("gemini-3.1-flash-lite", 0.25, 1.5, 0.025), model("gemini-4-hydrogen", 1.5, 7.5, 0.075)],
	});
}
