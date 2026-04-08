export type AgentPhase = "bootstrap" | "runtime";

export interface RequestContext {
	method: string;
	path: string;
	query: Record<string, string>;
	headers: Record<string, string>;
	cookies: Record<string, string>;
	body: unknown;
	raw_body: string;
}

export interface AgentHttpResponse {
	status: number;
	headers: Record<string, string>;
	body: string;
}

export interface AgentAsABackendConfig {
	prompt: string;
	model: string;
	triageModel?: string;
	docsModel?: string;
	planningModel?: string;
	codingModel?: string;
	cheapModel?: string;
	routerConfigPath?: string;
	baseUrl: string;
	apiKey: string;
	workspaceName?: string;
	maxToolCalls: number;
	maxBootstrapCalls: number;
	timeout: number;
	verbose: boolean;
}

export interface Workspace {
	name: string;
	path: string;
	notesPath: string;
	dbPath: string;
}

export interface TerminalToolResult {
	terminalTool: "start_server" | "set_response";
	result: unknown;
}

export type TaskClass =
	| "bootstrap-planning"
	| "bootstrap-schema"
	| "bootstrap-docs"
	| "bootstrap-verify"
	| "runtime-triage"
	| "runtime-simple"
	| "runtime-html"
	| "runtime-api"
	| "runtime-auth"
	| "runtime-schema"
	| "runtime-docs-update"
	| "runtime-debug"
	| "runtime-complex";

export interface ModelProfile {
	id: string;
	label: string;
	provider: string;
	model: string;
	apiMode?: "chat" | "completions";
	baseUrl: string;
	apiKey?: string;
	supportsTools: boolean;
	costTier: "cheap" | "medium" | "premium";
	strengths: Array<"routing" | "planning" | "code" | "docs" | "html" | "reasoning">;
	defaultMaxToolCalls?: number;
	defaultTimeoutMs?: number;
}

export interface RoutingDecision {
	taskClass: TaskClass;
	profileId: string;
	model: string;
	apiMode: "chat" | "completions";
	baseUrl: string;
	apiKey?: string;
	maxToolCalls: number;
	timeoutMs: number;
	reason: string;
	escalatedFrom?: string;
}

export interface RoutingPolicy {
	defaultProfileId: string;
	taskToProfile: Partial<Record<TaskClass, string>>;
	escalationChains: Partial<Record<TaskClass, string[]>>;
}

export interface RuntimeClassificationInput {
	method: string;
	path: string;
	contentType?: string;
	accept?: string;
	hasBody: boolean;
	bodySize: number;
	authenticatedHint: boolean;
	rawBody?: string;
}

export interface RoutingConfigFile {
	profiles?: ModelProfile[];
	policy?: RoutingPolicy;
	options?: {
		cheapModel?: string;
		planningModel?: string;
		docsModel?: string;
		codingModel?: string;
		triageModel?: string;
	};
}

export interface AgentLoopResult extends TerminalToolResult {
	usage?: {
		promptTokens?: number;
		completionTokens?: number;
		totalTokens?: number;
	};
	model: string;
	toolCallsExecuted: number;
}

export interface ToolDefinition {
	type: "function";
	function: {
		name: string;
		description: string;
		strict?: boolean;
		parameters: {
			type: "object";
			additionalProperties?: boolean;
			properties: Record<string, unknown>;
			required?: string[];
		};
	};
}

export type ToolHandler = (args: Record<string, unknown>) => Promise<unknown>;
export type ToolHandlers = Record<string, ToolHandler>;

export class AgentProtocolError extends Error { }
export class MaxToolCallsError extends Error { }
export class TimeoutError extends Error { }
export class NoFreePortError extends Error { }
export class WorkspaceError extends Error { }
export class BootstrapError extends Error { }

export const RESERVED_STATE_KEYS = new Set<string>([
	"__jwt_secret",
	"__workspace_name",
	"__created_at",
	"__agent-as-a-backend_version",
	"__app_prompt"
]);
