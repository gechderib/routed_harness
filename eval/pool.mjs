// Prints "<strong> <cheap>" as provider/id, read from policy.yaml:
// strong = pinned_model (configuration A), cheap = the lowest tier (configuration B).
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const policy = parse(readFileSync(new URL("../policy.yaml", import.meta.url), "utf8"));
const name = (m) => `${m.provider}/${m.id}`;
// A backup_only model is a stand-in for provider trouble, never "the cheapest model".
const cheapest = Object.values(policy.models)
	.filter((m) => !m.backup_only)
	.sort((a, b) => a.tier - b.tier)[0];
console.log(`${name(policy.models[policy.pinned_model])} ${name(cheapest)}`);
