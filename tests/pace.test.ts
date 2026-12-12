import { describe, expect, it } from "vitest";
import { Pacer, pace, WINDOW_MS } from "../src/pace.ts";

describe("pacer", () => {
	it("never delays a model without a limit", () => {
		const p = new Pacer({});
		for (let i = 0; i < 50; i++) p.record("cheap", 1000, 0);
		expect(p.waitMs("cheap", 1000, 0)).toBe(0);
	});

	it("holds the request that would exceed requests per minute until the oldest leaves the window", () => {
		const p = new Pacer({ strong: { requestsPerMinute: 2 } });
		p.record("strong", 10, 0);
		expect(p.waitMs("strong", 10, 1000)).toBe(0);
		p.record("strong", 10, 1000);
		expect(p.waitMs("strong", 10, 2000)).toBe(WINDOW_MS - 2000);
		expect(p.waitMs("strong", 10, WINDOW_MS)).toBe(0);
	});

	it("holds a request that would exceed input tokens per minute", () => {
		const p = new Pacer({ cheap: { inputTokensPerMinute: 100 } });
		p.record("cheap", 60, 0);
		p.record("cheap", 30, 5000);
		expect(p.waitMs("cheap", 10, 6000)).toBe(0);
		expect(p.waitMs("cheap", 50, 6000)).toBe(WINDOW_MS - 6000);
		expect(p.waitMs("cheap", 80, 6000)).toBe(WINDOW_MS + 5000 - 6000);
	});

	it("sends a request larger than the whole budget once the window is empty", () => {
		const p = new Pacer({ cheap: { inputTokensPerMinute: 100 } });
		expect(p.waitMs("cheap", 500, 0)).toBe(0);
	});

	it("limits are per model", () => {
		const p = new Pacer({ strong: { requestsPerMinute: 1 }, cheap: { requestsPerMinute: 1 } });
		p.record("strong", 1, 0);
		expect(p.waitMs("cheap", 1, 0)).toBe(0);
	});

	it("pace() waits, records the request and returns the time waited", async () => {
		const p = new Pacer({ strong: { requestsPerMinute: 1 } });
		let now = 0;
		const clock = () => now;
		const wait = async (ms: number) => {
			now += ms;
		};
		expect(await pace(p, "strong", 1, clock, wait)).toBe(0);
		expect(await pace(p, "strong", 1, clock, wait)).toBe(WINDOW_MS);
	});
});
