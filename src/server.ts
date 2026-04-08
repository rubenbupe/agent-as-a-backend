import http from "node:http";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { agentLoop } from "./agent.js";
import { buildRuntimeInstruction } from "./prompts.js";
import { buildTools } from "./tools/index.js";
import { loadRoutingConfig, ModelRouter } from "./model-router.js";
import { createClientForDecision } from "./providers.js";
import { recordInferenceMetrics } from "./metrics.js";
import type { StateStore } from "./state.js";
import type {
	AgentAsABackendConfig,
	RuntimeClassificationInput,
	RequestContext,
	Workspace
} from "./types.js";
import { AgentProtocolError, MaxToolCallsError, TimeoutError } from "./types.js";

interface ServerOptions {
	port: number;
	workspace: Workspace;
	state: StateStore;
	config: AgentAsABackendConfig;
	systemPrompt: string;
}

interface BodyReadResult {
	rawBody: string;
	body: unknown;
	tooLarge: boolean;
}

interface RuntimeHttpResponse {
	status: number;
	headers: Record<string, string>;
	body: string;
}

async function listWorkspaceNotes(workspace: Workspace): Promise<string[]> {
	try {
		const entries = await readdir(workspace.notesPath, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
			.map((entry) => entry.name.replace(/\.md$/i, ""))
			.sort((left, right) => left.localeCompare(right));
	} catch {
		return [];
	}
}

async function readWorkspaceNotes(
	workspace: Workspace,
	noteNames: string[]
): Promise<Array<{ filename: string; content: string }>> {
	const notes: Array<{ filename: string; content: string }> = [];

	for (const name of noteNames) {
		try {
			const fullPath = path.join(workspace.notesPath, `${name}.md`);
			const content = await readFile(fullPath, "utf8");
			notes.push({ filename: name, content });
		} catch {
			notes.push({ filename: name, content: "" });
		}
	}

	return notes;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
	if (!cookieHeader) {
		return {};
	}
	return cookieHeader
		.split(";")
		.map((chunk) => chunk.trim())
		.filter(Boolean)
		.reduce<Record<string, string>>((acc, cookie) => {
			const [name, ...rest] = cookie.split("=");
			if (!name || rest.length === 0) {
				return acc;
			}
			acc[name.trim()] = decodeURIComponent(rest.join("=").trim());
			return acc;
		}, {});
}

function normalizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
	const normalized: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (typeof value === "undefined") {
			continue;
		}
		normalized[key.toLowerCase()] = Array.isArray(value) ? value.join(",") : value;
	}
	return normalized;
}

function parseBody(rawBody: string, contentType: string | undefined): unknown {
	if (!rawBody) {
		return null;
	}

	if (contentType?.includes("application/json")) {
		try {
			return JSON.parse(rawBody);
		} catch {
			return null;
		}
	}

	if (contentType?.includes("text/")) {
		return rawBody;
	}

	return null;
}

async function readRequestBody(req: http.IncomingMessage, maxSize = 1_048_576): Promise<BodyReadResult> {
	return new Promise<BodyReadResult>((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		let tooLarge = false;

		req.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > maxSize) {
				tooLarge = true;
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});

		req.on("end", () => {
			if (tooLarge) {
				resolve({ rawBody: "", body: null, tooLarge: true });
				return;
			}
			const rawBody = Buffer.concat(chunks).toString("utf8");
			const body = parseBody(rawBody, req.headers["content-type"]);
			resolve({ rawBody, body, tooLarge: false });
		});

		req.on("error", reject);
		req.on("aborted", () => {
			if (tooLarge) {
				resolve({ rawBody: "", body: null, tooLarge: true });
			} else {
				reject(new Error("Request aborted"));
			}
		});
	});
}

function toAgentHttpResponse(payload: {
	status: number;
	headers?: Record<string, string>;
	body: unknown;
}): RuntimeHttpResponse {
	const status = Number(payload.status);
	const headers: Record<string, string> = { ...(payload.headers ?? {}) };
	const normalizedBody: unknown = payload.body;

	if (typeof normalizedBody === "string") {
		return {
			status,
			headers,
			body: normalizedBody
		};
	}

	const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === "content-type");
	if (!hasContentType) {
		headers["Content-Type"] = "application/json; charset=utf-8";
	}

	return {
		status,
		headers,
		body: JSON.stringify(normalizedBody ?? null)
	};
}

export function startServer(opts: ServerOptions): http.Server {
	const routing = loadRoutingConfig(opts.config);
	const router = new ModelRouter(routing.profiles, routing.policy, opts.config);
	const recentFailures = new Map<string, { count: number; lastFailureAt: number }>();

	const isRetryableProviderError = (error: unknown): boolean => {
		const asRecord = (error ?? {}) as Record<string, unknown>;
		const status = typeof asRecord.status === "number" ? asRecord.status : undefined;
		const code = typeof asRecord.code === "string" ? asRecord.code.toLowerCase() : "";
		const message = (asRecord.message ?? "").toString().toLowerCase();

		if (status === 429 || (typeof status === "number" && status >= 500)) {
			return true;
		}

		if (
			code.includes("rate") ||
			code.includes("timeout") ||
			code.includes("overloaded") ||
			message.includes("rate limit") ||
			message.includes("timeout") ||
			message.includes("server had an error") ||
			message.includes("temporarily unavailable")
		) {
			return true;
		}

		return false;
	};

	const shouldEscalate = (error: unknown, endpointKey: string): boolean => {
		if (
			error instanceof MaxToolCallsError ||
			error instanceof TimeoutError ||
			error instanceof AgentProtocolError ||
			isRetryableProviderError(error)
		) {
			return true;
		}

		const tracked = recentFailures.get(endpointKey);
		if (!tracked) {
			return false;
		}

		const withinWindow = Date.now() - tracked.lastFailureAt < 5 * 60_000;
		return withinWindow && tracked.count > 1;
	};

	const server = http.createServer(async (req, res) => {
		try {
			const startedAt = Date.now();
			const bodyRead = await readRequestBody(req);
			if (bodyRead.tooLarge) {
				res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
				res.end(JSON.stringify({ error: "Request body too large" }));
				return;
			}

			const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
			const headers = normalizeHeaders(req.headers);
			const query = Object.fromEntries(url.searchParams.entries());
			const cookies = parseCookies(headers.cookie);

			const context: RequestContext = {
				method: (req.method ?? "GET").toUpperCase(),
				path: url.pathname,
				query,
				headers,
				cookies,
				body: bodyRead.body,
				raw_body: bodyRead.rawBody
			};

			if (opts.config.verbose) {
				process.stderr.write(
					`[runtime] request method=${context.method} path=${context.path} query=${JSON.stringify(context.query)}\n`
				);
			}
			const notesCatalog = await listWorkspaceNotes(opts.workspace);
			const notesContent = await readWorkspaceNotes(opts.workspace, notesCatalog);
			if (opts.config.verbose) {
				process.stderr.write(
					`[runtime] notes-catalog count=${notesCatalog.length} notes-content count=${notesContent.length}\n`
				);
			}

			const { definitions, handlers } = buildTools({
				phase: "runtime",
				config: opts.config,
				state: opts.state,
				homeDir: "",
				getWorkspace: () => opts.workspace,
				setWorkspace: () => undefined,
				setPendingResponse: () => undefined
			});

			const baseMessages: ChatCompletionMessageParam[] = [
				{ role: "system", content: opts.systemPrompt },
				{ role: "user", content: buildRuntimeInstruction(context, { notesCatalog, notesContent }) }
			];

			const classificationInput: RuntimeClassificationInput = {
				method: context.method,
				path: context.path,
				contentType: context.headers["content-type"],
				accept: context.headers.accept,
				hasBody: context.raw_body.length > 0,
				bodySize: Buffer.byteLength(context.raw_body, "utf8"),
				authenticatedHint: Boolean(context.cookies.session || context.headers.authorization),
				rawBody: context.raw_body
			};

			let decision = router.resolveRuntimeTask(classificationInput);

			if (opts.config.verbose) {
				process.stderr.write(
					`[router] classify ${decision.taskClass} for ${context.method} ${context.path}\n`
				);
				process.stderr.write(
					`[router] choose profile=${decision.profileId} model=${decision.model}\n`
				);
			}

			const endpointKey = `${context.method}:${context.path}`;
			let terminal;
			let lastError: unknown;

			for (let attempt = 0; attempt < 3; attempt += 1) {
				const attemptStartedAt = Date.now();
				try {
					const client = createClientForDecision(decision);
					const runtimePromise = agentLoop({
						client,
						model: decision.model,
						apiMode: decision.apiMode,
						messages: [...baseMessages],
						tools: definitions,
						handlers,
						terminalTools: ["set_response"],
						maxCalls: decision.maxToolCalls,
						verbose: opts.config.verbose,
						routingDecision: decision
					});

					const timeoutPromise = new Promise<never>((_, reject) => {
						setTimeout(() => reject(new TimeoutError("Agent timeout")), decision.timeoutMs);
					});

					terminal = await Promise.race([runtimePromise, timeoutPromise]);

					recentFailures.delete(endpointKey);
					await recordInferenceMetrics({
						workspacePath: opts.workspace.path,
						event: {
							timestamp: new Date().toISOString(),
							phase: "runtime",
							taskClass: decision.taskClass,
							profileId: decision.profileId,
							model: decision.model,
							path: context.path,
							method: context.method,
							durationMs: Date.now() - attemptStartedAt,
							toolCallsExecuted: terminal.toolCallsExecuted,
							success: true,
							escalatedFrom: decision.escalatedFrom
						}
					});

					break;
				} catch (error) {
					lastError = error;
					recentFailures.set(endpointKey, {
						count: (recentFailures.get(endpointKey)?.count ?? 0) + 1,
						lastFailureAt: Date.now()
					});

					await recordInferenceMetrics({
						workspacePath: opts.workspace.path,
						event: {
							timestamp: new Date().toISOString(),
							phase: "runtime",
							taskClass: decision.taskClass,
							profileId: decision.profileId,
							model: decision.model,
							path: context.path,
							method: context.method,
							durationMs: Date.now() - attemptStartedAt,
							toolCallsExecuted: 0,
							success: false,
							errorName: (error as Error).name,
							escalatedFrom: decision.escalatedFrom
						}
					});

					if (!shouldEscalate(error, endpointKey)) {
						throw error;
					}

					const nextDecision = router.escalate(decision.taskClass, decision.profileId);
					if (!nextDecision) {
						throw error;
					}

					if (opts.config.verbose) {
						process.stderr.write(
							`[router] escalate ${decision.profileId} -> ${nextDecision.profileId} due to ${(error as Error).name}\n`
						);
					}

					decision = nextDecision;
				}
			}

			if (!terminal) {
				throw lastError ?? new Error("Runtime did not provide a response");
			}

			if (terminal.terminalTool !== "set_response") {
				throw new Error("Runtime did not provide a response");
			}
			const result = terminal.result as {
				status?: number;
				headers?: Record<string, string>;
				body?: unknown;
				error?: string;
			};
			if (result.error) {
				throw new Error(result.error);
			}
			if (typeof result.status !== "number") {
				throw new Error("Runtime did not provide a response");
			}
			const finalResponse = toAgentHttpResponse({
				status: result.status,
				headers: result.headers,
				body: result.body
			});

			if (opts.config.verbose) {
				process.stderr.write(
					`[runtime] response status=${finalResponse.status} durationMs=${Date.now() - startedAt}\n`
				);
			}

			res.writeHead(finalResponse.status, finalResponse.headers);
			res.end(finalResponse.body);
		} catch (error) {
			if (error instanceof TimeoutError) {
				res.writeHead(504, { "Content-Type": "application/json; charset=utf-8" });
				res.end(JSON.stringify({ error: "Agent timeout" }));
				return;
			}

			if (error instanceof MaxToolCallsError) {
				res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
				res.end(JSON.stringify({ error: "Max tool calls reached" }));
				return;
			}

			res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
			res.end(
				JSON.stringify({
					error: "Internal agent error",
					detail: (error as Error).message
				})
			);
		}
	});

	server.listen(opts.port, () => {
		console.log(`[agent-as-a-backend] Workspace: ${opts.workspace.path}`);
		console.log(`[agent-as-a-backend] Ready → http://localhost:${opts.port}`);
	});

	const shutdown = (signal: string) => {
		try {
			opts.state.flushSync();
		} catch (error) {
			process.stderr.write(`[agent-as-a-backend] Failed to flush on ${signal}: ${(error as Error).message}\n`);
		}

		server.close(() => process.exit(0));
	};

	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));

	return server;
}
