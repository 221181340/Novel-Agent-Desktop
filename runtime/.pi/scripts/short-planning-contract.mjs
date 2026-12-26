import { readFile, lstat, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { digest, loadEvidenceSnapshot } from "../../novel-domains/short-form/learning/scripts/creation-evidence-store.mjs";
import { validateShortEvidenceAccess } from "./short-evidence-access.mjs";

export const isShortPlanningV2 = (content) => /^---\r?\n[\s\S]*?^planning_contract_version:\s*short-planning-v2\s*$[\s\S]*?^---\s*$/mu.test(content);
const fields = ["本章承接什么局面", "关键人物此刻想要什么", "本章实际发生的事件、选择或关系变化", "结尾相较开头改变了什么", "必须保留的事实、本章范围与不能提前揭示的信息"];

function meaningful(value, label) {
	const text = value.trim();
	if (!text || /^(?:待定|待补充|略|TODO|无|同上|推进情节|推动剧情|推进关系|制造悬念|强化冲突|完成情绪升级|人物作出选择|发生变化|保留事实)[。.!！]?$/iu.test(text)) throw new Error(`short planning field is empty or abstract: ${label}`);
	return text;
}

export function validateShortPlanningContent(content, stage) {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
	if (!frontmatter || !isShortPlanningV2(content)) throw new Error("missing short-planning-v2 contract marker");
	const metadata = {};
	for (const line of frontmatter[1].split(/\r?\n/u)) {
		const match = /^([a-z_]+):\s*(.*?)\s*$/u.exec(line);
		if (!match || Object.hasOwn(metadata, match[1])) throw new Error("invalid or duplicate planning metadata");
		metadata[match[1]] = match[2];
	}
	if (metadata.planning_contract_version !== "short-planning-v2") throw new Error("unsupported planning contract");
	if (stage === "full-outline") {
		for (const heading of ["一、故事导语", "二、一句话故事", "三、人物关系", "四、主线大纲", "六、结局兑现"]) {
			const section = new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "mu").exec(content);
			meaningful(section?.[1] ?? "", heading);
		}
		return { stage, fields: {} };
	}
	if (!/^[1-9]\d*$/u.test(metadata.chapter ?? "") || !["true", "false"].includes(metadata.is_final)) throw new Error("chapter outline needs a valid chapter number and final marker");
	const isFinal = metadata.is_final === "true";
	const names = [...fields, isFinal ? "终章如何兑现与收束" : "读者为什么继续关心"];
	const values = {};
	for (const field of names) {
		const match = new RegExp(`^(?:[-*]\\s*)?${field}[：:]\\s*(.+)$`, "mu").exec(content);
		values[field] = meaningful(match?.[1] ?? "", field);
	}
	if (new Set(Object.values(values)).size !== names.length) throw new Error("chapter outline repeats one statement across fields");
	if (isFinal && !values[names.at(-1)].includes("全篇结束，无下一章")) throw new Error("final chapter must explicitly close the story");
	if (!isFinal && content.includes("全篇结束，无下一章")) throw new Error("chapter final marker conflicts with its content");
	return { stage, chapter: Number(metadata.chapter), isFinal, fields: values };
}

async function safeRead(root, name) {
	const path = resolve(root, name);
	const rel = relative(root, path);
	if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || /^(?:[A-Za-z]:|[\\/])/u.test(rel)) throw new Error("planning resource escapes its root");
	let cursor = resolve(root);
	for (const part of rel.split(sep)) {
		cursor = resolve(cursor, part);
		if ((await lstat(cursor)).isSymbolicLink()) throw new Error("planning resources cannot use symlinks");
	}
	return { path, content: await readFile(path, "utf8") };
}

async function currentPlanningPaths(root, stage, chapter, excludeTarget) {
	const paths = new Map([["creation_brief", "planning/creation-brief.json"], ["premise", "planning/premise-contract.json"]]);
	async function latest(role, directory, pattern, required = true) {
		let names;
		try { names = await readdir(resolve(root, directory)); }
		catch (error) { if (error.code !== "ENOENT" || required) throw error; names = []; }
		const selected = names.filter((name) => pattern.test(name) && `${directory}/${name}` !== excludeTarget)
			.sort((a, b) => Number(/-v(\d+)/u.exec(b)?.[1] ?? 0) - Number(/-v(\d+)/u.exec(a)?.[1] ?? 0))[0];
		if (selected) paths.set(role, `${directory}/${selected}`);
		else if (required) throw new Error(`missing current planning input ${role}`);
	}
	if (stage === "chapter-outline") {
		await latest("story_lead", "planning", /^story-lead(?:-v\d+)?\.md$/u);
		await latest("full_outline", "planning", /^full-outline(?:-v\d+)?\.md$/u);
		for (const [role, number] of [["current_chapter_outline", chapter], ["previous_chapter_outline", chapter - 1], ["next_chapter_outline", chapter + 1]]) {
			if (number < 1) continue;
			await latest(role, "planning/chapter-outline", new RegExp(`^chapter-${String(number).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u"), false);
		}
	}
	return paths;
}

export async function validateShortPlanningReceipt(args) {
	const { workspaceRoot, projectDirectory, projectId, stage, normalizedContent: content, targetRelativePath, receiptIds } = args;
	const contract = validateShortPlanningContent(content, stage);
	const chapter = stage === "full-outline" ? 0 : args.chapter;
	if (stage === "chapter-outline" && chapter !== contract.chapter) throw new Error("chapter number conflicts with saved outline");
	if (!Array.isArray(receiptIds) || receiptIds.length !== 1 || !/^[a-f0-9-]{36}$/u.test(receiptIds[0])) throw new Error("planning requires exactly one valid evidence receipt");
	let loaded;
	try { loaded = await safeRead(projectDirectory, `state/evidence-receipts/chapter-${String(chapter).padStart(4, "0")}/${receiptIds[0]}.json`); }
	catch (error) { if (error.code === "ENOENT") throw new Error(`planning evidence receipt does not exist: ${receiptIds[0]}`); throw error; }
	const receipt = JSON.parse(loaded.content);
	if (receipt.schema_version !== "short-evidence-receipt-v3" || receipt.policy_version !== "short-planning-v2" || receipt.receipt_id !== receiptIds[0]
		|| receipt.project_id !== projectId || receipt.chapter !== chapter || receipt.version !== (args.version ?? 1) || receipt.stage !== stage || receipt.phase !== "pre_draft"
		|| receipt.is_final !== (stage === "full-outline" || contract.isFinal)) throw new Error("planning evidence receipt is bound to a different project, stage, chapter, version or final marker");
	if (!Array.isArray(receipt.evidence) || !["selected", "noRelevantEvidence", "continue-without-learning"].includes(receipt.learning_status)
		|| typeof receipt.learning_reason !== "string" || !receipt.learning_reason.trim()
		|| (receipt.learning_status === "selected" ? !receipt.evidence.length : receipt.evidence.length !== 0)) throw new Error("invalid planning evidence use state");
	const idempotent = receipt.status === "consumed" && receipt.consumed_by?.target_relative_path === targetRelativePath && receipt.consumed_by?.content_sha256 === digest(content);
	if (!idempotent && receipt.status !== "ready") throw new Error("planning evidence receipt has already been consumed");
	const indexRoot = resolve(workspaceRoot, "novel-domains/short-form/learning");
	let active;
	try { await lstat(resolve(indexRoot, "active-evidence-index.json")); active = await loadEvidenceSnapshot(indexRoot); }
	catch (error) {
		// Only a genuinely legacy installation may lack the active pointer.
		if (error.code !== "ENOENT" || error.path !== resolve(indexRoot, "active-evidence-index.json")) throw error;
		try { await lstat(resolve(indexRoot, "short-quality-policy.json")); throw new Error("quality-v2 active index is missing"); }
		catch (missing) { if (missing.code !== "ENOENT") throw missing; }
	}
	const indexPath = active ? relative(workspaceRoot, active.evidencePath).replaceAll("\\", "/") : "novel-domains/short-form/learning/SHORT-CREATION-EVIDENCE-INDEX.jsonl";
	const indexed = await safeRead(workspaceRoot, indexPath);
	if (receipt.evidence_index?.path !== indexPath || receipt.evidence_index?.sha256 !== digest(indexed.content)
		|| (active && (receipt.index_version !== active.manifest.version || receipt.eligibility_sha256 !== active.manifest.files.eligibility.sha256))) throw new Error("planning evidence index or eligibility changed after receipt creation");
	const inputs = receipt.inputs;
	if (!Array.isArray(inputs) || new Set(inputs.map((input) => input.role)).size !== inputs.length) throw new Error("invalid or duplicate planning inputs");
	const required = ["creation_brief", "premise", ...(stage === "chapter-outline" ? ["story_lead", "full_outline"] : [])];
	if (required.some((role) => !inputs.some((input) => input.role === role))) throw new Error("planning receipt is missing a required input");
	const currentPaths = await currentPlanningPaths(projectDirectory, stage, chapter, idempotent ? targetRelativePath : null);
	if (inputs.length !== currentPaths.size || inputs.some((input) => input.path.replaceAll("\\", "/") !== currentPaths.get(input.role))) throw new Error("current upstream input versions or adjacent chapter outlines changed after planning receipt");
	if (!idempotent) {
		try {
			const target = await safeRead(projectDirectory, targetRelativePath);
			if (target.content !== content) throw new Error("existing planning version cannot be overwritten; save a new version");
		} catch (error) { if (error.code !== "ENOENT") throw error; }
		const directory = stage === "full-outline" ? "planning" : "planning/chapter-outline";
		const base = stage === "full-outline" ? "full-outline" : `chapter-${String(chapter).padStart(4, "0")}-outline`;
		let names;
		try { names = await readdir(resolve(projectDirectory, directory)); }
		catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
		const pattern = new RegExp(`^${base}(?:-v(\\d+))?\\.md$`, "u");
		if (names.some((name) => pattern.test(name) && Number(pattern.exec(name)?.[1] ?? 0) > (args.version ?? 1))) throw new Error("planning version cannot roll back the latest saved version");
	}
	const sources = new Map();
	for (const input of inputs) {
		const data = await safeRead(projectDirectory, input.path);
		if (digest(data.content) !== input.sha256) throw new Error(`upstream input ${input.role} changed after planning receipt`);
		sources.set(input.role, data.content);
	}
	const brief = JSON.parse(sources.get("creation_brief"));
	const premise = JSON.parse(sources.get("premise"));
	if (brief.project_id !== projectId || brief.status !== "confirmed" || premise.status !== "confirmed") throw new Error("planning requires the confirmed current project inputs");
	const source = [...sources.values()].join("\n");
	const terms = [...new Intl.Segmenter("zh-CN", { granularity: "word" }).segment(receipt.query ?? "")].filter((item) => item.isWordLike && item.segment.length > 1).map((item) => item.segment);
	if (!terms.some((term) => source.includes(term))) throw new Error("planning query is unrelated to its bound story");
	const rows = new Map(indexed.content.split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line)).map((row) => [row["证据ID"], row]));
	const evidenceAccess = await validateShortEvidenceAccess({ workspaceRoot, projectDirectory, indexVersion: active?.manifest.version }, receipt);
	const decisions = args.shortLearningDecisions ?? [];
	if (!Array.isArray(decisions) || decisions.length !== receipt.evidence.length || new Set(decisions.map((item) => item.evidenceId)).size !== decisions.length
		|| decisions.some((item) => !receipt.evidence.some((evidence) => evidence.evidence_id === item.evidenceId) || !["adopt", "retain", "not-applicable"].includes(item.decision) || typeof item.reason !== "string" || !item.reason.trim())) throw new Error("planning evidence decisions require each selected ID exactly once and a reason");
	const seen = new Set();
	for (const item of receipt.evidence) {
		const row = rows.get(item.evidence_id);
		if (!row || row["作品编号"] !== item.work_id || row["文件位置"] !== item.file_path || row["证据位置"] !== item.range
			|| row["配对键"] !== item.pair_key || row["配对角色"] !== item.pair_role || row["配对范围"] !== item.pair_scope
			|| JSON.stringify(row["适用问题"]) !== JSON.stringify(item.problems) || JSON.stringify(row["内容信号"]) !== JSON.stringify(item.signals)
			|| !evidenceAccess.allows(row, stage)) throw new Error("planning evidence metadata is not canonical or eligible");
		const span = `${item.file_path}:${item.range}`;
		if (seen.has(span)) throw new Error("duplicate canonical evidence span");
		seen.add(span);
		const range = /^L(\d+)-L(\d+)$/u.exec(item.range);
		const report = await safeRead(workspaceRoot, item.file_path);
		const lines = report.content.replaceAll("\r\n", "\n").split("\n");
		if (!range || Number(range[1]) < 1 || Number(range[2]) < Number(range[1]) || Number(range[2]) > lines.length) throw new Error("invalid evidence range");
		if (digest(lines.slice(Number(range[1]) - 1, Number(range[2])).join("\n")) !== item.content_sha256) throw new Error("planning evidence content changed");
		const decision = decisions.find((item) => item.evidenceId === row["证据ID"]);
		if (decision.decision === "adopt" && row["配对角色"] === "hook" && (!row["配对键"] || !["chapter", "scene"].includes(row["配对范围"]) || !receipt.evidence.some((paired) => paired.work_id === item.work_id && rows.get(paired.evidence_id)?.["配对键"] === row["配对键"] && rows.get(paired.evidence_id)?.["配对范围"] === row["配对范围"] && rows.get(paired.evidence_id)?.["配对角色"] === "payoff"))) throw new Error("adopted Hook requires its canonical source payoff");
	}
	return { receipts: [{ path: loaded.path, receipt: { ...receipt, use_decisions: decisions.map(({ evidenceId, decision, reason }) => ({ evidence_id: evidenceId, decision, reason })) } }], idempotent };
}

/** Managed plans retain their source contract after saving, including before a
 * newly confirmed prose batch. Adjacent plan additions are normal batch work. */
export async function assertShortPlanningSourcesCurrent(projectDirectory, projectId, inputs) {
	const byRole = new Map(inputs.map(input => [input.role, input]));
	const verified = [];
	for (const plan of inputs.filter(input => ["full_outline", "current_chapter_outline", "next_chapter_outline"].includes(input.role))) {
		const chapter = plan.role === "full_outline" ? 0 : Number(/chapter-(\d+)-outline/u.exec(plan.path)?.[1]);
		const directory = `state/evidence-receipts/chapter-${String(chapter).padStart(4, "0")}`;
		let names;
		try { names = await readdir(resolve(projectDirectory, directory)); }
		catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
		const receipts = [];
		for (const name of names.filter(name => /^[a-f0-9-]{36}\.json$/u.test(name))) {
			const receipt = JSON.parse((await safeRead(projectDirectory, `${directory}/${name}`)).content);
			if (receipt.schema_version === "short-evidence-receipt-v3" && receipt.status === "consumed"
				&& receipt.consumed_by?.target_relative_path === plan.path) receipts.push(receipt);
		}
		// Imported and historical untracked plans stay explicitly unverified;
		// they do not become proof that source validation was performed.
		if (!receipts.length) { verified.push({ path: plan.path, status: "untracked-source" }); continue; }
		const required = ["creation_brief", "premise", ...(chapter ? ["story_lead", "full_outline"] : [])];
		const valid = receipts.some(receipt => receipt.project_id === projectId && receipt.consumed_by.content_sha256 === plan.sha256
			&& (receipt.inputs ?? []).filter(input => ["creation_brief", "premise", "story_lead", "full_outline"].includes(input.role)).every(bound => {
				const current = byRole.get(bound.role);
				return current && bound.path === current.path && bound.sha256 === current.sha256;
			})
			&& required.every(role => {
				const bound = receipt.inputs?.find(input => input.role === role), current = byRole.get(role);
				return bound && current && bound.path === current.path && bound.sha256 === current.sha256;
			}));
		if (!valid) throw new Error(`SHORT_PLANNING_UPSTREAM_CHANGED: ${plan.path} no longer matches its saved primary sources; revise and confirm the affected planning versions before prose, do not silently reuse them`);
		verified.push({ path: plan.path, status: "current" });
	}
	return verified;
}
