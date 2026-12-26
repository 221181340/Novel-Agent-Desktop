import type { NovelArtifactDescriptor, NovelProjectDetail } from "./project-types.ts";

export interface ManuscriptChapter { chapter: number; content: string }
export interface NovelManuscript { chapters: ManuscriptChapter[]; revision: string; content: string }

/** An authoring view over the current chapters, never a reviewed-export receipt. */
export function currentManuscriptArtifact(project: NovelProjectDetail): NovelArtifactDescriptor | null {
  const prose = project.chapters.flatMap(chapter => chapter.prose ? [chapter.prose] : []);
  if (!prose.length) return project.fullText;
  return {
    id: `manuscript:${project.projectId}`, type: "full_text", relativePath: ".author-manuscript",
    absolutePath: `${project.projectPath.replace(/[/\\]$/u, "")}/.author-manuscript`,
    modifiedAt: prose.map(artifact => artifact.modifiedAt).sort().at(-1) ?? project.updatedAt,
    characterCount: prose.reduce((total, artifact) => total + artifact.characterCount, 0),
    chapter: null, volume: null, version: null,
  };
}
