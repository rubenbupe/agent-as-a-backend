import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { AgentLoopResult, RoutingDecision, ToolHandlers, ToolDefinition } from "./types.js";
import { AgentProtocolError, MaxToolCallsError } from "./types.js";

interface AgentLoopOptions {
	client: OpenAI;
	model: string;
	apiMode?: "chat" | "completions";
	messages: ChatCompletionMessageParam[];
	tools: ToolDefinition[];
	handlers: ToolHandlers;
	terminalTools: string[];
	maxCalls: number;
	verbose: boolean;
	routingDecision?: RoutingDecision;
}

function summarizeForLog(value: unknown, maxLength = 500): string {
	let serialized = "";
	try {
		serialized = JSON.stringify(value);
	} catch {
		serialized = String(value);
	}

	if (serialized.length <= maxLength) {
		return serialized;
	}

	return `${serialized.slice(0, maxLength)}...<truncated>`;
}

function asToolResultMessage(toolCallId: string, result: unknown): ChatCompletionMessageParam {
	return {
		role: "tool",
		tool_call_id: toolCallId,
		content: JSON.stringify(result)
	};
}

function safeJsonParse(input: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(input) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		return parsed as Record<string, unknown>;
	} catch {
		return {};
	}
}

function extractJsonObject(raw: string): string {
	const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
	if (fenced?.[1]) {
		return fenced[1].trim();
	}

	const trimmed = raw.trim();
	const first = trimmed.indexOf("{");
	const last = trimmed.lastIndexOf("}");
	if (first >= 0 && last > first) {
		return trimmed.slice(first, last + 1);
	}

	return trimmed;
}

function buildCompletionsPrompt(args: {
	messages: ChatCompletionMessageParam[];
	tools: ToolDefinition[];
	history: Array<{ role: "assistant" | "tool"; content: string }>;
}): string {
	const toolSpec = args.tools
		.map((tool) => ({
			name: tool.function.name,
			description: tool.function.description,
			parameters: tool.function.parameters
		}))
		.map((item) => JSON.stringify(item))
		.join("\n");

	const baseMessages = args.messages
		.map((message) => {
			const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
			return `${message.role.toUpperCase()}: ${content}`;
		})
		.join("\n\n");

	const history = args.history
		.map((item) => `${item.role.toUpperCase()}: ${item.content}`)
		.join("\n\n");

	return [
		"You are operating in tool-calling compatibility mode over completions API.",
		"You MUST choose exactly one tool to call each turn.",
		"Return ONLY a single JSON object, no prose, no markdown.",
		"JSON format:",
		'{"tool":"tool_name","arguments":{}}',
		"Available tools:",
		toolSpec,
		"Conversation:",
		baseMessages,
		history ? `\n\nTool execution history:\n${history}` : ""
	].join("\n");
}

function parseCompletionToolCall(rawText: string): { tool: string; arguments: Record<string, unknown> } | null {
	const parsed = safeJsonParse(extractJsonObject(rawText));
	const toolName =
		typeof parsed.tool === "string"
			? parsed.tool
			: typeof parsed.tool_name === "string"
				? (parsed.tool_name as string)
				: typeof parsed.name === "string"
					? (parsed.name as string)
					: "";

	if (!toolName) {
		return null;
	}

	const args = parsed.arguments;
	if (!args || typeof args !== "object" || Array.isArray(args)) {
		return { tool: toolName, arguments: {} };
	}

	return { tool: toolName, arguments: args as Record<string, unknown> };
}

export async function agentLoop(opts: AgentLoopOptions): Promise<AgentLoopResult> {
	let callCount = 0;
	let cycleCount = 0;
	const apiMode = opts.apiMode ?? "chat";
	const completionsHistory: Array<{ role: "assistant" | "tool"; content: string }> = [];

	while (callCount < opts.maxCalls) {
		cycleCount += 1;
		if (opts.verbose) {
			process.stderr.write(
				`[agent-loop] cycle=${cycleCount} usedCalls=${callCount}/${opts.maxCalls} model=${opts.model}\n`
			);
			if (opts.routingDecision) {
				process.stderr.write(
					`[router] taskClass=${opts.routingDecision.taskClass} profile=${opts.routingDecision.profileId} reason=${opts.routingDecision.reason}\n`
				);
			}
		}

		if (apiMode === "completions") {
			let completion;
			try {
				completion = await opts.client.completions.create({
					model: opts.model,
					prompt: buildCompletionsPrompt({
						messages: opts.messages,
						tools: opts.tools,
						history: completionsHistory
					}),
					temperature: 0
				} as Record<string, unknown> as never);
			} catch (error) {
				throw error;
			}

			const rawText = completion.choices?.[0]?.text ?? "";
			const toolCall = parseCompletionToolCall(rawText);
			if (!toolCall) {
				throw new AgentProtocolError("Completion response did not contain a valid JSON tool call");
			}

			completionsHistory.push({ role: "assistant", content: rawText });

			callCount += 1;
			if (opts.verbose) {
				process.stderr.write(`[tool] call name=${toolCall.tool} args=${summarizeForLog(toolCall.arguments)}\n`);
			}

			const handler = opts.handlers[toolCall.tool];
			const result = handler ? await handler(toolCall.arguments) : { error: `Unknown tool: ${toolCall.tool}` };

			if (opts.verbose) {
				process.stderr.write(`[tool] result name=${toolCall.tool} output=${summarizeForLog(result)}\n`);
			}

			completionsHistory.push({
				role: "tool",
				content: JSON.stringify({ tool: toolCall.tool, result })
			});

			if (opts.terminalTools.includes(toolCall.tool)) {
				if (opts.verbose) {
					process.stderr.write(`[agent-loop] terminalTool=${toolCall.tool} cycle=${cycleCount}\n`);
				}
				return {
					terminalTool: toolCall.tool as AgentLoopResult["terminalTool"],
					result,
					model: opts.model,
					toolCallsExecuted: callCount,
					usage: {
						promptTokens: completion.usage?.prompt_tokens,
						completionTokens: completion.usage?.completion_tokens,
						totalTokens: completion.usage?.total_tokens
					}
				};
			}

			if (callCount >= opts.maxCalls) {
				throw new MaxToolCallsError(`Max tool calls reached: ${opts.maxCalls}`);
			}

			continue;
		}

		let response;
		try {
			response = await opts.client.chat.completions.create({
				model: opts.model,
				messages: opts.messages,
				tools: opts.tools,
				tool_choice: "required",
			} as Record<string, unknown> as never);
		} catch (error) {
			const message = (error as Error).message ?? "Unknown model error";
			const lowered = message.toLowerCase();

			const isNotChatModel =
				lowered.includes("not a chat model") ||
				(lowered.includes("chat/completions") && lowered.includes("not supported"));

			if (isNotChatModel) {
				throw new Error(
					`Model '${opts.model}' is not compatible with chat.completions + tool calling. ` +
					`Use a chat-capable model (e.g. gpt-4o, gpt-4.1) or route this profile with apiMode='completions'.`
				);
			}

			throw error;
		}

		const choice = response.choices[0];
		const assistantMessage = choice?.message;
		if (!assistantMessage || choice.finish_reason !== "tool_calls" || !assistantMessage.tool_calls?.length) {
			throw new AgentProtocolError("Agent did not call any tool");
		}

		if (opts.verbose) {
			process.stderr.write(
				`[agent-loop] cycle=${cycleCount} toolCalls=${assistantMessage.tool_calls.length}\n`
			);
		}

		opts.messages.push({
			role: "assistant",
			content: assistantMessage.content ?? "",
			tool_calls: assistantMessage.tool_calls
		});

		for (const call of assistantMessage.tool_calls) {
			callCount += 1;
			const toolName = call.function.name;
			const toolArgs = safeJsonParse(call.function.arguments);

			if (opts.verbose) {
				process.stderr.write(`[tool] call name=${toolName} args=${summarizeForLog(toolArgs)}\n`);
			}

			const handler = opts.handlers[toolName];
			const result = handler ? await handler(toolArgs) : { error: `Unknown tool: ${toolName}` };

			if (opts.verbose) {
				process.stderr.write(`[tool] result name=${toolName} output=${summarizeForLog(result)}\n`);
			}

			opts.messages.push(asToolResultMessage(call.id, result));

			if (opts.terminalTools.includes(toolName)) {
				if (opts.verbose) {
					process.stderr.write(`[agent-loop] terminalTool=${toolName} cycle=${cycleCount}\n`);
				}
				return {
					terminalTool: toolName as AgentLoopResult["terminalTool"],
					result,
					model: opts.model,
					toolCallsExecuted: callCount,
					usage: {
						promptTokens: response.usage?.prompt_tokens,
						completionTokens: response.usage?.completion_tokens,
						totalTokens: response.usage?.total_tokens
					}
				};
			}

			if (callCount >= opts.maxCalls) {
				throw new MaxToolCallsError(`Max tool calls reached: ${opts.maxCalls}`);
			}
		}
	}

	throw new MaxToolCallsError(`Max tool calls reached: ${opts.maxCalls}`);
}
