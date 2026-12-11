/** Reads a provider's error text and says what kind of refusal it was. Pure; no Pi. */
import type { FailureKind } from "../types.ts";

const RATE_LIMIT = /\b429\b|quota|rate.?limit|resource.?exhausted|too many requests/i;
const OVERLOADED = /\b(500|502|503|504|529)\b|overloaded|high demand|unavailable|timed? ?out/i;
const REJECTED = /\b(400|404|422)\b|invalid.?(argument|request)|thought_signature/i;

export function classifyFailure(errorMessage: string | undefined): FailureKind {
	const text = errorMessage ?? "";
	if (RATE_LIMIT.test(text)) return "rate_limit";
	if (OVERLOADED.test(text)) return "overloaded";
	if (REJECTED.test(text)) return "rejected";
	return "other";
}

/** A refusal that may pass if the call is sent again later, or to another provider. */
export const isTransient = (kind: FailureKind) => kind === "rate_limit" || kind === "overloaded";
