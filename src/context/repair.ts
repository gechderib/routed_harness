/**
 * The one repair this plugin makes to an outgoing request. Pure; no Pi.
 *
 * Why it exists: Gemini signs every tool call it makes (a "thought signature") and refuses a
 * request whose history holds a tool call without one (HTTP 400). After a switch INTO Gemini the
 * history holds tool calls made by another model. Pi rightly drops that model's signatures, so
 * Gemini refused every mid-session step up (see eval/probes/results/*switch-into-gemini_fails*).
 *
 * What it does: marks each unsigned tool call with the value Google documents for history that
 * came from another model. It adds one field and changes nothing else: no message is added,
 * removed, reordered or reworded, so the cached prefix stays identical from call to call.
 *
 * Source: https://ai.google.dev/gemini-api/docs/thought-signatures
 */

/** Google's documented marker for a tool call that Gemini did not produce itself. */
export const FOREIGN_TOOL_CALL_SIGNATURE = "skip_thought_signature_validator";

interface GeminiPart {
	functionCall?: unknown;
	thoughtSignature?: string;
}
interface GeminiContent {
	role?: string;
	parts?: GeminiPart[];
}

/** True for a request in Gemini's wire format (`contents[].parts[]`). Other providers are never touched. */
export function isGeminiPayload(payload: unknown): payload is { contents: GeminiContent[] } {
	return typeof payload === "object" && payload !== null && Array.isArray((payload as { contents?: unknown }).contents);
}

/**
 * Gemini checks the first tool call of each model message. Returns a new payload with those marked
 * where the signature is missing, and how many were marked. Returns the same object when nothing needed marking.
 */
export function markForeignToolCalls<T>(payload: T): {
	payload: T;
	marked: number;
} {
	if (!isGeminiPayload(payload)) return { payload, marked: 0 };
	let marked = 0;
	const contents = payload.contents.map((content) => {
		if (content.role !== "model" || !Array.isArray(content.parts)) return content;
		const first = content.parts.findIndex((p) => p?.functionCall !== undefined);
		if (first < 0 || content.parts[first].thoughtSignature) return content;
		marked++;
		const parts = content.parts.map((p, i) => (i === first ? { ...p, thoughtSignature: FOREIGN_TOOL_CALL_SIGNATURE } : p));
		return { ...content, parts };
	});
	return marked ? { payload: { ...payload, contents }, marked } : { payload, marked: 0 };
}
