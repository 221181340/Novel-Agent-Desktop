import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { positiveStageText, rankShortStageUnits, selectWholeShortUnits, shortLearningReaderPreferences } from "./short-stage-selection.mjs";
import { readNovelProseProfile } from "./novel-prose-profile.mjs";
import { searchShortLibraryCatalog } from "./short-library-catalog.mjs";
import { attachShortSourceWindows } from "./short-source-windows.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const stages = new Set(["direction", "title", "character", "outline", "chapter", "prose", "revision"]);
const releasePointer = "novel-domains/short-form/learning/active-stage-release.json";

// Candidate counts are local retrieval bounds. The model receives only the
// complete units selected from these candidates, never the label list.
export const SHORT_STAGE_POLICY = Object.freeze({
    direction: { candidateUnits: 10, maxUnits: 4, maxCharacters: 6000, lane: 'story-structure' },
    title: { candidateUnits: 8, maxUnits: 4, maxCharacters: 4500, lane: 'promise-and-title' },
    character: { candidateUnits: 12, maxUnits: 5, maxCharacters: 7000, lane: 'desire-and-relationship' },
    outline: { candidateUnits: 14, maxUnits: 6, maxCharacters: 10000, lane: 'causality-and-payoff' },
    chapter: { candidateUnits: 16, maxUnits: 6, maxCharacters: 11000, lane: 'scene-and-payoff' },
    prose: { candidateUnits: 20, maxUnits: 10, maxCharacters: 16000, lane: 'concrete-expression' },
    revision: { candidateUnits: 12, maxUnits: 6, maxCharacters: 10000, lane: 'diagnosed-revision' },
});

async function file(root, path) {
	const base = await realpath(root), target = resolve(base, path), local = relative(base, target);
	if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("short learning path escapes its root");
	let cursor = base;
	for (const part of local.split(sep)) {
		cursor = resolve(cursor, part);
		if ((await lstat(cursor)).isSymbolicLink()) throw new Error("short learning path cannot use a symlink");
	}
	const bytes = await readFile(target);
	if (bytes.length > 256000) throw new Error("short learning resource exceeds its bound");
	return { path: target, text: bytes.toString("utf8"), sha256: hash(bytes) };
}

export async function readShortLearningRelease(workspaceRoot, bindingDirectory, includeDisabled = false) {
	const bindingPath = "state/short-stage-learning-binding.json";
	const binding = bindingDirectory ? await file(bindingDirectory, bindingPath).catch(error => { if (error.code === "ENOENT") return null; throw error; }) : null;
	const pointer = binding ?? await file(workspaceRoot, releasePointer).catch(error => { if (error.code === "ENOENT") return null; throw error; });
	if (!pointer) {
		const policy = await file(workspaceRoot, "novel-domains/short-form/learning/short-quality-policy.json").catch(error => { if (error.code === "ENOENT") return null; throw error; });
		if (policy) throw new Error("short learning release pointer is missing; restore the published release instead of falling back to the old evidence index");
		return null;
	}
	const value = JSON.parse(pointer.text);
	if (value.schema_version !== "short-stage-release-pointer-v1" || typeof value.enabled !== "boolean"
		|| value.enabled && (typeof value.release_path !== "string" || !value.release_path.trim() || !/^[a-f0-9]{64}$/u.test(value.manifest_sha256 ?? ""))) throw new Error("invalid short learning release pointer; do not silently disable learning");
	if (!value.enabled) return includeDisabled ? { disabled: true, pointer, value } : null;
	const manifest = await file(workspaceRoot, `${value.release_path}/manifest.json`);
	if (manifest.sha256 !== value.manifest_sha256) throw new Error("short learning release manifest changed");
	const data = JSON.parse(manifest.text);
	if (data.schema_version !== "short-stage-learning-release-v1" || data.release_id !== value.release_id || data.status !== "published" || data.domain !== "short" || data.scope !== "short_only" || !Array.isArray(data.units)) throw new Error("invalid short learning release");
	const units = new Array(data.units.length);
	// Parallel local reads only. Keep manifest order and validate every complete
	// unit; this does not parallelize writing stages or change model material.
	let nextUnit = 0;
	await Promise.all(Array.from({ length: Math.min(8, data.units.length) }, async () => {
	while (nextUnit < data.units.length) {
		const index = nextUnit++, entry = data.units[index];
		const unit = await file(workspaceRoot, entry.path);
		if (unit.sha256 !== entry.sha256) throw new Error(`short learning unit changed: ${entry.unit_id}`);
		const parsed = JSON.parse(unit.text);
		if (parsed.unit_id !== entry.unit_id || parsed.status !== "published") throw new Error("invalid short learning unit identity");
		if (parsed.origin === "historical_reviewed_expression") {
			if (parsed.historical_eligibility?.usage !== "eligible" || parsed.historical_eligibility?.source_status !== "supported"
				|| parsed.historical_eligibility?.function_status !== "supported" || parsed.establishesStoryFacts !== false
				|| parsed.source_binding?.index_version !== data.historical_expression_source?.version
				|| hash(parsed.expression_text) !== parsed.source_binding?.textSha256) throw new Error("invalid inherited expression eligibility");
		} else if (parsed.origin === "historical_reviewed_analysis") {
            if (parsed.historical_eligibility?.usage !== "eligible" || parsed.historical_eligibility?.source_status !== "supported"
                || parsed.historical_eligibility?.function_status !== "supported" || parsed.establishesStoryFacts !== false
                || parsed.source_binding?.index_version !== data.historical_expression_source?.version
                || hash(parsed.analysis_text) !== parsed.source_binding?.content_sha256) throw new Error("invalid inherited analysis eligibility");
        } else if (parsed.origin !== "generated_original") throw new Error("unsupported short learning origin");
		units[index] = { ...parsed, path: relative(workspaceRoot, unit.path).replaceAll("\\", "/"), sha256: unit.sha256 };
	}
	}));
	return { pointer, manifest, value, data, units, bindingPath, bound: Boolean(binding) };
}

function stageRoles(stage, chapter) {
	if (stage === "direction") return ["creation_brief"];
	if (stage === "title") return ["creation_brief", "premise", "full_outline"];
	if (stage === "character") return ["creation_brief", "premise"];
	if (stage === "outline") return ["creation_brief", "premise"];
	if (["chapter"].includes(stage)) return ["creation_brief", "premise", "story_lead", "full_outline"];
	if (["prose", "revision"].includes(stage)) return ["creation_brief", "premise", "story_lead", "full_outline", "current_chapter_outline"];
	throw new Error(`unsupported short learning stage: ${stage}`);
}

export function currentShortStageQuery(stage, texts) {
	const allowed = stageRoles(stage);
	const roles = ["creation_brief", ...(allowed.includes("premise") ? ["premise"] : []),
		...(["prose", "revision"].includes(stage) ? ["prose_profile"] : []),
		...allowed.slice().reverse().filter(role => !["creation_brief", "premise"].includes(role))];
	const budgets = { creation_brief: roles.length === 1 ? 6000 : 3000, premise: 1800, prose_profile: 800,
		current_chapter_outline: 4400, full_outline: allowed.includes("current_chapter_outline") ? 1200 : 6000, story_lead: 400 };
	const parts = [];
	for (const role of roles) {
		const value = texts.get(role);
		if (!value) continue;
		const content = role === "creation_brief" ? shortLearningReaderPreferences(value) || positiveStageText(value) : positiveStageText(value);
		parts.push(`[${role}]\n${content.slice(0, budgets[role])}`);
	}
	return parts.join("\n").slice(0, 12000);
}

function renderPlanningUnit(unit) {
    let skipExpressionBlock = false;
    const analysis = String(unit.analysis_text ?? '').split(/\r?\n/u).filter(line => {
        if (/(?:来源原句|原文原句|具体怎么表达|表达示范)/u.test(line)) {
            skipExpressionBlock = true;
            return false;
        }
        if (skipExpressionBlock && !line.trim()) {
            skipExpressionBlock = false;
            return false;
        }
        return !skipExpressionBlock && !/^```/u.test(line);
    }).join('\n').trim();
    const followthrough = unit.followthrough ? `\n\n结果与后续：\n${unit.followthrough}` : '';
    const linkage = unit.linkage_notes ? `\n\n联动关系：\n${unit.linkage_notes}` : '';
    return `<planning_reference unit_id="${unit.unit_id}" establishes_story_facts="false">
规划阶段只读取行动关系、信息变化、情绪结果和后续兑现；不读取具体台词或句式示范。
情境：${unit.abstract_situation ?? ''}
${analysis}${followthrough}${linkage}
适用边界：${unit.use_boundary ?? ''}
</planning_reference>`;
}

export function renderShortStageUnit(unit, stage = 'prose') {
    if (!['prose', 'revision'].includes(stage)) return renderPlanningUnit(unit);
    const sourceContext = Array.isArray(unit.source_windows) && unit.source_windows.length
        ? `\n\n连续原文上下文（只用于核对句子如何接前文和后续，不是本篇事实）：\n${unit.source_windows.map(window => `${window.from}-${window.to}\n${window.text}`).join("\n\n")}`
        : "";
    if (unit.origin === "historical_user_authorized_analysis") return `<learning_analysis unit_id="${unit.unit_id}" establishes_story_facts="false">
可选学习材料，用户已授权本版本使用；原核验状态保留。下面是完整范围正文，仅用于判断表达关系；不能复制原句、人物或事件链；本书事实、关系、章纲和读者要求优先，不适用时忽略整条材料。
${unit.analysis_text}${sourceContext}
</learning_analysis>`;
    if (unit.origin === "historical_reviewed_analysis") return `<learning_analysis unit_id="${unit.unit_id}" establishes_story_facts="false">
可选的已有学习分析；不是表达命令，不提供本书事实；不适用时忽略整条材料。
${unit.analysis_text}${sourceContext}
</learning_analysis>`;
	if (unit.origin === "historical_reviewed_expression") return `<expression_reference unit_id="${unit.unit_id}" establishes_story_facts="false">\n可选的限定表达窗口，作为措辞、接话和分段参照；不复制来源句子、人物或剧情，不要求本篇使用。\n${unit.analysis_text ?? ""}\n\n已核验的完整表达原文：\n${unit.expression_text}${sourceContext}\n适用边界：${unit.use_boundary ?? ""}\n</expression_reference>`;
	const linkage = unit.linkage_notes ? `\n\n表达联动分析（供理解示范，不写入小说）：\n${unit.linkage_notes}` : "";
	return `<writing_reference unit_id="${unit.unit_id}">\n这是可选表达参照，不是本篇剧情要求；当前人物、关系或章纲不适用时忽略。\n情境：${unit.abstract_situation}\n\n具体示范：\n${unit.joint_demonstration}\n\n后续兑现：\n${unit.followthrough}${linkage}\n\n适用边界：${unit.use_boundary}\n</writing_reference>`;
}

async function currentInputs(runtime, workspaceRoot, stage, chapter) {
	const paths = runtime.persisted_checkpoint?.artifact_paths ?? {};
	const roles = stageRoles(stage, chapter);
	const entries = await Promise.all(roles.map(async role => {
		const path = role === "current_chapter_outline" ? paths.chapter_outlines?.[String(chapter)] : paths[role];
		if (!path) throw new Error(`missing short learning input: ${role}`);
		const value = await file(runtime.project_directory, path);
		return { role, path: relative(runtime.project_directory, value.path).replaceAll("\\", "/"), sha256: value.sha256, text: value.text };
	}));
	if (["prose", "revision"].includes(stage)) {
		const document = await readNovelProseProfile({ workspaceRoot, projectId: runtime.project_id });
		if (document) {
			const value = await file(runtime.project_directory, "state/prose-profile.json");
			if (JSON.stringify(JSON.parse(value.text)) !== JSON.stringify(document)) throw new Error("prose profile changed during learning retrieval");
			entries.push({ role: "prose_profile", path: "state/prose-profile.json", sha256: value.sha256,
				text: document.profile?.voicePreference ?? "" });
		}
	}
	return entries;
}

export async function prepareShortStageLearning({ workspaceRoot, projectId, stage, chapter, operation = "packet", query, selections, model = "local", persistReceipt = true, querySource, includeFullReferences = false, retrievalPolicy = 'expression-v2' }) {
	if (!stages.has(stage) || !["search", "packet"].includes(operation)) throw new Error("unsupported short learning stage or operation");
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (runtime.story_mode !== "short" || !runtime.runtime_ready) throw new Error("short learning requires a ready short runtime");
	if (["chapter", "prose", "revision"].includes(stage) && (!Number.isSafeInteger(chapter) || chapter < 1)) throw new Error("current chapter required");
	if (!await readShortLearningRelease(workspaceRoot, runtime.project_directory)) return { enabled: false, model_text: "", reason: "No active short learning release" };
	const inputs = await currentInputs(runtime, workspaceRoot, stage, chapter);
	const compiled = await compileShortStageLearning({ workspaceRoot, bindingDirectory: runtime.project_directory, stage, chapter, inputs, operation, query, selections, querySource, includeFullReferences, retrievalPolicy });
	if (!compiled.enabled || operation === "search" || !persistReceipt) return compiled;
	const { model_text: modelText, receipt, omitted, release_binding: releaseBinding, already_bound: alreadyBound } = compiled;
	const bindingPath = "state/short-stage-learning-binding.json";
	const receiptRoot = resolve(runtime.project_directory, "state/short-stage-learning-receipts");
	await mkdir(receiptRoot, { recursive: true });
	if (!alreadyBound) {
		try { await writeFile(resolve(runtime.project_directory, bindingPath), JSON.stringify(releaseBinding, null, 2), { encoding: "utf8", flag: "wx" }); }
		catch (error) { if (error.code !== "EEXIST") throw error; }
		const bound = JSON.parse((await file(runtime.project_directory, bindingPath)).text);
		if (JSON.stringify(bound) !== JSON.stringify(releaseBinding)) throw new Error("short learning binding changed concurrently; prepare again");
	}
	const receiptId = randomUUID();
	const packet = JSON.stringify({ schema_version: "short-stage-selected-packet-v1", project_id: projectId, stage, chapter: chapter ?? null, model, model_text: modelText, receipt }, null, 2);
	await writeFile(resolve(receiptRoot, `${receiptId}.json`), JSON.stringify({ ...receipt, receipt_id: receiptId, omitted_units: omitted }, null, 2), { encoding: "utf8", flag: "wx" });
	await writeFile(resolve(receiptRoot, `${receiptId}-packet.json`), packet, { encoding: "utf8", flag: "wx" });
	const pointer = { receipt_id: receiptId, packet_sha256: hash(packet) };
	const temp = resolve(receiptRoot, `${receiptId}-pointer.tmp`);
	await writeFile(temp, JSON.stringify(pointer), { encoding: "utf8", flag: "wx" });
	await rename(temp, resolve(receiptRoot, `current-${stage}-${chapter ?? 0}.json`));
	return { enabled: true, model_text: modelText, receipt: { ...receipt, receipt_id: receiptId } };
}

/** Same published learning release and whole-unit selection for standalone short tasks. */
export async function compileShortStageLearning({ workspaceRoot, bindingDirectory, stage, chapter, inputs, operation = "packet", query, selections, querySource, includeFullReferences = false, excludedWorkIds = [], retrievalPolicy = 'expression-v2' }) {
	if (!stages.has(stage) || !["search", "packet"].includes(operation) || !Array.isArray(inputs)) throw new Error("invalid short stage inputs");
	const root = await realpath(workspaceRoot), directory = await realpath(bindingDirectory);
	const local = relative(root, directory);
	if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("short task binding escapes workspace");
	const active = await readShortLearningRelease(workspaceRoot, bindingDirectory);
	if (!active) return { enabled: false, model_text: "", reason: "No active short learning release" };
	const texts = new Map(inputs.map(item => [item.role, item.text]));
	const effectiveQuery = query === undefined ? currentShortStageQuery(stage, texts) : query;
	const explicitQuery = (querySource ?? (query === undefined ? "bound_current_stage_inputs" : "explicit_controller_query")) === "explicit_controller_query";
	const expanded = active.data.historical_catalog ? await searchShortLibraryCatalog({ workspaceRoot,
        reference: active.data.historical_catalog, stage, inputs, query: effectiveQuery, explicitQuery, retrievalPolicy }) : [];
	const retrieval = expanded[0]?.catalog_retrieval ?? { method: 'published-unit-ranking', index_hit_count: 0, complete_body_read_count: 0, second_pass_candidate_count: 0, stage };
    const sourceReference = active.data.historical_source_snapshot;
    const enrichedUnits = sourceReference ? await attachShortSourceWindows({ workspaceRoot, reference: sourceReference, units: [...active.units, ...expanded] }) : [...active.units, ...expanded];
    const bySpan = new Map();
    for (const unit of enrichedUnits) {
        if (excludedWorkIds.some(id => [unit.work_id, unit.source_work_id, unit.source_binding?.work_id, unit.source_binding?.source_work_id].includes(id)
          || [unit.source_binding?.corpus_path, unit.source_path, unit.source_binding?.source_path].some(path => typeof path === 'string' && path.includes(id)))) continue;
        const identity = unit.source_binding?.source_span_id ?? unit.cluster_id ?? unit.unit_id;
        if (!bySpan.has(identity)) bySpan.set(identity, unit);
    }
	const candidates = rankShortStageUnits([...bySpan.values()], { stage, inputs, query: effectiveQuery, explicitQuery, retrievalPolicy });
	// Paid preparations replay their original ranking; new packets bind the new policy.
	const policyBinding = retrievalPolicy === "legacy-v1" ? {} : { retrieval_policy: retrievalPolicy };
	const policy = SHORT_STAGE_POLICY[stage];
	const listed = candidates.slice(0, policy.candidateUnits).map(item => ({ unit_id: item.unit.unit_id, abstract_situation: item.unit.abstract_situation, use_boundary: item.unit.use_boundary, ...(item.unit.expression_focus ? { expression_focus: item.unit.expression_focus } : {}), origin: item.unit.origin, material_kind: ['historical_reviewed_analysis', 'historical_user_authorized_analysis'].includes(item.unit.origin) ? "analysis" : "expression_reference", expression_preview: (item.unit.joint_demonstration ?? item.unit.expression_text ?? "").slice(0, 240), score: item.score, matched_terms: item.matchedTerms, role_scores: item.roleScores, stage_lane: policy.lane }));
	if (operation === "search") {
		const whole = includeFullReferences ? selectWholeShortUnits(candidates.slice(0, policy.candidateUnits), { maxCharacters: Math.min(active.value.max_packet_characters ?? 12000, policy.maxCharacters), maxUnits: policy.candidateUnits, render: unit => renderShortStageUnit(unit, stage) }).selected : null;
		return { enabled: true, candidates: whole ? whole.map(unit => ({ ...listed.find(item => item.unit_id === unit.unit_id), complete_expression_reference: renderShortStageUnit(unit, stage) })) : listed,
			reason: "active published short release", receipt: { ...policyBinding, stage, chapter: chapter ?? null, query_sha256: hash(effectiveQuery), inputs: inputs.map(({ text, ...input }) => input), release_id: active.data.release_id, retrieval } };
	}
	const budget = { maxCharacters: Math.min(active.value.max_packet_characters ?? 12000, policy.maxCharacters), maxUnits: Math.min(active.value.max_units ?? 6, policy.maxUnits) };
	const decisions = selections?.map(item => ({ unit_id: item.unit_id, reason: item.reason, ...(item.scene_anchor ? { scene_anchor: item.scene_anchor } : {}) }));
	const render = unit => {
		const decision = decisions?.find(item => item.unit_id === unit.unit_id);
        return decision?.scene_anchor ? `本章对应场景：${decision.scene_anchor}\n可选表达参照（不是剧情要求）：${decision.reason}\n只在当前人物、关系和章纲确实适用时吸收；不适用时忽略整条参照，不得套用其人物、事件、反转或结局。\n${renderShortStageUnit(unit, stage)}` : renderShortStageUnit(unit, stage);
	};
	const { selected, omitted, characters } = selectWholeShortUnits(candidates, { ...budget, render, selectedIds: decisions?.map(item => item.unit_id) ?? [], explicitSelection: decisions !== undefined });
	const modelText = selected.map(render).join("\n\n");
	const receipt = { ...policyBinding, stage, chapter: chapter ?? null, query: effectiveQuery, query_source: querySource ?? (query === undefined ? "bound_current_stage_inputs" : "explicit_controller_query"), query_sha256: hash(effectiveQuery), inputs: inputs.map(({ text, ...input }) => input), release_id: active.data.release_id, release_manifest_sha256: active.manifest.sha256, source_snapshot: sourceReference ? { path: sourceReference.path, sha256: sourceReference.sha256 } : null, retrieval, selected_units: selected.map(unit => unit.unit_id), selection_mode: decisions === undefined ? "automatic" : "controller", selection_decisions: decisions ?? [], selection_scores: selected.map(unit => listed.find(item => item.unit_id === unit.unit_id) ?? { unit_id: unit.unit_id }), source_window_count: selected.reduce((sum, unit) => sum + (unit.source_windows?.length ?? 0), 0), packet_characters: characters, packet_budget: budget, model_text_sha256: hash(modelText), extra_paid_compiler_calls: 0 };
	return { enabled: true, model_text: modelText, receipt, omitted, release_binding: active.value, already_bound: active.bound };
}

export async function readShortStageAttachment({ workspaceRoot, runtime, chapter, model = "local", stage = "prose" }) {
	if (runtime.story_mode !== "short" || !["prose", "revision"].includes(stage)) return null;
	const root = runtime.project_directory;
	const binding = await file(root, "state/short-stage-learning-binding.json").catch(error => { if (error.code === "ENOENT") return null; throw error; });
	if (binding) await readShortLearningRelease(workspaceRoot, root);
	if (binding && JSON.parse(binding.text).enabled === false) return null;
	const pointerFile = await file(root, `state/short-stage-learning-receipts/current-${stage}-${chapter}.json`).catch(error => { if (error.code === "ENOENT") return null; throw error; });
	if (!pointerFile) return null;
	const pointer = JSON.parse(pointerFile.text);
	const packetFile = await file(root, `state/short-stage-learning-receipts/${pointer.receipt_id}-packet.json`);
	const packet = JSON.parse(packetFile.text);
	if (packetFile.sha256 !== pointer.packet_sha256 || packet.schema_version !== "short-stage-selected-packet-v1" || packet.project_id !== runtime.project_id || packet.stage !== stage || packet.chapter !== chapter) throw new Error("current short learning packet binding mismatch");
	const fresh = await prepareShortStageLearning({ workspaceRoot, projectId: runtime.project_id, stage, chapter, operation: "packet", query: packet.receipt.query, querySource: packet.receipt.query_source, selections: packet.receipt.selection_mode === "controller" ? packet.receipt.selection_decisions : undefined, model, persistReceipt: false, retrievalPolicy: packet.receipt.retrieval_policy ?? "legacy-v1" });
	if (!fresh.enabled || fresh.model_text !== packet.model_text || JSON.stringify(fresh.receipt) !== JSON.stringify(packet.receipt)) throw new Error("short learning packet changed; prepare again");
	return { modelText: packet.model_text, receipt: { ...packet.receipt, receipt_id: pointer.receipt_id, packet_sha256: packetFile.sha256 }, resources: [pointerFile, packetFile, await file(root, "state/short-stage-learning-binding.json")].map(item => ({ path: relative(workspaceRoot, item.path).replaceAll("\\", "/"), sha256: item.sha256 })) };
}

export async function assertShortStageAttachmentCurrent(options, expectedReceipt) {
	const current = await readShortStageAttachment(options);
	if (JSON.stringify(current?.receipt ?? null) !== JSON.stringify(expectedReceipt ?? null)) throw new Error("short learning attachment changed; prepare again");
}
