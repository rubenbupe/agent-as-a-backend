import net from "node:net";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { AgentAsABackendConfig, ToolDefinition, ToolHandlers, Workspace } from "../types.js";
import type { StateStore } from "../state.js";
import { NoFreePortError } from "../types.js";

interface BootstrapToolContext {
	config: AgentAsABackendConfig;
	state: StateStore;
	getWorkspace: () => Workspace | null;
	setWorkspace: (workspace: Workspace) => void;
	homeDir: string;
}

const bootstrapDefinitions: ToolDefinition[] = [
	{
		type: "function",
		function: {
			name: "find_free_port",
			description: "Find an available TCP port",
			parameters: {
				type: "object",
				properties: {}
			}
		}
	},
	{
		type: "function",
		function: {
			name: "init_workspace",
			description: "Create workspace folders and initialize workspace metadata",
			parameters: {
				type: "object",
				properties: {
					name: { type: "string" }
				},
				required: ["name"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "load_state",
			description: "Load persisted state from SQLite into the state store",
			parameters: {
				type: "object",
				properties: {}
			}
		}
	},
	{
		type: "function",
		function: {
			name: "db_execute",
			description: "Run a write/schema SQL statement (CREATE/ALTER/INSERT/UPDATE/DELETE) during bootstrap",
			parameters: {
				type: "object",
				properties: {
					sql: { type: "string" },
					params: {
						type: "array",
						items: {}
					}
				},
				required: ["sql"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "db_schema",
			description: "Inspect SQLite schema (tables/views and columns) during bootstrap",
			parameters: {
				type: "object",
				properties: {}
			}
		}
	},
	{
		type: "function",
		function: {
			name: "start_server",
			description: "Terminal tool that finalizes bootstrap and provides selected port",
			parameters: {
				type: "object",
				properties: {
					port: { type: "number" }
				},
				required: ["port"]
			}
		}
	}
];

async function findPortInRange(min = 3000, max = 9999, attempts = 20): Promise<number> {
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

	throw new NoFreePortError("No free port found after 20 attempts");
}

function getVersion(): string {
	return "1.0.0";
}

export function getBootstrapToolDefinitions(): ToolDefinition[] {
	return bootstrapDefinitions;
}

export function createBootstrapToolHandlers(ctx: BootstrapToolContext): ToolHandlers {
	return {
		find_free_port: async () => {
			try {
				const port = await findPortInRange();
				return { port };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		init_workspace: async (args) => {
			try {
				const rawName = String(args.name ?? "").trim();
				const name = (ctx.config.workspaceName ?? rawName).trim();
				if (!/^[a-z0-9-]+$/.test(name)) {
					return { error: "Invalid workspace name. Use lowercase letters, numbers, and hyphens" };
				}

				const workspacePath = path.join(ctx.homeDir, name);
				const notesPath = path.join(workspacePath, "notes");
				const dbPath = path.join(workspacePath, "state.db");

				const alreadyExisted = existsSync(workspacePath);

				await mkdir(notesPath, { recursive: true });

				const workspace: Workspace = {
					name,
					path: workspacePath,
					notesPath,
					dbPath
				};

				ctx.setWorkspace(workspace);
				ctx.state.setWorkspace(workspace.path);

				return {
					path: workspacePath,
					already_existed: alreadyExisted
				};
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		load_state: async () => {
			try {
				if (!ctx.state.hasWorkspace()) {
					return { error: "init_workspace must be called before load_state" };
				}

				const loaded = await ctx.state.loadFromDisk();

				const workspace = ctx.getWorkspace();
				if (workspace && !ctx.state.has("__workspace_name")) {
					ctx.state.set("__workspace_name", workspace.name);
				}
				if (!ctx.state.has("__created_at")) {
					ctx.state.set("__created_at", new Date().toISOString());
				}
				if (!ctx.state.has("__agent-as-a-backend_version")) {
					ctx.state.set("__agent-as-a-backend_version", getVersion());
				}
				if (!ctx.state.has("__app_prompt") && ctx.config.prompt.trim()) {
					ctx.state.set("__app_prompt", ctx.config.prompt.trim());
				}

				if (!ctx.state.has("__jwt_secret")) {
					const secret = crypto.randomBytes(64).toString("hex");
					ctx.state.set("__jwt_secret", secret);
				}

				return {
					loaded,
					key_count: ctx.state.keyCount()
				};
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		db_execute: async (args) => {
			try {
				const sql = String(args.sql ?? "").trim();
				if (!sql) {
					return { error: "sql is required" };
				}

				const forbidden = /^(select|with|pragma)\b/i.test(sql);
				if (forbidden) {
					return { error: "db_execute does not allow SELECT, WITH, or PRAGMA statements" };
				}

				const params = Array.isArray(args.params) ? args.params : [];
				const result = ctx.state.execute(sql, params);
				return {
					ok: true,
					changes: result.changes,
					last_insert_rowid: result.lastInsertRowid
				};
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		db_schema: async () => {
			try {
				return ctx.state.getSchema();
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		start_server: async (args) => {
			try {
				const port = Number(args.port);
				if (!Number.isInteger(port) || port <= 0 || port > 65535) {
					return { error: "Invalid port" };
				}
				return { port };
			} catch (error) {
				return { error: (error as Error).message };
			}
		}
	};
}
