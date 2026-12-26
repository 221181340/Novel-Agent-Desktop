import { createHash, randomUUID } from "node:crypto";
import { access, copyFile, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { inspectStoryBriefProfiles } from "../scripts/character-profile-contract.mjs";
import { assertNovelResourceAllowed, resolveNovelRuntime, storyModeFromManifest } from "../scripts/novel-domain-router.mjs";
import { parseExpressionIntent } from "../../novel-domains/short-form/skills/short-story-creator/scripts/retrieve-evidence.mjs";
import { validateNovelProseRevision } from "../scripts/novel-prose-revision.mjs";
import { readCommittedProsePointer, assertNovelProseGenerationAuthorization } from "../scripts/novel-prose-artifacts.mjs";
import { readNovelProseWorkingDraft, readShortNovelProseSource } from "../scripts/novel-prose-runtime.mjs";
import { withNovelProseProfileLock } from "../scripts/novel-prose-profile.mjs";
import { assertLongInnovationCandidates, LONG_INNOVATION_CONTRACT } from "../scripts/long-story-innovation-quality.mjs";
import { validateStoryCandidateSelection } from "../scripts/long-story-selection.mjs";
import { isShortPlanningV2, validateShortPlanningContent, validateShortPlanningReceipt } from "../scripts/short-planning-contract.mjs";
import { prepareManagedShortPlanningSave } from "../scripts/short-planning-save.mjs";

import { shortOutlineLead, syncShortOutlineLead } from "../scripts/short-outline-lead.mjs";
import { loadCurrentEvidenceIndex } from "../../novel-domains/short-form/learning/scripts/creation-evidence-store.mjs";
import { loadShortEvidenceAccess, assertShortEvidenceRelease } from "../scripts/short-evidence-access.mjs";
import { loadNovelDirectionInstructions, readNovelCreationSubmission } from "../scripts/novel-creation-input.ts";

type ShortLearningDecision = { evidenceId: string; decision: "adopt" | "retain" | "not-applicable"; reason: string };

type JsonObject = Record<string, unknown>;

type StoryMode = "long" | "short";

type ProjectManifest = {
	schema_version: "1.0";
	project_id: string;
	/** Absent in legacy manifests and treated as long. */
	story_mode?: StoryMode;
	/** Platform module metadata; absent in legacy manifests and derived from story_mode. */
	module_type?: "long-fiction" | "short-fiction";
	title: string;
	created_at: string;
	updated_at: string;
	premise_contract_required?: boolean;
	long_creation_profile?: "short-craft-v1";
	long_learning_release?: string;
	long_learning_manifest_sha256?: string;
	long_chapter_planning_mode?: "volume";
	long_context_projection?: "source-bound-v3";
	/** Long-fiction prose review confirmation policy. User-facing projects may opt into automatic acceptance after Editor review. */
	prose_confirmation_mode?: "user" | "auto";
	prose_chapters?: Record<string, { version: number; path: string; sha256: string; revisionId?: string; parentDraftVersion?: number; reviewStatus?: string; exportStatus?: string }>;
};

type PremiseContractStatus = "draft" | "confirmed";

type CreationBriefRequirements = {
	genre_and_world: string;
	world_rules?: ShortWorldRules;
	protagonists_and_relationship: string;
	story_direction: string;
	must_have_elements: string[];
	avoid_elements: string[];
	emotional_tone_and_reader_promise: string;
	target_length: string;
	chapter_and_volume_preference: string;
	profession_preference: string;
	other_constraints: string[];
};

type ShortWorldRules = {
	time_and_region: string;
	technology_ceiling: string;
	communication: string;
	transportation: string;
	power_and_institutions: string;
	supernatural_rules_and_costs: string;
	daily_life: string;
	forbidden_world_elements: string[];
};

type CreationBrief = {
	schema_version: "creation-brief-v1";
	project_id: string;
	status: "confirmed";
	requirements: CreationBriefRequirements;
	source_submission?: ReturnType<typeof readNovelCreationSubmission>;
	created_at: string;
	updated_at: string;
	confirmed_at: string;
};

type ProfessionPolicyMode = "core_theme" | "tool_only" | "none";

type HighValueStoryFunction = {
	dramatic_function: string;
	causal_result: string;
	scene_prototype: string;
};

type PremiseContract = {
	schema_version: "premise-contract-b2" | "premise-contract-b3" | "premise-contract-b4";
	status: PremiseContractStatus;
	candidate_id: string;
	seed?: string;
	core_story_idea: string;
	core_trope_chain?: string[];
	user_hard_constraints?: string[];
	core_characters?: string;
	core_relationship?: string;
	core_causal_chain?: string[];
	character_wrong_choice: string;
	core_secret?: string;
	irreversible_cost?: string;
	relationship_paradox?: string;
	core_value_conflict?: string;
	high_value_story_functions: string[] | HighValueStoryFunction[];
	downstream_locked_facts: string[];
	downstream_open_space: string[];
	profession_policy: {
		mode: ProfessionPolicyMode;
		statement: string;
	};
	used_user_tropes?: string[];
	trope_mutations?: string[];
	library_versions?: string[];
	created_at: string;
	updated_at: string;
	confirmed_at?: string;
};

type ShortPremiseCandidate = {
	candidate_id: string;
	title: string;
	story_direction: string;
};

type InnovationTraceCandidate = {
	candidate_id: string;
	title: string;
	core_story: string;
	continuation_source: string;
};

const PROJECT_DIRECTORY = "novel-projects";
const CURRENT_PROJECT_FILE = "current-project.json";
const CREATION_BRIEF_RELATIVE_PATH = "planning/creation-brief.json";
const EXTENSION_WORKSPACE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SHORT_EVIDENCE_INDEX_RELATIVE_PATH = "novel-domains/short-form/learning/SHORT-CREATION-EVIDENCE-INDEX.jsonl";
const SHORT_CASES_ROOT = resolve(EXTENSION_WORKSPACE_ROOT, "novel-domains/short-form/learning/cases");
const SHORT_RECEIPT_QUERY_STOP_WORDS = new Set([
	"人物", "主角", "女主", "男主", "对手", "对方", "故事", "当前", "本章", "下一章", "一章", "全文", "初稿",
	"需要", "通过", "一个", "这个", "那个", "进行", "产生", "发生", "以及", "必须", "采取",
	"冲突", "情绪", "行动", "回应", "结果", "变化", "关系", "信息", "节奏", "场景", "问题", "章末", "开篇", "结局",
	"章节", "内容", "推进", "发展", "叙事", "剧情", "情节", "结构", "铺陈", "演进", "展开", "继续", "后续", "整体", "部分",
	"文本", "写作", "表达", "描写", "塑造", "呈现", "完善", "优化", "丰富", "加强", "提升",
]);
const SHORT_RECEIPT_QUERY_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });
const SHORT_RECEIPT_QUERY_OPPOSITION = /(?:却|但|反而|拒|拦|夺|夺走|逼|压|压下|抢|挡|撞|封|封锁|追|抓|推|撕|扣|截|截断|删|删掉|改|篡改|销毁|掩盖|运作|打压|利用|插手|介入|拆散|冒充|偷换|违约|失约|反悔|不肯|不让|试图|阻止|反制|反击|对抗|威胁|隐瞒|否认|争夺)/u;
const SHORT_RECEIPT_QUERY_RESISTANCE = /(?:阻力|限制|期限|误解|拉扯|犹豫|内在选择|环境压力|环境限制|关系拉扯|困境|压力|迟疑|两难|无法|不确定|受限|卡住|僵局)/u;
const SHORT_RECEIPT_QUERY_CONSEQUENCE = /(?:导致|造成|迫使|因此|代价|失去|暴露|公开|交出|改变|转为|使|让|不得不|必须|无法撤回|再也|决定|结果|确认|认出|查明|揭出|揭开|揭露|签下|签约|接手|约定|兑现|落定|撤回|爆发|崩溃|承担|被迫)/u;
const SHORT_RECEIPT_CAUSAL_OPERATOR_TERMS = new Set([
	"但是", "反而", "拒绝", "阻止", "反制", "反击", "对抗", "威胁", "隐瞒", "否认", "争夺", "不肯", "不让", "试图", "封锁", "压下", "截断", "删掉", "篡改", "销毁", "掩盖", "运作", "打压", "利用", "插手", "介入", "拆散", "冒充", "偷换", "违约", "失约", "反悔",
	"阻力", "限制", "期限", "误解", "拉扯", "犹豫", "内在选择", "环境压力", "环境限制", "关系拉扯", "困境", "压力", "迟疑", "两难", "无法", "不确定", "受限", "卡住", "僵局",
	"导致", "造成", "迫使", "因此", "代价", "失去", "暴露", "公开", "交出", "改变", "转为", "不得不", "必须", "无法撤回", "再也", "决定", "结果", "确认", "认出", "查明", "揭出", "揭开", "揭露", "签下", "签约", "接手", "约定", "兑现", "落定", "撤回", "爆发", "崩溃", "承担", "被迫",
]);

const LONG_ARTIFACT_TYPES = [
	"premise_contract",
	"story_innovation_trace",
	"story_candidate_selection",
	"story_brief",
	"story_bible",
	"outline_stage_skeleton",
	"outline_innovation_trace",
	"internal_outline",
	"submission_outline",
	"volume_outline",
	"volume_innovation_trace",
	"chapter_outline",
	"chapter_draft",
	"chapter_final",
	"review",
	"revision",
	"continuity",
	"notes",
] as const;

const SHORT_ARTIFACT_TYPES = [
	"short_premise_contract",
	"short_story_lead",
	"short_full_outline",
	"short_chapter_outline",
	"short_chapter_draft",
] as const;

const ARTIFACT_TYPES = [...LONG_ARTIFACT_TYPES, ...SHORT_ARTIFACT_TYPES] as const;

const GENERIC_ARTIFACT_TYPES = ARTIFACT_TYPES.filter(
	(value) =>
		value !== "premise_contract" &&
		value !== "short_premise_contract" &&
		value !== "story_innovation_trace" &&
		value !== "story_candidate_selection" &&
		value !== "volume_innovation_trace",
);

type ArtifactType = (typeof ARTIFACT_TYPES)[number];

type ShortEvidenceReceiptInput = {
	role: string;
	path: string;
	sha256: string;
};

type ShortEvidenceReceiptItem = {
	evidence_id: string;
	work_id: string;
	file_path: string;
	range: string;
	content_sha256: string;
	problems: string[];
	signals: string[];
	pair_key?: string;
	pair_role?: "hook" | "payoff";
	pair_scope?: "chapter" | "scene";
};

type ShortEvidenceReceipt = {
	learning_release?: unknown;
	schema_version: "short-evidence-receipt-v1" | "short-evidence-receipt-v2";
	receipt_id: string;
	project_id: string;
	chapter: number;
	version: number | null;
	stage: "prose" | "chapter-outline" | "full-outline";
	phase: "pre_draft" | "post_draft";
	is_final: boolean;
	status: "ready" | "consumed";
	policy_version?: "short-prose-learning-v2";
	learning_status?: "selected" | "noRelevantEvidence" | "continue-without-learning";
	created_at: string;
	selection_key: string;
	query: string;
	retrieval_intent?: ReturnType<typeof parseExpressionIntent>;
	retrieval_intent_sha256?: string;
	query_coverage: {
		required_terms: string[];
		matched_terms: string[];
		missing_terms: string[];
		coverage_ratio: number;
	};
	problems: string[];
	signals: string[];
	inputs: ShortEvidenceReceiptInput[];
	evidence_index: { path: string; sha256: string };
	evidence: ShortEvidenceReceiptItem[];
	draft_path?: string;
	draft_sha256?: string;
	prior_pre_receipt_id?: string;
	consumed_by?: {
		target_relative_path: string;
		content_sha256: string;
		consumed_at: string;
	};
};

type CanonicalShortEvidenceItem = {
	evidence_id: string;
	work_id: string;
	file_path: string;
	range: string;
	analysis_type: string;
	analysis_unit: string;
	title_path: string;
	chapter_or_scene: string;
	tags: string[];
	problems: string[];
	signals: string[];
	pair_key?: string;
	pair_role?: "hook" | "payoff";
	pair_scope?: "chapter" | "scene";
};

type ValidatedShortEvidenceReceipt = {
	path: string;
	receipt: ShortEvidenceReceipt;
};

type ShortProseQualityAudit = {
	causalFingerprint: {
		startingState: string;
		trigger: string;
		protagonistChoice: string;
		opponentCounteraction: string;
		tacticChange: string;
		realCost: string;
		irreversibleResult: string;
	};
	conflictBeats: Array<{
		quote: string;
		protagonistGoal: string;
		opponentGoalAndAction: string;
		changedResult: string;
	}>;
	emotionBeats: Array<{
		quote: string;
		hiddenEmotion: string;
		counterpartResponse: string;
		changedChoice: string;
	}>;
	sceneMotionBeats: Array<{
		quote: string;
		physicalAction: string;
		environmentOrCounterpartResponse: string;
	}>;
	evidenceApplications: Array<{
		evidenceId: string;
		functionUsed: string;
		originalCarrier: string;
		evidenceRelationQuote: string;
		proseEffectQuote: string;
		discardedCaseElements: string[];
	}>;
	hook?: {
		resultQuote: string;
		irreversibleChange: string;
		nextChapterQuestion: string;
		nextChapterFirstPayoff: string;
	};
};

function artifactTypeAllowedForStoryMode(storyMode: StoryMode, artifactType: ArtifactType): boolean {
	const allowedTypes: readonly string[] = storyMode === "long" ? LONG_ARTIFACT_TYPES : SHORT_ARTIFACT_TYPES;
	return allowedTypes.includes(artifactType);
}

const OUTLINE_CAPTURE_ARTIFACT_TYPES = ["internal_outline", "submission_outline"] as const;

type OutlineCaptureArtifactType = (typeof OUTLINE_CAPTURE_ARTIFACT_TYPES)[number];

type PendingOutlineCapture = {
	captureId: string;
	cwd: string;
	projectId: string;
	projectDirectory: string;
	artifactTypes: OutlineCaptureArtifactType[];
	recoveryPath: string;
	lastRecoveryCharacters: number;
};

type VolumeInnovationStimulusSource =
	| "event_function"
	| "user_trope"
	| "drama_atom"
	| "mutation_operator"
	| "relationship_card"
	| "emotion_card"
	| "model";

type VolumeInnovationStimulus = {
	source_type: VolumeInnovationStimulusSource;
	source_id?: string;
	content: string;
};

type VolumeEventCandidate = {
	candidate_id: string;
	event_function_ids: string[];
	idea: string;
	causal_chain: string[];
	character_choice: string;
	counterpart_response: string;
	concrete_result: string;
	next_entry: string;
	selected: boolean;
	rejection_reason?: string;
};

type SelectedVolumeEvent = {
	candidate_id: string;
	memorable_event: string;
};

const RECOVERY_SNAPSHOT_INTERVAL = 1000;
const artifactMutationQueues = new Map<string, Promise<unknown>>();

function textResult(value: JsonObject) {
	return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], details: value };
}

function projectsRoot(cwd: string): string {
	return resolve(cwd, PROJECT_DIRECTORY);
}

function assertWithin(root: string, candidate: string): void {
	const resolvedRoot = resolve(root);
	const resolvedCandidate = resolve(candidate);
	if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)) {
		throw new Error(`novel project path escapes ${resolvedRoot}`);
	}
}

function safeSegment(value: string): string {
	const normalized = value
		.normalize("NFKC")
		.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
		.replace(/\s+/gu, "-")
		.replace(/-+/gu, "-")
		.replace(/^[.\s-]+|[.\s-]+$/gu, "")
		.slice(0, 80);
	if (!normalized) throw new Error("novel project title cannot produce an empty project id");
	return normalized;
}

async function exists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

export async function writeAtomic(path: string, content: string): Promise<void> {
	await mkdir(resolve(path, ".."), { recursive: true });
	const temporary = `${path}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
	try {
		await writeFile(temporary, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
		await renameNovelArtifactWithRetry(temporary, path);
	} finally { await rm(temporary, { force: true }).catch(() => undefined); }
}

/** Windows readers/antivirus may hold a short-lived handle. Never unlink the old target. */
export async function renameNovelArtifactWithRetry(source: string, target: string, replace: typeof rename = rename): Promise<void> {
	for (let attempt = 0; attempt < 5; attempt++) {
		try { await replace(source, target); return; }
		catch (error) {
			const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
			if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt === 4) throw error;
			await new Promise((done) => setTimeout(done, 25 * 2 ** attempt));
		}
	}
}

/** Serialize artifact writes for one project without blocking other projects. */
export async function withArtifactMutationQueue<T>(key: string, operation: () => Promise<T>): Promise<T> {
	const previous = artifactMutationQueues.get(key) ?? Promise.resolve();
	const next: Promise<T> = previous.catch(() => undefined).then(operation);
	artifactMutationQueues.set(key, next);
	try {
		return await next;
	} finally {
		if (artifactMutationQueues.get(key) === next) artifactMutationQueues.delete(key);
	}
}

function outlineCaptureStartMarker(type: OutlineCaptureArtifactType): string {
	return `<!-- PI_NOVEL_ARTIFACT:${type}:BEGIN -->`;
}

function outlineCaptureEndMarker(type: OutlineCaptureArtifactType): string {
	return `<!-- PI_NOVEL_ARTIFACT:${type}:END -->`;
}

function assistantText(message: unknown): string | null {
	if (!message || typeof message !== "object") return null;
	const record = message as { role?: unknown; content?: unknown };
	if (record.role !== "assistant" || !Array.isArray(record.content)) return null;
	return record.content
		.filter(
			(block): block is { type: "text"; text: string } =>
				Boolean(block) &&
				typeof block === "object" &&
				(block as { type?: unknown }).type === "text" &&
				typeof (block as { text?: unknown }).text === "string",
		)
		.map((block) => block.text)
		.join("\n");
}

function hasToolCall(message: unknown): boolean {
	if (!message || typeof message !== "object") return false;
	const content = (message as { content?: unknown }).content;
	return Array.isArray(content) && content.some((block) => {
		return Boolean(block) && typeof block === "object" && (block as { type?: unknown }).type === "toolCall";
	});
}

function capturedOutlineArtifacts(
	text: string,
	artifactTypes: readonly OutlineCaptureArtifactType[],
): Map<OutlineCaptureArtifactType, string> | null {
	const artifacts = new Map<OutlineCaptureArtifactType, string>();
	for (const type of artifactTypes) {
		const startMarker = outlineCaptureStartMarker(type);
		const endMarker = outlineCaptureEndMarker(type);
		const start = text.indexOf(startMarker);
		if (start === -1) return null;
		const contentStart = start + startMarker.length;
		const end = text.indexOf(endMarker, contentStart);
		if (end === -1) return null;
		const content = text.slice(contentStart, end).trim();
		if (!content) return null;
		artifacts.set(type, content);
	}
	return artifacts;
}

function validateCapturedOutline(type: OutlineCaptureArtifactType, content: string): void {
	const requiredHeading = type === "internal_outline" ? "# 内部全书大纲" : "# 投稿大纲";
	if (!content.startsWith(requiredHeading)) {
		throw new Error(`${type} capture must start with ${requiredHeading}`);
	}
}

async function writeCaptureRecovery(capture: PendingOutlineCapture, text: string): Promise<void> {
	const document = [
		"# 未完成的大纲输出恢复稿",
		"",
		`- capture_id: ${capture.captureId}`,
		`- project_id: ${capture.projectId}`,
		`- project_directory: ${capture.projectDirectory}`,
		`- artifact_types: ${capture.artifactTypes.join(", ")}`,
		`- captured_at: ${new Date().toISOString()}`,
		"- status: unconfirmed_partial_response",
		"",
		"以下是模型已经输出的原始响应。它没有被标记为正式大纲。",
		"",
		text,
	].join("\n");
	await writeAtomic(capture.recoveryPath, `${document}\n`);
}

function shortArtifactRecoveryPath(projectDirectory: string, artifactType: ArtifactType, volume?: number, chapter?: number, version?: number): string {
	const suffix = [
		volume === undefined ? null : `volume-${numbered(volume)}`,
		chapter === undefined ? null : `chapter-${numbered(chapter)}`,
		version === undefined ? null : `v${numbered(version)}`,
	].filter((value): value is string => value !== null).join("-");
	const filename = `${artifactType}${suffix ? `-${suffix}` : ""}.md`;
	return resolve(projectDirectory, "planning", ".recovery", filename);
}

async function writeShortArtifactRecovery(args: {
	projectDirectory: string;
	artifactType: ArtifactType;
	content: string;
	volume?: number;
	chapter?: number;
	version?: number;
}): Promise<string> {
	const recoveryPath = shortArtifactRecoveryPath(args.projectDirectory, args.artifactType, args.volume, args.chapter, args.version);
	assertWithin(args.projectDirectory, recoveryPath);
	const document = [
		"# 小说产物保存恢复稿",
		"",
		`- artifact_type: ${args.artifactType}`,
		`- captured_at: ${new Date().toISOString()}`,
		"- status: validation_failed",
		"",
		"以下内容未写入正式产物路径，可在修复校验问题后重新提交。",
		"",
		args.content,
	].join("\n");
	await writeAtomic(recoveryPath, `${document}\n`);
	return recoveryPath;
}

async function throwShortArtifactValidationError(args: {
	projectDirectory: string;
	artifactType: ArtifactType;
	content: string;
	volume?: number;
	chapter?: number;
	version?: number;
}, error: unknown): Promise<never> {
	const message = error instanceof Error ? error.message : String(error);
	let recoveryPath: string | null = null;
	try {
		recoveryPath = await writeShortArtifactRecovery(args);
	} catch {
		// Preserve the original validation failure if the best-effort recovery write fails.
	}
	throw new Error(`${message}${recoveryPath ? `; recovery draft saved to ${recoveryPath}` : ""}`);
}

async function readManifest(path: string): Promise<ProjectManifest> {
	const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<ProjectManifest>;
	if (
		parsed.schema_version !== "1.0" ||
		typeof parsed.project_id !== "string" ||
		typeof parsed.title !== "string" ||
		typeof parsed.created_at !== "string" ||
		typeof parsed.updated_at !== "string" ||
		(parsed.premise_contract_required !== undefined && typeof parsed.premise_contract_required !== "boolean")
		|| (parsed.story_mode !== undefined && parsed.story_mode !== "long" && parsed.story_mode !== "short")
		|| (parsed.module_type !== undefined && parsed.module_type !== "long-fiction" && parsed.module_type !== "short-fiction")
		|| (parsed.story_mode === "long" && parsed.module_type === "short-fiction")
		|| (parsed.story_mode === "short" && parsed.module_type === "long-fiction")
	) {
		throw new Error(`invalid novel project manifest: ${path}`);
	}
	return parsed as ProjectManifest;
}

async function indexProjectManifests(root: string): Promise<Array<{ directory: string; manifest: ProjectManifest }>> {
	if (!(await exists(root))) return [];
	const projects: Array<{ directory: string; manifest: ProjectManifest }> = [];
	for (const entry of await readdir(root, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const directory = resolve(root, entry.name);
		assertWithin(root, directory);
		const manifestPath = join(directory, "project.json");
		if (!(await exists(manifestPath))) continue;
		try {
			projects.push({ directory, manifest: await readManifest(manifestPath) });
		} catch {
			// Invalid unrelated project manifests do not prevent resolving a valid project.
		}
	}
	projects.sort((left, right) => left.directory.localeCompare(right.directory));
	return projects;
}

async function resolveProject(root: string, projectId?: string): Promise<{ id: string; directory: string }> {
	let id = projectId ? safeSegment(projectId) : null;
	if (!id) {
		const currentPath = join(root, CURRENT_PROJECT_FILE);
		if (!(await exists(currentPath))) {
			throw new Error("no current novel project; call initialize_novel_project first");
		}
		const current = JSON.parse(await readFile(currentPath, "utf8")) as { project_id?: unknown };
		if (typeof current.project_id !== "string") throw new Error(`invalid current project pointer: ${currentPath}`);
		id = safeSegment(current.project_id);
	}
	const matchingDirectories = (await indexProjectManifests(root))
		.filter((project) => project.manifest.project_id === id)
		.map((project) => project.directory);

	if (matchingDirectories.length > 1) {
		throw new Error(
			`multiple novel project directories declare project_id "${id}": ${matchingDirectories.join(", ")}`,
		);
	}
	if (matchingDirectories.length === 1) {
		return { id, directory: matchingDirectories[0] as string };
	}

	throw new Error(`novel project does not exist: ${id}`);
}

function assertProjectResource(cwd: string, projectDirectory: string, resourceId: string): void {
	assertNovelResourceAllowed({ workspaceRoot: cwd, projectDirectory, resourceId });
}

async function setCurrentProject(root: string, manifest: ProjectManifest): Promise<void> {
	await writeAtomic(
		join(root, CURRENT_PROJECT_FILE),
		`${JSON.stringify({ project_id: manifest.project_id, title: manifest.title, story_mode: storyModeFromManifest(manifest), updated_at: manifest.updated_at }, null, 2)}\n`,
	);
}

async function initializeProject(cwd: string, title: string, requestedId: string | undefined, storyMode: StoryMode) {
	const root = projectsRoot(cwd);
	await mkdir(root, { recursive: true });
	const baseId = safeSegment(requestedId ?? title);
	const indexedProjects = await indexProjectManifests(root);
	let projectId = baseId;
	let directory = resolve(root, projectId);
	assertWithin(root, directory);

	for (let suffix = 1; ; suffix += 1) {
		projectId = suffix === 1 ? baseId : `${baseId}-${suffix}`;
		const matches = indexedProjects.filter((project) => project.manifest.project_id === projectId);
		if (matches.length > 1) {
			throw new Error(
				`multiple novel project directories declare project_id "${projectId}": ${matches
					.map((project) => project.directory)
					.join(", ")}`,
			);
		}
		if (matches.length === 1) {
			const existing = matches[0] as { directory: string; manifest: ProjectManifest };
			if (existing.manifest.title === title && storyModeFromManifest(existing.manifest) === storyMode) {
				await setCurrentProject(root, existing.manifest);
				return { manifest: existing.manifest, directory: existing.directory, reused: true };
			}
			continue;
		}

		directory = resolve(root, projectId);
		assertWithin(root, directory);
		if (await exists(directory)) continue;
		break;
	}

	const projectDirectories = storyMode === "long"
		? [
				"planning/volumes",
				"planning/chapters",
				"chapters/drafts",
				"chapters/final",
				"reviews",
				"revisions",
				"state",
				"notes",
				"exports",
				".history",
			]
		: ["planning/chapter-outline", "chapters", "state", "notes", "exports", ".history"];
	for (const child of projectDirectories) {
		await mkdir(join(directory, child), { recursive: true });
	}

	const now = new Date().toISOString();
	const manifest: ProjectManifest = {
		schema_version: "1.0",
		project_id: projectId,
		story_mode: storyMode,
		module_type: storyMode === "long" ? "long-fiction" : "short-fiction",
		title,
		created_at: now,
		updated_at: now,
		...(storyMode === "long" ? { premise_contract_required: true } : {}),
		...(storyMode === "long" ? {
			long_creation_profile: "short-craft-v1",
			long_learning_release: "long-craft-reviewed-local-v6",
			long_learning_manifest_sha256: "15452acb6ecbbb1da51ffb044425064cc956cda5f1428d02d53043d1c202cca9",
			long_chapter_planning_mode: "volume",
			long_context_projection: "source-bound-v3",
		} : {}),
	};
	await writeAtomic(join(directory, "project.json"), `${JSON.stringify(manifest, null, 2)}\n`);
	await setCurrentProject(root, manifest);
	return { manifest, directory, reused: false };
}

function numbered(value: number): string {
	return String(value).padStart(4, "0");
}

function artifactRelativePath(type: ArtifactType, volume?: number, chapter?: number, version?: number): string {
	const versionSuffix = version === undefined ? "" : `-v${String(version).padStart(2, "0")}`;
	switch (type) {
		case "short_premise_contract":
			return "planning/premise-contract.json";
		case "short_story_lead":
			return `planning/story-lead${versionSuffix}.md`;
		case "short_full_outline":
			return `planning/full-outline${versionSuffix}.md`;
		case "short_chapter_outline":
			if (chapter === undefined) throw new Error("short_chapter_outline requires chapter");
			return `planning/chapter-outline/chapter-${numbered(chapter)}-outline${versionSuffix}.md`;
		case "short_chapter_draft":
			if (chapter === undefined) throw new Error("short_chapter_draft requires chapter");
			return `chapters/chapter-${numbered(chapter)}${versionSuffix}.md`;
		case "premise_contract":
			return "planning/premise-contract.json";
		case "story_innovation_trace":
			return "planning/innovation-trace.json";
		case "story_candidate_selection":
			return "planning/story-selection.json";
		case "story_brief":
			return `planning/story-brief${versionSuffix}.md`;
		case "story_bible":
			return `planning/story-bible${versionSuffix}.md`;
		case "outline_stage_skeleton":
			return `planning/outline-stage-skeleton${versionSuffix}.md`;
		case "outline_innovation_trace":
			return `planning/outline-innovation-trace${versionSuffix}.md`;
		case "internal_outline":
			return `planning/internal-outline${versionSuffix}.md`;
		case "submission_outline":
			return `planning/submission-outline${versionSuffix}.md`;
		case "volume_outline":
			if (volume === undefined) throw new Error("volume_outline requires volume");
			return `planning/volumes/volume-${numbered(volume)}-outline${versionSuffix}.md`;
		case "volume_innovation_trace":
			if (volume === undefined) throw new Error("volume_innovation_trace requires volume");
			return `planning/volumes/volume-${numbered(volume)}-innovation-trace${versionSuffix}.json`;
		case "chapter_outline":
			if (chapter === undefined) throw new Error("chapter_outline requires chapter");
			return `planning/chapters/chapter-${numbered(chapter)}-outline${versionSuffix}.md`;
		case "chapter_draft":
			if (chapter === undefined) throw new Error("chapter_draft requires chapter");
			return `chapters/drafts/chapter-${numbered(chapter)}${versionSuffix}.md`;
		case "chapter_final":
			if (chapter === undefined) throw new Error("chapter_final requires chapter");
			return `chapters/final/chapter-${numbered(chapter)}${versionSuffix}.md`;
		case "review":
			if (chapter === undefined) throw new Error("review requires chapter");
			return `reviews/chapter-${numbered(chapter)}-review${versionSuffix}.md`;
		case "revision":
			if (chapter === undefined) throw new Error("revision requires chapter");
			return `revisions/chapter-${numbered(chapter)}-revision${versionSuffix}.md`;
		case "continuity":
			return "state/continuity.md";
		case "notes":
			return version === undefined ? "notes/notes.md" : `notes/notes${versionSuffix}.md`;
	}
}

function nonEmptyStrings(value: unknown, field: string, minimum = 1): string[] {
	if (!Array.isArray(value)) throw new Error(`${field} must be an array`);
	const strings = value.map((item) => {
		if (typeof item !== "string" || !item.trim()) throw new Error(`${field} must contain only non-empty strings`);
		return item.trim();
	});
	if (strings.length < minimum) throw new Error(`${field} must contain at least ${minimum} items`);
	return strings;
}

function nonEmptyText(value: unknown, field: string): string {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`);
	return value.trim();
}

/**
 * Keep the persisted premise contract scalar while accepting the equivalent
 * list form some models emit for a multi-part value. This is deliberately
 * strict: non-string entries are rejected instead of being stringified into
 * creative content.
 */
export function normalizeCoreValueConflict(value: unknown, field = "coreValueConflict"): string {
	if (typeof value === "string") return nonEmptyText(value, field);
	if (!Array.isArray(value) || value.length === 0) {
		throw new Error(`${field} must be a non-empty string or string array`);
	}
	return value.map((item, index) => nonEmptyText(item, `${field}[${index}]`)).join("；");
}

function validateShortPremiseContract(content: string): void {
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch (error) {
		throw new Error(`invalid short premise contract JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error("short premise contract must be a JSON object");
	}
	const contract = parsed as Record<string, unknown>;
	if (contract.schema_version !== "short-premise-contract-v1") {
		throw new Error("short premise contract schema_version must be short-premise-contract-v1");
	}
	if (contract.status !== "draft" && contract.status !== "confirmed") {
		throw new Error("short premise contract status must be draft or confirmed");
	}
	if (
		typeof contract.user_input !== "object" ||
		contract.user_input === null ||
		Array.isArray(contract.user_input) ||
		Object.keys(contract.user_input).length === 0
	) {
		throw new Error("short premise contract user_input must be a non-empty JSON object");
	}
	if (!Array.isArray(contract.candidate_directions) || contract.candidate_directions.length < 3 || contract.candidate_directions.length > 5) {
		throw new Error("short premise contract candidate_directions must contain 3-5 candidates");
	}
	const candidates: ShortPremiseCandidate[] = contract.candidate_directions.map((candidate, index) => {
		if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
			throw new Error(`candidate_directions[${index}] must be a JSON object`);
		}
		const item = candidate as Record<string, unknown>;
		const storyDirection = nonEmptyText(item.story_direction, `candidate_directions[${index}].story_direction`);
		if (contract.planning_contract_version !== "short-planning-v2" && (
			significantTextLength(storyDirection) < 45
			|| !SHORT_RECEIPT_QUERY_OPPOSITION.test(storyDirection)
			|| !SHORT_RECEIPT_QUERY_CONSEQUENCE.test(storyDirection)
			|| !/(?:决定|选择|拒绝|主动|转而|宁可|公开|追查|留下|离开|交换|夺|逼|闯|承认)/u.test(storyDirection)
		)) {
			throw new Error(`candidate_directions[${index}].story_direction must contain a concrete choice, opposition, and consequence`);
		}
		return {
			candidate_id: nonEmptyText(item.candidate_id, `candidate_directions[${index}].candidate_id`),
			title: nonEmptyText(item.title, `candidate_directions[${index}].title`),
			story_direction: storyDirection,
		};
	});
	const candidateIds = new Set(candidates.map(({ candidate_id }) => candidate_id));
	if (candidateIds.size !== candidates.length) throw new Error("short premise contract candidate IDs must be unique");
	if (new Set(candidates.map(({ title }) => comparableStoryText(title))).size !== candidates.length) {
		throw new Error("short premise contract candidate titles must be distinct");
	}
	for (let left = 0; left < candidates.length; left += 1) {
		for (let right = left + 1; right < candidates.length; right += 1) {
			const leftDirection = candidates[left]?.story_direction ?? "";
			const rightDirection = candidates[right]?.story_direction ?? "";
			if (Math.max(retainedNgramShare(leftDirection, rightDirection, 4), retainedNgramShare(rightDirection, leftDirection, 4)) > 0.6) {
				throw new Error("short premise candidates repeat one causal chain with cosmetic changes");
			}
		}
	}
	if (contract.status === "confirmed") {
		const selectedCandidateId = nonEmptyText(contract.selected_candidate_id, "selected_candidate_id");
		if (!candidateIds.has(selectedCandidateId)) {
			throw new Error("selected_candidate_id must identify one of candidate_directions");
		}
		nonEmptyText(contract.selection_result, "selection_result");
	}
}

function shortPremiseCreativeText(content: string): string {
	const parsed = JSON.parse(content) as {
		candidate_directions?: Array<{ title?: unknown; story_direction?: unknown }>;
		selection_result?: unknown;
	};
	return [
		...(parsed.candidate_directions ?? []).flatMap((candidate) => [candidate.title, candidate.story_direction]),
		parsed.selection_result,
	].filter((value): value is string => typeof value === "string").join("\n");
}

function selectedShortPremiseCreativeText(content: string): string {
	const parsed = JSON.parse(content) as {
		candidate_directions?: Array<{ candidate_id?: unknown; title?: unknown; story_direction?: unknown }>;
		selected_candidate_id?: unknown;
		selection_result?: unknown;
	};
	const selected = parsed.candidate_directions?.find((candidate) => candidate.candidate_id === parsed.selected_candidate_id);
	if (!selected) throw new Error("confirmed short premise does not contain its selected candidate");
	return [selected.title, selected.story_direction, parsed.selection_result]
		.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
		.join("\n");
}

async function saveShortPremiseContract(args: {
	cwd: string;
	projectId?: string;
	status: PremiseContractStatus;
	userInputSummary: string;
	candidateDirections: Array<{
		candidateId: string;
		title: string;
		storyDirection: string;
	}>;
	selectedCandidateId?: string;
	selectionResult?: string;
}) {
	const contract = {
		schema_version: "short-premise-contract-v1",
		planning_contract_version: "short-planning-v2",
		status: args.status,
		user_input: {
			summary: nonEmptyText(args.userInputSummary, "userInputSummary"),
		},
		candidate_directions: args.candidateDirections.map((candidate, index) => ({
			candidate_id: nonEmptyText(candidate.candidateId, `candidateDirections[${index}].candidateId`),
			title: nonEmptyText(candidate.title, `candidateDirections[${index}].title`),
			story_direction: nonEmptyText(candidate.storyDirection, `candidateDirections[${index}].storyDirection`),
		})),
		...(args.status === "confirmed"
			? {
				selected_candidate_id: nonEmptyText(args.selectedCandidateId, "selectedCandidateId"),
				selection_result: nonEmptyText(args.selectionResult, "selectionResult"),
			}
			: {}),
	};
	const saved = await saveArtifact({
		cwd: args.cwd,
		projectId: args.projectId,
		artifactType: "short_premise_contract",
		content: JSON.stringify(contract, null, 2),
	});
	return {
		...saved,
		status: contract.status,
		selected_candidate_id: "selected_candidate_id" in contract ? contract.selected_candidate_id : null,
	};
}

const SHORT_MECHANISM_LANGUAGE = /强化冲突|推进关系|完成情绪升级|制造期待|制造爽点|安排反转|埋下伏笔|推动剧情|情绪拉升|节奏加快|待定|TBD/u;

function significantTextLength(value: string): number {
	return value.replace(/[\s\p{P}\p{S}]/gu, "").length;
}

const SHORT_GENERIC_BIGRAMS = new Set([
	"人物", "本章", "下一", "已经", "必须", "自己", "对方", "一个", "结果", "开始", "进行", "因为", "所以", "不能", "无法", "故事", "事情", "问题", "发生", "选择",
]);
const SHORT_HOOK_ABSTRACT_TERMS = new Set([
	"已经", "失去", "这次", "解释", "机会", "必须", "选择", "如何", "能否", "明天", "之后", "继续", "再次", "重新", "否则", "误会", "问题", "事情",
	"情况", "局面", "挑战", "答案", "未来", "命运", "后果", "结果", "仍然", "依然", "存在", "面对", "处理", "解决", "调查", "等待", "决定", "开始",
]);
const SHORT_HOOK_STAKE_TERMS = [
	"证据", "真相", "身份", "血统", "王位", "继承", "权力", "资格", "名誉", "婚约", "旧约", "契约", "署名", "证词", "谎言", "旧谎", "旧信",
	"秘密", "背叛", "驱逐", "自由", "性命", "死亡", "受伤", "财产", "职位", "工作", "婚姻", "孩子", "家人", "家族", "关系", "决裂", "罪名", "裁决", "猎场", "领地",
];
const SHORT_HOOK_ACTION_PATTERN = /(?:交出|公开|承认|交换|换出|夺回|撕毁|逃离|拒绝|签下|锁住|救出|揭穿|对质|认罪|退位|放弃|闯入|开门|裁决)/u;
const SHORT_HOOK_STATE_TURN_PATTERN = /(?:关系|信任|立场|身份|责任|欲望|目标|意义|认知|代价|边界|归属|资格|名誉).{0,18}(?:改变|翻转|动摇|破裂|失衡|重估|转向|失去|暴露|落定|无法维持|不再)/u;
const SHORT_STORY_ANCHOR_STOP_TERMS = new Set([
	...SHORT_HOOK_ABSTRACT_TERMS,
	"决定", "选择", "方向", "用户", "保留", "最终", "结局", "人物", "主角", "女主", "男主", "对方", "双方", "两人", "人的",
	"亲手", "结束", "迫使", "导致", "失去", "位置", "关系", "一把", "早已", "只想", "当众", "保住", "自己", "之间", "立刻",
	"故事", "当前", "本章", "下一章", "一个", "这个", "那个", "发生", "行动", "回应", "结果", "变化", "问题", "秘密", "人生",
]);
const SHORT_NODE_BINDING_STOP_TERMS = new Set([
	...SHORT_STORY_ANCHOR_STOP_TERMS,
	"相信", "准备", "仍然", "已经", "就能", "只想", "继续", "同时", "满足", "两件", "两种", "如果", "原本", "当年", "最终",
	"立刻", "现场", "共同", "各自", "新的", "旧有", "能够", "只能", "所有", "任何", "一场", "面前", "开始", "变得", "认定",
]);

function shortNodeBindingTerms(value: string): string[] {
	return [...new Set(shortReceiptQueryTerms(value).filter((term) => !SHORT_NODE_BINDING_STOP_TERMS.has(term)))];
}

function shortNodeBindingCoverage(value: string, mainline: string): { ratio: number; overlap: number } {
	const terms = shortNodeBindingTerms(value);
	const mainlineTerms = shortNodeBindingTerms(mainline);
	const matches = terms.filter((term) =>
		mainline.includes(term)
		|| (term.length >= 3 && mainlineTerms.some((candidate) => candidate.length >= 2 && (candidate.includes(term) || term.includes(candidate))))
	);
	return {
		ratio: terms.length === 0 ? 0 : matches.length / terms.length,
		overlap: groundedOverlapCount(value, mainline),
	};
}

function meaningfulCharacterNgrams(value: string, width = 2): Set<string> {
	const normalized = comparableStoryText(value);
	const grams = new Set<string>();
	for (let index = 0; index <= normalized.length - width; index += 1) {
		const gram = normalized.slice(index, index + width);
		if (width !== 2 || !SHORT_GENERIC_BIGRAMS.has(gram)) grams.add(gram);
	}
	return grams;
}

function groundedOverlapCount(left: string, right: string): number {
	const leftGrams = meaningfulCharacterNgrams(left);
	const rightGrams = meaningfulCharacterNgrams(right);
	let overlap = 0;
	for (const gram of leftGrams) if (rightGrams.has(gram)) overlap += 1;
	return overlap;
}

function assertGroundedOverlap(left: string, right: string, label: string, minimum = 2): void {
	if (groundedOverlapCount(left, right) < minimum) throw new Error(`${label} is not grounded in the related story result`);
}

function assertConcreteShortHook(hook: string, supportingStoryText: string, label: string): void {
	const concreteTerms = shortReceiptQueryTerms(hook).filter((term) => !SHORT_HOOK_ABSTRACT_TERMS.has(term));
	if (new Set(concreteTerms).size < 4) throw new Error(`${label} relies on abstract pressure instead of concrete story carriers`);
	const sharedTerms = new Set(concreteTerms.filter((term) => supportingStoryText.includes(term)));
	if (sharedTerms.size < 2) throw new Error(`${label} is not anchored to enough concrete chapter results`);
	if (!SHORT_HOOK_STAKE_TERMS.some((term) => hook.includes(term)) || !SHORT_HOOK_STAKE_TERMS.some((term) => supportingStoryText.includes(term))) {
		throw new Error(`${label} changes only a trivial object or task instead of a story-level stake`);
	}
	if (
		/(?:继续|再次|重新)?(?:解释|面对|处理|解决|调查|等待)(?:误会|问题|事情|局面|情况|挑战|机会)?/u.test(hook)
		&& !/(?:夺|抢|交|锁|撕|烧|抓|逃|挡|拆|毁|公开|驱逐|受伤|死亡|背叛|决裂|承认|签|押|封|逐|血|证据|身份|权力|财产|契约|旧约|婚约|王位|资格|罪名)/u.test(hook)
	) {
		throw new Error(`${label} names only an abstract continuation task`);
	}
	if (!SHORT_HOOK_ACTION_PATTERN.test(hook) && !SHORT_HOOK_STATE_TURN_PATTERN.test(hook)) {
		throw new Error(`${label} does not establish a concrete action, consequence, relationship, desire, or meaning turn`);
	}
}

const SHORT_CHAPTER_OUTLINE_FIELDS = [
	"发生什么",
	"人物选择",
	"对手反制与策略改变",
	"本章情绪变化",
	"本章信息变化",
	"场景推进动作",
	"代价与结果",
	"章末 Hook",
	"下一章原因",
	"下一章首次兑现",
] as const;

function parseShortOutlineFieldLine(line: string): { field: string; value: string } | undefined {
	for (const field of SHORT_CHAPTER_OUTLINE_FIELDS) {
		const escaped = field.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
		const match = new RegExp(`^[\\t ]*[-*][\\t ]*(?:\\*\\*)?${escaped}(?:\\*\\*)?[\\t ]*[：:][\\t ]*(?:\\*\\*)?[\\t ]*(.*)$`, "u").exec(line);
		if (match) return { field, value: match[1]?.trim() ?? "" };
	}
	return undefined;
}

function shortOutlineField(content: string, field: string): string {
	const lines = content.split(/\r?\n/u);
	const startIndex = lines.findIndex((line) => parseShortOutlineFieldLine(line)?.field === field);
	if (startIndex < 0) throw new Error(`short_chapter_outline is missing required field: ${field}`);

	const marker = parseShortOutlineFieldLine(lines[startIndex]);
	const continuation: string[] = [];
	for (let index = startIndex + 1; index < lines.length; index += 1) {
		if (parseShortOutlineFieldLine(lines[index])) break;
		continuation.push(lines[index]);
	}
	const value = [marker?.value ?? "", continuation.join("\n").trim()].filter(Boolean).join("\n").trim();
	if (!value) throw new Error(`short_chapter_outline is missing required field: ${field}`);
	return value;
}

function validateShortChapterOutline(content: string): void {
	const minimumLengths = new Map<string, number>([
		["发生什么", 16],
		["人物选择", 16],
		["对手反制与策略改变", 24],
		["本章情绪变化", 24],
		["本章信息变化", 18],
		["场景推进动作", 24],
		["代价与结果", 18],
		["章末 Hook", 20],
		["下一章原因", 16],
		["下一章首次兑现", 18],
	]);
	const fields = new Map<string, string>();
	for (const [field, minimumLength] of minimumLengths) {
		const value = shortOutlineField(content, field);
		const isFinalMarker = (field === "下一章原因" || field === "下一章首次兑现") && value.includes("全篇结束，无下一章");
		if (!isFinalMarker && significantTextLength(value) < minimumLength) throw new Error(`short_chapter_outline field is too abstract: ${field}`);
		if (SHORT_MECHANISM_LANGUAGE.test(value) || /继续调查|面对新挑战|后续揭晓|留下悬念|略$/u.test(value)) {
			throw new Error(`short_chapter_outline field contains mechanism or placeholder language: ${field}`);
		}
		fields.set(field, value);
	}
	const nextReason = fields.get("下一章原因") ?? "";
	const nextPayoff = fields.get("下一章首次兑现") ?? "";
	const isFinal = nextReason.includes("全篇结束，无下一章") || nextPayoff.includes("全篇结束，无下一章");
	if (isFinal && !(nextReason.includes("全篇结束，无下一章") && nextPayoff.includes("全篇结束，无下一章"))) {
		throw new Error("final short chapter outline must mark both next-chapter fields as 全篇结束，无下一章");
	}
	if (!isFinal) {
		const hook = fields.get("章末 Hook") ?? "";
		if (/^(?:收到|接到|听见|看见|发现|有人到来|有人敲门|突然昏倒|发生事故)/u.test(hook) && !/已经|当场|失去|暴露|决裂|公开|背叛|无法|不能|必须|改变|推翻|夺走|驱逐|死亡|受伤/u.test(hook)) {
			throw new Error("short_chapter_outline Hook is only an information entrance, not an irreversible result");
		}
		if (!/已经|当场|失去|暴露|决裂|公开|背叛|无法撤回|不能挽回|推翻|夺走|驱逐|死亡|受伤|毁掉|撕毁|交出|承认/u.test(hook)) {
			throw new Error("short_chapter_outline Hook does not state an irreversible chapter result");
		}
		if (
			!/必须|不得不|无法回避|迫使|逼得|如何|能否|否则|选择|为什么|究竟|是否/u.test(hook)
			&& !SHORT_HOOK_STATE_TURN_PATTERN.test(hook)
		) {
			throw new Error("short_chapter_outline Hook does not create a concrete reader-facing continuation");
		}
		// A message, invitation, warning, or other information carrier is not
		// inherently vague. The checks above already require an irreversible
		// result, a concrete next problem, story-level stakes, and overlap with
		// the chapter result; do not reject a valid Hook just because it uses an
		// information carrier such as a phone message or invitation.
		if ((hook.match(/[，；。]/gu) ?? []).length < 2) throw new Error("short_chapter_outline Hook must connect payoff, consequence, and a reader-facing continuation");
		assertConcreteShortHook(
			hook,
			`${fields.get("发生什么")}\n${fields.get("人物选择")}\n${fields.get("本章信息变化")}\n${fields.get("代价与结果")}`,
			"short_chapter_outline Hook",
		);
		const nextPayoffConcreteTerms = shortReceiptQueryTerms(nextPayoff).filter((term) => !SHORT_HOOK_ABSTRACT_TERMS.has(term));
		if (new Set(nextPayoffConcreteTerms).size < 4) {
			throw new Error("short_chapter_outline next payoff must name a concrete opening scene, response, or consequence");
		}
		assertGroundedOverlap(`${fields.get("本章信息变化")}\n${fields.get("代价与结果")}`, hook, "short_chapter_outline Hook", 2);
		assertGroundedOverlap(hook, nextReason, "short_chapter_outline next reason", 2);
		assertGroundedOverlap(nextReason, nextPayoff, "short_chapter_outline next payoff", 2);
	}
	for (const field of ["发生什么", "人物选择", "对手反制与策略改变", "场景推进动作", "代价与结果"]) {
		if (((fields.get(field) ?? "").match(/[，；。]/gu) ?? []).length < 1) throw new Error(`short_chapter_outline field lacks a concrete action-to-result chain: ${field}`);
	}
	assertGroundedOverlap(fields.get("发生什么") ?? "", fields.get("人物选择") ?? "", "short_chapter_outline event-to-choice chain");
	assertGroundedOverlap(`${fields.get("发生什么")}\n${fields.get("人物选择")}`, fields.get("对手反制与策略改变") ?? "", "short_chapter_outline choice-to-counteraction chain");
	assertGroundedOverlap(fields.get("对手反制与策略改变") ?? "", fields.get("代价与结果") ?? "", "short_chapter_outline counteraction-to-result chain");
	const comparableValues = [...fields.values()].filter((value) => !value.includes("全篇结束，无下一章"));
	const uniqueValues = new Set(comparableValues.map((value) => value.replace(/[\s\p{P}\p{S}]/gu, "")));
	if (uniqueValues.size !== comparableValues.length) throw new Error("short_chapter_outline repeats one statement across multiple fields");
}

const SHORT_FULL_OUTLINE_NODE_FIELD_ALIASES = new Map<string, string[]>([
	["事件前状态", ["事件前状态"]],
	["事件", ["事件"]],
	["双方目标", ["双方目标"]],
	["人物行动与回应或变化", ["人物行动与回应或变化", "人物行动与反制", "人物选择或变化", "人物行动与变化", "人物选择"]],
	["情绪与认知变化", ["情绪与认知变化"]],
	["代价与结果", ["代价与结果", "结果与变化", "结果"]],
	["下一步影响", ["下一步影响", "下一步压力", "后续影响", "后续压力"]],
]);

function parseShortFullOutlineNodeFields(body: string): Map<string, string> {
	const fields = new Map<string, string>();
	for (const [canonicalField, aliases] of SHORT_FULL_OUTLINE_NODE_FIELD_ALIASES) {
		const escapedAliases = aliases.map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
		const match = new RegExp(`^-[\\t ]*(?:\\*\\*)?(?:${escapedAliases})(?:\\*\\*)?[：:][\\t ]*([^\\r\\n]+)$`, "mu").exec(body);
		if (match?.[1]?.trim()) fields.set(canonicalField, match[1].trim());
	}
	return fields;
}

function validateShortFullOutline(content: string): void {
	const issues: string[] = [];
	const addIssue = (message: string): void => {
		if (!issues.includes(message)) issues.push(message);
	};
	for (const heading of [
		"## 一、故事导语",
		"## 二、一句话故事",
		"## 三、人物关系",
		"## 四、主线大纲",
		"## 五、核心剧情节点",
		"## 六、结局兑现",
		"### 起",
		"### 承",
		"### 转",
		"### 合",
	]) {
		if (!content.includes(heading)) addIssue(`short_full_outline is missing required heading: ${heading}`);
	}
	if (SHORT_MECHANISM_LANGUAGE.test(content)) addIssue("short_full_outline contains mechanism language instead of story events");
	const sectionPatterns: Array<{ label: string; pattern: RegExp; minimum: number }> = [
		{ label: "故事导语", pattern: /^## 一、故事导语\s*\n([\s\S]*?)(?=^## 二、一句话故事)/mu, minimum: 35 },
		{ label: "一句话故事", pattern: /^## 二、一句话故事\s*\n([\s\S]*?)(?=^## 三、人物关系)/mu, minimum: 22 },
		{ label: "人物关系", pattern: /^## 三、人物关系\s*\n([\s\S]*?)(?=^## 四、主线大纲)/mu, minimum: 18 },
		{ label: "结局兑现", pattern: /^## 六、结局兑现\s*\n([\s\S]*?)\s*$/mu, minimum: 16 },
	];
	for (const section of sectionPatterns) {
		const body = section.pattern.exec(content)?.[1]?.trim() ?? "";
		if (significantTextLength(body) < section.minimum) addIssue(`short_full_outline section is empty or too abstract: ${section.label}`);
	}
	const mainlineSections = ["起", "承", "转", "合"].map((label) => {
		const match = new RegExp(`^### ${label}\\s*\\n([\\s\\S]*?)(?=^### |^## 五、核心剧情节点)`, "mu").exec(content);
		const body = match?.[1]?.trim() ?? "";
		if (significantTextLength(body) < 45) addIssue(`short_full_outline mainline section is empty or too abstract: ${label}`);
		if ((body.match(/[，；。]/gu) ?? []).length < 2 || !SHORT_RECEIPT_QUERY_CONSEQUENCE.test(body)) {
			addIssue(`short_full_outline mainline section lacks a causal transition or consequence: ${label}`);
		}
		return { label, body };
	});
	for (let left = 0; left < mainlineSections.length; left += 1) {
		for (let right = left + 1; right < mainlineSections.length; right += 1) {
			const leftBody = mainlineSections[left]?.body ?? "";
			const rightBody = mainlineSections[right]?.body ?? "";
			if (Math.max(retainedNgramShare(leftBody, rightBody), retainedNgramShare(rightBody, leftBody)) > 0.72) {
				addIssue("short_full_outline repeats one event chain across multiple mainline sections");
			}
		}
	}
	const nodeMatches = [...content.matchAll(/^### 节点[^\n]*\n([\s\S]*?)(?=^### 节点|^## 六、结局兑现|(?![\s\S]))/gmu)];
	if (nodeMatches.length < 3) addIssue("short_full_outline requires at least three concrete core plot nodes");
	const nodeFields: Array<Map<string, string>> = [];
	const nodeBodies: string[] = [];
	const requiredNodeFields = ["事件", "人物行动与回应或变化", "代价与结果", "下一步影响"];
	const nodeMinimumLengths = new Map([
		["事件前状态", 14], ["事件", 16], ["双方目标", 18], ["人物行动与回应或变化", 22],
		["情绪与认知变化", 16], ["代价与结果", 16], ["下一步影响", 16],
	]);
	for (const [nodeIndex, nodeMatch] of nodeMatches.entries()) {
		const body = nodeMatch[1] ?? "";
		const fields = parseShortFullOutlineNodeFields(body);
		for (const field of requiredNodeFields) {
			const value = fields.get(field);
			if (!value) {
				addIssue(`short_full_outline node ${nodeIndex + 1} requires non-empty field: ${field}`);
				continue;
			}
			try {
				fields.set(field, auditText(value, `short_full_outline node ${nodeIndex + 1}.${field}`, nodeMinimumLengths.get(field) ?? 12));
			} catch (error) {
				addIssue(error instanceof Error ? error.message : String(error));
				fields.set(field, value);
			}
		}
		for (const field of ["事件前状态", "双方目标", "情绪与认知变化"]) {
			const value = fields.get(field);
			if (!value) continue;
			try {
				fields.set(field, auditText(value, `short_full_outline node ${nodeIndex + 1}.${field}`, nodeMinimumLengths.get(field) ?? 12));
			} catch (error) {
				addIssue(error instanceof Error ? error.message : String(error));
			}
		}
		try {
			if (fields.has("事件") && fields.has("人物行动与回应或变化")) {
				assertGroundedOverlap(
					`${fields.get("事件")}\n${fields.get("双方目标") ?? ""}`,
					fields.get("人物行动与回应或变化") ?? "",
					`short_full_outline node ${nodeIndex + 1} event-to-action chain`,
				);
			}
		} catch (error) {
			addIssue(error instanceof Error ? error.message : String(error));
		}
		try {
			if (fields.has("事件") && fields.has("人物行动与回应或变化") && fields.has("代价与结果") && fields.has("下一步影响")) {
				assertGroundedOverlap(
					`${fields.get("事件")}\n${fields.get("人物行动与回应或变化")}`,
					`${fields.get("代价与结果")}\n${fields.get("下一步影响")}`,
					`short_full_outline node ${nodeIndex + 1} action-to-result chain`,
					1,
				);
			}
		} catch (error) {
			addIssue(error instanceof Error ? error.message : String(error));
		}
		nodeFields.push(fields);
		nodeBodies.push(body);
	}
	for (let left = 0; left < nodeBodies.length; left += 1) {
		for (let right = left + 1; right < nodeBodies.length; right += 1) {
			const leftBody = nodeBodies[left] ?? "";
			const rightBody = nodeBodies[right] ?? "";
			if (Math.max(retainedNgramShare(leftBody, rightBody), retainedNgramShare(rightBody, leftBody)) > 0.7) {
				addIssue("short_full_outline repeats one event chain across multiple core nodes");
			}
		}
	}
	for (let index = 0; index < nodeFields.length - 1; index += 1) {
		const current = nodeFields[index];
		const next = nodeFields[index + 1];
		try {
		if (current && next && ["人物行动与回应或变化", "代价与结果", "下一步影响"].every((field) => current.has(field)) && ["事件前状态", "事件"].every((field) => next.has(field))) {
				assertGroundedOverlap(
					`${current.get("人物行动与回应或变化")}\n${current.get("代价与结果")}\n${current.get("下一步影响")}`,
					`${next.get("事件前状态")}\n${next.get("事件")}`,
					`short_full_outline node ${index + 1}-to-${index + 2} causal handoff`,
					1,
				);
			}
		} catch (error) {
			addIssue(error instanceof Error ? error.message : String(error));
		}
	}
	if (issues.length > 0) {
		throw new Error(issues.length === 1
			? issues[0]
			: `short_full_outline validation failed with ${issues.length} issues:\n${issues.map((issue) => `- ${issue}`).join("\n")}`);
	}
}

function assertShortFullOutlineBoundToCurrentStory(content: string, premiseContent: string, storyLead: string): void {
	const normalizedLead = storyLead.trim();
	if (!normalizedLead || !content.includes(normalizedLead)) throw new Error("short_full_outline must preserve the confirmed story lead exactly");
	const selectedPremiseText = selectedShortPremiseCreativeText(premiseContent);
	const premiseTerms = shortReceiptQueryTerms(selectedPremiseText)
		.filter((term) => !SHORT_STORY_ANCHOR_STOP_TERMS.has(term));
	const leadTerms = shortReceiptQueryTerms(normalizedLead)
		.filter((term) => !SHORT_STORY_ANCHOR_STOP_TERMS.has(term));
	const premiseTermSet = new Set(premiseTerms);
	const sharedCoreTerms = [...new Set(leadTerms.filter((term) => premiseTermSet.has(term)))];
	const uniqueStoryTerms = [...new Set([...premiseTerms, ...leadTerms])];
	if (sharedCoreTerms.length < 2 || uniqueStoryTerms.length < 6) {
		throw new Error("confirmed short premise and story lead lack enough shared concrete story anchors");
	}
	const mainlineSections = [...content.matchAll(/^### (?:起|承|转|合)\s*\n([\s\S]*?)(?=^### |^## 五、核心剧情节点)/gmu)];
	const nodeSections = [...content.matchAll(/^### 节点[^\n]*\n([\s\S]*?)(?=^### 节点|^## 六、结局兑现|(?![\s\S]))/gmu)];
	if (mainlineSections.length !== 4 || nodeSections.length < 3) {
		throw new Error("short_full_outline does not contain enough causal sections to bind to the selected story");
	}
	for (const [index, section] of mainlineSections.entries()) {
		const body = section[1] ?? "";
		const matches = uniqueStoryTerms.filter((term) => body.includes(term));
		const coreMatches = sharedCoreTerms.filter((term) => body.includes(term));
		if (new Set(matches).size < 2 || new Set(coreMatches).size < 1) {
			throw new Error(`short_full_outline mainline section ${index + 1} is detached from the confirmed story direction`);
		}
	}

	const mainlineBodies = mainlineSections.map((match) => match[1] ?? "");
	let reachableMainlineIndices: Set<number> | null = null;
	for (const [nodeIndex, nodeMatch] of nodeSections.entries()) {
		const body = nodeMatch[1] ?? "";
		const fields = parseShortFullOutlineNodeFields(body);
		const field = (name: string): string => fields.get(name) ?? "";
		const setupAndEvent = `${field("事件前状态")}\n${field("事件")}`;
		const goalsAndActions = `${field("双方目标")}\n${field("人物行动与回应或变化")}`;
		const consequenceAndHandoff = `${field("代价与结果")}\n${field("下一步影响")}`;
		const candidateIndices = mainlineBodies.flatMap((mainline, mainlineIndex) => {
			const bindings = [
				shortNodeBindingCoverage(setupAndEvent, mainline),
				shortNodeBindingCoverage(goalsAndActions, mainline),
				shortNodeBindingCoverage(consequenceAndHandoff, mainline),
			];
			if (bindings.some((binding) => binding.ratio < 0.12 || binding.overlap < 2)) return [];
			return [mainlineIndex];
		});
		if (candidateIndices.length === 0) {
			throw new Error(`short_full_outline node ${nodeIndex + 1} fields do not share one causal mainline segment`);
		}
		const reachableCandidates = new Set(candidateIndices.filter((candidateIndex) =>
			reachableMainlineIndices === null || [...reachableMainlineIndices].some((previousIndex) => previousIndex <= candidateIndex)
		));
		if (reachableCandidates.size === 0) {
			throw new Error("short_full_outline core nodes map backward across the mainline sequence");
		}
		reachableMainlineIndices = reachableCandidates;
	}
}

let shortCaseCorpusPromise: Promise<Array<{ name: string; normalized: string }>> | null = null;

function comparableStoryText(value: string): string {
	return value.replace(/[\s\p{P}\p{S}]/gu, "");
}

async function shortCaseCorpus(): Promise<Array<{ name: string; normalized: string }>> {
	shortCaseCorpusPromise ??= (async () => {
		const entries = await readdir(SHORT_CASES_ROOT, { withFileTypes: true });
		return Promise.all(entries
			.filter((entry) => entry.isFile() && /^SHORT-\d+\.md$/u.test(entry.name))
			.map(async (entry) => ({
				name: entry.name,
				normalized: comparableStoryText(await readFile(resolve(SHORT_CASES_ROOT, entry.name), "utf8")),
			})));
	})();
	return shortCaseCorpusPromise;
}

async function assertNoLongCasePhraseCopy(content: string, artifactLabel: string): Promise<void> {
	const normalized = comparableStoryText(content);
	const phraseLength = 28;
	if (normalized.length < phraseLength) return;
	const phrases = new Set<string>();
	for (let index = 0; index <= normalized.length - phraseLength; index += 1) phrases.add(normalized.slice(index, index + phraseLength));
	for (const source of await shortCaseCorpus()) {
		for (let index = 0; index <= source.normalized.length - phraseLength; index += 1) {
			const phrase = source.normalized.slice(index, index + phraseLength);
			if (phrases.has(phrase)) throw new Error(`${artifactLabel} copies a long phrase from learned case ${source.name}: ${phrase}`);
		}
	}
}

function validateShortArtifact(artifactType: ArtifactType, content: string): void {
	if (isShortPlanningV2(content) && (artifactType === "short_full_outline" || artifactType === "short_chapter_outline")) {
		validateShortPlanningContent(content, artifactType === "short_full_outline" ? "full-outline" : "chapter-outline");
		return;
	}
	switch (artifactType) {
		case "short_premise_contract":
			validateShortPremiseContract(content);
			return;
		case "short_full_outline":
			validateShortFullOutline(content);
			return;
		case "short_chapter_outline":
			validateShortChapterOutline(content);
			return;
		case "short_story_lead":
			return;
		case "short_chapter_draft":
			if (SHORT_MECHANISM_LANGUAGE.test(content)) throw new Error("short_chapter_draft contains planning mechanism language");
			return;
		default:
			throw new Error(`artifact_type=${artifactType} is not a short-form artifact`);
	}
}

function sha256Text(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

function parseEvidenceRange(value: string): { start: number; end: number } {
	const match = /^L(\d+)-L(\d+)$/u.exec(value);
	if (!match) throw new Error(`invalid evidence receipt range: ${value}`);
	return { start: Number(match[1]), end: Number(match[2]) };
}

function requireStringArray(value: unknown, field: string): string[] {
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
		throw new Error(`${field} must contain non-empty strings`);
	}
	return value as string[];
}

function sameStringArray(left: string[], right: string[]): boolean {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameStringSet(left: string[], right: string[]): boolean {
	return left.length === right.length && left.every((value) => right.includes(value));
}

function shortReceiptQueryTerms(value: string): string[] {
	const terms: string[] = [];
	for (const token of value.split(/[\s，,。；;：:、/|（）()\[\]【】]+/u).filter(Boolean)) {
		for (const part of SHORT_RECEIPT_QUERY_SEGMENTER.segment(token)) {
			const term = part.segment.trim();
			if (part.isWordLike && term.length >= 2 && !SHORT_RECEIPT_QUERY_STOP_WORDS.has(term)) terms.push(term);
		}
	}
	return [...new Set(terms)];
}

function shortReceiptCausalClauseTerms(query: string, pattern: RegExp): string[] {
	const clauses = query.split(/[，,。；;！!？?]/u).map((clause) => clause.trim()).filter(Boolean);
	const terms = new Set<string>();
	for (const clause of clauses.filter((candidate) => pattern.test(candidate))) {
		for (const term of shortReceiptQueryTerms(clause)) {
			if (!SHORT_RECEIPT_CAUSAL_OPERATOR_TERMS.has(term)) terms.add(term);
		}
		const stripped = clause
			.replace(/(?:但是|反而|拒绝|阻止|反制|反击|对抗|威胁|隐瞒|否认|争夺|不肯|不让|试图|封锁|阻力|限制|期限|误解|拉扯|犹豫|内在选择|环境压力|环境限制|关系拉扯|困境|压力|迟疑|两难|无法|不确定|受限|卡住|僵局|导致|造成|迫使|因此|代价|失去|暴露|公开|交出|改变|转为|不得不|必须|无法撤回|再也|决定|结果)/gu, " ")
			.replace(/(?:当前|本章|下一章|一章|人物|主角|女主|男主|对手|对方|她|他|他们|双方|这个|那个|一个|并|被|的|了|在|后|前)/gu, " ");
		for (const span of stripped.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
			for (let index = 0; index <= span.length - 2; index += 1) terms.add(span.slice(index, index + 2));
		}
	}
	return [...terms];
}

function assertShortReceiptCausalAtomsGrounded(query: string, source: string, label: string, allowNonOpponent = false): void {
	const oppositionTerms = shortReceiptCausalClauseTerms(query, SHORT_RECEIPT_QUERY_OPPOSITION);
	const resistanceTerms = oppositionTerms.length === 0 && allowNonOpponent
		? shortReceiptCausalClauseTerms(query, SHORT_RECEIPT_QUERY_RESISTANCE)
		: [];
	const consequenceTerms = shortReceiptCausalClauseTerms(query, SHORT_RECEIPT_QUERY_CONSEQUENCE);
	const resistanceOrOppositionTerms = oppositionTerms.length > 0 ? oppositionTerms : resistanceTerms;
	if (resistanceOrOppositionTerms.length === 0 || consequenceTerms.length === 0) {
		throw new Error(`${label} must include story-specific resistance or opposition and consequence atoms`);
	}
	const normalizedSource = source.toLowerCase();
	const oppositionMatches = resistanceOrOppositionTerms.filter((term) => normalizedSource.includes(term.toLowerCase()));
	const consequenceMatches = consequenceTerms.filter((term) => normalizedSource.includes(term.toLowerCase()));
	if (oppositionMatches.length < Math.min(2, resistanceOrOppositionTerms.length) || consequenceMatches.length < Math.min(2, consequenceTerms.length)) {
		throw new Error(`${label} resistance or opposition and consequence must both derive from the bound story input`);
	}
}

function assertShortReceiptQueryMatchesEvidence(
	receipt: ShortEvidenceReceipt,
	canonicalItems: Map<string, CanonicalShortEvidenceItem>,
	evidenceTexts: Map<string, string>,
): void {
	// v2 retrieval tokenizes the normalized positive query. Its intent has
	// already been independently reconstructed and hash-validated at parse time.
	const queryTerms = shortReceiptQueryTerms(receipt.retrieval_intent?.positive_query ?? receipt.query);
	const allowNonOpponent = receipt.stage === "full-outline";
	const hasResistance = SHORT_RECEIPT_QUERY_OPPOSITION.test(receipt.query)
		|| (allowNonOpponent && SHORT_RECEIPT_QUERY_RESISTANCE.test(receipt.query));
	if (receipt.schema_version !== "short-evidence-receipt-v2" && (queryTerms.length < 5 || !hasResistance || !SHORT_RECEIPT_QUERY_CONSEQUENCE.test(receipt.query))) {
		throw new Error(`evidence receipt ${receipt.receipt_id} query does not state a grounded resistance-or-opposition-and-consequence chain`);
	}
	const requiredTerms = receipt.query_coverage.required_terms;
	if (new Set(requiredTerms).size !== requiredTerms.length || !sameStringArray(requiredTerms, queryTerms)) {
		throw new Error(`evidence receipt ${receipt.receipt_id} query_coverage does not cover every non-generic query term`);
	}
	const searchableByEvidence = receipt.evidence.map((item) => {
		const canonical = canonicalItems.get(item.evidence_id);
		const evidenceText = evidenceTexts.get(item.evidence_id);
		if (!canonical || evidenceText === undefined) throw new Error(`evidence receipt ${receipt.receipt_id} cannot verify query coverage`);
		return [
			canonical.analysis_type,
			canonical.analysis_unit,
			canonical.title_path,
			canonical.chapter_or_scene,
			...canonical.tags,
			...canonical.signals,
			evidenceText,
		].join("\n").toLowerCase();
	});
	const actualMatchedTerms = requiredTerms.filter((term) =>
		searchableByEvidence.some((searchable) => searchable.includes(term.toLowerCase())),
	);
	if (!sameStringSet(receipt.query_coverage.matched_terms, actualMatchedTerms)) {
		throw new Error(`evidence receipt ${receipt.receipt_id} query_coverage does not match its canonical evidence`);
	}
	if (receipt.schema_version !== "short-evidence-receipt-v2" && (actualMatchedTerms.length < 2 || actualMatchedTerms.length / requiredTerms.length < 0.2)) {
		throw new Error(`evidence receipt ${receipt.receipt_id} does not contain enough query-relevant evidence`);
	}
}

async function assertShortReceiptQueryGroundedInStory(receipt: ShortEvidenceReceipt, projectDirectory: string): Promise<void> {
	const preferredRoles = receipt.stage === "prose"
		? ["current_chapter_outline"]
		: receipt.stage === "full-outline"
			? ["premise", "story_lead"]
		: receipt.inputs.some((input) => input.role === "current_chapter_outline")
			? ["current_chapter_outline"]
			: ["full_outline"];
	const inputs = preferredRoles.map((role) => receipt.inputs.find((item) => item.role === role)).filter((item) => item !== undefined);
	if (inputs.length === 0) throw new Error(`evidence receipt ${receipt.receipt_id} has no story input for query grounding`);
	const sources: string[] = [];
	for (const input of inputs) {
		const inputPath = resolve(projectDirectory, input.path);
		assertWithin(projectDirectory, inputPath);
		sources.push(await readFile(inputPath, "utf8"));
	}
	const source = sources.join("\n").toLowerCase();
	const terms = shortReceiptQueryTerms(receipt.query);
	const matched = terms.filter((term) => source.includes(term.toLowerCase()));
	if (matched.length < 3 || matched.length / terms.length < 0.25) {
		throw new Error(`evidence receipt ${receipt.receipt_id} query is not grounded in its bound ${inputs.map((input) => input.role).join("+")} causality`);
	}
	if (receipt.schema_version !== "short-evidence-receipt-v2") assertShortReceiptCausalAtomsGrounded(receipt.query, source, `evidence receipt ${receipt.receipt_id} query`, receipt.stage === "full-outline");
}

function normalizedResourcePath(path: string): string {
	return path.replaceAll("\\", "/").replace(/^\.\//u, "");
}

async function loadCanonicalShortEvidenceIndex(projectDirectory: string, stage: ShortEvidenceReceipt["stage"]): Promise<{
	path: string;
	sha256: string;
	items: Map<string, CanonicalShortEvidenceItem>;
	learningRelease: unknown;
}> {
	const active = await loadCurrentEvidenceIndex(resolve(EXTENSION_WORKSPACE_ROOT, "novel-domains/short-form/learning"));
	const access = await loadShortEvidenceAccess({ workspaceRoot: EXTENSION_WORKSPACE_ROOT, projectDirectory, indexVersion: active.manifest?.version });
	const indexPath = active.evidencePath;
	assertWithin(EXTENSION_WORKSPACE_ROOT, indexPath);
	const content = await readFile(indexPath, "utf8");
	const items = new Map<string, CanonicalShortEvidenceItem>();
	for (const [lineIndex, line] of content.split(/\r?\n/u).entries()) {
		if (!line.trim()) continue;
		const parsed = JSON.parse(line) as Record<string, unknown>;
		if (!access.allows(parsed, stage)) continue;
		const evidenceId = parsed["证据ID"];
		const workId = parsed["作品编号"];
		const filePath = parsed["文件位置"];
		const range = parsed["证据位置"];
		const analysisType = parsed["分析类型"];
		const analysisUnit = parsed["分析单元"];
		const titlePath = parsed["标题路径"];
		const chapterOrScene = parsed["章节或场景"];
		const pairRole = parsed["配对角色"];
		const pairScope = parsed["配对范围"];
		if (
			typeof evidenceId !== "string"
			|| typeof workId !== "string"
			|| typeof filePath !== "string"
			|| typeof range !== "string"
			|| typeof analysisType !== "string"
			|| typeof analysisUnit !== "string"
			|| typeof titlePath !== "string"
			|| (chapterOrScene !== null && chapterOrScene !== undefined && typeof chapterOrScene !== "string")
			|| (pairRole !== undefined && pairRole !== "hook" && pairRole !== "payoff")
			|| (pairScope !== undefined && pairScope !== "chapter" && pairScope !== "scene")
		) {
			throw new Error(`invalid canonical short evidence index record at line ${lineIndex + 1}`);
		}
		if (items.has(evidenceId)) throw new Error(`duplicate canonical short evidence ID: ${evidenceId}`);
		items.set(evidenceId, {
			evidence_id: evidenceId,
			work_id: workId,
			file_path: normalizedResourcePath(filePath),
			range,
			analysis_type: analysisType,
			analysis_unit: analysisUnit,
			title_path: titlePath,
			chapter_or_scene: typeof chapterOrScene === "string" ? chapterOrScene : "",
			tags: requireStringArray(parsed["检索标签"], `canonical evidence ${evidenceId}.检索标签`),
			problems: requireStringArray(parsed["适用问题"], `canonical evidence ${evidenceId}.适用问题`),
			signals: requireStringArray(parsed["内容信号"], `canonical evidence ${evidenceId}.内容信号`),
			...(typeof parsed["配对键"] === "string" ? { pair_key: parsed["配对键"] } : {}),
			...(pairRole === "hook" || pairRole === "payoff" ? { pair_role: pairRole } : {}),
			...(pairScope === "chapter" || pairScope === "scene" ? { pair_scope: pairScope } : {}),
		});
	}
	return { path: indexPath, sha256: sha256Text(content), items, learningRelease: access.binding };
}

function assertReceiptEvidenceMatchesCanonical(
	item: ShortEvidenceReceiptItem,
	canonical: CanonicalShortEvidenceItem | undefined,
): CanonicalShortEvidenceItem {
	if (!canonical) throw new Error(`evidence ${item.evidence_id} is not present in the canonical short evidence index`);
	if (
		item.work_id !== canonical.work_id
		|| normalizedResourcePath(item.file_path) !== canonical.file_path
		|| item.range !== canonical.range
		|| !sameStringArray(item.problems, canonical.problems)
		|| !sameStringArray(item.signals, canonical.signals)
		|| item.pair_key !== canonical.pair_key
		|| item.pair_role !== canonical.pair_role
		|| item.pair_scope !== canonical.pair_scope
	) {
		throw new Error(`evidence ${item.evidence_id} metadata does not match the canonical short evidence index`);
	}
	return canonical;
}

function auditText(value: unknown, field: string, minimumLength = 6): string {
	const text = nonEmptyText(value, field);
	if (significantTextLength(text) < minimumLength) throw new Error(`${field} is too abstract`);
	if (SHORT_MECHANISM_LANGUAGE.test(text) || /^(?:加强|强化|推进|制造|完成|优化)(?:冲突|情绪|爽点|节奏|关系|钩子)/u.test(text)) {
		throw new Error(`${field} uses mechanism language instead of a concrete story fact`);
	}
	return text;
}

function auditQuote(content: string, value: unknown, field: string): string {
	const quote = auditText(value, field, 8);
	if (!content.includes(quote)) throw new Error(`${field} must quote the current prose exactly`);
	return quote;
}

function firstCopiedEvidencePhrase(content: string, evidenceText: string): string | null {
	const normalizedContent = content.replace(/[\s\p{P}\p{S}]/gu, "");
	const normalizedEvidence = evidenceText.replace(/[\s\p{P}\p{S}]/gu, "");
	const phraseLength = 24;
	if (normalizedContent.length < phraseLength || normalizedEvidence.length < phraseLength) return null;
	for (let index = 0; index <= normalizedEvidence.length - phraseLength; index += 1) {
		const phrase = normalizedEvidence.slice(index, index + phraseLength);
		if (normalizedContent.includes(phrase)) return phrase;
	}
	return null;
}

function characterNgrams(value: string, width: number): Set<string> {
	const normalized = comparableStoryText(value);
	const grams = new Set<string>();
	for (let index = 0; index <= normalized.length - width; index += 1) grams.add(normalized.slice(index, index + width));
	return grams;
}

function retainedNgramShare(source: string, target: string, width = 6): number {
	const sourceGrams = characterNgrams(source, width);
	if (sourceGrams.size === 0) return 0;
	const targetGrams = characterNgrams(target, width);
	let retained = 0;
	for (const gram of sourceGrams) if (targetGrams.has(gram)) retained += 1;
	return retained / sourceGrams.size;
}

function shortEvidenceApplicationSkeleton(
	functionUsed: string,
	evidence: ShortEvidenceReceiptItem,
	carrier: string,
	evidenceRelationQuote: string,
	proseEffectQuote: string,
): string {
	let skeleton = functionUsed;
	for (const detail of [
		evidenceRelationQuote,
		proseEffectQuote,
		carrier,
		...evidence.problems,
		...evidence.signals,
	].sort((left, right) => right.length - left.length)) {
		if (detail) skeleton = skeleton.replaceAll(detail, "具体内容");
	}
	return skeleton
		.replace(/[“"][^”"]{4,}[”"]/gu, "具体内容")
		.replace(/\d+/gu, "数量")
		.replace(/具体内容(?:具体内容)+/gu, "具体内容")
		.replace(/[\s\p{P}\p{S}]/gu, "");
}

function assertNoNearDuplicateSentencePadding(sentences: string[], label: string): void {
	for (let left = 0; left < sentences.length; left += 1) {
		for (let right = left + 1; right < sentences.length; right += 1) {
			const leftSentence = sentences[left] ?? "";
			const rightSentence = sentences[right] ?? "";
			if (
				leftSentence.length >= 30
				&& rightSentence.length >= 30
				&& Math.max(
					retainedNgramShare(leftSentence, rightSentence),
					retainedNgramShare(rightSentence, leftSentence),
				) > 0.82
			) {
				throw new Error(`${label} contains near-duplicate sentence padding`);
			}
		}
	}
}

const SHORT_EMOTION_COUNTERPART_RESPONSE = /(?:说|问|拒绝|拒收|护住|抢|挡|盯|沉默|后退|退开|笑|发怒|伸手|抬头|回应|推回|夺走|拦住|喝止|承认|否认)/u;
const SHORT_EMOTION_CHANGED_CHOICE = /(?:决定|选择|不再|转而|改为|拒绝|主动|反手|留下|离开|交出|承认|公开|追问|质问|逼问|要求|念出|念给|写下|撕毁|夺回|闯入|扣住|收回|交换|揭穿|对质|锁住|救出)/u;
const SHORT_EMOTION_CAUSAL_BRIDGE = /(?:因此|所以|于是|这才|这让|使她|使他|让她|让他|令她|令他|逼得|迫使|反而|却让|羞怒|恐惧|愤怒|清醒|认知)/u;
const SHORT_SCENE_STRONG_ACTION = /(?:夺|抢|扣|封|挡|撞|推|撕|烧|交|锁|闯|追|抓|拍|压|拆|拼|逼|扑|摔|掀|绕|隔|抛|砸|劈|踹|扯|拔|塞|卡住|卡进|护住|按住|切断)/u;
const SHORT_SCENE_CHANGED_RESULT = /(?:因此|于是|随即|当场|再也|只能|无法|不能|迫使|导致|使得|让|被|隔开|隔在|挡住|封住|锁住|震起|裂开|塌陷|散开|落进|落入|露出|多出|失去|暴露|改变|停住|退路断掉)/u;
const SHORT_SCENE_CONFLICT_CHANNEL_CHANGE = /(?:夺走|抢走|推回|隔开|隔在|挡住|封住|锁住|震开|掀向|吹向|落进|落入|裂开|塌陷|散开|移到|逼退|逼入|卡住|截断|切断|退路断掉|无法|不能|只能|再也|迫使|失去|暴露|多出一道裂口)/u;

function orderedExactQuoteFragments(quote: string, fragments: string[], label: string): number[] {
	const positions: number[] = [];
	let minimumPosition = 0;
	for (const [index, fragment] of fragments.entries()) {
		const position = quote.indexOf(fragment, minimumPosition);
		if (position === -1) throw new Error(`${label}[${index}] must be a contiguous exact fragment of its quote in causal order`);
		positions.push(position);
		minimumPosition = position + fragment.length;
	}
	return positions;
}

async function validateShortProseQualityAudit(args: {
	audit: ShortProseQualityAudit | undefined;
	content: string;
	evidence: ShortEvidenceReceiptItem[];
	evidenceTexts: Map<string, string>;
	preDraftEvidenceIds: Set<string>;
	postDraftEvidenceIds: Set<string>;
	isFinal: boolean;
	currentOutline: string;
	nextOutline?: string;
}): Promise<void> {
	if (!args.audit || typeof args.audit !== "object") throw new Error("short prose requires a grounded shortProseQualityAudit");
	const fingerprint = args.audit.causalFingerprint;
	if (!fingerprint || typeof fingerprint !== "object") throw new Error("shortProseQualityAudit.causalFingerprint is required");
	const fingerprintEntries = [
		{ label: "startingState", value: auditText(fingerprint.startingState, "shortProseQualityAudit.causalFingerprint.startingState"), outline: ["发生什么", "本章情绪变化"] },
		{ label: "trigger", value: auditText(fingerprint.trigger, "shortProseQualityAudit.causalFingerprint.trigger"), outline: ["发生什么", "本章信息变化"] },
		{ label: "protagonistChoice", value: auditText(fingerprint.protagonistChoice, "shortProseQualityAudit.causalFingerprint.protagonistChoice"), outline: ["人物选择"] },
		{ label: "opponentCounteraction", value: auditText(fingerprint.opponentCounteraction, "shortProseQualityAudit.causalFingerprint.opponentCounteraction"), outline: ["对手反制与策略改变"] },
		{ label: "tacticChange", value: auditText(fingerprint.tacticChange, "shortProseQualityAudit.causalFingerprint.tacticChange"), outline: ["对手反制与策略改变", "场景推进动作"] },
		{ label: "realCost", value: auditText(fingerprint.realCost, "shortProseQualityAudit.causalFingerprint.realCost"), outline: ["代价与结果"] },
		{ label: "irreversibleResult", value: auditText(fingerprint.irreversibleResult, "shortProseQualityAudit.causalFingerprint.irreversibleResult"), outline: ["代价与结果", "章末 Hook"] },
	];
	const fingerprintValues = fingerprintEntries.map((entry) => entry.value);
	if (new Set(fingerprintValues).size !== fingerprintValues.length) throw new Error("short prose causal fingerprint repeats the same event");
	const fingerprintPositions: number[] = [];
	for (const [index, entry] of fingerprintEntries.entries()) {
		const value = entry.value;
		if (!args.content.includes(value)) throw new Error(`short prose causal fingerprint[${index}] must quote the current prose exactly`);
		if (args.content.indexOf(value) !== args.content.lastIndexOf(value)) {
			throw new Error(`short prose causal fingerprint[${index}] must identify one unique prose event`);
		}
		fingerprintPositions.push(args.content.indexOf(value));
		const roleOutline = entry.outline.map((field) => shortOutlineField(args.currentOutline, field)).join("\n");
		assertGroundedOverlap(value, roleOutline, `short prose causal fingerprint.${entry.label} role binding`, 2);
	}
	if (fingerprintPositions.some((position, index) => index > 0 && position <= (fingerprintPositions[index - 1] ?? -1))) {
		throw new Error("short prose causal fingerprint must follow the prose event order");
	}
	if ((fingerprintPositions[0] ?? args.content.length) / Math.max(1, args.content.length) > 0.2) {
		throw new Error("short prose causal fingerprint startingState must occur in the opening fifth");
	}
	if ((fingerprintPositions.at(-1) ?? 0) / Math.max(1, args.content.length) < 0.75) {
		throw new Error("short prose causal fingerprint irreversibleResult must occur in the ending quarter");
	}
	const fingerprintGrams = characterNgrams(fingerprintValues.join("\n"), 4);
	for (const [evidenceId, evidenceText] of args.evidenceTexts) {
		const evidenceGrams = characterNgrams(evidenceText, 4);
		let overlap = 0;
		for (const gram of fingerprintGrams) if (evidenceGrams.has(gram)) overlap += 1;
		const denominator = Math.min(fingerprintGrams.size, evidenceGrams.size);
		if (overlap >= 20 && denominator > 0 && overlap / denominator > 0.58) {
			throw new Error(`short prose causal fingerprint is too similar to learning evidence ${evidenceId}`);
		}
	}
	for (const source of await shortCaseCorpus()) {
		const copied = firstCopiedEvidencePhrase(fingerprintValues.join("\n"), source.normalized);
		if (copied) throw new Error(`short prose causal fingerprint copies a learned case sequence from ${source.name}: ${copied}`);
	}

	const proseLength = significantTextLength(args.content);
	const requiredConflictBeats = Math.max(2, Math.min(6, Math.ceil(proseLength / 900)));
	const requiredEmotionBeats = Math.max(3, Math.min(8, Math.ceil(proseLength / 700)));
	const requiredSceneMotionBeats = Math.max(3, Math.min(8, Math.ceil(proseLength / 700)));
	if (!Array.isArray(args.audit.conflictBeats) || args.audit.conflictBeats.length < requiredConflictBeats) {
		throw new Error(`short prose requires at least ${requiredConflictBeats} grounded conflict beats at this chapter length`);
	}
	if (!Array.isArray(args.audit.emotionBeats) || args.audit.emotionBeats.length < requiredEmotionBeats) {
		throw new Error(`short prose requires at least ${requiredEmotionBeats} grounded emotion beats at this chapter length`);
	}
	if (!Array.isArray(args.audit.sceneMotionBeats) || args.audit.sceneMotionBeats.length < requiredSceneMotionBeats) {
		throw new Error(`short prose requires at least ${requiredSceneMotionBeats} grounded scene-motion beats at this chapter length`);
	}
	const quotes = new Set<string>();
	const conflictQuotePositions: number[] = [];
	const emotionQuotePositions: number[] = [];
	const sceneQuotePositions: number[] = [];
	for (const [index, beat] of args.audit.conflictBeats.entries()) {
		const quote = auditQuote(args.content, beat?.quote, `shortProseQualityAudit.conflictBeats[${index}].quote`);
		if (significantTextLength(quote) < 24 || (quote.match(/[，；。]/gu) ?? []).length < 2) {
			throw new Error(`shortProseQualityAudit.conflictBeats[${index}].quote is not a complete action-counteraction-result beat`);
		}
		if (!/(?:却|但|反而|拒|拦|夺|逼|压|抢|挡|撞|封|追|抓|推|撕|扣|不肯|不让|试图)/u.test(quote)) {
			throw new Error(`shortProseQualityAudit.conflictBeats[${index}].quote lacks an observable counteraction`);
		}
		if (!/(?:退|落|断|裂|开|关|锁|夺|抢|拍进|暴露|失去|迫使|挡住|震得|撞回|封住)/u.test(quote)) {
			throw new Error(`shortProseQualityAudit.conflictBeats[${index}].quote lacks two-sided action and a changed result`);
		}
		if (quotes.has(quote)) throw new Error(`short prose reuses one passage across quality-beat categories: ${quote}`);
		quotes.add(quote);
		conflictQuotePositions.push(args.content.indexOf(quote) / Math.max(1, args.content.length));
		const protagonistGoal = auditText(beat?.protagonistGoal, `shortProseQualityAudit.conflictBeats[${index}].protagonistGoal`);
		const opponentGoalAndAction = auditText(beat?.opponentGoalAndAction, `shortProseQualityAudit.conflictBeats[${index}].opponentGoalAndAction`);
		const changedResult = auditText(beat?.changedResult, `shortProseQualityAudit.conflictBeats[${index}].changedResult`);
		assertGroundedOverlap(quote, `${protagonistGoal}\n${opponentGoalAndAction}\n${changedResult}`, `shortProseQualityAudit.conflictBeats[${index}]`, 2);
	}
	for (const [index, beat] of args.audit.emotionBeats.entries()) {
		const quote = auditQuote(args.content, beat?.quote, `shortProseQualityAudit.emotionBeats[${index}].quote`);
		if (significantTextLength(quote) < 24 || (quote.match(/[，；。]/gu) ?? []).length < 2) {
			throw new Error(`shortProseQualityAudit.emotionBeats[${index}].quote is not a complete emotion-leak-response-choice beat`);
		}
		if (!/(?:抖|颤|藏|沉默|怒|羞|怕|痛|哭|笑|眼|呼吸|声音|低声|咬|僵|冷|热|酸|手|肩|背|喉|避|躲)/u.test(quote)) {
			throw new Error(`shortProseQualityAudit.emotionBeats[${index}].quote lacks observable emotional leakage or concealment`);
		}
		if (quotes.has(quote)) throw new Error(`short prose reuses one passage across quality-beat categories: ${quote}`);
		quotes.add(quote);
		emotionQuotePositions.push(args.content.indexOf(quote) / Math.max(1, args.content.length));
		const hiddenEmotion = auditText(beat?.hiddenEmotion, `shortProseQualityAudit.emotionBeats[${index}].hiddenEmotion`);
		const counterpartResponse = auditText(beat?.counterpartResponse, `shortProseQualityAudit.emotionBeats[${index}].counterpartResponse`);
		const changedChoice = auditText(beat?.changedChoice, `shortProseQualityAudit.emotionBeats[${index}].changedChoice`);
		const emotionFragmentPositions = orderedExactQuoteFragments(
			quote,
			[hiddenEmotion, counterpartResponse, changedChoice],
			`shortProseQualityAudit.emotionBeats[${index}]`,
		);
		if (
			/(?:没有|无人|未曾|并未|不曾).{0,8}(?:回应|反应|阻拦|行动)/u.test(counterpartResponse)
			|| !SHORT_EMOTION_COUNTERPART_RESPONSE.test(counterpartResponse)
		) {
			throw new Error(`shortProseQualityAudit.emotionBeats[${index}].counterpartResponse does not identify the other person's observable response`);
		}
		if (!SHORT_EMOTION_CHANGED_CHOICE.test(changedChoice)) {
			throw new Error(`shortProseQualityAudit.emotionBeats[${index}].changedChoice must identify the focal character's new deliberate choice`);
		}
		const responseEnd = (emotionFragmentPositions[1] ?? 0) + counterpartResponse.length;
		const choicePosition = emotionFragmentPositions[2] ?? responseEnd;
		const responseToChoiceBridge = quote.slice(responseEnd, Math.min(quote.length, choicePosition + 6));
		if (!SHORT_EMOTION_CAUSAL_BRIDGE.test(responseToChoiceBridge)) {
			throw new Error(`shortProseQualityAudit.emotionBeats[${index}] lacks a causal bridge from counterpart response to the focal choice`);
		}
	}
	for (const [index, beat] of args.audit.sceneMotionBeats.entries()) {
		const quote = auditQuote(args.content, beat?.quote, `shortProseQualityAudit.sceneMotionBeats[${index}].quote`);
		if (significantTextLength(quote) < 24 || (quote.match(/[，；。]/gu) ?? []).length < 2) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].quote is not a complete action-environment-response beat`);
		}
		if (!SHORT_SCENE_STRONG_ACTION.test(quote)) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].quote lacks a consequential physical action`);
		}
		if (!/(?:风|雨|灰|门|窗|桌|地|火|纸|残页|斗篷|木椅|出口|他|守屋人|见证人|长老|族长|对手).{0,18}(?:起|落|开|关|锁|退|挡|震|隔|盯|扑|抢|吹|裂|动|停|散|塌)/u.test(quote)) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].quote lacks an environment or counterpart response`);
		}
		if (!SHORT_SCENE_CHANGED_RESULT.test(quote)) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].quote does not complete an action-response-result chain`);
		}
		if (quotes.has(quote)) throw new Error(`short prose reuses one passage across quality-beat categories: ${quote}`);
		quotes.add(quote);
		sceneQuotePositions.push(args.content.indexOf(quote) / Math.max(1, args.content.length));
		const physicalAction = auditText(beat?.physicalAction, `shortProseQualityAudit.sceneMotionBeats[${index}].physicalAction`);
		const environmentOrCounterpartResponse = auditText(beat?.environmentOrCounterpartResponse, `shortProseQualityAudit.sceneMotionBeats[${index}].environmentOrCounterpartResponse`);
		orderedExactQuoteFragments(
			quote,
			[physicalAction, environmentOrCounterpartResponse],
			`shortProseQualityAudit.sceneMotionBeats[${index}]`,
		);
		if (!SHORT_SCENE_STRONG_ACTION.test(physicalAction)) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].physicalAction names only locomotion or gesture padding`);
		}
		if (
			/(?:没有|无人|未曾|并未|不曾).{0,10}(?:回应|反应|改变|结果)/u.test(environmentOrCounterpartResponse)
			|| !SHORT_SCENE_CHANGED_RESULT.test(environmentOrCounterpartResponse)
			|| !SHORT_SCENE_CONFLICT_CHANNEL_CHANGE.test(environmentOrCounterpartResponse)
		) {
			throw new Error(`shortProseQualityAudit.sceneMotionBeats[${index}].environmentOrCounterpartResponse does not change position, possession, available action, or a conflict channel`);
		}
	}
	if (quotes.size < 6) throw new Error("short prose quality audit must cite at least six distinct passages");
	const quotePositions = [...quotes].map((quote) => args.content.indexOf(quote) / Math.max(1, args.content.length));
	const occupiedThirds = new Set(quotePositions.map((position) => Math.min(2, Math.floor(position * 3))));
	if (occupiedThirds.size < 3) throw new Error("short prose quality beats must be distributed across the beginning, middle, and ending");
	const orderedCoveragePositions = [0, ...quotePositions.sort((left, right) => left - right), 1];
	for (let index = 1; index < orderedCoveragePositions.length; index += 1) {
		if ((orderedCoveragePositions[index] ?? 1) - (orderedCoveragePositions[index - 1] ?? 0) > 0.32) {
			throw new Error("short prose leaves too large a passage without a grounded conflict, emotion, or scene-motion change");
		}
	}
	for (const [label, positions] of [["conflict", conflictQuotePositions], ["emotion", emotionQuotePositions], ["scene motion", sceneQuotePositions]] as const) {
		if (Math.max(...positions) - Math.min(...positions) < 0.28) throw new Error(`short prose ${label} beats are clustered too narrowly`);
	}

	const lightweightEvidenceMode = args.postDraftEvidenceIds.size === 0;
	if (!Array.isArray(args.audit.evidenceApplications) || args.audit.evidenceApplications.length < (lightweightEvidenceMode ? 4 : 6)) {
		throw new Error(`short prose must apply at least ${lightweightEvidenceMode ? 4 : 6} retrieved evidence units`);
	}
	const evidenceById = new Map(args.evidence.map((item) => [item.evidence_id, item]));
	const applicationIds = new Set<string>();
	const applicationWorks = new Set<string>();
	const applicationCarriers = new Set<string>();
	const appliedProblems = new Set<string>();
	const applicationSkeletons: string[] = [];
	for (const [index, application] of args.audit.evidenceApplications.entries()) {
		const evidenceId = nonEmptyText(application?.evidenceId, `shortProseQualityAudit.evidenceApplications[${index}].evidenceId`);
		if (applicationIds.has(evidenceId)) throw new Error(`short prose repeats evidence application: ${evidenceId}`);
		const evidence = evidenceById.get(evidenceId);
		if (!evidence) throw new Error(`short prose applies evidence that was not retrieved: ${evidenceId}`);
		applicationIds.add(evidenceId);
		applicationWorks.add(evidence.work_id);
		for (const problem of evidence.problems) appliedProblems.add(problem);
		const functionUsed = auditText(application?.functionUsed, `shortProseQualityAudit.evidenceApplications[${index}].functionUsed`, 8);
		if (![...evidence.problems, ...evidence.signals].some((label) => functionUsed.includes(label))) {
			throw new Error(`short prose evidence application ${evidenceId} does not name the retrieved problem or signal it applies`);
		}
		const carrier = auditText(application?.originalCarrier, `shortProseQualityAudit.evidenceApplications[${index}].originalCarrier`, 4);
		if (!args.content.includes(carrier)) throw new Error(`short prose original carrier is absent from prose: ${carrier}`);
		if (applicationCarriers.has(carrier)) throw new Error(`short prose repeats the same evidence carrier: ${carrier}`);
		applicationCarriers.add(carrier);
		if (![...quotes].some((quote) => quote.includes(carrier))) {
			throw new Error(`short prose evidence carrier is not part of a grounded conflict, emotion, or scene-motion passage: ${carrier}`);
		}
		const namedSignals = evidence.signals.filter((signal) => functionUsed.includes(signal));
		if (evidence.signals.length < 2 || namedSignals.length < 2) {
			throw new Error(`short prose evidence application ${evidenceId} must name at least two retrieved state/action/response/result signals`);
		}
		if (!functionUsed.includes(carrier)) {
			throw new Error(`short prose evidence application ${evidenceId} must explicitly bind its function to the exact prose carrier`);
		}
		if (/(?:校准第\d+次|用于校准|参考了|借鉴了|应用了|优化了|加强了)/u.test(functionUsed)
			|| !/(?:改为|变成|使|让|迫使|导致|因此|从.+到|落到|承载|换成|对应)/u.test(functionUsed)) {
			throw new Error(`short prose evidence application ${evidenceId} uses generic calibration language instead of a concrete transfer`);
		}
		const evidenceText = args.evidenceTexts.get(evidenceId) ?? "";
		const evidenceRelationQuote = auditText(
			application?.evidenceRelationQuote,
			`shortProseQualityAudit.evidenceApplications[${index}].evidenceRelationQuote`,
			12,
		);
		if (!evidenceText.includes(evidenceRelationQuote)) {
			throw new Error(`short prose evidence application ${evidenceId} relation quote is absent from its evidence`);
		}
		const proseEffectQuote = auditQuote(
			args.content,
			application?.proseEffectQuote,
			`shortProseQualityAudit.evidenceApplications[${index}].proseEffectQuote`,
		);
		if (!proseEffectQuote.includes(carrier) || !quotes.has(proseEffectQuote)) {
			throw new Error(`short prose evidence application ${evidenceId} prose effect must be a grounded beat containing its carrier`);
		}
		if (!functionUsed.includes(evidenceRelationQuote) || !functionUsed.includes(proseEffectQuote)) {
			throw new Error(`short prose evidence application ${evidenceId} must directly compare the source relation with the changed prose passage`);
		}
		assertGroundedOverlap(evidenceRelationQuote, functionUsed, `short prose evidence application ${evidenceId} source relation`, 2);
		assertGroundedOverlap(proseEffectQuote, functionUsed, `short prose evidence application ${evidenceId} prose effect`, 2);
		const applicationSkeleton = shortEvidenceApplicationSkeleton(functionUsed, evidence, carrier, evidenceRelationQuote, proseEffectQuote);
		if (significantTextLength(applicationSkeleton) < 18) {
			throw new Error(`short prose evidence application ${evidenceId} contains no distinct transfer reasoning after its quotations are removed`);
		}
		applicationSkeletons.push(applicationSkeleton);
		if (!Array.isArray(application?.discardedCaseElements) || application.discardedCaseElements.length < 2) {
			throw new Error(`shortProseQualityAudit.evidenceApplications[${index}] must name at least two discarded case elements`);
		}
		for (const [discardedIndex, element] of application.discardedCaseElements.entries()) {
			const discarded = auditText(element, `shortProseQualityAudit.evidenceApplications[${index}].discardedCaseElements[${discardedIndex}]`, 8);
			if (!args.evidenceTexts.get(evidenceId)?.includes(discarded)) {
				throw new Error(`declared discarded case element is absent from evidence ${evidenceId}: ${discarded}`);
			}
			if (args.content.includes(discarded)) throw new Error(`short prose retained a declared discarded case element: ${discarded}`);
		}
	}
	for (let left = 0; left < applicationSkeletons.length; left += 1) {
		for (let right = left + 1; right < applicationSkeletons.length; right += 1) {
			const leftGrams = characterNgrams(applicationSkeletons[left] ?? "", 4);
			const rightGrams = characterNgrams(applicationSkeletons[right] ?? "", 4);
			let sharedGramCount = 0;
			for (const gram of leftGrams) if (rightGrams.has(gram)) sharedGramCount += 1;
			if (
				sharedGramCount >= 12
				&&
				Math.max(
					retainedNgramShare(applicationSkeletons[left] ?? "", applicationSkeletons[right] ?? "", 4),
					retainedNgramShare(applicationSkeletons[right] ?? "", applicationSkeletons[left] ?? "", 4),
				) > 0.78
			) {
				throw new Error("short prose evidence applications repeat one transfer template");
			}
		}
	}
	if (applicationWorks.size < (lightweightEvidenceMode ? 3 : 4)) throw new Error(`short prose evidence applications must span at least ${lightweightEvidenceMode ? 3 : 4} works`);
	const appliedPreDraftCount = [...applicationIds].filter((evidenceId) => args.preDraftEvidenceIds.has(evidenceId)).length;
	const appliedPostDraftCount = [...applicationIds].filter((evidenceId) => args.postDraftEvidenceIds.has(evidenceId)).length;
	if (appliedPreDraftCount < (lightweightEvidenceMode ? 3 : 4) || (!lightweightEvidenceMode && appliedPostDraftCount < 2)) {
		throw new Error(lightweightEvidenceMode
			? "short prose evidence applications must include at least three pre_draft units"
			: "short prose evidence applications must include at least four pre_draft and two post_draft units");
	}
	for (const problem of ["人物语言机械", "场景组织松散", "单章或单场情绪平淡", "单章或单场冲突停滞"]) {
		if (!appliedProblems.has(problem)) throw new Error(`short prose evidence applications do not cover: ${problem}`);
	}
	if (!args.isFinal && !appliedProblems.has("章末没有吸引力")) {
		throw new Error("non-final short prose evidence applications must cover chapter-end Hook");
	}

	if (!args.isFinal) {
		const hook = args.audit.hook;
		if (!hook || typeof hook !== "object") throw new Error("non-final short prose requires a grounded Hook audit");
		const resultQuote = auditQuote(args.content, hook.resultQuote, "shortProseQualityAudit.hook.resultQuote");
		const ending = args.content.slice(-Math.max(240, Math.floor(args.content.length * 0.2), resultQuote.length + 80));
		if (!ending.includes(resultQuote)) throw new Error("short prose Hook result quote must come from the chapter ending");
		if (!/(?:已经|当场|再也|失去|暴露|公开|夺走|交出|撕毁|承认|死亡|受伤|无法撤回|不能挽回)/u.test(resultQuote)
			|| (!/(?:必须|不得不|否则|迫使|逼得|能否|如何|选择|为什么|究竟|是否)/u.test(resultQuote)
				&& !SHORT_HOOK_STATE_TURN_PATTERN.test(resultQuote))) {
			throw new Error("short prose Hook ending must contain an irreversible result and concrete forward tension");
		}
		const irreversibleChange = auditText(hook.irreversibleChange, "shortProseQualityAudit.hook.irreversibleChange", 10);
		const nextChapterQuestion = auditText(hook.nextChapterQuestion, "shortProseQualityAudit.hook.nextChapterQuestion", 10);
		const nextChapterFirstPayoff = auditText(hook.nextChapterFirstPayoff, "shortProseQualityAudit.hook.nextChapterFirstPayoff", 10);
		if (!SHORT_HOOK_ACTION_PATTERN.test(nextChapterQuestion) && !SHORT_HOOK_STATE_TURN_PATTERN.test(nextChapterQuestion)) {
			throw new Error("short prose Hook next question does not name a concrete action, consequence, relationship, desire, or meaning turn");
		}
		const currentHook = shortOutlineField(args.currentOutline, "章末 Hook");
		const nextReason = shortOutlineField(args.currentOutline, "下一章原因");
		const plannedPayoff = shortOutlineField(args.currentOutline, "下一章首次兑现");
		assertConcreteShortHook(resultQuote, `${currentHook}\n${nextReason}\n${plannedPayoff}`, "short prose Hook ending");
		assertGroundedOverlap(`${resultQuote}\n${currentHook}`, irreversibleChange, "short prose Hook irreversible change", 2);
		assertGroundedOverlap(`${currentHook}\n${nextReason}`, nextChapterQuestion, "short prose Hook next question", 2);
		const nextOutlineGrounding = args.nextOutline
			? `${shortOutlineField(args.nextOutline, "发生什么")}\n${shortOutlineField(args.nextOutline, "人物选择")}`
			: "";
		assertGroundedOverlap(`${plannedPayoff}\n${nextOutlineGrounding}`, nextChapterFirstPayoff, "short prose Hook first payoff", 2);
	}

	for (const [evidenceId, evidenceText] of args.evidenceTexts) {
		const copied = firstCopiedEvidencePhrase(args.content, evidenceText);
		if (copied) throw new Error(`short prose copies a long phrase from learning evidence ${evidenceId}: ${copied}`);
	}
}

function parseShortEvidenceReceipt(value: unknown, path: string): ShortEvidenceReceipt {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`invalid evidence receipt: ${path}`);
	const receipt = value as Record<string, unknown>;
	if (receipt.schema_version !== "short-evidence-receipt-v1" && receipt.schema_version !== "short-evidence-receipt-v2") {
		throw new Error(`invalid evidence receipt schema: ${path}`);
	}
	const schemaVersion = receipt.schema_version;
	const learningStatus = receipt.learning_status;
	if (schemaVersion === "short-evidence-receipt-v2") {
		if (receipt.stage !== "prose") throw new Error(`${path}.v2 is only valid for prose`);
		if (receipt.policy_version !== "short-prose-learning-v2") throw new Error(`${path}.policy_version is invalid`);
		if (learningStatus !== "selected" && learningStatus !== "noRelevantEvidence" && learningStatus !== "continue-without-learning") {
			throw new Error(`${path}.learning_status is invalid`);
		}
	}
	if (typeof receipt.receipt_id !== "string" || !/^[0-9a-f-]{36}$/u.test(receipt.receipt_id)) throw new Error(`invalid evidence receipt ID: ${path}`);
	if (typeof receipt.project_id !== "string" || !receipt.project_id) throw new Error(`invalid evidence receipt project: ${path}`);
	if (receipt.stage !== "prose" && receipt.stage !== "chapter-outline" && receipt.stage !== "full-outline") throw new Error(`invalid evidence receipt stage: ${path}`);
	if (
		!Number.isInteger(receipt.chapter)
		|| (receipt.stage === "full-outline" ? Number(receipt.chapter) !== 0 : Number(receipt.chapter) < 1)
	) {
		throw new Error(`invalid evidence receipt chapter: ${path}`);
	}
	if (receipt.version !== null && (!Number.isInteger(receipt.version) || Number(receipt.version) < 1)) throw new Error(`invalid evidence receipt version: ${path}`);
	if (receipt.phase !== "pre_draft" && receipt.phase !== "post_draft") throw new Error(`invalid evidence receipt phase: ${path}`);
	if (typeof receipt.is_final !== "boolean") throw new Error(`invalid evidence receipt final marker: ${path}`);
	if (receipt.status !== "ready" && receipt.status !== "consumed") throw new Error(`invalid evidence receipt status: ${path}`);
	if (typeof receipt.created_at !== "string") throw new Error(`invalid evidence receipt timestamp: ${path}`);
	if (typeof receipt.selection_key !== "string" || !receipt.selection_key.trim()) throw new Error(`${path}.selection_key is invalid`);
	if (
		typeof receipt.query !== "string"
		|| significantTextLength(receipt.query) < 12
		|| shortReceiptQueryTerms(receipt.query).length < (schemaVersion === "short-evidence-receipt-v2" ? 3 : 5)
		|| (schemaVersion !== "short-evidence-receipt-v2" && ((!SHORT_RECEIPT_QUERY_OPPOSITION.test(receipt.query) && !(receipt.stage === "full-outline" && SHORT_RECEIPT_QUERY_RESISTANCE.test(receipt.query)))
		|| !SHORT_RECEIPT_QUERY_CONSEQUENCE.test(receipt.query)))
	) {
		throw new Error(receipt.stage === "full-outline"
			? `${path}.query must contain a concrete resistance-or-opposition-and-consequence chain`
			: `${path}.query must contain a concrete opposition-and-consequence chain`);
	}
	if (typeof receipt.query_coverage !== "object" || receipt.query_coverage === null || Array.isArray(receipt.query_coverage)) {
		throw new Error(`${path}.query_coverage is invalid`);
	}
	const rawQueryCoverage = receipt.query_coverage as Record<string, unknown>;
	const requiredTerms = requireStringArray(rawQueryCoverage.required_terms, `${path}.query_coverage.required_terms`);
	const matchedTerms = requireStringArray(rawQueryCoverage.matched_terms, `${path}.query_coverage.matched_terms`);
	const missingTerms = Array.isArray(rawQueryCoverage.missing_terms)
		? requireStringArray(rawQueryCoverage.missing_terms, `${path}.query_coverage.missing_terms`)
		: [];
	const coverageRatio = rawQueryCoverage.coverage_ratio;
	const permitsEmptyLearning = schemaVersion === "short-evidence-receipt-v2" && learningStatus !== "selected";
	if (
		requiredTerms.length < (schemaVersion === "short-evidence-receipt-v2" ? 3 : 5)
		|| (schemaVersion !== "short-evidence-receipt-v2" && matchedTerms.length < 2)
		|| typeof coverageRatio !== "number"
		|| !Number.isFinite(coverageRatio)
		|| (schemaVersion !== "short-evidence-receipt-v2" && coverageRatio < 0.2)
		|| coverageRatio < 0
		|| coverageRatio > 1
	) {
		throw new Error(`${path}.query_coverage does not prove a relevant evidence query`);
	}
	if (matchedTerms.some((term) => !requiredTerms.includes(term)) || missingTerms.some((term) => !requiredTerms.includes(term))) {
		throw new Error(`${path}.query_coverage terms are inconsistent`);
	}
	const expectedMissingTerms = requiredTerms.filter((term) => !matchedTerms.includes(term));
	if (!sameStringArray(missingTerms, expectedMissingTerms) || Math.abs(coverageRatio - matchedTerms.length / requiredTerms.length) > 1e-9) {
		throw new Error(`${path}.query_coverage ratio is inconsistent`);
	}
	const problems = requireStringArray(receipt.problems, `${path}.problems`);
	const signals = requireStringArray(receipt.signals, `${path}.signals`);
	if (!Array.isArray(receipt.inputs) || receipt.inputs.length === 0) throw new Error(`${path}.inputs must not be empty`);
	const inputs = receipt.inputs.map((input, index) => {
		if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error(`${path}.inputs[${index}] is invalid`);
		const item = input as Record<string, unknown>;
		if (typeof item.role !== "string" || typeof item.path !== "string" || typeof item.sha256 !== "string") throw new Error(`${path}.inputs[${index}] is invalid`);
		return { role: item.role, path: item.path, sha256: item.sha256 };
	});
	if (typeof receipt.evidence_index !== "object" || receipt.evidence_index === null || Array.isArray(receipt.evidence_index)) {
		throw new Error(`${path}.evidence_index is invalid`);
	}
	const evidenceIndex = receipt.evidence_index as Record<string, unknown>;
	if (typeof evidenceIndex.path !== "string" || typeof evidenceIndex.sha256 !== "string") throw new Error(`${path}.evidence_index is invalid`);
	if (!Array.isArray(receipt.evidence) || (!permitsEmptyLearning && receipt.evidence.length === 0)) {
		throw new Error(`${path}.evidence must not be empty unless v2 records an explicit no-learning outcome`);
	}
	if (permitsEmptyLearning && receipt.evidence.length !== 0) throw new Error(`${path}.no-learning receipt must not contain evidence`);
	const evidence = receipt.evidence.map((entry, index) => {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error(`${path}.evidence[${index}] is invalid`);
		const item = entry as Record<string, unknown>;
		for (const field of ["evidence_id", "work_id", "file_path", "range", "content_sha256"] as const) {
			if (typeof item[field] !== "string" || !item[field]) throw new Error(`${path}.evidence[${index}].${field} is invalid`);
		}
		const pairRole = item.pair_role;
		const pairScope = item.pair_scope;
		if (pairRole !== undefined && pairRole !== "hook" && pairRole !== "payoff") throw new Error(`${path}.evidence[${index}].pair_role is invalid`);
		if (pairScope !== undefined && pairScope !== "chapter" && pairScope !== "scene") throw new Error(`${path}.evidence[${index}].pair_scope is invalid`);
		const parsedItem: ShortEvidenceReceiptItem = {
			evidence_id: item.evidence_id as string,
			work_id: item.work_id as string,
			file_path: item.file_path as string,
			range: item.range as string,
			content_sha256: item.content_sha256 as string,
			problems: requireStringArray(item.problems, `${path}.evidence[${index}].problems`),
			signals: requireStringArray(item.signals, `${path}.evidence[${index}].signals`),
			...(typeof item.pair_key === "string" ? { pair_key: item.pair_key } : {}),
			...(pairRole === "hook" || pairRole === "payoff" ? { pair_role: pairRole } : {}),
			...(pairScope === "chapter" || pairScope === "scene" ? { pair_scope: pairScope } : {}),
		};
		return parsedItem;
	});
	let consumedBy: ShortEvidenceReceipt["consumed_by"];
	if (receipt.consumed_by !== undefined) {
		if (typeof receipt.consumed_by !== "object" || receipt.consumed_by === null || Array.isArray(receipt.consumed_by)) throw new Error(`${path}.consumed_by is invalid`);
		const item = receipt.consumed_by as Record<string, unknown>;
		if (typeof item.target_relative_path !== "string" || typeof item.content_sha256 !== "string" || typeof item.consumed_at !== "string") throw new Error(`${path}.consumed_by is invalid`);
		consumedBy = {
			target_relative_path: item.target_relative_path,
			content_sha256: item.content_sha256,
			consumed_at: item.consumed_at,
		};
	}
	for (const field of ["draft_path", "draft_sha256", "prior_pre_receipt_id"] as const) {
		if (receipt[field] !== undefined && (typeof receipt[field] !== "string" || !receipt[field])) {
			throw new Error(`${path}.${field} is invalid`);
		}
	}
	let retrievalIntent: ShortEvidenceReceipt["retrieval_intent"];
	if (receipt.retrieval_intent !== undefined || receipt.retrieval_intent_sha256 !== undefined) {
		if (schemaVersion !== "short-evidence-receipt-v2" || typeof receipt.retrieval_intent_sha256 !== "string") throw new Error(`${path}: invalid retrieval intent`);
		retrievalIntent = parseExpressionIntent(receipt.retrieval_intent, receipt.retrieval_intent_sha256, receipt.query);
	}
	return {
		schema_version: schemaVersion,
		...(receipt.learning_release !== undefined ? { learning_release: receipt.learning_release } : {}),
		receipt_id: receipt.receipt_id,
		project_id: receipt.project_id,
		chapter: Number(receipt.chapter),
		version: receipt.version === null ? null : Number(receipt.version),
		stage: receipt.stage,
		phase: receipt.phase,
		is_final: receipt.is_final,
		status: receipt.status,
		...(schemaVersion === "short-evidence-receipt-v2" ? {
			policy_version: "short-prose-learning-v2" as const,
			learning_status: learningStatus as "selected" | "noRelevantEvidence" | "continue-without-learning",
		} : {}),
		created_at: receipt.created_at,
		selection_key: receipt.selection_key,
		query: receipt.query,
		...(retrievalIntent ? { retrieval_intent: retrievalIntent, retrieval_intent_sha256: receipt.retrieval_intent_sha256 as string } : {}),
		query_coverage: {
			required_terms: requiredTerms,
			matched_terms: matchedTerms,
			missing_terms: missingTerms,
			coverage_ratio: coverageRatio,
		},
		problems,
		signals,
		inputs,
		evidence_index: { path: evidenceIndex.path, sha256: evidenceIndex.sha256 },
		evidence,
		...(typeof receipt.draft_path === "string" ? { draft_path: receipt.draft_path } : {}),
		...(typeof receipt.draft_sha256 === "string" ? { draft_sha256: receipt.draft_sha256 } : {}),
		...(typeof receipt.prior_pre_receipt_id === "string" ? { prior_pre_receipt_id: receipt.prior_pre_receipt_id } : {}),
		...(consumedBy ? { consumed_by: consumedBy } : {}),
	};
}

async function previousConsumedShortEvidence(projectDirectory: string, chapter: number, stage: ShortEvidenceReceipt["stage"]): Promise<{
	evidenceIds: Set<string>;
	workIds: Set<string>;
}> {
	const evidenceIds = new Set<string>();
	const workIds = new Set<string>();
	if (chapter <= 1) return { evidenceIds, workIds };
	for (let historicalChapter = Math.max(1, chapter - 2); historicalChapter < chapter; historicalChapter += 1) {
		const directory = resolve(projectDirectory, "state", "evidence-receipts", `chapter-${numbered(historicalChapter)}`);
		assertWithin(projectDirectory, directory);
		if (!(await exists(directory))) {
			throw new Error(`short chapter ${chapter} cannot verify recent evidence rotation because chapter ${historicalChapter} has no receipt directory`);
		}
		const consumed: ShortEvidenceReceipt[] = [];
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
			const path = resolve(directory, entry.name);
			const receipt = parseShortEvidenceReceipt(JSON.parse(await readFile(path, "utf8")), path);
			if (receipt.stage === stage && receipt.status === "consumed" && receipt.chapter === historicalChapter) consumed.push(receipt);
		}
		if (consumed.length === 0) {
			throw new Error(`short chapter ${chapter} cannot verify recent evidence rotation because chapter ${historicalChapter} has no consumed ${stage} receipt`);
		}
		const maximumVersion = Math.max(...consumed.map((receipt) => receipt.version ?? 0));
		const latestVersion = consumed.filter((receipt) => (receipt.version ?? 0) === maximumVersion);
		let canonical: ShortEvidenceReceipt[];
		if (stage === "prose") {
			const posts = latestVersion
				.filter((receipt) => receipt.phase === "post_draft")
				.sort((left, right) => right.created_at.localeCompare(left.created_at) || right.receipt_id.localeCompare(left.receipt_id));
			const pair = posts.map((post) => {
				const pre = latestVersion.find((receipt) =>
					receipt.phase === "pre_draft"
					&& receipt.receipt_id === post.prior_pre_receipt_id
					&& receipt.consumed_by?.target_relative_path === post.consumed_by?.target_relative_path
					&& receipt.consumed_by?.content_sha256 === post.consumed_by?.content_sha256,
				);
				return pre && post.consumed_by ? [pre, post] : null;
			}).find((value): value is [ShortEvidenceReceipt, ShortEvidenceReceipt] => value !== null);
			if (pair) {
				canonical = pair;
			} else {
				const pre = latestVersion
					.filter((receipt) => receipt.phase === "pre_draft" && receipt.consumed_by)
					.sort((left, right) => right.created_at.localeCompare(left.created_at) || right.receipt_id.localeCompare(left.receipt_id))[0];
				if (!pre) throw new Error(`chapter ${historicalChapter} latest consumed prose version has no canonical pre_draft receipt`);
				canonical = [pre];
			}
		} else {
			const latest = latestVersion
				.filter((receipt) => receipt.phase === "pre_draft" && receipt.consumed_by)
				.sort((left, right) => right.created_at.localeCompare(left.created_at) || right.receipt_id.localeCompare(left.receipt_id))[0];
			if (!latest) throw new Error(`chapter ${historicalChapter} latest consumed ${stage} version is incomplete`);
			canonical = [latest];
		}
		for (const receipt of canonical) {
			for (const evidence of receipt.evidence) {
				evidenceIds.add(evidence.evidence_id);
				workIds.add(evidence.work_id);
			}
		}
	}
	return { evidenceIds, workIds };
}

async function validateShortDraftEvidenceReceipts(args: {
	projectDirectory: string;
	projectId: string;
	chapter: number;
	version?: number;
	targetRelativePath: string;
	normalizedContent: string;
	receiptIds: string[];
	qualityAudit?: ShortProseQualityAudit;
}): Promise<{ receipts: ValidatedShortEvidenceReceipt[]; idempotent: boolean }> {
	if ((args.receiptIds.length !== 1 && args.receiptIds.length !== 2) || new Set(args.receiptIds).size !== args.receiptIds.length) {
		throw new Error("short_chapter_draft requires one pre_draft receipt, or a pre_draft/post_draft pair when a repair pass is requested");
	}
	const generativeFirstDraftMode = args.receiptIds.length === 1;
	const expectedVersion = args.version ?? null;
	const contentSha256 = sha256Text(args.normalizedContent);
	const canonicalIndex = await loadCanonicalShortEvidenceIndex(args.projectDirectory, "prose");
	const receipts: ValidatedShortEvidenceReceipt[] = [];
	for (const receiptId of args.receiptIds) {
		if (!/^[0-9a-f-]{36}$/u.test(receiptId)) throw new Error(`invalid evidence receipt ID: ${receiptId}`);
		const path = resolve(args.projectDirectory, "state", "evidence-receipts", `chapter-${numbered(args.chapter)}`, `${receiptId}.json`);
		assertWithin(args.projectDirectory, path);
		if (!(await exists(path))) throw new Error(`evidence receipt does not exist: ${receiptId}`);
		const receipt = parseShortEvidenceReceipt(JSON.parse(await readFile(path, "utf8")), path);
		if (receipt.receipt_id !== receiptId || receipt.project_id !== args.projectId || receipt.chapter !== args.chapter || receipt.version !== expectedVersion) {
			throw new Error(`evidence receipt ${receiptId} is bound to a different project, chapter, or version`);
		}
		if (receipt.stage !== "prose") throw new Error(`evidence receipt ${receiptId} is not a prose receipt`);
		receipts.push({ path, receipt });
	}
	if (!receipts.some(({ receipt }) => receipt.phase === "pre_draft") || (!generativeFirstDraftMode && !receipts.some(({ receipt }) => receipt.phase === "post_draft"))) {
		throw new Error("short_chapter_draft evidence receipts must include a pre_draft receipt; post_draft is only required for a requested repair pass");
	}
	if (new Set(receipts.map(({ receipt }) => receipt.is_final)).size !== 1) throw new Error("evidence receipts disagree about final-chapter status");
	const idempotent = receipts.every(({ receipt }) =>
		receipt.status === "consumed"
		&& receipt.consumed_by?.target_relative_path === args.targetRelativePath
		&& receipt.consumed_by.content_sha256 === contentSha256,
	);
	if (!idempotent && receipts.some(({ receipt }) => receipt.status !== "ready")) throw new Error("evidence receipt has already been consumed by another draft");

	const aggregateEvidence: ShortEvidenceReceiptItem[] = [];
	const aggregateIds = new Set<string>();
	const evidenceTexts = new Map<string, string>();
	for (const { receipt } of receipts) {
		assertShortEvidenceRelease(receipt, canonicalIndex.learningRelease);
		if (
			normalizedResourcePath(receipt.evidence_index.path) !== normalizedResourcePath(relative(EXTENSION_WORKSPACE_ROOT, canonicalIndex.path))
			|| receipt.evidence_index.sha256 !== canonicalIndex.sha256
		) {
			throw new Error(`evidence index changed after receipt ${receipt.receipt_id} was created`);
		}
		for (const input of receipt.inputs) {
			const inputPath = resolve(args.projectDirectory, input.path);
			assertWithin(args.projectDirectory, inputPath);
			if (!(await exists(inputPath)) || sha256Text(await readFile(inputPath, "utf8")) !== input.sha256) {
				throw new Error(`upstream input ${input.role} changed after receipt ${receipt.receipt_id} was created`);
			}
		}
		for (const item of receipt.evidence) {
			if (aggregateIds.has(item.evidence_id)) throw new Error(`evidence ${item.evidence_id} is duplicated across prose passes`);
			aggregateIds.add(item.evidence_id);
			const canonical = assertReceiptEvidenceMatchesCanonical(item, canonicalIndex.items.get(item.evidence_id));
			const evidencePath = resolve(EXTENSION_WORKSPACE_ROOT, canonical.file_path);
			assertWithin(EXTENSION_WORKSPACE_ROOT, evidencePath);
			const lines = (await readFile(evidencePath, "utf8")).replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
			if (lines.at(-1) === "") lines.pop();
			const range = parseEvidenceRange(item.range);
			if (range.start < 1 || range.start > range.end || range.end > lines.length) throw new Error(`evidence ${item.evidence_id} range is stale`);
			const evidenceText = lines.slice(range.start - 1, range.end).join("\n");
			if (sha256Text(evidenceText) !== item.content_sha256) throw new Error(`evidence ${item.evidence_id} content changed`);
			evidenceTexts.set(item.evidence_id, evidenceText);
			aggregateEvidence.push(item);
		}
	}
	for (const { receipt } of receipts) {
		assertShortReceiptQueryMatchesEvidence(receipt, canonicalIndex.items, evidenceTexts);
		await assertShortReceiptQueryGroundedInStory(receipt, args.projectDirectory);
	}
	const preDraft = receipts.find(({ receipt }) => receipt.phase === "pre_draft")?.receipt;
	const postDraft = receipts.find(({ receipt }) => receipt.phase === "post_draft")?.receipt;
	if (!preDraft) throw new Error("short prose evidence must contain a pre_draft receipt");
	const usesV2Policy = receipts.every(({ receipt }) => receipt.schema_version === "short-evidence-receipt-v2");
	if (!usesV2Policy && receipts.some(({ receipt }) => receipt.schema_version === "short-evidence-receipt-v2")) {
		throw new Error("short prose cannot mix v1 and v2 evidence receipts");
	}
	const noLearning = usesV2Policy && preDraft.learning_status !== "selected";
	if (noLearning) {
		if (!generativeFirstDraftMode || preDraft.evidence.length !== 0 || args.qualityAudit) {
			throw new Error("an explicit no-learning prose receipt must be the only receipt and cannot claim an evidence audit");
		}
	}
	if (usesV2Policy) {
		if ((!noLearning && preDraft.evidence.length < 1) || preDraft.evidence.length > 8) {
			throw new Error("v2 short prose pre_draft evidence must contain 1-8 relevant units");
		}
		if (!generativeFirstDraftMode && (!postDraft || postDraft.evidence.length < 1 || postDraft.evidence.length > 8)) {
			throw new Error("v2 diagnostic short prose evidence must contain 1-8 post_draft units when supplied");
		}
	} else if (generativeFirstDraftMode) {
		if (preDraft.evidence.length < 10 || preDraft.evidence.length > 12) {
			throw new Error("generative-first short prose evidence must contain 10-12 pre_draft units");
		}
	} else if (!postDraft || preDraft.evidence.length < 12 || preDraft.evidence.length > 16 || postDraft.evidence.length < 4 || postDraft.evidence.length > 8) {
		throw new Error("diagnostic short prose evidence must contain 12-16 pre_draft and 4-8 post_draft units");
	}
	if (preDraft.draft_path || preDraft.draft_sha256 || preDraft.prior_pre_receipt_id) {
		throw new Error("pre_draft receipt cannot claim a first-draft binding");
	}
	if (!generativeFirstDraftMode && (!postDraft?.draft_path || !postDraft.draft_sha256 || postDraft.prior_pre_receipt_id !== preDraft.receipt_id)) {
		throw new Error("post_draft receipt must bind the actual first draft and its pre_draft receipt");
	}
	const expectedFirstDraftPath = `state/prose-drafts/chapter-${numbered(args.chapter)}-v${String(args.version ?? 1).padStart(2, "0")}-first-draft.md`;
	if (!generativeFirstDraftMode && normalizedResourcePath(postDraft?.draft_path ?? "") !== expectedFirstDraftPath) {
		throw new Error(`post_draft receipt must bind the canonical chapter first-draft path: ${expectedFirstDraftPath}`);
	}
	const preInputs = new Map(preDraft.inputs.map((input) => [`${input.role}:${input.path}`, input.sha256]));
	if (!generativeFirstDraftMode && (
		!postDraft || postDraft.inputs.length !== preDraft.inputs.length
		|| postDraft.inputs.some((input) => preInputs.get(`${input.role}:${input.path}`) !== input.sha256)
	)) {
		throw new Error("post_draft receipt inputs do not match its pre_draft receipt");
	}
	if (!generativeFirstDraftMode && Date.parse(postDraft?.created_at ?? "") < Date.parse(preDraft.created_at)) {
		throw new Error("post_draft receipt predates its pre_draft receipt");
	}
	const firstDraftPath = !generativeFirstDraftMode ? resolve(args.projectDirectory, postDraft?.draft_path ?? "") : null;
	if (firstDraftPath) {
		assertWithin(args.projectDirectory, firstDraftPath);
		if (!(await exists(firstDraftPath))) throw new Error("post_draft first draft no longer exists");
	}
	const firstDraftContent = firstDraftPath ? await readFile(firstDraftPath, "utf8") : args.normalizedContent;
	if (!generativeFirstDraftMode && sha256Text(firstDraftContent) !== postDraft?.draft_sha256) {
		throw new Error("post_draft first draft changed after evidence retrieval");
	}
	const normalizedFirstDraft = comparableStoryText(firstDraftContent);
	const normalizedFinalDraft = comparableStoryText(args.normalizedContent);
	if (!usesV2Policy && normalizedFirstDraft.length < 300) throw new Error("short prose first draft is not complete enough to save");
	const firstDraftSentences = firstDraftContent
		.split(/[。！？.!?]+/u)
		.map((sentence) => comparableStoryText(sentence))
		.filter((sentence) => sentence.length >= 10);
	const firstDraftSentenceCounts = new Map<string, number>();
	for (const sentence of firstDraftSentences) {
		firstDraftSentenceCounts.set(sentence, (firstDraftSentenceCounts.get(sentence) ?? 0) + 1);
	}
	const uniqueFirstDraftSentenceCount = firstDraftSentenceCounts.size;
	const maximumFirstDraftSentenceRepeats = Math.max(0, ...firstDraftSentenceCounts.values());
	if (!usesV2Policy && (
		firstDraftSentences.length < 4
		|| uniqueFirstDraftSentenceCount < 3
		|| uniqueFirstDraftSentenceCount / firstDraftSentences.length < 0.6
		|| maximumFirstDraftSentenceRepeats > 2
	)) {
		throw new Error("post_draft binding must contain varied substantive prose, not repeated padding");
	}
	if (!usesV2Policy) assertNoNearDuplicateSentencePadding(firstDraftSentences, "post_draft binding");
	if (!usesV2Policy && !generativeFirstDraftMode && normalizedFirstDraft === normalizedFinalDraft) {
		throw new Error("post_draft evidence must be applied before saving the final short prose");
	}
	const revisionRatio = normalizedFinalDraft.length / Math.max(1, normalizedFirstDraft.length);
	if (!usesV2Policy && !generativeFirstDraftMode && (revisionRatio < 0.75 || revisionRatio > 1.25 || retainedNgramShare(normalizedFirstDraft, normalizedFinalDraft) < 0.7)) {
		throw new Error("final short prose must be a local, grounded revision of the bound complete first draft, not an unrelated rewrite");
	}
	if (!usesV2Policy && generativeFirstDraftMode && aggregateEvidence.length < 10) throw new Error("generative-first short prose requires a compact but diverse learning packet");
	if (!usesV2Policy && !generativeFirstDraftMode && (aggregateEvidence.length < 16 || aggregateEvidence.length > 24)) throw new Error("diagnostic short prose requires 16-24 effective evidence units");
	const workCounts = new Map<string, number>();
	for (const item of aggregateEvidence) workCounts.set(item.work_id, (workCounts.get(item.work_id) ?? 0) + 1);
	if (!usesV2Policy && workCounts.size < (generativeFirstDraftMode ? 3 : 4)) throw new Error(`short prose evidence must use at least ${generativeFirstDraftMode ? 3 : 4} works`);
	if (!usesV2Policy && Math.max(...workCounts.values()) / aggregateEvidence.length > 0.4) throw new Error("one work exceeds 40% of short prose evidence");
	const previousEvidence = usesV2Policy ? { evidenceIds: new Set<string>(), workIds: new Set<string>() } : await previousConsumedShortEvidence(args.projectDirectory, args.chapter, "prose");
	if (!usesV2Policy && previousEvidence.evidenceIds.size > 0) {
		const newEvidenceCount = aggregateEvidence.filter((item) => !previousEvidence.evidenceIds.has(item.evidence_id)).length;
		if (newEvidenceCount < Math.ceil(aggregateEvidence.length / 2)) {
			throw new Error("later short chapters must rotate at least half of their evidence IDs");
		}
		const newWorks = [...workCounts.keys()].filter((workId) => !previousEvidence.workIds.has(workId));
		if (newWorks.length < 2) throw new Error("later short chapters must introduce evidence from at least two new works");
	}
	const coveredProblems = new Set(aggregateEvidence.flatMap((item) => item.problems));
	const coveredSignals = new Set(aggregateEvidence.flatMap((item) => item.signals));
	const requiredProblems = ["人物语言机械", "场景组织松散", "单章或单场情绪平淡", "单章或单场冲突停滞", "正文表达只剩抽象说明"];
	const requiredSignals = ["人物行动", "对方回应", "实际结果", "情绪变化", "信息变化"];
	const isFinal = receipts[0]?.receipt.is_final ?? false;
	if (args.chapter === 1) requiredProblems.push("开篇吸引力不足");
	if (!isFinal) {
		requiredProblems.push("章末没有吸引力");
		requiredSignals.push("Hook问题");
	}
	const inputRoles = new Set(preDraft.inputs.map((input) => input.role));
	if (inputRoles.size !== preDraft.inputs.length) throw new Error("pre_draft receipt contains duplicate input roles");
	for (const role of ["creation_brief", "premise", "story_lead", "full_outline", "current_chapter_outline"]) {
		if (!inputRoles.has(role)) throw new Error(`pre_draft receipt is missing required input: ${role}`);
	}
	if (args.chapter > 1 && !inputRoles.has("previous_chapter")) throw new Error("pre_draft receipt is missing previous_chapter");
	if (!isFinal && !inputRoles.has("next_chapter_outline")) throw new Error("pre_draft receipt is missing next_chapter_outline");
	const currentOutlineInput = preDraft.inputs.find((input) => input.role === "current_chapter_outline");
	if (!currentOutlineInput) throw new Error("pre_draft receipt is missing current chapter outline");
	const currentOutline = await readFile(resolve(args.projectDirectory, currentOutlineInput.path), "utf8");
	if (currentOutline.includes("全篇结束，无下一章") !== isFinal) throw new Error("evidence receipt final marker conflicts with current chapter outline");
	const previousChapterInput = preDraft.inputs.find((input) => input.role === "previous_chapter");
	if (previousChapterInput) {
		const previousChapterContent = await readFile(resolve(args.projectDirectory, previousChapterInput.path), "utf8");
		if (
			retainedNgramShare(previousChapterContent, args.normalizedContent, 8) > 0.72
			|| retainedNgramShare(args.normalizedContent, previousChapterContent, 8) > 0.72
		) {
			throw new Error("later short chapter prose is too similar to the previous chapter");
		}
	}
	await assertConfirmedShortPremise(args.projectDirectory, preDraft.inputs);
	await assertShortWorldConsistency(args.normalizedContent, args.projectDirectory, args.projectId, "short prose", preDraft.inputs);
	const upstreamText = (await Promise.all(preDraft.inputs.filter((input) => input.role === "creation_brief" || input.role === "premise").map((input) => readFile(resolve(args.projectDirectory, input.path), "utf8")))).join("\n");
	if (/爽|打脸|逆袭|复仇|报应|火葬场|女王/u.test(upstreamText)) requiredProblems.push("爽点弱或兑现不足");
	const missingProblems = [...new Set(requiredProblems)].filter((problem) => !coveredProblems.has(problem));
	const missingSignals = [...new Set(requiredSignals)].filter((signal) => !coveredSignals.has(signal));
	if (!usesV2Policy && missingProblems.length > 0) throw new Error(`short prose evidence is missing required problems: ${missingProblems.join(", ")}`);
	if (!usesV2Policy && missingSignals.length > 0) throw new Error(`short prose evidence is missing required signals: ${missingSignals.join(", ")}`);
	if (!usesV2Policy && !isFinal) {
		const pairRoles = new Map<string, Set<string>>();
		for (const item of aggregateEvidence) {
			if (!item.pair_key || item.pair_scope !== "chapter" || !item.pair_role) continue;
			if (!pairRoles.has(item.pair_key)) pairRoles.set(item.pair_key, new Set());
			pairRoles.get(item.pair_key)?.add(item.pair_role);
		}
		if (![...pairRoles.values()].some((roles) => roles.has("hook") && roles.has("payoff"))) {
			throw new Error("non-final short prose requires a true chapter Hook and next-chapter payoff pair");
		}
	}
	const nextOutlineInput = preDraft.inputs.find((input) => input.role === "next_chapter_outline");
	for (const [evidenceId, evidenceText] of evidenceTexts) {
		const copied = firstCopiedEvidencePhrase(args.normalizedContent, evidenceText);
		if (copied) throw new Error(`short prose copies a long phrase from learning evidence ${evidenceId}: ${copied}`);
	}
	const nextOutline = nextOutlineInput ? await readFile(resolve(args.projectDirectory, nextOutlineInput.path), "utf8") : undefined;
	if (!usesV2Policy && (!generativeFirstDraftMode || args.qualityAudit)) {
		await validateShortProseQualityAudit({
			audit: args.qualityAudit,
			content: args.normalizedContent,
			evidence: aggregateEvidence,
			evidenceTexts,
			preDraftEvidenceIds: new Set(preDraft.evidence.map((item) => item.evidence_id)),
			postDraftEvidenceIds: new Set(postDraft?.evidence.map((item) => item.evidence_id) ?? []),
			isFinal,
			currentOutline,
			nextOutline,
		});
	}
	return { receipts, idempotent };
}

async function validateShortFullOutlineEvidenceReceipt(args: {
	projectDirectory: string;
	projectId: string;
	version?: number;
	targetRelativePath: string;
	normalizedContent: string;
	receiptIds: string[];
	shortLearningDecisions?: ShortLearningDecision[];
}): Promise<{ receipts: ValidatedShortEvidenceReceipt[]; idempotent: boolean }> {
	if (isShortPlanningV2(args.normalizedContent)) return validateShortPlanningReceipt({ ...args, workspaceRoot: EXTENSION_WORKSPACE_ROOT, stage: "full-outline" });
	if (args.receiptIds.length !== 1) throw new Error("short_full_outline requires exactly one retrieve-full-outline evidence receipt");
	const receiptId = args.receiptIds[0] ?? "";
	if (!/^[0-9a-f-]{36}$/u.test(receiptId)) throw new Error(`invalid evidence receipt ID: ${receiptId}`);
	const path = resolve(args.projectDirectory, "state", "evidence-receipts", "chapter-0000", `${receiptId}.json`);
	assertWithin(args.projectDirectory, path);
	if (!(await exists(path))) throw new Error(`evidence receipt does not exist: ${receiptId}`);
	const receipt = parseShortEvidenceReceipt(JSON.parse(await readFile(path, "utf8")), path);
	if (
		receipt.receipt_id !== receiptId
		|| receipt.project_id !== args.projectId
		|| receipt.chapter !== 0
		|| receipt.version !== (args.version ?? 1)
		|| receipt.stage !== "full-outline"
		|| receipt.phase !== "pre_draft"
		|| !receipt.is_final
	) {
		throw new Error(`evidence receipt ${receiptId} is not bound to this short full outline`);
	}
	const contentSha256 = sha256Text(args.normalizedContent);
	const idempotent = receipt.status === "consumed"
		&& receipt.consumed_by?.target_relative_path === args.targetRelativePath
		&& receipt.consumed_by.content_sha256 === contentSha256;
	if (!idempotent && receipt.status !== "ready") throw new Error("full-outline evidence receipt has already been consumed");
	const canonicalIndex = await loadCanonicalShortEvidenceIndex(args.projectDirectory, "full-outline");
	assertShortEvidenceRelease(receipt, canonicalIndex.learningRelease);
	if (
		normalizedResourcePath(receipt.evidence_index.path) !== normalizedResourcePath(relative(EXTENSION_WORKSPACE_ROOT, canonicalIndex.path))
		|| receipt.evidence_index.sha256 !== canonicalIndex.sha256
	) {
		throw new Error(`evidence index changed after receipt ${receipt.receipt_id} was created`);
	}
	const inputRoles = new Set(receipt.inputs.map((input) => input.role));
	if (inputRoles.size !== receipt.inputs.length) throw new Error("full-outline receipt contains duplicate input roles");
	for (const role of ["creation_brief", "premise", "story_lead"]) {
		if (!inputRoles.has(role)) throw new Error(`full-outline receipt is missing required input: ${role}`);
	}
	const inputContents = new Map<string, string>();
	for (const input of receipt.inputs) {
		const inputPath = resolve(args.projectDirectory, input.path);
		assertWithin(args.projectDirectory, inputPath);
		if (!(await exists(inputPath))) throw new Error(`upstream input ${input.role} changed after receipt ${receipt.receipt_id} was created`);
		const inputContent = await readFile(inputPath, "utf8");
		if (sha256Text(inputContent) !== input.sha256) {
			throw new Error(`upstream input ${input.role} changed after receipt ${receipt.receipt_id} was created`);
		}
		inputContents.set(input.role, inputContent);
	}
	await assertConfirmedShortPremise(args.projectDirectory, receipt.inputs);
	await readConfirmedShortWorldRules(args.projectDirectory, args.projectId, receipt.inputs);
	assertShortFullOutlineBoundToCurrentStory(
		args.normalizedContent,
		inputContents.get("premise") ?? "",
		inputContents.get("story_lead") ?? "",
	);
	if (receipt.evidence.length < 12 || receipt.evidence.length > 16) throw new Error("short full outline requires 12-16 evidence units");
	const ids = new Set<string>();
	const workCounts = new Map<string, number>();
	const evidenceTexts = new Map<string, string>();
	for (const item of receipt.evidence) {
		if (ids.has(item.evidence_id)) throw new Error(`full-outline evidence is duplicated: ${item.evidence_id}`);
		ids.add(item.evidence_id);
		const canonical = assertReceiptEvidenceMatchesCanonical(item, canonicalIndex.items.get(item.evidence_id));
		workCounts.set(canonical.work_id, (workCounts.get(canonical.work_id) ?? 0) + 1);
		const evidencePath = resolve(EXTENSION_WORKSPACE_ROOT, canonical.file_path);
		assertWithin(EXTENSION_WORKSPACE_ROOT, evidencePath);
		const lines = (await readFile(evidencePath, "utf8")).replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
		if (lines.at(-1) === "") lines.pop();
		const range = parseEvidenceRange(canonical.range);
		if (range.start < 1 || range.start > range.end || range.end > lines.length) throw new Error(`evidence ${canonical.evidence_id} range is stale`);
		const evidenceText = lines.slice(range.start - 1, range.end).join("\n");
		if (sha256Text(evidenceText) !== item.content_sha256) throw new Error(`evidence ${canonical.evidence_id} content changed`);
		evidenceTexts.set(item.evidence_id, evidenceText);
	}
	assertShortReceiptQueryMatchesEvidence(receipt, canonicalIndex.items, evidenceTexts);
	await assertShortReceiptQueryGroundedInStory(receipt, args.projectDirectory);
	if (workCounts.size < 4) throw new Error("short full outline evidence must use at least four works");
	if (Math.max(...workCounts.values()) / receipt.evidence.length > 0.4) throw new Error("one work exceeds 40% of short full outline evidence");
	const coveredProblems = new Set(receipt.evidence.flatMap((item) => item.problems));
	const coveredSignals = new Set(receipt.evidence.flatMap((item) => item.signals));
	for (const problem of ["全文因果松散", "全篇冲突不足", "全篇情绪曲线平", "反转突然", "爽点弱或兑现不足", "节奏拖沓或跳跃", "结局兑现不足"]) {
		if (!coveredProblems.has(problem)) throw new Error(`short full outline evidence is missing required problem: ${problem}`);
	}
	for (const signal of ["原状态", "触发事件", "人物行动", "对方回应", "实际结果", "情绪变化", "信息变化", "关系变化", "节奏变化"]) {
		if (!coveredSignals.has(signal)) throw new Error(`short full outline evidence is missing required signal: ${signal}`);
	}
	return { receipts: [{ path, receipt }], idempotent };
}

async function validateShortChapterOutlineEvidenceReceipt(args: {
	projectDirectory: string;
	projectId: string;
	chapter: number;
	version?: number;
	targetRelativePath: string;
	normalizedContent: string;
	receiptIds: string[];
	shortLearningDecisions?: ShortLearningDecision[];
}): Promise<{ receipts: ValidatedShortEvidenceReceipt[]; idempotent: boolean }> {
	if (isShortPlanningV2(args.normalizedContent)) return validateShortPlanningReceipt({ ...args, workspaceRoot: EXTENSION_WORKSPACE_ROOT, stage: "chapter-outline" });
	if (args.receiptIds.length !== 1) throw new Error("short_chapter_outline requires exactly one retrieve-chapter-outline evidence receipt");
	const receiptId = args.receiptIds[0] ?? "";
	if (!/^[0-9a-f-]{36}$/u.test(receiptId)) throw new Error(`invalid evidence receipt ID: ${receiptId}`);
	const path = resolve(args.projectDirectory, "state", "evidence-receipts", `chapter-${numbered(args.chapter)}`, `${receiptId}.json`);
	assertWithin(args.projectDirectory, path);
	if (!(await exists(path))) throw new Error(`evidence receipt does not exist: ${receiptId}`);
	const receipt = parseShortEvidenceReceipt(JSON.parse(await readFile(path, "utf8")), path);
	if (
		receipt.receipt_id !== receiptId
		|| receipt.project_id !== args.projectId
		|| receipt.chapter !== args.chapter
		|| receipt.version !== (args.version ?? null)
	) {
		throw new Error(`evidence receipt ${receiptId} is bound to a different project, chapter, or version`);
	}
	if (receipt.stage !== "chapter-outline" || receipt.phase !== "pre_draft") {
		throw new Error("short_chapter_outline requires a chapter-outline pre_draft receipt");
	}
	const contentSha256 = sha256Text(args.normalizedContent);
	const idempotent = receipt.status === "consumed"
		&& receipt.consumed_by?.target_relative_path === args.targetRelativePath
		&& receipt.consumed_by.content_sha256 === contentSha256;
	if (!idempotent && receipt.status !== "ready") throw new Error("chapter-outline evidence receipt has already been consumed");

	const canonicalIndex = await loadCanonicalShortEvidenceIndex(args.projectDirectory, "chapter-outline");
	assertShortEvidenceRelease(receipt, canonicalIndex.learningRelease);
	if (
		normalizedResourcePath(receipt.evidence_index.path) !== normalizedResourcePath(relative(EXTENSION_WORKSPACE_ROOT, canonicalIndex.path))
		|| receipt.evidence_index.sha256 !== canonicalIndex.sha256
	) {
		throw new Error(`evidence index changed after receipt ${receipt.receipt_id} was created`);
	}
	const inputRoles = new Set(receipt.inputs.map((input) => input.role));
	if (inputRoles.size !== receipt.inputs.length) throw new Error("chapter-outline receipt contains duplicate input roles");
	for (const role of ["creation_brief", "premise", "story_lead", "full_outline"]) {
		if (!inputRoles.has(role)) throw new Error(`chapter-outline receipt is missing required input: ${role}`);
	}
	for (const input of receipt.inputs) {
		const inputPath = resolve(args.projectDirectory, input.path);
		assertWithin(args.projectDirectory, inputPath);
		if (!(await exists(inputPath)) || sha256Text(await readFile(inputPath, "utf8")) !== input.sha256) {
			throw new Error(`upstream input ${input.role} changed after receipt ${receipt.receipt_id} was created`);
		}
	}
	await assertConfirmedShortPremise(args.projectDirectory, receipt.inputs);
	await readConfirmedShortWorldRules(args.projectDirectory, args.projectId, receipt.inputs);
	if (receipt.evidence.length < 8 || receipt.evidence.length > 12) throw new Error("short chapter outline requires 8-12 evidence units");
	const ids = new Set<string>();
	const workCounts = new Map<string, number>();
	const evidenceTexts = new Map<string, string>();
	for (const item of receipt.evidence) {
		if (ids.has(item.evidence_id)) throw new Error(`chapter-outline evidence is duplicated: ${item.evidence_id}`);
		ids.add(item.evidence_id);
		const canonical = assertReceiptEvidenceMatchesCanonical(item, canonicalIndex.items.get(item.evidence_id));
		workCounts.set(canonical.work_id, (workCounts.get(canonical.work_id) ?? 0) + 1);
		const evidencePath = resolve(EXTENSION_WORKSPACE_ROOT, canonical.file_path);
		assertWithin(EXTENSION_WORKSPACE_ROOT, evidencePath);
		const lines = (await readFile(evidencePath, "utf8")).replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
		if (lines.at(-1) === "") lines.pop();
		const range = parseEvidenceRange(canonical.range);
		if (range.start < 1 || range.start > range.end || range.end > lines.length) throw new Error(`evidence ${canonical.evidence_id} range is stale`);
		const evidenceText = lines.slice(range.start - 1, range.end).join("\n");
		if (sha256Text(evidenceText) !== item.content_sha256) {
			throw new Error(`evidence ${canonical.evidence_id} content changed`);
		}
		evidenceTexts.set(item.evidence_id, evidenceText);
	}
	assertShortReceiptQueryMatchesEvidence(receipt, canonicalIndex.items, evidenceTexts);
	await assertShortReceiptQueryGroundedInStory(receipt, args.projectDirectory);
	if (workCounts.size < 3) throw new Error("short chapter outline evidence must use at least three works");
	if (Math.max(...workCounts.values()) / receipt.evidence.length > 0.5) throw new Error("one work exceeds 50% of short chapter outline evidence");
	const previousEvidence = await previousConsumedShortEvidence(args.projectDirectory, args.chapter, "chapter-outline");
	if (previousEvidence.evidenceIds.size > 0) {
		const newEvidenceCount = receipt.evidence.filter((item) => !previousEvidence.evidenceIds.has(item.evidence_id)).length;
		if (newEvidenceCount < Math.ceil(receipt.evidence.length / 2)) {
			throw new Error("later short chapter outlines must rotate at least half of their evidence IDs");
		}
		const newWorks = [...workCounts.keys()].filter((workId) => !previousEvidence.workIds.has(workId));
		if (newWorks.length < 2) throw new Error("later short chapter outlines must introduce evidence from at least two new works");
	}
	const coveredProblems = new Set(receipt.evidence.flatMap((item) => item.problems));
	const coveredSignals = new Set(receipt.evidence.flatMap((item) => item.signals));
	for (const problem of ["章纲抽象", "单章或单场冲突停滞", "单章或单场情绪平淡", "场景组织松散", "章末没有吸引力"]) {
		if (!coveredProblems.has(problem)) throw new Error(`short chapter outline evidence is missing required problem: ${problem}`);
	}
	for (const signal of ["原状态", "触发事件", "人物行动", "对方回应", "实际结果", "情绪变化", "信息变化", "Hook问题"]) {
		if (!coveredSignals.has(signal)) throw new Error(`short chapter outline evidence is missing required signal: ${signal}`);
	}
	const isFinal = shortOutlineField(args.normalizedContent, "下一章原因").includes("全篇结束，无下一章");
	if (receipt.is_final !== isFinal) throw new Error("chapter-outline receipt final marker conflicts with the saved outline");
	if (!isFinal) {
		const pairRoles = new Map<string, Set<string>>();
		for (const item of receipt.evidence) {
			if (!item.pair_key || item.pair_scope !== "chapter" || !item.pair_role) continue;
			if (!pairRoles.has(item.pair_key)) pairRoles.set(item.pair_key, new Set());
			pairRoles.get(item.pair_key)?.add(item.pair_role);
		}
		if (![...pairRoles.values()].some((roles) => roles.has("hook") && roles.has("payoff"))) {
			throw new Error("non-final short chapter outline requires a canonical chapter Hook and payoff pair");
		}
	}
	return { receipts: [{ path, receipt }], idempotent };
}

async function consumeShortEvidenceReceipts(
	validated: ValidatedShortEvidenceReceipt[],
	targetRelativePath: string,
	contentSha256: string,
): Promise<void> {
	const consumedAt = new Date().toISOString();
	for (const item of validated) {
		const receipt: ShortEvidenceReceipt = {
			...item.receipt,
			status: "consumed",
			consumed_by: {
				target_relative_path: targetRelativePath,
				content_sha256: contentSha256,
				consumed_at: consumedAt,
			},
		};
		await writeAtomic(item.path, `${JSON.stringify(receipt, null, 2)}\n`);
	}
}

async function writeShortProseQualityAudit(args: {
	projectDirectory: string;
	projectId: string;
	chapter: number;
	version?: number;
	targetRelativePath: string;
	contentSha256: string;
	receiptIds: string[];
	audit: ShortProseQualityAudit;
}): Promise<void> {
	const versionSuffix = args.version === undefined ? "" : `-v${String(args.version).padStart(2, "0")}`;
	const path = resolve(args.projectDirectory, "state", "quality-audits", `chapter-${numbered(args.chapter)}${versionSuffix}.json`);
	assertWithin(args.projectDirectory, path);
	await writeAtomic(path, `${JSON.stringify({
		schema_version: "short-prose-quality-audit-v1",
		project_id: args.projectId,
		chapter: args.chapter,
		version: args.version ?? null,
		target_relative_path: args.targetRelativePath,
		content_sha256: args.contentSha256,
		evidence_receipt_ids: args.receiptIds,
		created_at: new Date().toISOString(),
		audit: args.audit,
	}, null, 2)}\n`);
}

async function readConfirmedShortWorldRules(
	projectDirectory: string,
	projectId: string,
	inputs?: ShortEvidenceReceiptInput[],
): Promise<ShortWorldRules | undefined> {
	const path = resolve(projectDirectory, CREATION_BRIEF_RELATIVE_PATH);
	assertWithin(projectDirectory, path);
	if (!(await exists(path))) throw new Error("short creation requires a confirmed Creation Brief");
	const content = await readFile(path, "utf8");
	const parsed = JSON.parse(content) as Partial<CreationBrief>;
	if (parsed.schema_version !== "creation-brief-v1" || parsed.status !== "confirmed" || parsed.project_id !== projectId) {
		throw new Error("short creation requires a confirmed Creation Brief bound to the current project");
	}
	const rules = parsed.requirements?.world_rules;
	if (rules) {
		for (const field of [
			"time_and_region",
			"technology_ceiling",
			"communication",
			"transportation",
			"power_and_institutions",
			"supernatural_rules_and_costs",
			"daily_life",
		] as const) {
			if (typeof rules[field] !== "string" || !rules[field].trim()) throw new Error(`short Creation Brief worldRules.${field} is invalid`);
		}
		if (!Array.isArray(rules.forbidden_world_elements) || rules.forbidden_world_elements.some((item) => typeof item !== "string" || !item.trim())) {
			throw new Error("short Creation Brief worldRules.forbidden_world_elements is invalid");
		}
	}
	if (inputs) {
		const matches = inputs.filter((input) => input.role === "creation_brief");
		if (
			matches.length !== 1
			|| normalizedResourcePath(matches[0]?.path ?? "") !== CREATION_BRIEF_RELATIVE_PATH
			|| matches[0]?.sha256 !== sha256Text(content)
		) {
			throw new Error("evidence receipt is not bound to the current confirmed Creation Brief");
		}
	}
	return rules;
}

async function assertConfirmedShortPremise(
	projectDirectory: string,
	inputs?: ShortEvidenceReceiptInput[],
): Promise<void> {
	const relativePath = "planning/premise-contract.json";
	const path = resolve(projectDirectory, relativePath);
	assertWithin(projectDirectory, path);
	if (!(await exists(path))) throw new Error("short creation requires a confirmed short premise contract");
	const content = await readFile(path, "utf8");
	validateShortPremiseContract(content);
	const parsed = JSON.parse(content) as { status?: unknown };
	if (parsed.status !== "confirmed") throw new Error("short creation requires a confirmed short premise contract");
	if (inputs) {
		const matches = inputs.filter((input) => input.role === "premise");
		if (
			matches.length !== 1
			|| normalizedResourcePath(matches[0]?.path ?? "") !== relativePath
			|| matches[0]?.sha256 !== sha256Text(content)
		) {
			throw new Error("evidence receipt is not bound to the current confirmed short premise");
		}
	}
}

async function assertShortWorldConsistency(
	content: string,
	projectDirectory: string,
	projectId: string,
	artifactLabel: string,
	inputs?: ShortEvidenceReceiptInput[],
): Promise<void> {
	void content;
	void artifactLabel;
	// Keep the confirmed Creation Brief and its receipt binding, but do not
	// treat world_rules as a device/ability whitelist. The model must infer
	// ordinary world plausibility and avoid explicit contradictions; saving an
	// artifact must not reject a phone, call, vehicle, or other carrier merely
	// because its exact wording was omitted from the brief.
	await readConfirmedShortWorldRules(projectDirectory, projectId, inputs);
}

function normalizeCreationBriefRequirements(requirements: {
	genreAndWorld: string;
	worldRules?: {
		timeAndRegion: string;
		technologyCeiling: string;
		communication: string;
		transportation: string;
		powerAndInstitutions: string;
		supernaturalRulesAndCosts: string;
		dailyLife: string;
		forbiddenWorldElements: string[];
	};
	protagonistsAndRelationship: string;
	storyDirection: string;
	mustHaveElements: string[];
	avoidElements: string[];
	emotionalToneAndReaderPromise: string;
	targetLength: string;
	chapterAndVolumePreference: string;
	professionPreference: string;
	otherConstraints: string[];
}): CreationBriefRequirements {
	const worldRules = requirements.worldRules
		? {
			time_and_region: nonEmptyText(requirements.worldRules.timeAndRegion, "worldRules.timeAndRegion"),
			technology_ceiling: nonEmptyText(requirements.worldRules.technologyCeiling, "worldRules.technologyCeiling"),
			communication: nonEmptyText(requirements.worldRules.communication, "worldRules.communication"),
			transportation: nonEmptyText(requirements.worldRules.transportation, "worldRules.transportation"),
			power_and_institutions: nonEmptyText(requirements.worldRules.powerAndInstitutions, "worldRules.powerAndInstitutions"),
			supernatural_rules_and_costs: nonEmptyText(
				requirements.worldRules.supernaturalRulesAndCosts,
				"worldRules.supernaturalRulesAndCosts",
			),
			daily_life: nonEmptyText(requirements.worldRules.dailyLife, "worldRules.dailyLife"),
			forbidden_world_elements: nonEmptyStrings(
				requirements.worldRules.forbiddenWorldElements,
				"worldRules.forbiddenWorldElements",
				0,
			),
		}
		: undefined;
	return {
		genre_and_world: nonEmptyText(requirements.genreAndWorld, "genreAndWorld"),
		...(worldRules ? { world_rules: worldRules } : {}),
		protagonists_and_relationship: nonEmptyText(
			requirements.protagonistsAndRelationship,
			"protagonistsAndRelationship",
		),
		story_direction: nonEmptyText(requirements.storyDirection, "storyDirection"),
		must_have_elements: nonEmptyStrings(requirements.mustHaveElements, "mustHaveElements", 0),
		avoid_elements: nonEmptyStrings(requirements.avoidElements, "avoidElements", 0),
		emotional_tone_and_reader_promise: nonEmptyText(
			requirements.emotionalToneAndReaderPromise,
			"emotionalToneAndReaderPromise",
		),
		target_length: nonEmptyText(requirements.targetLength, "targetLength"),
		chapter_and_volume_preference: nonEmptyText(
			requirements.chapterAndVolumePreference,
			"chapterAndVolumePreference",
		),
		profession_preference: nonEmptyText(requirements.professionPreference, "professionPreference"),
		other_constraints: nonEmptyStrings(requirements.otherConstraints, "otherConstraints", 0),
	};
}

function parseShortWorldRules(value: unknown, field: string): ShortWorldRules {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${field} must be an object`);
	const rules = value as Partial<ShortWorldRules>;
	return {
		time_and_region: nonEmptyText(rules.time_and_region, `${field}.time_and_region`),
		technology_ceiling: nonEmptyText(rules.technology_ceiling, `${field}.technology_ceiling`),
		communication: nonEmptyText(rules.communication, `${field}.communication`),
		transportation: nonEmptyText(rules.transportation, `${field}.transportation`),
		power_and_institutions: nonEmptyText(rules.power_and_institutions, `${field}.power_and_institutions`),
		supernatural_rules_and_costs: nonEmptyText(
			rules.supernatural_rules_and_costs,
			`${field}.supernatural_rules_and_costs`,
		),
		daily_life: nonEmptyText(rules.daily_life, `${field}.daily_life`),
		forbidden_world_elements: nonEmptyStrings(
			rules.forbidden_world_elements,
			`${field}.forbidden_world_elements`,
			0,
		),
	};
}

function parseCreationBrief(content: string, path: string): CreationBrief {
	const parsed = JSON.parse(content) as Partial<CreationBrief>;
	if (
		parsed.schema_version !== "creation-brief-v1" ||
		parsed.status !== "confirmed" ||
		typeof parsed.project_id !== "string" ||
		!parsed.requirements ||
		typeof parsed.requirements !== "object" ||
		typeof parsed.created_at !== "string" ||
		typeof parsed.updated_at !== "string" ||
		typeof parsed.confirmed_at !== "string"
	) {
		throw new Error(`invalid creation brief: ${path}`);
	}
	const requirements = parsed.requirements as Partial<CreationBriefRequirements>;
	return {
		schema_version: "creation-brief-v1",
		project_id: nonEmptyText(parsed.project_id, "project_id"),
		status: "confirmed",
		requirements: {
			genre_and_world: nonEmptyText(requirements.genre_and_world, "genre_and_world"),
			...(requirements.world_rules
				? { world_rules: parseShortWorldRules(requirements.world_rules, "world_rules") }
				: {}),
			protagonists_and_relationship: nonEmptyText(
				requirements.protagonists_and_relationship,
				"protagonists_and_relationship",
			),
			story_direction: nonEmptyText(requirements.story_direction, "story_direction"),
			must_have_elements: nonEmptyStrings(requirements.must_have_elements, "must_have_elements", 0),
			avoid_elements: nonEmptyStrings(requirements.avoid_elements, "avoid_elements", 0),
			emotional_tone_and_reader_promise: nonEmptyText(
				requirements.emotional_tone_and_reader_promise,
				"emotional_tone_and_reader_promise",
			),
			target_length: nonEmptyText(requirements.target_length, "target_length"),
			chapter_and_volume_preference: nonEmptyText(
				requirements.chapter_and_volume_preference,
				"chapter_and_volume_preference",
			),
			profession_preference: nonEmptyText(requirements.profession_preference, "profession_preference"),
			other_constraints: nonEmptyStrings(requirements.other_constraints, "other_constraints", 0),
		},
		created_at: parsed.created_at,
		updated_at: parsed.updated_at,
		confirmed_at: parsed.confirmed_at,
	};
}

function creationBriefConfirmationMessage(title: string, requirements: CreationBriefRequirements): string {
	const list = (items: string[]) => items.length > 0 ? items.join("、") : "无";
	const worldRuleLines = requirements.world_rules
		? [
			`时代与地域口径：${requirements.world_rules.time_and_region}`,
			`科技上限：${requirements.world_rules.technology_ceiling}`,
			`通讯方式：${requirements.world_rules.communication}`,
			`交通方式：${requirements.world_rules.transportation}`,
			`权力与制度：${requirements.world_rules.power_and_institutions}`,
			`超自然规则与代价：${requirements.world_rules.supernatural_rules_and_costs}`,
			`日常生活方式：${requirements.world_rules.daily_life}`,
			`世界禁用元素：${list(requirements.world_rules.forbidden_world_elements)}`,
		]
		: [];
	return [
		`项目：《${title}》`,
		"",
		`题材、时代与基本背景：${requirements.genre_and_world}`,
		...worldRuleLines,
		`主角与核心关系：${requirements.protagonists_and_relationship}`,
		`故事方向：${requirements.story_direction}`,
		`必须保留：${list(requirements.must_have_elements)}`,
		`禁止或避开：${list(requirements.avoid_elements)}`,
		`目标情绪与读者体验：${requirements.emotional_tone_and_reader_promise}`,
		`目标篇幅：${requirements.target_length}`,
		`章节与分卷偏好：${requirements.chapter_and_volume_preference}`,
		`职业与生活背景偏好：${requirements.profession_preference}`,
		`其他硬约束：${list(requirements.other_constraints)}`,
		"",
		"确认后会把以上内容保存为本项目的创作需求，并进入故事创意设计。取消不会保存，也不会开始设计剧情。",
	].join("\n");
}

async function saveConfirmedCreationBrief(args: {
	cwd: string;
	projectId?: string;
	requirements: CreationBriefRequirements;
	sourceSubmission: ReturnType<typeof readNovelCreationSubmission>;
}) {
	const root = projectsRoot(args.cwd);
	const project = await resolveProject(root, args.projectId);
	const manifestPath = join(project.directory, "project.json");
	const manifest = await readManifest(manifestPath);
	const storyMode = storyModeFromManifest(manifest);
	assertProjectResource(args.cwd, project.directory, storyMode === "long" ? "workflow:long-v1" : "workflow:short-v1");
	const target = resolve(project.directory, CREATION_BRIEF_RELATIVE_PATH);
	assertWithin(project.directory, target);

	let existing: CreationBrief | null = null;
	let backup: string | null = null;
	if (await exists(target)) {
		existing = parseCreationBrief(await readFile(target, "utf8"), target);
		if (existing.project_id !== project.id) {
			throw new Error(`creation brief project_id does not match project manifest: ${target}`);
		}
		const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
		backup = resolve(
			project.directory,
			".history",
			`${CREATION_BRIEF_RELATIVE_PATH}.${stamp}-${randomUUID()}.bak`,
		);
		assertWithin(project.directory, backup);
		await mkdir(resolve(backup, ".."), { recursive: true });
		await copyFile(target, backup);
	}

	const now = new Date().toISOString();
	const brief: CreationBrief = {
		schema_version: "creation-brief-v1",
		project_id: project.id,
		status: "confirmed",
		requirements: args.requirements,
		source_submission: args.sourceSubmission,
		created_at: existing?.created_at ?? now,
		updated_at: now,
		confirmed_at: now,
	};
	const normalizedContent = `${JSON.stringify(brief, null, 2)}\n`;
	await writeAtomic(target, normalizedContent);

	manifest.updated_at = now;
	await writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
	await setCurrentProject(root, manifest);

	return {
		project_id: project.id,
		artifact_type: "creation_brief",
		status: brief.status,
		path: target,
		relative_path: relative(root, target),
		backup_path: backup,
		sha256: createHash("sha256").update(normalizedContent, "utf8").digest("hex"),
		characters: normalizedContent.length,
		brief,
	};
}

function highValueStoryFunctions(
	value: unknown,
	schemaVersion: PremiseContract["schema_version"],
): PremiseContract["high_value_story_functions"] {
	if (!Array.isArray(value) || value.length === 0) {
		throw new Error("high_value_story_functions must contain at least one item");
	}
	if (schemaVersion === "premise-contract-b2") {
		return nonEmptyStrings(value, "high_value_story_functions");
	}
	const functions = value.map((item) => {
		if (!item || typeof item !== "object") {
			throw new Error("high_value_story_functions must contain objects for premise-contract-b3 or b4");
		}
		const record = item as Partial<HighValueStoryFunction>;
		if (
			typeof record.dramatic_function !== "string" ||
			!record.dramatic_function.trim() ||
			typeof record.causal_result !== "string" ||
			!record.causal_result.trim() ||
			typeof record.scene_prototype !== "string" ||
			!record.scene_prototype.trim()
		) {
			throw new Error(
				"each high value story function requires dramatic_function, causal_result, and scene_prototype",
			);
		}
		return {
			dramatic_function: record.dramatic_function.trim(),
			causal_result: record.causal_result.trim(),
			scene_prototype: record.scene_prototype.trim(),
		};
	});
	return functions;
}

function parsePremiseContract(content: string, path: string): PremiseContract {
	const parsed = JSON.parse(content) as Partial<PremiseContract>;
	if (
		(parsed.schema_version !== "premise-contract-b2" &&
			parsed.schema_version !== "premise-contract-b3" &&
			parsed.schema_version !== "premise-contract-b4") ||
		(parsed.status !== "draft" && parsed.status !== "confirmed") ||
		typeof parsed.candidate_id !== "string" ||
		!parsed.candidate_id.trim() ||
		typeof parsed.core_story_idea !== "string" ||
		!parsed.core_story_idea.trim() ||
		typeof parsed.character_wrong_choice !== "string" ||
		!parsed.character_wrong_choice.trim() ||
		!parsed.profession_policy ||
		!(["core_theme", "tool_only", "none"] as const).includes(parsed.profession_policy.mode) ||
		typeof parsed.profession_policy.statement !== "string" ||
		!parsed.profession_policy.statement.trim() ||
		typeof parsed.created_at !== "string" ||
		typeof parsed.updated_at !== "string" ||
		(parsed.status === "confirmed" && typeof parsed.confirmed_at !== "string")
	) {
		throw new Error(`invalid premise contract: ${path}`);
	}
	const isStoryOnlyContract = parsed.schema_version === "premise-contract-b4";
	if (!isStoryOnlyContract && (typeof parsed.seed !== "string" || !parsed.seed.trim())) {
		throw new Error(`invalid historical premise contract seed: ${path}`);
	}
	const coreTropeChain = isStoryOnlyContract ? undefined : nonEmptyStrings(parsed.core_trope_chain, "core_trope_chain", 4);
	const userHardConstraints = isStoryOnlyContract
		? nonEmptyStrings(parsed.user_hard_constraints, "user_hard_constraints")
		: undefined;
	const coreCharacters = isStoryOnlyContract ? nonEmptyText(parsed.core_characters, "core_characters") : undefined;
	const coreRelationship = isStoryOnlyContract ? nonEmptyText(parsed.core_relationship, "core_relationship") : undefined;
	const coreCausalChain = isStoryOnlyContract
		? nonEmptyStrings(parsed.core_causal_chain, "core_causal_chain", 4)
		: undefined;
	const relationshipParadox = isStoryOnlyContract
		? nonEmptyText(parsed.relationship_paradox, "relationship_paradox")
		: undefined;
	const coreValueConflict = isStoryOnlyContract
		? nonEmptyText(parsed.core_value_conflict, "core_value_conflict")
		: undefined;
	const highValueFunctions = highValueStoryFunctions(parsed.high_value_story_functions, parsed.schema_version);
	return {
		schema_version: parsed.schema_version,
		status: parsed.status,
		candidate_id: parsed.candidate_id.trim(),
		...(isStoryOnlyContract ? {} : { seed: parsed.seed?.trim() }),
		core_story_idea: parsed.core_story_idea.trim(),
		...(isStoryOnlyContract
			? {
					user_hard_constraints: userHardConstraints,
					core_characters: coreCharacters,
					core_relationship: coreRelationship,
					core_causal_chain: coreCausalChain,
				}
			: { core_trope_chain: coreTropeChain }),
		character_wrong_choice: parsed.character_wrong_choice.trim(),
		// Preserve facts already saved in a user's contract without requesting them in new directions.
		...(typeof parsed.core_secret === "string" ? { core_secret: parsed.core_secret } : {}),
		...(typeof parsed.irreversible_cost === "string" ? { irreversible_cost: parsed.irreversible_cost } : {}),
		...(isStoryOnlyContract
			? { relationship_paradox: relationshipParadox, core_value_conflict: coreValueConflict }
			: {}),
		high_value_story_functions: highValueFunctions,
		downstream_locked_facts: nonEmptyStrings(parsed.downstream_locked_facts, "downstream_locked_facts"),
		downstream_open_space: nonEmptyStrings(parsed.downstream_open_space, "downstream_open_space"),
		profession_policy: {
			mode: parsed.profession_policy.mode,
			statement: parsed.profession_policy.statement.trim(),
		},
		...(isStoryOnlyContract
			? {}
			: {
					used_user_tropes: nonEmptyStrings(parsed.used_user_tropes, "used_user_tropes", 0),
					trope_mutations: nonEmptyStrings(parsed.trope_mutations, "trope_mutations", 0),
					library_versions: nonEmptyStrings(parsed.library_versions, "library_versions"),
				}),
		created_at: parsed.created_at,
		updated_at: parsed.updated_at,
		...(parsed.confirmed_at ? { confirmed_at: parsed.confirmed_at } : {}),
	};
}

async function readPremiseContract(projectDirectory: string): Promise<PremiseContract | null> {
	const path = resolve(projectDirectory, artifactRelativePath("premise_contract"));
	assertWithin(projectDirectory, path);
	if (!(await exists(path))) return null;
	return parsePremiseContract(await readFile(path, "utf8"), path);
}

async function readStoryCandidateSelection(projectDirectory: string): Promise<{ candidate_id: string; user_selection_text: string } | null> {
	const path = resolve(projectDirectory, artifactRelativePath("story_candidate_selection"));
	assertWithin(projectDirectory, path);
	if (!(await exists(path))) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		throw new Error(`invalid story candidate selection: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`invalid story candidate selection: ${path}`);
	const record = parsed as Record<string, unknown>;
	if (record.schema_version !== "story-candidate-selection-v1") throw new Error(`invalid story candidate selection schema: ${path}`);
	return {
		candidate_id: nonEmptyText(record.candidate_id, "story selection candidate_id"),
		user_selection_text: nonEmptyText(record.user_selection_text, "story selection user_selection_text"),
	};
}

async function saveStoryCandidateSelection(args: {
	cwd: string;
	projectId?: string;
	candidateId: string;
	userSelectionText: string;
}) {
	const project = await resolveProject(projectsRoot(args.cwd), args.projectId);
	const manifest = await readManifest(join(project.directory, "project.json"));
	if (storyModeFromManifest(manifest) !== "long") throw new Error("story candidate selection is available only for long projects");
	assertProjectResource(args.cwd, project.directory, "skill:novel-story-innovation");
	const tracePath = resolve(project.directory, artifactRelativePath("story_innovation_trace"));
	assertWithin(project.directory, tracePath);
	if (!(await exists(tracePath))) throw new Error("save the innovation trace before recording a candidate selection");
	let trace: unknown;
	try {
		trace = JSON.parse(await readFile(tracePath, "utf8"));
	} catch (error) {
		throw new Error(`invalid innovation trace: ${error instanceof Error ? error.message : String(error)}`);
	}
	const selected = validateStoryCandidateSelection(trace, args);
	const existingPremise = await readPremiseContract(project.directory);
	if (existingPremise) throw new Error("candidate selection cannot change after a premise contract exists");
	const existingSelection = await readStoryCandidateSelection(project.directory);
	if (existingSelection && existingSelection.candidate_id !== selected.candidate_id) {
		throw new Error("candidate selection cannot change after it has been recorded");
	}
	return saveArtifact({
		cwd: args.cwd,
		projectId: project.id,
		artifactType: "story_candidate_selection",
		content: JSON.stringify({ ...selected, selected_at: new Date().toISOString() }, null, 2),
	});
}

async function savePremiseContract(args: {
	cwd: string;
	projectId?: string;
	status: PremiseContractStatus;
	userConfirmed: boolean;
	candidateId?: string;
	userHardConstraints?: string[];
	coreStoryIdea?: string;
	coreCharacters?: string;
	coreRelationship?: string;
	coreCausalChain?: string[];
	characterWrongChoice?: string;
	relationshipParadox?: string;
	coreValueConflict?: string | string[];
	highValueStoryFunctions?: HighValueStoryFunction[];
	downstreamLockedFacts?: string[];
	downstreamOpenSpace?: string[];
	professionPolicyMode?: ProfessionPolicyMode;
	professionPolicyStatement?: string;
}) {
	if (args.status === "confirmed" && !args.userConfirmed) {
		throw new Error("confirmed premise contract requires explicit user confirmation");
	}
	if (args.status === "draft" && args.userConfirmed) {
		throw new Error("draft premise contract cannot be marked as user confirmed");
	}
	const root = projectsRoot(args.cwd);
	const project = await resolveProject(root, args.projectId);
	assertProjectResource(args.cwd, project.directory, "artifact-contract:long-v1");
	const existing = await readPremiseContract(project.directory);
	const innovationTracePath = resolve(project.directory, artifactRelativePath("story_innovation_trace"));
	assertWithin(project.directory, innovationTracePath);
	if (args.status === "draft" && await exists(innovationTracePath)) {
		const selection = await readStoryCandidateSelection(project.directory);
		if (!selection) throw new Error("record the user's candidate selection before saving the premise draft");
		const candidateId = nonEmptyText(args.candidateId, "candidateId");
		if (selection.candidate_id !== candidateId) throw new Error("premise draft candidateId must match the recorded user selection");
	}
	if (args.status === "confirmed" && !existing) {
		throw new Error("save a draft premise contract before confirming it");
	}
	if (existing?.status === "confirmed" && args.status !== "confirmed") {
		throw new Error("confirmed premise contract cannot be downgraded to draft");
	}
	const now = new Date().toISOString();
	const candidate: PremiseContract =
		args.status === "confirmed"
			? parsePremiseContract(
					JSON.stringify({
						...existing,
						status: "confirmed",
						updated_at: now,
						confirmed_at: existing?.confirmed_at ?? now,
					}),
					"saved premise contract confirmation",
				)
			: parsePremiseContract(
					JSON.stringify({
						schema_version: "premise-contract-b4",
						status: "draft",
						candidate_id: args.candidateId,
						user_hard_constraints: args.userHardConstraints,
						core_story_idea: args.coreStoryIdea,
						core_characters: args.coreCharacters,
						core_relationship: args.coreRelationship,
						core_causal_chain: args.coreCausalChain,
						character_wrong_choice: args.characterWrongChoice,
						relationship_paradox: args.relationshipParadox,
						core_value_conflict: normalizeCoreValueConflict(args.coreValueConflict, "coreValueConflict"),
						high_value_story_functions: args.highValueStoryFunctions,
						downstream_locked_facts: args.downstreamLockedFacts,
						downstream_open_space: args.downstreamOpenSpace,
						profession_policy: {
							mode: args.professionPolicyMode,
							statement: args.professionPolicyStatement,
						},
						created_at: existing?.created_at ?? now,
						updated_at: now,
					}),
					"save_premise_contract input",
				);

	const saved = await saveArtifact({
		cwd: args.cwd,
		projectId: project.id,
		artifactType: "premise_contract",
		content: JSON.stringify(candidate, null, 2),
	});
	return { ...saved, status: candidate.status, candidate_id: candidate.candidate_id, confirmed_at: candidate.confirmed_at ?? null };
}

type SaveArtifactArgs = {
	manageShortPlanning?: boolean;
	signal?: AbortSignal;
	cwd: string;
	projectId?: string;
	artifactType: ArtifactType;
	content?: string;
	proseSource?: { preparationId: string; attemptId: string; sha256: string };
	volume?: number;
	chapter?: number;
	version?: number;
	evidenceReceiptIds?: string[];
	shortLearningDecisions?: ShortLearningDecision[];
	shortProseQualityAudit?: ShortProseQualityAudit;
	revisionId?: string;
	beforeRevisionCommit?: () => Promise<void>;
};

export async function saveArtifact(args: SaveArtifactArgs) {
	const root = projectsRoot(args.cwd);
	const normalizedRoot = process.platform === "win32" ? root.toLocaleLowerCase("en-US") : root;
	// Resolve the project before waiting on the queue so a caller that omitted
	// projectId keeps the same current-project target even if another save
	// updates the workspace pointer while this operation is queued.
	const project = await resolveProject(root, args.projectId);
	const projectKey = project.id;
	return withArtifactMutationQueue(`${normalizedRoot}::${projectKey}`, () =>
		withNovelProseProfileLock(project.directory, () => saveArtifactUnlocked({ ...args, projectId: project.id })),
	);
}

async function saveArtifactUnlocked(input: SaveArtifactArgs) {
	input.signal?.throwIfAborted();
	input = await prepareManagedShortPlanningSave(input);
	const root = projectsRoot(input.cwd);
	const project = await resolveProject(root, input.projectId);
	const manifest = await readManifest(join(project.directory, "project.json"));
	const storyMode = storyModeFromManifest(manifest);
	if (!artifactTypeAllowedForStoryMode(storyMode, input.artifactType)) {
		throw new Error(`artifact_type=${input.artifactType} is not available for story_mode=${storyMode}`);
	}
	assertProjectResource(
		input.cwd,
		project.directory,
		storyMode === "long" ? "artifact-contract:long-v1" : "artifact-contract:short-creation-v1",
	);
	if (input.proseSource !== undefined) {
		if (input.content !== undefined) throw new Error("content and proseSource are mutually exclusive");
		if (input.artifactType !== (storyMode === "short" ? "short_chapter_draft" : "chapter_draft") || input.revisionId !== undefined
			|| !Number.isSafeInteger(input.chapter) || (input.chapter ?? 0) < 1
			|| !Number.isSafeInteger(input.version) || (input.version ?? 0) < 1) {
			throw new Error("proseSource requires a matching chapter_draft or short_chapter_draft with explicit positive chapter and version");
		}
	}
	if (storyMode === "short" && input.artifactType === "short_chapter_draft" && !input.revisionId && input.proseSource === undefined) {
		const projectDirectory = await realpath(project.directory);
		let preparationPaths: string[] = [];
		try {
			const inputDirectory = await realpath(resolve(projectDirectory, "state", "prose-inputs"));
			assertWithin(projectDirectory, inputDirectory);
			preparationPaths = (await readdir(inputDirectory))
				.filter((name) => /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.json$/u.test(name))
				.map((name) => resolve(inputDirectory, name));
		} catch (error) {
			if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
		}
		for (const preparationPath of preparationPaths) {
			const actualPath = await realpath(preparationPath);
			assertWithin(projectDirectory, actualPath);
			const prepared: unknown = JSON.parse(await readFile(actualPath, "utf8"));
			if (!prepared || typeof prepared !== "object" || Array.isArray(prepared)) throw new Error("invalid native prose preparation");
			const binding = prepared as JsonObject;
			if (binding.mode === "short" && binding.projectId === project.id && binding.chapter === input.chapter) {
				throw new Error("native short_chapter_draft requires proseSource; model transcription through content is forbidden");
			}
		}
	}
	// Resolve the source inside the existing project queue and profile lock so
	// its validation and the ordinary version/review gates guard the same save.
	const shortSource = storyMode === "short" && input.proseSource !== undefined ? await readShortNovelProseSource({
		workspaceRoot: input.cwd, projectId: project.id, chapter: input.chapter, version: input.version, proseSource: input.proseSource,
	}) : undefined;
	if (shortSource && input.evidenceReceiptIds !== undefined && !input.evidenceReceiptIds.includes(shortSource.evidenceReceiptId)) {
		throw new Error("proseSource evidence receipt must match its native preparation receipt");
	}
	const content = input.proseSource === undefined ? input.content : shortSource?.content ?? await readNovelProseWorkingDraft({
		workspaceRoot: input.cwd, projectId: project.id, chapter: input.chapter, version: input.version, proseSource: input.proseSource,
	});
	if (typeof content !== "string" || !content.trim()) throw new Error("novel artifact content cannot be empty");
	const args = { ...input, content, ...(shortSource ? { evidenceReceiptIds: input.evidenceReceiptIds ?? [shortSource.evidenceReceiptId] } : {}) };
	if (args.artifactType === "story_brief") {
		const contract = inspectStoryBriefProfiles(args.content, { allowLegacy: false });
		if (!contract.ok) throw new Error(`story_brief character profile contract failed: ${"reason" in contract ? contract.reason : "invalid character profile"}`);
	}
	const relativePath = artifactRelativePath(args.artifactType, args.volume, args.chapter, args.version);
	const target = resolve(project.directory, relativePath);
	assertWithin(project.directory, target);
	const normalizedContent = args.revisionId || args.proseSource || args.content.endsWith("\n") ? args.content : `${args.content}\n`;
	const revision = args.revisionId ? await validateNovelProseRevision({ workspaceRoot: args.cwd, projectId: project.id, revisionId: args.revisionId }) : null;
	if (storyMode === "short" && args.artifactType === "short_chapter_draft" && !revision) {
		await assertNovelProseGenerationAuthorization({ projectDirectory: project.directory, projectId: project.id, chapter: args.chapter, version: args.version, operation: "save", content: args.content });
	}
	if (revision && (args.artifactType !== (storyMode === "short" ? "short_chapter_draft" : "chapter_draft")
		|| args.chapter !== revision.chapter || args.version !== revision.version || args.content !== revision.content
		|| args.evidenceReceiptIds !== undefined || args.shortProseQualityAudit !== undefined)) throw new Error("revision save binding mismatch");
	if (revision?.committed) return {
		project_id: project.id, artifact_type: args.artifactType, path: target,
		relative_path: relative(projectsRoot(args.cwd), target), backup_path: null,
		sha256: revision.sha256, characters: normalizedContent.length,
		revision_id: args.revisionId, parent_draft_version: revision.parentDraftVersion,
		review_status: "invalidated", export_status: "requires-full-review",
	};
	if (!revision && args.chapter !== undefined && ["chapter_draft", "short_chapter_draft", "chapter_final"].includes(args.artifactType)) {
		const committed = await readCommittedProsePointer(project.directory, storyMode, args.chapter);
		if (committed && ((args.version ?? 0) < committed.version
			|| ((args.version ?? 0) === committed.version && sha256Text(normalizedContent) !== committed.sha256))) {
			throw new Error("committed prose version cannot rollback or overwrite; create a versioned revision");
		}
		if (committed && args.artifactType === "chapter_final" && (committed.reviewStatus === "invalidated"
			|| committed.exportStatus === "requires-full-review" || (args.version ?? 0) !== committed.version
			|| sha256Text(normalizedContent) !== committed.sha256)) throw new Error("current revised prose requires a version-bound full review before final publication");
	}
	if (storyMode === "short") {
		try {
			validateShortArtifact(args.artifactType, args.content);
		} catch (error) {
			await throwShortArtifactValidationError({
				projectDirectory: project.directory,
				artifactType: args.artifactType,
				content: args.content,
				volume: args.volume,
				chapter: args.chapter,
				version: args.version,
			}, error);
		}
	}
	if (
		storyMode === "short"
		&& (
			args.artifactType === "short_premise_contract"
			|| args.artifactType === "short_story_lead"
			|| args.artifactType === "short_full_outline"
			|| args.artifactType === "short_chapter_outline"
			|| args.artifactType === "short_chapter_draft"
		)
	) {
		await assertNoLongCasePhraseCopy(normalizedContent, args.artifactType);
	}
	if (storyMode === "short") {
		if (args.artifactType === "short_premise_contract") {
			await assertShortWorldConsistency(shortPremiseCreativeText(normalizedContent), project.directory, project.id, args.artifactType);
		} else {
			await assertConfirmedShortPremise(project.directory);
			await assertShortWorldConsistency(normalizedContent, project.directory, project.id, args.artifactType);
		}
	}
	if (args.artifactType === "short_story_lead") {
		const paths = resolveNovelRuntime({ workspaceRoot: args.cwd, projectDirectory: project.directory }).persisted_checkpoint?.artifact_paths;
		if (typeof paths?.full_outline === "string" && shortOutlineLead(await readFile(paths.full_outline, "utf8")).trim() !== normalizedContent.trim()) {
			throw new Error("已有全文大纲；修改导语请保存新的 short_full_outline，程序会同步独立导语文件，不能另存相互矛盾的版本。");
		}
	}
	if (args.artifactType !== "short_full_outline" && args.artifactType !== "short_chapter_draft" && args.artifactType !== "short_chapter_outline" && args.evidenceReceiptIds !== undefined) {
		throw new Error("evidenceReceiptIds may only be used with short_full_outline, short_chapter_outline, or short_chapter_draft");
	}
	if (args.artifactType !== "short_chapter_draft" && args.shortProseQualityAudit !== undefined) {
		throw new Error("shortProseQualityAudit may only be used with short_chapter_draft");
	}
	let evidenceValidation: { receipts: ValidatedShortEvidenceReceipt[]; idempotent: boolean } | null = null;
	if (args.artifactType === "short_full_outline") {
		shortOutlineLead(normalizedContent);
		try {
			evidenceValidation = await validateShortFullOutlineEvidenceReceipt({
				projectDirectory: project.directory,
				projectId: project.id,
				version: args.version,
				targetRelativePath: relativePath,
				normalizedContent,
				receiptIds: args.evidenceReceiptIds ?? [],
				shortLearningDecisions: args.shortLearningDecisions,
			});
		} catch (error) {
			await throwShortArtifactValidationError({ projectDirectory: project.directory, artifactType: args.artifactType, content: args.content, volume: args.volume, chapter: args.chapter, version: args.version }, error);
		}
	} else if (args.artifactType === "short_chapter_outline") {
		if (args.chapter === undefined) throw new Error("short_chapter_outline requires chapter");
		try {
			evidenceValidation = await validateShortChapterOutlineEvidenceReceipt({
				projectDirectory: project.directory,
				projectId: project.id,
				chapter: args.chapter,
				version: args.version,
				targetRelativePath: relativePath,
				normalizedContent,
				receiptIds: args.evidenceReceiptIds ?? [],
				shortLearningDecisions: args.shortLearningDecisions,
			});
		} catch (error) {
			await throwShortArtifactValidationError({ projectDirectory: project.directory, artifactType: args.artifactType, content: args.content, volume: args.volume, chapter: args.chapter, version: args.version }, error);
		}
	} else if (args.artifactType === "short_chapter_draft" && !revision) {
		if (args.chapter === undefined) throw new Error("short_chapter_draft requires chapter");
		try {
			evidenceValidation = await validateShortDraftEvidenceReceipts({
				projectDirectory: project.directory,
				projectId: project.id,
				chapter: args.chapter,
				version: args.version,
				targetRelativePath: relativePath,
				normalizedContent,
				receiptIds: args.evidenceReceiptIds ?? [],
				qualityAudit: args.shortProseQualityAudit,
			});
		} catch (error) {
			await throwShortArtifactValidationError({ projectDirectory: project.directory, artifactType: args.artifactType, content: args.content, volume: args.volume, chapter: args.chapter, version: args.version }, error);
		}
	}
	if (evidenceValidation?.idempotent) {
		if (!(await exists(target)) || sha256Text(await readFile(target, "utf8")) !== sha256Text(normalizedContent)) {
			throw new Error("consumed evidence receipts do not match the current saved artifact");
		}
		if (args.artifactType === "short_chapter_draft" && args.chapter !== undefined && args.shortProseQualityAudit) {
			await writeShortProseQualityAudit({
				projectDirectory: project.directory,
				projectId: project.id,
				chapter: args.chapter,
				version: args.version,
				targetRelativePath: relativePath,
				contentSha256: sha256Text(normalizedContent),
				receiptIds: args.evidenceReceiptIds ?? [],
				audit: args.shortProseQualityAudit,
			});
		}
		const derivedLead = args.artifactType === "short_full_outline"
			? await syncShortOutlineLead(project.directory, target, normalizedContent, writeAtomic) : undefined;
		return {
			...(derivedLead ? { derived_story_lead: derivedLead } : {}),
			project_id: project.id,
			artifact_type: args.artifactType,
			path: target,
			relative_path: relative(projectsRoot(args.cwd), target),
			backup_path: null,
			sha256: sha256Text(normalizedContent),
			characters: normalizedContent.length,
			evidence_receipt_ids: args.evidenceReceiptIds,
			idempotent: true,
			...(args.manageShortPlanning ? { version: args.version, version_managed: true } : {}),
		};
	}

	if (revision) {
		if (await exists(target) && await readFile(target, "utf8") !== normalizedContent) throw new Error("revision target already exists with different content");
		// Establish the old complete version before staging the first managed
		// revision. Readers select this pointer until the final manifest commit.
		manifest.prose_chapters ??= {};
		manifest.prose_chapters[String(args.chapter)] ??= { version: revision.parentDraftVersion, path: revision.parentPath, sha256: revision.parentDraftSha256 };
		await writeAtomic(join(project.directory, "project.json"), `${JSON.stringify(manifest, null, 2)}\n`);
		await writeAtomic(resolve(project.directory, "state", "prose-revisions", `${args.revisionId}-commit.json`), `${JSON.stringify({
			...revision, content: undefined, targetRelativePath: relativePath, sha256: sha256Text(normalizedContent),
			reviewStatus: "invalidated", exportStatus: "requires-full-review",
		}, null, 2)}\n`);
		await validateNovelProseRevision({ workspaceRoot: args.cwd, projectId: project.id, revisionId: args.revisionId });
	}
	let backup: string | null = null;
	if (await exists(target)) {
		const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
		backup = resolve(project.directory, ".history", `${relativePath}.${stamp}.bak`);
		assertWithin(project.directory, backup);
		await mkdir(resolve(backup, ".."), { recursive: true });
		await copyFile(target, backup);
	}

	await writeAtomic(target, normalizedContent);
	if (revision) await args.beforeRevisionCommit?.();
	if (revision) await validateNovelProseRevision({ workspaceRoot: args.cwd, projectId: project.id, revisionId: args.revisionId });
	if (args.artifactType === "short_chapter_draft" && args.chapter !== undefined && args.shortProseQualityAudit) {
		await writeShortProseQualityAudit({
			projectDirectory: project.directory,
			projectId: project.id,
			chapter: args.chapter,
			version: args.version,
			targetRelativePath: relativePath,
			contentSha256: sha256Text(normalizedContent),
			receiptIds: args.evidenceReceiptIds ?? [],
			audit: args.shortProseQualityAudit,
		});
	}
	if (evidenceValidation) {
		await consumeShortEvidenceReceipts(evidenceValidation.receipts, relativePath, sha256Text(normalizedContent));
	}
	const derivedLead = args.artifactType === "short_full_outline"
		? await syncShortOutlineLead(project.directory, target, normalizedContent, writeAtomic) : undefined;
	const manifestPath = join(project.directory, "project.json");
	if (storyMode === "short" && ["short_full_outline", "short_chapter_outline", "short_story_lead", "short_premise_contract"].includes(args.artifactType)) {
		for (const [chapter, previous] of Object.entries(manifest.prose_chapters ?? {})) {
			if (args.artifactType === "short_chapter_outline" && Number(chapter) < (args.chapter ?? 1)) continue;
			previous.reviewStatus = "invalidated";
			previous.exportStatus = "requires-full-review";
		}
	}
	if (args.chapter !== undefined && ["chapter_draft", "short_chapter_draft", "chapter_final"].includes(args.artifactType) && manifest.prose_chapters) {
		const previous = manifest.prose_chapters[String(args.chapter)];
		manifest.prose_chapters[String(args.chapter)] = {
			...(previous && sha256Text(normalizedContent) === previous.sha256 ? previous : {}),
			version: args.version ?? 0, path: relativePath, sha256: sha256Text(normalizedContent),
			...(previous && (sha256Text(normalizedContent) !== previous.sha256 || (args.version ?? 0) !== previous.version) ? { reviewStatus: "invalidated", exportStatus: "requires-full-review" } : {}),
			...(revision ? { revisionId: args.revisionId, parentDraftVersion: revision.parentDraftVersion, reviewStatus: "invalidated", exportStatus: "requires-full-review" } : {}),
		};
	}
	manifest.updated_at = new Date().toISOString();
	await writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
	if (!revision) await setCurrentProject(root, manifest);

	return {
		project_id: project.id,
		artifact_type: args.artifactType,
		path: target,
		relative_path: relative(projectsRoot(args.cwd), target),
		backup_path: backup,
		...(args.manageShortPlanning ? { version: args.version, version_managed: true } : {}),
		...(derivedLead ? { derived_story_lead: derivedLead } : {}),
		sha256: createHash("sha256").update(normalizedContent, "utf8").digest("hex"),
		characters: normalizedContent.length,
		...(args.evidenceReceiptIds ? { evidence_receipt_ids: args.evidenceReceiptIds } : {}),
		...(revision ? { revision_id: args.revisionId, parent_draft_version: revision.parentDraftVersion, review_status: "invalidated", export_status: "requires-full-review" } : {}),
	};
}

/** Uses the same project mutation queue and full-artifact safeguards as initial saves. */
export async function saveNovelProseRevision(options: { workspaceRoot: string; projectId: string; revisionId: string }, beforeCommit?: () => Promise<void>) {
	const ticket = await validateNovelProseRevision(options);
	return saveArtifact({ cwd: options.workspaceRoot, projectId: options.projectId,
		artifactType: ticket.mode === "short" ? "short_chapter_draft" : "chapter_draft",
		chapter: ticket.chapter, version: ticket.version, content: ticket.content,
		revisionId: options.revisionId, beforeRevisionCommit: beforeCommit });
}

async function saveStoryInnovationTrace(args: {
	cwd: string;
	projectId?: string;
	candidates: InnovationTraceCandidate[];
}) {
	const project = await resolveProject(projectsRoot(args.cwd), args.projectId);
	assertProjectResource(args.cwd, project.directory, "skill:novel-story-innovation");
	assertLongInnovationCandidates(args.candidates);
	const candidates = args.candidates.map((candidate) => ({
		candidate_id: candidate.candidate_id.trim(),
		title: candidate.title.trim(),
		core_story: candidate.core_story.trim(),
		continuation_source: candidate.continuation_source.trim(),
	}));
	return saveArtifact({
		cwd: args.cwd,
		projectId: project.id,
		artifactType: "story_innovation_trace",
		content: JSON.stringify({
			schema_version: "story-directions-v2",
			final_five_candidates: candidates,
			updated_at: new Date().toISOString(),
		}, null, 2),
	});
}

async function saveVolumeInnovationTrace(args: {
	cwd: string;
	projectId?: string;
	volume: number;
	volumeId: string;
	startState: string;
	endState: string;
	mustDeliver: string[];
	freeSpace: string[];
	candidateEventFunctionIds: string[];
	randomStimuli: VolumeInnovationStimulus[];
	candidates: VolumeEventCandidate[];
	selectedEvents: SelectedVolumeEvent[];
	version?: number;
}) {
	const canonicalVolumeId = `volume-${numbered(args.volume)}`;
	if (args.volumeId.trim() !== canonicalVolumeId) {
		throw new Error(`volumeId must be ${canonicalVolumeId} for volume ${args.volume}`);
	}
	if (!args.startState.trim() || !args.endState.trim()) {
		throw new Error("startState and endState cannot be blank");
	}
	const root = projectsRoot(args.cwd);
	const project = await resolveProject(root, args.projectId);
	assertProjectResource(args.cwd, project.directory, "skill:novel-volume-planner");
	const derivedSeed = `${project.id}:volume-innovation:${canonicalVolumeId}`;
	const mustDeliver = nonEmptyStrings(args.mustDeliver, "mustDeliver");
	const freeSpace = nonEmptyStrings(args.freeSpace, "freeSpace", 0);
	const candidateEventFunctionIds = nonEmptyStrings(
		args.candidateEventFunctionIds,
		"candidateEventFunctionIds",
	);
	const candidateIdList = args.candidates.map((candidate) => candidate.candidate_id.trim());
	const candidateIds = new Set(candidateIdList);
	if (candidateIds.size !== args.candidates.length) throw new Error("volume innovation candidate IDs must be unique");
	const selectedIds = new Set(args.selectedEvents.map((event) => event.candidate_id.trim()));
	if (selectedIds.size !== args.selectedEvents.length) throw new Error("selected volume event IDs must be unique");
	if (selectedIds.size < 1 || selectedIds.size > 2) {
		throw new Error("volume innovation trace must select 1 or 2 memorable events");
	}
	for (const candidate of args.candidates) {
		if (
			!candidate.candidate_id.trim() ||
			!candidate.idea.trim() ||
			!candidate.character_choice.trim() ||
			!candidate.counterpart_response.trim() ||
			!candidate.concrete_result.trim() ||
			!candidate.next_entry.trim()
		) {
			throw new Error("volume innovation candidate text fields cannot be blank");
		}
		nonEmptyStrings(candidate.event_function_ids, `${candidate.candidate_id}.event_function_ids`);
		nonEmptyStrings(candidate.causal_chain, `${candidate.candidate_id}.causal_chain`, 4);
		if (candidate.selected !== selectedIds.has(candidate.candidate_id.trim())) {
			throw new Error(`candidate selection flag does not match selectedEvents: ${candidate.candidate_id}`);
		}
		if (!candidate.selected && !candidate.rejection_reason?.trim()) {
			throw new Error(`discarded candidate requires a rejection reason: ${candidate.candidate_id}`);
		}
	}
	for (const selected of args.selectedEvents) {
		if (!selected.candidate_id.trim() || !selected.memorable_event.trim()) {
			throw new Error("selected volume event fields cannot be blank");
		}
		if (!candidateIds.has(selected.candidate_id)) {
			throw new Error(`selected event does not reference a candidate: ${selected.candidate_id}`);
		}
	}
	for (const stimulus of args.randomStimuli) {
		if (!stimulus.content.trim() || (stimulus.source_id !== undefined && !stimulus.source_id.trim())) {
			throw new Error("volume innovation stimulus fields cannot be blank");
		}
	}

	const document = {
		schema_version: "volume-innovation-trace-v1",
		volume_id: canonicalVolumeId,
		volume: args.volume,
		seed: derivedSeed,
		start_state: args.startState.trim(),
		end_state: args.endState.trim(),
		must_deliver: mustDeliver,
		free_space: freeSpace,
		candidate_event_function_ids: candidateEventFunctionIds,
		random_stimuli: args.randomStimuli.map((stimulus) => ({
			source_type: stimulus.source_type,
			...(stimulus.source_id ? { source_id: stimulus.source_id.trim() } : {}),
			content: stimulus.content.trim(),
		})),
		candidates: args.candidates.map((candidate) => ({
			candidate_id: candidate.candidate_id.trim(),
			event_function_ids: candidate.event_function_ids.map((item) => item.trim()),
			idea: candidate.idea.trim(),
			causal_chain: candidate.causal_chain.map((item) => item.trim()),
			character_choice: candidate.character_choice.trim(),
			counterpart_response: candidate.counterpart_response.trim(),
			concrete_result: candidate.concrete_result.trim(),
			next_entry: candidate.next_entry.trim(),
			selected: candidate.selected,
			...(candidate.rejection_reason ? { rejection_reason: candidate.rejection_reason.trim() } : {}),
		})),
		selected_events: args.selectedEvents.map((event) => ({
			candidate_id: event.candidate_id.trim(),
			memorable_event: event.memorable_event.trim(),
		})),
		created_at: new Date().toISOString(),
	};

	return saveArtifact({
		cwd: args.cwd,
		projectId: project.id,
		artifactType: "volume_innovation_trace",
		content: JSON.stringify(document, null, 2),
		volume: args.volume,
		version: args.version,
	});
}

const initializeNovelProject = defineTool({
	name: "initialize_novel_project",
	label: "初始化小说项目",
	description:
		"在当前工作区的 novel-projects 下按作品类型创建或复用小说项目，并将其设为当前项目。storyMode=long|short；兼容旧调用时默认 long。short 使用独立短篇目录，不进入现有长篇流程。",
	parameters: Type.Object({
		title: Type.String({ minLength: 1 }),
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		storyMode: Type.Optional(Type.Union([Type.Literal("long"), Type.Literal("short")])),
	}),
	async execute(_id, params, _signal, _update, context) {
		const result = await initializeProject(
			context.cwd,
			params.title.trim(),
			params.projectId?.trim(),
			params.storyMode ?? "long",
		);
		const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectDirectory: result.directory });
		return textResult({
			project_id: result.manifest.project_id,
			title: result.manifest.title,
			project_directory: result.directory,
			reused: result.reused,
			story_mode: storyModeFromManifest(result.manifest),
			premise_contract_required: result.manifest.premise_contract_required === true,
			legacy_project:
				storyModeFromManifest(result.manifest) === "long" && result.manifest.premise_contract_required !== true,
			runtime_ready: runtime.runtime_ready,
		});
	},
});

const confirmNovelCreationBriefTool = defineTool({
	name: "confirm_novel_creation_brief",
	label: "确认小说创作需求",
	description:
		"保存已收集的创作需求。长短篇均由程序保存完整用户原文并加载本域 direction_instructions，结合 brief.source_submission.messages 完整读取，不仅依赖摘要。短篇提交后直接构思方向，不弹需求确认窗口；长篇仍须交互确认，取消、关闭或无 UI 时不保存。未填项由 AI 补充，未填平台随机选择，已填平台和硬性要求保持原样；明确要求待定的内容才保持开放。平台、主风格等明确偏好在无对应字段时记入 otherConstraints，不把 AI 补充写成用户指定。worldRules 仅记录用户明确的禁忌、架空能力或高影响事实。优先用 search_novel_background 了解题材与公开背景，不照抄；展示候选后等待用户选择。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		genreAndWorld: Type.String({ minLength: 1 }),
		worldRules: Type.Optional(Type.Object({
			timeAndRegion: Type.String({ minLength: 1 }),
			technologyCeiling: Type.String({ minLength: 1 }),
			communication: Type.String({ minLength: 1 }),
			transportation: Type.String({ minLength: 1 }),
			powerAndInstitutions: Type.String({ minLength: 1 }),
			supernaturalRulesAndCosts: Type.String({ minLength: 1 }),
			dailyLife: Type.String({ minLength: 1 }),
			forbiddenWorldElements: Type.Array(Type.String({ minLength: 1 })),
		})),
		protagonistsAndRelationship: Type.String({ minLength: 1 }),
		storyDirection: Type.String({ minLength: 1 }),
		mustHaveElements: Type.Array(Type.String({ minLength: 1 })),
		avoidElements: Type.Array(Type.String({ minLength: 1 })),
		emotionalToneAndReaderPromise: Type.String({ minLength: 1 }),
		targetLength: Type.String({ minLength: 1 }),
		chapterAndVolumePreference: Type.String({ minLength: 1 }),
		professionPreference: Type.String({ minLength: 1 }),
		otherConstraints: Type.Array(Type.String({ minLength: 1 })),
	}),
	async execute(_id, params, signal, _update, context) {
		const root = projectsRoot(context.cwd);
		const project = await resolveProject(root, params.projectId?.trim());
		const manifest = await readManifest(join(project.directory, "project.json"));
		const storyMode = storyModeFromManifest(manifest);
		assertProjectResource(context.cwd, project.directory, storyMode === "long" ? "workflow:long-v1" : "workflow:short-v1");
		const requirements = normalizeCreationBriefRequirements(params);
		signal?.throwIfAborted();
		if (storyMode === "short") {
			const directionInstructions = await loadNovelDirectionInstructions(context.cwd, project.id);
			signal?.throwIfAborted();
			const sourceSubmission = readNovelCreationSubmission(context, "user-submission");
			return textResult({
				confirmed: true, saved: true, confirmation_source: "user-submission", next_stage: "short_story_direction",
				direction_instructions: directionInstructions,
				next_action: "完整读取 direction_instructions 及 brief.source_submission.messages 原文和补充，同轮生成并展示故事候选；程序已读取方向规则，不需重复加载同一文件。未填项自动补充，未填平台随机选择，明确要求待定的项保持开放。不弹需求确认，不等补齐表格。优先联网了解题材与公开背景，不照抄。候选展示后等待用户选择，不代选或进入大纲。",
				...(await saveConfirmedCreationBrief({ cwd: context.cwd, projectId: project.id, requirements, sourceSubmission })),
			});
		}
		if (!context.hasUI) {
			return textResult({
				project_id: project.id,
				confirmed: false,
				saved: false,
				reason: "dialog_ui_unavailable",
				next_action: "request natural-language confirmation and stop; do not design story candidates",
			});
		}

		const directionInstructions = await loadNovelDirectionInstructions(context.cwd, project.id);
		signal?.throwIfAborted();
		const sourceSubmission = readNovelCreationSubmission(context, "interactive-confirmation");
		const confirmed = await context.ui.confirm(
			"确认小说创作需求",
			creationBriefConfirmationMessage(manifest.title, requirements),
			{ signal },
		);
		if (!confirmed) {
			return textResult({
				project_id: project.id,
				confirmed: false,
				saved: false,
				reason: "user_cancelled_or_closed",
				next_action: "ask what should be revised and stop; do not design story candidates",
			});
		}

		signal?.throwIfAborted();
		if (JSON.stringify(readNovelCreationSubmission(context, "interactive-confirmation")) !== JSON.stringify(sourceSubmission)) {
			throw new Error("确认期间用户需求已变化，请读取最新要求后重新确认；未保存旧摘要。");
		}
		return textResult({
			confirmed: true,
			saved: true,
			confirmation_source: "interactive-confirmation",
			next_stage: "novel_story_innovation",
			direction_instructions: directionInstructions,
			next_action: "完整读取 direction_instructions、brief.source_submission.messages 用户原文及补充和已确认 requirements，直接构思并保存、展示五个方向，不检查、评分或淘汰；不以摘要替代原文，不重复加载已返回的规则。未填项合理补充，用户已填平台和硬性要求优先；优先联网了解题材与公开背景，不照抄。完整展示候选后等待用户选择，不代选或进入后续阶段。",
			...(await saveConfirmedCreationBrief({
				cwd: context.cwd,
				projectId: project.id,
				requirements,
				sourceSubmission,
			})),
		});
	},
});

const saveNovelArtifact = defineTool({
	name: "save_novel_artifact",
	label: "保存小说项目产物",
	description:
		"新版短篇全文大纲和章纲由程序管理版本与零学习回执：首次保存或修改只需提交完整content和chapter（章纲），可省略version和evidenceReceiptIds；相同当前内容重复提交复用原版本，内容变化新建版本并保留旧稿。已提供的回执仍核对来源，不会绕过学习采用决定、独立审稿或确认。实际版本见返回version及path。" +
		"按项目 story_mode 保存对应产物，长短篇不可交叉保存，覆盖前保留历史副本。长短篇原生生成稿都必须用 generate_novel_prose 返回的 preparationId、attemptId、sha256 组成 proseSource，并明确 chapter/version；保存器直接读取已校验的完整工作稿和原生证据回执，不要求模型重抄正文，proseSource 与 content 互斥。对已存在原生短篇准备的章节，content-only 保存会 fail closed，不能通过改 version 绕过；明确的用户导入和 revise_novel_prose 修订入口仍按各自校验流程执行。短篇先规划全文，再写入大纲的故事导语部分；short_full_outline 保存后自动同步独立导语文件，不另行保存 short_story_lead。新版短篇全文大纲和章纲使用 short-planning-v2 标记与对应检索回执，允许零学习；选中证据逐项用 shortLearningDecisions 记录 adopt/retain/not-applicable 和理由，记录不进入故事正文。新 v2 正文只需当前有效 pre_draft 准备，允许显式零学习，不强制 post_draft、作品数量或 shortProseQualityAudit；该审计字段只供历史协议兼容。已保存稿局部修订使用 revise_novel_prose 与 commit_novel_prose_revision，不重新消费初稿回执。受管理稿不能回退版本、覆盖当前正文或绕过新稿复审。短篇方向合同使用 save_short_premise_contract，不传手写 JSON。校验失败保留恢复稿，先按错误局部修正，不连续整篇重写。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		artifactType: Type.Union(GENERIC_ARTIFACT_TYPES.map((value) => Type.Literal(value))),
		content: Type.Optional(Type.String({ minLength: 1 })),
		proseSource: Type.Optional(Type.Object({
			preparationId: Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$" }),
			attemptId: Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$" }),
			sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
		}, { additionalProperties: false })),
		volume: Type.Optional(Type.Integer({ minimum: 1 })),
		chapter: Type.Optional(Type.Integer({ minimum: 1 })),
		version: Type.Optional(Type.Integer({ minimum: 1 })),
		evidenceReceiptIds: Type.Optional(Type.Array(Type.String({ minLength: 36, maxLength: 36 }), { minItems: 1, maxItems: 2 })),
		shortLearningDecisions: Type.Optional(Type.Array(Type.Object({ evidenceId: Type.String({ minLength: 1 }), decision: Type.Union([Type.Literal("adopt"), Type.Literal("retain"), Type.Literal("not-applicable")]), reason: Type.String({ minLength: 1 }) }), { maxItems: 24 })),
		shortProseQualityAudit: Type.Optional(Type.Object({
			causalFingerprint: Type.Object({
				startingState: Type.String({ minLength: 1 }),
				trigger: Type.String({ minLength: 1 }),
				protagonistChoice: Type.String({ minLength: 1 }),
				opponentCounteraction: Type.String({ minLength: 1 }),
				tacticChange: Type.String({ minLength: 1 }),
				realCost: Type.String({ minLength: 1 }),
				irreversibleResult: Type.String({ minLength: 1 }),
			}),
			conflictBeats: Type.Array(Type.Object({
				quote: Type.String({ minLength: 1 }),
				protagonistGoal: Type.String({ minLength: 1 }),
				opponentGoalAndAction: Type.String({ minLength: 1 }),
				changedResult: Type.String({ minLength: 1 }),
			}), { minItems: 2 }),
			emotionBeats: Type.Array(Type.Object({
				quote: Type.String({ minLength: 1 }),
				hiddenEmotion: Type.String({ minLength: 1 }),
				counterpartResponse: Type.String({ minLength: 1 }),
				changedChoice: Type.String({ minLength: 1 }),
			}), { minItems: 3 }),
			sceneMotionBeats: Type.Array(Type.Object({
				quote: Type.String({ minLength: 1 }),
				physicalAction: Type.String({ minLength: 1 }),
				environmentOrCounterpartResponse: Type.String({ minLength: 1 }),
			}), { minItems: 3 }),
			evidenceApplications: Type.Array(Type.Object({
				evidenceId: Type.String({ minLength: 1 }),
				functionUsed: Type.String({ minLength: 1 }),
				originalCarrier: Type.String({ minLength: 1 }),
				evidenceRelationQuote: Type.String({ minLength: 1 }),
				proseEffectQuote: Type.String({ minLength: 1 }),
				discardedCaseElements: Type.Array(Type.String({ minLength: 1 }), { minItems: 2 }),
			}), { minItems: 6 }),
			hook: Type.Optional(Type.Object({
				resultQuote: Type.String({ minLength: 1 }),
				irreversibleChange: Type.String({ minLength: 1 }),
				nextChapterQuestion: Type.String({ minLength: 1 }),
				nextChapterFirstPayoff: Type.String({ minLength: 1 }),
			})),
		})),
	}),
	async execute(_id, params, _signal, _update, context) {
		return textResult(
			await saveArtifact({
				manageShortPlanning: ["short_full_outline", "short_chapter_outline"].includes(params.artifactType)
					&& typeof params.content === "string" && isShortPlanningV2(params.content),
				signal: _signal,
				cwd: context.cwd,
				projectId: params.projectId,
				artifactType: params.artifactType,
				content: params.content,
				proseSource: params.proseSource,
				volume: params.volume,
				chapter: params.chapter,
				version: params.version,
				evidenceReceiptIds: params.evidenceReceiptIds,
				shortLearningDecisions: params.shortLearningDecisions,
				shortProseQualityAudit: params.shortProseQualityAudit,
			}),
		);
	},
});

const saveShortPremiseContractTool = defineTool({
	name: "save_short_premise_contract",
	label: "保存短篇故事方向合同",
	description:
		"结构化保存短篇故事方向候选或用户已经确认的方向。候选展示前可保存 status=draft；用户明确选择、组合或确认后使用 status=confirmed，并提供 selectedCandidateId 与 selectionResult。不要自行拼接 JSON，也不要把 Markdown 传入此工具。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		status: Type.Union([Type.Literal("draft"), Type.Literal("confirmed")]),
		userInputSummary: Type.String({ minLength: 1 }),
		candidateDirections: Type.Array(
			Type.Object({
				candidateId: Type.String({ minLength: 1 }),
				title: Type.String({ minLength: 1 }),
				storyDirection: Type.String({ minLength: 1 }),
			}),
			{ minItems: 3, maxItems: 5 },
		),
		selectedCandidateId: Type.Optional(Type.String({ minLength: 1 })),
		selectionResult: Type.Optional(Type.String({ minLength: 1 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		return textResult(
			await saveShortPremiseContract({
				cwd: context.cwd,
				projectId: params.projectId?.trim(),
				status: params.status,
				userInputSummary: params.userInputSummary,
				candidateDirections: params.candidateDirections,
				selectedCandidateId: params.selectedCandidateId,
				selectionResult: params.selectionResult,
			}),
		);
	},
});

const saveVolumeInnovationTraceTool = defineTool({
	name: "save_volume_innovation_trace",
	label: "保存卷级剧情创新轨迹",
	description:
		"保存当前卷由项目与卷标识确定性派生的事件功能、随机刺激、候选事件、舍弃原因和最终采用事件；独立于卷纲正文保存并自动保留历史副本。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		volume: Type.Integer({ minimum: 1 }),
		volumeId: Type.String({ pattern: "^volume-[0-9]{4,}$", description: "与 volume 一致的规范卷 ID，例如 volume=1 对应 volume-0001。" }),
		startState: Type.String({ minLength: 1 }),
		endState: Type.String({ minLength: 1 }),
		mustDeliver: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
		freeSpace: Type.Array(Type.String({ minLength: 1 })),
		candidateEventFunctionIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
		randomStimuli: Type.Array(
			Type.Object({
				source_type: Type.Union([
					Type.Literal("event_function"),
					Type.Literal("user_trope"),
					Type.Literal("drama_atom"),
					Type.Literal("mutation_operator"),
					Type.Literal("relationship_card"),
					Type.Literal("emotion_card"),
					Type.Literal("model"),
				]),
				source_id: Type.Optional(Type.String({ minLength: 1 })),
				content: Type.String({ minLength: 1 }),
			}),
			{ minItems: 1 },
		),
		candidates: Type.Array(
			Type.Object({
				candidate_id: Type.String({ minLength: 1 }),
				event_function_ids: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
				idea: Type.String({ minLength: 1 }),
				causal_chain: Type.Array(Type.String({ minLength: 1 }), { minItems: 4 }),
				character_choice: Type.String({ minLength: 1 }),
				counterpart_response: Type.String({ minLength: 1 }),
				concrete_result: Type.String({ minLength: 1 }),
				next_entry: Type.String({ minLength: 1 }),
				selected: Type.Boolean(),
				rejection_reason: Type.Optional(Type.String({ minLength: 1 })),
			}),
			{ minItems: 3 },
		),
		selectedEvents: Type.Array(
			Type.Object({
				candidate_id: Type.String({ minLength: 1 }),
				memorable_event: Type.String({ minLength: 1 }),
			}),
			{ minItems: 1, maxItems: 2 },
		),
		version: Type.Optional(Type.Integer({ minimum: 1 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		return textResult(
			await saveVolumeInnovationTrace({
				cwd: context.cwd,
				projectId: params.projectId?.trim(),
				volume: params.volume,
				volumeId: params.volumeId,
				startState: params.startState,
				endState: params.endState,
				mustDeliver: params.mustDeliver,
				freeSpace: params.freeSpace,
				candidateEventFunctionIds: params.candidateEventFunctionIds,
				randomStimuli: params.randomStimuli,
				candidates: params.candidates,
				selectedEvents: params.selectedEvents,
				version: params.version,
			}),
		);
	},
});

const innovationCandidateSchema = Type.Object({
	candidate_id: Type.String({ minLength: 1 }),
	title: Type.String({ minLength: 1 }),
	core_story: Type.String({ minLength: 1, description: "完整故事方向：主角、处境、主要行动与发展。围绕用户要求自主构思。" }),
	continuation_source: Type.String({ minLength: 1, description: "该方向如何持续展开成长篇，按故事实际需要说明。" }),
}, { additionalProperties: false });

const saveStoryInnovationTraceTool = defineTool({
	name: "save_story_innovation_trace",
	label: "保存五个故事方向",
	description: "直接保存并展示五个故事方向，全部可选。只校验保存格式、数量和唯一 ID；不评分、不审计、不淘汰、不要求素材库刺激或改写轮次。保存后等待用户选择。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		candidates: Type.Array(innovationCandidateSchema, { minItems: LONG_INNOVATION_CONTRACT.candidateCount, maxItems: LONG_INNOVATION_CONTRACT.candidateCount }),
	}, { additionalProperties: false }),
	async execute(_id, params, _signal, _update, context) {
		return textResult(await saveStoryInnovationTrace({ ...params, cwd: context.cwd, projectId: params.projectId?.trim() }));
	},
});

const saveStoryCandidateSelectionTool = defineTool({
	name: "save_story_candidate_selection",
	label: "记录用户故事方向选择",
	description:
		"在用户自然语言明确选择一个已展示的长篇候选后，记录候选 ID 和原始选择说明。该确认记录是 Premise 草稿的前置条件；不能代替用户选择，五个已展示方向均可选择。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		candidateId: Type.String({ minLength: 1 }),
		userSelectionText: Type.String({ minLength: 1 }),
	}),
	async execute(_id, params, _signal, _update, context) {
		return textResult(await saveStoryCandidateSelection({ ...params, cwd: context.cwd, projectId: params.projectId?.trim() }));
	},
});

const savePremiseContractTool = defineTool({
	name: "save_premise_contract",
	label: "保存故事创意合同",
	description:
		"把选中的故事创意保存为当前小说项目的 Premise Contract 草稿，或在用户明确确认后将同一草稿确认为 Story Director 的正式输入。保存 draft 时必须提供全部创意字段；确认现有 draft 时只提供 projectId、status=confirmed、userConfirmed=true，已保存创意字段会被原样继承。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		status: Type.Union([Type.Literal("draft"), Type.Literal("confirmed")]),
		userConfirmed: Type.Boolean(),
		candidateId: Type.Optional(Type.String({ minLength: 1 })),
		userHardConstraints: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
		coreStoryIdea: Type.Optional(Type.String({ minLength: 1 })),
		coreCharacters: Type.Optional(Type.String({ minLength: 1 })),
		coreRelationship: Type.Optional(Type.String({ minLength: 1 })),
		coreCausalChain: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 4 })),
		characterWrongChoice: Type.Optional(Type.String({ minLength: 1 })),
		relationshipParadox: Type.Optional(Type.String({ minLength: 1 })),
		coreValueConflict: Type.Optional(Type.Union([
			Type.String({ minLength: 1, description: "单条核心价值冲突；保存为字符串。" }),
			Type.Array(Type.String({ minLength: 1 }), {
				minItems: 1,
				description: "多条核心价值冲突；保存时按中文分号合并为一个字符串。",
			}),
		])),
		highValueStoryFunctions: Type.Optional(Type.Array(
			Type.Object({
				dramatic_function: Type.String({ minLength: 1 }),
				causal_result: Type.String({ minLength: 1 }),
				scene_prototype: Type.String({ minLength: 1 }),
			}),
			{ minItems: 1 },
		)),
		downstreamLockedFacts: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
		downstreamOpenSpace: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
		professionPolicyMode: Type.Optional(Type.Union([
			Type.Literal("core_theme"),
			Type.Literal("tool_only"),
			Type.Literal("none"),
		])),
		professionPolicyStatement: Type.Optional(Type.String({ minLength: 1 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		return textResult(
			await savePremiseContract({
				cwd: context.cwd,
				projectId: params.projectId?.trim(),
				status: params.status,
				userConfirmed: params.userConfirmed,
				candidateId: params.candidateId,
				userHardConstraints: params.userHardConstraints,
				coreStoryIdea: params.coreStoryIdea,
				coreCharacters: params.coreCharacters,
				coreRelationship: params.coreRelationship,
				coreCausalChain: params.coreCausalChain,
				characterWrongChoice: params.characterWrongChoice,
				relationshipParadox: params.relationshipParadox,
				coreValueConflict: params.coreValueConflict,
				highValueStoryFunctions: params.highValueStoryFunctions,
				downstreamLockedFacts: params.downstreamLockedFacts,
				downstreamOpenSpace: params.downstreamOpenSpace,
				professionPolicyMode: params.professionPolicyMode,
				professionPolicyStatement: params.professionPolicyStatement,
			}),
		);
	},
});

const readPremiseContractTool = defineTool({
	name: "read_premise_contract",
	label: "读取故事创意合同",
	description:
		"读取当前小说项目的 Premise Contract，并明确它是否已确认、是否可作为 Story Director、Outline 或 Volume 的正式输入；没有合同的历史项目会返回兼容状态。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		const root = projectsRoot(context.cwd);
		const project = await resolveProject(root, params.projectId?.trim());
		const manifest = await readManifest(join(project.directory, "project.json"));
		assertProjectResource(context.cwd, project.directory, "artifact-contract:long-v1");
		const contract = await readPremiseContract(project.directory);
		const legacyProject = manifest.premise_contract_required !== true;
		if (!contract) {
			return textResult({
				project_id: project.id,
				project_directory: project.directory,
				legacy_project: legacyProject,
				premise_contract_required: !legacyProject,
				ready_for_story_director: legacyProject,
				ready_for_outline: false,
				ready_for_volume: legacyProject,
				status: "missing",
				reason: legacyProject
					? "Historical project without a premise contract; legacy Story Director input remains allowed."
					: "New project requires a confirmed premise contract before Story Director can run.",
			});
		}
		return textResult({
			project_id: project.id,
			project_directory: project.directory,
			legacy_project: legacyProject,
			premise_contract_required: !legacyProject,
			ready_for_story_director: contract.status === "confirmed",
			ready_for_outline: contract.status === "confirmed",
			ready_for_volume: contract.status === "confirmed",
			status: contract.status,
			contract,
			...(contract.status === "draft"
				? { reason: "Premise Contract is still a draft; obtain explicit user confirmation before Story Director." }
				: {}),
		});
	},
});

function createBeginNovelOutlineCaptureTool(setPendingCapture: (capture: PendingOutlineCapture) => void) {
	return defineTool({
		name: "begin_novel_outline_capture",
		label: "准备一次性保存完整大纲",
		description:
			"在输出内部全书大纲或投稿大纲前调用。调用后把完整大纲作为普通回复一次性输出，并用返回的隐藏标记包住每份大纲；扩展会在回复完整结束后自动原子保存，避免把长篇全文再次放进工具参数。",
		parameters: Type.Object({
			projectId: Type.Optional(Type.String({ minLength: 1 })),
			artifactTypes: Type.Array(
				Type.Union(OUTLINE_CAPTURE_ARTIFACT_TYPES.map((value) => Type.Literal(value))),
				{ minItems: 1, maxItems: OUTLINE_CAPTURE_ARTIFACT_TYPES.length, uniqueItems: true },
			),
		}),
		async execute(_id, params, _signal, _update, context) {
			const root = projectsRoot(context.cwd);
			const project = await resolveProject(root, params.projectId?.trim());
			assertProjectResource(context.cwd, project.directory, "skill:novel-outline-planner");
			const captureId = randomUUID();
			const recoveryPath = resolve(project.directory, "planning", ".recovery", `outline-${captureId}.md`);
			assertWithin(project.directory, recoveryPath);
			const artifactTypes = [...params.artifactTypes];
			setPendingCapture({
				captureId,
				cwd: context.cwd,
				projectId: project.id,
				projectDirectory: project.directory,
				artifactTypes,
				recoveryPath,
				lastRecoveryCharacters: 0,
			});

			return textResult({
				capture_id: captureId,
				project_id: project.id,
				mode: "single_response_auto_save",
				artifacts: artifactTypes.map((type) => ({
					artifact_type: type,
					start_marker: outlineCaptureStartMarker(type),
					end_marker: outlineCaptureEndMarker(type),
					path: resolve(project.directory, artifactRelativePath(type)),
				})),
				recovery_path: recoveryPath,
				instruction:
					"现在直接输出完整大纲正文。每份正文必须放在对应 start_marker 与 end_marker 之间；不要再调用 save_novel_artifact。",
			});
		},
	});
}

const listNovelProjects = defineTool({
	name: "list_novel_projects",
	label: "列出小说项目",
	description: "列出当前工作区 novel-projects 下已经初始化的小说项目。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		const root = projectsRoot(context.cwd);
		if (!(await exists(root))) return textResult({ projects_root: root, projects: [] });
		if (params.projectId?.trim()) {
			const project = await resolveProject(root, params.projectId.trim());
			const manifest = await readManifest(join(project.directory, "project.json"));
			return textResult({ projects_root: root, projects: [{ ...manifest, story_mode: storyModeFromManifest(manifest) }] });
		}
		const projects: ProjectManifest[] = [];
		for (const entry of await readdir(root, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const manifestPath = join(root, entry.name, "project.json");
			if (!(await exists(manifestPath))) continue;
			const manifest = await readManifest(manifestPath);
			projects.push({ ...manifest, story_mode: storyModeFromManifest(manifest) });
		}
		projects.sort((left, right) => right.updated_at.localeCompare(left.updated_at));
		return textResult({ projects_root: root, projects });
	},
});

export default function novelProjectExtension(pi: ExtensionAPI) {
	pi.registerTool(defineTool({
		name: "commit_novel_prose_revision",
		label: "提交已校验的局部修订",
		description: "提交 revise_novel_prose 返回的工作修订，创建新草稿版本并保留父稿。再次校验当前稿/上游/口吻及完整新稿，旧审稿与导出不可放行新稿；不需要再次消费初稿学习回执。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), revisionId: Type.String({ pattern: "^[a-f0-9-]{36}$" }) }),
		async execute(_id, params, _signal, _update, context) {
			return textResult(await saveNovelProseRevision({ ...params, workspaceRoot: context.cwd }));
		},
	}));
	let pendingOutlineCapture: PendingOutlineCapture | null = null;
	let recoveryWrite: Promise<void> = Promise.resolve();
	const beginNovelOutlineCapture = createBeginNovelOutlineCaptureTool((capture) => {
		recoveryWrite = Promise.resolve();
		pendingOutlineCapture = capture;
	});

	pi.on("message_update", async (event, context) => {
		const capture = pendingOutlineCapture;
		if (!capture || resolve(context.cwd) !== resolve(capture.cwd)) return;
		const text = assistantText(event.message);
		if (!text || !capture.artifactTypes.some((type) => text.includes(outlineCaptureStartMarker(type)))) return;
		if (text.length - capture.lastRecoveryCharacters < RECOVERY_SNAPSHOT_INTERVAL) return;
		capture.lastRecoveryCharacters = text.length;
		recoveryWrite = recoveryWrite.catch(() => undefined).then(() => writeCaptureRecovery(capture, text));
		await recoveryWrite;
	});

	pi.on("message_end", async (event, context) => {
		const capture = pendingOutlineCapture;
		if (!capture || resolve(context.cwd) !== resolve(capture.cwd)) return;
		const text = assistantText(event.message);
		if (text === null) return;
		if (!capture.artifactTypes.some((type) => text.includes(outlineCaptureStartMarker(type)))) {
			if (hasToolCall(event.message)) return;
			await writeCaptureRecovery(capture, text);
			pendingOutlineCapture = null;
			context.ui.notify(`大纲输出缺少保存标记，已保留恢复稿：${capture.recoveryPath}`, "error");
			return;
		}

		const artifacts = capturedOutlineArtifacts(text, capture.artifactTypes);
		if (!artifacts) {
			await recoveryWrite.catch(() => undefined);
			await writeCaptureRecovery(capture, text);
			pendingOutlineCapture = null;
			context.ui.notify(`大纲输出在完成前中断，已保留恢复稿：${capture.recoveryPath}`, "error");
			return;
		}

		try {
			await recoveryWrite.catch(() => undefined);
			const saved: Array<{ path: string }> = [];
			for (const type of capture.artifactTypes) {
				const content = artifacts.get(type);
				if (!content) throw new Error(`missing captured content for ${type}`);
				validateCapturedOutline(type, content);
				saved.push(
					await saveArtifact({
						cwd: capture.cwd,
						projectId: capture.projectId,
						artifactType: type,
						content,
					}),
				);
			}
			await rm(capture.recoveryPath, { force: true });
			pendingOutlineCapture = null;
			context.ui.notify(`完整大纲已保存：${saved.map((item) => item.path).join("；")}`, "info");
		} catch (error) {
			await writeCaptureRecovery(capture, text);
			pendingOutlineCapture = null;
			const message = error instanceof Error ? error.message : String(error);
			context.ui.notify(`大纲自动保存失败：${message}；恢复稿：${capture.recoveryPath}`, "error");
		}
	});

	pi.registerTool(initializeNovelProject);
	pi.registerTool(confirmNovelCreationBriefTool);
	pi.registerTool(saveShortPremiseContractTool);
	pi.registerTool(saveNovelArtifact);
	pi.registerTool(saveStoryInnovationTraceTool);
	pi.registerTool(saveStoryCandidateSelectionTool);
	pi.registerTool(saveVolumeInnovationTraceTool);
	pi.registerTool(savePremiseContractTool);
	pi.registerTool(readPremiseContractTool);
	pi.registerTool(beginNovelOutlineCapture);
	pi.registerTool(listNovelProjects);
}

