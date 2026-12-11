// Prints "<strong> <cheap>" as provider/id, read from policy.yaml:
// strong = pinned_model (configuration A), cheap = the lowest tier (configuration B).
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const policy = parse(readFileSync(new URL("../policy.yaml", import.meta.url), "utf8"));
const name = (m) => `${m.provider}/${m.id}`;
const cheapest = Object.values(policy.models).sort((a, b) => a.tier - b.tier)[0];
console.log(`${name(policy.models[policy.pinned_model])} ${name(cheapest)}`);
