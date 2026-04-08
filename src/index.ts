import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseCli, validateConfig } from "./cli.js";
import { runBootstrap } from "./bootstrap.js";
import { buildSystemPrompt } from "./prompts.js";
import { startServer } from "./server.js";
import { StateStore } from "./state.js";
import type { AgentAsABackendConfig, Workspace } from "./types.js";

function resolveHomeDir(): string {
	const custom = process.env.AGENT_AS_A_BACKEND_HOME;
	if (custom && custom.trim()) {
		return custom;
	}
	const home = process.env.HOME;
	if (!home) {
		throw new Error("Cannot resolve HOME directory");
	}
	return `${home}/.agent-as-a-backend`;
}

async function resolvePrompt(config: AgentAsABackendConfig): Promise<string> {
	if (config.prompt.trim()) {
		return config.prompt.trim();
	}

	if (!config.workspaceName) {
		throw new Error("Prompt cannot be empty");
	}

	const workspacePath = path.join(resolveHomeDir(), config.workspaceName);
	if (!existsSync(workspacePath)) {
		throw new Error(
			`Workspace '${config.workspaceName}' does not exist. Provide a prompt to initialize it.`
		);
	}

	const state = new StateStore();
	state.setWorkspace(workspacePath);
	await state.loadFromDisk();

	const prompt = state.get("__app_prompt");
	if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
		throw new Error(
			`Workspace '${config.workspaceName}' does not contain a saved prompt in SQLite. Run once with a prompt.`
		);
	}

	return prompt.trim();
}

async function findFreePort(min = 3000, max = 9999, attempts = 20): Promise<number> {
	for (let i = 0; i < attempts; i += 1) {
		const candidate = Math.floor(Math.random() * (max - min + 1)) + min;
		const free = await new Promise<boolean>((resolve) => {
			const server = net.createServer();
			server.once("error", () => resolve(false));
			server.listen(candidate, "127.0.0.1", () => {
				server.close(() => resolve(true));
			});
		});

		if (free) {
			return candidate;
		}
	}

	throw new Error("No free port found after 20 attempts");
}

async function resumeExistingWorkspace(config: AgentAsABackendConfig): Promise<{
	port: number;
	workspace: Workspace;
	state: StateStore;
} | null> {
	if (!config.workspaceName) {
		return null;
	}

	const homeDir = resolveHomeDir();
	const workspacePath = path.join(homeDir, config.workspaceName);
	if (!existsSync(workspacePath)) {
		return null;
	}

	const workspace: Workspace = {
		name: config.workspaceName,
		path: workspacePath,
		notesPath: path.join(workspacePath, "notes"),
		dbPath: path.join(workspacePath, "state.db")
	};

	const state = new StateStore();
	state.setWorkspace(workspace.path);
	const loaded = await state.loadFromDisk();
	if (!loaded && !state.has("__app_prompt")) {
		throw new Error(`Workspace '${config.workspaceName}' exists but has no persisted SQLite state.`);
	}

	const port = await findFreePort();
	return { port, workspace, state };
}

async function main(): Promise<void> {
	const parsedConfig = parseCli();
	const prompt = await resolvePrompt(parsedConfig);
	const config: AgentAsABackendConfig = {
		...parsedConfig,
		prompt
	};
	validateConfig(config);

	const resumed = await resumeExistingWorkspace(config);
	if (resumed) {
		console.log(`[agent-as-a-backend] Resuming workspace: ${resumed.workspace.path}`);
		const systemPrompt = buildSystemPrompt(config.prompt, "runtime");
		startServer({
			port: resumed.port,
			workspace: resumed.workspace,
			state: resumed.state,
			config,
			systemPrompt
		});
		return;
	}

	console.log("[agent-as-a-backend] Bootstrapping...");
	const { port, workspace, state } = await runBootstrap(config);
	const systemPrompt = buildSystemPrompt(config.prompt, "runtime");

	startServer({
		port,
		workspace,
		state,
		config,
		systemPrompt
	});
}

main().catch((error) => {
	console.error(`[agent-as-a-backend] Fatal error: ${(error as Error).message}`);
	process.exit(1);
});
