import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expressionDimensions } from "../../../learning/scripts/expression-metadata.mjs";
import { loadEvidenceSnapshot, readCreationAnalysis } from "../../../learning/scripts/creation-evidence-store.mjs";
import { readCommittedProsePointer } from "../../../../../.pi/scripts/novel-prose-artifacts.mjs";
import { loadShortEvidenceAccess } from "../../../../../.pi/scripts/short-evidence-access.mjs";

const workspaceRoot = resolve(fileURLToPath(new URL("../../../../..", import.meta.url)));
const learningRoot = resolve(workspaceRoot, "novel-domains", "short-form", "learning");
let evidenceIndexPath = resolve(learningRoot, "SHORT-CREATION-EVIDENCE-INDEX.jsonl");
let pointerIndexPath = resolve(learningRoot, "SHORT-CREATION-PROBLEM-INDEX.jsonl");
let activeEvidenceManifest = null;
let evidenceAccess = null;
let currentRetrievalInputs = [];
const corpusManifestPath = resolve(learningRoot, "corpus-manifest.jsonl");
const validStages = new Set(["story-direction", "story-lead", "full-outline", "chapter-outline", "prose", "revision"]);
const retrieverCommands = ["search", "read", "read-groups", "retrieve-full-outline", "retrieve-chapter-outline", "retrieve-prose", "validate", "stats"];
const canonicalSignals = new Set(["原状态", "触发事件", "人物行动", "对方回应", "实际结果", "情绪变化", "信息变化", "关系变化", "节奏变化", "Hook问题"]);
const chapterOutlineBaselineProblems = ["章纲抽象", "单章或单场冲突停滞", "单章或单场情绪平淡", "场景组织松散", "章末没有吸引力"];
const fullOutlineBaselineProblems = ["全文因果松散", "全篇冲突不足", "全篇情绪曲线平", "反转突然", "爽点弱或兑现不足", "节奏拖沓或跳跃", "结局兑现不足"];
const proseBaselineProblems = ["人物语言机械", "场景组织松散", "单章或单场情绪平淡", "单章或单场冲突停滞", "正文表达只剩抽象说明"];
const problemAliases = new Map([
	["冲突不足", { default: "单章或单场冲突停滞", "full-outline": "全篇冲突不足", "story-direction": "全文因果松散" }],
	["冲突密度不足", { default: "单章或单场冲突停滞", "full-outline": "全篇冲突不足", "story-direction": "全文因果松散" }],
	["冲突强度不足", { default: "单章或单场冲突停滞", "full-outline": "全篇冲突不足", "story-direction": "全文因果松散" }],
	["情绪平淡", { default: "单章或单场情绪平淡", "full-outline": "全篇情绪曲线平" }],
	["情绪强度不足", { default: "单章或单场情绪平淡", "full-outline": "全篇情绪曲线平" }],
	["情绪不足", { default: "单章或单场情绪平淡", "full-outline": "全篇情绪曲线平" }],
	["爽点弱", { default: "爽点弱或兑现不足" }],
	["章末Hook弱", { default: "章末没有吸引力" }],
	["章末钩子弱", { default: "章末没有吸引力" }],
	["悬念不足", { default: "章末没有吸引力" }],
]);
const stageOptionalProblems = new Map([
	// Rhythm evidence is a full-outline concern. Models sometimes carry the
	// label into story-lead while asking for opening-rhythm inspiration; ignore
	// only this known cross-stage extra and report it in the result.
	["story-lead", new Set(["节奏拖沓或跳跃"])],
]);
const signalAliases = new Map([
	["状态", "原状态"],
	["原有状态", "原状态"],
	["触发", "触发事件"],
	["行动", "人物行动"],
	["选择", "人物行动"],
	["回应", "对方回应"],
	["反应", "对方回应"],
	["结果", "实际结果"],
	["后果", "实际结果"],
	["代价", "实际结果"],
	["情绪", "情绪变化"],
	["信息", "信息变化"],
	["认知", "信息变化"],
	["关系", "关系变化"],
	["节奏", "节奏变化"],
	["Hook", "Hook问题"],
	["钩子", "Hook问题"],
	["章末问题", "Hook问题"],
]);
const queryStopWords = new Set([
	"人物", "主角", "女主", "男主", "对手", "对方", "故事", "当前", "本章", "下一章", "一章", "全文", "初稿",
	"需要", "通过", "一个", "这个", "那个", "进行", "产生", "发生", "以及", "必须", "采取",
	"冲突", "情绪", "行动", "回应", "结果", "变化", "关系", "信息", "节奏", "场景", "问题", "章末", "开篇", "结局",
	"章节", "内容", "推进", "发展", "叙事", "剧情", "情节", "结构", "铺陈", "演进", "展开", "继续", "后续", "整体", "部分",
	"文本", "写作", "表达", "描写", "塑造", "呈现", "完善", "优化", "丰富", "加强", "提升",
]);
const minimumReceiptQueryCoverage = 0.2;
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
const queryOppositionPattern = /(?:却|但|反而|拒|婉拒|回绝|拒不|反对|否认|驳回|拦|拦下|拦住|夺|逼|逼问|逼签|压|压回|抢|挡|撞|封|封锁|追|追问|反问|抓|推|撕|扣|不肯|不让|不愿|不答应|不接受|不再|试图|阻止|阻断|打断|反制|反击|反抗|对抗|对峙|威胁|隐瞒|争夺|分手|分开|相亲|逼婚|退婚|拆散|毁约|违约|失约|反悔|改口|换人|截断)/u;
const queryResistancePattern = /(?:阻力|限制|期限|误解|拉扯|犹豫|内在选择|环境压力|环境限制|关系拉扯|困境|压力|迟疑|两难|无法|不确定|受限|卡住|僵局)/u;
const queryConsequencePattern = /(?:导致|造成|迫使|因此|代价|失去|暴露|公开|交出|改变|转为|使|让|不得不|必须|无法撤回|再也|决定|结果|确认|认出|认定|点破|揭出|揭开|揭露|曝光|发现|查明|核对|落定|定下|定在|约定|签下|签约|交割|退回|告吹|暴雷|爆发|破产|失效|删除|删掉|恢复|接手|亮相|僵住|撞见|赴约|面对|承担|付出|兑现|落入|落进|送达|收到|安排|进入|走进|当场|当众|终于|最终|被迫|分手|分开|相亲|订婚|结婚|退婚|改口|关系破裂|关系改变|关系落定|身份公开|婚约落定|安排落定|取消)/u;
const queryCausalOperatorTerms = new Set([
	"但是", "反而", "拒绝", "婉拒", "回绝", "拒不", "反对", "驳回", "阻止", "阻断", "打断", "反制", "反击", "反抗", "对抗", "对峙", "威胁", "隐瞒", "否认", "争夺", "不肯", "不让", "不愿", "不答应", "不接受", "不再", "试图", "封锁", "逼问", "逼签", "压回", "追问", "反问", "分手", "分开", "相亲", "逼婚", "退婚", "拆散", "毁约", "违约", "失约", "反悔", "改口", "换人", "截断",
	"阻力", "限制", "期限", "误解", "拉扯", "犹豫", "内在选择", "环境压力", "环境限制", "关系拉扯", "困境", "压力", "迟疑", "两难", "无法", "不确定", "受限", "卡住", "僵局",
	"导致", "造成", "迫使", "因此", "代价", "失去", "暴露", "公开", "交出", "改变", "转为", "不得不", "必须", "无法撤回", "再也", "决定", "结果", "确认", "认出", "认定", "点破", "揭出", "揭开", "揭露", "曝光", "发现", "查明", "核对", "落定", "定下", "定在", "约定", "签下", "签约", "交割", "退回", "告吹", "暴雷", "爆发", "破产", "失效", "删除", "删掉", "恢复", "接手", "亮相", "僵住", "撞见", "赴约", "面对", "承担", "付出", "兑现", "落入", "落进", "送达", "收到", "安排", "进入", "走进", "当场", "当众", "终于", "最终", "被迫", "分手", "分开", "相亲", "订婚", "结婚", "退婚", "改口", "关系破裂", "关系改变", "关系落定", "身份公开", "婚约落定", "安排落定", "取消",
]);
function splitLines(content) {
	const lines = content.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines;
}

function parseArguments(argv) {
	const [command, ...values] = argv;
	const named = {};
	for (let index = 0; index < values.length; index += 2) {
		const key = values[index];
		const value = values[index + 1];
		if (!key?.startsWith("--") || value === undefined) throw new Error("invalid arguments");
		const allowed = new Set(["stage", "project-id", "chapter", "version", "phase", "is-final", "query", "ids", "problems", "signals", "limit", "per-work", "max-total", "draft-path", "policy", "learning", "selection-key", "expression-needs", "source-relative-path", "source-prefix-characters", "include-boundary", "exclude-works", "max-per-work", "with-pairs"]);
		if (!allowed.has(key.slice(2)) || Object.hasOwn(named, key.slice(2).replaceAll("-", "_"))) throw new Error(`unknown or duplicate argument: ${key}`);
		named[key.slice(2).replaceAll("-", "_")] = value;
	}
	return { command, named };
}

function helpResult(command = null) {
	const usage = command
		? `${command} --help or ${command} <options>`
		: "<command> <options>";
	return {
		ok: true,
		command: command ?? "help",
		commands: retrieverCommands,
		usage,
	};
}

function list(value) {
	return String(value ?? "").split(/[，,]/u).map((item) => item.trim()).filter(Boolean);
}

const unspecifiedExpressionNeeds = new Set(["AI感明显", "正文AI感明显", "有AI味", "AI感", "AI味", "有AI感"]);
const isExpressionStage = (stage) => stage === "prose" || stage === "revision";

export function normalizeExpressionNeeds(value = []) {
	if (!Array.isArray(value) || value.length > 6 || value.some((need) => typeof need !== "string" || !need.trim() || [...need].length > 300)) {
		throw new Error("invalid expressionNeeds: expected at most 6 nonempty strings of at most 300 characters");
	}
	return [...new Set(value.map((need) => need.trim()))];
}

export function createExpressionIntent({ query = "", expressionNeeds = [], problems = [], signals = [] }) {
	if (typeof query !== "string" || [problems, signals].some((values) => !Array.isArray(values) || values.some((value) => typeof value !== "string"))) {
		throw new Error("invalid expression retrieval intent");
	}
	const legacyNeeds = [...query.matchAll(/表达需要[：:]([^；\n]+)/gu)].map((match) => match[1].trim()).filter(Boolean);
	const needs = normalizeExpressionNeeds([...new Set([...normalizeExpressionNeeds(expressionNeeds), ...legacyNeeds, ...problems.filter((problem) => unspecifiedExpressionNeeds.has(problem))])]);
	return {
		schema_version: "short-expression-intent-v1",
		query,
		...parseQueryIntent(query),
		expression_needs: needs,
		unspecified_expression_needs: needs.filter((need) => unspecifiedExpressionNeeds.has(need)),
		requested_problems: problems,
		requested_signals: signals,
	};
}

export function parseExpressionIntent(value, fingerprint, query) {
	if (!value || typeof value !== "object" || Array.isArray(value) || sha256(JSON.stringify(value)) !== fingerprint) throw new Error("invalid retrieval intent fingerprint");
	const normalized = createExpressionIntent({ query: value.query, expressionNeeds: value.expression_needs, problems: value.requested_problems, signals: value.requested_signals });
	if (JSON.stringify(normalized) !== JSON.stringify(value) || normalized.query !== query) throw new Error("invalid retrieval intent schema or query binding");
	return normalized;
}

function retrievalIntent(named, stage, problemRequest, signalRequest) {
	if (!isExpressionStage(stage)) {
		if (named.expression_needs !== undefined) throw new Error("expressionNeeds require prose or revision stage");
		return parseQueryIntent(named.query);
	}
	let expressionNeeds = [];
	if (named.expression_needs !== undefined) {
		try { expressionNeeds = JSON.parse(named.expression_needs); }
		catch { throw new Error("--expression-needs must be a JSON array"); }
	}
	return createExpressionIntent({ query: named.query ?? "", expressionNeeds, problems: problemRequest.requested, signals: signalRequest.requested });
}

function retrievalSelectionKey(named, stage, intent) {
	const existing = named.selection_key ?? `${named.project_id ?? "unbound"}:${named.chapter ?? "0"}:${stage}:${parseQueryIntent(named.query).positive_query}`;
	// Negative constraints belong in the receipt/cache fingerprint, not in
	// random tie-breaking: adding "avoid X" must not turn X into a positive cue.
	return isExpressionStage(stage) && intent.expression_needs.length ? `${existing}:${sha256(JSON.stringify(intent.expression_needs))}` : existing;
}

function splitConstraintObjects(value) {
	return [...new Set(String(value ?? "").replace(/^(?:任何|全部|所有)/u, "").split(/[、，,\/]/u)
		.map((item) => item.replace(/(?:相关)?(?:内容|元素|桥段)$/u, "").trim()).filter(Boolean))];
}

function parseQueryIntent(value) {
	const protectedSubjects = [];
	const excludedMainPlotTerms = [];
	let positiveQuery = String(value ?? "").normalize("NFKC");
	positiveQuery = positiveQuery.replace(/不要(?:再)?(?:忽略|删掉|删除|删去|删|遗漏|省略|放弃)([^，。；;]+)/gu, (_match, subject) => {
		protectedSubjects.push(...splitConstraintObjects(subject));
		return subject;
	});
	positiveQuery = positiveQuery.replace(/(?:不要|避免|禁止)(.+?)(?:当作|作为|变成|成为|当)(?:全文的?)?(?:唯一)?(?:主线|主要情节|核心冲突)/gu, (_match, objects) => {
		excludedMainPlotTerms.push(...splitConstraintObjects(objects));
		return "";
	});
	positiveQuery = positiveQuery.replace(/(?:不要|避免|禁止)([^。；;\n]+)/gu, (_match, objects) => {
		excludedMainPlotTerms.push(...splitConstraintObjects(objects));
		return "";
	});
	positiveQuery = `${positiveQuery} ${protectedSubjects.join(" ")}`.replace(/[\s，,。；;]+$/u, "").trim();
	return {
		positive_query: positiveQuery,
		protected_subjects: [...new Set(protectedSubjects)],
		excluded_main_plot_terms: [...new Set(excludedMainPlotTerms)],
	};
}

function queryTerms(value) {
	const intent = parseQueryIntent(value);
	const terms = [];
	for (const token of intent.positive_query.split(/[\s，,。；;：:、/|（）()\[\]【】]+/u).filter(Boolean)) {
		for (const part of segmenter.segment(token)) {
			const term = part.segment.trim();
			if (part.isWordLike && term.length >= 2 && !queryStopWords.has(term)) terms.push(term);
		}
	}
	return [...new Set(terms)];
}

function annotateCanonicalSpans(rows) {
	const groups = new Map();
	for (const row of rows) {
		const key = `${row["文件位置"]}:${row["证据位置"]}`;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(row);
	}
	for (const [key, group] of groups) {
		const canonicalSpanId = `span-${sha256(key.normalize("NFKC")).slice(0, 24)}`;
		const sourceEvidenceIds = [...new Set(group.map((row) => row["证据ID"]))];
		const analysisUnits = [...new Set(group.map((row) => row["分析单元"] ?? row["分析类型"]).filter(Boolean))];
		for (const row of group) {
			row.__canonicalSpanId = canonicalSpanId;
			row.__sourceEvidenceIds = sourceEvidenceIds;
			row.__analysisUnits = analysisUnits;
		}
	}
}

function compactText(value) {
	return String(value ?? "").normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase("zh-CN");
}

async function readVisiblePrefix(path, characterLimit) {
	const handle = await open(path, "r");
	try {
		const buffer = Buffer.alloc(Math.min(characterLimit * 4 + 4, 80_004));
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return [...new TextDecoder("utf-8", { fatal: false }).decode(buffer.subarray(0, bytesRead))].slice(0, characterLimit).join("");
	} finally {
		await handle.close();
	}
}

function prefixSimilarity(left, right, width = 8) {
	const grams = (value) => {
		const result = new Set();
		for (let index = 0; index <= value.length - width; index += 1) result.add(value.slice(index, index + width));
		return result;
	};
	const leftGrams = grams(left);
	const rightGrams = grams(right);
	if (leftGrams.size === 0 || rightGrams.size === 0) return 0;
	let overlap = 0;
	for (const gram of leftGrams) if (rightGrams.has(gram)) overlap += 1;
	return overlap / Math.min(leftGrams.size, rightGrams.size);
}

export async function sourceExclusion(named) {
	if (!named.source_relative_path) return { excluded_work_ids: [], matches: [], visible_prefix_characters: 0, read_beyond_visible_prefix: false };
	if (/^(?:[A-Za-z]:[\\/]|[\\/]{1,2}|~(?:[\\/]|$))/u.test(named.source_relative_path)) throw new Error("--source-relative-path must be workspace-relative");
	const sourcePath = resolve(workspaceRoot, named.source_relative_path);
	assertWithin(workspaceRoot, sourcePath);
	const characterLimit = Number(named.source_prefix_characters ?? 4_000);
	if (!Number.isInteger(characterLimit) || characterLimit < 1 || characterLimit > 20_000) throw new Error("--source-prefix-characters must be 1..20000");
	const sourcePrefix = compactText(await readVisiblePrefix(sourcePath, characterLimit));
	const manifest = await readJsonLines(corpusManifestPath);
	const normalizedRelative = pathForReceipt(relative(workspaceRoot, sourcePath));
	const exact = manifest.find((item) => item.work_id && pathForReceipt(item.corpus_path) === normalizedRelative);
	if (exact) return {
		excluded_work_ids: [exact.work_id],
		matches: [{ work_id: exact.work_id, method: "exact-corpus-path", similarity: 1 }],
		visible_prefix_characters: characterLimit,
		read_beyond_visible_prefix: false,
	};
	const matches = [];
	for (const item of manifest) {
		if (!item.work_id || !item.corpus_path) continue;
		if (sourcePrefix.length < 300) continue;
		const candidatePath = resolve(workspaceRoot, item.corpus_path);
		assertWithin(workspaceRoot, candidatePath);
		const candidatePrefix = compactText(await readVisiblePrefix(candidatePath, characterLimit));
		const similarity = prefixSimilarity(sourcePrefix, candidatePrefix);
		if (similarity >= 0.82) matches.push({ work_id: item.work_id, method: "visible-prefix-8gram", similarity: Math.round(similarity * 1_000) / 1_000 });
	}
	return {
		excluded_work_ids: [...new Set(matches.map((item) => item.work_id))].sort(),
		matches,
		visible_prefix_characters: characterLimit,
		read_beyond_visible_prefix: false,
	};
}

function sha256(content) {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

function assertQueryWorldConsistency(query, worldRules, label) {
	void query;
	void worldRules;
	void label;
	// Creation Brief world_rules are model reasoning context, not a positive
	// whitelist. Ordinary carriers such as phones, calls, transport, and
	// institutions must not fail merely because the brief omitted their exact
	// wording. The model is responsible for avoiding explicit contradictions
	// and unsupported high-impact abilities; retrieval only enforces causal,
	// input-grounding, and evidence contracts.
}

async function fileSha256(path) {
	return sha256(await readFile(path, "utf8"));
}

async function exists(path) {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

function assertWithin(root, candidate) {
	const resolvedRoot = resolve(root);
	const resolvedCandidate = resolve(candidate);
	if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)) {
		throw new Error(`path escapes ${resolvedRoot}`);
	}
}

function normalizedProblems(rows, stage, value, additions = []) {
	const canonical = new Set(rows.flatMap((row) => row["适用问题"]));
	const requested = [...list(value), ...additions];
	const normalized = [];
	const ignored = [];
	for (const problem of requested) {
		// Vague reader feedback is not a diagnosis of conflict or causality.
		if (isExpressionStage(stage) && unspecifiedExpressionNeeds.has(problem)) continue;
		const alias = problemAliases.get(problem);
		const resolvedProblem = alias?.[stage] ?? alias?.default ?? problem;
		if (!canonical.has(resolvedProblem)) throw new Error(`unknown problem: ${problem}`);
		if (!rows.some((row) => row["适用问题"].includes(resolvedProblem) && row["适用阶段"].includes(stage))) {
			if (stageOptionalProblems.get(stage)?.has(resolvedProblem)) {
				ignored.push(problem);
				continue;
			}
			throw new Error(`problem ${resolvedProblem} is not available for stage ${stage}`);
		}
		normalized.push(resolvedProblem);
	}
	return { requested: list(value), normalized: [...new Set(normalized)], ignored: [...new Set(ignored)] };
}

function normalizedSignals(value, additions = []) {
	const requested = [...list(value), ...additions];
	const normalized = [];
	for (const signal of requested) {
		const resolvedSignal = signalAliases.get(signal) ?? signal;
		if (!canonicalSignals.has(resolvedSignal)) {
			throw new Error(`unknown signal: ${signal}; story and genre terms belong in --query`);
		}
		normalized.push(resolvedSignal);
	}
	return { requested: list(value), normalized: [...new Set(normalized)] };
}

function stableRank(selectionKey, evidenceId) {
	return sha256(`${selectionKey}\0${evidenceId}`);
}

function stableWorkRotationScore(selectionKey, workId) {
	const value = Number.parseInt(stableRank(selectionKey, workId).slice(0, 8), 16);
	return Math.floor((value / 0xffffffff) * 12);
}

function parseRange(value) {
	const match = /^L(\d+)-L(\d+)$/u.exec(value);
	if (!match) throw new Error(`invalid evidence range: ${value}`);
	return { start: Number(match[1]), end: Number(match[2]) };
}

async function readJsonLines(path) {
	return splitLines(await readFile(path, "utf8")).map((line) => JSON.parse(line));
}

function preferredLevels(stage) {
	if (stage === "story-direction" || stage === "full-outline") return new Set(["全篇"]);
	if (stage === "story-lead") return new Set(["开篇", "表达"]);
	if (stage === "chapter-outline") return new Set(["章节", "场景"]);
	if (stage === "prose") return new Set(["表达", "场景", "章节", "开篇"]);
	return new Set(["全篇", "章节", "场景", "表达", "开篇"]);
}

async function scoreRows(rows, { stage, problems, signals, query, expressionNeeds = [], includeBoundary, selectionKey = "default", recentWorkCounts = new Map(), excludedEvidenceIds = new Set() }) {
	if (!validStages.has(stage)) throw new Error(`invalid stage: ${stage}`);
	const terms = queryTerms(query);
	const expressionText = [...String(query ?? "").matchAll(/表达需要[：:]([^；\n]+)/gu)].map((match) => match[1]).join("\n");
	const requestedExpression = isExpressionStage(stage) ? expressionDimensions([...expressionNeeds, expressionText].join("\n")) : [];
	const levels = preferredLevels(stage);
	const fileCache = new Map();
	const termWorkIds = new Map(terms.map((term) => [term, new Set()]));
	const catalogCandidates = await evidenceAccess.candidates({ rows, stage, query, inputs: currentRetrievalInputs });
	let candidates = (catalogCandidates ?? rows).filter((row) =>
		row["适用阶段"].includes(stage)
		&& evidenceAccess.allows(row, stage)
		// Planning consumes causal structure, relationship movement, payoff and
		// hook logic. Concrete wording belongs to prose/revision; otherwise the
		// planner spends its small packet on sentences the Writer will rewrite.
		&& (!["full-outline", "chapter-outline"].includes(stage) || row["证据层级"] !== "表达")
		&& (requestedExpression.length > 0 || problems.length === 0 || row["适用问题"].some((problem) => problems.includes(problem)))
		&& (includeBoundary || row["质量边界"] !== "boundary_only"),
	).filter((row) => !excludedEvidenceIds.has(row["证据ID"]));

	for (const row of candidates) {
		if (!fileCache.has(row["文件位置"])) {
			fileCache.set(row["文件位置"], splitLines(await readCreationAnalysis(workspaceRoot, row["文件位置"])));
		}
		const lines = fileCache.get(row["文件位置"]);
		const { start, end } = parseRange(row["证据位置"]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${row["证据ID"]} points outside ${row["文件位置"]}`);
		const searchable = [
			row["分析类型"], row["分析单元"], row["标题路径"], row["章节或场景"],
			...row["检索标签"], ...row["内容信号"], ...lines.slice(start - 1, end),
		].filter(Boolean).join("\n").toLowerCase();
		const matchedTerms = terms.filter((term) => searchable.includes(term.toLowerCase()));
		const matchedProblems = row["适用问题"].filter((problem) => problems.includes(problem));
		const matchedSignals = row["内容信号"].filter((signal) => signals.includes(signal));
		const pairedHook = problems.includes("章末没有吸引力")
			&& row["适用问题"].includes("章末没有吸引力")
			&& row["配对范围"] === "chapter"
			&& (row["配对角色"] === "hook" || row["配对角色"] === "payoff");
		const rowExpression = row.expression?.dimensions ?? expressionDimensions(lines.slice(start - 1, end).join("\n"));
		const expressionMatches = requestedExpression.filter((dimension) => rowExpression.includes(dimension));
		row.__scoreInputs = { matchedProblems, matchedSignals, matchedTerms, pairedHook, expressionMatches };
	}
	candidates = candidates.filter((row) => problems.length === 0 || row.__scoreInputs.matchedProblems.length > 0 || row.__scoreInputs.expressionMatches.length > 0);
	for (const row of candidates) {
		for (const term of row.__scoreInputs.matchedTerms) termWorkIds.get(term).add(row["作品编号"]);
	}
	const queryCandidateWorkCount = new Set(candidates.map((row) => row["作品编号"])).size;
	const queryTermWorkCounts = Object.fromEntries([...termWorkIds].map(([term, workIds]) => [term, workIds.size]));
	for (const row of candidates) {
		const { matchedProblems, matchedSignals, matchedTerms, pairedHook, expressionMatches } = row.__scoreInputs;
		const recentUseCount = recentWorkCounts.get(row["作品编号"]) ?? 0;
		const queryScore = matchedTerms.reduce((total, term) => {
			const matchingWorks = queryTermWorkCounts[term] ?? queryCandidateWorkCount;
			const rarity = 1 + Math.log2((queryCandidateWorkCount + 1) / (matchingWorks + 1));
			return total + Math.min(24, Math.round((4 + term.length * 2) * rarity));
		}, 0);
		const workRotationScore = stableWorkRotationScore(selectionKey, row["作品编号"]);
		row.__score = row.__catalogScore ?? (matchedProblems.length * 100
			+ Math.min(matchedSignals.length, 3) * 24
			+ queryScore
			+ (levels.has(row["证据层级"]) ? 18 : 0)
			+ (pairedHook ? 60 : 0)
			+ (isExpressionStage(stage) ? expressionMatches.length * 10000 : 0)
			+ (stage === "prose" ? workRotationScore / 1000 : workRotationScore)
			- recentUseCount * (stage === "prose" ? 0.01 : 24));
		row.__rank = stableRank(selectionKey, row["证据ID"]);
		row.__workRank = stableRank(selectionKey, row["作品编号"]);
		row.__reasons = {
			matchedProblems,
			expressionMatches,
			matchedSignals,
			matchedTerms,
			preferredLevel: levels.has(row["证据层级"]),
			pairedHook,
			recentUseCount,
			queryScore,
			workRotationScore,
		};
		row.__queryCandidateWorkCount = queryCandidateWorkCount;
		row.__queryTermWorkCounts = queryTermWorkCounts;
		delete row.__scoreInputs;
	}
	return candidates.sort((left, right) =>
		right.__score - left.__score
		|| left.__rank.localeCompare(right.__rank)
		|| left["作品编号"].localeCompare(right["作品编号"])
		|| left["证据ID"].localeCompare(right["证据ID"]),
	);
}

function selectBalanced(rows, problems, signals, limit, maxPerWork, excludedWorks, diversity = null, requiredQueryTerms = [], preferExpression = false) {
	const selected = [];
	const selectedIds = new Set();
	const selectedSpans = new Set();
	const workCounts = new Map();
	const canUse = (row) => !excludedWorks.has(row["作品编号"])
		&& !selectedIds.has(row["证据ID"])
		&& !selectedSpans.has(row.__canonicalSpanId)
		&& (workCounts.get(row["作品编号"]) ?? 0) < maxPerWork;
	const add = (row) => {
		selected.push(row);
		selectedIds.add(row["证据ID"]);
		selectedSpans.add(row.__canonicalSpanId);
		workCounts.set(row["作品编号"], (workCounts.get(row["作品编号"]) ?? 0) + 1);
	};
	const bestCoverageCandidate = (candidates) => {
		let best = null;
		let bestValue = Number.NEGATIVE_INFINITY;
		for (const row of candidates) {
			const value = row["适用问题"].filter((problem) => problems.includes(problem) && !selected.some((item) => item["适用问题"].includes(problem))).length * 10_000
				+ row["内容信号"].filter((signal) => signals.includes(signal) && !selected.some((item) => item["内容信号"].includes(signal))).length * 1_000
				+ (row.__score ?? 0);
			if (value > bestValue) {
				best = row;
				bestValue = value;
			}
		}
		return best;
	};
	if (diversity) {
		const previousEvidenceIds = diversity.previousEvidenceIds;
		const previousWorkIds = diversity.previousWorkIds;
		const minimumNewEvidenceCount = diversity.minimumNewEvidenceCount;
		const minimumNewWorkCount = diversity.minimumNewWorkCount;
		if (minimumNewEvidenceCount > limit || minimumNewWorkCount > limit) throw new Error("invalid previous-chapter diversity quota");
		const eligibleNewWorks = new Set(rows
			.filter((row) => !previousWorkIds.has(row["作品编号"]) && !previousEvidenceIds.has(row["证据ID"]) && canUse(row))
			.map((row) => row["作品编号"]));
		if (eligibleNewWorks.size < minimumNewWorkCount) {
			throw new Error(`case library has only ${eligibleNewWorks.size} eligible works not used in the previous chapter; at least ${minimumNewWorkCount} are required`);
		}
		const selectedNewWorks = new Set();
		while (selectedNewWorks.size < minimumNewWorkCount) {
			const row = bestCoverageCandidate(rows.filter((candidate) => canUse(candidate)
				&& !previousEvidenceIds.has(candidate["证据ID"])
				&& !previousWorkIds.has(candidate["作品编号"])
				&& !selectedNewWorks.has(candidate["作品编号"])));
			if (!row) throw new Error(`case library cannot select ${minimumNewWorkCount} new works for previous-chapter rotation`);
			add(row);
			selectedNewWorks.add(row["作品编号"]);
		}
		while (selected.filter((row) => !previousEvidenceIds.has(row["证据ID"])).length < minimumNewEvidenceCount) {
			const row = bestCoverageCandidate(rows.filter((candidate) => canUse(candidate) && !previousEvidenceIds.has(candidate["证据ID"])));
			if (!row) throw new Error(`case library cannot provide ${minimumNewEvidenceCount} evidence units that differ from the previous chapter`);
			add(row);
		}
	}
	for (const term of requiredQueryTerms) {
		if (selected.length >= limit || selected.some((row) => row.__reasons?.matchedTerms.includes(term))) continue;
		const row = bestCoverageCandidate(rows.filter((candidate) => canUse(candidate) && candidate.__reasons?.matchedTerms.includes(term)));
		if (row) add(row);
		if (new Set(selected.flatMap((row) => row.__reasons?.matchedTerms ?? []).filter((item) => requiredQueryTerms.includes(item))).size >= 2) break;
	}

	if (preferExpression && selected.length < limit) {
		const row = rows.find((candidate) => candidate.__reasons?.expressionMatches.length > 0 && canUse(candidate));
		if (row) add(row);
	}
	for (const problem of problems) {
		if (selected.length >= limit) break;
		const row = rows.find((candidate) => candidate["适用问题"].includes(problem) && canUse(candidate));
		if (row) add(row);
	}
	for (const signal of signals) {
		if (selected.length >= limit) break;
		const row = rows.find((candidate) => candidate["内容信号"].includes(signal) && canUse(candidate));
		if (row) add(row);
	}
	for (const row of rows) {
		if (selected.length >= limit) break;
		if (canUse(row)) add(row);
	}
	return selected;
}

function coverage(rows, problems, signals) {
	const coveredProblems = [...new Set(rows.flatMap((row) => row["适用问题"]).filter((problem) => problems.includes(problem)))];
	const coveredSignals = [...new Set(rows.flatMap((row) => row["内容信号"]).filter((signal) => signals.includes(signal)))];
	return {
		required_problems: problems,
		covered_problems: coveredProblems,
		missing_problems: problems.filter((problem) => !coveredProblems.includes(problem)),
		required_signals: signals,
		covered_signals: coveredSignals,
		missing_signals: signals.filter((signal) => !coveredSignals.includes(signal)),
	};
}

function assertCoverage(value) {
	if (value.missing_problems.length > 0) throw new Error(`missing required problems: ${value.missing_problems.join(", ")}`);
	if (value.missing_signals.length > 0) throw new Error(`missing required signals: ${value.missing_signals.join(", ")}`);
}

function queryCoverage(rows, query) {
	const allQueryTerms = queryTerms(query);
	const genericTerms = [];
	const requiredTerms = allQueryTerms;
	const matchedTerms = [...new Set(rows.flatMap((row) => row.__reasons?.matchedTerms ?? []))]
		.filter((term) => requiredTerms.includes(term));
	return {
		all_query_terms: allQueryTerms,
		generic_terms: genericTerms,
		required_terms: requiredTerms,
		matched_terms: matchedTerms,
		missing_terms: requiredTerms.filter((term) => !matchedTerms.includes(term)),
		coverage_ratio: requiredTerms.length === 0 ? 1 : matchedTerms.length / requiredTerms.length,
		warning: requiredTerms.length > 0 && matchedTerms.length === 0
			? "case library has no topic-word match; use the evidence only for dramatic function and keep the current world's native carriers"
			: null,
	};
}

function assertReceiptQueryTerms(query, label, { allowNonOpponent = false } = {}) {
	const terms = queryTerms(query);
	if (terms.length < 5) {
		throw new Error(`${label} query must contain at least five non-generic retrieval terms`);
	}
	const hasResistance = queryOppositionPattern.test(query) || (allowNonOpponent && queryResistancePattern.test(query));
	if (!hasResistance || !queryConsequencePattern.test(query)) {
		throw new Error(`${label} query must state an opposing action or story resistance and a concrete consequence`);
	}
	return terms;
}

function queryCausalClauseTerms(query, pattern) {
	const clauses = String(query).split(/[，,。；;！!？?]/u).map((clause) => clause.trim()).filter(Boolean);
	const terms = new Set();
	for (const clause of clauses.filter((candidate) => pattern.test(candidate))) {
		for (const term of queryTerms(clause)) {
			if (!queryCausalOperatorTerms.has(term)) terms.add(term);
		}
		const stripped = clause
			.replace(/(?:但是|反而|拒绝|阻止|反制|反击|对抗|威胁|隐瞒|否认|争夺|不肯|不让|试图|封锁|导致|造成|迫使|因此|代价|失去|暴露|公开|交出|改变|转为|不得不|必须|无法撤回|再也|决定|结果|分手|分开|相亲|逼婚|退婚|拆散|毁约|违约|失约|反悔|改口|换人|截断|阻力|限制|期限|误解|拉扯|犹豫|内在选择|环境压力|环境限制|关系拉扯|困境|压力|迟疑|两难|无法|不确定|受限|卡住|僵局|订婚|结婚|关系破裂|关系改变|关系落定|身份公开|婚约落定|安排落定|取消)/gu, " ")
			.replace(/(?:当前|本章|下一章|一章|人物|主角|女主|男主|对手|对方|她|他|他们|双方|这个|那个|一个|并|被|的|了|在|后|前)/gu, " ");
		for (const span of stripped.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
			for (let index = 0; index <= span.length - 2; index += 1) terms.add(span.slice(index, index + 2));
		}
	}
	return [...terms];
}

function assertQueryCausalAtomsGrounded(query, source, label, { allowNonOpponent = false } = {}) {
	const oppositionTerms = queryCausalClauseTerms(query, queryOppositionPattern);
	const resistanceTerms = oppositionTerms.length === 0 && allowNonOpponent
		? queryCausalClauseTerms(query, queryResistancePattern)
		: [];
	const consequenceTerms = queryCausalClauseTerms(query, queryConsequencePattern);
	const resistanceOrOppositionTerms = oppositionTerms.length > 0 ? oppositionTerms : resistanceTerms;
	if (resistanceOrOppositionTerms.length === 0 || consequenceTerms.length === 0) {
		throw new Error(`${label} query must include story-specific resistance or opposition and consequence atoms`);
	}
	const normalizedSource = source.toLowerCase();
	const oppositionMatches = resistanceOrOppositionTerms.filter((term) => normalizedSource.includes(term.toLowerCase()));
	const consequenceMatches = consequenceTerms.filter((term) => normalizedSource.includes(term.toLowerCase()));
	// A concise query often names one concrete opposition and one concrete
	// consequence while the surrounding terms establish the rest of the chain.
	// The overall grounding check above still requires several story terms; do
	// not demand two matching atoms per clause and reject otherwise grounded
	// chapter queries such as "确认…进入裁决".
	if (oppositionMatches.length < 1 || consequenceMatches.length < 1) {
		throw new Error(`${label} query resistance or opposition and consequence must both derive from the bound story input`);
	}
}

async function assertQueryGroundedInInputs(projectDirectory, inputs, query, preferredRoles, label, options = {}) {
	const selectedInputs = preferredRoles.map((role) => inputs.find((item) => item.role === role)).filter(Boolean);
	if (selectedInputs.length === 0) throw new Error(`${label} query has no bound story input for grounding`);
	const sources = [];
	for (const input of selectedInputs) {
		const path = resolve(projectDirectory, input.path);
		assertWithin(projectDirectory, path);
		sources.push(await readFile(path, "utf8"));
	}
	const source = sources.join("\n").toLowerCase();
	const terms = queryTerms(query);
	const matched = terms.filter((term) => source.includes(term.toLowerCase()));
	if (matched.length < 3 || matched.length / terms.length < 0.25) {
		throw new Error(`${label} query must derive from the bound ${selectedInputs.map((input) => input.role).join("+")} causality; matched ${matched.length}/${terms.length} terms`);
	}
	if (!options.prose) assertQueryCausalAtomsGrounded(query, source, label, options);
}

function assertReceiptQueryCoverage(rows, query, label) {
	const value = queryCoverage(rows, query);
	if (value.required_terms.length < 2) {
		throw new Error(`${label} query coverage must contain at least two non-generic retrieval terms`);
	}
	if (value.matched_terms.length < 2) {
		throw new Error(`${label} query must match at least two retrieval terms in the selected evidence`);
	}
	if (value.coverage_ratio < minimumReceiptQueryCoverage) {
		throw new Error(`${label} query coverage ${value.coverage_ratio.toFixed(3)} is below the required ${minimumReceiptQueryCoverage.toFixed(2)}`);
	}
	return { ...value, warning: null };
}

function publicCandidate(row) {
	return {
		"证据ID": row["证据ID"],
		"作品编号": row["作品编号"],
		"文件位置": row["文件位置"],
		"证据位置": row["证据位置"],
		"分析类型": row["分析类型"],
		"分析单元": row["分析单元"],
		"规范片段ID": row.__canonicalSpanId,
		"来源证据ID": row.__sourceEvidenceIds,
		"分析单元别名": row.__analysisUnits,
		"证据层级": row["证据层级"],
		"章节或场景": row["章节或场景"],
		"适用问题": row["适用问题"],
		"内容信号": row["内容信号"],
		"检索标签": row["检索标签"],
		...(row["配对键"] ? { "配对键": row["配对键"] } : {}),
		...(row["配对角色"] ? { "配对角色": row["配对角色"] } : {}),
		...(row["配对范围"] ? { "配对范围": row["配对范围"] } : {}),
		"匹配分": row.__score,
		"匹配原因": row.__reasons,
		...(evidenceAccess?.binding ? { learning_release: evidenceAccess.binding, historical_eligibility: row.eligibility } : {}),
		...(row.eligibility?.usage === "eligible" && row.expression_reference ? { expression_reference: row.expression_reference } : {}),
	};
}

async function search(rows, named) {
	const stage = named.stage;
	if (!validStages.has(stage)) throw new Error(`invalid stage: ${stage}`);
	const problemRequest = normalizedProblems(rows, stage, named.problems);
	const signalRequest = normalizedSignals(named.signals);
	const intent = retrievalIntent(named, stage, problemRequest, signalRequest);
	const problems = problemRequest.normalized;
	const signals = signalRequest.normalized;
	const limit = Number(named.limit ?? 12);
	const maxPerWork = Number(named.max_per_work ?? 1);
	if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("--limit must be 1..20");
	if (!Number.isInteger(maxPerWork) || maxPerWork < 1 || maxPerWork > 2) throw new Error("--max-per-work must be 1..2");
	const source = await sourceExclusion(named);
	const scored = await scoreRows(rows, {
		stage,
		problems,
		signals,
		query: named.query,
		expressionNeeds: intent.expression_needs,
		includeBoundary: named.include_boundary === "true",
		selectionKey: retrievalSelectionKey(named, stage, intent),
	});
	const selected = selectBalanced(scored, problems, signals, limit, maxPerWork, new Set([...list(named.exclude_works), ...source.excluded_work_ids]), null, [], isExpressionStage(stage));
	const selectedCoverage = coverage(selected, problems, signals);
	if (!isExpressionStage(stage)) assertCoverage(selectedCoverage);
	return {
		ok: true,
		command: "search",
		stage,
		requested_problems: problemRequest.requested,
		ignored_problems: problemRequest.ignored,
		problems,
		requested_signals: signalRequest.requested,
		signals,
		query: named.query ?? "",
		evidence_index_sha256: await fileSha256(evidenceIndexPath),
		retrieval_intent: intent,
		retrieval_intent_sha256: sha256(JSON.stringify(intent)),
		source_exclusion: source,
		query_coverage: queryCoverage(selected, named.query),
		coverage: selectedCoverage,
		candidate_count: selected.length,
		work_count: new Set(selected.map((row) => row["作品编号"])).size,
		candidates: selected.map(publicCandidate),
	};
}

async function readEvidence(rows, named) {
	const ids = list(named.ids);
	if (ids.length < 1 || ids.length > 10) throw new Error("--ids must contain 1..10 evidence IDs");
	const byId = new Map(rows.map((row) => [row["证据ID"], row]));
	const selected = ids.map((id) => {
		const row = byId.get(id);
		if (!row) throw new Error(`unknown evidence ID: ${id}`);
		if (!evidenceAccess.allows(row, named.stage)) throw new Error(`evidence is not authorized for this stage: ${id}`);
		return row;
	});
	if (named.with_pairs === "true") {
		const pairKeys = new Set(selected.filter((row) => row["配对范围"] === "chapter").map((row) => row["配对键"]).filter(Boolean));
		for (const row of rows) {
			if (selected.length >= 10) break;
			if (evidenceAccess.allows(row, named.stage) && row["配对范围"] === "chapter" && row["配对键"] && pairKeys.has(row["配对键"]) && !selected.includes(row) && row["质量边界"] !== "boundary_only") selected.push(row);
		}
	}
	const fileCache = new Map();
	const evidence = [];
	for (const row of selected) {
		if (!fileCache.has(row["文件位置"])) fileCache.set(row["文件位置"], splitLines(await readCreationAnalysis(workspaceRoot, row["文件位置"])));
		const lines = fileCache.get(row["文件位置"]);
		const { start, end } = parseRange(row["证据位置"]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${row["证据ID"]} points outside ${row["文件位置"]}`);
		evidence.push({ ...publicCandidate(row), "证据内容": lines.slice(start - 1, end).join("\n") });
	}
	return { ok: true, command: "read", evidence_count: evidence.length, work_count: new Set(evidence.map((row) => row["作品编号"])).size, evidence };
}

async function readGroups(rows, named) {
	const ids = list(named.ids);
	const stage = named.stage;
	if (!validStages.has(stage)) throw new Error(`invalid stage: ${stage}`);
	const problemRequest = normalizedProblems(rows, stage, named.problems);
	const signalRequest = normalizedSignals(named.signals);
	const intent = retrievalIntent(named, stage, problemRequest, signalRequest);
	const problems = problemRequest.normalized;
	const signals = signalRequest.normalized;
	const source = await sourceExclusion(named);
	const perWork = Number(named.per_work ?? 4);
	const compactProse = isExpressionStage(stage) || named.policy === "compact-v2" || named.policy === "short-planning-v2" || Boolean(activeEvidenceManifest);
	const maxTotal = Number(named.max_total ?? (compactProse ? 8 : 24));
	if (ids.length < (compactProse ? 1 : 3) || ids.length > (compactProse ? 8 : 6)) {
		throw new Error(compactProse
			? "--ids must contain 1..8 seed evidence IDs from different works"
			: "--ids must contain 3..6 seed evidence IDs from different works");
	}
	if (!Number.isInteger(perWork) || perWork < (compactProse ? 1 : 3) || perWork > (compactProse ? 4 : 8)) {
		throw new Error(compactProse ? "--per-work must be 1..4" : "--per-work must be 3..8");
	}
	if (!Number.isInteger(maxTotal) || maxTotal < (compactProse ? 1 : 9) || maxTotal > (compactProse ? 8 : 24)) {
		throw new Error(compactProse ? "--max-total must be 1..8" : "--max-total must be 9..24");
	}
	const byId = new Map(rows.map((row) => [row["证据ID"], row]));
	const seeds = ids.map((id) => {
		const row = byId.get(id);
		if (!row) throw new Error(`unknown evidence ID: ${id}`);
		if (!evidenceAccess.allows(row, stage)) throw new Error(`evidence is not authorized for this stage: ${id}`);
		return row;
	});
	if (seeds.some((row) => source.excluded_work_ids.includes(row["作品编号"]))) throw new Error("seed evidence includes the current source work");
	const requestedWorks = [...new Set(seeds.map((row) => row["作品编号"]))];
	if (requestedWorks.length !== seeds.length) throw new Error("seed evidence IDs must come from different works");
	// Story-lead has two canonical units for a small number of works (Story
	// Case + Focused Opening Hook). The stage prompt requires three works, not
	// three units from every work, so do not reject those valid sparse works.
	const minimumPerWork = compactProse ? 1 : stage === "story-lead" ? 2 : 3;
	const scored = await scoreRows(rows, {
		stage,
		problems,
		signals,
		query: named.query,
		expressionNeeds: intent.expression_needs,
		includeBoundary: named.include_boundary === "true",
		selectionKey: retrievalSelectionKey(named, stage, intent),
	});
	const requestedWorkSet = new Set(requestedWorks);
	const requestedRows = scored.filter((row) => requestedWorkSet.has(row["作品编号"]));
	const eligibleWorks = new Set(requestedWorks.filter((workId) =>
		requestedRows.filter((row) => row["作品编号"] === workId).length >= minimumPerWork));
	const budgetedWorkCount = Math.min(eligibleWorks.size, Math.floor(maxTotal / minimumPerWork));
	if (budgetedWorkCount < 1) {
		throw new Error(`read-groups found no relevant seed work inside --max-total ${maxTotal}`);
	}
	const selectedWorks = budgetedWorkCount === requestedWorks.length
		? requestedWorks
		: selectSeedWorks(
			requestedRows.filter((row) => eligibleWorks.has(row["作品编号"])),
			problems,
			signals,
			budgetedWorkCount,
			new Set(),
			0,
			queryCoverage(requestedRows.filter((row) => eligibleWorks.has(row["作品编号"])), named.query).matched_terms,
			minimumPerWork,
		);
	const selectedWorkSet = new Set(selectedWorks);
	const selectedSeeds = seeds.filter((seed) => selectedWorkSet.has(seed["作品编号"]));
	const omittedSeeds = seeds.filter((seed) => !selectedWorkSet.has(seed["作品编号"]));
	const selected = [];
	const selectedIds = new Set();
	const selectedSpans = new Set();
	const workCounts = new Map(selectedWorks.map((workId) => [workId, 0]));
	const add = (row) => {
		if (!row || selectedIds.has(row["证据ID"]) || selectedSpans.has(row.__canonicalSpanId) || selected.length >= maxTotal) return false;
		if (!workCounts.has(row["作品编号"]) || workCounts.get(row["作品编号"]) >= perWork) return false;
		selected.push(row);
		selectedIds.add(row["证据ID"]);
		selectedSpans.add(row.__canonicalSpanId);
		workCounts.set(row["作品编号"], workCounts.get(row["作品编号"]) + 1);
		return true;
	};
	for (const seed of selectedSeeds) add(scored.find((row) => row["证据ID"] === seed["证据ID"]));
	if (named.with_pairs === "true" && problems.includes("章末没有吸引力")) {
		const hook = scored.find((row) => selectedWorks.includes(row["作品编号"])
			&& row["配对范围"] === "chapter"
			&& row["配对角色"] === "hook"
			&& scored.some((candidate) => candidate["配对键"] === row["配对键"] && candidate["配对角色"] === "payoff"));
		if (!hook) throw new Error("selected works have no true chapter Hook/payoff pair");
		add(hook);
		add(scored.find((row) => row["配对键"] === hook["配对键"] && row["配对范围"] === "chapter" && row["配对角色"] === "payoff"));
	}
	for (const problem of problems) {
		if (selected.some((row) => row["适用问题"].includes(problem))) continue;
		add(scored.find((row) => selectedWorks.includes(row["作品编号"])
			&& workCounts.get(row["作品编号"]) < minimumPerWork
			&& row["适用问题"].includes(problem)
			&& !selectedIds.has(row["证据ID"])));
	}
	for (const signal of signals) {
		if (selected.some((row) => row["内容信号"].includes(signal))) continue;
		add(scored.find((row) => selectedWorks.includes(row["作品编号"])
			&& workCounts.get(row["作品编号"]) < minimumPerWork
			&& row["内容信号"].includes(signal)
			&& !selectedIds.has(row["证据ID"])));
	}
	for (let round = 0; round < minimumPerWork; round += 1) {
		for (const workId of selectedWorks) {
			if (workCounts.get(workId) >= minimumPerWork) continue;
			add(scored.find((row) => row["作品编号"] === workId && !selectedIds.has(row["证据ID"])));
		}
	}
	for (const workId of selectedWorks) {
		if (workCounts.get(workId) < minimumPerWork) {
			throw new Error(`${workId} does not have ${minimumPerWork} relevant evidence units for this request`);
		}
	}
	for (let round = minimumPerWork; round < perWork; round += 1) {
		for (const workId of selectedWorks) {
			if (workCounts.get(workId) >= perWork) continue;
			add(scored.find((row) => row["作品编号"] === workId && !selectedIds.has(row["证据ID"])));
		}
	}
	if (named.with_pairs === "true") {
		const pairKeys = new Set(selected.filter((row) => row["配对范围"] === "chapter").map((row) => row["配对键"]).filter(Boolean));
		for (const row of scored) {
			if (selected.length >= maxTotal) break;
			if (evidenceAccess.allows(row, stage) && row["配对范围"] === "chapter" && row["配对键"] && pairKeys.has(row["配对键"]) && !selectedIds.has(row["证据ID"])) add(row);
		}
	}
	const deduplicated = [...new Map(selected.map((row) => [row["证据ID"], row])).values()].slice(0, maxTotal);
	const finalWorkCounts = new Map();
	for (const row of deduplicated) finalWorkCounts.set(row["作品编号"], (finalWorkCounts.get(row["作品编号"]) ?? 0) + 1);
	const dominantShare = Math.max(...finalWorkCounts.values()) / deduplicated.length;
	if (!compactProse && dominantShare > 0.4) throw new Error("one work exceeds 40% of read-groups evidence");
	const selectedCoverage = coverage(deduplicated, problems, signals);
	if (!compactProse) assertCoverage(selectedCoverage);
	if (!compactProse && named.with_pairs === "true" && problems.includes("章末没有吸引力")) {
		const pairRoles = new Map();
		for (const row of deduplicated) {
			if (!row["配对键"] || row["配对范围"] !== "chapter" || !row["配对角色"]) continue;
			if (!pairRoles.has(row["配对键"])) pairRoles.set(row["配对键"], new Set());
			pairRoles.get(row["配对键"]).add(row["配对角色"]);
		}
		if (![...pairRoles.values()].some((roles) => roles.has("hook") && roles.has("payoff"))) throw new Error("read-groups did not retain a true chapter Hook/payoff pair");
	}
	const fileCache = new Map();
	const evidence = [];
	for (const row of deduplicated) {
		if (!fileCache.has(row["文件位置"])) fileCache.set(row["文件位置"], splitLines(await readCreationAnalysis(workspaceRoot, row["文件位置"])));
		const lines = fileCache.get(row["文件位置"]);
		const { start, end } = parseRange(row["证据位置"]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${row["证据ID"]} points outside ${row["文件位置"]}`);
		evidence.push({ ...publicCandidate(row), "证据内容": lines.slice(start - 1, end).join("\n") });
	}
	return {
		ok: true,
		command: "read-groups",
		stage,
		requested_problems: problemRequest.requested,
		ignored_problems: problemRequest.ignored,
		problems,
		requested_signals: signalRequest.requested,
		signals,
		evidence_index_sha256: await fileSha256(evidenceIndexPath),
		query_coverage: queryCoverage(deduplicated, named.query),
		retrieval_intent: intent,
		retrieval_intent_sha256: sha256(JSON.stringify(intent)),
		source_exclusion: source,
		coverage: selectedCoverage,
		evidence_count: evidence.length,
		work_count: finalWorkCounts.size,
		work_distribution: Object.fromEntries([...finalWorkCounts.entries()].sort()),
		dominant_work_share: dominantShare,
		dominant_work_warning: dominantShare > 0.4,
		seed_selection: {
			requested_count: seeds.length,
			used_count: selectedSeeds.length,
			used_ids: selectedSeeds.map((seed) => seed["证据ID"]),
			omitted_ids: omittedSeeds.map((seed) => seed["证据ID"]),
			adjustment_reason: omittedSeeds.length === 0
				? null
				: requestedWorks.length > Math.floor(maxTotal / minimumPerWork)
					? "max_total_budget"
					: "insufficient_relevant_evidence",
		},
		evidence,
	};
}

function pathForReceipt(path) {
	return path.replaceAll("\\", "/");
}

async function resolveShortProject(projectId) {
	if (!projectId) throw new Error("--project-id is required");
	const projectsRoot = resolve(workspaceRoot, "novel-projects");
	if (!(await exists(projectsRoot))) throw new Error("novel-projects directory does not exist");
	const matches = [];
	for (const entry of await readdir(projectsRoot, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const directory = resolve(projectsRoot, entry.name);
		const manifestPath = resolve(directory, "project.json");
		if (!(await exists(manifestPath))) continue;
		const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
		if (manifest.project_id === projectId) matches.push({ directory, manifest });
	}
	if (matches.length !== 1) throw new Error(matches.length === 0 ? `unknown project: ${projectId}` : `multiple projects declare project_id ${projectId}`);
	if (matches[0].manifest.story_mode !== "short") throw new Error(`project ${projectId} is not story_mode=short`);
	return matches[0];
}

function versionFromFileName(fileName) {
	const match = /-v(\d+)\.md$/u.exec(fileName);
	return match ? Number(match[1]) : 0;
}

async function latestMatching(directory, pattern, role, required = true) {
	if (!(await exists(directory))) {
		if (!required) return null;
		throw new Error(`missing ${role} directory: ${directory}`);
	}
	const candidates = (await readdir(directory, { withFileTypes: true }))
		.filter((entry) => entry.isFile() && pattern.test(entry.name))
		.map((entry) => ({ path: resolve(directory, entry.name), version: versionFromFileName(entry.name), name: entry.name }))
		.sort((left, right) => right.version - left.version || right.name.localeCompare(left.name));
	if (candidates.length === 0) {
		if (!required) return null;
		throw new Error(`missing required input: ${role}`);
	}
	return candidates[0].path;
}

async function boundInput(projectDirectory, role, path) {
	assertWithin(projectDirectory, path);
	return {
		role,
		path: pathForReceipt(relative(projectDirectory, path)),
		sha256: await fileSha256(path),
	};
}

async function assertConfirmedShortCreationBrief(path, projectId, purpose = "prose") {
	let brief;
	try {
		brief = JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		throw new Error(`invalid required creation brief: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (brief.schema_version !== "creation-brief-v1" || brief.status !== "confirmed" || brief.project_id !== projectId) {
		throw new Error(`short ${purpose} requires a confirmed creation-brief-v1 bound to the current project`);
	}
	const worldRules = brief.requirements?.world_rules;
	if (worldRules !== undefined) {
		if (typeof worldRules !== "object" || worldRules === null || Array.isArray(worldRules)) {
			throw new Error(`short ${purpose} creation brief has invalid requirements.world_rules`);
		}
		for (const field of [
			"time_and_region",
			"technology_ceiling",
			"communication",
			"transportation",
			"power_and_institutions",
			"supernatural_rules_and_costs",
			"daily_life",
		]) {
			if (typeof worldRules[field] !== "string" || !worldRules[field].trim()) {
				throw new Error(`short ${purpose} creation brief has invalid world_rules.${field}`);
			}
		}
		if (!Array.isArray(worldRules.forbidden_world_elements)
			|| worldRules.forbidden_world_elements.some((item) => typeof item !== "string" || !item.trim())) {
			throw new Error(`short ${purpose} creation brief has invalid world_rules.forbidden_world_elements`);
		}
	}
	return worldRules;
}

async function assertConfirmedShortPremise(path) {
	let contract;
	try {
		contract = JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		throw new Error(`invalid required short premise: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof contract !== "object" || contract === null || Array.isArray(contract)) {
		throw new Error("short creation requires a short premise JSON object");
	}
	if (contract.schema_version !== "short-premise-contract-v1" || contract.status !== "confirmed") {
		throw new Error("short creation requires a confirmed short-premise-contract-v1");
	}
	if (typeof contract.user_input !== "object" || contract.user_input === null || Array.isArray(contract.user_input) || Object.keys(contract.user_input).length === 0) {
		throw new Error("short creation premise requires non-empty user_input");
	}
	if (!Array.isArray(contract.candidate_directions) || contract.candidate_directions.length < 3 || contract.candidate_directions.length > 5) {
		throw new Error("short creation premise requires 3-5 candidate_directions");
	}
	const candidateIds = new Set();
	for (const [index, candidate] of contract.candidate_directions.entries()) {
		if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
			throw new Error(`short creation premise candidate_directions[${index}] must be an object`);
		}
		for (const field of ["candidate_id", "title", "story_direction"]) {
			if (typeof candidate[field] !== "string" || !candidate[field].trim()) {
				throw new Error(`short creation premise candidate_directions[${index}].${field} must be non-empty`);
			}
		}
		if (contract.planning_contract_version !== "short-planning-v2" && (
			(candidate.story_direction.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 45
			|| !queryOppositionPattern.test(candidate.story_direction)
			|| !queryConsequencePattern.test(candidate.story_direction)
			|| !/(?:决定|选择|拒绝|主动|转而|宁可|公开|追查|留下|离开|交换|夺|逼|闯|承认)/u.test(candidate.story_direction)
		)) {
			throw new Error(`short creation premise candidate_directions[${index}].story_direction lacks a concrete choice, opposition, and consequence`);
		}
		candidateIds.add(candidate.candidate_id.trim());
	}
	if (candidateIds.size !== contract.candidate_directions.length) throw new Error("short creation premise candidate IDs must be unique");
	if (typeof contract.selected_candidate_id !== "string" || !candidateIds.has(contract.selected_candidate_id.trim())) {
		throw new Error("short creation premise selected_candidate_id must identify a candidate");
	}
	if (typeof contract.selection_result !== "string" || !contract.selection_result.trim()) {
		throw new Error("short creation premise selection_result must be non-empty");
	}
}

export async function collectProseInputs(projectDirectory, projectId, chapter, isFinal) {
	const planning = resolve(projectDirectory, "planning");
	const outlineDirectory = resolve(planning, "chapter-outline");
	const chapterFile = `chapter-${String(chapter).padStart(4, "0")}-outline`;
	const creationBrief = resolve(planning, "creation-brief.json");
	if (!(await exists(creationBrief))) throw new Error("short prose requires planning/creation-brief.json");
	const worldRules = await assertConfirmedShortCreationBrief(creationBrief, projectId);
	const premise = resolve(planning, "premise-contract.json");
	if (!(await exists(premise))) throw new Error("short prose requires planning/premise-contract.json");
	await assertConfirmedShortPremise(premise);
	const paths = [
		["creation_brief", creationBrief],
		["premise", premise],
		["story_lead", await latestMatching(planning, /^story-lead(?:-v\d+)?\.md$/u, "story lead")],
		["full_outline", await latestMatching(planning, /^full-outline(?:-v\d+)?\.md$/u, "full outline")],
		["current_chapter_outline", await latestMatching(outlineDirectory, new RegExp(`^${chapterFile}(?:-v\\d+)?\\.md$`, "u"), "current chapter outline")],
	];
	if (chapter > 1) {
		const previousFile = `chapter-${String(chapter - 1).padStart(4, "0")}`;
		const committed = await readCommittedProsePointer(projectDirectory, "short", chapter - 1);
		paths.push(["previous_chapter", committed ? resolve(projectDirectory, committed.path) : await latestMatching(resolve(projectDirectory, "chapters"), new RegExp(`^${previousFile}(?:-v\\d+)?\\.md$`, "u"), "previous chapter")]);
	}
	if (!isFinal) {
		const nextFile = `chapter-${String(chapter + 1).padStart(4, "0")}-outline`;
		paths.push(["next_chapter_outline", await latestMatching(outlineDirectory, new RegExp(`^${nextFile}(?:-v\\d+)?\\.md$`, "u"), "next chapter outline")]);
	}
	for (const [role, path] of paths) {
		if (!(await exists(path))) throw new Error(`missing required prose input: ${role}`);
	}
	const currentOutlinePath = paths.find(([role]) => role === "current_chapter_outline")[1];
	const currentOutline = await readFile(currentOutlinePath, "utf8");
	const outlineDeclaresFinal = currentOutline.includes("全篇结束，无下一章");
	if (outlineDeclaresFinal !== isFinal) throw new Error(`--is-final=${isFinal} conflicts with the current chapter outline`);
	return {
		inputs: await Promise.all(paths.map(([role, path]) => boundInput(projectDirectory, role, path))),
		worldRules,
	};
}

async function collectFullOutlineInputs(projectDirectory, projectId, includeLead = false) {
	const planning = resolve(projectDirectory, "planning");
	const creationBrief = resolve(planning, "creation-brief.json");
	if (!(await exists(creationBrief))) throw new Error("short full outline requires planning/creation-brief.json");
	const worldRules = await assertConfirmedShortCreationBrief(creationBrief, projectId, "full outline");
	const premise = resolve(planning, "premise-contract.json");
	if (!(await exists(premise))) throw new Error("short full outline requires planning/premise-contract.json");
	await assertConfirmedShortPremise(premise);
	const storyLead = includeLead ? await latestMatching(planning, /^story-lead(?:-v\d+)?\.md$/u, "story lead") : null;
	const paths = [
		["creation_brief", creationBrief],
		["premise", premise],
		...(storyLead ? [["story_lead", storyLead]] : []),
	];
	for (const [role, path] of paths) {
		if (!(await exists(path))) throw new Error(`missing required full outline input: ${role}`);
	}
	return {
		inputs: await Promise.all(paths.map(([role, path]) => boundInput(projectDirectory, role, path))),
		worldRules,
	};
}

async function collectChapterOutlineInputs(projectDirectory, projectId, chapter) {
	const planning = resolve(projectDirectory, "planning");
	const outlineDirectory = resolve(planning, "chapter-outline");
	const creationBrief = resolve(planning, "creation-brief.json");
	if (!(await exists(creationBrief))) throw new Error("short chapter outline requires planning/creation-brief.json");
	const worldRules = await assertConfirmedShortCreationBrief(creationBrief, projectId, "chapter outline");
	const premise = resolve(planning, "premise-contract.json");
	if (!(await exists(premise))) throw new Error("short chapter outline requires planning/premise-contract.json");
	await assertConfirmedShortPremise(premise);
	const paths = [
		["creation_brief", creationBrief],
		["premise", premise],
		["story_lead", await latestMatching(planning, /^story-lead(?:-v\d+)?\.md$/u, "story lead")],
		["full_outline", await latestMatching(planning, /^full-outline(?:-v\d+)?\.md$/u, "full outline")],
	];
	const chapterOutlinePath = async (number) => {
		const file = `chapter-${String(number).padStart(4, "0")}-outline`;
		return latestMatching(outlineDirectory, new RegExp(`^${file}(?:-v\\d+)?\\.md$`, "u"), `chapter ${number} outline`, false);
	};
	const current = await chapterOutlinePath(chapter);
	if (current) paths.push(["current_chapter_outline", current]);
	if (chapter > 1) {
		const previous = await chapterOutlinePath(chapter - 1);
		if (previous) paths.push(["previous_chapter_outline", previous]);
	}
	const next = await chapterOutlinePath(chapter + 1);
	if (next) paths.push(["next_chapter_outline", next]);
	for (const [role, path] of paths) {
		if (!(await exists(path))) throw new Error(`missing required chapter outline input: ${role}`);
	}
	return {
		inputs: await Promise.all(paths.map(([role, path]) => boundInput(projectDirectory, role, path))),
		targetSource: current ? "current_chapter_outline_and_query" : "pending_chapter_query",
		worldRules,
		current,
		next,
	};
}

function assertMatchingPreDraftReceipt(receipt, { projectId, chapter, version, isFinal, inputs }) {
	if (!["short-evidence-receipt-v1", "short-evidence-receipt-v2"].includes(receipt.schema_version)
		|| receipt.status !== "ready"
		|| receipt.stage !== "prose"
		|| receipt.phase !== "pre_draft") {
		throw new Error("post_draft retrieval requires a valid ready pre_draft receipt");
	}
	if (receipt.project_id !== projectId || receipt.chapter !== chapter || receipt.version !== version || receipt.is_final !== isFinal) {
		throw new Error("pre_draft receipt is bound to a different project, chapter, version, or final marker");
	}
	if (!Array.isArray(receipt.inputs) || receipt.inputs.length !== inputs.length) {
		throw new Error("pre_draft receipt upstream binding does not match the current prose inputs");
	}
	const currentInputs = new Map(inputs.map((input) => [input.role, input]));
	if (currentInputs.size !== inputs.length) throw new Error("current prose inputs contain duplicate roles");
	const receiptRoles = new Set(receipt.inputs.map((input) => input?.role));
	if (receiptRoles.size !== receipt.inputs.length) throw new Error("pre_draft receipt upstream binding contains duplicate roles");
	for (const input of receipt.inputs) {
		const current = currentInputs.get(input.role);
		if (!current || input.path !== current.path || input.sha256 !== current.sha256) {
			throw new Error(`pre_draft receipt upstream binding changed for ${input.role ?? "unknown input"}`);
		}
	}
}

function sentenceNgramSimilarity(left, right, width = 6) {
	const grams = (value) => {
		const normalized = value.replace(/[^\p{L}\p{N}]/gu, "");
		const result = new Set();
		for (let index = 0; index <= normalized.length - width; index += 1) result.add(normalized.slice(index, index + width));
		return result;
	};
	const leftGrams = grams(left);
	const rightGrams = grams(right);
	const denominator = Math.min(leftGrams.size, rightGrams.size);
	if (denominator === 0) return 0;
	let overlap = 0;
	for (const gram of leftGrams) if (rightGrams.has(gram)) overlap += 1;
	return overlap / denominator;
}

function assertNoNearDuplicateSentencePadding(sentences, label) {
	for (let left = 0; left < sentences.length; left += 1) {
		for (let right = left + 1; right < sentences.length; right += 1) {
			if (sentences[left].length >= 30 && sentences[right].length >= 30 && sentenceNgramSimilarity(sentences[left], sentences[right]) > 0.82) {
				throw new Error(`${label} must not use near-duplicate sentence padding`);
			}
		}
	}
}

async function bindPostDraft(projectDirectory, value, chapter, version) {
	const requestedPath = String(value ?? "").trim();
	if (!requestedPath) throw new Error("post_draft retrieval requires --draft-path for the existing first draft");
	if (/^(?:[A-Za-z]:[\\/]|[\\/]{1,2}|~(?:[\\/]|$))/u.test(requestedPath)) {
		throw new Error("post_draft --draft-path must be a project-relative path such as state/prose-drafts/chapter-0001-v01-first-draft.md");
	}
	const path = resolve(projectDirectory, requestedPath);
	assertWithin(projectDirectory, path);
	const relativePath = pathForReceipt(relative(projectDirectory, path));
	const expectedPath = `state/prose-drafts/chapter-${String(chapter).padStart(4, "0")}-v${String(version).padStart(2, "0")}-first-draft.md`;
	if (relativePath !== expectedPath) {
		throw new Error(`post_draft first draft must be bound to ${expectedPath}`);
	}
	if (!(await exists(path))) throw new Error(`post_draft first draft does not exist: ${requestedPath}`);
	const content = await readFile(path, "utf8");
	if (!content.trim()) throw new Error("post_draft first draft must not be empty");
	return {
		path: relativePath,
		sha256: sha256(content),
	};
}

function receiptVersionNumber(receipt) {
	return Number.isInteger(receipt.version) ? receipt.version : 0;
}

function newestReceipt(receipts) {
	return [...receipts].sort((left, right) =>
		String(right.consumed_by?.consumed_at ?? right.created_at ?? "").localeCompare(String(left.consumed_by?.consumed_at ?? left.created_at ?? ""))
		|| String(right.receipt_id ?? "").localeCompare(String(left.receipt_id ?? "")))[0] ?? null;
}

function canonicalConsumedBundle(receipts, stage, chapter) {
	const consumed = receipts.filter((receipt) => receipt.status === "consumed" && receipt.stage === stage && receipt.chapter === chapter);
	if (consumed.length === 0) return null;
	const highestVersionNumber = Math.max(...consumed.map(receiptVersionNumber));
	const highestVersionReceipts = consumed.filter((receipt) => receiptVersionNumber(receipt) === highestVersionNumber);
	if (stage === "prose") {
		const preDrafts = new Map(highestVersionReceipts
			.filter((receipt) => receipt.phase === "pre_draft")
			.map((receipt) => [receipt.receipt_id, receipt]));
		const completePairs = highestVersionReceipts
			.filter((receipt) => receipt.phase === "post_draft")
			.map((postDraft) => ({ preDraft: preDrafts.get(postDraft.prior_pre_receipt_id), postDraft }))
			.filter((pair) => pair.preDraft
				&& pair.preDraft.consumed_by?.target_relative_path
				&& pair.postDraft.consumed_by?.target_relative_path === pair.preDraft.consumed_by.target_relative_path
				&& pair.postDraft.consumed_by?.content_sha256 === pair.preDraft.consumed_by.content_sha256);
		if (completePairs.length > 0) {
			const newestPostDraft = newestReceipt(completePairs.map((pair) => pair.postDraft));
			const pair = completePairs.find((candidate) => candidate.postDraft === newestPostDraft);
			return {
				version: pair.postDraft.version,
				receipts: [pair.preDraft, pair.postDraft],
			};
		}
		const preDraft = newestReceipt(highestVersionReceipts.filter((receipt) => receipt.phase === "pre_draft" && receipt.consumed_by?.target_relative_path && receipt.consumed_by?.content_sha256));
		if (!preDraft) {
			throw new Error(`chapter ${chapter} prose highest consumed version ${highestVersionNumber || "unversioned"} has no canonical pre_draft receipt`);
		}
		return { version: preDraft.version, receipts: [preDraft] };
	}
	const preDraft = newestReceipt(highestVersionReceipts.filter((receipt) => receipt.phase === "pre_draft" && receipt.consumed_by?.target_relative_path && receipt.consumed_by?.content_sha256));
	if (!preDraft) {
		throw new Error(`chapter ${chapter} ${stage} highest consumed version ${highestVersionNumber || "unversioned"} has no pre_draft receipt`);
	}
	return { version: preDraft.version, receipts: [preDraft] };
}

async function recentReceiptData(projectDirectory, chapter, version, includeCurrentPreDraft, currentStage = "prose") {
	const workCounts = new Map();
	const excludedEvidenceIds = new Set();
	const previousChapterEvidenceIds = new Set();
	const previousChapterWorkIds = new Set();
	const historicalReceipts = new Map();
	let previousChapterReceiptCount = 0;
	let currentPreDraft = null;
	const expectedRecentChapters = [];
	for (let number = Math.max(1, chapter - 2); number < chapter; number += 1) expectedRecentChapters.push(number);
	const chapters = [...expectedRecentChapters];
	if (includeCurrentPreDraft) chapters.push(chapter);
	for (const number of chapters) {
		const directory = resolve(projectDirectory, "state", "evidence-receipts", `chapter-${String(number).padStart(4, "0")}`);
		if (!(await exists(directory))) continue;
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
			const receipt = JSON.parse(await readFile(resolve(directory, entry.name), "utf8"));
			if (!["short-evidence-receipt-v1", "short-evidence-receipt-v2"].includes(receipt.schema_version) || !["ready", "consumed"].includes(receipt.status)) continue;
			if (number === chapter) {
				if (receipt.chapter !== chapter || receipt.stage !== currentStage || receipt.phase !== "pre_draft" || receipt.version !== version || receipt.status !== "ready") continue;
				if (!currentPreDraft || receipt.created_at > currentPreDraft.created_at) currentPreDraft = receipt;
				continue;
			}
			if (receipt.chapter !== number || receipt.stage !== currentStage || !Array.isArray(receipt.evidence)) continue;
			if (!historicalReceipts.has(number)) historicalReceipts.set(number, []);
			historicalReceipts.get(number).push(receipt);
		}
	}
	const recentChapters = [];
	const canonicalVersions = {};
	const recentReceiptIds = [];
	for (const number of expectedRecentChapters) {
		const bundle = canonicalConsumedBundle(historicalReceipts.get(number) ?? [], currentStage, number);
		if (!bundle) continue;
		recentChapters.push(number);
		canonicalVersions[String(number)] = bundle.version;
		previousChapterReceiptCount += bundle.receipts.length;
		const chapterWorkIds = new Set();
		for (const receipt of bundle.receipts) {
			recentReceiptIds.push(receipt.receipt_id);
			for (const item of receipt.evidence) {
				if (typeof item.evidence_id === "string" && item.evidence_id) previousChapterEvidenceIds.add(item.evidence_id);
				if (typeof item.work_id === "string" && item.work_id) {
					previousChapterWorkIds.add(item.work_id);
					chapterWorkIds.add(item.work_id);
				}
			}
		}
		for (const workId of chapterWorkIds) workCounts.set(workId, (workCounts.get(workId) ?? 0) + 1);
	}
	if (currentPreDraft) {
		for (const item of currentPreDraft.evidence) excludedEvidenceIds.add(item.evidence_id);
		for (const workId of new Set(currentPreDraft.evidence.map((item) => item.work_id))) {
			workCounts.set(workId, (workCounts.get(workId) ?? 0) + 1);
		}
	}
	return {
		workCounts,
		excludedEvidenceIds,
		currentPreDraft,
		previousChapterEvidenceIds,
		previousChapterWorkIds,
		previousChapterReceiptCount,
		expectedRecentChapters,
		recentChapters,
		canonicalVersions,
		recentReceiptIds,
	};
}

function assertPreviousChapterReceiptAvailable(history, chapter, stage) {
	if (chapter <= 1) return;
	const missingChapters = history.expectedRecentChapters.filter((number) => !history.recentChapters.includes(number));
	if (missingChapters.length > 0 || history.previousChapterReceiptCount < 1 || history.previousChapterEvidenceIds.size < 1 || history.previousChapterWorkIds.size < 1) {
		throw new Error(`chapter ${chapter} ${stage} retrieval cannot enforce evidence rotation because recent chapter(s) ${missingChapters.join(", ") || history.expectedRecentChapters.join(", ")} have no canonical consumed ${stage} evidence receipt`);
	}
}

function assertPreviousChapterDiversity(selectedRows, history, chapter, stage) {
	if (chapter <= 1) return null;
	assertPreviousChapterReceiptAvailable(history, chapter, stage);
	const requiredNewEvidenceCount = Math.ceil(selectedRows.length * 0.5);
	const newEvidenceCount = selectedRows.filter((row) => !history.previousChapterEvidenceIds.has(row["证据ID"])).length;
	if (newEvidenceCount < requiredNewEvidenceCount) {
		throw new Error(`case library selection provides only ${newEvidenceCount} evidence IDs outside recent chapters ${history.recentChapters.join(", ")}; at least ${requiredNewEvidenceCount} are required`);
	}
	const newWorkIds = [...new Set(selectedRows
		.map((row) => row["作品编号"])
		.filter((workId) => !history.previousChapterWorkIds.has(workId)))].sort();
	if (newWorkIds.length < 2) {
		throw new Error(`case library selection provides only ${newWorkIds.length} works outside recent chapters ${history.recentChapters.join(", ")}; at least 2 are required`);
	}
	return {
		previous_chapter: chapter - 1,
		previous_receipt_count: history.previousChapterReceiptCount,
		recent_chapters: history.recentChapters,
		canonical_versions: history.canonicalVersions,
		recent_receipt_ids: history.recentReceiptIds,
		recent_receipt_count: history.previousChapterReceiptCount,
		required_new_evidence_count: requiredNewEvidenceCount,
		new_evidence_count: newEvidenceCount,
		new_evidence_ratio: newEvidenceCount / selectedRows.length,
		required_new_work_count: 2,
		new_work_ids: newWorkIds,
	};
}

function describePreviousChapterDiversity(selectedRows, history, chapter) {
	if (chapter <= 1 || history.previousChapterReceiptCount < 1) return null;
	const newEvidenceCount = selectedRows.filter((row) => !history.previousChapterEvidenceIds.has(row["证据ID"])).length;
	const newWorkIds = [...new Set(selectedRows
		.map((row) => row["作品编号"])
		.filter((workId) => !history.previousChapterWorkIds.has(workId)))].sort();
	return {
		mode: "advisory",
		previous_receipt_count: history.previousChapterReceiptCount,
		recent_chapters: history.recentChapters,
		recent_receipt_ids: history.recentReceiptIds,
		new_evidence_count: newEvidenceCount,
		new_evidence_ratio: selectedRows.length === 0 ? 0 : newEvidenceCount / selectedRows.length,
		new_work_ids: newWorkIds,
	};
}

function selectSeedWorks(rows, problems, signals, count, previousWorkIds = new Set(), minimumNewWorks = 0, requiredQueryTerms = [], minimumRowsPerWork = 3) {
	const byWork = new Map();
	for (const row of rows) {
		if (!byWork.has(row["作品编号"])) byWork.set(row["作品编号"], []);
		byWork.get(row["作品编号"]).push(row);
	}
	const eligibleNewWorkCount = [...byWork].filter(([workId, workRows]) => !previousWorkIds.has(workId) && workRows.length >= minimumRowsPerWork).length;
	if (eligibleNewWorkCount < minimumNewWorks) {
		throw new Error(`case library has only ${eligibleNewWorkCount} eligible works not used in the previous chapter; at least ${minimumNewWorks} are required`);
	}
	const selected = [];
	const coveredProblems = new Set();
	const coveredSignals = new Set();
	const coveredQueryTerms = new Set();
	while (selected.length < count) {
		let best = null;
		const selectedNewWorkCount = selected.filter((workId) => !previousWorkIds.has(workId)).length;
		const remainingNewWorkCount = Math.max(0, minimumNewWorks - selectedNewWorkCount);
		const remainingSlots = count - selected.length;
		const mustSelectNewWork = remainingNewWorkCount >= remainingSlots;
		const remainingQueryTermCount = Math.max(0, Math.min(2, requiredQueryTerms.length) - coveredQueryTerms.size);
		const mustAddQueryTerm = remainingQueryTermCount >= remainingSlots;
		for (const [workId, workRows] of byWork) {
			if (selected.includes(workId) || workRows.length < minimumRowsPerWork) continue;
			if (mustSelectNewWork && previousWorkIds.has(workId)) continue;
			const workProblems = new Set(workRows.flatMap((row) => row["适用问题"]));
			const workSignals = new Set(workRows.flatMap((row) => row["内容信号"]));
			const newProblems = problems.filter((problem) => workProblems.has(problem) && !coveredProblems.has(problem)).length;
			const newSignals = signals.filter((signal) => workSignals.has(signal) && !coveredSignals.has(signal)).length;
			const workQueryTerms = new Set(workRows.flatMap((row) => row.__reasons?.matchedTerms ?? []).filter((term) => requiredQueryTerms.includes(term)));
			const newQueryTerms = requiredQueryTerms.filter((term) => workQueryTerms.has(term) && !coveredQueryTerms.has(term)).length;
			if (mustAddQueryTerm && newQueryTerms === 0) continue;
			const hasHookPair = problems.includes("章末没有吸引力") && workRows.some((row) => row["配对范围"] === "chapter" && row["配对角色"] === "hook") && workRows.some((row) => row["配对范围"] === "chapter" && row["配对角色"] === "payoff");
			const coverageValue = (newProblems > 0 ? 2000 : 0) + (newSignals > 0 ? 500 : 0);
			const value = coverageValue + Math.min(newQueryTerms, 2) * 3000 + (hasHookPair ? 500 : 0) + workRows[0].__score;
			const rank = workRows[0].__workRank;
			if (!best || value > best.value || (value === best.value && rank < best.rank)) best = { workId, workRows, value, rank };
		}
		if (!best) throw new Error(`could not select ${count} evidence works`);
		selected.push(best.workId);
		for (const row of best.workRows) {
			for (const problem of row["适用问题"]) coveredProblems.add(problem);
			for (const signal of row["内容信号"]) coveredSignals.add(signal);
			for (const term of row.__reasons?.matchedTerms ?? []) {
				if (requiredQueryTerms.includes(term)) coveredQueryTerms.add(term);
			}
		}
	}
	const selectedNewWorkCount = selected.filter((workId) => !previousWorkIds.has(workId)).length;
	if (selectedNewWorkCount < minimumNewWorks) {
		throw new Error(`case library selected only ${selectedNewWorkCount} new works; at least ${minimumNewWorks} are required`);
	}
	return selected;
}

function selectGroupedEvidence(rows, workIds, problems, signals, maxTotal, requireHookPair = problems.includes("章末没有吸引力"), requiredQueryTerms = [], minimumRowsPerWork = 1) {
	const selected = [];
	const selectedIds = new Set();
	const counts = new Map(workIds.map((workId) => [workId, 0]));
	const maxPerWork = Math.max(1, Math.floor(maxTotal / workIds.length));
	const add = (row) => {
		if (!row || selectedIds.has(row["证据ID"]) || selected.length >= maxTotal || !counts.has(row["作品编号"]) || counts.get(row["作品编号"]) >= maxPerWork) return false;
		selected.push(row);
		selectedIds.add(row["证据ID"]);
		counts.set(row["作品编号"], counts.get(row["作品编号"]) + 1);
		return true;
	};
	if (requireHookPair) {
		const hook = rows.find((row) => workIds.includes(row["作品编号"]) && row["配对范围"] === "chapter" && row["配对角色"] === "hook");
		if (!hook) throw new Error("no true chapter Hook/payoff pair is available for the selected works");
		const payoff = rows.find((row) => row["配对键"] === hook["配对键"] && row["配对范围"] === "chapter" && row["配对角色"] === "payoff");
		if (!payoff) throw new Error(`Hook pair ${hook["配对键"]} has no payoff`);
		add(hook);
		add(payoff);
	}
	for (const term of requiredQueryTerms) {
		if (selected.some((row) => row.__reasons?.matchedTerms.includes(term))) continue;
		add(rows.find((row) => workIds.includes(row["作品编号"]) && row.__reasons?.matchedTerms.includes(term)));
		if (new Set(selected.flatMap((row) => row.__reasons?.matchedTerms ?? []).filter((item) => requiredQueryTerms.includes(item))).size >= 2) break;
	}
	for (const problem of problems) {
		if (selected.some((row) => row["适用问题"].includes(problem))) continue;
		add(rows.find((row) => workIds.includes(row["作品编号"])
			&& counts.get(row["作品编号"]) < maxPerWork
			&& row["适用问题"].includes(problem)
			&& !selectedIds.has(row["证据ID"])));
	}
	for (const signal of signals) {
		if (selected.some((row) => row["内容信号"].includes(signal))) continue;
		add(rows.find((row) => workIds.includes(row["作品编号"])
			&& counts.get(row["作品编号"]) < maxPerWork
			&& row["内容信号"].includes(signal)
			&& !selectedIds.has(row["证据ID"])));
	}
	for (let round = 0; round < maxPerWork; round += 1) {
		for (const workId of workIds) add(rows.find((row) => row["作品编号"] === workId && !selectedIds.has(row["证据ID"])));
	}
	for (const workId of workIds) {
		if (counts.get(workId) < minimumRowsPerWork) throw new Error(`${workId} has fewer than ${minimumRowsPerWork} selected evidence units`);
	}
	const selectedCoverage = coverage(selected, problems, signals);
	assertCoverage(selectedCoverage);
	return selected;
}

function planningEvidenceText(content) {
	let skip = false;
	return content.split("\n").filter((line) => {
		if (/(?:来源原句|原文原句|具体怎么表达|表达示范|本单元最值得学习的表达方式|本场景最值得学习的表达方式)/u.test(line)) {
			skip = true;
			return false;
		}
		if (skip && !line.trim()) {
			skip = false;
			return false;
		}
		return !skip && !/^```/u.test(line);
	}).join("\n").trim();
}

async function evidenceWithContent(rows, { planning = false } = {}) {
	const fileCache = new Map();
	const evidence = [];
	for (const row of rows) {
		if (!fileCache.has(row["文件位置"])) fileCache.set(row["文件位置"], splitLines(await readCreationAnalysis(workspaceRoot, row["文件位置"])));
		const lines = fileCache.get(row["文件位置"]);
		const { start, end } = parseRange(row["证据位置"]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${row["证据ID"]} points outside ${row["文件位置"]}`);
		const sourceContent = lines.slice(start - 1, end).join("\n");
		const content = planning ? planningEvidenceText(sourceContent) : sourceContent;
		evidence.push({ ...publicCandidate(row), "证据内容": content, __contentSha256: sha256(sourceContent) });
	}
	return evidence;
}

async function writeEvidenceReceipt({ project, chapter, version, stage, phase, isFinal, selectionKey, query, problemRequest, signalRequest, selectedRows, evidence, inputs, recentWorkCounts, targetSource, draftBinding, priorPreReceiptId, previousChapterDiversity, retrievalIntent: intent, learningStatus = "selected", planningV2 = false, learningReason, candidateIds = [] }) {
	if (!validStages.has(stage)) throw new Error(`invalid receipt stage: ${stage}`);
	if (stage === "prose" && phase === "post_draft" && (!draftBinding || !priorPreReceiptId)) {
		throw new Error("post_draft receipt requires its first draft and prior pre_draft receipt binding");
	}
	if (stage !== "prose" && !planningV2) assertReceiptQueryTerms(query, `${stage} ${phase}`, { allowNonOpponent: stage === "full-outline" });
	if (learningStatus !== "selected" && ((!planningV2 && stage !== "prose") || phase !== "pre_draft" || selectedRows.length > 0 || evidence.length > 0)) {
		throw new Error("noRelevantEvidence is valid only for an empty prose pre_draft receipt");
	}
	const selectedQueryCoverage = learningStatus === "selected" && stage !== "prose" && !planningV2
		? assertReceiptQueryCoverage(selectedRows, query, `${stage} ${phase}`)
		: queryCoverage(selectedRows, query);
	const selectedCoverage = coverage(selectedRows, problemRequest.normalized, signalRequest.normalized);
	if (learningStatus === "selected" && stage !== "prose" && !planningV2) assertCoverage(selectedCoverage);
	const receiptId = randomUUID();
	const directory = resolve(project.directory, "state", "evidence-receipts", `chapter-${String(chapter).padStart(4, "0")}`);
	assertWithin(project.directory, directory);
	await mkdir(directory, { recursive: true });
	const workDistribution = {};
	for (const row of selectedRows) workDistribution[row["作品编号"]] = (workDistribution[row["作品编号"]] ?? 0) + 1;
	const receipt = {
		schema_version: planningV2 ? "short-evidence-receipt-v3" : stage === "prose" ? "short-evidence-receipt-v2" : "short-evidence-receipt-v1",
		receipt_id: receiptId,
		project_id: project.manifest.project_id,
		chapter,
		version,
		stage,
		phase,
		is_final: isFinal,
		status: "ready",
		...(stage === "prose" ? { policy_version: "short-prose-learning-v2", learning_status: learningStatus, learning_reason: learningReason ?? (learningStatus === "selected" ? "relevant evidence selected" : "no relevant evidence") } : {}),
		...(planningV2 ? { policy_version: "short-planning-v2", learning_status: learningStatus, learning_reason: learningReason,
			candidate_ids: candidateIds, use_decisions: evidence.map((item) => ({ evidence_id: item["证据ID"], decision: "pending", reason: "selected for review; adoption is decided when saving the plan" })) } : {}),
		created_at: new Date().toISOString(),
		selection_key: selectionKey,
		query,
		...(intent ? { retrieval_intent: intent, retrieval_intent_sha256: sha256(JSON.stringify(intent)) } : {}),
		requested_problems: problemRequest.requested,
		problems: problemRequest.normalized,
		requested_signals: signalRequest.requested,
		signals: signalRequest.normalized,
		query_coverage: selectedQueryCoverage,
		coverage: selectedCoverage,
		recent_work_counts: Object.fromEntries([...recentWorkCounts.entries()].sort()),
		work_distribution: workDistribution,
		...(previousChapterDiversity ? { previous_chapter_diversity: previousChapterDiversity } : {}),
		inputs,
		...(targetSource ? { target_source: targetSource, target_description_sha256: sha256(query) } : {}),
		...(stage === "prose" && phase === "post_draft" ? {
			draft_path: draftBinding.path,
			draft_sha256: draftBinding.sha256,
			prior_pre_receipt_id: priorPreReceiptId,
		} : {}),
		evidence_index: {
			path: pathForReceipt(relative(workspaceRoot, evidenceIndexPath)),
			sha256: await fileSha256(evidenceIndexPath),
		},
		...(activeEvidenceManifest ? { index_version: activeEvidenceManifest.version, eligibility_sha256: activeEvidenceManifest.files.eligibility.sha256 } : {}),
		...(evidenceAccess?.binding ? { learning_release: evidenceAccess.binding } : {}),
		evidence: evidence.map((item) => ({
			evidence_id: item["证据ID"],
			work_id: item["作品编号"],
			file_path: item["文件位置"],
			range: item["证据位置"],
			content_sha256: item.__contentSha256,
			problems: item["适用问题"],
			signals: item["内容信号"],
			...(item["配对键"] ? { pair_key: item["配对键"], pair_role: item["配对角色"], pair_scope: item["配对范围"] } : {}),
		})),
	};
	const receiptPath = resolve(directory, `${receiptId}.json`);
	await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
	return { id: receiptId, path: pathForReceipt(relative(project.directory, receiptPath)), status: receipt.status };
}

async function retrieveFullOutline(rows, named) {
	if (named.policy === "short-planning-v2") return retrievePlanningV2(rows, named, "full-outline");
	const project = await resolveShortProject(named.project_id);
	const version = Number(named.version);
	if (!Number.isInteger(version) || version < 1) throw new Error("--version must be a positive integer");
	const query = String(named.query ?? "").trim();
	if (!query) throw new Error("--query must describe the selected premise's situation, active choice, main resistance or opposition, and resulting change");
	assertReceiptQueryTerms(query, "full outline", { allowNonOpponent: true });
	const problemRequest = normalizedProblems(rows, "full-outline", named.problems, fullOutlineBaselineProblems);
	const signalRequest = normalizedSignals(named.signals, ["原状态", "触发事件", "人物行动", "对方回应", "实际结果", "情绪变化", "信息变化", "关系变化", "节奏变化"]);
	const inputBinding = await collectFullOutlineInputs(project.directory, project.manifest.project_id, true);
	assertQueryWorldConsistency(query, inputBinding.worldRules, "full outline");
	await assertQueryGroundedInInputs(project.directory, inputBinding.inputs, query, ["premise", "story_lead"], "full outline", { allowNonOpponent: true });
	const selectionKey = named.selection_key ?? `${project.manifest.project_id}:${version}:full-outline:${parseQueryIntent(query).positive_query}`;
	const recentWorkCounts = new Map();
	const scored = await scoreRows(rows, {
		stage: "full-outline",
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query,
		includeBoundary: false,
		selectionKey,
		recentWorkCounts,
	});
	const availableQueryCoverage = queryCoverage(scored, query);
	const workIds = selectSeedWorks(scored, problemRequest.normalized, signalRequest.normalized, 4, new Set(), 0, availableQueryCoverage.matched_terms);
	const selectedRows = selectGroupedEvidence(scored, workIds, problemRequest.normalized, signalRequest.normalized, 16, false, availableQueryCoverage.matched_terms);
	if (selectedRows.length < 12 || selectedRows.length > 16) throw new Error("full outline evidence must contain 12..16 units");
	if (new Set(selectedRows.map((row) => row["作品编号"])).size < 4) throw new Error("full outline evidence must use at least four works");
	const selectedQueryCoverage = assertReceiptQueryCoverage(selectedRows, query, "full outline");
	const evidence = await evidenceWithContent(selectedRows, { planning: true });
	const receipt = await writeEvidenceReceipt({
		project,
		chapter: 0,
		version,
		stage: "full-outline",
		phase: "pre_draft",
		isFinal: true,
		selectionKey,
		query,
		problemRequest,
		signalRequest,
		selectedRows,
		evidence,
		inputs: inputBinding.inputs,
		recentWorkCounts,
		targetSource: "confirmed_premise_and_story_lead",
	});
	const workDistribution = {};
	for (const row of selectedRows) workDistribution[row["作品编号"]] = (workDistribution[row["作品编号"]] ?? 0) + 1;
	return {
		ok: true,
		command: "retrieve-full-outline",
		project_id: project.manifest.project_id,
		version,
		phase: "pre_draft",
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query_coverage: selectedQueryCoverage,
		coverage: coverage(selectedRows, problemRequest.normalized, signalRequest.normalized),
		evidence_count: evidence.length,
		work_count: Object.keys(workDistribution).length,
		work_distribution: workDistribution,
		receipt,
		evidence: evidence.map(({ __contentSha256, ...item }) => item),
	};
}

async function retrieveChapterOutline(rows, named) {
	if (named.policy === "short-planning-v2") return retrievePlanningV2(rows, named, "chapter-outline");
	const project = await resolveShortProject(named.project_id);
	const chapter = Number(named.chapter);
	const version = Number(named.version);
	if (!Number.isInteger(chapter) || chapter < 1) throw new Error("--chapter must be a positive integer");
	if (!Number.isInteger(version) || version < 1) throw new Error("--version must be a positive integer");
	if (named.is_final !== "true" && named.is_final !== "false") throw new Error("--is-final must be true or false");
	const isFinal = named.is_final === "true";
	const query = String(named.query ?? "").trim();
	if (!query) throw new Error("--query must describe the pending chapter's starting state, opposing actions, change, result, and next pressure");
	assertReceiptQueryTerms(query, "chapter outline");
	const problemRequest = normalizedProblems(rows, "chapter-outline", named.problems, chapterOutlineBaselineProblems);
	const signalRequest = normalizedSignals(named.signals, ["原状态", "触发事件", "人物行动", "对方回应", "实际结果", "情绪变化", "信息变化", "Hook问题"]);
	const inputBinding = await collectChapterOutlineInputs(project.directory, project.manifest.project_id, chapter);
	if (isFinal && inputBinding.next) throw new Error("--is-final=true conflicts with an existing next chapter outline");
	if (inputBinding.current) {
		const currentDeclaresFinal = (await readFile(inputBinding.current, "utf8")).includes("全篇结束，无下一章");
		if (currentDeclaresFinal !== isFinal) throw new Error(`--is-final=${isFinal} conflicts with the current chapter outline`);
	}
	assertQueryWorldConsistency(query, inputBinding.worldRules, "chapter outline");
	await assertQueryGroundedInInputs(
		project.directory,
		inputBinding.inputs,
		query,
		inputBinding.current ? ["current_chapter_outline"] : ["full_outline"],
		"chapter outline",
	);
	const history = await recentReceiptData(project.directory, chapter, version, false, "chapter-outline");
	assertPreviousChapterReceiptAvailable(history, chapter, "chapter-outline");
	const selectionKey = named.selection_key ?? `${project.manifest.project_id}:${chapter}:${version}:chapter-outline:${parseQueryIntent(query).positive_query}`;
	const scored = await scoreRows(rows, {
		stage: "chapter-outline",
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query,
		includeBoundary: false,
		selectionKey,
		recentWorkCounts: history.workCounts,
	});
	const availableQueryCoverage = queryCoverage(scored, query);
	const workIds = selectSeedWorks(scored, problemRequest.normalized, signalRequest.normalized, 3, history.previousChapterWorkIds, chapter > 1 ? 2 : 0, availableQueryCoverage.matched_terms);
	const selectedRows = selectGroupedEvidence(scored, workIds, problemRequest.normalized, signalRequest.normalized, 12, !isFinal, availableQueryCoverage.matched_terms);
	if (selectedRows.length < 8 || selectedRows.length > 12) throw new Error("chapter outline evidence must contain 8..12 units");
	if (new Set(selectedRows.map((row) => row["作品编号"])).size < 3) throw new Error("chapter outline evidence must use at least three works");
	const selectedQueryCoverage = assertReceiptQueryCoverage(selectedRows, query, "chapter outline");
	const previousChapterDiversity = assertPreviousChapterDiversity(selectedRows, history, chapter, "chapter-outline");
	const evidence = await evidenceWithContent(selectedRows, { planning: true });
	const receipt = await writeEvidenceReceipt({
		project,
		chapter,
		version,
		stage: "chapter-outline",
		phase: "pre_draft",
		isFinal,
		selectionKey,
		query,
		problemRequest,
		signalRequest,
		selectedRows,
		evidence,
		inputs: inputBinding.inputs,
		recentWorkCounts: history.workCounts,
		targetSource: inputBinding.targetSource,
		previousChapterDiversity,
	});
	const workDistribution = {};
	for (const row of selectedRows) workDistribution[row["作品编号"]] = (workDistribution[row["作品编号"]] ?? 0) + 1;
	return {
		ok: true,
		command: "retrieve-chapter-outline",
		project_id: project.manifest.project_id,
		chapter,
		version,
		phase: "pre_draft",
		is_final: isFinal,
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query_coverage: selectedQueryCoverage,
		coverage: coverage(selectedRows, problemRequest.normalized, signalRequest.normalized),
		evidence_count: evidence.length,
		work_count: Object.keys(workDistribution).length,
		work_distribution: workDistribution,
		...(previousChapterDiversity ? { previous_chapter_diversity: previousChapterDiversity } : {}),
		receipt,
		evidence: evidence.map(({ __contentSha256, ...item }) => item),
	};
}

async function retrievePlanningV2(rows, named, stage) {
	const project = await resolveShortProject(named.project_id);
	const chapter = stage === "full-outline" ? 0 : Number(named.chapter);
	const version = Number(named.version);
	if (!Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(chapter) || (stage === "chapter-outline" && chapter < 1)) throw new Error("invalid planning chapter or version");
	if (stage === "chapter-outline" && !["true", "false"].includes(named.is_final)) throw new Error("--is-final must be true or false");
	const isFinal = stage === "full-outline" || named.is_final === "true";
	if (named.learning !== undefined && !["enabled", "disabled"].includes(named.learning)) throw new Error("invalid planning learning mode");
	const query = String(named.query ?? "").trim();
	const terms = queryTerms(query);
	if (!query || terms.length === 0) throw new Error("planning query must describe the current concrete story");
	const inputBinding = stage === "full-outline" ? await collectFullOutlineInputs(project.directory, project.manifest.project_id)
		: await collectChapterOutlineInputs(project.directory, project.manifest.project_id, chapter);
	if (isFinal && inputBinding.next) throw new Error("final marker conflicts with an existing next chapter outline");
	assertQueryWorldConsistency(query, inputBinding.worldRules, stage);
	const relevant = inputBinding.inputs.filter((input) => (stage === "full-outline" ? ["premise"] : inputBinding.current ? ["current_chapter_outline"] : ["full_outline"]).includes(input.role));
	const source = (await Promise.all(relevant.map((input) => readFile(resolve(project.directory, input.path), "utf8")))).join("\n").toLowerCase();
	if (!terms.some((term) => source.includes(term.toLowerCase()))) throw new Error("planning query is unrelated to the bound story input");
	const problemRequest = normalizedProblems(rows, stage, named.problems);
	const signalRequest = normalizedSignals(named.signals);
	const limit = Number(named.limit ?? 6);
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 12) throw new Error("planning --limit must be 1..12");
	const selectionKey = `${project.manifest.project_id}:${chapter}:${version}:${stage}:${query}:${named.learning ?? "enabled"}`;
	const scored = named.learning === "disabled" ? [] : await scoreRows(rows, { stage, query, problems: problemRequest.normalized, signals: signalRequest.normalized, includeBoundary: false, selectionKey });
	const selectedRows = selectProseEvidence(scored.filter((row) => row.__catalogScore > 0 || row.__reasons.matchedTerms.length > 0), limit);
	// Chapter Hook learning is optional. An adopted hook still needs its real payoff.
	for (let index = selectedRows.length - 1; index >= 0; index -= 1) {
		const row = selectedRows[index];
		if (row["配对角色"] !== "hook") continue;
		const payoff = scored.find((candidate) => candidate["配对键"] === row["配对键"] && candidate["配对角色"] === "payoff");
		if (!payoff) selectedRows.splice(index, 1);
		else if (!selectedRows.includes(payoff)) selectedRows.push(payoff);
	}
	const evidence = await evidenceWithContent(selectedRows, { planning: true });
	const learningStatus = named.learning === "disabled" ? "continue-without-learning" : evidence.length ? "selected" : "noRelevantEvidence";
	const learningReason = named.learning === "disabled" ? "planning learning explicitly disabled; prose learning is independent" : evidence.length ? "relevant eligible evidence selected for review" : "no relevant eligible evidence; preserve the current story design";
	const receipt = await writeEvidenceReceipt({ project, chapter, version, stage, phase: "pre_draft", isFinal, selectionKey, query, problemRequest, signalRequest,
		selectedRows, evidence, inputs: inputBinding.inputs, recentWorkCounts: new Map(), targetSource: inputBinding.targetSource ?? "confirmed_brief_and_premise",
		planningV2: true, learningStatus, learningReason, candidateIds: scored.map((row) => row["证据ID"]) });
	return { ok: true, command: `retrieve-${stage}`, status: learningStatus, policy_version: "short-planning-v2", project_id: project.manifest.project_id, chapter, version,
		is_final: isFinal, evidence_count: evidence.length, work_count: new Set(selectedRows.map((row) => row["作品编号"])).size, receipt,
		evidence: evidence.map(({ __contentSha256, ...item }) => item), learning_reason: learningReason };
}

export function selectProseEvidence(rows, limit = 8) {
	const seen = new Set();
	return [...rows].sort((a, b) => (b.__reasons?.expressionMatches?.length ?? 0) - (a.__reasons?.expressionMatches?.length ?? 0) || b.__score - a.__score)
		.filter((row) => {
			const span = row.__canonicalSpanId ?? `${row["文件位置"]}:${row["证据位置"]}`;
			if (seen.has(span)) return false;
			seen.add(span);
			return true;
		}).slice(0, limit);
}

async function retrieveProse(rows, named) {
	const project = await resolveShortProject(named.project_id);
	const chapter = Number(named.chapter);
	const version = named.version === undefined ? null : Number(named.version);
	if (!Number.isInteger(chapter) || chapter < 1) throw new Error("--chapter must be a positive integer");
	if (version !== null && (!Number.isInteger(version) || version < 1)) throw new Error("--version must be a positive integer");
	if (named.phase !== "pre_draft" && named.phase !== "post_draft") throw new Error("--phase must be pre_draft or post_draft");
	if (named.phase === "post_draft" && version === null) throw new Error("post_draft retrieval requires --version for exact first-draft binding");
	if (named.is_final !== "true" && named.is_final !== "false") throw new Error("--is-final must be true or false");
	const isFinal = named.is_final === "true";
	const query = String(named.query ?? "").trim();
	if (!query) throw new Error("--query must describe the current scene pressure, action, change, and result");
	const problemAdditions = [];
	const signalAdditions = [];
	const problemRequest = normalizedProblems(rows, "prose", named.problems, problemAdditions);
	const signalRequest = normalizedSignals(named.signals, signalAdditions);
	const intent = retrievalIntent({ ...named, query }, "prose", problemRequest, signalRequest);
	if (named.phase === "post_draft" && problemRequest.normalized.length === 0 && intent.expression_needs.length === 0) {
		throw new Error("post_draft retrieval requires a diagnosed problem or expression need");
	}
	const inputBinding = await collectProseInputs(project.directory, project.manifest.project_id, chapter, isFinal);
	assertQueryWorldConsistency(query, inputBinding.worldRules, "prose");
	const inputs = inputBinding.inputs;
	const history = await recentReceiptData(project.directory, chapter, version, named.phase === "post_draft");
	if (named.phase === "post_draft" && !history.currentPreDraft) throw new Error("post_draft retrieval requires a ready pre_draft receipt for the same chapter and version");
	await assertQueryGroundedInInputs(project.directory, inputs, query, ["current_chapter_outline"], `prose ${named.phase}`, { prose: true });
	let draftBinding = null;
	let priorPreReceiptId = null;
	if (named.phase === "post_draft") {
		assertMatchingPreDraftReceipt(history.currentPreDraft, {
			projectId: project.manifest.project_id,
			chapter,
			version,
			isFinal,
			inputs,
		});
		draftBinding = await bindPostDraft(project.directory, named.draft_path, chapter, version);
		priorPreReceiptId = history.currentPreDraft.receipt_id;
	}
	const selectionKey = `${named.selection_key ?? `${project.manifest.project_id}:${chapter}:${version ?? "unversioned"}:${named.phase}`}:${sha256(JSON.stringify(intent))}`;
	if (named.learning !== undefined && !["enabled", "disabled"].includes(named.learning)) throw new Error("invalid prose learning mode");
	const learningStatus = named.learning === "disabled" ? "continue-without-learning" : "noRelevantEvidence";
	const scored = named.learning === "disabled" ? [] : await scoreRows(rows, {
		stage: "prose",
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query,
		expressionNeeds: intent.expression_needs,
		includeBoundary: false,
		selectionKey,
		recentWorkCounts: history.workCounts,
		excludedEvidenceIds: history.excludedEvidenceIds,
	});
	const availableQueryCoverage = queryCoverage(scored, query);
	if (scored.length === 0 || (availableQueryCoverage.matched_terms.length === 0 && !scored.some((row) => row.__reasons.expressionMatches.length > 0))) {
		const receipt = named.phase === "pre_draft"
			? await writeEvidenceReceipt({
				project,
				chapter,
				version,
				stage: "prose",
				phase: named.phase,
				isFinal,
				selectionKey,
				query,
				problemRequest,
				signalRequest,
				selectedRows: [],
				evidence: [],
				inputs,
				recentWorkCounts: history.workCounts,
				learningStatus,
				learningReason: named.learning === "disabled" ? "prose learning explicitly disabled; planning learning is independent" : "no relevant eligible evidence",
				retrievalIntent: intent,
			})
			: null;
		return {
			ok: true,
			command: "retrieve-prose",
			status: learningStatus,
			retrieval_intent: intent,
			retrieval_intent_sha256: sha256(JSON.stringify(intent)),
			project_id: project.manifest.project_id,
			chapter,
			version,
			phase: named.phase,
			is_final: isFinal,
			problems: problemRequest.normalized,
			signals: signalRequest.normalized,
			evidence_count: 0,
			work_count: 0,
			...(receipt ? { receipt } : {}),
			evidence: [],
		};
	}
	const limit = Number(named.limit ?? (named.phase === "pre_draft" ? 8 : 4));
	if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw new Error("prose --limit must be 1..8");
	const selectedRows = selectProseEvidence(scored, limit);
	const selectedQueryCoverage = queryCoverage(selectedRows, query);
	const previousChapterDiversity = describePreviousChapterDiversity(selectedRows, history, chapter);
	const evidence = await evidenceWithContent(selectedRows);
	const receipt = await writeEvidenceReceipt({
		project,
		chapter,
		version,
		stage: "prose",
		phase: named.phase,
		isFinal,
		selectionKey,
		query,
		problemRequest,
		signalRequest,
		selectedRows,
		evidence,
		inputs,
		recentWorkCounts: history.workCounts,
		draftBinding,
		priorPreReceiptId,
		previousChapterDiversity,
		retrievalIntent: intent,
	});
	const workDistribution = {};
	for (const row of selectedRows) workDistribution[row["作品编号"]] = (workDistribution[row["作品编号"]] ?? 0) + 1;
	return {
		ok: true,
		command: "retrieve-prose",
		project_id: project.manifest.project_id,
		retrieval_intent: intent,
		retrieval_intent_sha256: sha256(JSON.stringify(intent)),
		chapter,
		version,
		phase: named.phase,
		is_final: isFinal,
		problems: problemRequest.normalized,
		signals: signalRequest.normalized,
		query_coverage: selectedQueryCoverage,
		coverage: coverage(selectedRows, problemRequest.normalized, signalRequest.normalized),
		evidence_count: evidence.length,
		work_count: Object.keys(workDistribution).length,
		work_distribution: workDistribution,
		...(previousChapterDiversity ? { previous_chapter_diversity: previousChapterDiversity } : {}),
		receipt,
		evidence: evidence.map(({ __contentSha256, ...item }) => item),
	};
}

async function validate(rows) {
	const ids = new Set();
	const works = new Set();
	const files = new Map();
	for (const row of rows) {
		if (ids.has(row["证据ID"])) throw new Error(`duplicate evidence ID: ${row["证据ID"]}`);
		ids.add(row["证据ID"]);
		works.add(row["作品编号"]);
		if (!files.has(row["文件位置"])) files.set(row["文件位置"], splitLines(await readCreationAnalysis(workspaceRoot, row["文件位置"])));
		const lines = files.get(row["文件位置"]);
		const { start, end } = parseRange(row["证据位置"]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${row["证据ID"]} points outside ${row["文件位置"]}`);
		if (!Array.isArray(row["适用问题"]) || row["适用问题"].length === 0) throw new Error(`${row["证据ID"]} has no problems`);
		if (!Array.isArray(row["适用阶段"]) || row["适用阶段"].length === 0) throw new Error(`${row["证据ID"]} has no stages`);
		if (row["配对键"] && (!["hook", "payoff"].includes(row["配对角色"]) || !["chapter", "scene"].includes(row["配对范围"]))) {
			throw new Error(`${row["证据ID"]} has invalid pair metadata`);
		}
	}
	const pairRoles = new Map();
	for (const row of rows) {
		if (!row["配对键"]) continue;
		if (!pairRoles.has(row["配对键"])) pairRoles.set(row["配对键"], new Set());
		pairRoles.get(row["配对键"]).add(row["配对角色"]);
	}
	for (const [pairKey, roles] of pairRoles) {
		if (!roles.has("hook") || !roles.has("payoff")) throw new Error(`${pairKey} is not a true Hook/payoff pair`);
	}
	const pointers = await readJsonLines(pointerIndexPath);
	for (const pointer of pointers) {
		const lines = files.get(pointer["文件位置"]) ?? splitLines(await readCreationAnalysis(workspaceRoot, pointer["文件位置"]));
		const match = /^L(\d+)-L(\d+):/u.exec(pointer["证据位置"]);
		if (!match) throw new Error(`invalid pointer range: ${pointer["证据位置"]}`);
		const start = Number(match[1]);
		const end = Number(match[2]);
		if (start < 1 || start > end || end > lines.length) throw new Error(`${pointer["作品编号"]} pointer outside ${pointer["文件位置"]}`);
	}
	return {
		ok: true,
		command: "validate",
		pointer_records: pointers.length,
		evidence_units: rows.length,
		works: works.size,
		files: files.size,
		problems: new Set(rows.flatMap((row) => row["适用问题"])).size,
		stages: [...new Set(rows.flatMap((row) => row["适用阶段"]))].sort(),
	};
}

async function main() {
	const argv = process.argv.slice(2);
	const command = argv[0];
	if (argv.length === 0 || command === "--help" || command === "-h") return helpResult();
	if (argv.includes("--help") || argv.includes("-h")) {
		if (!retrieverCommands.includes(command)) throw new Error(`unknown command: ${command}`);
		return helpResult(command);
	}
	const parsed = parseArguments(argv);
	const named = parsed.named;
	if (named.policy !== undefined && !["short-planning-v2", "compact-v2"].includes(named.policy)) throw new Error(`unknown retrieval policy: ${named.policy}`);
	if (await exists(resolve(learningRoot, "active-evidence-index.json"))) {
		const active = await loadEvidenceSnapshot(learningRoot);
		evidenceIndexPath = active.evidencePath;
		pointerIndexPath = active.pointerPath;
		activeEvidenceManifest = active.manifest;
	} else if (await exists(resolve(learningRoot, "short-quality-policy.json"))) {
		throw new Error("quality-v2 runtime requires its active evidence index and eligibility metadata");
	}
	const rows = await readJsonLines(evidenceIndexPath);
	annotateCanonicalSpans(rows);
	if (!["stats", "validate"].includes(command)) {
		const project = named.project_id ? await resolveShortProject(named.project_id) : null;
		evidenceAccess = await loadShortEvidenceAccess({ workspaceRoot, projectDirectory: project?.directory, indexVersion: activeEvidenceManifest?.version });
		if (project) {
			const stage = named.stage ?? command.replace(/^retrieve-/u, "");
			const planning = resolve(project.directory, "planning");
			const paths = [["creation_brief", resolve(planning, "creation-brief.json")]];
			if (stage !== "story-direction") paths.push(["premise", resolve(planning, "premise-contract.json")]);
			if (["chapter-outline", "prose", "revision"].includes(stage)) paths.push(["story_lead", await latestMatching(planning, /^story-lead(?:-v\d+)?\.md$/u, "story lead", false)]);
			if (["chapter-outline", "prose", "revision"].includes(stage)) paths.push(["full_outline", await latestMatching(planning, /^full-outline(?:-v\d+)?\.md$/u, "full outline", false)]);
			if (named.chapter) paths.push(["current_chapter_outline", await latestMatching(resolve(planning, "chapter-outline"), new RegExp(`^chapter-${String(named.chapter).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u"), "chapter outline", false)]);
			for (const [role, path] of paths) if (path && await exists(path)) currentRetrievalInputs.push({ role, text: await readFile(path, "utf8") });
		}
	}
	if (activeEvidenceManifest && ["retrieve-full-outline", "retrieve-chapter-outline"].includes(command)) named.policy = "short-planning-v2";
	if (command === "search") return search(rows, named);
	if (command === "read") return readEvidence(rows, named);
	if (command === "read-groups") return readGroups(rows, named);
	if (command === "retrieve-full-outline") return retrieveFullOutline(rows, named);
	if (command === "retrieve-chapter-outline") return retrieveChapterOutline(rows, named);
	if (command === "retrieve-prose") return retrieveProse(rows, named);
	if (command === "validate") return validate(rows);
	if (command === "stats") return {
		ok: true,
		command: "stats",
		evidence_units: rows.length,
		works: new Set(rows.map((row) => row["作品编号"])).size,
		files: new Set(rows.map((row) => row["文件位置"])).size,
		problems: Object.fromEntries([...new Set(rows.flatMap((row) => row["适用问题"]))].sort().map((problem) => [problem, rows.filter((row) => row["适用问题"].includes(problem)).length])),
	};
	throw new Error(`commands: ${retrieverCommands.join(", ")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		console.log(JSON.stringify(await main(), null, 2));
	} catch (error) {
		console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
		process.exitCode = 2;
	}
}
