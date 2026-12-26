export const FEEDBACK_CATEGORIES = ["程序报错", "功能建议", "使用问题", "其他"] as const;
export const FEEDBACK_MESSAGE_MAX_LENGTH = 5000;

export interface FeedbackInput {
  id: string;
  category: (typeof FEEDBACK_CATEGORIES)[number];
  message: string;
  contactEmail: string;
}

export function feedbackValidationError(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "请填写有效的反馈内容。";
  const input = value as Record<string, unknown>;
  if (typeof input.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.id)) {
    return "反馈编号无效，请关闭弹窗后重试。";
  }
  if (!FEEDBACK_CATEGORIES.some(category => category === input.category)) return "请选择反馈类型。";
  if (typeof input.message !== "string" || input.message.trim().length < 5 || input.message.length > FEEDBACK_MESSAGE_MAX_LENGTH) {
    return `请填写 5 至 ${FEEDBACK_MESSAGE_MAX_LENGTH} 个字符的问题描述。`;
  }
  if (typeof input.contactEmail !== "string" || input.contactEmail.length > 254
    || (input.contactEmail.trim() !== "" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(input.contactEmail.trim()))) {
    return "请填写有效的联系邮箱，或留空。";
  }
  return null;
}
