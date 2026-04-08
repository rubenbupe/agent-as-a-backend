import bcrypt from "bcryptjs";
import jwt, { JsonWebTokenError, TokenExpiredError } from "jsonwebtoken";
import type { ToolDefinition, ToolHandlers } from "../types.js";
import type { StateStore } from "../state.js";
import { RESERVED_STATE_KEYS } from "../types.js";

interface RuntimeToolContext {
	state: StateStore;
	setPendingResponse: (response: {
		status: number;
		headers?: Record<string, string>;
		body: unknown;
	}) => void;
}

const runtimeDefinitions: ToolDefinition[] = [
	{
		type: "function",
		function: {
			name: "set_response",
			description:
				"Sets the final outgoing HTTP response. Put HTTP headers in resHeaders only. Never embed headers/cookies in body.",
			parameters: {
				type: "object",
				properties: {
					status: {
						type: "number",
						description: "HTTP status code, such as 200, 400, 404, or 500."
					},
					resHeaders: {
						description: "HTTP response headers as key-value pairs. Put Content-Type, Set-Cookie, Location, etc. here. Never put headers inside body.",
					},
					body: {

					}
				},
				required: ["status", "body", "resHeaders"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "read_state",
			description: "Read one key from state store",
			parameters: {
				type: "object",
				properties: {
					key: { type: "string" }
				},
				required: ["key"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "write_state",
			description: "Write one key into state store",
			parameters: {
				type: "object",
				properties: {
					key: { type: "string" },
					value: {}
				},
				required: ["key", "value"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "delete_state",
			description: "Delete one key from state store",
			parameters: {
				type: "object",
				properties: {
					key: { type: "string" }
				},
				required: ["key"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "list_state_keys",
			description: "List keys from state store with optional prefix",
			parameters: {
				type: "object",
				properties: {
					prefix: { type: "string" }
				}
			}
		}
	},
	{
		type: "function",
		function: {
			name: "db_query",
			description: "Run a read-only SQL query (SELECT/PRAGMA/WITH) against the SQLite workspace database",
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
			name: "db_execute",
			description: "Run a write or schema SQL statement (INSERT/UPDATE/DELETE/CREATE/ALTER/DROP) against SQLite",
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
			description: "Inspect current SQLite schema: tables/views and columns",
			parameters: {
				type: "object",
				properties: {}
			}
		}
	},
	{
		type: "function",
		function: {
			name: "hash_password",
			description: "Generate bcrypt hash from plain text password",
			parameters: {
				type: "object",
				properties: {
					password: { type: "string" },
					rounds: { type: "number" }
				},
				required: ["password"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "verify_password",
			description: "Verify plain text password against bcrypt hash",
			parameters: {
				type: "object",
				properties: {
					password: { type: "string" },
					hash: { type: "string" }
				},
				required: ["password", "hash"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "generate_token",
			description: "Generate JWT signed with workspace secret",
			parameters: {
				type: "object",
				properties: {
					payload: { type: "object", additionalProperties: true },
					expires_in: { type: "string" }
				},
				required: ["payload"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "verify_token",
			description: "Verify and decode JWT token",
			parameters: {
				type: "object",
				properties: {
					token: { type: "string" }
				},
				required: ["token"]
			}
		}
	}
];

function isReservedKey(key: string): boolean {
	return RESERVED_STATE_KEYS.has(key);
}

function getJwtSecret(state: StateStore): string {
	const secret = state.get("__jwt_secret");
	if (!secret || typeof secret !== "string") {
		throw new Error("JWT secret not initialized");
	}
	return secret;
}

export function getRuntimeToolDefinitions(): ToolDefinition[] {
	return runtimeDefinitions;
}

export function createRuntimeToolHandlers(ctx: RuntimeToolContext): ToolHandlers {
	return {
		set_response: async (args) => {
			try {
				const status = Number(args.status);
				if (!Number.isInteger(status) || status < 100 || status > 599) {
					return { error: "Invalid status code" };
				}

				const hasBody = Object.prototype.hasOwnProperty.call(args, "body");
				if (!hasBody || typeof args.body === "undefined") {
					return { error: "body is required" };
				}

				const headersRaw = args.resHeaders;
				const headers: Record<string, string> = {};
				if (headersRaw && typeof headersRaw === "object" && !Array.isArray(headersRaw)) {
					for (const [key, value] of Object.entries(headersRaw as Record<string, unknown>)) {
						headers[String(key)] = String(value);
					}
				}

				const payload = {
					status,
					headers,
					body: args.body
				};

				ctx.setPendingResponse(payload);

				return payload;
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		read_state: async (args) => {
			try {
				const key = String(args.key ?? "");
				if (!key) {
					return { error: "key is required" };
				}
				if (isReservedKey(key)) {
					return { error: "Access denied for reserved key" };
				}
				return {
					value: ctx.state.get(key) ?? null,
					exists: ctx.state.has(key)
				};
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		write_state: async (args) => {
			try {
				const key = String(args.key ?? "");
				if (!key) {
					return { error: "key is required" };
				}
				if (isReservedKey(key)) {
					return { error: "Cannot write reserved key" };
				}
				ctx.state.set(key, args.value);
				return { ok: true };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		delete_state: async (args) => {
			try {
				const key = String(args.key ?? "");
				if (!key) {
					return { error: "key is required" };
				}
				if (isReservedKey(key)) {
					return { error: "Cannot delete reserved key" };
				}
				return { deleted: ctx.state.delete(key) };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		list_state_keys: async (args) => {
			try {
				const prefix = args.prefix ? String(args.prefix) : undefined;
				return {
					keys: ctx.state.keys(prefix).filter((key) => !isReservedKey(key))
				};
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		db_query: async (args) => {
			try {
				const sql = String(args.sql ?? "").trim();
				if (!sql) {
					return { error: "sql is required" };
				}

				const allowed = /^(select|with|pragma)\b/i.test(sql);
				if (!allowed) {
					return { error: "db_query only allows SELECT, WITH, or PRAGMA statements" };
				}

				const params = Array.isArray(args.params) ? args.params : [];
				const rows = ctx.state.query(sql, params);
				return {
					rows,
					row_count: rows.length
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
		hash_password: async (args) => {
			try {
				const password = String(args.password ?? "");
				const rounds = Number(args.rounds ?? 10);
				if (!password) {
					return { error: "password is required" };
				}
				if (!Number.isInteger(rounds) || rounds < 4 || rounds > 15) {
					return { error: "rounds must be an integer between 4 and 15" };
				}
				return { hash: await bcrypt.hash(password, rounds) };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		verify_password: async (args) => {
			try {
				const password = String(args.password ?? "");
				const hash = String(args.hash ?? "");
				if (!password || !hash) {
					return { error: "password and hash are required" };
				}
				return { valid: await bcrypt.compare(password, hash) };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		generate_token: async (args) => {
			try {
				const payload = (args.payload ?? {}) as Record<string, unknown>;
				const expiresIn = String(args.expires_in ?? "7d") as jwt.SignOptions["expiresIn"];
				const secret = getJwtSecret(ctx.state);
				const token = jwt.sign(payload, secret, { expiresIn });
				return { token };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		verify_token: async (args) => {
			try {
				const token = String(args.token ?? "").trim();
				if (!token) {
					return { valid: false, reason: "malformed" };
				}
				const secret = getJwtSecret(ctx.state);
				const payload = jwt.verify(token, secret) as Record<string, unknown>;
				return { valid: true, payload };
			} catch (error) {
				if (error instanceof TokenExpiredError) {
					return { valid: false, reason: "expired" };
				}
				if (error instanceof JsonWebTokenError) {
					if (error.message.includes("signature")) {
						return { valid: false, reason: "invalid_signature" };
					}
					return { valid: false, reason: "malformed" };
				}
				return { valid: false, reason: "malformed" };
			}
		}
	};
}
