import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NovelModuleType } from "./project-types.ts";
import { CREATIVE_RESEARCH_POLICY } from "./creative-web-research.mjs";

/** Tools whose schemas and persisted artifacts are exclusive to long fiction. */
const LONG_FICTION_ONLY_TOOLS = new Set([
  "save_story_candidate_selection",
  "run_novel_workflow_helper",
  "run_long_prose_stage",
  "run_novel_prose_review",
  "record_confirmed_long_facts",
  "refresh_confirmed_long_facts",
  "reconcile_long_continuity_changes",
  "prepare_long_stage_learning",
  "record_long_learning_decisions",
  "prepare_long_volume_chapter_batch",
  "save_long_volume_chapter_batch",
  "confirm_long_volume_chapter_batch",
  "checkpoint_novel_context",
  "restore_novel_context",
  "save_volume_innovation_trace",
  "save_story_innovation_trace",
  "save_premise_contract",
  "read_premise_contract",
  "begin_novel_outline_capture",
]);

// Research/index maintenance remains outside bound writing conversations.
// Keep these names only to reject stale client catalogs and restored sessions.
const RETIRED_WRITING_TOOLS = new Set([
  "build_novel_knowledge_pack",
  "search_novel_skill_index",
  "record_novel_knowledge_application",
]);

/** Tools whose schemas and persisted artifacts are exclusive to short fiction. */
const SHORT_FICTION_ONLY_TOOLS = new Set([
  "save_short_premise_contract",
  "retrieve_short_evidence",
  "prepare_short_stage_learning",
  "run_short_prose_review",
  "recover_short_planning_review",
]);

const PROJECT_SCOPED_NOVEL_TOOLS = new Set([
  "search_novel_background",
  "read_novel_background",
  "prepare_novel_prose_review",
  "record_novel_prose_review",
  "confirm_novel_prose_review",
  "export_reviewed_novel_prose",
  "inspect_novel_revision_draft",
  "revise_novel_prose",
  "commit_novel_prose_revision",
  "read_novel_prose_profile",
  "read_novel_prose_cost",
  "save_novel_prose_profile",
  "inspect_novel_prose_inputs",
  "prepare_novel_prose_input",
  "generate_novel_prose",
  "retrieve_short_evidence",
  "prepare_short_stage_learning",
  "run_short_prose_review",
  "recover_short_planning_review",
  "resolve_novel_runtime",
  "confirm_novel_creation_brief",
  "save_short_premise_contract",
  "save_novel_artifact",
  "list_novel_projects",
  ...LONG_FICTION_ONLY_TOOLS,
]);

const NOVEL_TOOLS = new Set([
  "initialize_novel_project",
  ...PROJECT_SCOPED_NOVEL_TOOLS,
]);

const NOVEL_PATH_TOOLS = new Set(["read", "write", "edit", "grep", "find", "ls"]);
const NOVEL_READ_PATH_TOOLS = new Set(["read", "grep", "find", "ls"]);
const NOVEL_MUTATING_PATH_TOOLS = new Set(["write", "edit"]);
// Shell commands cannot be safely scoped by inspecting a single `path`
// argument. Bound fiction sessions therefore omit both shell tools from their
// advertised and active catalogs; the tool_call guard below remains a
// defense-in-depth check for stale/forged tool state.
const NOVEL_SHELL_TOOLS = new Set(["bash", "powershell"]);

export function isLongFictionResourcePath(filePath: string): boolean {
  const normalized = normalizeResourcePath(filePath);
  return normalized.includes("/.pi/skills/novel-")
    || normalized.includes("/novel-domains/long-form/")
    || normalized.includes("/novel-knowledge/");
}

/**
 * Book analysis is a separate product surface, even when its short-book
 * workflow lives below the short-form domain directory. Keep both the
 * workflow and the persisted analysis tree out of fiction sessions.
 */
export function isBookAnalysisResourcePath(filePath: string): boolean {
  const normalized = normalizeResourcePath(filePath);
  return normalized.includes("/book-analysis/")
    || normalized.endsWith("/book-analysis")
    || normalized.includes("/short-book-analysis-mvp.md");
}

export function isShortFictionResourcePath(filePath: string): boolean {
  const normalized = normalizeResourcePath(filePath);
  return !isBookAnalysisResourcePath(filePath)
    && normalized.includes("/novel-domains/short-form/");
}

/**
 * Keep module-specific resources out of a bound session in both directions.
 * Shared resources intentionally return true for either fiction module.
 */
export function isNovelResourcePathAllowedForModule(
  filePath: string,
  moduleType?: NovelModuleType,
): boolean {
  if (!moduleType) return true;
  if (isBookAnalysisResourcePath(filePath)) return false;
  if (moduleType === "short-fiction") return !isLongFictionResourcePath(filePath);
  return !isShortFictionResourcePath(filePath);
}

/**
 * Enforce the filesystem boundary for an already-bound novel conversation.
 *
 * Pi's built-in coding tools execute with the shared workspace cwd. Without a
 * second guard a model could bypass the project-scoped novel tools by using
 * `read ../sibling`, `write novel-projects/other/...`, or an arbitrary shell
 * command. The extension hook runs before every built-in tool call, so this
 * function deliberately fails closed for shell commands and for paths inside
 * the workspace that are not the bound project or an allowed module resource.
 *
 * Paths outside the configured novel workspace remain readable for normal
 * author workflows (for example, inspecting a user-selected reference file),
 * but writes/edits are restricted to the bound project.
 */
export function enforceNovelFilesystemToolCall(input: {
  toolName: string;
  toolInput: Record<string, unknown>;
  moduleType: NovelModuleType;
  workspaceRoot: string;
  projectDirectory: string;
}): { blockReason?: string } {
  const { toolName, toolInput, moduleType, workspaceRoot, projectDirectory } = input;
  if (NOVEL_SHELL_TOOLS.has(toolName)) {
    return { blockReason: "Shell commands are unavailable in bound novel sessions; use project-scoped novel tools." };
  }
  if (!NOVEL_PATH_TOOLS.has(toolName)) return {};

  const resolvedWorkspaceRoot = path.resolve(workspaceRoot);
  const resolvedProjectDirectory = path.resolve(projectDirectory);
  if (!isPathWithin(resolvedWorkspaceRoot, resolvedProjectDirectory)) {
    return { blockReason: "Novel project filesystem scope is invalid" };
  }

  let rawPath = toolInput.path;
  if (rawPath === undefined && NOVEL_READ_PATH_TOOLS.has(toolName)) {
    // `find`, `grep`, and `ls` default to the process cwd in Pi. Redirect that
    // implicit lookup to the bound project instead of exposing sibling names.
    toolInput.path = resolvedProjectDirectory;
    rawPath = resolvedProjectDirectory;
  }
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return { blockReason: `A path is required for the ${toolName} tool in a bound novel session` };
  }

  const lexicalPath = resolveBoundaryPath(rawPath, resolvedWorkspaceRoot);
  if (!lexicalPath) {
    return { blockReason: `The ${toolName} path is invalid for a bound novel session` };
  }
  // Follow existing symlinks/junctions before classifying a path. This closes
  // the common `project/link-to-sibling` escape while retaining support for a
  // not-yet-created write target by resolving its nearest existing parent.
  const candidatePath = canonicalizeBoundaryPath(lexicalPath);
  const inProject = isPathWithin(resolvedProjectDirectory, candidatePath);
  if (inProject) {
    if (NOVEL_MUTATING_PATH_TOOLS.has(toolName) && isProtectedNovelProjectPath(candidatePath, resolvedProjectDirectory, moduleType)) {
      return { blockReason: `The ${toolName} path changes protected novel state; use controlled novel tools` };
    }
    return {};
  }

  const inWorkspace = isPathWithin(resolvedWorkspaceRoot, candidatePath);
  if (!inWorkspace) {
    if (NOVEL_READ_PATH_TOOLS.has(toolName)) return {};
    return { blockReason: `The ${toolName} path must stay inside the bound novel project` };
  }

  if (isBookAnalysisResourcePath(candidatePath)) {
    return { blockReason: `The ${toolName} path targets an isolated book-analysis resource` };
  }

  const oppositeModule = moduleType === "short-fiction"
    ? isLongResourceSubtree(candidatePath, resolvedWorkspaceRoot)
    : isShortResourceSubtree(candidatePath, resolvedWorkspaceRoot);
  if (oppositeModule) {
    return { blockReason: `The ${toolName} path targets resources from the opposite fiction module` };
  }

  if (NOVEL_READ_PATH_TOOLS.has(toolName) && isAllowedModuleResource(
    candidatePath,
    resolvedWorkspaceRoot,
    moduleType,
  )) {
    return {};
  }

  return { blockReason: `The ${toolName} path is outside the bound novel project` };
}

function normalizeResourcePath(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, "/").toLocaleLowerCase("en-US");
  // Prefixing a slash makes relative and absolute paths use the same matching
  // rules while preserving drive letters and UNC path segments.
  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}

function isPathWithin(root: string, candidate: string): boolean {
  const relativePath = path.relative(path.resolve(root), path.resolve(candidate));
  return relativePath === ""
    || (relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath));
}

function isProtectedNovelProjectPath(
  candidatePath: string,
  projectDirectory: string,
  moduleType: NovelModuleType,
): boolean {
  const relativePath = path.relative(projectDirectory, candidatePath).replaceAll("\\", "/").toLocaleLowerCase("en-US");
  if (!relativePath || relativePath.startsWith("../")) return false;
  if (relativePath === "project.json") return true;
  if (relativePath === "planning/creation-brief.json" || relativePath === "planning/premise-contract.json") return true;
  if (relativePath === "planning/story-selection.json") return true;
  if (/^(?:planning|state)\/.*(?:confirmation|confirmed).*\.json$/u.test(relativePath)) return true;
  if (relativePath === "state/evidence-receipts" || relativePath.startsWith("state/evidence-receipts/")) return true;
  if (relativePath === "state/prose-inputs" || relativePath.startsWith("state/prose-inputs/")) return true;
  if (relativePath === "state/prose-profile.json") return true;
  if (relativePath === "state/prose-revisions" || relativePath.startsWith("state/prose-revisions/")) return true;
  if (relativePath === "state/prose-costs" || relativePath.startsWith("state/prose-costs/")) return true;
  if (/^exports\/full-text-[a-f0-9-]{36}\.(?:md|json)$/u.test(relativePath)) return true;
  if (relativePath === "chapters/final" || relativePath.startsWith("chapters/final/")) return true;
  return moduleType === "short-fiction" && (relativePath === "chapters" || relativePath.startsWith("chapters/"));
}

function resolveBoundaryPath(rawPath: string, workspaceRoot: string): string | null {
  let value = rawPath.trim();
  if (value.startsWith("@")) value = value.slice(1).trim();
  if (!value || /^(?:npm|git|github|https?|ssh):/iu.test(value)) return null;
  if (value.startsWith("file://")) {
    try {
      value = fileURLToPath(value);
    } catch {
      return null;
    }
  }
  if (value === "~") value = homedir();
  else if (value.startsWith("~/") || (process.platform === "win32" && value.startsWith("~\\"))) {
    value = path.join(homedir(), value.slice(2));
  }
  try {
    return path.resolve(workspaceRoot, value);
  } catch {
    return null;
  }
}

function canonicalizeBoundaryPath(candidate: string): string {
  let probe = candidate;
  const suffix: string[] = [];
  while (true) {
    try {
      const canonicalProbe = realpathSync.native(probe);
      return path.resolve(canonicalProbe, ...suffix.reverse());
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return candidate;
      suffix.push(path.basename(probe));
      probe = parent;
    }
  }
}

function isResourceSubtree(
  candidatePath: string,
  workspaceRoot: string,
  resourcePath: (filePath: string) => boolean,
): boolean {
  if (!isPathWithin(workspaceRoot, candidatePath)) return false;
  // The resource predicates intentionally match files below a directory. Add
  // a probe segment so the directory itself is also listable via `ls`.
  const probe = candidatePath.endsWith(path.sep) ? candidatePath : `${candidatePath}${path.sep}`;
  return resourcePath(probe);
}

function isLongResourceSubtree(candidatePath: string, workspaceRoot: string): boolean {
  return isResourceSubtree(candidatePath, workspaceRoot, isLongFictionResourcePath);
}

function isShortResourceSubtree(candidatePath: string, workspaceRoot: string): boolean {
  return isResourceSubtree(candidatePath, workspaceRoot, isShortFictionResourcePath);
}

function isSharedResourceSubtree(candidatePath: string, workspaceRoot: string): boolean {
  if (!isPathWithin(workspaceRoot, candidatePath)) return false;
  const normalized = normalizeResourcePath(candidatePath.endsWith(path.sep) ? candidatePath : `${candidatePath}${path.sep}`);
  return normalized.includes("/novel-domains/shared/");
}

function isAllowedModuleResource(
  candidatePath: string,
  workspaceRoot: string,
  moduleType: NovelModuleType,
): boolean {
  // Fixed craft documents live at the workspace root. Admit only exact
  // registered read resources for this domain, never the entire root.
  if (path.dirname(candidatePath) === workspaceRoot) {
    try {
      const registry: unknown = JSON.parse(readFileSync(path.join(workspaceRoot, "novel-domains/resource-registry.json"), "utf8"));
      if (registry && typeof registry === "object" && "schema_version" in registry
        && registry.schema_version === "novel-resource-registry-v1" && "resources" in registry && Array.isArray(registry.resources)) {
        const domain = moduleType === "long-fiction" ? "long" : "short";
        if (registry.resources.some((entry: unknown) => {
          if (!entry || typeof entry !== "object" || !("domain" in entry) || !("type" in entry) || !("paths" in entry)) return false;
          if ((entry.domain !== domain && entry.domain !== "shared")
            || !["workflow", "knowledge", "prompt"].includes(String(entry.type)) || !Array.isArray(entry.paths)) return false;
          return entry.paths.some((resourcePath: unknown) => typeof resourcePath === "string"
            && resourcePath !== "." && resourcePath !== ".." && !/[\\/*?]/u.test(resourcePath)
            && path.resolve(workspaceRoot, resourcePath) === candidatePath);
        })) return true;
      }
    } catch {
      // Missing or malformed registration never grants filesystem access.
    }
  }
  return isSharedResourceSubtree(candidatePath, workspaceRoot)
    || (moduleType === "short-fiction"
      ? isShortResourceSubtree(candidatePath, workspaceRoot)
      : isLongResourceSubtree(candidatePath, workspaceRoot));
}

export function filterNovelToolNamesForModule(
  toolNames: string[],
  moduleType?: NovelModuleType,
): string[] {
  if (!moduleType) return [...toolNames];
  return toolNames.filter((toolName) => (
    toolName !== "initialize_novel_project"
    && !RETIRED_WRITING_TOOLS.has(toolName)
    && !NOVEL_SHELL_TOOLS.has(toolName)
    && (moduleType !== "short-fiction" || !LONG_FICTION_ONLY_TOOLS.has(toolName))
    && (moduleType !== "long-fiction" || !SHORT_FICTION_ONLY_TOOLS.has(toolName))
  ));
}

export function novelExtensionToolNamesForModule(
  toolNames: string[],
  moduleType?: NovelModuleType,
): string[] {
  if (!moduleType) return [];
  return filterNovelToolNamesForModule(
    toolNames.filter((toolName) => NOVEL_TOOLS.has(toolName)),
    moduleType,
  );
}

export function novelProjectScopeDirective(input: {
  projectId: string;
  moduleType: NovelModuleType;
  projectDirectory: string;
}): string {
  const lines = [
    "[Novel project scope: application owned]",
    `project_id: ${input.projectId}`,
    `module_type: ${input.moduleType}`,
    `project_directory: ${input.projectDirectory}`,
    "Use this project_id for every novel tool call. Do not use novel-projects/current-project.json or inspect sibling projects.",
    CREATIVE_RESEARCH_POLICY,
  ];
  if (input.moduleType === "short-fiction") {
    lines.push(
      "Use only story_mode=short resources. Never use long-fiction workflows, skills, prompts, knowledge, or artifact types.",
      "Resolve the short-fiction runtime before beginning a creative stage.",
    );
  } else {
    lines.push(
      "Use only story_mode=long resources. Never use short-fiction workflows, skills, prompts, knowledge, or artifact types.",
    );
  }
  return lines.join("\n");
}

export function enforceNovelProjectToolCall(input: {
  projectId: string;
  moduleType: NovelModuleType;
  toolName: string;
  toolInput: Record<string, unknown>;
}): { blockReason?: string } {
  if (input.toolName === "initialize_novel_project") {
    return { blockReason: "Project creation is unavailable inside an existing project conversation" };
  }
  if (RETIRED_WRITING_TOOLS.has(input.toolName)) {
    return { blockReason: "This legacy knowledge entrypoint is unavailable in writing sessions; use the current domain's stage learning tools." };
  }
  if (input.moduleType === "short-fiction" && LONG_FICTION_ONLY_TOOLS.has(input.toolName)) {
    return { blockReason: `${input.toolName} is a long-fiction tool and is unavailable in short fiction` };
  }
  if (input.moduleType === "long-fiction" && SHORT_FICTION_ONLY_TOOLS.has(input.toolName)) {
    return { blockReason: `${input.toolName} is a short-fiction tool and is unavailable in long fiction` };
  }
  if (PROJECT_SCOPED_NOVEL_TOOLS.has(input.toolName)) {
    input.toolInput.projectId = input.projectId;
  }
  return {};
}
