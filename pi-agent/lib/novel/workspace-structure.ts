import type {
  NovelArtifactDescriptor,
  NovelProjectDetail,
} from "./project-types.ts";
import { currentManuscriptArtifact } from "./manuscript-types.ts";

export interface NovelWorkspaceItem {
  id: string;
  label: string;
  artifact: NovelArtifactDescriptor | null;
  children?: NovelWorkspaceItem[];
  kind?: "volume" | "chapter" | "chapter-group";
  statusLabel?: string;
}

export interface NovelWorkspaceSection {
  id: "planning" | "volumes" | "chapters" | "reference";
  label: string;
  items: NovelWorkspaceItem[];
  emptyLabel?: string;
}

function item(
  id: string,
  label: string,
  artifact: NovelArtifactDescriptor | null,
  statusLabel?: string,
): NovelWorkspaceItem {
  return { id, label, artifact, statusLabel };
}

/**
 * Translate the durable Novel-agent artifact contract into labels an author
 * can navigate. Paths and implementation files intentionally never become
 * navigation labels.
 */
export function buildNovelWorkspaceSections(project: NovelProjectDetail): NovelWorkspaceSection[] {
  const planning: NovelWorkspaceSection = {
    id: "planning",
    label: "故事规划",
    items: [
      item("premise", "核心设定", project.premise),
      ...(project.storyMode === "short"
        ? [item("story-lead", "故事导语", project.storyLead)]
        : []),
      item(
        "internal-outline",
        project.storyMode === "short" ? "全文大纲" : "全书大纲",
        project.internalOutline,
      ),
    ],
  };

  const chapters: NovelWorkspaceSection = {
    id: "chapters",
    label: "章节",
    items: project.chapters.map((chapter) => ({
      id: `chapter-${chapter.chapter}`,
      label: `第 ${chapter.chapter} 章`,
      artifact: null,
      kind: "chapter",
      statusLabel: chapter.prose ? `${chapter.prose.characterCount.toLocaleString("zh-CN")} 字` : "已完成章纲",
      children: [
        item(`chapter-${chapter.chapter}-outline`, "章纲", chapter.outline),
        item(`chapter-${chapter.chapter}-prose`, "正文", chapter.prose),
      ],
    })),
    emptyLabel: "章纲和正文生成后会按章节排列",
  };

  const volumeNumbers = [...new Set([
    ...(project.volumeOutlines ?? []).map(({ volume }) => volume),
    ...project.chapters.flatMap(({ outline }) => outline?.volume ? [outline.volume] : []),
  ])].sort((left, right) => left - right);
  const volumes: NovelWorkspaceSection = {
    id: "volumes",
    label: "卷纲",
    items: volumeNumbers.map((volume) => {
      const volumeChapters = chapters.items.filter((_, index) => project.chapters[index].outline?.volume === volume);
      return {
        id: `volume-${volume}`,
        label: `第 ${volume} 卷`,
        artifact: null,
        kind: "volume",
        statusLabel: `${volumeChapters.length} 章`,
        children: [
          item(`volume-${volume}-outline`, "卷纲", project.volumeOutlines?.find((entry) => entry.volume === volume)?.outline ?? null),
          ...volumeChapters,
        ],
      };
    }),
    emptyLabel: "卷纲生成后会显示在这里",
  };
  if (project.storyMode === "long") {
    const ungrouped = chapters.items.filter((_, index) => !project.chapters[index].outline?.volume);
    if (volumeNumbers.length > 0 && ungrouped.length > 0) {
      volumes.items.push({ id: "unassigned-chapters", label: "未分卷章节", artifact: null, kind: "chapter-group", statusLabel: `${ungrouped.length} 章`, children: ungrouped });
    } else if (volumeNumbers.length === 0 && chapters.items.length > 0) {
      chapters.items = [{ id: "all-chapters", label: "全部章节", artifact: null, kind: "chapter-group", statusLabel: `${chapters.items.length} 章`, children: chapters.items }];
    }
  }

  const reference: NovelWorkspaceSection = {
    id: "reference",
    label: "成稿",
    items: [
      item("full-text", "整本文稿", currentManuscriptArtifact(project)),
    ],
    emptyLabel: "整本文稿生成后会显示在这里",
  };

  return project.storyMode === "long"
    ? [planning, volumes, ...(volumeNumbers.length === 0 ? [chapters] : []), reference]
    : [planning, chapters, reference];
}

export function flattenNovelWorkspaceItems(items: NovelWorkspaceItem[]): NovelWorkspaceItem[] {
  return items.flatMap((entry) => [entry, ...flattenNovelWorkspaceItems(entry.children ?? [])]);
}

export function preferredNovelArtifact(project: NovelProjectDetail): NovelArtifactDescriptor | null {
  const chapters = [...project.chapters].sort((left, right) => left.chapter - right.chapter);
  return (project.fullText ? currentManuscriptArtifact(project) : null)
    ?? chapters.find(chapter => chapter.prose)?.prose
    ?? project.internalOutline
    ?? chapters[0]?.outline
    ?? project.storyLead
    ?? project.premise
    ?? null;
}

/** Follow saved prose from a planning document without pulling the author
 * away from a different chapter they are reading. The caller protects edits. */
export function newlySavedNovelProse(
  previous: NovelProjectDetail | null,
  current: NovelProjectDetail,
  activePath: string | null,
): NovelArtifactDescriptor | null {
  if (previous && previous.projectId !== current.projectId) return null;
  if (current.fullText && current.fullText.absolutePath !== previous?.fullText?.absolutePath) return currentManuscriptArtifact(current);
  const plannedChapter = current.chapters.find(chapter => chapter.outline?.absolutePath === activePath);
  const planningPath = !activePath || plannedChapter || [current.internalOutline, current.storyLead, current.premise]
    .some(artifact => artifact?.absolutePath === activePath);
  if (!planningPath) return null;
  return [...current.chapters].sort((left, right) => left.chapter - right.chapter)
    .filter(chapter => !plannedChapter || chapter.chapter === plannedChapter.chapter)
    .find(chapter => chapter.prose && chapter.prose.absolutePath !== previous?.chapters.find(item => item.chapter === chapter.chapter)?.prose?.absolutePath)?.prose ?? null;
}
