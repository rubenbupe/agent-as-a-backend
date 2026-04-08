import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";

export class StateStore {
	private db: Database | null = null;
	private workspacePath: string | null = null;
	private dbPath: string | null = null;
	private legacyStatePath: string | null = null;
	private dbExisted = false;

	setWorkspace(workspacePath: string): void {
		this.workspacePath = workspacePath;
		this.dbPath = path.join(workspacePath, "state.db");
		this.legacyStatePath = path.join(workspacePath, "state.json");
		this.dbExisted = existsSync(this.dbPath);

		this.db = new Database(this.dbPath);
		this.db.exec(
			`CREATE TABLE IF NOT EXISTS kv_state (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			)`
		);
	}

	hasWorkspace(): boolean {
		return this.workspacePath !== null && this.dbPath !== null && this.db !== null;
	}

	getWorkspacePath(): string | null {
		return this.workspacePath;
	}

	getDbPath(): string | null {
		return this.dbPath;
	}

	keyCount(): number {
		const db = this.requireDb();
		const row = db.query("SELECT COUNT(*) as count FROM kv_state").get() as { count: number };
		return row.count;
	}

	get(key: string): unknown {
		const db = this.requireDb();
		const row = db.query("SELECT value FROM kv_state WHERE key = ?").get(key) as { value: string } | null;
		if (!row) {
			return undefined;
		}
		return this.parseValue(row.value);
	}

	has(key: string): boolean {
		const db = this.requireDb();
		const row = db.query("SELECT 1 as ok FROM kv_state WHERE key = ?").get(key) as { ok: number } | null;
		return Boolean(row?.ok);
	}

	set(key: string, value: unknown): void {
		const db = this.requireDb();
		db
			.query("INSERT INTO kv_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
			.run(key, JSON.stringify(value));
	}

	delete(key: string): boolean {
		const db = this.requireDb();
		const result = db.query("DELETE FROM kv_state WHERE key = ?").run(key);
		return result.changes > 0;
	}

	keys(prefix?: string): string[] {
		const db = this.requireDb();
		if (!prefix) {
			const rows = db.query("SELECT key FROM kv_state ORDER BY key").all() as Array<{ key: string }>;
			return rows.map((row) => row.key);
		}
		const rows = db
			.query("SELECT key FROM kv_state WHERE key LIKE ? ORDER BY key")
			.all(`${prefix}%`) as Array<{ key: string }>;
		return rows.map((row) => row.key);
	}

	async loadFromDisk(): Promise<boolean> {
		if (!this.dbPath) {
			throw new Error("Workspace is not initialized");
		}

		if (!this.dbExisted) {
			await this.migrateLegacyStateJson();
		}

		return this.dbExisted;
	}

	async flush(): Promise<void> {
		if (!this.workspacePath) {
			throw new Error("Workspace is not initialized");
		}
		await fs.mkdir(this.workspacePath, { recursive: true });
	}

	flushSync(): void {
		if (!this.db) {
			return;
		}
		this.db.exec("PRAGMA wal_checkpoint(FULL)");
	}

	query(sql: string, params: unknown[] = []): unknown[] {
		const db = this.requireDb();
		return db.query(sql).all(...params);
	}

	execute(sql: string, params: unknown[] = []): { changes: number; lastInsertRowid: number | null } {
		const db = this.requireDb();
		const result = db.query(sql).run(...params);
		const rowid = result.lastInsertRowid;
		const lastInsertRowid = typeof rowid === "bigint" ? Number(rowid) : rowid ?? null;
		return {
			changes: result.changes,
			lastInsertRowid
		};
	}

	getSchema(): {
		tables: Array<{
			name: string;
			type: string;
			sql: string | null;
			columns: Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>;
		}>;
	} {
		const db = this.requireDb();
		const tables = db
			.query(
				"SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
			)
			.all() as Array<{ name: string; type: string; sql: string | null }>;

		return {
			tables: tables.map((table) => {
				const escapedName = table.name.replace(/"/g, '""');
				const columns = db.query(`PRAGMA table_info("${escapedName}")`).all() as Array<{
					name: string;
					type: string;
					notnull: number;
					dflt_value: unknown;
					pk: number;
				}>;

				return {
					...table,
					columns
				};
			})
		};
	}

	private requireDb(): Database {
		if (!this.db) {
			throw new Error("Workspace is not initialized");
		}
		return this.db;
	}

	private parseValue(rawValue: string): unknown {
		try {
			return JSON.parse(rawValue) as unknown;
		} catch {
			return rawValue;
		}
	}

	private async migrateLegacyStateJson(): Promise<void> {
		if (!this.legacyStatePath) {
			return;
		}

		try {
			const raw = await fs.readFile(this.legacyStatePath, "utf8");
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			const db = this.requireDb();
			const insert = db.query(
				"INSERT INTO kv_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
			);
			for (const [key, value] of Object.entries(parsed)) {
				insert.run(key, JSON.stringify(value));
			}
			this.dbExisted = Object.keys(parsed).length > 0;
		} catch (error) {
			const err = error as NodeJS.ErrnoException;
			if (err.code === "ENOENT") {
				this.dbExisted = false;
				return;
			}
			throw error;
		}
	}
}
