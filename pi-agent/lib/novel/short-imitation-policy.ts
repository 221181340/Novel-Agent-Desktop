import type { ImitationMode } from "./short-imitation-workflow.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

/** Only an explicit choice authorizes a change of reader promise. */
export function resolveImitationMode(value: unknown): ImitationMode {
  if (value === undefined) return "same-reader-promise";
  if (value === "same-reader-promise" || value === "cross-genre") return value;
  throw new ShortTaskValidationError("INVALID_IMITATION_MODE", "仿写模式无效，请选择同阅读期待或跨类型改造");
}

export const IMITATION_ORIGINALITY_BOUNDARY = "只写独立新故事，不续写或拼接参考样文；不得照搬来源人物身份、标志性表达、独特事件链及其场景组合。通用关系类型、情绪体验、信息差和叙事技巧可以迁移；不能把恋人、亲情、信任、背叛、当面对质或两难选择本身列为禁用题材。不可复制清单中的宽泛标签只用于识别来源的具体实现，不是禁止新故事使用这一类关系或手法。";

export function imitationModeInstruction(mode: ImitationMode): string {
  return mode === "same-reader-promise"
    ? "mode=same-reader-promise。保留原作的阅读期待类型与核心关系模式，重新设计人物、动机和事件因果；差异来自人物处境、选择及关系后果，不能为了原创性强行换题材或把人物关系主线换成查证流程。不强制设置揭秘机关。"
    : "mode=cross-genre。用户明确选择跨类型改造，可以改变题材及阅读期待；说明新人物的目标、行动与结果如何形成新的因果轴。";
}

export const IMITATION_READER_PRIORITY = "从人物想要什么、如何行动与回应、选择造成什么结果构思，题材及阅读期待以用户选择为准。道具和制度按题材需要使用；若阅读期待落在关系和情感，就不能让寻找资料、核验记录或办理手续取代决定性的人物交锋。若样文本就以调查或专业程序为主，可以保留这种阅读期待，不按题材或词语一刀切。学习参照帮助实现当前故事，不改变用户选择的主线。";
