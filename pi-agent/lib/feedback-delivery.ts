import type { FeedbackInput } from "./feedback-contract.ts";

export class FeedbackDeliveryError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Older UI versions may still attempt a POST. No relay, storage or forwarding.
export function createFeedbackService() {
  return async function submitFeedback(_input: FeedbackInput): Promise<never> {
    throw new FeedbackDeliveryError("开源版请在本地复制反馈后自行提交。", 410);
  };
}
