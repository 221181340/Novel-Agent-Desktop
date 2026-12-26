import type {
  NovelModuleType,
  NovelProjectStage,
  NovelProjectSummary,
} from "./project-types.ts";

export type NovelLibraryFilter = "all" | NovelModuleType;

const STAGE_PROGRESS: Record<NovelProjectStage, number> = {
  not_started: 0,
  premise: 12,
  outlining: 24,
  chapter_planning: 34,
  chapter_drafting: 48,
  completed: 100,
};

export function filterNovelProjects(
  projects: NovelProjectSummary[],
  query: string,
  filter: NovelLibraryFilter,
): NovelProjectSummary[] {
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  return projects.filter((project) => {
    if (filter !== "all" && project.moduleType !== filter) return false;
    if (!normalizedQuery) return true;
    return [project.title, project.projectId, project.projectDirectory]
      .some((value) => value.toLocaleLowerCase("zh-CN").includes(normalizedQuery));
  });
}

export function projectProgressPercent(project: NovelProjectSummary): number {
  if (project.stage === "completed") return 100;
  if (project.chapterCount > 0) {
    return Math.max(0, Math.min(99, Math.round(
      (project.draftedChapterCount / project.chapterCount) * 100,
    )));
  }
  return STAGE_PROGRESS[project.stage];
}

export function formatCharacterCount(count: number): string {
  if (count < 10_000) return `${count.toLocaleString("zh-CN")} 字`;
  return `${(count / 10_000).toFixed(1)} 万字`;
}

export function formatProjectDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(date);
}
