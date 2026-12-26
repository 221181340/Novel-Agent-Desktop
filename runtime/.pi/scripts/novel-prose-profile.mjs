import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { withNovelProcessLock } from "./novel-process-lock.mjs";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const locks = new Map();
const FILE = "state/prose-profile.json";

async function project(options) {
	const runtime = resolveNovelRuntime(options);
	const root = await realpath(runtime.project_directory);
	const rel = relative(await realpath(resolve(options.workspaceRoot, "novel-projects")), root);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose profile project escapes workspace");
	return { runtime, root };
}
async function checkState(root) {
	for (const part of ["state", FILE]) {
		try {
			const stat = await lstat(resolve(root, part));
			if (stat.isSymbolicLink() || (part === "state" ? !stat.isDirectory() : !stat.isFile())) throw new Error("unsafe prose profile path");
			if (part === FILE && stat.size > 16_384) throw new Error("prose profile file exceeds size limit");
		} catch (error) { if (error.code !== "ENOENT") throw error; }
	}
}
function text(value, required = false) {
	if (value === undefined && !required) return "";
	if (typeof value !== "string" || (required && !value.trim()) || [...value.trim()].length > 200) throw new Error("prose profile text must be within 200 Unicode characters");
	return value.trim();
}
function profile(voice, reference, revision) {
	return { schemaVersion: "prose-profile-v1", profileVersion: revision, source: "user", sourceSha256: hash(JSON.stringify({ voicePreference: voice, referenceExcerpt: reference })), voicePreference: voice,
		...(reference ? { referenceExcerpt: reference, referenceSha256: hash(reference) } : {}) };
}
export async function readNovelProseProfile(options) {
	const { runtime, root } = await project(options);
	await checkState(root);
	let raw;
	try { raw = await readFile(resolve(root, FILE), "utf8"); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	const document = JSON.parse(raw);
	if (document?.schemaVersion !== "novel-prose-profile-document-v1" || document.projectId !== runtime.project_id || document.mode !== runtime.story_mode || !/^[a-f0-9-]{36}$/u.test(document.revision ?? "")) throw new Error("invalid prose profile binding");
	if (document.profile !== null) {
		const value = document.profile;
		const expected = profile(text(value.voicePreference, true), text(value.referenceExcerpt), document.revision);
		if (Object.keys(value).length !== Object.keys(expected).length || Object.entries(expected).some(([key, item]) => value[key] !== item)) throw new Error("prose profile hash mismatch");
	}
	if (document.referenceApproved !== Boolean(document.profile?.referenceExcerpt)) throw new Error("prose reference approval missing");
	return document;
}
export async function saveNovelProseProfile(options) {
	if (options.expectedRevision !== null && typeof options.expectedRevision !== "string") throw new Error("expected profile revision required");
	if (options.useDefault !== undefined && typeof options.useDefault !== "boolean") throw new Error("invalid profile default flag");
	const voice = text(options.voicePreference, options.useDefault !== true);
	const reference = text(options.referenceExcerpt);
	if (reference && options.referenceApproved !== true) throw new Error("explicit reference approval required");
	if (options.useDefault && (voice || reference)) throw new Error("default profile cannot contain custom text");
	const { runtime, root } = await project(options);
	return withNovelProseProfileLock(root, async () => {
		const current = await readNovelProseProfile(options);
		if ((current?.revision ?? null) !== options.expectedRevision) throw new Error("prose profile changed; read current revision before saving");
		const revision = randomUUID();
		const document = { schemaVersion: "novel-prose-profile-document-v1", projectId: runtime.project_id, mode: runtime.story_mode, revision, profile: options.useDefault ? null : profile(voice, reference, revision), referenceApproved: Boolean(reference) };
		await checkState(root);
		await mkdir(resolve(root, "state"), { recursive: true });
		await checkState(root);
		const temporary = resolve(root, `state/prose-profile-${revision}.tmp`);
		try {
			await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { flag: "wx", mode: 0o600 });
			await rename(temporary, resolve(root, FILE));
		} finally { await rm(temporary, { force: true }); }
		return document;
	});
}

/** Shared across processes with revision commits so profile updates cannot pass the final CAS. */
export async function withNovelProseProfileLock(directory, action) {
	const root = await realpath(directory);
	const key = root.toLocaleLowerCase("en-US");
	const previous = locks.get(key) ?? Promise.resolve();
	let release;
	const pending = new Promise((resolveLock) => { release = resolveLock; });
	const queued = previous.then(() => pending);
	locks.set(key, queued);
	await previous;
	try {
		return await withNovelProcessLock(root, action);
	} finally { release(); if (locks.get(key) === queued) locks.delete(key); }
}

export function renderNovelProseProfile(document) {
	return document?.profile ? { voicePreference: document.profile.voicePreference, ...(document.profile.referenceExcerpt ? { referenceExcerpt: document.profile.referenceExcerpt } : {}) } : null;
}
