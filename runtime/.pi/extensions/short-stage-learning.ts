import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { prepareShortStageLearning } from "../scripts/short-stage-learning.mjs";

export default function shortStageLearningExtension(pi: ExtensionAPI) {
	pi.registerTool(defineTool({
		name: "prepare_short_stage_learning",
		label: "准备当前短篇阶段学习参照",
		description: "按当前短篇阶段输入，从已发布短篇学习版本中检索少量完整参照。search 只返回候选，packet 保存完整材料；当前人物、设定、章纲和连续性优先，不读取整库，不把来源剧情写入正文。",
		parameters: Type.Object({
			projectId: Type.String({ minLength: 1 }),
			stage: Type.Union(["direction", "title", "character", "outline", "chapter", "prose", "revision"].map(value => Type.Literal(value))),
			chapter: Type.Optional(Type.Integer({ minimum: 1 })),
			operation: Type.Union([Type.Literal("search"), Type.Literal("packet")]),
			query: Type.Optional(Type.String({ maxLength: 12000 })),
			selections: Type.Optional(Type.Array(Type.Object({ unit_id: Type.String({ minLength: 1 }), reason: Type.String({ minLength: 1, maxLength: 1000 }) }), { maxItems: 10 })),
		}),
		async execute(_id, params, _signal, _update, context) {
			const result = await prepareShortStageLearning({ ...params, workspaceRoot: context.cwd, model: context.model?.id,
                includeFullReferences: params.operation === "search" });
			return { content: [{ type: "text" as const, text: params.operation === "search" ? JSON.stringify({ candidates: result.candidates ?? [], enabled: result.enabled }) : (result.model_text || "当前阶段没有匹配的学习参照，继续依据已确认故事材料写作。") }], details: result };
		},
	}));
}
