import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REQUIRED_FILES = Object.freeze([
  "AGENTS.md",
  "novel-domains/short-form/learning/active-stage-release.json",
  "CREATION-WORKFLOW.md",
  "chapter-outline-core.md",
  "chapter-hook-core.md",
  "opening-three-chapters.md",
  "prose-generative-core.md",
  "opening-prose-generative.md",
  "prose-writing-core.md",
  "opening-prose-writing.md",
  ".pi/extensions/novel-project.ts",
  ".pi/extensions/novel-prose.ts",
  ".pi/extensions/short-independent-review.ts",
  ".pi/extensions/short-stage-learning.ts",
  ".pi/scripts/novel-prose-runtime.mjs",
  ".pi/scripts/short-planning-contract.mjs",
  ".pi/scripts/short-prose-context.mjs",
  ".pi/scripts/short-task-runtime-cli.mjs",
  ".pi/scripts/short-editor-context.mjs",
  ".pi/scripts/short-stage-learning.mjs",
  ".pi/scripts/short-writer-request.mjs",
  ".pi/scripts/short-prose-review-worker.mjs",
  ".pi/scripts/short-prose-save-sequence.mjs",
  "novel-domains/short-form/prompts/writer-policy-short-v3.md",
  "novel-domains/short-form/prompts/continuation-agent.md",
  "novel-domains/short-form/prompts/imitation-agent.md",
  "novel-domains/shared/prompts/hook-studio.md",
  ".pi/scripts/novel-prose-profile.mjs",
  ".pi/scripts/novel-long-prose-evidence.mjs",
  ".pi/scripts/novel-prose-cost.mjs",
  "novel-knowledge/knowledge-packs/cache_state.json",
  ".pi/scripts/novel-prose-revision.mjs",
  ".pi/scripts/novel-prose-publication.mjs",
  ".pi/scripts/short-aigc-receipt.mjs",
  ".pi/scripts/short-aigc-adapter.mjs",
  ".pi/scripts/novel-prose-artifacts.mjs",
  ".pi/scripts/novel-process-lock.mjs",
  ".pi/extensions/novel-runtime-router.ts",
  ".pi/extensions/novel-knowledge.ts",
  ".pi/scripts/novel-domain-router.mjs",
  ".pi/scripts/character-profile-contract.mjs",
  ".pi/scripts/resolve-story-brief.mjs",
  "novel-domains/resource-registry.json",
  "novel-domains/long-form/domain.json",
  "novel-domains/long-form/learning/active-learning-index.json",
  "novel-domains/short-form/domain.json",
  "novel-domains/short-form/workflows/SHORT-BOOK-ANALYSIS-MVP.md",
  "novel-domains/short-form/learning/SHORT-LEARNING-PROTOCOL.md",
  "novel-domains/short-form/learning/FOCUSED-INCREMENTAL-PROTOCOL.md",
  "novel-domains/short-form/learning/FINAL-COMPLETION-PROTOCOL.md",
  "novel-domains/short-form/learning/SHORT-LEARNING-HANDOFF.md",
  "novel-domains/short-form/learning/SHORT-CREATION-CALL-MAP.md",
  "novel-domains/short-form/learning/SHORT-CREATION-PROBLEM-INDEX.jsonl",
  "novel-domains/short-form/learning/SHORT-CREATION-EVIDENCE-INDEX.jsonl",
  "novel-domains/short-form/learning/active-evidence-index.json",
  "novel-domains/short-form/learning/creation-evidence-reviews.json",
  "novel-domains/short-form/learning/short-quality-policy.json",
  "novel-domains/short-form/learning/corpus-manifest.jsonl",
  "novel-knowledge/aggregation_state.json",
  "novel-knowledge/knowledge_gaps.jsonl",
  "novel-knowledge/master_rules.jsonl",
  "novel-knowledge/modern-romance-hook-writing.md",
  "novel-knowledge/novel_agent_knowledge.md",
  "novel-knowledge/rule_evidence.jsonl",
  "novel-knowledge/rule_history.jsonl",
  "novel-knowledge/rule_versions.jsonl",
  "novel-knowledge/unresolved_conflicts.jsonl",
]);

export const INCLUDED_DIRECTORIES = Object.freeze([
  ".pi/scripts",
  ".pi/skills/novel-chapter-planner",
  ".pi/skills/novel-continuity-manager",
  ".pi/skills/novel-editor",
  ".pi/skills/novel-learner",
  ".pi/skills/novel-outline-planner",
  ".pi/skills/novel-prose-writer",
  ".pi/skills/novel-reviser",
  ".pi/skills/novel-story-director",
  ".pi/skills/novel-story-innovation",
  ".pi/skills/novel-volume-planner",
  "novel-domains/long-form/prompts",
  "novel-domains/long-form/schemas",
  "novel-domains/long-form/learning/releases",
  "novel-domains/short-form/prompts",
  "novel-domains/short-form/skills",
  "novel-domains/short-form/workflows",
  "novel-domains/short-form/learning/scripts",
  "novel-domains/short-form/learning/index-versions",
  "novel-knowledge/skill-indexes",
]);

/**
 * Original fiction is packaged into a neutral, read-only shelf rather than
 * exposing the development corpus layout in the client workspace.
 */
export const LIBRARY_DIRECTORIES = Object.freeze([
  Object.freeze({ source: "learning-sources", target: "novel-library/long", module: "long" }),
  Object.freeze({ source: "短篇学习", target: "novel-library/short", module: "short" }),
]);

const LIBRARY_EXTENSIONS = new Set([".txt", ".md", ".markdown"]);

const FORBIDDEN_SEGMENTS = new Set([
  ".git",
  ".isolated-runtime",
  "__tests__",
  "books",
  "corpus",
  "data",
  "errors",
  "index-backups",
  "knowledge-packs",
  "model-responses",
  "node_modules",
  "novel-projects",
  "release",
  "run-logs",
  "runtime-logs",
  "sessions",
  "tests",
  "views",
]);

const FORBIDDEN_BASENAMES = new Set([
  ".env",
  ".gitkeep",
  "auth.json",
  "credentials.json",
  "models.json",
]);

function assertAbsolute(label, value) {
  if (!path.isAbsolute(value)) throw new Error(`${label} must be absolute: ${value}`);
}

function isWithin(parent, candidate) {
  const relativePath = path.relative(parent, candidate);
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
}

function realpathWithMissingTail(candidate) {
  const missing = [];
  let current = path.resolve(candidate);
  while (true) {
    try {
      const existing = realpathSync(current);
      return path.join(existing, ...missing.reverse());
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function assertOutputDoesNotOverlapRuntimeInputs(sourceRoot, outputRoot) {
  const source = realpathSync(sourceRoot);
  const output = realpathWithMissingTail(outputRoot);
  if (isWithin(output, source)) throw new Error("Novel runtime source and output overlap");

  const protectedPaths = [
    ...REQUIRED_FILES.map((relativePath) => path.join(sourceRoot, ...relativePath.split("/"))),
    ...INCLUDED_DIRECTORIES.map((relativePath) => path.join(sourceRoot, ...relativePath.split("/"))),
    ...LIBRARY_DIRECTORIES.map((collection) => path.join(sourceRoot, ...collection.source.split("/"))),
  ];
  for (const protectedPath of protectedPaths) {
    const canonicalInput = realpathWithMissingTail(protectedPath);
    if (isWithin(canonicalInput, output) || isWithin(output, canonicalInput)) {
      throw new Error("Novel runtime source and output overlap");
    }
  }
}

function normalizeRelative(value) {
  const normalized = value.replaceAll("\\", "/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("../")) {
    throw new Error(`Unsafe novel runtime path: ${value}`);
  }
  return normalized;
}

function isForbidden(relativePath) {
  // Index generation marker only; generated/user-specific knowledge packs stay excluded.
  if (normalizeRelative(relativePath) === "novel-knowledge/knowledge-packs/cache_state.json") return false;
  const parts = normalizeRelative(relativePath).split("/");
  const basename = parts.at(-1).toLowerCase();
  return parts.some((part) => FORBIDDEN_SEGMENTS.has(part.toLowerCase()))
    || FORBIDDEN_BASENAMES.has(basename)
    || /(?:^|\.)test\.(?:[cm]?[jt]sx?)$/iu.test(basename)
    || basename.endsWith(".tmp");
}

async function requireRegularFile(sourceRoot, relativePath) {
  const source = path.join(sourceRoot, ...relativePath.split("/"));
  let state;
  try {
    state = await lstat(source);
  } catch {
    throw new Error(`Required novel runtime file is missing: ${relativePath}`);
  }
  if (state.isSymbolicLink() || !state.isFile()) {
    throw new Error(`Required novel runtime path is not a regular file: ${relativePath}`);
  }
  return source;
}

async function collectDirectoryFiles(sourceRoot, relativeDirectory) {
  const root = path.join(sourceRoot, ...relativeDirectory.split("/"));
  let rootState;
  try {
    rootState = await lstat(root);
  } catch {
    throw new Error(`Required novel runtime directory is missing: ${relativeDirectory}`);
  }
  if (rootState.isSymbolicLink() || !rootState.isDirectory()) {
    throw new Error(`Required novel runtime path is not a directory: ${relativeDirectory}`);
  }

  const result = [];
  async function visit(directory, relativePrefix) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      const relativePath = normalizeRelative(path.posix.join(relativePrefix, entry.name));
      const source = path.join(directory, entry.name);
      const state = await lstat(source);
      if (state.isSymbolicLink()) throw new Error(`Novel runtime source contains a symlink: ${relativePath}`);
      if (entry.isDirectory()) {
        if (!isForbidden(relativePath)) await visit(source, relativePath);
      } else if (entry.isFile() && !isForbidden(relativePath)) {
        result.push(relativePath);
      } else if (!entry.isFile()) {
        throw new Error(`Novel runtime source contains a non-regular file: ${relativePath}`);
      }
    }
  }
  await visit(root, relativeDirectory);
  return result;
}

async function collectOptionalLibraryFiles(sourceRoot, collection) {
  const sourceDirectory = path.join(sourceRoot, ...collection.source.split("/"));
  let sourceState;
  try {
    sourceState = await lstat(sourceDirectory);
  } catch {
    return [];
  }
  if (sourceState.isSymbolicLink() || !sourceState.isDirectory()) {
    throw new Error(`Novel library source is not a directory: ${collection.source}`);
  }

  const result = [];
  async function visit(directory, relativePrefix) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
    for (const entry of entries) {
      const source = path.join(directory, entry.name);
      const state = await lstat(source);
      const relativePath = normalizeRelative(path.posix.join(relativePrefix, entry.name));
      if (state.isSymbolicLink()) throw new Error(`Novel library source contains a symlink: ${relativePath}`);
      if (entry.isDirectory()) {
        await visit(source, relativePath);
      } else if (entry.isFile() && LIBRARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        result.push({
          source,
          relativePath: normalizeRelative(path.posix.join(collection.target, relativePath)),
          module: collection.module,
        });
      } else if (!entry.isFile()) {
        throw new Error(`Novel library source contains a non-regular file: ${relativePath}`);
      }
    }
  }
  await visit(sourceDirectory, "");
  return result;
}

async function fileEntry(filePath, relativePath) {
  const content = await readFile(filePath);
  return {
    relativePath,
    sha256: createHash("sha256").update(content).digest("hex"),
    size: content.byteLength,
  };
}

async function collectRuntimeDependencies(sourceRoot, files, includeOriginalLibrary) {
  const longPointerPath = "novel-domains/long-form/learning/active-learning-index.json";
  const longPointer = JSON.parse(await readFile(path.join(sourceRoot, longPointerPath), "utf8"));
  if (longPointer.schemaVersion !== "long-learning-active-pointer-v1" || longPointer.runtimeDomain !== "long"
    || !/^[A-Za-z0-9.-]+$/u.test(longPointer.releaseId) || [".", ".."].includes(longPointer.releaseId)) {
    throw new Error("Invalid active long learning pointer");
  }
  const activeManifest = `novel-domains/long-form/learning/releases/${longPointer.releaseId}/manifest.json`;
  const activeEntry = await fileEntry(await requireRegularFile(sourceRoot, activeManifest), activeManifest);
  if (!files.has(activeManifest) || activeEntry.sha256 !== longPointer.manifestSha256) throw new Error("Active long learning manifest changed");
  // Existing projects can pin an earlier reviewed release. Ship and verify each
  // included release instead of silently moving those projects to the latest one.
  for (const name of files) {
    if (!/^novel-domains\/long-form\/learning\/releases\/[^/]+\/manifest\.json$/u.test(name)) continue;
    const manifest = JSON.parse(await readFile(path.join(sourceRoot, name), "utf8"));
    if (manifest.schemaVersion !== "long-learning-release-v1" || manifest.runtimeDomain !== "long"
      || manifest.status !== "active" || manifest.releaseId !== path.posix.basename(path.posix.dirname(name))
      || !manifest.files || typeof manifest.files !== "object") throw new Error(`Invalid long learning release: ${name}`);
    for (const [relativePath, reference] of Object.entries(manifest.files)) {
      if (!relativePath || relativePath.includes("/") || relativePath.includes("\\") || [".", ".."].includes(relativePath)) {
        throw new Error(`Unsafe long learning resource: ${relativePath}`);
      }
      const resource = path.posix.join(path.posix.dirname(name), relativePath);
      if (!files.has(resource) || isForbidden(resource)) throw new Error(`Missing long learning resource: ${resource}`);
      const entry = await fileEntry(await requireRegularFile(sourceRoot, resource), resource);
      if (entry.sha256 !== reference.sha256 || entry.size !== reference.bytes) throw new Error(`Long learning resource changed: ${resource}`);
    }
  }
  const pending = [...files];
  const visited = new Set();
  while (pending.length) {
    const current = pending.shift();
    if (visited.has(current) || !/\.(?:mjs|ts)$/u.test(current)) continue;
    visited.add(current);
    const source = await requireRegularFile(sourceRoot, current);
    const text = await readFile(source, "utf8");
    for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*)["'](\.[^"']+)["']/gu)) {
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(current), match[1]));
      if (dependency.startsWith("../") || isForbidden(dependency)) throw new Error(`Unsafe runtime dependency: ${dependency}`);
      await requireRegularFile(sourceRoot, dependency);
      files.add(dependency); pending.push(dependency);
    }
  }
  const pointerPath = "novel-domains/short-form/learning/active-stage-release.json";
  const pointerFile = path.join(sourceRoot, pointerPath);
  const pointerState = await lstat(pointerFile).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!pointerState) return;
  await requireRegularFile(sourceRoot, pointerPath);
  const pointer = JSON.parse(await readFile(pointerFile, "utf8"));
  files.add(pointerPath);
  if (pointer.enabled !== true) return;
  async function bound(reference) {
    const name = normalizeRelative(reference.path);
    if (!name.startsWith("novel-domains/short-form/learning/") || isForbidden(name)
      || !/^[a-f0-9]{64}$/u.test(reference.sha256)) throw new Error(`Unsafe short release resource: ${name}`);
    let target = sourceRoot;
    for (const part of name.split("/")) {
      target = path.join(target, part);
      if ((await lstat(target)).isSymbolicLink()) throw new Error(`Short release resource contains a symlink: ${name}`);
    }
    const entry = await fileEntry(await requireRegularFile(sourceRoot, name), name);
    if (entry.sha256 !== reference.sha256) throw new Error(`Short release resource changed: ${name}`);
    files.add(name);
    return target;
  }
  const manifestFile = await bound({ path: `${pointer.release_path}/manifest.json`, sha256: pointer.manifest_sha256 });
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  if (manifest.domain !== "short" || manifest.scope !== "short_only" || manifest.status !== "published"
    || manifest.release_id !== pointer.release_id || !Array.isArray(manifest.units)) throw new Error("Invalid active short release");
  for (const unit of manifest.units) await bound(unit);
  if (manifest.historical_catalog) await bound(manifest.historical_catalog);
  if (manifest.historical_source_snapshot) {
    if (!includeOriginalLibrary) throw new Error("Active short release requires its source snapshots; cannot package it without original library permission");
    const snapshot = JSON.parse(await readFile(await bound(manifest.historical_source_snapshot), "utf8"));
    if (snapshot.domain !== "short" || snapshot.scope !== "short_only" || !Array.isArray(snapshot.entries)) throw new Error("Invalid short source snapshot");
    for (const entry of snapshot.entries) await bound(entry);
  }
}

/** A failed publication restores the previous complete template, never deletes it first. */
export async function publishNovelRuntimeTemplate(temporaryRoot, outputRoot, move = rename) {
  assertAbsolute("Temporary runtime", temporaryRoot);
  assertAbsolute("Runtime output", outputRoot);
  const temporary = path.resolve(temporaryRoot), output = path.resolve(outputRoot);
  if (path.dirname(temporary) !== path.dirname(output) || !temporary.startsWith(`${output}.`) || !temporary.endsWith(".tmp")
    || output === path.parse(output).root) throw new Error("Unsafe runtime publication paths");
  const state = await lstat(output).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
  if (state && (state.isSymbolicLink() || !state.isDirectory())) throw new Error("Runtime output must be a regular directory");
  if (state) await requireRegularFile(output, "template-manifest.json");
  const staged = await lstat(temporary);
  if (staged.isSymbolicLink() || !staged.isDirectory()) throw new Error("Runtime staging must be a regular directory");
  const backup = `${output}.${randomUUID()}.previous`;
  const retryMove = async (from, to) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      try { await move(from, to); return; }
      catch (error) {
        if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || attempt === 4) throw error;
        await new Promise((done) => setTimeout(done, 25 * 2 ** attempt));
      }
    }
  };
  if (state) await retryMove(output, backup);
  try { await retryMove(temporary, output); }
  catch (error) {
    if (state) {
      try { await retryMove(backup, output); }
      catch (restoreError) { throw new AggregateError([error, restoreError], `Runtime publication failed; previous template preserved at ${backup}`); }
    }
    throw error;
  }
  if (state) await rm(backup, { recursive: true, force: true });
}

export async function prepareNovelRuntimeTemplate({ sourceRoot, outputRoot, templateVersion, includeOriginalLibrary = false }) {
  assertAbsolute("Novel runtime source", sourceRoot);
  assertAbsolute("Novel runtime output", outputRoot);
  if (typeof templateVersion !== "string" || !templateVersion.trim()) {
    throw new Error("Novel runtime template version is required");
  }
  if (typeof includeOriginalLibrary !== "boolean") throw new Error("includeOriginalLibrary must be boolean");

  const resolvedSource = path.resolve(sourceRoot);
  const resolvedOutput = path.resolve(outputRoot);
  assertOutputDoesNotOverlapRuntimeInputs(resolvedSource, resolvedOutput);

  const files = new Set();
  for (const relativePath of REQUIRED_FILES) {
    await requireRegularFile(resolvedSource, relativePath);
    files.add(relativePath);
  }
  for (const relativeDirectory of INCLUDED_DIRECTORIES) {
    for (const relativePath of await collectDirectoryFiles(resolvedSource, relativeDirectory)) files.add(relativePath);
  }
  await collectRuntimeDependencies(resolvedSource, files, includeOriginalLibrary);

  const libraryFiles = includeOriginalLibrary ? (await Promise.all(
    LIBRARY_DIRECTORIES.map((collection) => collectOptionalLibraryFiles(resolvedSource, collection)),
  )).flat() : [];

  const sortedFiles = [...files].sort();
  for (const relativePath of sortedFiles) {
    if (isForbidden(relativePath)) throw new Error(`Forbidden path selected for novel runtime: ${relativePath}`);
    const canonicalInput = realpathWithMissingTail(path.join(resolvedSource, relativePath));
    const canonicalOutput = realpathWithMissingTail(resolvedOutput);
    if (isWithin(canonicalInput, canonicalOutput) || isWithin(canonicalOutput, canonicalInput)) throw new Error("Novel runtime source and output overlap");
  }

  const temporaryRoot = `${resolvedOutput}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(resolvedOutput), { recursive: true });
  await mkdir(temporaryRoot);
  try {
    const manifestFiles = [];
    for (const relativePath of sortedFiles) {
      const source = await requireRegularFile(resolvedSource, relativePath);
      const target = path.join(temporaryRoot, ...relativePath.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(source, target);
      manifestFiles.push(await fileEntry(target, relativePath));
    }
    for (const libraryFile of libraryFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"))) {
      if (isForbidden(libraryFile.relativePath)) {
        throw new Error(`Forbidden path selected for novel library: ${libraryFile.relativePath}`);
      }
      const target = path.join(temporaryRoot, ...libraryFile.relativePath.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(libraryFile.source, target);
      manifestFiles.push(await fileEntry(target, libraryFile.relativePath));
    }
    manifestFiles.sort((left, right) => left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0);
    const manifest = {
      schemaVersion: 1,
      templateVersion: templateVersion.trim(),
      files: manifestFiles,
      libraryCollections: {
        long: libraryFiles.filter((file) => file.module === "long").length,
        short: libraryFiles.filter((file) => file.module === "short").length,
      },
      privacyExclusions: [
        ...(!includeOriginalLibrary ? ["source-corpora"] : []),
        "projects",
        "sessions",
        "credentials",
        "model-responses",
        "runtime-logs",
      ],
    };
    await writeFile(path.join(temporaryRoot, "template-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    await publishNovelRuntimeTemplate(temporaryRoot, resolvedOutput);
    return {
      outputRoot: resolvedOutput,
      fileCount: manifestFiles.length,
      byteCount: manifestFiles.reduce((total, file) => total + file.size, 0),
    };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main() {
  const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(scriptsDirectory, "..");
  const packageJson = JSON.parse(await readFile(path.join(projectRoot, "package.json"), "utf8"));
  const sourceRoot = path.resolve(projectRoot, "..", "runtime");
  const outputRoot = path.resolve(process.env.NOVEL_RUNTIME_OUTPUT?.trim() || path.join(projectRoot, "build", "novel-runtime-template"));
  const result = await prepareNovelRuntimeTemplate({
    sourceRoot,
    outputRoot,
    templateVersion: packageJson.version,
    includeOriginalLibrary: false,
  });
  console.log(`Prepared novel runtime template: ${result.fileCount} files, ${result.byteCount} bytes`);
}

export function isMainModulePath(entryPath, moduleUrl = import.meta.url) {
  if (!entryPath) return false;
  try {
    return realpathSync(entryPath) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isMainModulePath(process.argv[1])) {
  main().catch((error) => {
    console.error(`prepare-novel-runtime-template: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

