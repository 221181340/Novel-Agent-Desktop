import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";

export function sessionPathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function relationPath(filePath: string): string {
  const key = createHash("sha256").update(sessionPathKey(filePath)).digest("hex");
  return path.join(path.dirname(filePath), ".deleted-session-parents", `${key}.json`);
}

/** Prepare before unlink. The record only takes effect once the parent is absent.
 * Never rewrite a child's JSONL: SDK appenders do not participate in our lock. */
export async function recordDeletedSessionParent(filePath: string, parent: string | null): Promise<void> {
  const destination = relationPath(filePath);
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify({ version: 1, path: sessionPathKey(filePath), parent }), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

/** Resolve deleted ancestors without modifying the native session header.
 * Missing, corrupt or cyclic metadata makes a session a root, never a write. */
export async function resolveSessionParent(parent: string | null | undefined): Promise<string | undefined> {
  const visited = new Set<string>();
  let current = parent;
  while (current) {
    const key = sessionPathKey(current);
    if (visited.has(key)) return undefined;
    visited.add(key);
    try {
      if ((await stat(current)).isFile()) return current;
      return undefined;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    try {
      const record: unknown = JSON.parse(await readFile(relationPath(current), "utf8"));
      if (!record || typeof record !== "object" || !("version" in record) || record.version !== 1
        || !("path" in record) || record.path !== key || !("parent" in record)
        || (record.parent !== null && typeof record.parent !== "string")) return undefined;
      current = record.parent;
    } catch (error) {
      if (error instanceof SyntaxError
        || (error && typeof error === "object" && "code" in error && error.code === "ENOENT")) return undefined;
      throw error;
    }
  }
  return undefined;
}
