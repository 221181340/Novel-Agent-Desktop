import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const hash = value => createHash("sha256").update(value).digest("hex");
const ttlMs = 15 * 60 * 1000;

/** Project-local exact-query cache. No model responses or failures are cached. */
export async function novelResearchCache(projectDirectory, model, call, { result, now = Date.now() } = {}) {
  if (!["web_search", "web_fetch"].includes(call.name)) return null;
  const root = await realpath(projectDirectory);
  const folder = resolve(root, "state/web-research/cache");
  await mkdir(folder, { recursive: true });
  const rel = relative(root, await realpath(folder));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("research cache escapes project");
  const identity = JSON.stringify({ provider: model.provider, baseUrl: model.baseUrl, tool: call.name, arguments: call.arguments });
  const path = resolve(folder, `${hash(identity)}-${Math.floor(now / ttlMs)}.json`);
  if (result !== undefined) {
    if (result?.retrieved === false || result?.status === "unavailable" || result?.error
      || !(typeof result?.content === "string" && result.content.trim() || result?.results?.length)) return null;
    const text = JSON.stringify(result);
    // Immutable timestamped entries also avoid replacing a read-only source receipt.
    const value = { identity, savedAt: now, expiresAt: now + ttlMs, result, resultSha256: hash(text) };
    try { await writeFile(path, JSON.stringify(value), { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    return null;
  }
  try {
    const actual = await realpath(path), inside = relative(root, actual);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("research cache entry escapes project");
    const saved = JSON.parse(await readFile(actual, "utf8"));
    if (saved.identity !== identity || !Number.isFinite(saved.savedAt) || saved.savedAt > now
      || saved.expiresAt !== saved.savedAt + ttlMs || now >= saved.expiresAt
      || saved.resultSha256 !== hash(JSON.stringify(saved.result))) return null;
    return { result: saved.result, savedAt: saved.savedAt, expiresAt: saved.expiresAt };
  } catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return null; throw error; }
}
