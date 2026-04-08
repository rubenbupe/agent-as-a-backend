import OpenAI from "openai";
import type { ModelProfile, RoutingDecision } from "./types.js";

export function createClientForProfile(profile: ModelProfile): OpenAI {
	return new OpenAI({
		apiKey: profile.apiKey,
		baseURL: profile.baseUrl
	});
}

export function createClientForDecision(decision: RoutingDecision): OpenAI {
	return new OpenAI({
		apiKey: decision.apiKey,
		baseURL: decision.baseUrl
	});
}
