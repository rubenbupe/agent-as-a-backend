declare module "bun:sqlite" {
	export interface SqliteRunResult {
		changes: number;
		lastInsertRowid?: number | bigint | null;
	}

	export interface SqliteStatement<T = unknown> {
		run(...params: unknown[]): SqliteRunResult;
		get(...params: unknown[]): T | null;
		all(...params: unknown[]): T[];
	}

	export class Database {
		constructor(filename: string);
		exec(sql: string): void;
		query<T = unknown>(sql: string): SqliteStatement<T>;
	}
}
