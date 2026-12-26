import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export type FollowUpImage = {
  type: "image";
  data: string;
  mimeType: string;
};

export type QueuedFollowUp = {
  id: string;
  message: string;
  images?: FollowUpImage[];
  createdAt: number;
};

export type FollowUpQueueItem = {
  id: string;
  message: string;
  attachmentCount: number;
  createdAt: number;
};

export type FollowUpQueueSnapshot = {
  revision: number;
  items: FollowUpQueueItem[];
  uncertain?: FollowUpQueueItem[];
};

type QueueState = {
  version: 1;
  generation: number;
  revision: number;
  items: QueuedFollowUp[];
  inFlight: QueuedFollowUp[];
  uncertain: QueuedFollowUp[];
};

function isQueueItem(value: unknown): value is QueuedFollowUp {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<QueuedFollowUp>;
  return typeof item.id === "string" && item.id.length > 0 && typeof item.message === "string"
    && typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
    && (item.images === undefined || (Array.isArray(item.images) && item.images.every(image => image
      && image.type === "image" && typeof image.data === "string" && typeof image.mimeType === "string")));
}

function readQueueState(filePath: string): QueueState {
  const value: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (!value || typeof value !== "object") throw new Error("Invalid saved follow-up queue");
  const state = value as Partial<QueueState>;
  if (state.version !== 1 || !Number.isSafeInteger(state.generation) || state.generation! < 0
    || !Number.isSafeInteger(state.revision) || state.revision! < 0
    || !Array.isArray(state.items) || !state.items.every(isQueueItem)
    || !Array.isArray(state.inFlight) || !state.inFlight.every(isQueueItem)
    || !Array.isArray(state.uncertain) || !state.uncertain.every(isQueueItem)) throw new Error("Invalid saved follow-up queue");
  const ids = [...state.items, ...state.inFlight, ...state.uncertain].map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate saved follow-up queue ids");
  return state as QueueState;
}

export class FollowUpQueue {
  private state: QueueState = { version: 1, generation: 0, revision: 0, items: [], inFlight: [], uncertain: [] };
  private filePath?: string;

  constructor(filePath?: string) {
    this.filePath = filePath;
    if (!filePath || !existsSync(filePath)) return;
    this.state = readQueueState(filePath);
    if (this.state.inFlight.length) {
      this.commit({ ...this.state, inFlight: [], uncertain: [...this.state.uncertain, ...this.state.inFlight], revision: this.state.revision + 1 });
    }
  }

  /** A single local server owns this file. CAS also rejects a stale HMR wrapper.
   * Commit bytes before changing memory or acknowledging a queue mutation. */
  private commit(next: QueueState): void {
    const committed = { ...next, generation: this.state.generation + 1 };
    if (this.filePath) {
      if (existsSync(this.filePath) && readQueueState(this.filePath).generation !== this.state.generation) throw new Error("Follow-up queue changed in another session; reopen it");
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.${randomUUID()}.tmp`;
      try {
        const fd = openSync(temporary, "wx", 0o600);
        try { writeFileSync(fd, JSON.stringify(committed)); fsyncSync(fd); }
        finally { closeSync(fd); }
        renameSync(temporary, this.filePath);
      } finally {
        if (existsSync(temporary)) unlinkSync(temporary);
      }
    }
    this.state = committed;
  }

  canDispatch(): boolean { return this.state.uncertain.length === 0; }

  snapshot(): FollowUpQueueSnapshot {
    return {
      revision: this.state.revision,
      items: this.state.items.map(({ id, message, images, createdAt }) => ({
        id,
        message,
        attachmentCount: images?.length ?? 0,
        createdAt,
      })),
      ...(this.state.uncertain.length ? { uncertain: this.state.uncertain.map(({ id, message, images, createdAt }) => ({ id, message, attachmentCount: images?.length ?? 0, createdAt })) } : {}),
    };
  }

  enqueue(item: QueuedFollowUp): FollowUpQueueSnapshot {
    if (!isQueueItem(item) || [...this.state.items, ...this.state.inFlight, ...this.state.uncertain].some(existing => existing.id === item.id)) throw new Error("Invalid or duplicate follow-up queue item");
    this.commit({ ...this.state, items: [...this.state.items, structuredClone(item)], revision: this.state.revision + 1 });
    return this.snapshot();
  }

  reorder(orderedIds: string[], expectedRevision: number): FollowUpQueueSnapshot {
    if (expectedRevision !== this.state.revision) {
      throw new Error("Follow-up queue changed; refresh and try again");
    }
    if (
      orderedIds.length !== this.state.items.length ||
      new Set(orderedIds).size !== orderedIds.length ||
      orderedIds.some((id) => !this.state.items.some((item) => item.id === id))
    ) {
      throw new Error("Follow-up queue order must contain every queued item exactly once");
    }

    const byId = new Map(this.state.items.map((item) => [item.id, item]));
    this.commit({ ...this.state, items: orderedIds.map((id) => byId.get(id)!), revision: this.state.revision + 1 });
    return this.snapshot();
  }

  shift(): { item: QueuedFollowUp; snapshot: FollowUpQueueSnapshot } | null {
    if (!this.canDispatch()) return null;
    const item = this.state.items[0];
    if (!item) return null;
    this.commit({ ...this.state, items: this.state.items.slice(1), inFlight: [...this.state.inFlight, item], revision: this.state.revision + 1 });
    return { item, snapshot: this.snapshot() };
  }

  restoreFront(item: QueuedFollowUp): FollowUpQueueSnapshot {
    this.commit({ ...this.state, items: [item, ...this.state.items], inFlight: this.state.inFlight.filter(active => active.id !== item.id), revision: this.state.revision + 1 });
    return this.snapshot();
  }

  complete(id: string): void {
    this.commit({ ...this.state, inFlight: this.state.inFlight.filter(item => item.id !== id) });
  }

  markUncertain(id: string): FollowUpQueueSnapshot {
    const item = this.state.inFlight.find(item => item.id === id);
    if (item) this.commit({ ...this.state, inFlight: this.state.inFlight.filter(item => item.id !== id), uncertain: [...this.state.uncertain, item], revision: this.state.revision + 1 });
    return this.snapshot();
  }

  acknowledgeUncertain(id: string, expectedRevision: number): FollowUpQueueSnapshot {
    if (expectedRevision !== this.state.revision) throw new Error("Follow-up queue changed; refresh and try again");
    if (!this.state.uncertain.some(item => item.id === id)) throw new Error("Unknown follow-up item");
    this.commit({ ...this.state, uncertain: this.state.uncertain.filter(item => item.id !== id), revision: this.state.revision + 1 });
    return this.snapshot();
  }
}
