import { auditLearningReports } from "../../../learning/scripts/creation-evidence-store.mjs";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(fileURLToPath(new URL("../../../../../", import.meta.url)));
const sourceRoot = resolve(workspaceRoot, "短篇学习");
const learningRoot = resolve(workspaceRoot, "novel-domains", "short-form", "learning");
const corpusManifestPath = resolve(learningRoot, "corpus-manifest.jsonl");
const learningStatePath = resolve(learningRoot, "learning-state.json");
const learnerRoot = resolve(learningRoot, "short-story-learner");
const learnerManifestPath = resolve(learnerRoot, "learner-manifest.jsonl");
const learnerStatePath = resolve(learnerRoot, "learner-state.json");
const batchAuditPath = resolve(learnerRoot, "latest-batch-audit.json");
const corpusRoot = resolve(learningRoot, "corpus");
const viewsRoot = resolve(learningRoot, "views");
const casesRoot = resolve(learningRoot, "cases");
const focusedRoot = resolve(learningRoot, "focused-incremental", "studies");
const finalRoot = resolve(learningRoot, "final-completion", "studies");
const focusedManifestPath = resolve(learningRoot, "focused-incremental", "study-manifest.jsonl");
const finalManifestPath = resolve(learningRoot, "final-completion", "study-manifest.jsonl");
const supportedCandidateExtensions = new Set([".txt", ".md", ".text"]);

function parseArguments(values) {
	const command = values[0];
	if (!command || command.startsWith("--")) throw new Error("command is required");
	const options = new Map();
	for (let index = 1; index < values.length; index += 1) {
		const token = values[index];
		if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
		const key = token.slice(2).replaceAll("-", "_");
		const next = values[index + 1];
		const value = !next || next.startsWith("--") ? "true" : next;
		if (value !== "true") index += 1;
		const current = options.get(key) ?? [];
		current.push(value);
		options.set(key, current);
	}
	return { command, options };
}

function one(options, key, fallback) {
	const values = options.get(key);
	return values?.at(-1) ?? fallback;
}

function many(options, key) {
	return (options.get(key) ?? []).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
}

function flag(options, key) {
	return one(options, key, "false") === "true";
}

function isWithin(parent, child) {
	const pathFromParent = relative(parent, child);
	return pathFromParent === "" || (!pathFromParent.startsWith("..") && !isAbsolute(pathFromParent));
}

function toWorkspacePath(path) {
	return relative(workspaceRoot, path).replaceAll("\\", "/");
}

function sha256(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

async function exists(path) {
	try {
		return (await stat(path)).isFile();
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return false;
		throw error;
	}
}

async function readJsonLines(path) {
	if (!(await exists(path))) return [];
	return (await readFile(path, "utf8")).split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
}

async function writeAtomic(path, content) {
	await mkdir(dirname(path), { recursive: true });
	const temporary = `${path}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
	await writeFile(temporary, content, "utf8");
	await rename(temporary, path);
}

async function writeJsonLines(path, rows) {
	await writeAtomic(path, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
}

function decode(bytes) {
	try {
		return { encoding: "utf8", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/u, "") };
	} catch {
		return { encoding: "gb18030", text: new TextDecoder("gb18030", { fatal: true }).decode(bytes).replace(/^\uFEFF/u, "") };
	}
}

function numberedView(text) {
	let paragraph = 0;
	return text.split(/\r?\n/u).map((line) => {
		if (!line.trim()) return "";
		paragraph += 1;
		return `[P${String(paragraph).padStart(4, "0")}] ${line}`;
	}).join("\n");
}

function preliminaryChapterCandidates(view) {
	const candidates = [];
	for (const line of view.split(/\r?\n/u)) {
		const located = line.match(/^\[P(?<paragraph>[0-9]{4})\]\s(?<text>.*)$/u);
		if (!located) continue;
		const marker = located.groups.text.match(/^\s*(?:#{1,6}\s*)?(?:第\s*[0-9一二三四五六七八九十百零〇两]+\s*章|[0-9]{1,3}\s*[、.．])\s*$/u);
		if (!marker) continue;
		candidates.push({ paragraph_id: `P${located.groups.paragraph}`, marker_text: located.groups.text.trim() });
	}
	return candidates;
}

async function walkFiles(root) {
	const files = [];
	for (const entry of await readdir(root, { withFileTypes: true })) {
		const path = resolve(root, entry.name);
		if (entry.isDirectory()) files.push(...await walkFiles(path));
		else if (entry.isFile()) files.push(path);
	}
	return files;
}

async function sourceInventory() {
	const corpusRows = await readJsonLines(corpusManifestPath);
	const byHash = new Map(corpusRows.map((row) => [row.raw_sha256, row]));
	const byPath = new Map(corpusRows.map((row) => [row.source_relative_path, row]));
	const seenNewHashes = new Map();
	const items = [];
	for (const path of (await walkFiles(sourceRoot)).sort((left, right) => left.localeCompare(right, "zh-CN"))) {
		const bytes = await readFile(path);
		const hash = sha256(bytes);
		const workspacePath = toWorkspacePath(path);
		const existingHash = byHash.get(hash);
		const existingPath = byPath.get(workspacePath);
		let status;
		if (existingHash) status = "existing_by_hash";
		else if (existingPath) status = "changed_existing_path";
		else if (!supportedCandidateExtensions.has(extname(path).toLocaleLowerCase())) status = "auxiliary_or_unsupported";
		else if (seenNewHashes.has(hash)) status = "duplicate_unregistered_hash";
		else status = "needs_source_review";
		if (!seenNewHashes.has(hash)) seenNewHashes.set(hash, workspacePath);
		items.push({
			path: workspacePath,
			filename: basename(path),
			bytes: bytes.length,
			raw_sha256: hash,
			status,
			existing_work_id: existingHash?.work_id ?? existingPath?.work_id ?? null,
			duplicate_of: status === "duplicate_unregistered_hash" ? seenNewHashes.get(hash) : null,
		});
	}
	return { corpusRows, items };
}

async function audit() {
	const inventory = await sourceInventory();
	return {
		schema_version: "short-story-learner-source-audit-v1",
		domain: "short",
		source_root: toWorkspacePath(sourceRoot),
		registered_works: inventory.corpusRows.length,
		files_scanned: inventory.items.length,
		counts: Object.fromEntries([...new Set(inventory.items.map((item) => item.status))].sort().map((status) => [status, inventory.items.filter((item) => item.status === status).length])),
		items: inventory.items,
	};
}

function acceptedSourcePath(value) {
	const direct = resolve(workspaceRoot, value);
	const underSource = resolve(sourceRoot, value);
	const path = isWithin(sourceRoot, direct) ? direct : underSource;
	if (!isWithin(sourceRoot, path)) throw new Error(`accepted source escapes source root: ${value}`);
	return path;
}

async function updateLearningState(rows) {
	const completed = rows.filter((row) => row.case_status === "completed").length;
	const failed = rows.filter((row) => row.case_status === "failed").length;
	await writeAtomic(learningStatePath, `${JSON.stringify({
		schema_version: "short-learning-state-v1",
		domain: "short",
		phase: completed === rows.length ? "case_validation" : "case_learning",
		source_directory: toWorkspacePath(sourceRoot),
		accepted_story_samples: rows.length,
		completed_cases: completed,
		failed_cases: failed,
		pending_cases: rows.length - completed - failed,
		active_cases: rows.filter((row) => row.case_status === "in_progress").map((row) => row.work_id),
		formal_knowledge_created: false,
		formal_classification_created: false,
		shared_writes: false,
		updated_at: new Date().toISOString(),
	}, null, 2)}\n`);
}

async function prepare(options) {
	const accepted = many(options, "accept");
	if (accepted.length === 0) throw new Error("prepare requires at least one --accept <path>");
	const rows = await readJsonLines(corpusManifestPath);
	const byHash = new Map(rows.map((row) => [row.raw_sha256, row]));
	let nextId = Math.max(0, ...rows.map((row) => Number(String(row.work_id).slice(6))).filter(Number.isFinite)) + 1;
	const prepared = [];
	const skipped = [];
	for (const value of accepted) {
		const path = acceptedSourcePath(value);
		if (!(await exists(path))) throw new Error(`accepted source does not exist: ${value}`);
		const bytes = await readFile(path);
		const hash = sha256(bytes);
		const existing = byHash.get(hash);
		if (existing) {
			skipped.push({ path: toWorkspacePath(path), work_id: existing.work_id, reason: "already_registered_by_hash" });
			continue;
		}
		const workId = `SHORT-${String(nextId).padStart(3, "0")}`;
		nextId += 1;
		const { encoding, text } = decode(bytes);
		const view = `${numberedView(text)}\n`;
		const corpusPath = resolve(corpusRoot, `${workId}.txt`);
		const viewPath = resolve(viewsRoot, `${workId}-numbered.txt`);
		await writeAtomic(corpusPath, text.endsWith("\n") ? text : `${text}\n`);
		await writeAtomic(viewPath, view);
		const row = {
			schema_version: "short-corpus-item-v1",
			domain: "short",
			scope: "short_only",
			transferable: false,
			work_id: workId,
			source_role: "story_text",
			source_review: "accepted_as_narrative_work",
			source_audit_status: "needs_metadata_confirmation",
			source_file: basename(path),
			source_relative_path: toWorkspacePath(path),
			raw_sha256: hash,
			source_bytes: bytes.length,
			source_encoding: encoding,
			decoded_characters: text.length,
			visible_non_whitespace_characters: text.replace(/\s/gu, "").length,
			line_count: text.split(/\r?\n/u).length,
			preliminary_chapter_candidates: preliminaryChapterCandidates(view),
			chapter_boundary_status: "needs_source_audit",
			completeness_status: "needs_source_audit",
			corpus_path: toWorkspacePath(corpusPath),
			numbered_view_path: toWorkspacePath(viewPath),
			case_status: "pending",
			focused_status: "blocked_by_stage_a",
			final_status: "blocked_by_stage_b",
			registered_by: "short-story-learner",
			registered_at: new Date().toISOString(),
		};
		rows.push(row);
		byHash.set(hash, row);
		prepared.push({ work_id: workId, path: row.source_relative_path, preliminary_chapter_candidates: row.preliminary_chapter_candidates });
	}
	rows.sort((left, right) => left.work_id.localeCompare(right.work_id));
	await writeJsonLines(corpusManifestPath, rows);
	await updateLearningState(rows);
	return { domain: "short", prepared, skipped, next_step: "Read each numbered view, then run confirm-source with audited metadata and real chapter boundaries." };
}

function parseBoundaries(value) {
	if (!value) return [];
	return value.split(";").map((part, index) => {
		const match = part.trim().match(/^(P[0-9]{4})=(.+)$/u);
		if (!match) throw new Error(`invalid chapter boundary: ${part}`);
		return { ordinal: index + 1, paragraph_id: match[1], original_label: match[2].trim(), display_label: match[2].trim() };
	});
}

async function confirmSource(options) {
	const workId = one(options, "id");
	if (!workId) throw new Error("confirm-source requires --id SHORT-###");
	const rows = await readJsonLines(corpusManifestPath);
	const row = rows.find((item) => item.work_id === workId);
	if (!row) throw new Error(`unknown work ID: ${workId}`);
	const completeness = one(options, "completeness");
	if (!new Set(["complete", "incomplete", "uncertain"]).has(completeness)) {
		throw new Error("--completeness must be complete, incomplete, or uncertain");
	}
	const narrativePerson = one(options, "narrative_person", "uncertain");
	const mainCharacters = many(options, "main_characters");
	const noChapters = flag(options, "no_chapters");
	const boundaries = parseBoundaries(one(options, "chapter_boundaries"));
	if (noChapters === (boundaries.length > 0)) throw new Error("provide exactly one of --no-chapters or --chapter-boundaries");
	const view = await readFile(resolve(workspaceRoot, row.numbered_view_path), "utf8");
	const available = new Set([...view.matchAll(/^\[P([0-9]{4})\]/gmu)].map((match) => `P${match[1]}`));
	for (const boundary of boundaries) {
		if (!available.has(boundary.paragraph_id)) throw new Error(`chapter boundary does not exist in view: ${boundary.paragraph_id}`);
	}
	row.source_audit_status = "completed";
	row.completeness_status = completeness;
	row.narrative_person = narrativePerson;
	row.main_characters = mainCharacters;
	row.has_real_chapters = boundaries.length > 0;
	row.real_chapter_count = boundaries.length;
	row.chapter_count = boundaries.length;
	row.chapter_boundary_basis = boundaries.length > 0 ? "human_audited_real_markers" : "source_has_no_real_chapter_boundary";
	row.chapter_boundaries = boundaries;
	row.chapter_boundary_status = "audited";
	row.source_audit_completed_at = new Date().toISOString();
	delete row.preliminary_chapter_candidates;
	await writeJsonLines(corpusManifestPath, rows);
	return { work_id: workId, source_audit_status: row.source_audit_status, completeness_status: completeness, has_real_chapters: row.has_real_chapters, real_chapter_count: row.real_chapter_count };
}

function evidenceFacts(content, maximumParagraph) {
	const references = [...content.matchAll(/\[P([0-9]{4})(?:-P([0-9]{4}))?\]/gu)];
	const errors = [];
	for (const reference of references) {
		const start = Number(reference[1]);
		const end = Number(reference[2] ?? reference[1]);
		if (start < 1 || end < start || end > maximumParagraph) errors.push(`evidence_out_of_range:${reference[0]}/${maximumParagraph}`);
	}
	return { count: references.length, errors };
}

function universalClaimErrors(content) {
	const errors = [];
	for (const phrase of ["短篇应该", "短篇必须", "所有短篇都", "优秀短篇通常", "短篇小说必须"]) {
		if (content.includes(phrase)) errors.push(`forbidden_universal_claim:${phrase}`);
	}
	return errors;
}

function validateStageA(content, workId, maximumParagraph) {
	const errors = [];
	if (!content.startsWith(`# ${workId} Case`)) errors.push("case_title_missing");
	for (const requirement of [
		["基础事实", /基础事实/u],
		["一句话与核心故事", /一句话故事[\s\S]*核心故事|核心故事[\s\S]*一句话故事/u],
		["Event链", /事件链|Event\s*Chain/iu],
		["结构", /结构变化|实际结构/u],
		["冲突链", /冲突链/u],
		["悬念与Hook", /悬念[\s\S]*钩子|钩子[\s\S]*悬念|Hook/iu],
		["反转", /反转/u],
		["伏笔", /伏笔/u],
		["情绪", /情绪链/u],
		["爽虐磕反差", /爽点[\s\S]*虐点|虐点[\s\S]*爽点/u],
		["人物与关系", /人物与关系/u],
		["语言表达", /人物语言|语言表达/u],
		["高潮与结尾", /高潮[\s\S]*结尾/u],
		["不确定性", /uncertain|unavailable/iu],
	]) if (!requirement[1].test(content)) errors.push(`case_section_missing:${requirement[0]}`);
	if ((content.match(/^### E[0-9]+/gmu) ?? []).length === 0) errors.push("event_chain_missing_concrete_events");
	const evidence = evidenceFacts(content, maximumParagraph);
	if (evidence.count < 20) errors.push(`case_evidence_insufficient:${evidence.count}/20`);
	return [...errors, ...evidence.errors, ...universalClaimErrors(content)];
}

function validateStageB(content, workId, maximumParagraph, boundary) {
	const errors = [];
	if (!content.startsWith(`# ${workId} Focused Incremental Study`)) errors.push("focused_title_missing");
	for (const phrase of ["Opening Hook Study", "冲突", "情绪", "具体怎么表达", "本书总览", "模板化"]) {
		if (!content.includes(phrase)) errors.push(`focused_section_missing:${phrase}`);
	}
	if (boundary.hasRealChapters) {
		const chapters = (content.match(/^### 第.+章(?:（[^\r\n]+）)?\s*$/gmu) ?? []).length;
		if (chapters !== boundary.count) errors.push(`focused_chapter_count:${chapters}/${boundary.count}`);
		const hooks = (content.match(/^【章末Hook】$/gmu) ?? []).length;
		if (hooks !== boundary.count) errors.push(`chapter_end_hook_count:${hooks}/${boundary.count}`);
	} else {
		if (!content.includes("chapter_end_hook = unavailable")) errors.push("chapter_end_hook_unavailable_missing");
		if (!/Scene[- ]End Hook|Scene Hook/iu.test(content)) errors.push("scene_hook_study_missing");
	}
	const evidence = evidenceFacts(content, maximumParagraph);
	if (evidence.count < 30) errors.push(`focused_evidence_insufficient:${evidence.count}/30`);
	return [...errors, ...evidence.errors, ...universalClaimErrors(content)];
}

function validateStageC(content, workId, maximumParagraph, boundary) {
	const errors = [];
	if (!content.startsWith(`# ${workId} Final Completion Study`)) errors.push("final_title_missing");
	for (const phrase of ["【爽点与兑现】", "全书爽点", "【节奏与起承转合】", "Rhythm Study", "起承转合还原", "【真实章纲学习】"]) {
		if (!content.includes(phrase)) errors.push(`final_section_missing:${phrase}`);
	}
	if (boundary.hasRealChapters) {
		const chapters = (content.match(/^### 第.+章(?:（[^\r\n]+）)?\s*反推章纲\s*$/gmu) ?? []).length;
		if (chapters !== boundary.count) errors.push(`outline_chapter_count:${chapters}/${boundary.count}`);
		for (const field of ["核心事件", "人物弧光|人物变化", "场景与节奏", "功能与钩子"]) {
			const pattern = new RegExp(`^(?:#{1,6}\\s*)?(?:\\*\\*)?【(?:${field})】(?:\\*\\*)?\\s*$`, "gmu");
			const count = (content.match(pattern) ?? []).length;
			if (count !== boundary.count) errors.push(`outline_field_count:${field}:${count}/${boundary.count}`);
		}
		if (!content.includes("Chapter Outline Study")) errors.push("chapter_outline_study_missing");
	} else {
		if (!content.includes("Chapter Outline = unavailable") && !content.includes("chapter_outline = unavailable")) errors.push("chapter_outline_unavailable_missing");
		if (!content.includes("source_has_no_real_chapter_boundary")) errors.push("chapter_outline_reason_missing");
		if (!/Scene\s*Unit/iu.test(content)) errors.push("scene_unit_missing");
	}
	const evidence = evidenceFacts(content, maximumParagraph);
	if (evidence.count < 30) errors.push(`final_evidence_insufficient:${evidence.count}/30`);
	return [...errors, ...evidence.errors, ...universalClaimErrors(content)];
}

async function boundaryFor(row, focusedById) {
	if (typeof row.has_real_chapters === "boolean" && Number.isInteger(row.real_chapter_count)) {
		return { audited: row.chapter_boundary_status === "audited" || row.chapter_boundary_basis?.startsWith("human_audited"), hasRealChapters: row.has_real_chapters, count: row.real_chapter_count };
	}
	const focused = focusedById.get(row.work_id);
	if (focused) return { audited: true, hasRealChapters: focused.has_real_chapters, count: focused.real_chapter_count };
	return { audited: false, hasRealChapters: false, count: 0 };
}

async function deriveRows() {
	const [corpusRows, focusedRows, finalRows] = await Promise.all([
		readJsonLines(corpusManifestPath),
		readJsonLines(focusedManifestPath),
		readJsonLines(finalManifestPath),
	]);
	const focusedById = new Map(focusedRows.map((row) => [row.work_id, row]));
	const finalById = new Map(finalRows.map((row) => [row.work_id, row]));
	const derived = [];
	for (const row of corpusRows) {
		const viewPath = resolve(workspaceRoot, row.numbered_view_path);
		const view = await readFile(viewPath, "utf8");
		const paragraphs = [...view.matchAll(/^\[P([0-9]{4})\]/gmu)].map((match) => Number(match[1]));
		const maximumParagraph = Math.max(0, ...paragraphs);
		const boundary = await boundaryFor(row, focusedById);
		const paths = {
			case: resolve(casesRoot, `${row.work_id}.md`),
			focused: resolve(focusedRoot, `${row.work_id}.md`),
			final: resolve(finalRoot, `${row.work_id}.md`),
		};
		const artifacts = {};
		for (const [stage, path] of Object.entries(paths)) {
			if (!(await exists(path))) {
				artifacts[stage] = { exists: false, errors: [] };
				continue;
			}
			const content = await readFile(path, "utf8");
			const errors = stage === "case"
				? validateStageA(content, row.work_id, maximumParagraph)
				: stage === "focused"
					? validateStageB(content, row.work_id, maximumParagraph, boundary)
					: validateStageC(content, row.work_id, maximumParagraph, boundary);
			artifacts[stage] = { exists: true, path: toWorkspacePath(path), errors };
		}
		const historical = row.registered_by !== "short-story-learner";
		const legacyFocusedStatus = focusedById.get(row.work_id)?.study_status ?? null;
		const legacyFinalStatus = finalById.get(row.work_id)?.study_status ?? null;
		const stageA = historical
			? row.case_status === "completed" && artifacts.case.exists ? "completed" : "pending"
			: artifacts.case.exists && artifacts.case.errors.length === 0 ? "completed" : artifacts.case.exists ? "failed_validation" : "pending";
		const stageB = stageA !== "completed"
			? "blocked_by_stage_a"
			: historical
				? legacyFocusedStatus === "completed" && artifacts.focused.exists ? "completed" : "pending"
				: artifacts.focused.exists && artifacts.focused.errors.length === 0 ? "completed" : artifacts.focused.exists ? "failed_validation" : "pending";
		const stageC = stageB !== "completed"
			? "blocked_by_stage_b"
			: historical
				? legacyFinalStatus === "completed" && artifacts.final.exists ? "completed" : "pending"
				: artifacts.final.exists && artifacts.final.errors.length === 0 ? "completed" : artifacts.final.exists ? "failed_validation" : "pending";
		derived.push({
			schema_version: "short-story-learner-item-v1",
			domain: "short",
			scope: "short_only",
			transferable: false,
			work_id: row.work_id,
			source_file: row.source_file,
			raw_sha256: row.raw_sha256,
			source_completeness: row.completeness_status,
			chapter_boundary_audited: boundary.audited,
			has_real_chapters: boundary.hasRealChapters,
			real_chapter_count: boundary.count,
			stage_a_status: stageA,
			stage_b_status: stageB,
			stage_c_status: stageC,
			complete: stageC === "completed",
			creation_eligibility: "requires_separate_section_review",
			source_support: "unchecked",
			function_support: "unchecked",
			validation_mode: historical ? "preserve_verified_legacy_completion" : "short_story_learner_v1",
			compatibility_warnings: historical
				? Object.fromEntries(Object.entries(artifacts).map(([stage, artifact]) => [stage, artifact.errors]))
				: {},
			registered_by: row.registered_by ?? "historical_short_learning",
			registered_at: row.registered_at ?? null,
			artifacts,
			legacy_manifest_status: {
				case: row.case_status,
				focused: legacyFocusedStatus,
				final: legacyFinalStatus,
			},
		});
	}
	derived.sort((left, right) => left.work_id.localeCompare(right.work_id));
	return derived;
}

async function persistDerived(rows) {
	await writeJsonLines(learnerManifestPath, rows);
	const failed = rows.filter((row) => [row.stage_a_status, row.stage_b_status, row.stage_c_status].some((status) => status === "failed_validation"));
	await writeAtomic(learnerStatePath, `${JSON.stringify({
		schema_version: "short-story-learner-state-v1",
		domain: "short",
		total_registered_works: rows.length,
		three_stage_completed: rows.filter((row) => row.complete).length,
		stage_a_pending: rows.filter((row) => row.stage_a_status === "pending").length,
		stage_b_pending: rows.filter((row) => row.stage_b_status === "pending").length,
		stage_c_pending: rows.filter((row) => row.stage_c_status === "pending").length,
		failed_validation: failed.map((row) => row.work_id),
		formal_patterns_created: false,
		formal_knowledge_created: false,
		classification_created: false,
		shared_writes: false,
		updated_at: new Date().toISOString(),
	}, null, 2)}\n`);
}

async function validate(options) {
	const requested = new Set(many(options, "ids"));
	const rows = await deriveRows();
	if (requested.size > 0) {
		const unknown = [...requested].filter((id) => !rows.some((row) => row.work_id === id));
		if (unknown.length > 0) throw new Error(`unknown work IDs: ${unknown.join(", ")}`);
	}
	await persistDerived(rows);
	const selected = requested.size > 0 ? rows.filter((row) => requested.has(row.work_id)) : rows;
	return {
		schema_version: "short-story-learner-validation-v1",
		domain: "short",
		validated_works: selected.length,
		three_stage_completed: selected.filter((row) => row.complete).length,
		works: selected,
	};
}

async function schemaCheck(options) {
	const workId = one(options, "id");
	if (!workId) throw new Error("schema-check requires --id SHORT-###");
	const result = await validate({ get: (key) => key === "ids" ? [workId] : undefined });
	const row = result.works[0];
	const coverage = {
		complete_case: row.stage_a_status === "completed",
		conflict_and_emotion_focus: row.stage_b_status === "completed",
		opening_hook: row.stage_b_status === "completed",
		chapter_end_hook: row.stage_b_status === "completed" && (!row.has_real_chapters || row.real_chapter_count > 0),
		hook_payoff: row.stage_b_status === "completed",
		language_expression: row.stage_a_status === "completed" && row.stage_b_status === "completed",
		pleasure_payoff: row.stage_c_status === "completed",
		rhythm: row.stage_c_status === "completed",
		four_phase_structure: row.stage_c_status === "completed",
		reverse_chapter_outline: row.stage_c_status === "completed" && (!row.has_real_chapters || row.real_chapter_count > 0),
	};
	const report = { schema_version: "short-story-learner-schema-check-v1", domain: "short", work_id: workId, coverage, passed: Object.values(coverage).every(Boolean), note: "Schema comparison only; existing artifacts were not regenerated or overwritten." };
	await writeAtomic(resolve(learnerRoot, `schema-check-${workId}.json`), `${JSON.stringify(report, null, 2)}\n`);
	return report;
}

async function batchAudit() {
	const rows = await deriveRows();
	await persistDerived(rows);
	const newRows = rows.filter((row) => row.registered_by === "short-story-learner");
	const failures = rows.filter((row) => [row.stage_a_status, row.stage_b_status, row.stage_c_status].some((status) => status === "failed_validation"));
	const report = {
		schema_version: "short-story-learner-batch-audit-v1",
		domain: "short",
		audited_at: new Date().toISOString(),
		newly_registered: newRows.length,
		new_work_ids: newRows.map((row) => row.work_id),
		new_three_stage_completed: newRows.filter((row) => row.complete).map((row) => row.work_id),
		incomplete_sources: newRows.filter((row) => row.source_completeness === "incomplete" || row.source_completeness === "uncertain").map((row) => row.work_id),
		unmarked_works: newRows.filter((row) => row.chapter_boundary_audited && !row.has_real_chapters).map((row) => row.work_id),
		real_chapters_with_hook_study: newRows.filter((row) => row.stage_b_status === "completed" && row.has_real_chapters).reduce((sum, row) => sum + row.real_chapter_count, 0),
		real_chapters_with_reverse_outline: newRows.filter((row) => row.stage_c_status === "completed" && row.has_real_chapters).reduce((sum, row) => sum + row.real_chapter_count, 0),
		failed_or_insufficient: failures.map((row) => ({ work_id: row.work_id, stage_a: row.stage_a_status, stage_b: row.stage_b_status, stage_c: row.stage_c_status })),
		candidate_findings_created: false,
		formal_patterns_created: false,
		formal_knowledge_created: false,
		classification_created: false,
	};
	await writeAtomic(batchAuditPath, `${JSON.stringify(report, null, 2)}\n`);
	return report;
}

async function main() {
	const { command, options } = parseArguments(process.argv.slice(2));
	let result;
	if (command === "quality-audit") result = await auditLearningReports(workspaceRoot);
	else if (command === "audit") result = await audit();
	else if (command === "prepare") result = await prepare(options);
	else if (command === "confirm-source") result = await confirmSource(options);
	else if (command === "validate") result = await validate(options);
	else if (command === "schema-check") result = await schemaCheck(options);
	else if (command === "batch-audit") result = await batchAudit();
	else throw new Error("commands: quality-audit, audit, prepare, confirm-source, validate, schema-check, batch-audit");
	console.log(JSON.stringify(result, null, 2));
}

try {
	await main();
} catch (error) {
	console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
	process.exitCode = 1;
}
