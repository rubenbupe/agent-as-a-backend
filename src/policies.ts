import type {
	AgentAsABackendConfig,
	ModelProfile,
	RoutingDecision,
	RoutingPolicy,
	TaskClass
} from "./types.js";

export function resolveRoutingDecision(args: {
	taskClass: TaskClass;
	policy: RoutingPolicy;
	profiles: ModelProfile[];
	config: AgentAsABackendConfig;
	phase: "bootstrap" | "runtime";
}): RoutingDecision {
	const { taskClass, policy, profiles, config, phase } = args;
	const fallbackProfileId = phase === "bootstrap" ? "planner" : policy.defaultProfileId;
	const profileId = policy.taskToProfile[taskClass] ?? fallbackProfileId;
	const profile = profiles.find((item) => item.id === profileId);

	if (!profile) {
		throw new Error(`Unknown model profile: ${profileId}`);
	}

	return {
		taskClass,
		profileId: profile.id,
		model: profile.model,
		apiMode: profile.apiMode ?? "chat",
		baseUrl: profile.baseUrl,
		apiKey: profile.apiKey,
		maxToolCalls:
			profile.defaultMaxToolCalls ??
			(phase === "bootstrap" ? config.maxBootstrapCalls : config.maxToolCalls),
		timeoutMs: profile.defaultTimeoutMs ?? config.timeout,
		reason: `Policy matched taskClass=${taskClass} to profile=${profile.id}`
	};
}
