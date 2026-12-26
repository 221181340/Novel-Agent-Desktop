import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

// Next embeds the temporary build checkout in these production config fields.
// Resolve them from the server's own directory whenever it starts instead.
export async function relocateStandaloneConfig(standaloneRoot) {
  const server = path.join(path.resolve(standaloneRoot), "server.js");
  const state = await lstat(server);
  if (!state.isFile() || state.isSymbolicLink()) throw new Error("Standalone server must be a regular file");
  const original = await readFile(server, "utf8");
  const match = /^const nextConfig = (\{[^\n]+\})\r?$/mu.exec(original);
  if (!match || !original.includes("process.chdir(__dirname)")) throw new Error("Unknown standalone server format");
  const config = JSON.parse(match[1]);
  delete config.outputFileTracingRoot;
  delete config.repoRoot;
  if (config.turbopack) delete config.turbopack.root;
  const overrides = "\nnextConfig.outputFileTracingRoot = dir\nnextConfig.repoRoot = dir\nif (nextConfig.turbopack) nextConfig.turbopack.root = dir\n";
  const updated = original.replace(match[0], `const nextConfig = ${JSON.stringify(config)}`);
  const relocated = updated.includes(overrides) ? updated : updated.replace("\nprocess.env.__NEXT_PRIVATE_STANDALONE_CONFIG", `${overrides}\nprocess.env.__NEXT_PRIVATE_STANDALONE_CONFIG`);
  if (!relocated.includes(overrides)) throw new Error("Standalone config initialization was not found");
  if (relocated === original) return { changed: false, server };
  const temporary = `${server}.${randomUUID()}.tmp`;
  await writeFile(temporary, relocated, { flag: "wx", mode: state.mode });
  try { await rename(temporary, server); }
  catch (error) { throw new Error(`Standalone config publication failed; staged file: ${temporary}`, { cause: error }); }
  return { changed: true, server };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await relocateStandaloneConfig(process.argv[2] || path.resolve(".next/standalone"))));
}
