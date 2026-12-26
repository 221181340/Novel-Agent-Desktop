/**
 * Stable, serializable DTOs for the novel workspace adapter.
 *
 * Migrated from the previous client as a data contract only; the new client
 * remains responsible for UI, sessions, models, panels, and desktop behavior.
 *
 * `projectDirectory` is intentionally separate from `projectId`: legacy
 * projects can have a human-readable directory whose project.json declares a
 * different stable id.
 */

export type NovelProjectStatus = "not_started" | "planning" | "drafting" | "completed";

export type NovelStoryMode = "long" | "short";
export type NovelModuleType = "long-fiction" | "short-fiction";

export type NovelProjectStage =
  | "not_started"
  | "premise"
  | "outlining"
  | "chapter_planning"
  | "chapter_drafting"
  | "completed";

export type NovelArtifactType =
  | "premise"
  | "story_lead"
  | "internal_outline"
  | "volume_outline"
  | "chapter_outline"
  | "chapter_draft"
  | "chapter_final"
  | "full_text"
  | "continuity";

export interface NovelArtifactDescriptor {
  /** Stable within one index response; derived from type/chapter/path. */
  id: string;
  type: NovelArtifactType;
  /** Slash-separated path relative to the actual project directory. */
  relativePath: string;
  /** Canonical absolute path, for the existing server-side file reader. */
  absolutePath: string;
  modifiedAt: string;
  /** Unicode code points other than whitespace in the selected file. */
  characterCount: number;
  /** Parsed `-vNN` suffix, or null for an unversioned artifact. */
  version: number | null;
  chapter: number | null;
  /** Volume from the volume filename or chapter-outline front matter. */
  /** Optional for legacy payloads that predate volume indexing. */
  volume?: number | null;
}

export type NovelChapterStatus = "outlined" | "draft" | "final";
export type NovelChapterProseSource = "draft" | "final";

export interface NovelChapterArtifacts {
  chapter: number;
  status: NovelChapterStatus;
  outline: NovelArtifactDescriptor | null;
  draft: NovelArtifactDescriptor | null;
  final: NovelArtifactDescriptor | null;
  /** Final prose is authoritative; otherwise this is the newest draft. */
  prose: NovelArtifactDescriptor | null;
  proseSource: NovelChapterProseSource | null;
}

export interface NovelVolumeArtifacts {
  volume: number;
  outline: NovelArtifactDescriptor | null;
}

export interface NovelProjectSummary {
  projectId: string;
  /** Legacy manifests without story_mode are read as long-fiction. */
  storyMode: NovelStoryMode;
  moduleType: NovelModuleType;
  /** Actual child directory name under novel-projects. */
  projectDirectory: string;
  /** Canonical absolute path of the actual project directory. */
  projectPath: string;
  title: string;
  schemaVersion: "1.0";
  createdAt: string;
  /** Latest of manifest.updated_at and the selected artifact mtimes. */
  updatedAt: string;
  status: NovelProjectStatus;
  stage: NovelProjectStage;
  /** Union of chapter numbers found in outline, draft, or final. */
  chapterCount: number;
  /** Chapters with either a draft or final prose file. */
  draftedChapterCount: number;
  /** Chapters with a final prose file. */
  completedChapterCount: number;
  /** Non-whitespace characters in each chapter's selected prose, without duplicates. */
  characterCount: number;
  recentArtifacts: NovelArtifactDescriptor[];
}

export interface NovelProjectDetail extends NovelProjectSummary {
  manifestPath: string;
  premise: NovelArtifactDescriptor | null;
  /** Short-fiction-only story lead; null for long-fiction and older projects. */
  storyLead: NovelArtifactDescriptor | null;
  internalOutline: NovelArtifactDescriptor | null;
  /** Optional for legacy API payloads; absent means no indexed volume data. */
  volumeOutlines?: NovelVolumeArtifacts[];
  fullText: NovelArtifactDescriptor | null;
  continuity: NovelArtifactDescriptor | null;
  chapters: NovelChapterArtifacts[];
  /** Latest selected file for every supported artifact slot. */
  artifacts: NovelArtifactDescriptor[];
}

export interface NovelProjectIndexDiagnostic {
  projectDirectory: string;
  reason: string;
}

export interface NovelProjectIndexResult {
  projects: NovelProjectDetail[];
  diagnostics: NovelProjectIndexDiagnostic[];
}


