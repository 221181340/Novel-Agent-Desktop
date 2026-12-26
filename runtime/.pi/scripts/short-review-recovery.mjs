import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { assertShortReviewJob, readCompletedShortReview, SHORT_EDITOR_CONTRACT } from "./short-review-contract.mjs";

export class ShortReviewResponseRepairError extends Error {
	jobKey;
	responsePath;
	preparationId;
	reviewResponseText;
	automaticRecovery;
	constructor(reason, jobKey, preparationId, reviewResponseText, automaticRecovery = false) {
		const responsePath = `state/stage-jobs/${jobKey}/response.json`;
		super(`${reason}。完整审稿已保存，正文无需重写或改标题。使用 recoverPreparationId=${preparationId} 恢复原审稿；已自动转换可识别格式，仍有问题时按具体字段修复原响应，不重复相同调用、不换版本或变体重审。下方 reviewResponseText 是原审稿全文，不含思考记录；全部诊断与结论必须保留。`);
		this.name = "ShortReviewResponseRepairError";
		this.jobKey = jobKey;
		this.responsePath = responsePath;
		this.preparationId = preparationId;
		this.reviewResponseText = reviewResponseText;
		this.automaticRecovery = automaticRecovery;
	}
}

/** Find paid, completed work independently of outer instructions or run IDs. */
export async function findCompletedShortReview(root, binding, { unrecordedOnly = false } = {}) {
	let names;
	try { names = await readdir(resolve(root, "state/prose-revisions")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	const recorded = new Set();
	if (unrecordedOnly) for (const name of names.filter(name => /^review-[a-f0-9-]{36}\.json$/u.test(name))) {
		const record = JSON.parse(await readFile(resolve(root, "state/prose-revisions", name), "utf8"));
		if (record.shortEditorContract !== SHORT_EDITOR_CONTRACT || record.binding?.sha256 !== binding.sha256 || record.binding?.chapter !== binding.chapter) continue;
		const saved = await readCompletedShortReview(root, record.preparationId);
		await assertShortReviewJob(root, saved.prepared, record);
		recorded.add(record.preparationId);
	}
	const candidates = [];
	let unknown;
	for (const name of names.filter(name => /^review-input-[a-f0-9-]{36}\.json$/u.test(name))) {
		const prepared = JSON.parse(await readFile(resolve(root, "state/prose-revisions", name), "utf8"));
		if (prepared.shortEditorContract !== SHORT_EDITOR_CONTRACT || recorded.has(prepared.preparationId)
			|| !names.includes(`editor-job-${prepared.preparationId}.json`)
			|| !["projectId", "chapter", "version", "sha256"].every(key => prepared.binding?.[key] === binding[key])) continue;
		try {
			const link = JSON.parse(await readFile(resolve(root, `state/prose-revisions/editor-job-${prepared.preparationId}.json`), "utf8"));
			if (!/^[a-f0-9]{64}$/u.test(link.jobKey)) throw new Error("invalid short review job key");
			let response;
			try { response = JSON.parse(await readFile(resolve(root, `state/stage-jobs/${link.jobKey}/response.json`), "utf8")); }
			catch (error) {
				if (error.code !== "ENOENT") throw error;
				const status = JSON.parse(await readFile(resolve(root, `state/stage-jobs/${link.jobKey}/status.json`), "utf8"));
				if (status) unknown = { jobKey: link.jobKey, preparationId: prepared.preparationId };
				continue;
			}
			if (response.response?.stopReason !== "stop") continue;
			candidates.push(await readCompletedShortReview(root, prepared.preparationId));
		}
		catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	}
	if (!candidates.length && unknown) throw Object.assign(new Error(`short review has an unknown outcome; 原审稿请求状态待核对，不能通过换编号、变体或改标题重复付费。state/stage-jobs/${unknown.jobKey}/request.json`),
		{ code: "UNKNOWN_OUTCOME", ...unknown });
	return candidates.sort((a, b) => String(b.requestRecord.createdAt).localeCompare(String(a.requestRecord.createdAt)))[0] ?? null;
}
