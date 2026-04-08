import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { TaskClass } from "./types.js";

export interface InferenceMetricEvent {
	timestamp: string;
	phase: "bootstrap" | "runtime";
	taskClass: TaskClass;
	profileId: string;
	model: string;
	path?: string;
	method?: string;
	durationMs: number;
	toolCallsExecuted: number;
	success: boolean;
	errorName?: string;
	escalatedFrom?: string;
}

async function appendMetric(filePath: string, event: InferenceMetricEvent): Promise<void> {
	await mkdir(path.dirname(filePath), { recursive: true });
	await appendFile(filePath, `${JSON.stringify(event)}\n`, "utf8");
}

export async function recordInferenceMetrics(args: {
	workspacePath: string;
	event: InferenceMetricEvent;
}): Promise<void> {
	try {
		const metricsPath = path.join(args.workspacePath, "inference-metrics.ndjson");
		await appendMetric(metricsPath, args.event);
	} catch {
		// metrics are best-effort and must not break request flow
	}
}
