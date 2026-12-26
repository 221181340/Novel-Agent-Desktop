import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

function invalid(message) {
	throw new Error(`invalid task model lock: ${message}`);
}

export async function readNovelTaskModelLock({ projectDirectory, projectId }) {
	let text;
	try { text = await readFile(resolve(projectDirectory, "state/task-model-lock.json"), "utf8"); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	let lock;
	try { lock = JSON.parse(text); } catch { invalid("JSON"); }
	if (!lock || lock.schemaVersion !== "task-model-lock-v1" || lock.projectId !== projectId
		|| typeof lock.provider !== "string" || !lock.provider.trim() || typeof lock.model !== "string" || !lock.model.trim()
		|| typeof lock.fallbackAllowed !== "boolean" || typeof lock.generationAllowed !== "boolean") invalid("required fields");
	return lock;
}

function modelParts(model) {
	if (typeof model === "string") {
		const slash = model.indexOf("/");
		if (slash > 0 && slash < model.length - 1) return { provider: model.slice(0, slash), id: model.slice(slash + 1) };
	}
	if (model && typeof model === "object" && typeof model.provider === "string" && typeof model.id === "string") return { provider: model.provider, id: model.id };
	throw new Error("model provider/id is required for task model lock");
}

export async function assertNovelTaskModel({ projectDirectory, projectId, model }) {
	const lock = await readNovelTaskModelLock({ projectDirectory, projectId });
	if (!lock) return null;
	if (!lock.generationAllowed) throw new Error("task model lock generation is disabled");
	const selected = modelParts(model);
	if (selected.provider !== lock.provider || selected.id !== lock.model) throw new Error(`task model lock requires ${lock.provider}/${lock.model}`);
	return lock;
}
