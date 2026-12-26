import { novelBindingMatchesSessionCwd, type NovelSessionBinding } from "./session-bindings.ts";
import { getRpcSession, type AgentSessionWrapper } from "../rpc-manager.ts";
import type { NovelModuleType } from "./project-types.ts";
type DestroyableRpcSession = Pick<AgentSessionWrapper, "isAlive" | "destroy">;
type RpcSessionResolver = (sessionId: string) => DestroyableRpcSession | undefined;

/**
 * Drain only live wrappers bound to the project being removed before deleting
 * its history and artifacts. Unbound conversations are not selected. The resolver
 * parameter keeps this small lifecycle guard unit-testable without creating a
 * real agent process.
 */
export async function destroyBoundNovelProjectSessions(
  bindings: Readonly<Record<string, NovelSessionBinding>>,
  projectId: string,
  moduleType: NovelModuleType,
  workspaceRoot: string,
  resolveSession: RpcSessionResolver = getRpcSession,
): Promise<string[]> {
  const matchingSessionIds = Object.entries(bindings)
    .filter(([, binding]) => (
      binding.projectId === projectId
      && binding.moduleType === moduleType
      && novelBindingMatchesSessionCwd(binding, workspaceRoot)
    ))
    .map(([sessionId]) => sessionId);

  const destroyedSessionIds: string[] = [];
  for (const sessionId of matchingSessionIds) {
    const session = resolveSession(sessionId);
    if (!session?.isAlive()) continue;
    // Await destroy before the project directory is removed. AgentSession may
    // still be flushing its final JSONL writes while aborting.
    await session.destroy();
    destroyedSessionIds.push(sessionId);
  }
  return destroyedSessionIds;
}

