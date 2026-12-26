import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

/** One allocation rule shared by pre-save review and the locked artifact saver. */
export async function shortPlanningSaveTarget({ projectDirectory, chapter = 0, content }) {
  const directory = chapter ? "planning/chapter-outline" : "planning";
  const base = chapter ? `chapter-${String(chapter).padStart(4, "0")}-outline` : "full-outline";
  const pattern = new RegExp(`^${base}(?:-v(\\d+))?\\.md$`, "u");
  let names;
  try { names = await readdir(resolve(projectDirectory, directory)); }
  catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
  const versions = names.filter(name => pattern.test(name)).map(name => ({ name, version: Number(pattern.exec(name)[1] ?? 1) }))
    .sort((a, b) => b.version - a.version);
  const latest = versions[0];
  const normalizedContent = content.endsWith("\n") ? content : content + "\n";
  const same = Boolean(latest && await readFile(resolve(projectDirectory, directory, latest.name), "utf8") === normalizedContent);
  return { directory, base, latest, normalizedContent, same, version: same ? latest.version : (latest?.version ?? 0) + 1 };
}
