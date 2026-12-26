import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { retrieveLongCraftEvidence } from "./long-craft-retriever.mjs";
import { projectLongFusionSkill } from "./long-fusion-skill-policy.mjs";
import { assertNovelResourceAllowed } from "./novel-domain-router.mjs";

const STAGES = new Set([
	"story-innovation",
	"story-director",
	"outline-planner",
	"volume-planner",
	"chapter-planner",
	"prose",
	"revision",
]);
const STAGE_NEEDS = Object.freeze({
	"story-innovation": ["故事方向", "核心选择", "人物目标", "后续发展"],
	"story-director": ["人物欲望", "恐惧", "关系策略", "保护与反应"],
	"outline-planner": ["因果事件", "关系后果", "回报", "长期连续性"],
	"volume-planner": ["卷内等待点", "场景推进", "回报", "余波", "未解决问题"],
	"chapter-planner": ["本章事件", "人物选择", "关系变化", "事实范围", "结尾变化"],
	prose: ["正文表达", "心理", "对话", "动作", "场景细节"],
	revision: ["正文表达", "连续性", "人物策略", "健康变体"],
});

function within(root, candidate) {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function normalizeStage(stage) {
	if (typeof stage !== "string" || !STAGES.has(stage)) throw new Error(`unsupported long learning stage: ${String(stage)}`);
	return stage;
}

function decisionForEvidence(stage, evidence) {
	return evidence.map((item) => ({
		evidenceId: item.evidenceId,
		decision: "retain",
		reason: `阶段 ${stage} 仅保留可核验观察；是否采用由当前故事事实决定`,
		artifactLocation: null,
	}));
}

function attachmentFor(stage, retrieval, expressionNeeds, includeCases) {
	const cards = retrieval.evidence.map((item) => item.card);
	const observations = cards.map((card) => ({
		assetId: card.assetId,
		observation: card.observation,
		boundary: card.doNotTransfer ?? [],
		applicableWhen: card.applicableWhen,
	}));
	const cases = cards.filter((card) => includeCases && card.concreteCase).map((card) => ({
		assetId: card.assetId,
		case: card.concreteCase,
		problems: card.problems ?? [],
	}));
	const expressions = expressionNeeds?.length
		? cards.filter((card) => card.expressionSpanRef).slice(0, 2).map((card) => ({ assetId: card.assetId, reference: card.expressionSpanRef }))
		: [];
	return {
		schemaVersion: "long-stage-learning-attachment-v1",
		stage,
		needs: STAGE_NEEDS[stage],
		retrievalReason: retrieval.reason,
		releaseId: retrieval.releaseId ?? null,
		observations,
		concreteCases: cases,
		expressionSpans: expressions,
		boundaries: ["材料只提供观察和边界，不替代当前项目事实", "不得复制来源正文或把计划写成已发生事实"],
	};
}

function safeArtifactTarget(root, target) {
	if (target === undefined || target === null || target === "") return null;
	if (typeof target !== "string" || isAbsolute(target)) throw new Error("artifactTarget must be a project-relative path");
	const absolute = resolve(root, target);
	if (!within(root, absolute)) throw new Error("artifactTarget escapes project");
	return target.replaceAll("\\", "/");
}

function decodeJsonPointerToken(token) {
	return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

function readJsonPointer(document, pointer) {
	if (pointer === "") return document;
	if (!pointer.startsWith("/")) throw new Error("adopt JSON Pointer must start with /");
	let current = document;
	for (const token of pointer.slice(1).split("/").map(decodeJsonPointerToken)) {
		if (current === null || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, token)) {
			throw new Error("adopt artifact JSON Pointer does not exist");
		}
		current = current[token];
	}
	return current;
}

async function bindArtifactLocation(root, location) {
	const separator = location.indexOf("#");
	const artifactPath = separator < 0 ? location : location.slice(0, separator);
	const section = separator < 0 ? null : location.slice(separator + 1);
	if (isAbsolute(artifactPath) || !within(root, resolve(root, artifactPath))) throw new Error("adopt artifact escapes project");
	const actualPath = await realpath(resolve(root, artifactPath));
	if (!within(root, actualPath)) throw new Error("adopt artifact escapes project");
	const content = await readFile(actualPath, "utf8");
	let selected = content;
	if (section) {
		if (section.startsWith("/")) {
			if (!artifactPath.toLowerCase().endsWith(".json")) throw new Error("adopt JSON Pointer requires a JSON artifact");
			const value = readJsonPointer(JSON.parse(content), section);
			selected = typeof value === "string" ? value : JSON.stringify(value);
		} else if (!content.includes(section)) {
			throw new Error("adopt artifact section does not exist");
		}
	}
	return {
		path: artifactPath.replaceAll("\\", "/"),
		section,
		sha256: createHash("sha256").update(content).digest("hex"),
		...(section ? { selectedSha256: createHash("sha256").update(selected).digest("hex") } : {}),
	};
}

/** @param {{ workspaceRoot: string, projectId?: string, projectDirectory?: string, stage: string, currentScope?: string, genre?: string, compatibility?: { genres: string[], povs: string[], relationships: string[], excludedContent: string[] }, expressionNeeds?: string[], limit?: number, maxCharacters?: number, artifactTarget?: string, persist?: boolean }} options */
export async function prepareLongStageLearning({
	workspaceRoot,
	projectId,
	projectDirectory,
	stage,
	currentScope = "",
	genre = "",
	compatibility,
	expressionNeeds = [],
	limit = 3,
	maxCharacters = 7000,
	includeCases = true,
	artifactTarget,
	persist = true,
}) {
	const normalizedStage = normalizeStage(stage);
	assertNovelResourceAllowed({ workspaceRoot, projectId, projectDirectory, resourceId: "prompt:long-planning-v2" });
	const policyPath = "novel-domains/long-form/prompts/planning-policy-long-v2.md";
	const policyText = (await readFile(resolve(workspaceRoot, policyPath), "utf8")).replaceAll("\r\n", "\n");
	const stageHeading = { "story-innovation": "故事方向 story-innovation", "story-director": "人物 story-director",
		"outline-planner": "全书大纲 outline-planner", "volume-planner": "卷纲 volume-planner", "chapter-planner": "章纲 chapter-planner" }[normalizedStage];
	const policySection = stageHeading ? policyText.split(`## ${stageHeading}\n`)[1]?.split("\n## ")[0] : null;
	if (stageHeading && !policySection) throw new Error("long stage policy section is missing");
	const skillPath = stageHeading ? `.pi/skills/novel-${normalizedStage}/SKILL.md` : null;
	const skillText = skillPath ? await readFile(resolve(workspaceRoot, skillPath), "utf8") : null;
	const effectivePolicy = stageHeading ? `${projectLongFusionSkill(skillText)}\n\n${policyText.split("\n## ")[0]}\n\n## ${stageHeading}\n${policySection}` : null;
	const retrieval = await retrieveLongCraftEvidence({
		workspaceRoot,
		projectId,
		projectDirectory,
		stage: normalizedStage,
		currentScope,
		genre,
		compatibility,
		expressionNeeds,
		limit: Math.min(Math.max(limit, 0), 3),
		maxCharacters: Math.floor(maxCharacters / 2),
	});
	const attachment = attachmentFor(normalizedStage, retrieval, expressionNeeds, includeCases);
	const decisions = decisionForEvidence(normalizedStage, retrieval.evidence);
	const root = resolve(projectDirectory ?? retrieval.project_directory ?? "");
	const target = safeArtifactTarget(root, artifactTarget);
	const receipt = {
		schemaVersion: "long-stage-learning-receipt-v1",
		receiptId: randomUUID(),
		projectId: projectId ?? null,
		stage: normalizedStage,
		retrievalReason: retrieval.reason,
		retrievalDiagnostics: retrieval.diagnostics,
		releaseId: retrieval.releaseId ?? null,
		injectedIds: retrieval.evidence.map((item) => item.evidenceId),
		decisions,
		artifactTarget: target,
		resources: [...retrieval.resources, { path: policyPath, sha256: createHash("sha256").update(await readFile(resolve(workspaceRoot, policyPath))).digest("hex") }],
		createdAt: new Date().toISOString(),
	};
	if (skillPath) receipt.resources.push({ path: skillPath, sha256: createHash("sha256").update(skillText).digest("hex") });
	if (persist) {
		if (!projectDirectory) throw new Error("projectDirectory is required to persist a learning receipt");
		const receiptPath = resolve(projectDirectory, "state", "long-learning", normalizedStage, `${receipt.receiptId}.json`);
		if (!within(resolve(projectDirectory), receiptPath)) throw new Error("learning receipt escapes project");
		await mkdir(resolve(receiptPath, ".."), { recursive: true });
		await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
		return { stage: normalizedStage, effectivePolicy, attachment, decisions, receipt: { ...receipt, path: relative(resolve(projectDirectory), receiptPath).replaceAll("\\", "/") } };
	}
	return { stage: normalizedStage, effectivePolicy, attachment, decisions, receipt };
}

export const LONG_LEARNING_STAGES = Object.freeze([...STAGES]);

export async function recordLongLearningDecisions({ projectDirectory, stage, receiptId, decisions }) {
	normalizeStage(stage);
	if (!/^[a-f0-9-]{36}$/u.test(receiptId)) throw new Error("invalid learning receipt id");
	const path = resolve(projectDirectory, "state/long-learning", stage, `${receiptId}.json`);
	const root = await realpath(projectDirectory);
	if (!within(root, await realpath(path))) throw new Error("learning receipt escapes project");
	const receipt = JSON.parse(await readFile(path, "utf8"));
	if (receipt.schemaVersion !== "long-stage-learning-receipt-v1" || receipt.stage !== stage) throw new Error("invalid learning receipt");
	const injected = new Set(receipt.injectedIds);
	if (!Array.isArray(decisions) || decisions.length !== injected.size || new Set(decisions.map((item) => item.evidenceId)).size !== injected.size) throw new Error("decisions must cover each injected evidence id exactly once");
	for (const item of decisions) {
		if (!injected.has(item.evidenceId) || !["adopt", "retain", "not-applicable"].includes(item.decision) || typeof item.reason !== "string" || !item.reason.trim()) throw new Error("invalid learning decision");
		if (item.decision === "adopt" && !item.artifactLocation?.trim()) throw new Error("adopt requires an affected artifact location");
		if (item.decision === "adopt") item.artifactBinding = await bindArtifactLocation(root, item.artifactLocation.trim());
	}
	const result = { ...receipt, decisions, decisionStatus: "recorded", decisionRecordedAt: new Date().toISOString() };
	const decisionPath = path.replace(/\.json$/u, "-decisions.json");
	await writeFile(decisionPath, `${JSON.stringify(result, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
	return { receiptId, stage, decisions, path: relative(resolve(projectDirectory), decisionPath).replaceAll("\\", "/") };
}
