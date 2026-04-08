import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition, ToolHandlers, Workspace } from "../types.js";

interface SharedToolContext {
	verbose: boolean;
	getWorkspace: () => Workspace | null;
}

const sharedDefinitions: ToolDefinition[] = [
	{
		type: "function",
		function: {
			name: "write_note",
			description: "Append a markdown note under the workspace notes folder",
			parameters: {
				type: "object",
				properties: {
					filename: { type: "string" },
					content: { type: "string" }
				},
				required: ["filename", "content"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "read_note",
			description: "Read a markdown note from the workspace notes folder",
			parameters: {
				type: "object",
				properties: {
					filename: { type: "string" }
				},
				required: ["filename"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "log",
			description: "Emit a timestamped log line to stderr",
			parameters: {
				type: "object",
				properties: {
					level: { type: "string", enum: ["info", "warn", "error"] },
					message: { type: "string" }
				},
				required: ["level", "message"]
			}
		}
	}
];

export function getSharedToolDefinitions(): ToolDefinition[] {
	return sharedDefinitions;
}

export function createSharedToolHandlers(ctx: SharedToolContext): ToolHandlers {
	return {
		write_note: async (args) => {
			try {
				const workspace = ctx.getWorkspace();
				if (!workspace) {
					return { error: "Workspace is not initialized" };
				}

				const filename = String(args.filename ?? "").trim();
				const content = String(args.content ?? "");
				if (!filename) {
					return { error: "filename is required" };
				}

				const safeFilename = filename.replace(/[^a-zA-Z0-9-_]/g, "-");
				const outputPath = path.join(workspace.notesPath, `${safeFilename}.md`);
				await mkdir(workspace.notesPath, { recursive: true });
				await appendFile(outputPath, `${content}\n`, "utf8");
				return { path: outputPath };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		read_note: async (args) => {
			try {
				const workspace = ctx.getWorkspace();
				if (!workspace) {
					return { error: "Workspace is not initialized" };
				}

				const filename = String(args.filename ?? "").trim();
				if (!filename) {
					return { error: "filename is required" };
				}

				const safeFilename = filename.replace(/[^a-zA-Z0-9-_]/g, "-");
				const inputPath = path.join(workspace.notesPath, `${safeFilename}.md`);
				const content = await readFile(inputPath, "utf8");
				return { filename: safeFilename, content };
			} catch (error) {
				return { error: (error as Error).message };
			}
		},
		log: async (args) => {
			try {
				const levelRaw = String(args.level ?? "info");
				const level = ["info", "warn", "error"].includes(levelRaw) ? levelRaw : "info";
				const message = String(args.message ?? "");

				if (level === "info" && !ctx.verbose) {
					return { ok: true };
				}

				process.stderr.write(`[agent-as-a-backend][${new Date().toISOString()}][${level}] ${message}\n`);
				return { ok: true };
			} catch (error) {
				return { error: (error as Error).message };
			}
		}
	};
}
