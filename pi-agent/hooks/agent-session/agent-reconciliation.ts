import type { ExtensionUiRequestEvent } from "./agent-events-manager";
import type { AgentProgressSnapshot } from "../../lib/agent-progress.ts";

export type AgentRuntimeSnapshot = {
  running?: boolean;
  state?: {
    isStreaming?: boolean;
    isCompacting?: boolean;
    pendingMessageCount?: number;
    pendingUiRequests?: ExtensionUiRequestEvent[];
    progress?: AgentProgressSnapshot;
  } | null;
};

export type AgentReconciliationDecision = {
  reloadTranscript: boolean;
  settleLocalRun: boolean;
  /** The runtime disappeared while the UI still expected an active response. */
  interrupted: boolean;
};

export function decideAgentReconciliation({
  localRunning,
  dispatchPending = false,
  source,
  snapshot,
}: {
  localRunning: boolean;
  dispatchPending?: boolean;
  source: "poll" | "reconnect";
  snapshot: AgentRuntimeSnapshot;
}): AgentReconciliationDecision {
  if (!localRunning || dispatchPending) return { reloadTranscript: false, settleLocalRun: false, interrupted: false };
  if (snapshot.running === false) return { reloadTranscript: true, settleLocalRun: true, interrupted: true };
  if (snapshot.running !== true || !snapshot.state) {
    return { reloadTranscript: false, settleLocalRun: false, interrupted: false };
  }

  const stateIsKnown = snapshot.state.isStreaming !== undefined
    || snapshot.state.isCompacting !== undefined
    || snapshot.state.pendingMessageCount !== undefined;
  if (!stateIsKnown) return { reloadTranscript: false, settleLocalRun: false, interrupted: false };

  const remotelyActive = snapshot.state.isStreaming === true
    || snapshot.state.isCompacting === true
    || (snapshot.state.pendingUiRequests?.length ?? 0) > 0
    || (snapshot.state.pendingMessageCount ?? 0) > 0;
  if (!remotelyActive) return { reloadTranscript: true, settleLocalRun: true, interrupted: false };
  if (source === "reconnect") return { reloadTranscript: true, settleLocalRun: false, interrupted: false };
  return { reloadTranscript: false, settleLocalRun: false, interrupted: false };
}
