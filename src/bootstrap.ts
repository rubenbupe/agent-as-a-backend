import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { agentLoop } from "./agent.js";
import { buildSystemPrompt } from "./prompts.js";
import { StateStore } from "./state.js";
import { buildTools } from "./tools/index.js";
import { loadRoutingConfig, ModelRouter } from "./model-router.js";
import { createClientForDecision } from "./providers.js";
import { recordInferenceMetrics } from "./metrics.js";
import type { AgentAsABackendConfig, Workspace } from "./types.js";
import { BootstrapError } from "./types.js";

export interface BootstrapResult {
	port: number;
	workspace: Workspace;
	state: StateStore;
}

function resolveHomeDir(): string {
	const custom = process.env.AGENT_AS_A_BACKEND_HOME;
	if (custom && custom.trim()) {
		return custom;
	}
	const home = process.env.HOME;
	if (!home) {
		throw new BootstrapError("Cannot resolve HOME directory");
	}
	return `${home}/.agent-as-a-backend`;
}

export async function runBootstrap(config: AgentAsABackendConfig): Promise<BootstrapResult> {
	const state = new StateStore();
	const bootstrapContext: { workspace: Workspace | null } = { workspace: null };

	const { definitions, handlers } = buildTools({
		phase: "bootstrap",
		config,
		state,
		homeDir: resolveHomeDir(),
		getWorkspace: () => bootstrapContext.workspace,
		setWorkspace: (nextWorkspace) => {
			bootstrapContext.workspace = nextWorkspace;
		}
	});

	const systemPrompt = buildSystemPrompt(config.prompt, "bootstrap");
	const messages: ChatCompletionMessageParam[] = [
		{ role: "system", content: systemPrompt },
		{ role: "user", content: config.prompt }
	];

	const routing = loadRoutingConfig(config);
	const router = new ModelRouter(routing.profiles, routing.policy, config);
	let decision = router.resolveBootstrapTask("bootstrap-planning");

	if (config.verbose) {
		process.stderr.write(
			`[router] bootstrap task=${decision.taskClass} profile=${decision.profileId} model=${decision.model}\n`
		);
	}

	const startedAt = Date.now();
	let terminal: Awaited<ReturnType<typeof agentLoop>> | null = null;
	let lastError: unknown;

	for (let attempt = 0; attempt < 3; attempt += 1) {
		try {
			if (config.verbose && attempt > 0) {
				process.stderr.write(
					`[router] bootstrap retry=${attempt + 1} profile=${decision.profileId} model=${decision.model}\n`
				);
			}

			const client = createClientForDecision(decision);
			terminal = await agentLoop({
				client,
				model: decision.model,
				apiMode: decision.apiMode,
				messages,
				tools: definitions,
				handlers,
				terminalTools: ["start_server"],
				maxCalls: decision.maxToolCalls,
				verbose: config.verbose,
				routingDecision: decision
			});

			break;
		} catch (error) {
			lastError = error;
			const nextDecision = router.escalate(decision.taskClass, decision.profileId);
			if (!nextDecision) {
				throw error;
			}

			if (config.verbose) {
				process.stderr.write(
					`[router] bootstrap escalation from=${decision.profileId} to=${nextDecision.profileId} model=${nextDecision.model}\n`
				);
			}

			decision = nextDecision;
		}
	}

	if (!terminal) {
		throw (lastError as Error) ?? new BootstrapError("Bootstrap failed after retries");
	}

	if (terminal.terminalTool !== "start_server") {
		throw new BootstrapError("Bootstrap did not terminate with start_server");
	}

	const result = terminal.result as { port?: number; error?: string };
	if (result?.error) {
		throw new BootstrapError(result.error);
	}

	if (!bootstrapContext.workspace) {
		throw new BootstrapError("Workspace was not initialized during bootstrap");
	}
	const initializedWorkspace = bootstrapContext.workspace;

	const port = Number(result?.port);
	if (!Number.isInteger(port) || port <= 0) {
		throw new BootstrapError("Invalid port returned by start_server");
	}

	await recordInferenceMetrics({
		workspacePath: initializedWorkspace.path,
		event: {
			timestamp: new Date().toISOString(),
			phase: "bootstrap",
			taskClass: decision.taskClass,
			profileId: decision.profileId,
			model: decision.model,
			durationMs: Date.now() - startedAt,
			toolCallsExecuted: terminal.toolCallsExecuted,
			success: true,
			escalatedFrom: decision.escalatedFrom
		}
	});

	return {
		port,
		workspace: initializedWorkspace,
		state
	};
}
