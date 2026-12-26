import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import { projectLongFusionSkill } from "./long-fusion-skill-policy.mjs";
import { projectApprovedLongPlanningHistory } from "./novel-prose-dispatch-context.mjs";

const REFERENCE_SCHEMA = "novel-long-context-reference-v1";
const structuredTools = new Set(["prepare_novel_prose_review", "inspect_novel_prose_inputs", "inspect_novel_revision_draft"]);

function textCharacters(messages) {
	return messages.reduce((total, message) => total + (message.role === "toolResult" && Array.isArray(message.content)
		? message.content.reduce((sum, block) => sum + (block.type === "text" && typeof block.text === "string" ? [...block.text].length : 0), 0) : 0), 0);
}

function within(directory, candidate) {
	const path = relative(directory, candidate);
	return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/**
 * Request-only projection. Exact repeated material refers to its FIRST full copy
 * in this request, preserving the prefix as more completed calls are appended.
 * Never summarizes, edits persisted messages, or removes tool-call exchanges.
 */
export function compactLongNovelToolContext({ messages, storyMode, projectId, workspaceRoot = process.cwd(),
	projectDirectory = resolve(workspaceRoot, "novel-projects", projectId ?? ""), allowedReadPaths = [], allowedReadCallIds = [], fusionReadCallIds = [], minCharacters = 1024, startIndex = 0 }) {
	const originalCharacters = textCharacters(messages);
	const stats = { originalCharacters, projectedCharacters: originalCharacters, savedCharacters: 0, replacedBlocks: 0, canonicalBlocks: 0, ruleProjectedBlocks: 0 };
	if (storyMode !== "long" || typeof projectId !== "string" || !projectId.trim()) return { messages, stats };
	const allowedPaths = new Set(allowedReadPaths.map(path => resolve(workspaceRoot, path)));
	const allowedCalls = new Set(allowedReadCallIds);
	const fusionCalls = new Set(fusionReadCallIds);
	const root = resolve(projectDirectory);
	const calls = new Map(), resultCounts = new Map();
	for (let index = 0; index < messages.length; index += 1) {
		const message = messages[index];
		if (message.role === "assistant" && Array.isArray(message.content)) {
			const group = message.content.filter(block => block.type === "toolCall");
			for (const call of group) calls.set(call.id, calls.has(call.id) ? null : { call, group, index });
		}
		if (message.role === "toolResult") resultCounts.set(message.toolCallId, (resultCounts.get(message.toolCallId) ?? 0) + 1);
	}
	const canonical = new Map();
	let projected = messages;
	for (let index = 0; index < messages.length; index += 1) {
		const message = messages[index], matched = calls.get(message.toolCallId);
		if (index < startIndex || message.role !== "toolResult" || message.isError || !matched || matched.index < startIndex || matched.index >= index
			|| matched.call.name !== message.toolName || !matched.group.every(call => resultCounts.get(call.id) === 1)
			|| !Array.isArray(message.content)) continue;
		const args = matched.call.arguments ?? {};
		if (message.toolName === "read") {
			const path = args.path ?? args.file_path;
			if (typeof path !== "string" || (args.projectId !== undefined && args.projectId !== projectId)) continue;
			const absolute = resolve(workspaceRoot, path);
			if (!within(root, absolute) && !allowedPaths.has(absolute) && !allowedCalls.has(message.toolCallId)) continue;
		} else if (!structuredTools.has(message.toolName) || args.projectId !== projectId) continue;
		const additions = [];
		const content = message.content.map((block, contentIndex) => {
			if (block.type !== "text" || typeof block.text !== "string") return block;
			let changed = false;
			const replace = (value, jsonPointer) => {
				if (typeof value !== "string" || value.length < minCharacters) return value;
				// An already projected request must remain idempotent, not acquire references to references.
				if (value.startsWith(`{"schemaVersion":"${REFERENCE_SCHEMA}"`)) return value;
				const sha256 = createHash("sha256").update(value).digest("hex");
				const previous = canonical.get(sha256);
				if (previous && previous.value === value) {
					const reference = JSON.stringify({ schemaVersion: REFERENCE_SCHEMA, sha256, characters: [...value].length, target: previous.target });
					if (reference.length < value.length) {
						changed = true;
						stats.replacedBlocks += 1;
						return reference;
					}
				} else additions.push({ sha256, value, target: { toolCallId: message.toolCallId, contentIndex, jsonPointer } });
				return value;
			};
			if (message.toolName === "read") {
				const selected = fusionCalls.has(message.toolCallId) ? projectLongFusionSkill(block.text) : block.text;
				if (selected !== block.text) { changed = true; stats.ruleProjectedBlocks += 1; }
				const text = replace(selected, "");
				return changed ? { ...block, text } : block;
			}
			let data;
			try { data = JSON.parse(block.text); } catch { return block; }
			if (!data || typeof data !== "object" || Array.isArray(data) || data.mode === "short" || data.runtime?.story_mode === "short"
				|| [data.projectId, data.project_id, data.runtime?.project_id].some(id => id !== undefined && id !== projectId)) return block;
			if (message.toolName === "prepare_novel_prose_review") {
				if (data.draft) data.draft.text = replace(data.draft.text, "/draft/text");
				if (Array.isArray(data.facts)) data.facts.forEach((fact, i) => { if (fact && typeof fact === "object") fact.content = replace(fact.content, `/facts/${i}/content`); });
				// The long source-bound review uses an object projection, not the
				// legacy facts array. Keep its distinct facts and binding metadata;
				// deduplicate only exact full source strings already in this request.
				if (data.facts && !Array.isArray(data.facts)) {
					for (const field of ["modelSources", "sources"]) if (Array.isArray(data.facts[field])) {
						data.facts[field].forEach((source, i) => { if (source && typeof source === "object") source.content = replace(source.content, `/facts/${field}/${i}/content`); });
					}
				}
				data.policy = replace(data.policy, "/policy");
				if (Array.isArray(data.recentEndings)) data.recentEndings.forEach((ending, i) => { if (ending && typeof ending === "object") ending.excerpt = replace(ending.excerpt, `/recentEndings/${i}/excerpt`); });
			} else if (message.toolName === "inspect_novel_prose_inputs") {
				if (Array.isArray(data.inputs)) data.inputs.forEach((input, i) => { if (input && typeof input === "object") input.content = replace(input.content, `/inputs/${i}/content`); });
			} else data.text = replace(data.text, "/text");
			return changed ? { ...block, text: JSON.stringify(data) } : block;
		});
		// Do not replace duplicates within a single result: each returned bundle stays self-contained.
		for (const item of additions) if (!canonical.has(item.sha256)) canonical.set(item.sha256, item);
		if (content.some((block, i) => block !== message.content[i])) {
			if (projected === messages) projected = [...messages];
			projected[index] = { ...message, content };
		}
	}
	stats.canonicalBlocks = canonical.size;
	stats.projectedCharacters = textCharacters(projected);
	stats.savedCharacters = originalCharacters - stats.projectedCharacters;
	return { messages: projected, stats };
}

/** Only successful, explicitly project-bound resolver results authorize this optimization. */
export function projectResolvedLongNovelContext(messages, workspaceRoot) {
	const calls = new Map();
	let runtime;
	const registeredPatterns = new Map(), authorizedReads = new Map(), authorizedStart = new Map(), fusionReads = new Map();
	for (const [index, message] of messages.entries()) {
		if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const call of message.content) if (call.type === "toolCall") {
				calls.set(call.id, call);
				const path = call.arguments?.path ?? call.arguments?.file_path;
				if (call.name === "read" && runtime?.story_mode === "long" && typeof path === "string") {
					const absolute = resolve(workspaceRoot, path);
					if (within(resolve(workspaceRoot), absolute) && (registeredPatterns.get(runtime.project_id) ?? [])
						.some(pattern => pattern.test(absolute.replaceAll("\\", "/")))) {
						const ids = authorizedReads.get(runtime.project_id) ?? [];
						ids.push(call.id);
						authorizedReads.set(runtime.project_id, ids);
						if (runtime.long_configuration?.profile === "short-craft-v1" && (absolute === resolve(workspaceRoot, "CREATION-WORKFLOW.md")
							|| /\/\.pi\/skills\/novel-(?:story-innovation|story-director|outline-planner|volume-planner|chapter-planner|prose-writer|editor|reviser)\/SKILL\.md$/u.test(absolute.replaceAll("\\", "/")))) {
							const fusionIds = fusionReads.get(runtime.project_id) ?? [];
							fusionIds.push(call.id);
							fusionReads.set(runtime.project_id, fusionIds);
						}
					}
				}
			}
		}
		if (message.role !== "toolResult" || message.toolName !== "resolve_novel_runtime" || message.isError) continue;
		const call = calls.get(message.toolCallId);
		if (call?.name !== "resolve_novel_runtime") continue;
		try {
			const value = JSON.parse(message.content.find(block => block.type === "text")?.text ?? "");
			if (value.schema_version !== "novel-runtime-context-v1" || !call.arguments?.projectId || value.project_id !== call.arguments.projectId) {
				runtime = undefined;
				continue;
			}
			runtime = value;
			if (value.story_mode === "long" && value.runtime_ready === true) {
				if (!authorizedStart.has(value.project_id)) authorizedStart.set(value.project_id, index + 1);
				const patterns = (value.requested_resources ?? []).filter(resource => ["long", "shared"].includes(resource.domain))
					.flatMap(resource => resource.paths ?? []).filter(path => typeof path === "string")
					.map(path => new RegExp(`^${resolve(workspaceRoot, path).replaceAll("\\", "/").split("**").map(part => part.split("*").map(segment => segment.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("[^/]*")).join(".*")}$`, process.platform === "win32" ? "iu" : "u"));
				registeredPatterns.set(value.project_id, [...(registeredPatterns.get(value.project_id) ?? []), ...patterns]);
			}
		} catch { runtime = undefined; }
	}
	if (runtime?.story_mode !== "long" || runtime.runtime_ready !== true || typeof runtime.project_directory !== "string"
		|| !within(resolve(workspaceRoot), resolve(runtime.project_directory))) return null;
	const compacted = compactLongNovelToolContext({ messages, storyMode: "long", projectId: runtime.project_id,
		workspaceRoot, projectDirectory: runtime.project_directory, allowedReadCallIds: authorizedReads.get(runtime.project_id) ?? [], fusionReadCallIds: fusionReads.get(runtime.project_id) ?? [], startIndex: authorizedStart.get(runtime.project_id) });
	const archived = projectApprovedLongPlanningHistory({ messages: compacted.messages, workspaceRoot, projectId: runtime.project_id,
		projectDirectory: runtime.project_directory, profile: runtime.long_configuration?.profile });
	return { projectId: runtime.project_id, messages: archived.messages, stats: { ...compacted.stats,
		projectedCharacters: compacted.stats.projectedCharacters - archived.archivedToolCharacters,
		savedCharacters: compacted.stats.savedCharacters + archived.archivedToolCharacters,
		archivedToolCalls: archived.archivedToolCalls, archivedInputCharacters: archived.archivedInputCharacters } };
}
