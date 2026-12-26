import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const hash = (value) => createHash("sha256").update(value).digest("hex");
async function checkedPath(root, name, allowMissing = false) {
	const target = resolve(root, name), rel = relative(resolve(root), target);
	if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) throw new Error("learning source path escapes workspace");
	let current = resolve(root);
	for (const part of rel.split(sep)) {
		current = resolve(current, part);
		try { if ((await lstat(current)).isSymbolicLink()) throw new Error("learning source symlink is forbidden"); }
		catch (error) { if (allowMissing && error.code === "ENOENT") break; throw error; }
	}
	return target;
}

// Every stage re-reads the immutable source. Overlay cleaning retains paragraph
// identities and never rewrites either the original or its numbered view.
export async function prepareLearningSource(workspaceRoot, row, outputDirectory) {
	if (!/^SHORT-\d{3,}$/u.test(row.work_id)) throw new Error("invalid learning work ID");
	const viewPath = await checkedPath(workspaceRoot, row.numbered_view_path);
	const source = await readFile(viewPath, "utf8");
	const sourceSha256 = hash(source);
	const overlayName = `novel-domains/short-form/learning/${row.work_id}-source-view-v2.json`;
	let overlay;
	try { overlay = JSON.parse(await readFile(await checkedPath(workspaceRoot, overlayName), "utf8")); }
	catch (error) { if (error.code !== "ENOENT") throw error; }
	if (!overlay) return { path: viewPath, source_sha256: sourceSha256, input_sha256: sourceSha256, overlay: null };
	if (overlay.schema_version !== "short-source-view-overlay-v1" || overlay.work_id !== row.work_id || overlay.original_sha256 !== sourceSha256
		|| overlay.original_view !== row.numbered_view_path || overlay.renumbered !== false || overlay.original_modified !== false || !Array.isArray(overlay.excluded_ranges)) throw new Error("invalid or stale learning source overlay");
	const paragraphs = source.split(/(?=^\[P\d{4}\])/mu);
	const known = new Set(paragraphs.map((paragraph) => /^\[(P\d{4})\]/u.exec(paragraph)?.[1]).filter(Boolean));
	for (const range of overlay.excluded_ranges) if (!known.has(range.from) || !known.has(range.to) || range.to < range.from || !range.reason?.trim()) throw new Error("invalid source overlay paragraph range");
	const content = paragraphs.filter((paragraph) => {
		const id = /^\[(P\d{4})\]/u.exec(paragraph)?.[1];
		return id && !overlay.excluded_ranges.some((range) => id >= range.from && id <= range.to);
	}).join("");
	if (!content.startsWith(`[${overlay.body_starts_at}]`)) throw new Error("source overlay body anchor mismatch");
	const rel = relative(resolve(workspaceRoot), resolve(outputDirectory));
	if (!rel || isAbsolute(rel) || rel.startsWith("..")) throw new Error("learning output escapes workspace");
	await checkedPath(workspaceRoot, outputDirectory, true);
	await mkdir(outputDirectory, { recursive: true });
	await checkedPath(workspaceRoot, outputDirectory);
	const name = `${row.work_id}-${hash(content)}-source-input.txt`;
	const target = resolve(outputDirectory, name);
	try { await writeFile(target, content, { encoding: "utf8", flag: "wx" }); }
	catch (error) { if (error.code !== "EEXIST") throw error; }
	if (hash(await readFile(await checkedPath(workspaceRoot, target), "utf8")) !== hash(content)) throw new Error("immutable source input conflict");
	return { path: target, source_sha256: sourceSha256, input_sha256: hash(content), overlay: overlayName };
}
