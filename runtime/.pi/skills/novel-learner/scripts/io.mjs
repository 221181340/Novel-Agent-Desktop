import { randomUUID } from "node:crypto";
import { access, appendFile, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

export async function ensureDirectory(path) {
	await mkdir(path, { recursive: true });
}

export async function readJson(path, fallback = undefined) {
	try {
		return JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		if (fallback !== undefined && error && typeof error === "object" && error.code === "ENOENT") return fallback;
		throw error;
	}
}

export async function readJsonl(path) {
	try {
		const content = await readFile(path, "utf8");
		return content
			.split(/\r?\n/u)
			.filter((line) => line.trim())
			.map((line) => JSON.parse(line));
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return [];
		throw error;
	}
}

export async function writeTextAtomic(path, content) {
	await ensureDirectory(dirname(path));
	const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
	await writeFile(temporary, content, "utf8");
	await rename(temporary, path);
}

export async function writeJsonAtomic(path, value) {
	await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function writeJsonlAtomic(path, rows) {
	await writeTextAtomic(path, rows.length ? `${rows.map((row) => JSON.stringify(row)).join("\n")}\n` : "");
}

export function jsonText(value) {
	return `${JSON.stringify(value, null, 2)}\n`;
}

export function jsonlText(rows) {
	return rows.length ? `${rows.map((row) => JSON.stringify(row)).join("\n")}\n` : "";
}

export async function appendJsonl(path, row) {
	await ensureDirectory(dirname(path));
	await appendFile(path, `${JSON.stringify(row)}\n`, "utf8");
}

export async function upsertJsonl(path, rows, identity) {
	const existing = await readJsonl(path);
	const incoming = new Map(rows.map((row) => [identity(row), row]));
	const kept = existing.filter((row) => !incoming.has(identity(row)));
	await writeJsonlAtomic(path, [...kept, ...rows]);
}

async function pathExists(path) {
	try {
		await access(path);
		return true;
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return false;
		throw error;
	}
}

function assertTransactionTarget(allowedRoot, target) {
	const resolvedTarget = resolve(target);
	const fromRoot = relative(resolve(allowedRoot), resolvedTarget);
	if (isAbsolute(fromRoot) || fromRoot.startsWith("..")) throw new Error(`transaction target is outside root: ${resolvedTarget}`);
	return resolvedTarget;
}

export async function recoverFileTransactions({
	transactionRoot,
	allowedRoot = dirname(resolve(transactionRoot)),
}) {
	let transactionIds = [];
	try {
		transactionIds = await readdir(resolve(transactionRoot));
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return [];
		throw error;
	}
	const recovered = [];
	for (const transactionId of transactionIds.sort()) {
		const transactionDirectory = resolve(transactionRoot, transactionId);
		const manifestPath = resolve(transactionDirectory, "manifest.json");
		if (!await pathExists(manifestPath)) {
			await rm(transactionDirectory, { recursive: true, force: true });
			continue;
		}
		const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
		for (const file of [...manifest.files].reverse()) {
			const target = assertTransactionTarget(allowedRoot, file.target);
			const backupExists = await pathExists(file.backup);
			const stagedExists = await pathExists(file.staged);
			if (backupExists) {
				if (await pathExists(target)) await unlink(target);
				await rename(file.backup, target);
			} else if (!file.had_original && !stagedExists && await pathExists(target)) {
				await unlink(target);
			}
		}
		await rm(transactionDirectory, { recursive: true, force: true });
		recovered.push(transactionId);
	}
	return recovered;
}

export async function writeFilesTransactionAtomic({
	transactionRoot,
	allowedRoot = dirname(resolve(transactionRoot)),
	transactionId = randomUUID(),
	files,
	injectFailureAfterReplacements = undefined,
}) {
	const root = resolve(transactionRoot);
	const targetRoot = resolve(allowedRoot);
	const transactionDirectory = resolve(root, transactionId);
	const stagingDirectory = resolve(transactionDirectory, "staging");
	const backupDirectory = resolve(transactionDirectory, "rollback");
	const targets = new Set();
	await recoverFileTransactions({ transactionRoot: root, allowedRoot: targetRoot });
	for (const file of files) {
		const target = assertTransactionTarget(targetRoot, file.path);
		if (targets.has(target)) throw new Error(`duplicate transaction target: ${target}`);
		targets.add(target);
	}
	await mkdir(stagingDirectory, { recursive: true });
	await mkdir(backupDirectory, { recursive: true });
	const prepared = [];
	for (let index = 0; index < files.length; index += 1) {
		const target = resolve(files[index].path);
		const staged = resolve(stagingDirectory, `${String(index).padStart(4, "0")}.new`);
		const backup = resolve(backupDirectory, `${String(index).padStart(4, "0")}.old`);
		await writeFile(staged, files[index].content, "utf8");
		prepared.push({ target, staged, backup, hadOriginal: await pathExists(target), installed: false });
	}
	await writeFile(
		resolve(transactionDirectory, "manifest.json"),
		jsonText({
			transaction_id: transactionId,
			files: prepared.map((item) => ({
				target: item.target,
				staged: item.staged,
				backup: item.backup,
				had_original: item.hadOriginal,
			})),
		}),
		"utf8",
	);
	const touched = [];
	try {
		for (let index = 0; index < prepared.length; index += 1) {
			const item = prepared[index];
			await mkdir(dirname(item.target), { recursive: true });
			if (item.hadOriginal) await rename(item.target, item.backup);
			touched.push(item);
			await rename(item.staged, item.target);
			item.installed = true;
			if (injectFailureAfterReplacements === index + 1) throw new Error(`injected transaction failure after ${index + 1} replacements`);
		}
		await rm(transactionDirectory, { recursive: true, force: true });
		return { transaction_id: transactionId, replaced_files: prepared.length };
	} catch (error) {
		for (const item of touched.reverse()) {
			if (item.installed && await pathExists(item.target)) await unlink(item.target);
			if (item.hadOriginal && await pathExists(item.backup)) await rename(item.backup, item.target);
		}
		throw error;
	}
}
