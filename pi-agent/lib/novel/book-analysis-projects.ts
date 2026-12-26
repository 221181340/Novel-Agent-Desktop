import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const BOOK_ANALYSIS_RELATIVE_ROOT = path.join("data", "projects", "book-analysis", "short");

export type BookAnalysisStatus = "awaiting_import" | "ready" | "running" | "paused" | "completed" | "unavailable";

export interface BookAnalysisProjectSummary {
  projectId: string;
  projectName: string;
  moduleType: "book-analysis";
  projectPath: string;
  projectDirectory: string;
  createdAt: string;
  updatedAt: string;
  status: BookAnalysisStatus;
  progressPercent: number;
  chapterCount: number;
  completedCount: number;
  characterCount: number;
  sourceResourceId?: string;
}

interface AnalysisManifest {
  schema_version: "1.0";
  project_id: string;
  project_name: string;
  module_type: "book-analysis";
  analysis_mode: "short-book-analysis";
  created_at: string;
  updated_at: string;
  status: "active";
  source_resource_id?: string;
}

interface AnalysisState {
  schemaVersion: "1.0";
  analysisMode: "short-book-analysis";
  projectId: string;
  status: Exclude<BookAnalysisStatus, "unavailable">;
  createdAt: string;
  updatedAt: string;
  source: null | { sourceResourceId?: string };
  importIntent: null;
  chapters: unknown[];
  run: null;
  summary: null;
}

function safeSegment(value: string): string {
  return value.trim().normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^[-. ]+|[-. ]+$/gu, "")
    .slice(0, 120) || "short-book";
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

function analysisRoot(workspaceRoot: string): string {
  return path.join(path.resolve(workspaceRoot), BOOK_ANALYSIS_RELATIVE_ROOT);
}

function summary(manifest: AnalysisManifest, projectPath: string, state: Record<string, unknown> | null): BookAnalysisProjectSummary {
  const chapters = Array.isArray(state?.chapters) ? state.chapters as Array<Record<string, unknown>> : [];
  const status = typeof state?.status === "string" && ["awaiting_import", "ready", "running", "paused", "completed"].includes(state.status)
    ? state.status as BookAnalysisStatus
    : "unavailable";
  const source = state?.source && typeof state.source === "object" ? state.source as Record<string, unknown> : null;
  const run = state?.run && typeof state.run === "object" ? state.run as Record<string, unknown> : null;
  const liveProgress = typeof run?.progressPercent === "number"
    ? Math.min(99, Math.max(0, Math.round(run.progressPercent)))
    : 0;
  const progressPercent = status === "completed" ? 100 : status === "running" ? liveProgress : 0;
  return {
    projectId: manifest.project_id,
    projectName: manifest.project_name,
    moduleType: "book-analysis",
    projectPath,
    projectDirectory: path.basename(projectPath),
    createdAt: manifest.created_at,
    updatedAt: typeof state?.updatedAt === "string" ? state.updatedAt : manifest.updated_at,
    status,
    progressPercent,
    chapterCount: chapters.length,
    completedCount: chapters.filter((chapter) => chapter.status === "completed").length,
    characterCount: typeof source?.nonWhitespaceCharacterCount === "number" ? source.nonWhitespaceCharacterCount : 0,
    sourceResourceId: typeof source?.sourceResourceId === "string"
      ? source.sourceResourceId
      : typeof manifest.source_resource_id === "string" ? manifest.source_resource_id : undefined,
  };
}

export async function listBookAnalysisProjects(workspaceRoot: string): Promise<BookAnalysisProjectSummary[]> {
  const root = analysisRoot(workspaceRoot);
  await mkdir(root, { recursive: true });
  const entries = await readdir(root, { withFileTypes: true });
  const projects: BookAnalysisProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const projectPath = path.join(root, entry.name);
    try {
      const manifest = JSON.parse(await readFile(path.join(projectPath, "project.json"), "utf8")) as AnalysisManifest;
      if (manifest.schema_version !== "1.0" || manifest.project_id !== entry.name || manifest.module_type !== "book-analysis" || manifest.analysis_mode !== "short-book-analysis") continue;
      const state = await readFile(path.join(projectPath, "analysis-manifest.json"), "utf8")
        .then((content) => JSON.parse(content) as Record<string, unknown>)
        .catch(() => null);
      projects.push(summary(manifest, projectPath, state));
    } catch {
      // Invalid analysis projects stay isolated and cannot hide valid siblings.
    }
  }
  return projects.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function createBookAnalysisProject(
  workspaceRoot: string,
  projectName: string,
  options: { sourceResourceId?: string } = {},
): Promise<BookAnalysisProjectSummary> {
  const name = projectName.trim();
  if (!name || name.length > 200) throw new Error("projectName must be between 1 and 200 characters");
  const root = analysisRoot(workspaceRoot);
  await mkdir(root, { recursive: true });
  const baseId = safeSegment(name);
  let projectId = baseId;
  let projectPath = path.join(root, projectId);
  for (let suffix = 2; ; suffix += 1) {
    try {
      await mkdir(projectPath);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      projectId = `${baseId}-${suffix}`;
      projectPath = path.join(root, projectId);
    }
  }
  await Promise.all(["source", "chapters", "results"].map((directory) => mkdir(path.join(projectPath, directory))));
  const now = new Date().toISOString();
  const manifest: AnalysisManifest = {
    schema_version: "1.0",
    project_id: projectId,
    project_name: name,
    module_type: "book-analysis",
    analysis_mode: "short-book-analysis",
    created_at: now,
    updated_at: now,
    status: "active",
    ...(options.sourceResourceId ? { source_resource_id: options.sourceResourceId } : {}),
  };
  const state: AnalysisState = {
    schemaVersion: "1.0",
    analysisMode: "short-book-analysis",
    projectId,
    status: "awaiting_import",
    createdAt: now,
    updatedAt: now,
    source: null,
    importIntent: null,
    chapters: [],
    run: null,
    summary: null,
  };
  await writeJsonAtomic(path.join(projectPath, "project.json"), manifest);
  await writeJsonAtomic(path.join(projectPath, "analysis-manifest.json"), state);
  await writeFile(path.join(projectPath, ".runner"), "", { flag: "wx", mode: 0o600 });
  return summary(manifest, projectPath, state as unknown as Record<string, unknown>);
}

/** Rename an isolated book-analysis project without changing its stable id or directory. */
export async function renameBookAnalysisProject(
  workspaceRoot: string,
  projectId: string,
  projectName: string,
): Promise<BookAnalysisProjectSummary> {
  const normalizedId = projectId.trim();
  const name = projectName.trim();
  if (!name || name.length > 200) throw new Error("projectName must be between 1 and 200 characters");
  if (!normalizedId || normalizedId.length > 160 || /[\\/\u0000-\u001f]/u.test(normalizedId)) {
    throw new Error("projectId is invalid");
  }

  const project = (await listBookAnalysisProjects(workspaceRoot)).find((candidate) => candidate.projectId === normalizedId);
  if (!project) throw new Error("Book analysis project not found");
  const root = await realpath(analysisRoot(workspaceRoot));
  const lexicalStat = await lstat(project.projectPath);
  if (lexicalStat.isSymbolicLink() || !lexicalStat.isDirectory()) {
    throw new Error("Book analysis project directory is not safe");
  }
  const canonicalProject = await realpath(project.projectPath);
  if (path.dirname(canonicalProject).toLocaleLowerCase("en-US") !== root.toLocaleLowerCase("en-US")) {
    throw new Error("Book analysis project directory is not safe");
  }

  const manifestPath = path.join(canonicalProject, "project.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as AnalysisManifest;
  const updatedAt = new Date().toISOString();
  await writeJsonAtomic(manifestPath, { ...manifest, project_name: name, updated_at: updatedAt });

  const statePath = path.join(canonicalProject, "analysis-manifest.json");
  const state = await readFile(statePath, "utf8").then((content) => JSON.parse(content) as Record<string, unknown>).catch(() => null);
  if (state) await writeJsonAtomic(statePath, { ...state, updatedAt });

  const updatedManifest = { ...manifest, project_name: name, updated_at: updatedAt };
  return summary(updatedManifest, canonicalProject, state ? { ...state, updatedAt } : null);
}

/** Delete an isolated book-analysis project by its manifest id. */
export async function deleteBookAnalysisProject(workspaceRoot: string, projectId: string): Promise<void> {
  const normalizedId = projectId.trim();
  if (!normalizedId || normalizedId.length > 160 || /[\\/\u0000-\u001f]/u.test(normalizedId)) {
    throw new Error("projectId is invalid");
  }
  const project = (await listBookAnalysisProjects(workspaceRoot)).find((candidate) => candidate.projectId === normalizedId);
  if (!project) throw new Error("Book analysis project not found");
  const root = await realpath(analysisRoot(workspaceRoot));

  const lexicalStat = await lstat(project.projectPath);
  if (lexicalStat.isSymbolicLink() || !lexicalStat.isDirectory()) {
    throw new Error("Book analysis project directory is not safe");
  }
  const canonicalProject = await realpath(project.projectPath);
  if (path.dirname(canonicalProject).toLocaleLowerCase("en-US") !== root.toLocaleLowerCase("en-US")) {
    throw new Error("Book analysis project directory is not safe");
  }
  await rm(canonicalProject, { recursive: true, force: false });
}
