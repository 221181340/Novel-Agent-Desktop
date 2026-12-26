"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AgentEventsManager, type AgentEvent, type ConnectionStatus } from "./agent-events-manager";
import { AgentEventConnection } from "./agent-event-connection";
import type { NeedsTrustPayload } from "../../lib/trust-types";

export type { AgentEvent, ConnectionStatus };

interface UseAgentEventsOptions {
  agentRunning: boolean;
  promptTrust: (payload: NeedsTrustPayload) => Promise<string | null>;
}

export function useAgentEvents({ agentRunning, promptTrust }: UseAgentEventsOptions) {
  const managerRef = useRef<AgentEventsManager | null>(null);
  const connectionRef = useRef<AgentEventConnection | null>(null);
  const handleAgentEventRef = useRef<((event: AgentEvent) => void) | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("disconnected");

  if (!managerRef.current) {
    managerRef.current = new AgentEventsManager();
  }
  if (!connectionRef.current) {
    connectionRef.current = new AgentEventConnection(managerRef.current, promptTrust);
  }

  useEffect(() => {
    connectionRef.current?.setAgentRunning(agentRunning);
  }, [agentRunning]);

  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
    manager.setEventHandler((event) => {
      handleAgentEventRef.current?.(event);
    });
    manager.setStatusChangeHandler(setConnectionStatus);
    return () => {
      manager.setStatusChangeHandler(null);
      connectionRef.current?.cleanup();
    };
  }, []);

  const connectEvents = useCallback(async (sid: string): Promise<boolean> => {
    try {
      return await connectionRef.current?.connect(sid) ?? false;
    } catch (error) {
      setConnectionStatus("failed");
      throw error;
    }
  }, []);

  const eventSourceRef = {
    get current() {
      return managerRef.current?.getEventSource() ?? null;
    },
    set current(_val) {
      // no-op, managed internally
    }
  };

  const agentRunningRef = {
    get current() {
      return managerRef.current?.getAgentRunning() ?? false;
    },
    set current(val) {
      if (managerRef.current) {
        managerRef.current.setAgentRunning(val);
      }
    }
  };

  return {
    eventSourceRef,
    agentRunningRef,
    handleAgentEventRef,
    connectEvents,
    connectionStatus,
  };
}
