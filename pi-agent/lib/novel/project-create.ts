import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { NovelModuleType, NovelProjectSummary, NovelStoryMode } from "./project-types.ts";

interface ProjectManifest {
  schema_version: "1.0";
  project_id: string;
  story_mode: NovelStoryMode;
  module_type: NovelModuleType;
  title: string;
  created_at: string;
  updated_at: string;
  premise_contract_required?: true;
  long_creation_profile?: "short-craft-v1";
  long_learning_release?: string;
  long_learning_manifest_sha256?: string;
  long_chapter_planning_mode?: "volume";
  long_context_projection?: "source-bound-v3";
}

function safeSegment(value: string): string {
  const normalized = value.trim().normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^[-. ]+|[-. ]+$/gu, "");
  return normalized.slice(0, 160) || "novel-project";
}

function normalizeManifest(value: unknown): ProjectManifest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Partial<ProjectManifest>;
  const storyMode = item.story_mode === undefined ? "long" : item.story_mode;
  const moduleType = item.module_type === undefined
    ? storyMode === "short" ? "short-fiction" : "long-fiction"
    : item.module_type;
  if (
    item.schema_version !== "1.0"
    || typeof item.project_id !== "string"
    || typeof item.title !== "string"
    || (storyMode !== "long" && storyMode !== "short")
    || moduleType !== (storyMode === "short" ? "short-fiction" : "long-fiction")
    || typeof item.created_at !== "string"
    || typeof item.updated_at !== "string"
  ) return null;
  return {
    schema_version: "1.0",
    project_id: item.project_id,
    story_mode: storyMode,
    module_type: moduleType,
    title: item.title,
    created_at: item.created_at,
    updated_at: item.updated_at,
    ...(item.premise_contract_required === true ? { premise_contract_required: true } : {}),
    ...(item.long_creation_profile !== undefined ? { long_creation_profile: item.long_creation_profile } : {}),
    ...(item.long_learning_release !== undefined ? { long_learning_release: item.long_learning_release } : {}),
    ...(item.long_learning_manifest_sha256 !== undefined ? { long_learning_manifest_sha256: item.long_learning_manifest_sha256 } : {}),
    ...(item.long_chapter_planning_mode !== undefined ? { long_chapter_planning_mode: item.long_chapter_planning_mode } : {}),
    ...(item.long_context_projection !== undefined ? { long_context_projection: item.long_context_projection } : {}),
  };
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function existingManifests(projectsRoot: string): Promise<Array<{ directory: string; manifest: ProjectManifest }>> {
  const entries = await readdir(projectsRoot, { withFileTypes: true }).catch(() => []);
  const projects: Array<{ directory: string; manifest: ProjectManifest }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const directory = path.join(projectsRoot, entry.name);
    try {
      const parsed = JSON.parse(await readFile(path.join(directory, "project.json"), "utf8")) as unknown;
      const manifest = normalizeManifest(parsed);
      if (manifest) projects.push({ directory, manifest });
    } catch {
      // A malformed sibling is diagnosed by the read-only project index.
    }
  }
  return projects;
}

function summary(manifest: ProjectManifest, projectPath: string): NovelProjectSummary {
  return {
    projectId: manifest.project_id,
    storyMode: manifest.story_mode,
    moduleType: manifest.module_type,
    projectDirectory: path.basename(projectPath),
    projectPath,
    title: manifest.title,
    schemaVersion: "1.0",
    createdAt: manifest.created_at,
    updatedAt: manifest.updated_at,
    status: "not_started",
    stage: "not_started",
    chapterCount: 0,
    draftedChapterCount: 0,
    completedChapterCount: 0,
    characterCount: 0,
    recentArtifacts: [],
  };
}

async function activeLongLearningBinding(workspaceRoot: string): Promise<Pick<ProjectManifest, "long_learning_release" | "long_learning_manifest_sha256">> {
  const root = await realpath(workspaceRoot);
  const pointerPath = path.join(root, "novel-domains/long-form/learning/active-learning-index.json");
  let pointerText: string;
  try {
    const relative = path.relative(root, await realpath(pointerPath));
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Long learning pointer escapes workspace");
    pointerText = await readFile(pointerPath, "utf8");
  } catch (error) {
    // Learning is optional in workspaces without a published library.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const pointer = JSON.parse(pointerText) as Record<string, unknown>;
  if (pointer.schemaVersion !== "long-learning-active-pointer-v1" || pointer.runtimeDomain !== "long"
    || typeof pointer.releaseId !== "string" || !/^[A-Za-z0-9.-]+$/u.test(pointer.releaseId)
    || [".", ".."].includes(pointer.releaseId)
    || typeof pointer.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(pointer.manifestSha256)) {
    throw new Error("Invalid active long learning pointer");
  }
  const releaseRoot = path.join(root, "novel-domains/long-form/learning/releases", pointer.releaseId);
  const manifestPath = await realpath(path.join(releaseRoot, "manifest.json"));
  const manifestRelative = path.relative(releaseRoot, manifestPath);
  if (manifestRelative.startsWith("..") || path.isAbsolute(manifestRelative)) throw new Error("Long learning manifest escapes release");
  const manifestText = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;
  if (createHash("sha256").update(manifestText).digest("hex") !== pointer.manifestSha256
    || manifest.schemaVersion !== "long-learning-release-v1" || manifest.runtimeDomain !== "long"
    || manifest.status !== "active" || manifest.releaseId !== pointer.releaseId
    || !["short", "long", "mixed"].includes(String(manifest.originDomain))) {
    throw new Error("Active long learning release binding is invalid");
  }
  return { long_learning_release: pointer.releaseId, long_learning_manifest_sha256: pointer.manifestSha256 };
}

export async function createNovelProject(options: {
  workspaceRoot: string;
  moduleType: NovelModuleType;
  title: string;
  projectId?: string;
}): Promise<NovelProjectSummary> {
  const title = options.title.trim();
  if (!title || title.length > 200) throw new Error("title must be between 1 and 200 characters");
  const storyMode: NovelStoryMode = options.moduleType === "short-fiction" ? "short" : "long";
  const projectsRoot = path.join(path.resolve(options.workspaceRoot), "novel-projects");
  await mkdir(projectsRoot, { recursive: true });
  const indexed = await existingManifests(projectsRoot);
  const baseId = safeSegment(options.projectId?.trim() || title);

  for (let suffix = 1; suffix < 10_000; suffix += 1) {
    const projectId = suffix === 1 ? baseId : `${baseId}-${suffix}`;
    const declared = indexed.find((project) => project.manifest.project_id === projectId);
    if (declared) {
      if (declared.manifest.title === title && declared.manifest.module_type === options.moduleType) {
        await writeJsonAtomic(path.join(projectsRoot, "current-project.json"), {
          project_id: projectId,
          title,
          story_mode: storyMode,
          updated_at: declared.manifest.updated_at,
        });
        return summary(declared.manifest, declared.directory);
      }
      continue;
    }

    const learningBinding = storyMode === "long" ? await activeLongLearningBinding(options.workspaceRoot) : {};
    const projectPath = path.join(projectsRoot, projectId);
    try {
      await mkdir(projectPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }

    const directories = storyMode === "long"
      ? ["planning/volumes", "planning/chapters", "chapters/drafts", "chapters/final", "reviews", "revisions", "state", "notes", "exports", ".history"]
      : ["planning/chapter-outline", "chapters", "state", "notes", "exports", ".history"];
    await Promise.all(directories.map((directory) => mkdir(path.join(projectPath, directory), { recursive: true })));
    const now = new Date().toISOString();
    const manifest: ProjectManifest = {
      schema_version: "1.0",
      project_id: projectId,
      story_mode: storyMode,
      module_type: options.moduleType,
      title,
      created_at: now,
      updated_at: now,
      ...(storyMode === "long" ? {
        premise_contract_required: true,
        long_creation_profile: "short-craft-v1",
        ...learningBinding,
        long_chapter_planning_mode: "volume",
        long_context_projection: "source-bound-v3",
      } : {}),
    };
    await writeJsonAtomic(path.join(projectPath, "project.json"), manifest);
    await writeJsonAtomic(path.join(projectsRoot, "current-project.json"), {
      project_id: projectId,
      title,
      story_mode: storyMode,
      updated_at: now,
    });
    return summary(manifest, projectPath);
  }
  throw new Error("Unable to allocate a unique project id");
}

/** Rename a novel project while keeping its stable id and directory intact. */
export async function renameNovelProject(options: {
  workspaceRoot: string;
  moduleType: NovelModuleType;
  projectId: string;
  title: string;
}): Promise<NovelProjectSummary> {
  const projectId = options.projectId.trim();
  const title = options.title.trim();
  if (!title || title.length > 200) throw new Error("title must be between 1 and 200 characters");
  if (!projectId || projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(projectId)) {
    throw new Error("projectId is invalid");
  }

  const projectsRoot = path.resolve(options.workspaceRoot, "novel-projects");
  const canonicalRoot = await realpath(projectsRoot);
  const match = (await existingManifests(canonicalRoot)).find((project) => (
    project.manifest.project_id === projectId
    && project.manifest.module_type === options.moduleType
  ));
  if (!match) throw new Error("Novel project not found");

  const lexicalStat = await lstat(match.directory);
  if (lexicalStat.isSymbolicLink() || !lexicalStat.isDirectory()) {
    throw new Error("Novel project directory is not safe");
  }
  const canonicalProject = await realpath(match.directory);
  if (path.dirname(canonicalProject).toLocaleLowerCase("en-US") !== canonicalRoot.toLocaleLowerCase("en-US")) {
    throw new Error("Novel project directory is not safe");
  }

  const updatedAt = new Date().toISOString();
  const manifest = { ...match.manifest, title, updated_at: updatedAt };
  await writeJsonAtomic(path.join(canonicalProject, "project.json"), manifest);

  const currentProjectPath = path.join(canonicalRoot, "current-project.json");
  try {
    const current = JSON.parse(await readFile(currentProjectPath, "utf8")) as Record<string, unknown>;
    if (current.project_id === projectId) {
      await writeJsonAtomic(currentProjectPath, { ...current, title, updated_at: updatedAt });
    }
  } catch {
    // A stale or malformed pointer must not make a successful rename fail.
  }

  return summary(manifest, canonicalProject);
}

/**
 * Delete one novel project after resolving it by its manifest id.
 * The caller never supplies a filesystem path, and the resolved directory
 * must remain a direct, real child of `novel-projects`.
 */
export async function deleteNovelProject(options: {
  workspaceRoot: string;
  moduleType: NovelModuleType;
  projectId: string;
}): Promise<void> {
  const projectId = options.projectId.trim();
  if (!projectId || projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(projectId)) {
    throw new Error("projectId is invalid");
  }
  const projectsRoot = path.resolve(options.workspaceRoot, "novel-projects");
  const canonicalRoot = await realpath(projectsRoot);
  const match = (await existingManifests(canonicalRoot)).find((project) => (
    project.manifest.project_id === projectId
    && project.manifest.module_type === options.moduleType
  ));
  if (!match) throw new Error("Novel project not found");

  const lexicalStat = await lstat(match.directory);
  if (lexicalStat.isSymbolicLink() || !lexicalStat.isDirectory()) {
    throw new Error("Novel project directory is not safe");
  }
  const canonicalProject = await realpath(match.directory);
  if (path.dirname(canonicalProject).toLocaleLowerCase("en-US") !== canonicalRoot.toLocaleLowerCase("en-US")) {
    throw new Error("Novel project directory is not safe");
  }
  await rm(canonicalProject, { recursive: true, force: false });

  const currentProjectPath = path.join(canonicalRoot, "current-project.json");
  try {
    const current = JSON.parse(await readFile(currentProjectPath, "utf8")) as { project_id?: unknown };
    if (current.project_id === projectId) await rm(currentProjectPath, { force: true });
  } catch {
    // A stale or malformed pointer must not make an already deleted project fail.
  }
}
