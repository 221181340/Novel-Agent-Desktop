import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readJsonl } from "../skills/novel-learner/scripts/io.mjs";
import { knowledgePaths } from "../skills/novel-learner/scripts/paths.mjs";
import { EMOTIONAL_RETRIEVAL_DIMENSIONS, WRITING_SKILLS } from "../skills/novel-learner/scripts/constants.mjs";
import {
	generateKnowledgePack,
	recordKnowledgeApplication,
} from "../skills/novel-learner/scripts/retrieval.mjs";
import { assertNovelResourceAllowed } from "../scripts/novel-domain-router.mjs";

type JsonObject = Record<string, unknown>;

const writingSkillSchema = Type.Union(Object.keys(WRITING_SKILLS).map((skill) => Type.Literal(skill)));

function assertWritingSkill(skill: string): void {
	if (Object.hasOwn(WRITING_SKILLS, skill)) return;
	throw new Error(`unsupported legacy writing Skill: ${skill}; story innovation uses prepare_long_stage_learning with stage=story-innovation after completing five initial candidates; do not substitute legacy knowledge/index calls`);
}

function textResult(value: JsonObject) {
	return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], details: value };
}

function projectRoot(cwd: string): string {
	return resolve(cwd);
}

function assertLongKnowledgeRuntime(cwd: string, projectId?: string) {
	const runtime = assertNovelResourceAllowed({
		workspaceRoot: cwd,
		projectId,
		resourceId: "knowledge:long-learned",
	});
	if (runtime.long_configuration?.profile === "short-craft-v1") {
		throw new Error("legacy knowledge tools are unavailable for short-craft-v1; use prepare_long_stage_learning and record_long_learning_decisions for the current stage");
	}
	return runtime;
}

const buildKnowledgePack = defineTool({
	name: "build_novel_knowledge_pack",
	label: "构建小说 Skill 专属知识包",
	description: "仅支持参数枚举中的旧版写作 Skill，从独立索引召回少量正式规则、单书案例、失败/边界案例和验收问题；跨 Skill 读取必须给出明确依赖和原因。novel-story-innovation 不在本索引；short-craft-v1 学习使用 prepare_long_stage_learning，故事方向先完成五候选再 stage=story-innovation，不用本工具或 search_novel_skill_index 代替。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		requestingSkill: writingSkillSchema,
		task: Type.String(),
		writingProblem: Type.Optional(Type.String()),
		storyStage: Type.Optional(Type.String()),
		relationshipStage: Type.Optional(Type.String()),
		sceneType: Type.Optional(Type.String()),
		targetReaderEffect: Type.Optional(Type.String()),
		strongEmotion: Type.Optional(Type.Boolean()),
		emotionalDimensions: Type.Optional(Type.Array(Type.Union(EMOTIONAL_RETRIEVAL_DIMENSIONS.map((dimension: string) => Type.Literal(dimension))), { uniqueItems: true })),
		categoryTags: Type.Optional(Type.Array(Type.String())),
		crossSkillRequests: Type.Optional(
			Type.Array(
				Type.Object({
					sourceSkillOrDomain: Type.String(),
					reason: Type.String(),
				}),
			),
		),
	}),
	async execute(_id, params, _signal, _update, context) {
		assertWritingSkill(params.requestingSkill);
		const runtime = assertLongKnowledgeRuntime(context.cwd, params.projectId?.trim());
		const pack = await generateKnowledgePack({
			root: projectRoot(context.cwd),
			request: {
				requesting_skill: params.requestingSkill,
				task: params.task,
				writing_problem: params.writingProblem,
				story_stage: params.storyStage,
				relationship_stage: params.relationshipStage,
				scene_type: params.sceneType,
				target_reader_effect: params.targetReaderEffect,
				strong_emotion: params.strongEmotion ?? false,
				emotional_dimensions: params.emotionalDimensions ?? [],
				category_tags: params.categoryTags ?? [],
				cross_skill_requests: (params.crossSkillRequests ?? []).map((request) => ({
					source_skill_or_domain: request.sourceSkillOrDomain,
					reason: request.reason,
				})),
			},
		});
		return textResult({
			story_mode: runtime.story_mode,
			pack_id: pack.pack_id,
			semantic_validation_required: true,
			selected_knowledge: pack.selected_knowledge,
			knowledge_gaps: pack.knowledge_gaps,
			cross_domain_requests: pack.cross_domain_requests,
			anti_copy: pack.anti_copy,
		});
	},
});

const searchSkillIndex = defineTool({
	name: "search_novel_skill_index",
	label: "检查小说 Skill 独立索引",
	description: "只读取参数枚举中的旧版写作 Skill 独立索引，不扫描其他 Skill。novel-story-innovation 没有本索引，不能将不存在的索引误报为没有学习材料；short-craft-v1 阶段学习使用 prepare_long_stage_learning。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		skill: writingSkillSchema,
		query: Type.Optional(Type.String()),
		limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
	}),
	async execute(_id, params, _signal, _update, context) {
		assertWritingSkill(params.skill);
		const runtime = assertLongKnowledgeRuntime(context.cwd, params.projectId?.trim());
		const paths = knowledgePaths(projectRoot(context.cwd), undefined, "long");
		const rows = await readJsonl(join(paths.indexes, `${params.skill}.jsonl`));
		const query = params.query?.trim().toLocaleLowerCase();
		const selected = (query ? rows.filter((row) => JSON.stringify(row).toLocaleLowerCase().includes(query)) : rows).slice(
			0,
			params.limit ?? 10,
		);
		return textResult({ story_mode: runtime.story_mode, skill: params.skill, count: selected.length, results: selected });
	},
});

const recordApplication = defineTool({
	name: "record_novel_knowledge_application",
	label: "记录小说知识使用",
	description: "记录知识选择、拒绝、实例化、正文落点、编辑结果或人工反馈。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		event: Type.Union([
			Type.Literal("selected"),
			Type.Literal("rejected"),
			Type.Literal("instantiated"),
			Type.Literal("applied"),
			Type.Literal("editor_result"),
			Type.Literal("human_feedback"),
		]),
		packId: Type.String(),
		requestingSkill: writingSkillSchema,
		knowledgeIds: Type.Array(Type.String(), { minItems: 1, maxItems: 20 }),
		reason: Type.String(),
		result: Type.Optional(Type.String()),
	}),
	async execute(_id, params, _signal, _update, context) {
		assertWritingSkill(params.requestingSkill);
		const runtime = assertLongKnowledgeRuntime(context.cwd, params.projectId?.trim());
		const row = await recordKnowledgeApplication({
			root: projectRoot(context.cwd),
			event: {
				event: params.event,
				pack_id: params.packId,
				requesting_skill: params.requestingSkill,
				knowledge_ids: params.knowledgeIds,
				reason: params.reason,
				result: params.result ?? null,
			},
		});
		return textResult({ story_mode: runtime.story_mode, ...row });
	},
});

export default function novelKnowledgeExtension(pi: ExtensionAPI) {
	pi.registerTool(buildKnowledgePack);
	pi.registerTool(searchSkillIndex);
	pi.registerTool(recordApplication);
}
