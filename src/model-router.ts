import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type {
	AgentAsABackendConfig,
	ModelProfile,
	RoutingConfigFile,
	RoutingDecision,
	RoutingPolicy,
	RuntimeClassificationInput,
	TaskClass
} from "./types.js";
import { classifyRuntimeTask } from "./task-classifier.js";
import { resolveRoutingDecision } from "./policies.js";

function readEnv(...keys: string[]): string | undefined {
	for (const key of keys) {
		const value = process.env[key];
		if (typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}
	return undefined;
}

function parseBooleanEnv(value: string | undefined): boolean | undefined {
	if (!value) {
		return undefined;
	}
	const normalized = value.trim().toLowerCase();
	if (["1", "true", "yes", "on"].includes(normalized)) {
		return true;
	}
	if (["0", "false", "no", "off"].includes(normalized)) {
		return false;
	}
	return undefined;
}

function resolveModelAlias(args: {
	cliValue?: string;
	fileValue?: string;
	envValue?: string;
	fallback: string;
}): string {
	return args.cliValue?.trim() || args.fileValue?.trim() || args.envValue?.trim() || args.fallback;
}

function defaultProfiles(config: AgentAsABackendConfig, fileOptions?: RoutingConfigFile["options"]): ModelProfile[] {
	const cheapModel = resolveModelAlias({
		cliValue: config.cheapModel,
		fileValue: fileOptions?.cheapModel,
		envValue: readEnv("AGENT_AS_A_BACKEND_CHEAP_MODEL"),
		fallback: config.model
	});

	const planningModel = resolveModelAlias({
		cliValue: config.planningModel,
		fileValue: fileOptions?.planningModel,
		envValue: readEnv("AGENT_AS_A_BACKEND_PLANNING_MODEL"),
		fallback: config.model
	});

	const docsModel = resolveModelAlias({
		cliValue: config.docsModel,
		fileValue: fileOptions?.docsModel,
		envValue: readEnv("AGENT_AS_A_BACKEND_DOCS_MODEL"),
		fallback: config.model
	});

	const codingModel = resolveModelAlias({
		cliValue: config.codingModel,
		fileValue: fileOptions?.codingModel,
		envValue: readEnv("AGENT_AS_A_BACKEND_CODING_MODEL"),
		fallback: docsModel
	});

	const triageModel = resolveModelAlias({
		cliValue: config.triageModel,
		fileValue: fileOptions?.triageModel,
		envValue: readEnv("AGENT_AS_A_BACKEND_TRIAGE_MODEL"),
		fallback: cheapModel
	});

	const base = {
		provider: "openai-compatible",
		apiMode: "chat",
		baseUrl: config.baseUrl,
		apiKey: config.apiKey,
		supportsTools: true
	} as const;

	return [
		{
			id: "cheap",
			label: "Cheap fast model",
			model: cheapModel,
			costTier: "cheap",
			strengths: ["routing", "html"],
			...base
		},
		{
			id: "planner",
			label: "Strong planner",
			model: planningModel,
			costTier: "premium",
			strengths: ["planning", "reasoning", "code"],
			defaultMaxToolCalls: config.maxBootstrapCalls,
			...base
		},
		{
			id: "docs",
			label: "Docs and code writer",
			model: docsModel,
			costTier: "medium",
			strengths: ["docs", "code", "html"],
			...base
		},
		{
			id: "coding",
			label: "Coding specialist",
			model: codingModel,
			costTier: "medium",
			strengths: ["code", "reasoning", "docs"],
			...base
		},
		{
			id: "triage",
			label: "Triage model",
			model: triageModel,
			costTier: "cheap",
			strengths: ["routing", "reasoning"],
			defaultMaxToolCalls: Math.max(8, Math.floor(config.maxToolCalls / 2)),
			defaultTimeoutMs: Math.max(5_000, Math.floor(config.timeout / 2)),
			...base
		}
	];
}

function defaultPolicy(): RoutingPolicy {
	return {
		defaultProfileId: "cheap",
		taskToProfile: {
			"bootstrap-planning": "planner",
			"bootstrap-schema": "docs",
			"bootstrap-docs": "docs",
			"bootstrap-verify": "cheap",
			"runtime-triage": "triage",
			"runtime-simple": "cheap",
			"runtime-html": "docs",
			"runtime-api": "cheap",
			"runtime-auth": "planner",
			"runtime-schema": "coding",
			"runtime-docs-update": "docs",
			"runtime-debug": "planner",
			"runtime-complex": "planner"
		},
		escalationChains: {
			"bootstrap-planning": ["docs", "planner"],
			"runtime-simple": ["cheap", "docs", "planner"],
			"runtime-api": ["cheap", "planner"],
			"runtime-html": ["docs", "planner"],
			"runtime-auth": ["planner"],
			"runtime-debug": ["docs", "planner"],
			"runtime-schema": ["coding", "planner"],
			"runtime-docs-update": ["docs", "planner"],
			"runtime-complex": ["planner"]
		}
	};
}

function mergePolicy(basePolicy: RoutingPolicy, overridePolicy?: RoutingPolicy): RoutingPolicy {
	if (!overridePolicy) {
		return basePolicy;
	}

	return {
		defaultProfileId: overridePolicy.defaultProfileId ?? basePolicy.defaultProfileId,
		taskToProfile: {
			...basePolicy.taskToProfile,
			...overridePolicy.taskToProfile
		},
		escalationChains: {
			...basePolicy.escalationChains,
			...overridePolicy.escalationChains
		}
	};
}

export function loadRoutingConfig(config: AgentAsABackendConfig): {
	profiles: ModelProfile[];
	policy: RoutingPolicy;
} {
	const envRouterConfigPath = readEnv("AGENT_AS_A_BACKEND_ROUTER_CONFIG");

	const resolvedConfigPath = config.routerConfigPath || envRouterConfigPath;
	let fileConfig: RoutingConfigFile = {};

	if (resolvedConfigPath) {
		const absolutePath = path.isAbsolute(resolvedConfigPath)
			? resolvedConfigPath
			: path.join(process.cwd(), resolvedConfigPath);

		if (!existsSync(absolutePath)) {
			throw new Error(`Router config file not found: ${absolutePath}`);
		}

		const raw = readFileSync(absolutePath, "utf8");
		fileConfig = JSON.parse(raw) as RoutingConfigFile;
	}

	const profiles = fileConfig.profiles?.length
		? fileConfig.profiles
		: defaultProfiles(config, fileConfig.options);

	const policy = mergePolicy(defaultPolicy(), fileConfig.policy);

	return {
		profiles,
		policy
	};
}

export class ModelRouter {
	constructor(
		private readonly profiles: ModelProfile[],
		private readonly policy: RoutingPolicy,
		private readonly config: AgentAsABackendConfig
	) { }

	resolveBootstrapTask(taskClass: TaskClass): RoutingDecision {
		return resolveRoutingDecision({
			taskClass,
			policy: this.policy,
			profiles: this.profiles,
			config: this.config,
			phase: "bootstrap"
		});
	}

	resolveRuntimeTask(input: RuntimeClassificationInput): RoutingDecision {
		const taskClass = classifyRuntimeTask(input);
		return resolveRoutingDecision({
			taskClass,
			policy: this.policy,
			profiles: this.profiles,
			config: this.config,
			phase: "runtime"
		});
	}

	escalate(taskClass: TaskClass, currentProfileId: string): RoutingDecision | null {
		const chain = this.policy.escalationChains[taskClass] ?? [];
		const index = chain.indexOf(currentProfileId);
		if (index === -1 || index === chain.length - 1) {
			return null;
		}

		const nextProfileId = chain[index + 1];
		const profile = this.profiles.find((item) => item.id === nextProfileId);
		if (!profile) {
			return null;
		}

		return {
			taskClass,
			profileId: profile.id,
			model: profile.model,
			apiMode: profile.apiMode ?? "chat",
			baseUrl: profile.baseUrl,
			apiKey: profile.apiKey,
			maxToolCalls: profile.defaultMaxToolCalls ?? this.config.maxToolCalls,
			timeoutMs: profile.defaultTimeoutMs ?? this.config.timeout,
			reason: `Escalated from ${currentProfileId} to ${profile.id}`,
			escalatedFrom: currentProfileId
		};
	}
}
