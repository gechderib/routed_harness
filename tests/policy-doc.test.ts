import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { policy } from "./helpers.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const doc = read("POLICY.md");
const code = read("src/policy/decide.ts") + read("src/index.ts");

/** Rule ids named in the headings of POLICY.md ("### a and b" names two; "(…)" is a comment). */
const documented = [...doc.matchAll(/^### (.+)$/gm)].flatMap((m) =>
	m[1]
		.replace(/\(.*\)/, "")
		.split(" and ")
		.map((s) => s.trim()),
);
/** Rule ids the code can write into a decision record. */
const inCode = [...new Set([...code.matchAll(/"([a-z]+(?:-[a-z]+)*)"/g)].map((m) => m[1]))].filter((id) =>
	new RegExp(`(fired\\.push\\((reason === "retry" \\? )?|"retry-stays" : |rulesFired = \\[|rulesFired\\.push\\()"${id}"`).test(code),
);

describe("POLICY.md and the code describe the same rules", () => {
	it("every rule the code can fire has a heading in POLICY.md", () => {
		expect(inCode.length).toBeGreaterThan(10);
		for (const id of inCode) expect(documented, `rule "${id}" is in the code but not in POLICY.md`).toContain(id);
	});

	it("every rule heading in POLICY.md exists in the code", () => {
		// "stay" is the record's rule when no rule fired.
		const elsewhere: Record<string, string> = { stay: '"stay"' };
		for (const id of documented) {
			if (elsewhere[id]) expect(code, `POLICY.md names "${id}"`).toContain(elsewhere[id]);
			else expect(inCode, `POLICY.md names rule "${id}" but the code never fires it`).toContain(id);
		}
	});

	it("the plugin has no code that changes the request Pi builds", () => {
		expect(read("src/index.ts")).not.toContain("before_provider_request");
	});

	it("POLICY.md states the version of policy.yaml", () => {
		expect(doc.split("\n")[0]).toContain(`version ${policy.version}`);
	});
});
