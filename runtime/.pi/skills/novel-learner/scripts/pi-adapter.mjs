import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PROMPT_VERSION, SCHEMA_VERSION } from "./constants.mjs";
import { writeJsonAtomic, writeTextAtomic } from "./io.mjs";
import { createModelRouter, validatePromptContext } from "./model-routing.mjs";
import { knowledgeSelectionPrompt } from "./prompts.mjs";
import { validateModelResponseMetadata, validatePromptResponse } from "./schemas.mjs";

const DEFAULT_SYSTEM_PROMPT = "你是小说学习工作进程。严格输出一个 JSON 对象；不调用工具，不写 Markdown，不补写缺失情节，不引用大段原文。";
const MAX_FAILURE_OUTPUT_CHARACTERS = 1_000_000;
export const MAX_STREAM_BUFFER_CHARACTERS = 16 * MAX_FAILURE_OUTPUT_CHARACTERS;
const MODEL_CALL_TIMEOUT_MS = 1_800_000;
const MAX_SCHEMA_RETRY_ATTEMPTS = 2;
const STRICT_RESPONSE_TASKS = Object.freeze({
	classification: "classification",
	semantic_unit: "semantic_unit",
	chapter_cards: "chapter_cards",
	story_arcs: "story_arcs",
	story_focus_arbitration: "story_focus_arbitration",
	mechanism_evidence: "mechanism_evidence",
	emotion_supplement: "emotion_supplement",
	focus_learning: "focus_learning",
	opening_chapter: "opening_chapter",
	opening_scenes: "opening_scenes",
	opening_prose: "opening_prose",
	opening_editor: "opening_editor",
	opening_bundle: "opening_bundle",
	opening_evidence: "opening_evidence",
	single_book_observation_group: "observation_group",
	synthesis_structure_experience: "synthesis_structure_experience",
	synthesis_knowledge_compilation: "synthesis_knowledge_compilation",
	cross_book_rules: "cross_book_rules",
});
export class ResponseSchemaValidationError extends Error {
	constructor(message) {
		super(message);
		this.name = "ResponseSchemaValidationError";
	}
}

export class ModelResponseError extends Error {
	constructor(message) {
		super(message);
		this.name = "ModelResponseError";
	}
}

export class ModelCallTimeoutError extends Error {
	constructor(message) {
		super(message);
		this.name = "ModelCallTimeoutError";
	}
}

export class ContextWindowValidationError extends Error {
	constructor(message) {
		super(message);
		this.name = "ContextWindowValidationError";
	}
}

export class ModelRouteMismatchError extends Error {
	constructor(message) {
		super(message);
		this.name = "ModelRouteMismatchError";
	}
}

function jsonCandidate(text) {
	const stripped = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
	const start = stripped.indexOf("{");
	if (start < 0) throw new Error("model response contains no JSON object");
	return stripped.slice(start);
}

function errorPosition(error) {
	const message = error instanceof Error ? error.message : String(error);
	const match = message.match(/position\s+(\d+)/iu);
	return match ? Number(match[1]) : null;
}

function parseErrorAtEnd(error, candidate) {
	const position = errorPosition(error);
	if (position !== null) return position === candidate.length || position === candidate.length - 1;
	return /unexpected end|unterminated/iu.test(error instanceof Error ? error.message : String(error));
}

function scanDelimiters(candidate) {
	const stack = [];
	let inString = false;
	let escaped = false;
	for (const character of candidate) {
		if (inString) {
			if (escaped) escaped = false;
			else if (character === "\\") escaped = true;
			else if (character === "\"") inString = false;
			continue;
		}
		if (character === "\"") inString = true;
		else if (character === "{" || character === "[") stack.push(character);
		else if (character === "}" || character === "]") {
			const expected = character === "}" ? "{" : "[";
			if (stack.pop() !== expected) return { valid: false, inString, stack };
		}
	}
	return { valid: true, inString, stack };
}

function rootSiblingPropertyComma(candidate, propertyName) {
	const stack = [];
	for (let index = 0; index < candidate.length; index += 1) {
		const character = candidate[index];
		if (character === '"') {
			const start = index;
			let escaped = false;
			index += 1;
			for (; index < candidate.length; index += 1) {
				const stringCharacter = candidate[index];
				if (escaped) escaped = false;
				else if (stringCharacter === "\\") escaped = true;
				else if (stringCharacter === '"') break;
			}
			if (index >= candidate.length) return null;
			let value;
			try {
				value = JSON.parse(candidate.slice(start, index + 1));
			} catch {
				return null;
			}
			let after = index + 1;
			while (/\s/u.test(candidate[after] ?? "")) after += 1;
			if (
				value === propertyName
				&& candidate[after] === ":"
				&& stack.length === 2
				&& stack[0] === "{"
				&& stack[1] === "{"
			) {
				let comma = start - 1;
				while (comma >= 0 && /\s/u.test(candidate[comma] ?? "")) comma -= 1;
				return candidate[comma] === "," ? comma : null;
			}
			continue;
		}
		if (character === "{" || character === "[") stack.push(character);
		else if (character === "}" || character === "]") {
			const expected = character === "}" ? "{" : "[";
			if (stack.pop() !== expected) return null;
		}
	}
	return null;
}

export function repairDeterministicRootClosers(raw, parseError, validate) {
	let candidate;
	try {
		candidate = jsonCandidate(raw);
	} catch {
		return { applied: false, reason: "no_json_object" };
	}
	if (!parseErrorAtEnd(parseError, candidate)) return { applied: false, reason: "parse_error_not_at_end" };
	const scan = scanDelimiters(candidate);
	if (!scan.valid) {
		if (candidate.endsWith("}")) {
			const repairedText = `${candidate.slice(0, -1)}]}`;
			try {
				const value = JSON.parse(repairedText);
				validate(value);
				return {
					applied: true,
					reason: "missing_root_array_closer_before_outer_object",
					repairedText,
					value,
				};
			} catch {
				// Only a fully valid response may use this root-container repair.
			}
		}
		return { applied: false, reason: "mismatched_delimiter" };
	}
	if (scan.inString) return { applied: false, reason: "inside_string" };
	const comma = rootSiblingPropertyComma(candidate, "chapter_indexes");
	if (comma !== null) {
		let outerCloser;
		if (scan.stack.length === 2 && scan.stack[0] === "{" && scan.stack[1] === "{") outerCloser = "}";
		else if (scan.stack.length === 1 && scan.stack[0] === "{" && candidate.trimEnd().endsWith("}")) outerCloser = "";
		if (outerCloser !== undefined) {
			const repairedText = `${candidate.slice(0, comma)}},${candidate.slice(comma + 1)}${outerCloser}`;
			try {
				const value = JSON.parse(repairedText);
				validate(value);
				return {
					applied: true,
					reason: "missing_root_object_closer_before_chapter_indexes",
					repairedText,
					value,
				};
			} catch (error) {
				return {
					applied: false,
					reason: "repaired_value_failed_schema",
					validation_error: error instanceof Error ? error.message : String(error),
				};
			}
		}
	}
	let closers;
	let reason;
	if (scan.stack.length === 1 && scan.stack[0] === "{") {
		closers = "}";
		reason = "single_missing_outer_object_closer";
	} else if (
		scan.stack.length === 2
		&& scan.stack[0] === "{"
		&& scan.stack[1] === "["
		&& candidate.trimEnd().endsWith("}")
	) {
		closers = "]}";
		reason = "missing_root_array_and_object_closers";
	} else if (scan.stack.some((delimiter) => delimiter === "[")) {
		return { applied: false, reason: "unclosed_array" };
	} else {
		return { applied: false, reason: "not_exactly_one_unclosed_object" };
	}
	const repairedText = `${candidate}${closers}`;
	let value;
	try {
		value = JSON.parse(repairedText);
		validate(value);
	} catch (error) {
		return { applied: false, reason: "repaired_value_failed_schema", validation_error: error instanceof Error ? error.message : String(error) };
	}
	return { applied: true, reason, repairedText, value };
}

export function validatedChapterCardPrefix(value) {
	if (!value || typeof value !== "object" || !Array.isArray(value.cards) || value.cards.length < 2) return null;
	const cards = [];
	let validationError = null;
	for (const card of value.cards) {
		try {
			validatePromptResponse("chapter_cards", { cards: [card] });
			cards.push(card);
		} catch (error) {
			validationError = error instanceof Error ? error.message : String(error);
			break;
		}
	}
	if (cards.length === 0 || cards.length === value.cards.length) return null;
	return {
		payload: { cards },
		accepted_card_count: cards.length,
		original_card_count: value.cards.length,
		first_rejected_card_index: cards.length,
		first_rejected_validation_error: validationError,
	};
}

function responseText(message) {
	return message.content.filter((block) => block.type === "text").map((block) => block.text).join("");
}

function appendTail(existing, value, maximumCharacters) {
	const text = typeof value === "string" ? value : String(value);
	if (text.length >= maximumCharacters) return text.slice(-maximumCharacters);
	return `${existing.slice(-(maximumCharacters - text.length))}${text}`;
}

function safeLiveStatusBookId(value) {
	return String(value ?? "unassigned").replace(/[^A-Za-z0-9._-]/gu, "_");
}

function contextPercent(tokens, contextWindow) {
	if (!Number.isFinite(tokens) || !Number.isFinite(contextWindow) || contextWindow <= 0) return null;
	return Number(((tokens / contextWindow) * 100).toFixed(1));
}

export function locatePiCli() {
	if (process.env.PI_NOVEL_CLI_PATH && existsSync(process.env.PI_NOVEL_CLI_PATH)) return process.env.PI_NOVEL_CLI_PATH;
	if (process.env.APPDATA) {
		const globalCli = join(process.env.APPDATA, "npm", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js");
		if (existsSync(globalCli)) return globalCli;
	}
	const localCli = resolve("packages", "coding-agent", "dist", "cli.js");
	if (existsSync(localCli)) return localCli;
	throw new Error("Pi CLI not found. Set PI_NOVEL_CLI_PATH or install/build pi-coding-agent.");
}

export class PiAdapter {
	constructor(options = {}) {
		if (options.provider || options.model || options.thinking || options.ordinaryThinking || options.criticalThinking) {
			throw new Error("global model settings are disabled; configure explicit model profiles and task routes");
		}
		this.root = options.root ?? process.cwd();
		this.cliPath = options.cliPath ?? locatePiCli();
		this.modelRouter = options.modelRouter ?? createModelRouter();
		this.spawnProcess = options.spawnProcess ?? spawn;
		this.modelCallTimeoutMs = options.modelCallTimeoutMs ?? MODEL_CALL_TIMEOUT_MS;
		this.responseLogDirectory = options.responseLogDirectory ?? resolve(this.root, "novel-knowledge", "model-responses");
		this.liveStatusDirectory = options.liveStatusDirectory ?? resolve(this.root, "novel-knowledge", "runtime-logs");
		this.fastModeExtensionPath = options.fastModeExtensionPath ?? resolve(this.root, ".pi", "skills", "novel-learner", "scripts", "pi-fast-mode-extension.mjs");
	}

	async writeLiveStatus(bookId, status) {
		const path = resolve(this.liveStatusDirectory, `${safeLiveStatusBookId(bookId)}.live.json`);
		try {
			await writeJsonAtomic(path, { ...status, updated_at: new Date().toISOString() });
		} catch {
			// Live observability must never interrupt or fail a learning call.
		}
	}

	thinkingForTask(task) {
		return this.modelRouter.resolve(task).thinking;
	}

	modelCallForTask(task) {
		return this.modelRouter.resolve(task);
	}

	routingSnapshot() {
		return this.modelRouter.snapshot();
	}

	async recoverStrictResponses(task, context = {}) {
		const schemaName = STRICT_RESPONSE_TASKS[task];
		const batchId = context.batchId ?? context.batch_id;
		if (!schemaName || !batchId) return [];
		const modelCall = this.modelCallForTask(task);
		let names;
		try {
			names = await readdir(this.responseLogDirectory);
		} catch (error) {
			if (error && typeof error === "object" && error.code === "ENOENT") return [];
			throw error;
		}
		const records = [];
		for (const name of names.filter((candidate) => candidate.endsWith(".json"))) {
			try {
				const record = JSON.parse(await readFile(resolve(this.responseLogDirectory, name), "utf8"));
				if (
					record.task === task
					&& record.batch_id === batchId
					&& record.prompt_version === PROMPT_VERSION
					&& record.schema_version === SCHEMA_VERSION
					&& record.model_routing_version === modelCall.model_routing_version
					&& record.model_profile_id === modelCall.model_profile_id
					&& record.requested_provider === modelCall.provider
					&& record.requested_model === modelCall.model
					&& record.provider === modelCall.provider
					&& record.model === modelCall.model
					&& record.thinking === modelCall.thinking
					&& record.ordinary_thinking === modelCall.ordinary_thinking
					&& record.critical_thinking === modelCall.critical_thinking
					&& record.finish_reason === "stop"
					&& !record.provider_error
					&& (!record.schema_validation_error || task === "chapter_cards")
					&& !record.task_validation_error
				) records.push(record);
			} catch {
				// A partial or unrelated metadata file is never a reusable model response.
			}
		}
		records.sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
		const recovered = [];
		for (const record of records) {
			try {
				const raw = await readFile(record.raw_response_path, "utf8");
				let payload;
				try {
					payload = JSON.parse(jsonCandidate(raw));
				} catch (error) {
					const repair = repairDeterministicRootClosers(
						raw,
						error,
						(value) => validatePromptResponse(schemaName, value),
					);
					if (!repair.applied) continue;
					const updated = {
						...record,
						parse_error: error instanceof Error ? error.message : String(error),
						deterministic_tail_repair: {
							attempted: true,
							applied: true,
							reason: repair.reason,
							validation_error: null,
							source: "saved_response_recovery",
						},
					};
					const metadataPath = resolve(
						this.responseLogDirectory,
						`${record.response_id}.json`,
					);
					await writeJsonAtomic(metadataPath, updated);
					Object.assign(record, updated);
					payload = repair.value;
				}
				try {
					validatePromptResponse(schemaName, payload);
				} catch {
					const prefix = task === "chapter_cards" ? validatedChapterCardPrefix(payload) : null;
					if (!prefix) continue;
					const updated = {
						...record,
						validated_partial_prefix: {
							accepted_card_count: prefix.accepted_card_count,
							original_card_count: prefix.original_card_count,
							first_rejected_card_index: prefix.first_rejected_card_index,
							first_rejected_validation_error: prefix.first_rejected_validation_error,
							source: "saved_schema_invalid_suffix",
						},
					};
					await writeJsonAtomic(resolve(this.responseLogDirectory, `${record.response_id}.json`), updated);
					Object.assign(record, updated);
					payload = prefix.payload;
				}
				recovered.push({ payload, record });
			} catch {
				// Recovery never rewrites raw responses or fills missing facts.
			}
		}
		return recovered;
	}

	async askRaw(prompt, systemPrompt = DEFAULT_SYSTEM_PROMPT, metadata = {}) {
		const modelCall = metadata.modelCall;
		if (!modelCall) throw new Error("model call settings must be resolved explicitly before invocation");
		const responseId = randomUUID();
		const rawPath = resolve(this.responseLogDirectory, `${responseId}.raw.txt`);
		const metadataPath = resolve(this.responseLogDirectory, `${responseId}.json`);
		const task = metadata.task;
		if (typeof task !== "string" || !task) throw new Error("model task is required before invocation");
		const batchId = metadata.batch_id
			?? metadata.batchId
			?? `${metadata.bookId ?? "unassigned"}:${task}:${metadata.batchIndex ?? "single"}`;
		const liveStatusBase = {
			book_id: metadata.bookId ?? null,
			response_id: responseId,
			task,
			phase: metadata.phase ?? "analysis",
			batch_id: batchId,
			requested_provider: modelCall.provider,
			requested_model: modelCall.model,
			model_profile_id: modelCall.model_profile_id,
			reasoning_class: modelCall.reasoning_class,
			thinking: modelCall.thinking,
			context_window_tokens: modelCall.context_window_tokens,
			reserved_output_tokens: modelCall.maximum_output_tokens,
			requested_output_tokens: modelCall.maximum_output_tokens ?? null,
			effective_output_tokens: null,
			output_limit_status: modelCall.output_limit_capability ?? "preflight-only",
		};
		const baseRecord = (overrides) => ({
			response_id: responseId,
			task,
			phase: metadata.phase ?? "analysis",
			batch_id: batchId,
			prompt_version: PROMPT_VERSION,
			schema_version: SCHEMA_VERSION,
			model_routing_version: modelCall.model_routing_version,
			model_profile_id: modelCall.model_profile_id,
			reasoning_class: modelCall.reasoning_class,
			requested_provider: modelCall.provider,
			requested_model: modelCall.model,
			provider: modelCall.provider,
			model: modelCall.model,
			actual_provider: null,
			actual_model: null,
			thinking: modelCall.thinking,
			ordinary_thinking: modelCall.ordinary_thinking,
			critical_thinking: modelCall.critical_thinking,
			speed_mode: modelCall.speed_mode,
			service_tier: modelCall.service_tier,
			context_view: metadata.contextView ?? metadata.context_view ?? "task_prompt",
			requested_output_tokens: modelCall.maximum_output_tokens ?? null,
			effective_output_tokens: null,
			output_limit_status: modelCall.output_limit_capability ?? "preflight-only",
			raw_response_path: rawPath,
			parse_error: null,
			schema_validation_error: null,
			task_validation_error: null,
			model_route_validation_error: null,
			deterministic_tail_repair: { attempted: false, applied: false, reason: null },
			created_at: new Date().toISOString(),
			...overrides,
		});
		let contextCheck;
		try {
			contextCheck = validatePromptContext(prompt, modelCall);
		} catch (error) {
			const rejected = error?.context_check ?? {
				status: "rejected",
				prompt_characters: String(prompt).length,
				estimated_input_tokens: null,
			};
			const failureRecord = baseRecord({
				finish_reason: "context_rejected",
				context_check_status: "rejected",
				context_check: rejected,
				input_tokens: null,
				output_tokens: null,
				usage: {},
				response_characters: 0,
				provider_error: null,
				preflight_error: error instanceof Error ? error.message : String(error),
				stderr: null,
			});
			validateModelResponseMetadata(failureRecord);
			await writeTextAtomic(rawPath, "");
			await writeJsonAtomic(metadataPath, failureRecord);
			await this.writeLiveStatus(metadata.bookId, {
				...liveStatusBase,
				status: "context_rejected",
				context_check_status: "rejected",
				context_check: rejected,
				estimated_input_tokens: rejected.estimated_input_tokens,
				estimated_context_percent: contextPercent(rejected.estimated_input_tokens, rejected.context_window_tokens),
				input_tokens: null,
				output_tokens: null,
				finish_reason: "context_rejected",
				provider_error: failureRecord.preflight_error,
			});
			this.lastResponseRecord = failureRecord;
			this.lastResponseMetadataPath = metadataPath;
			throw new ContextWindowValidationError(failureRecord.preflight_error);
		}
		const liveRunningStatus = {
			...liveStatusBase,
			status: "running",
			context_check_status: "passed",
			context_check: contextCheck,
			estimated_input_tokens: contextCheck.estimated_input_tokens,
			estimated_context_percent: contextPercent(
				contextCheck.estimated_input_tokens,
				contextCheck.context_window_tokens,
			),
			input_tokens: null,
			output_tokens: null,
			finish_reason: null,
			provider_error: null,
			started_at: new Date().toISOString(),
		};
		await this.writeLiveStatus(metadata.bookId, liveRunningStatus);
		const args = [
			this.cliPath,
			"--print",
			"--mode",
			"json",
			"--no-session",
			"--no-tools",
			"--no-extensions",
			"--extension",
			this.fastModeExtensionPath,
			"--no-skills",
			"--no-prompt-templates",
			"--no-themes",
			"--no-context-files",
			"--thinking",
			modelCall.thinking,
			"--system-prompt",
			systemPrompt,
			"--provider",
			modelCall.provider,
			"--model",
			modelCall.model,
		];
		let result;
		try {
			result = await new Promise((resolveOutput, rejectOutput) => {
				const child = this.spawnProcess(process.execPath, args, { cwd: this.root, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
				let stdoutBuffer = "";
				let failureOutput = "";
				let stderr = "";
				let finalMessage;
				let settled = false;
				const terminateChild = () => {
					try {
						child.kill();
					} catch {
						// The child may have exited between the timeout and termination request.
					}
				};
				const rememberFailureOutput = (value) => {
					failureOutput = appendTail(failureOutput, value, MAX_FAILURE_OUTPUT_CHARACTERS);
				};
				const rejectWithOutput = (error) => {
					if (settled) return;
					settled = true;
					const failure = error instanceof Error ? error : new Error(String(error));
					failure.rawResponse = finalMessage ? responseText(finalMessage) : failureOutput;
					failure.modelStderr = stderr;
					rejectOutput(failure);
				};
				const consumeLine = (line) => {
					if (settled || !line.trim()) return;
					let event;
					try {
						event = JSON.parse(line);
					} catch (error) {
						rememberFailureOutput(`${line}\n`);
						throw error;
					}
					if (event.type === "message_end" && event.message?.role === "assistant") finalMessage = event.message;
					else if (event.type === "agent_end" && finalMessage) {
						// This adapter runs exactly one no-tools turn. Agent completion is
						// authoritative; lingering CLI handles must not turn it into a timeout.
						clearTimeout(timer);
						settled = true;
						resolveOutput({ message: finalMessage, raw: responseText(finalMessage), stderr });
						terminateChild();
					}
					else if (typeof event.type === "string" && event.type.includes("error")) rememberFailureOutput(`${line}\n`);
				};
				const timer = setTimeout(() => {
					rejectWithOutput(new ModelCallTimeoutError(`model call timed out: ${stderr}`));
					terminateChild();
				}, this.modelCallTimeoutMs);
				child.stdout.setEncoding("utf8");
				child.stderr.setEncoding("utf8");
				child.stdout.on("data", (chunk) => {
					const textChunk = typeof chunk === "string" ? chunk : String(chunk);
					if (stdoutBuffer.length + textChunk.length > MAX_STREAM_BUFFER_CHARACTERS) {
						rememberFailureOutput(stdoutBuffer);
						rememberFailureOutput(textChunk);
						stdoutBuffer = "";
						rejectWithOutput(new ModelResponseError("model JSON event stream exceeded the safety buffer"));
						terminateChild();
						return;
					}
					stdoutBuffer += textChunk;
					const lines = stdoutBuffer.split(/\r?\n/u);
					stdoutBuffer = lines.pop() ?? "";
					try {
						for (const line of lines) consumeLine(line);
					} catch (error) {
						rejectWithOutput(error);
						terminateChild();
					}
				});
				child.stderr.on("data", (chunk) => {
					stderr = appendTail(stderr, chunk, MAX_FAILURE_OUTPUT_CHARACTERS);
				});
				child.once("error", (error) => {
					clearTimeout(timer);
					rejectWithOutput(error);
				});
				child.once("exit", (code) => {
					clearTimeout(timer);
					if (settled) return;
					if (code !== 0) {
						rejectWithOutput(new Error(`model call exited ${code}: ${stderr}`));
						return;
					}
					try {
						if (stdoutBuffer.trim()) consumeLine(stdoutBuffer);
					} catch (error) {
						rejectWithOutput(error);
						return;
					}
					if (!finalMessage) {
						rejectWithOutput(new Error("Pi JSON mode returned no assistant message_end event"));
						return;
					}
					settled = true;
					resolveOutput({ message: finalMessage, raw: responseText(finalMessage), stderr });
				});
				child.stdin.end(prompt, "utf8");
			});
		} catch (error) {
			const failedRawResponse = typeof error?.rawResponse === "string" ? error.rawResponse : "";
			const failureRecord = baseRecord({
				finish_reason: "error",
				context_check_status: "passed",
				context_check: contextCheck,
				input_tokens: null,
				output_tokens: null,
				usage: {},
				response_characters: failedRawResponse.length,
				provider_error: error instanceof Error ? error.message : String(error),
				stderr: typeof error?.modelStderr === "string" && error.modelStderr ? error.modelStderr : null,
			});
			validateModelResponseMetadata(failureRecord);
			await writeTextAtomic(rawPath, failedRawResponse);
			await writeJsonAtomic(metadataPath, failureRecord);
			await this.writeLiveStatus(metadata.bookId, {
				...liveRunningStatus,
				status: "failed",
				finish_reason: "error",
				provider_error: failureRecord.provider_error,
				stderr: failureRecord.stderr,
				finished_at: new Date().toISOString(),
			});
			this.lastResponseRecord = failureRecord;
			this.lastResponseMetadataPath = metadataPath;
			throw error;
		}
		const usage = result.message.usage ?? {};
		const actualProvider = result.message.provider ?? modelCall.provider;
		const actualModel = result.message.model ?? modelCall.model;
		const routeMismatch = actualProvider !== modelCall.provider || actualModel !== modelCall.model;
		const record = baseRecord({
			finish_reason: result.message.stopReason ?? "unknown",
			context_check_status: "passed",
			context_check: contextCheck,
			input_tokens: usage.input ?? null,
			output_tokens: usage.output ?? null,
			usage,
			provider: actualProvider,
			model: actualModel,
			actual_provider: actualProvider,
			actual_model: actualModel,
			response_characters: result.raw.length,
			provider_error: result.message.errorMessage ?? null,
			stderr: result.stderr || null,
			model_route_validation_error: routeMismatch
				? `requested ${modelCall.provider}/${modelCall.model}, received ${actualProvider}/${actualModel}`
				: null,
		});
		await writeTextAtomic(rawPath, result.raw);
		await writeJsonAtomic(metadataPath, record);
		await this.writeLiveStatus(metadata.bookId, {
			...liveRunningStatus,
			status: routeMismatch ? "failed" : "completed",
			context_check: contextCheck,
			input_tokens: record.input_tokens,
			output_tokens: record.output_tokens,
			actual_context_percent: contextPercent(record.input_tokens, contextCheck.context_window_tokens),
			usage: record.usage,
			finish_reason: record.finish_reason,
			provider: record.provider,
			model: record.model,
			provider_error: record.provider_error,
			model_route_validation_error: record.model_route_validation_error,
			finished_at: new Date().toISOString(),
		});
		this.lastResponseRecord = record;
		this.lastResponseMetadataPath = metadataPath;
		if (routeMismatch) throw new ModelRouteMismatchError(record.model_route_validation_error);
		validateModelResponseMetadata(record);
		return { ...result, record, metadataPath };
	}

	async recordValidationResult(rawResult, { parseError = null, schemaError = null, repair = undefined, validatedPartialPrefix = undefined } = {}) {
		const updated = {
			...rawResult.record,
			parse_error: parseError ? (parseError instanceof Error ? parseError.message : String(parseError)) : null,
			schema_validation_error: schemaError ? (schemaError instanceof Error ? schemaError.message : String(schemaError)) : null,
			deterministic_tail_repair: repair ?? rawResult.record.deterministic_tail_repair,
			...(validatedPartialPrefix === undefined ? {} : { validated_partial_prefix: validatedPartialPrefix }),
		};
		await writeJsonAtomic(rawResult.metadataPath, updated);
		rawResult.record = updated;
		this.lastResponseRecord = updated;
	}

	async recordTaskValidationError(error) {
		if (!this.lastResponseRecord || !this.lastResponseMetadataPath) return;
		const updated = {
			...this.lastResponseRecord,
			task_validation_error: error instanceof Error ? error.message : String(error),
		};
		await writeJsonAtomic(this.lastResponseMetadataPath, updated);
		this.lastResponseRecord = updated;
	}

	async ask(prompt, options = {}) {
		const task = options.task ?? "unspecified";
		const context = options.context ?? {};
		const modelCall = options.modelCall ?? this.modelCallForTask(task);
		const schemaName = STRICT_RESPONSE_TASKS[task];
		const validate = schemaName ? (value) => validatePromptResponse(schemaName, value) : options.validate;
		let rawResult = await this.askRaw(prompt, options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT, {
			...context,
			task,
			modelCall,
			phase: options.phase ?? "analysis",
		});
		this.lastResponseMetadataPath = rawResult.metadataPath;
		if (rawResult.record.finish_reason !== "stop" || !rawResult.raw.trim()) {
			throw new ModelResponseError(
				`model response stopped with ${rawResult.record.finish_reason ?? "unknown"}: ${rawResult.record.provider_error ?? "empty or incomplete response"}`,
			);
		}
		const errors = [];
		for (let attempt = 0; attempt < 3; attempt += 1) {
			let value;
			try {
				value = JSON.parse(jsonCandidate(rawResult.raw));
			} catch (error) {
				errors.push(error instanceof Error ? error.message : String(error));
				if (schemaName) {
					const repair = repairDeterministicRootClosers(rawResult.raw, error, validate);
					await this.recordValidationResult(rawResult, { parseError: error, repair: { attempted: true, applied: repair.applied, reason: repair.reason, validation_error: repair.validation_error ?? null } });
					if (repair.applied) return repair.value;
					throw new Error(`strict JSON protocol failed without an allowed deterministic repair: ${errors.at(-1)}; repair=${repair.reason}`);
				}
				await this.recordValidationResult(rawResult, { parseError: error, repair: { attempted: false, applied: false, reason: "task_not_in_strict_protocol" } });
				if (attempt === 2) break;
				rawResult = await this.askRaw(
					`修复下面 JSON 的语法和结构错误。只修复引号、逗号、括号、转义、截断字段和 Schema 结构；保留已有事实与不确定项，不新增、推断、删减或改写小说结论。只输出修复后的一个 JSON 对象。\n错误：${errors.at(-1)}\n待修复内容：\n${rawResult.raw}`,
					"你是 JSON 结构修复进程。你看不到小说原文，只能修复给定 JSON 的语法与结构；禁止补充新事实。",
					{ ...context, task, modelCall, phase: `model_repair_${attempt + 1}` },
				);
				continue;
			}
			if (validate) {
				try {
					validate(value);
				} catch (error) {
					const prefix = schemaName === "chapter_cards" ? validatedChapterCardPrefix(value) : null;
					await this.recordValidationResult(rawResult, {
						schemaError: error,
						repair: { attempted: false, applied: false, reason: "not_applicable_schema_validation_error" },
						validatedPartialPrefix: prefix
							? {
								accepted_card_count: prefix.accepted_card_count,
								original_card_count: prefix.original_card_count,
								first_rejected_card_index: prefix.first_rejected_card_index,
								first_rejected_validation_error: prefix.first_rejected_validation_error,
								source: "current_schema_invalid_suffix",
							}
							: null,
					});
					if (prefix) return prefix.payload;
					if (schemaName && attempt < MAX_SCHEMA_RETRY_ATTEMPTS) {
						rawResult = await this.askRaw(
							`${prompt}\n\n严格重试要求：上一份完整响应未通过严格 Schema 校验。请不要修补、复述或沿用上一份响应，重新依据本次任务正文生成完整 JSON。具体校验错误：${error instanceof Error ? error.message : String(error)}。本次必须逐项满足所有字段、枚举、章节覆盖和顶层结构约束；只输出一个完整 JSON 对象。`,
							options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
							{ ...context, task, modelCall, phase: `model_schema_retry_${attempt + 1}`, validationAttempt: attempt + 1 },
						);
						this.lastResponseMetadataPath = rawResult.metadataPath;
						if (rawResult.record.finish_reason !== "stop" || !rawResult.raw.trim()) {
							throw new ModelResponseError(
								`model response stopped with ${rawResult.record.finish_reason ?? "unknown"}: ${rawResult.record.provider_error ?? "empty or incomplete response"}`,
							);
						}
						continue;
					}
					throw new ResponseSchemaValidationError(error instanceof Error ? error.message : String(error));
				}
			}
			await this.recordValidationResult(rawResult, { repair: { attempted: false, applied: false, reason: null } });
			return value;
		}
		throw new Error(`model JSON repair failed: ${errors.join(" | ")}`);
	}

	async analyze(task, prompt, context = {}) {
		return this.ask(prompt, { task, context });
	}

	async rerank({ request, candidates }) {
		return this.ask(knowledgeSelectionPrompt({ request, candidates }), { task: "knowledge_selection", context: request });
	}
}
