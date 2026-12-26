import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/** Use the SDK's published Node bundle in the staged customer copy only. */
export function preferBundledPiRuntime(packageDirectory, { canonicalDirectory } = {}) {
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));
  if (manifest.name !== "@earendil-works/pi-coding-agent") return false;
  const index = join(packageDirectory, "dist", "index.js");
  const bundle = join(packageDirectory, "dist", "bundle", "index.js");
  if (!existsSync(index) || !existsSync(bundle)) {
    throw new Error("The installed Pi SDK must include its published Node SDK bundle");
  }
  // Keep the documented package entry, extension aliases, all exports and assets.
  // The upstream bundle owns lazy providers, workers and embedded extension APIs.
  writeFileSync(index, canonicalDirectory
    ? `export * from ${JSON.stringify(relative(dirname(index), join(canonicalDirectory, "dist/index.js")).split(sep).join("/"))};\n`
    : 'export * from "./bundle/index.js";\n');
  return true;
}
