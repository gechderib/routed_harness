/**
 * Guards the committed results: RESULTS.md, runs/summary.json and traces/ must be exactly what
 * eval/collect.ts produces from the raw Harbor output under runs/, and must cover every id in
 * HELDOUT.md, for A, B and best, and nothing else. Skipped when runs/ is absent (a fresh clone
 * before any run).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url).pathname;
const read = (...p: string[]) => readFileSync(join(...p), "utf8");
const haveRuns = existsSync(join(root, "runs", "summary.json")) && existsSync(join(root, "HELDOUT.md"));

describe.skipIf(!haveRuns)("committed results follow from the run files", () => {
	const out = mkdtempSync(join(tmpdir(), "routed-results-"));
	execFileSync("npx", ["tsx", "eval/collect.ts", "--out", out], { cwd: root, stdio: "pipe" });
	const ids = read(root, "HELDOUT.md")
		.split("\n")
		.map((l) => l.trim().split(/[:\s]/)[0])
		.filter((w) => w.includes("__"));
	const summary = JSON.parse(read(root, "runs", "summary.json"));

	it("RESULTS.md is what the collector writes from runs/", () => {
		expect(read(root, "RESULTS.md")).toBe(read(out, "RESULTS.md"));
	});

	it("runs/summary.json is what the collector writes from runs/", () => {
		expect(summary).toEqual(JSON.parse(read(out, "summary.json")));
	});

	it("every held-out id appears for A, B and best, and no other task does", () => {
		expect(ids.length).toBeGreaterThan(0);
		expect(Object.keys(summary).sort()).toEqual(["A", "B", "best"]);
		for (const config of ["A", "B", "best"]) {
			expect(summary[config].tasks.map((t: { task: string }) => t.task).sort()).toEqual([...ids].sort());
			expect(summary[config].missing).toEqual([]);
		}
		for (const id of ids) expect(read(root, "RESULTS.md")).toContain(id);
	});

	it("each configuration ran the model its label says", () => {
		expect(Object.keys(summary.A.modelMix)).toEqual(["strong"]);
		expect(Object.keys(summary.B.modelMix)).toEqual(["cheap"]);
	});

	it("the committed decision records are the ones in the run files", () => {
		for (const id of ids) {
			const dir = join("traces", "best", id);
			const files = readdirSync(join(root, dir)).filter((f) => f.startsWith("decisions-"));
			expect(files.length).toBeGreaterThan(0);
			for (const f of files) expect(read(root, dir, f)).toBe(read(out, dir, f));
		}
	});
});
