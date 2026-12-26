import { listBookAnalysisProjects } from "@/lib/novel/book-analysis-projects";
import { resolveNovelWorkspaceRoot } from "@/lib/novel/workspace-root";

export async function resolveBookAnalysisProject(projectId: string) {
  if (!projectId || projectId === "." || projectId === ".." || projectId.includes("/") || projectId.includes("\\")) {
    return { response: Response.json({ error: "projectId is invalid" }, { status: 400 }) };
  }
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (!workspaceRoot) return { response: Response.json({ error: "Novel workspace is not configured" }, { status: 404 }) };
  const projects = await listBookAnalysisProjects(workspaceRoot);
  const project = projects.find((candidate) => candidate.projectId === projectId);
  if (!project) return { response: Response.json({ error: "Book analysis project not found" }, { status: 404 }) };
  return { workspaceRoot, project };
}
