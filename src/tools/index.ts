import type { AgentPhase, ToolDefinition, ToolHandlers } from "../types";
import type { AgentAsABackendConfig, Workspace } from "../types";
import type { StateStore } from "../state";
import {
	createBootstrapToolHandlers,
	getBootstrapToolDefinitions
} from "./bootstrap";
import { createRuntimeToolHandlers, getRuntimeToolDefinitions } from "./runtime";
import { createSharedToolHandlers, getSharedToolDefinitions } from "./shared";

interface BuildToolsContext {
	phase: AgentPhase;
	config: AgentAsABackendConfig;
	state: StateStore;
	homeDir: string;
	getWorkspace: () => Workspace | null;
	setWorkspace: (workspace: Workspace) => void;
	setPendingResponse?: (response: {
		status: number;
		headers?: Record<string, string>;
		body: unknown;
	}) => void;
}

export function buildTools(ctx: BuildToolsContext): {
	definitions: ToolDefinition[];
	handlers: ToolHandlers;
} {
	const sharedDefinitions = getSharedToolDefinitions();
	const sharedHandlers = createSharedToolHandlers({
		verbose: ctx.config.verbose,
		getWorkspace: ctx.getWorkspace
	});

	if (ctx.phase === "bootstrap") {
		return {
			definitions: [...getBootstrapToolDefinitions(), ...sharedDefinitions],
			handlers: {
				...createBootstrapToolHandlers({
					config: ctx.config,
					state: ctx.state,
					getWorkspace: ctx.getWorkspace,
					setWorkspace: ctx.setWorkspace,
					homeDir: ctx.homeDir
				}),
				...sharedHandlers
			}
		};
	}

	if (!ctx.setPendingResponse) {
		throw new Error("setPendingResponse is required in runtime phase");
	}

	return {
		definitions: [...getRuntimeToolDefinitions(), ...sharedDefinitions],
		handlers: {
			...createRuntimeToolHandlers({
				state: ctx.state,
				setPendingResponse: ctx.setPendingResponse
			}),
			...sharedHandlers
		}
	};
}
