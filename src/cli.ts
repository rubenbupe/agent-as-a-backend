import { parseArgs } from "node:util";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { AgentAsABackendConfig } from "./types.js";

interface ParseResult {
	values: {
		model?: string;
		"router-config"?: string;
		"cheap-model"?: string;
		"planning-model"?: string;
		"docs-model"?: string;
		"coding-model"?: string;
		"triage-model"?: string;
		"base-url"?: string;
		"api-key"?: string;
		workspace?: string;
		"max-tool-calls"?: string;
		"max-bootstrap-calls"?: string;
		timeout?: string;
		verbose?: boolean;
		version?: boolean;
	};
	positionals: string[];
}

function readPrompt(input: string): string {
	const maybePath = path.resolve(process.cwd(), input);
	if (existsSync(maybePath)) {
		const stats = statSync(maybePath);
		if (stats.isFile()) {
			return readFileSync(maybePath, "utf8").trim();
		}
	}
	return input.trim();
}

function toNumber(value: string | undefined, fallback: number, name: string): number {
	if (!value) {
		return fallback;
	}
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		throw new Error(`Invalid ${name}: ${value}`);
	}
	return parsed;
}

export function parseCli(argv = process.argv.slice(2)): AgentAsABackendConfig {
	const parsed = parseArgs({
		args: argv,
		options: {
			model: { type: "string" },
			"router-config": { type: "string" },
			"cheap-model": { type: "string" },
			"planning-model": { type: "string" },
			"docs-model": { type: "string" },
			"coding-model": { type: "string" },
			"triage-model": { type: "string" },
			"base-url": { type: "string" },
			"api-key": { type: "string" },
			workspace: { type: "string" },
			"max-tool-calls": { type: "string" },
			"max-bootstrap-calls": { type: "string" },
			timeout: { type: "string" },
			verbose: { type: "boolean", default: false },
			version: { type: "boolean", default: false }
		},
		allowPositionals: true,
		strict: true
	}) as ParseResult;

	if (parsed.values.version) {
		console.log("1.0.0");
		process.exit(0);
	}

	const promptArg = parsed.positionals[0];
	if (!promptArg && !parsed.values.workspace) {
		throw new Error("Missing required argument: <prompt> or <path-to-prompt-file>");
	}

	const prompt = promptArg ? readPrompt(promptArg) : "";
	if (promptArg && !prompt) {
		throw new Error("Prompt cannot be empty");
	}

	const model = parsed.values.model ?? process.env.AGENT_AS_A_BACKEND_MODEL ?? "gpt-4o";
	const routerConfigPath =
		parsed.values["router-config"] ?? process.env.AGENT_AS_A_BACKEND_ROUTER_CONFIG;
	const baseUrl =
		parsed.values["base-url"] ?? process.env.AGENT_AS_A_BACKEND_BASE_URL ?? "https://api.openai.com/v1";
	const apiKey = parsed.values["api-key"] ?? process.env.OPENAI_API_KEY ?? "not-needed";

	return {
		prompt,
		model,
		routerConfigPath,
		cheapModel: parsed.values["cheap-model"] ?? process.env.AGENT_AS_A_BACKEND_CHEAP_MODEL,
		planningModel: parsed.values["planning-model"] ?? process.env.AGENT_AS_A_BACKEND_PLANNING_MODEL,
		docsModel: parsed.values["docs-model"] ?? process.env.AGENT_AS_A_BACKEND_DOCS_MODEL,
		codingModel: parsed.values["coding-model"] ?? process.env.AGENT_AS_A_BACKEND_CODING_MODEL,
		triageModel: parsed.values["triage-model"] ?? process.env.AGENT_AS_A_BACKEND_TRIAGE_MODEL,
		baseUrl,
		apiKey,
		workspaceName: parsed.values.workspace,
		maxToolCalls: toNumber(parsed.values["max-tool-calls"], 40, "--max-tool-calls"),
		maxBootstrapCalls: toNumber(parsed.values["max-bootstrap-calls"], 20, "--max-bootstrap-calls"),
		timeout: toNumber(parsed.values.timeout, 300000, "--timeout"),
		verbose: parsed.values.verbose ?? false
	};
}

export function validateConfig(config: AgentAsABackendConfig): void {
	if (!config.prompt.trim() && !config.workspaceName) {
		throw new Error("Prompt cannot be empty");
	}

	if (!config.model.trim()) {
		throw new Error("Model cannot be empty");
	}

	if (config.routerConfigPath && !config.routerConfigPath.trim()) {
		throw new Error("--router-config cannot be empty");
	}

	if (config.workspaceName && !/^[a-z0-9-]+$/.test(config.workspaceName)) {
		throw new Error("Invalid --workspace value. Expected slug format: lowercase, numbers, hyphens");
	}
}
