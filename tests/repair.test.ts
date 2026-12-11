import { describe, expect, it } from "vitest";
import { FOREIGN_TOOL_CALL_SIGNATURE, markForeignToolCalls } from "../src/context/repair.ts";

const call = (name: string, thoughtSignature?: string) => ({
	functionCall: { name, args: {} },
	...(thoughtSignature && { thoughtSignature }),
});
const result = (name: string) => ({
	role: "user",
	parts: [{ functionResponse: { name, response: { output: "ok" } } }],
});

describe("context repair: tool calls from another model, sent to Gemini", () => {
	it("marks the first unsigned tool call of each model message and nothing else", () => {
		const payload = {
			model: "gemini-4-hydrogen",
			config: { systemInstruction: "be brief" },
			contents: [
				{ role: "user", parts: [{ text: "fix the bug" }] },
				{
					role: "model",
					parts: [{ text: "reading" }, call("read"), call("grep")],
				},
				result("read"),
				{ role: "model", parts: [call("bash")] },
				result("bash"),
			],
		};
		const before = JSON.stringify(payload);
		const { payload: out, marked } = markForeignToolCalls(payload);

		expect(marked).toBe(2);
		expect(out.contents[1].parts).toEqual([{ text: "reading" }, call("read", FOREIGN_TOOL_CALL_SIGNATURE), call("grep")]);
		expect(out.contents[3].parts).toEqual([call("bash", FOREIGN_TOOL_CALL_SIGNATURE)]);
		// Same messages, same order, same text: only one field was added per repaired call.
		expect(out.contents.map((c) => c.role)).toEqual(payload.contents.map((c) => c.role));
		expect(out.config).toBe(payload.config);
		expect(JSON.stringify(payload)).toBe(before); // the input is not mutated
	});

	it("leaves Gemini's own signed tool calls alone and returns the same object", () => {
		const payload = {
			contents: [{ role: "model", parts: [call("read", "QUJDRA==")] }, result("read")],
		};
		const out = markForeignToolCalls(payload);
		expect(out.marked).toBe(0);
		expect(out.payload).toBe(payload);
	});

	it("is stable: repairing the same history twice gives the same bytes (the cached prefix does not move)", () => {
		const payload = {
			contents: [{ role: "model", parts: [call("read")] }, result("read")],
		};
		const once = markForeignToolCalls(payload).payload;
		expect(JSON.stringify(markForeignToolCalls(payload).payload)).toBe(JSON.stringify(once));
		expect(markForeignToolCalls(once).marked).toBe(0);
	});

	it("never touches a request that is not in Gemini's format", () => {
		const openai = {
			model: "x",
			messages: [
				{
					role: "assistant",
					tool_calls: [{ id: "1", function: { name: "read", arguments: "{}" } }],
				},
			],
		};
		expect(markForeignToolCalls(openai)).toEqual({
			payload: openai,
			marked: 0,
		});
		expect(markForeignToolCalls(undefined)).toEqual({
			payload: undefined,
			marked: 0,
		});
	});
});
