import type { RuntimeClassificationInput, TaskClass } from "./types.js";

const SCHEMA_PATTERN = /(migrate|schema|table|index|column|constraint|foreign key)/i;
const DOCS_PATTERN = /(docs?|contract|schema-note|state-schema|api-contracts)/i;

export function classifyRuntimeTask(input: RuntimeClassificationInput): TaskClass {
	const method = input.method.toUpperCase();
	const path = input.path.toLowerCase();
	const accept = (input.accept ?? "").toLowerCase();
	const contentType = (input.contentType ?? "").toLowerCase();
	const textBody = input.rawBody ?? "";
	const mergedText = `${path} ${textBody}`;

	if (SCHEMA_PATTERN.test(mergedText)) {
		return "runtime-schema";
	}

	if (DOCS_PATTERN.test(mergedText)) {
		return "runtime-docs-update";
	}

	if (input.bodySize > 20_000) {
		return "runtime-complex";
	}

	if (path.startsWith("/api/auth")) {
		return "runtime-auth";
	}

	if (!path.startsWith("/api") && accept.includes("text/html")) {
		return "runtime-html";
	}

	if (path.startsWith("/api") && method === "GET" && !input.hasBody) {
		return "runtime-api";
	}

	if (path.startsWith("/api") && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
		return "runtime-api";
	}

	if (method === "GET" && !path.startsWith("/api")) {
		return "runtime-simple";
	}

	if (contentType.includes("application/json") || path.startsWith("/api")) {
		return "runtime-triage";
	}

	return "runtime-simple";
}
