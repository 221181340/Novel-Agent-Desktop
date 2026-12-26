import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { assertNovelResourceAllowed, resolveNovelRuntime } from "../scripts/novel-domain-router.mjs";
import { NOVEL_WORKFLOW_HELPERS, NOVEL_WORKFLOW_HELPER_MAX_COUNT, runNovelWorkflowHelper } from "../scripts/novel-workflow-helpers.mjs";
import { projectResolvedLongNovelContext } from "../scripts/novel-long-context.mjs";
import { captureNovelCheckpoint, restoreNovelCheckpoint } from "../scripts/novel-checkpoint-workflow.mjs";
import { prepareLongStageLearning, recordLongLearningDecisions } from "../scripts/long-stage-learning.mjs";
import { approveLongVolumeChapterBatch, publishLongVolumeChapterBatch, validateLongChapterOutline } from "../scripts/long-chapter-plan-contract.mjs";
import { prepareLongVolumePlanningTask, saveLongPlanningChunk } from "../scripts/long-volume-planning-task.mjs";
import { recordConfirmedLongFacts, refreshConfirmedLongFacts } from "../scripts/long-confirmed-facts.mjs";
import { reconcileLongContinuityStateFromProject } from "../scripts/long-continuity-reconciliation.mjs";
import { inspectLongContinuityForUpdate, migrateLongContinuityLedger, persistLongContinuityChanges } from "../scripts/long-continuity-persistence.mjs";
import { readConfirmedLongChapter } from "../scripts/novel-prose-runtime.mjs";
import { registerNovelStageHandoff } from "../scripts/novel-stage-handoff.ts";
import { SHORT_REQUIREMENT_POLICY } from "../scripts/short-requirement-policy.mjs";
import { activeNovelSessionDomain } from "../scripts/novel-session-domain.mjs";

type JsonObject = Record<string, unknown>;

const foreshadowPlanSchema = Type.Array(Type.Object({
	id: Type.String({ minLength: 1 }), stateBasis: Type.Literal("planned"), visibleSetup: Type.String({ minLength: 1 }),
	authorTruth: Type.String({ minLength: 1 }), credibility: Type.String({ minLength: 1 }), audienceBoundary: Type.String({ minLength: 1 }),
	plannedPlant: Type.Integer({ minimum: 1 }), plannedAdvances: Type.Array(Type.Integer({ minimum: 1 }), { uniqueItems: true }),
	notBeforeReveal: Type.Integer({ minimum: 1 }), plannedPayoff: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
	payoffWindow: Type.Object({ volume: Type.Integer({ minimum: 1 }), chapters: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 2, maxItems: 2 }) }),
	currentActualStatus: Type.Union(["not_established", "planted", "active", "advanced", "resolved", "cancelled"].map(value => Type.Literal(value))),
	dependsOn: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true, description: "仅填铺垫成立所依赖的已有 eventIds，所在章不得晚于 plannedPlant；不要填未来回收事件或 chapter: 引用。没有前置事件时为空数组。" }),
}));
const boundChapterSchema = Type.Object({ chapter: Type.Integer({ minimum: 1 }), version: Type.Integer({ minimum: 1 }), content: Type.Optional(Type.String({ minLength: 1 })),
	semantics: Type.Optional(Type.Object({ title: Type.String({ minLength: 1, pattern: "^[^\\r\\n]+$" }), isStoryFinal: Type.Boolean(),
		situation: Type.String({ minLength: 1 }), wants: Type.String({ minLength: 1 }), events: Type.String({ minLength: 1 }),
		change: Type.String({ minLength: 1 }), constraints: Type.String({ minLength: 1 }), ending: Type.String({ minLength: 1 }) }, { additionalProperties: false })),
	sidecar: Type.Object({ schemaVersion: Type.Literal("long-chapter-plan-sidecar-v2"), status: Type.Literal("planned"), chapter: Type.Integer({ minimum: 1 }),
		entryConditions: Type.Array(Type.Object({ factId: Type.String({ minLength: 1 }), value: Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]) })),
		expectedExitState: Type.Array(Type.String()), eventIds: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true }), dependsOn: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true }),
		foreshadowActions: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), action: Type.Union([Type.Literal("plant"), Type.Literal("advance"), Type.Literal("payoff")]), stateBasis: Type.Literal("planned") }), { description: "同章每个伏笔 id 只登记一个动作；此表跟踪跨章伏笔。同章铺垫并立即揭示的普通事件写入 semantics.events，不编造跨章状态。" }),
		revealPermissions: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), audience: Type.String({ minLength: 1 }), level: Type.Union([Type.Literal("setup"), Type.Literal("truth")]) })), carryForward: Type.Array(Type.String()) }) });

function textResult(value: JsonObject) {
	return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], details: value };
}

const resolveNovelRuntimeTool = defineTool({
	name: "resolve_novel_runtime",
	label: "解析小说运行域",
	description:
		"在选择小说 Skill、Workflow、Prompt 或知识前读取项目 story_mode，返回允许域、已注册资源和短篇项目的紧凑 persisted_checkpoint。checkpoint 只含最新成果的精确路径与短指纹，不含正文。requestedResourceIds 应使用 resource_ids 中含类型前缀的规范 ID（例如 skill:short-story-creator）；唯一的无前缀名称可兼容解析。旧项目没有 story_mode 时按 long 处理；空 short 域会返回 runtime_ready=false。",
	parameters: Type.Object({
		projectId: Type.Optional(Type.String({ minLength: 1 })),
		requestedResourceIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true })),
	}),
	async execute(_id, params, _signal, _update, context) {
		const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId?.trim() });
		const requested = (params.requestedResourceIds ?? []).map((resourceId) =>
			assertNovelResourceAllowed({
				workspaceRoot: context.cwd,
				projectId: runtime.project_id,
				resourceId,
			}).requested_resource,
		);
		return textResult({ ...runtime, requested_resources: requested,
			...(runtime.story_mode === "short" ? { short_requirement_policy: SHORT_REQUIREMENT_POLICY } : {}) });
	},
});

const runNovelWorkflowHelperTool = defineTool({
	name: "run_novel_workflow_helper",
	label: "执行长篇固定流程辅助步骤",
	description: `绑定小说会话无终端时，受控运行原有长篇脚本。resolve_story_brief 返回 selected.path 后仍须 read，consumer 仅 default 或 chapter；story_innovation、outline_innovation、volume_innovation 运行对应 Skill 的固定采样脚本。parameters 使用原命令参数名（不带 --），ID 列表可传字符串数组。所有 *-count 必须为 0 至 ${NOVEL_WORKFLOW_HELPER_MAX_COUNT} 的整数。各 helper 仅接受以下参数：${Object.entries(NOVEL_WORKFLOW_HELPERS).map(([name, definition]) => `${name}=[${definition.parameters.join(",")}]`).join("；")}。volume_innovation 的 volume-id 使用 volume-0001 等规范标识，seed 省略或等于绑定 projectId，原脚本派生 effective_seed 与卷 trace 一致。不能指定任意脚本、命令、工作目录、其他项目或来源文件。只允许 long 项目；不替代 Skill 的读取与先后顺序。`,
	parameters: Type.Object({
		projectId: Type.String({ minLength: 1 }),
		helper: Type.Union([Type.Literal("resolve_story_brief"), Type.Literal("story_innovation"), Type.Literal("outline_innovation"), Type.Literal("volume_innovation")]),
		parameters: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Array(Type.String())]))),
	}),
	async execute(_id, params, signal, _update, context) {
		return textResult(await runNovelWorkflowHelper({ ...params, workspaceRoot: context.cwd }, { signal }));
	},
});

export default function novelRuntimeRouterExtension(pi: ExtensionAPI) {
	registerNovelStageHandoff(pi);
	pi.registerTool(defineTool({
		name: "record_confirmed_long_facts", label: "绑定已确认正文的入场条件事实",
		description: "Continuity 保存实际台账后，为下一章确有需要的入场条件保存小型可核验投影；每项必须逐字引用当前已确认正文，绑定正文版本哈希。不是另一个台账，不采用章纲或预期结果；无条件不必调用。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), facts: Type.Array(Type.Object({ factId: Type.String({ minLength: 1, maxLength: 160 }), value: Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]), evidenceText: Type.String({ minLength: 1, maxLength: 2000 }), evidenceChapter: Type.Optional(Type.Integer({ minimum: 1 })) }), { maxItems: 100 }) }),
		async execute(_id, params, _signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("confirmed fact projection requires the long fusion profile");
			return textResult(await recordConfirmedLongFacts({ ...params, projectDirectory: runtime.project_directory,
				readConfirmedSource: (chapter: number) => readConfirmedLongChapter(runtime.project_directory, chapter) }));
		},
	}));
	pi.registerTool(defineTool({
		name: "refresh_confirmed_long_facts", label: "刷新修订后已确认事实绑定",
		description: "正文经过已确认的局部修订后，按旧投影哈希刷新同一章的事实来源绑定；逐条复核原证据仍存在，旧投影先备份，不新增或删除事实。证据已改变时拒绝并要求重新确认事实。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), expectedProjectionSha256: Type.String({ pattern: "^[a-f0-9]{64}$" }) }),
		async execute(_id, params, _signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("confirmed fact refresh requires the long fusion profile");
			return textResult(await refreshConfirmedLongFacts({ ...params, projectDirectory: runtime.project_directory,
				readConfirmedSource: (chapter: number) => readConfirmedLongChapter(runtime.project_directory, chapter) }));
		},
	}));
	pi.registerTool(defineTool({
		name: "reconcile_long_continuity_changes", label: "合并长篇连续性事实变化",
		description: "原 Continuity 阶段先 mode=inspect 并传 chapter：程序重跑运行域及原 Story Brief resolver，实际读取本阶段规则、选中的完整人物档案和已确认需求，返回 stageInputs、currentState 原值、acceptedChapter 审稿通过正文、planningBindings 及 expectedContinuitySha256。用户指定人物档案版本用 storyBriefPath；不得凭旧会话记忆代替返回内容。再 mode=commit（默认）提交增量；未解决的下一章显式依赖不推进。mode=repair 仅按确认正文源审补历史漏项或错误，保留 cutoff 与旧值/回执，不能用早期证据覆盖较新状态。已采用正文换新版本时 inspect 返回 sourceRevision 的旧/新全文及受影响后文，先逐项源审，再在 repair 携 sourceAudit 原绑定哈希、全部已核验 factId 和保持原值的 retainedFacts 新稿证据；真实改变仍走 changes。引文存在不证明含义未变，不能自动重绑。旧台账 mode=migrate 须携旧哈希、完整源审快照及所有已确认章节来源，不猜测、清空或重写；stateJson 预览不建立事实。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), mode: Type.Optional(Type.Union([Type.Literal("inspect"), Type.Literal("commit"), Type.Literal("migrate"), Type.Literal("repair")])), chapter: Type.Optional(Type.Integer({ minimum: 1 })), storyBriefPath: Type.Optional(Type.String({ minLength: 1, description: "inspect及修订源审repair：用户指定的本项目 Story Brief 版本路径；未指定由原 resolver 选最新有效版，再回退旧无版本文件。" })), expectedContinuitySha256: Type.Optional(Type.Union([Type.String({ pattern: "^[a-f0-9]{64}$" }), Type.Null()])), stateJson: Type.Optional(Type.String({ minLength: 1, maxLength: 200000 })), migrationStateJson: Type.Optional(Type.String({ minLength: 1, maxLength: 500000 })), sourceChapters: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { uniqueItems: true, maxItems: 1000 })), sourceAudit: Type.Optional(Type.Object({
			bindingSha256: Type.String({ pattern: "^[a-f0-9]{64}$", description: "原样引用 inspect.sourceRevision.bindingSha256；绑定台账、当前全部确认稿及本阶段实际规则/人物来源。" }),
			reviewedFactIds: Type.Array(Type.String({ minLength: 1 }), { uniqueItems: true, maxItems: 10000, description: "核对旧稿、新稿和受影响后文后，列出 currentState 的全部 factId；无法确认则不提交。" }),
			retainedFacts: Type.Array(Type.Object({ factId: Type.String({ minLength: 1, maxLength: 160 }), evidenceText: Type.String({ minLength: 1, maxLength: 4000, description: "仅被换版正文支持且语义仍成立的事实：新稿连续逐字证据，包含原subject；原值、状态、ID、生效章保持。真实改变用changes，不用此项掩盖。" }) }), { maxItems: 100 }),
		})), stateReview: Type.Optional(Type.Object({ retained: Type.Array(Type.Object({ factId: Type.String({ minLength: 1, maxLength: 160 }), reason: Type.String({ minLength: 1, maxLength: 1200, description: "针对inspect.stateReviewQueue中仍成立且本章未改变的事项说明理由；不是已回收证明，不复制过期相对时间。发生变化用changes。" }) }), { maxItems: 100 }) })), changes: Type.Optional(Type.Array(Type.Object({
			factId: Type.String({ minLength: 1, maxLength: 160 }), subject: Type.String({ minLength: 1, maxLength: 300, description: "沿用现有事实主体，且必须在 source.evidenceText 中逐字出现；只有她/他等代词的引文需扩大至明确指名的连续原段，不能补写姓名。" }), operation: Type.Union(["set", "forget", "revoke", "recover", "noop"].map(value => Type.Literal(value)), { description: "新建或更新有效事实用 set；丧失原有记忆必须 forget 且 nextValue=null，不能用 set 加一段已忘记文字仍保留 active。撤销用 revoke；只有明确恢复原记忆或权限才用 recover。重新认识另立事实，不能恢复旧记忆。无变化用 noop。" }),
			previousSubject: Type.Optional(Type.String({ minLength: 1, maxLength: 300, description: "仅 mode=repair：明确记录被校正的旧主体标签；新主体必须在证据中出现，不能借此更换人物身份。" })),
			foreshadow: Type.Optional(Type.Object({ origin: Type.Literal("prose"),
				expectation: Type.String({ minLength: 1, maxLength: 1200 }), significance: Type.Union(["causal", "character", "relationship", "secret"].map(value => Type.Literal(value))),
				whyTrack: Type.String({ minLength: 1, maxLength: 1200 }), payoffCondition: Type.String({ minLength: 1, maxLength: 1200 }),
				reviewAfterChapter: Type.Integer({ minimum: 1 }), resolution: Type.Optional(Type.String({ minLength: 1, maxLength: 1200 }))
			}, { additionalProperties: false, description: "仅正文自然建立、章纲未定义的重要期待，ID=foreshadow:prose-<稳定英文id>:status。写明具体期待、影响、为何值得跟踪及何种实际变化算兑现，回看章须晚于证据章；回看不是强制回收。普通细节不登记，不推测谜底。首次planted，推进advanced，resolved须说明实际兑现。沿用expectation/payoffCondition，不另造ID绕过计划窗口。" })),
			followUp: Type.Optional(Type.Union([Type.Object({ storyTime: Type.String({ minLength: 1, maxLength: 1200 }), condition: Type.String({ minLength: 1, maxLength: 1200 }), reviewAfterChapter: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }), Type.Null()], { description: "短期权限、期限或待办的故事内时间锚和复查条件；回看章晚于证据章，不能从章纲日期补造实际时间。set时null清除已结束复查，历史仍保留。" })),
			category: Type.Optional(Type.Union(["当前人物状态", "关系状态与互动边界", "资源与重要损失", "已发生的重要事件", "信息状态", "当前未解决剧情线", "活跃伏笔", "已推进或已回收伏笔", "下一章必须承接", "待分类事实"].map(value => Type.Literal(value)))),
			previousValue: Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()], { description: "原样引用 inspect.currentState.facts[factId].value；新事实为 null，不改写原值。" }), nextValue: Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()], { description: "本章已确认正文实际新状态。forget/revoke 必须 null。承诺履行与是否记得承诺分开记录；未知和计划不得写成事实。" }), effectiveChapter: Type.Integer({ minimum: 1 }), evidenceId: Type.String({ minLength: 1, maxLength: 200 }),
			source: Type.Object({ kind: Type.Literal("confirmed-prose"), chapter: Type.Integer({ minimum: 1 }), path: Type.String({ minLength: 1 }), sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
				evidenceParagraphs: Type.Optional(Type.Object({ start: Type.Integer({ minimum: 1 }), end: Type.Integer({ minimum: 1 }) }, { additionalProperties: false, description: "优先用inspect.evidenceParagraphs的连续段号，start/end均包含。自行核对完整正文，选取同时包含subject实际称呼和事件依据的相邻段落；程序按绑定哈希提取逐字原文，不自动判断事实。与evidenceText至少填一项。" })),
				evidenceText: Type.Optional(Type.String({ minLength: 1, maxLength: 4000, description: "acceptedChapter.content 中逐字连续原文，包含 subject，保留段落换行；不得改写、拼接或把章纲当证据。路径与哈希原样引用 acceptedChapter。若同时传段号，文本必须与所选完整段落完全一致。" })) }),
		}), { maxItems: 100 })) }),
		async execute(_id, params, signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("continuity reconciliation requires the long fusion profile");
			if (params.mode === "inspect") return textResult(await inspectLongContinuityForUpdate({ projectId: params.projectId, chapter: params.chapter, storyBriefPath: params.storyBriefPath, workspaceRoot: context.cwd, signal }));
			if (params.mode === "migrate") return textResult(await migrateLongContinuityLedger({ ...params, workspaceRoot: context.cwd, signal }));
			if (params.stateJson === undefined) return textResult(await persistLongContinuityChanges({ ...params, workspaceRoot: context.cwd, signal }));
			if (params.chapter !== undefined || params.expectedContinuitySha256 !== undefined) throw new Error("continuity preview stateJson cannot be used as persisted state");
			let state: unknown;
			try { state = JSON.parse(params.stateJson); } catch { throw new Error("stateJson must be valid JSON"); }
			return textResult({ ...await reconcileLongContinuityStateFromProject({ projectDirectory: runtime.project_directory, state, changes: params.changes }), saved: false, establishesConfirmedFacts: false });
		},
	}));
	pi.registerTool(defineTool({
		name: "prepare_long_stage_learning", label: "读取本阶段长篇学习材料",
		description: "本地读取经过迁移审查的长篇发布包，按阶段和当前故事筛选最多三项观察、具体案例及必要表达片段；不调用模型、不读短篇路径。返回检索原因、注入 ID 和来源哈希，保存阶段回执。没有相关材料时明确返回 noRelevantEvidence，不补造。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), stage: Type.Union(["story-innovation", "story-director", "outline-planner", "volume-planner", "chapter-planner", "prose", "revision"].map(value => Type.Literal(value))), currentScope: Type.String({ maxLength: 10000 }), genre: Type.Optional(Type.String({ maxLength: 300 })), compatibility: Type.Optional(Type.Object({ genres: Type.Array(Type.String({ minLength: 1 })), povs: Type.Array(Type.String({ minLength: 1 })), relationships: Type.Array(Type.String({ minLength: 1 })), excludedContent: Type.Array(Type.String({ minLength: 1 })) })), expressionNeeds: Type.Optional(Type.Array(Type.String({ maxLength: 300 }), { maxItems: 6 })), artifactTarget: Type.Optional(Type.String({ maxLength: 300 })) }),
		async execute(_id, params, _signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long") throw new Error("long stage learning requires a long project");
			return textResult(await prepareLongStageLearning({ ...params, workspaceRoot: context.cwd, projectDirectory: runtime.project_directory }));
		},
	}));
	pi.registerTool(defineTool({
		name: "record_long_learning_decisions", label: "记录长篇学习采用位置",
		description: "成果保存后记录每个注入 ID 的 adopt、retain 或 not-applicable 与简短可审计原因；采用时必须指出已存在的实际成果位置，格式为项目相对路径，可选 # 后接文件中逐字存在的标题或片段；JSON 产物也可使用已存在的 RFC 6901 JSON Pointer。不要使用行号或模型内部段落编号。不保存思维链、不改正文。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), stage: Type.String({ minLength: 1 }), receiptId: Type.String({ pattern: "^[a-f0-9-]{36}$" }), decisions: Type.Array(Type.Object({ evidenceId: Type.String({ minLength: 1 }), decision: Type.Union(["adopt", "retain", "not-applicable"].map(value => Type.Literal(value))), reason: Type.String({ minLength: 1, maxLength: 500 }), artifactLocation: Type.Optional(Type.String({ maxLength: 500 })) }), { maxItems: 3 }) }),
		async execute(_id, params, _signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long") throw new Error("long learning decisions require a long project");
			return textResult(await recordLongLearningDecisions({ ...params, projectDirectory: runtime.project_directory }));
		},
	}));
	pi.registerTool(defineTool({
		name: "prepare_long_volume_chapter_batch", label: "绑定整卷章纲来源与恢复分段任务",
		description: "规划前本地重读确认的 Creation Brief、resolver 选中的 Story Brief、当前已确认卷纲/不分卷全书大纲及实际 Continuity，绑定哈希与 cutoff，按输出容量预估安排完整章节分段；不调用模型。确认规划来源须含 章节范围：start—end。恢复传 taskId，返回已保存分段；完整任务会校验原分段并恢复发布，publication.status=published 才表示正式章纲文件和清单已保存。不能重新生成已完成部分，不自动确认章纲或启动正文。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), taskId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })), volume: Type.Integer({ minimum: 1 }), chapterStart: Type.Integer({ minimum: 1 }), chapterEnd: Type.Integer({ minimum: 1 }), planPath: Type.String({ minLength: 1 }), specifiedStoryBrief: Type.Optional(Type.String({ minLength: 1 })), patchChapters: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, uniqueItems: true })), outputTokenLimit: Type.Optional(Type.Integer({ minimum: 2048 })), estimatedChapterCharacters: Type.Optional(Type.Integer({ minimum: 600, description: "每章章纲的输出字符估计，仅用于分段，不是正文目标。" })), proseTargets: Type.Optional(Type.Array(Type.Object({ chapter: Type.Integer({ minimum: 1 }), targetChars: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }), { minItems: 1, description: "用户已明确的单章正文目标；仅列本次新规划的对应章，不把全书平均数或试写长度套到所有章。用于本次场景容量设计，程序保存到侧录并在Writer调用前核对。恢复任务时省略沿用原绑定，改目标须新规划。" })) }),
		async execute(_id, params, _signal, _update, context) {
			const { batch, ...task } = await prepareLongVolumePlanningTask({ ...params, workspaceRoot: context.cwd });
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			const publication = batch ? await publishLongVolumeChapterBatch({ projectDirectory: runtime.project_directory, batch }) : null;
			return textResult({ ...task, publication });
		},
	}));
	pi.registerTool(defineTool({
		name: "save_long_volume_chapter_batch", label: "保存整卷六项章纲计划",
		description: "保存已准备整卷任务的一个完整分段。每章必须填 chapter、version、semantics（title、isStoryFinal 和六项 situation/wants/events/change/constraints/ending）及 typed planned sidecar；程序按绑定任务生成 Markdown 元数据和固定标签，不重抄 Markdown。content 仅用于既有 Markdown 合同恢复，与 semantics 互斥。所有分段到齐时先校验事件引用、伏笔时间窗及来源哈希，再保存最终分段并发布；校验失败纠正当前分段参数重试原 taskId，不重写成功分段。部分任务不能确认，发布仍等待原用户确认节点。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), taskId: Type.String({ pattern: "^[a-f0-9-]{36}$" }), chunkIndex: Type.Integer({ minimum: 1 }), chapters: Type.Array(boundChapterSchema, { minItems: 1 }), foreshadowPlan: foreshadowPlanSchema }),
		async execute(_id, params, _signal, _update, context) {
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long") throw new Error("long chapter batches require a long project");
			const saved = await saveLongPlanningChunk({ ...params, projectDirectory: runtime.project_directory, validateChapter: validateLongChapterOutline });
			if (!saved.batch) return textResult(saved);
			return textResult(await publishLongVolumeChapterBatch({ projectDirectory: runtime.project_directory, batch: saved.batch }));
		},
	}));
	pi.registerTool(defineTool({
		name: "confirm_long_volume_chapter_batch", label: "确认已展示的整卷章纲",
		description: "复用章纲用户确认节点；只有用户已在自然语言中明确接受整卷章纲后调用。校验发布清单与文件哈希，按章节绑定确认版本。不会确认正文或写连续性。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), batchId: Type.String({ pattern: "^[A-Za-z0-9._-]+$" }), manifestSha256: Type.String({ pattern: "^[a-f0-9]{64}$" }), userConfirmed: Type.Boolean() }),
		async execute(_id, params, _signal, _update, context) {
			if (!params.userConfirmed) throw new Error("explicit user chapter-plan confirmation is required");
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long") throw new Error("long chapter approval requires a long project");
			return textResult(await approveLongVolumeChapterBatch({ ...params, projectDirectory: runtime.project_directory }));
		},
	}));
	let activeScope: { projectId: string; chapter: number } | undefined;
	let checkpointRef: { projectId: string; path: string } | undefined;
	pi.on("session_switch", () => {
		activeScope = undefined;
		checkpointRef = undefined;
	});
	pi.on("context", (event, context) => {
		if (pi.getActiveTools?.().length === 0 || activeNovelSessionDomain(pi.getActiveTools?.() ?? []) === "short") {
			activeScope = undefined;
			checkpointRef = undefined;
			return;
		}
		const projected = projectResolvedLongNovelContext(event.messages, context.cwd);
		if (!projected) activeScope = undefined;
		if (projected) {
			if (activeScope?.projectId !== projected.projectId) activeScope = undefined;
			for (const message of event.messages) if (message.role === "assistant") {
				for (const block of message.content) if (block.type === "toolCall" && block.arguments.projectId === projected.projectId
					&& Number.isSafeInteger(block.arguments.chapter) && Number(block.arguments.chapter) > 0) activeScope = { projectId: projected.projectId, chapter: Number(block.arguments.chapter) };
			}
		}
		if (!projected || (projected.stats.replacedBlocks === 0 && projected.stats.ruleProjectedBlocks === 0 && projected.stats.archivedToolCalls === 0)) return;
		// Custom entries are audit metadata, not conversation messages or model input.
		pi.appendEntry("novel-long-context-v1", { projectId: projected.projectId, ...projected.stats });
		return { messages: projected.messages };
	});
	pi.on("session_before_compact", async (_event, context) => {
		if (pi.getActiveTools?.().length === 0 || activeNovelSessionDomain(pi.getActiveTools?.() ?? []) === "short") {
			activeScope = undefined;
			checkpointRef = undefined;
			return;
		}
		if (!activeScope) return;
		const saved = await captureNovelCheckpoint({ ...activeScope, workspaceRoot: context.cwd });
		pi.appendEntry("novel-long-checkpoint-v1", saved);
		if (saved.pendingRemoteAttempts.length) {
			context.ui.notify("长篇仍有已发送但结果未知的任务，检查点已保存；等待结果落盘后再压缩上下文。", "warning");
			return { cancel: true };
		}
		checkpointRef = { projectId: saved.projectId, path: saved.path };
	});
	pi.on("before_agent_start", async (event, context) => {
		if (pi.getActiveTools?.().length === 0 || activeNovelSessionDomain(pi.getActiveTools?.() ?? []) === "short") {
			activeScope = undefined;
			checkpointRef = undefined;
			return;
		}
		if (!checkpointRef) return;
		const restored = await restoreNovelCheckpoint({ ...checkpointRef, workspaceRoot: context.cwd });
		checkpointRef = undefined;
		return { systemPrompt: `${event.systemPrompt}\n\n长篇上下文交接（仅来源引用，事实仍须从磁盘重读）：${JSON.stringify(restored)}` };
	});
	pi.on("before_agent_start", (event) => activeNovelSessionDomain(pi.getActiveTools?.() ?? []) === "long" ? ({
		systemPrompt: `${event.systemPrompt}\n\nLong-fiction request context may represent an exactly repeated tool-text field as a novel-long-context-reference-v1 JSON string. Its target identifies an earlier tool result, content index and JSON Pointer (empty means raw text) containing the identical full text in this same request. Treat it as that full text; source reads still executed and current versions/hashes remain in the receipt. Do not reread solely because a field is referenced. Different text, earlier drafts and all unique rules are retained. This is transport deduplication, not a literary summary or permission to skip stage input loads.`,
	}) : undefined);
	pi.on("before_agent_start", async (event) => activeNovelSessionDomain(pi.getActiveTools?.() ?? []) === "long" ? ({
		systemPrompt: `${event.systemPrompt}\n\nBound long-fiction sessions have no general shell. Execute the existing Story Brief resolver and Story/Outline/Volume sampling scripts through run_novel_workflow_helper. Use helper=resolve_story_brief, story_innovation, outline_innovation, or volume_innovation and pass the original CLI flag names without -- as parameters. The tool executes the original fixed script; preserve the active Skill's ordering and compatibility rules. After resolve_story_brief, actually read selected.path. Missing shell is not a reason to skip a required helper or invent its result.`,
	}) : undefined);
	pi.on("before_agent_start", async (event) => {
		const domain = activeNovelSessionDomain(pi.getActiveTools?.() ?? []);
		const shortPolicy = domain === "short" ? "Treat persisted_checkpoint artifact paths as the authoritative disk inventory: read the exact listed path required by the current stage and never guess filenames or scan for alternative locations. The checkpoint contains paths and fingerprints only, never artifact prose. Follow the active Skill's retrieval, evidence, save, complete independent Editor/ANTI-AI review, necessary local revision, adoption and export sequence." : "";
		return { systemPrompt: `${event.systemPrompt}\n\n## Novel Runtime Domain Router\n\nBefore any novel creation, planning, prose, review, or novel-knowledge retrieval, call resolve_novel_runtime with the enforced project_id. ${shortPolicy} For requestedResourceIds, copy the canonical IDs including their type prefix from resource_ids. Every requested resource is a commitment: read every path returned in requested_resources before doing that stage's work; requesting a Skill and then skipping its SKILL.md is forbidden. Use only resources whose registered domain is in allowed_domains. story_mode=long permits shared+long and forbids short. story_mode=short permits shared+short and forbids long. Treat the registered resource paths and tool parameter schemas as authoritative. A single save is an intermediate step inside the authorized phase or batch, never a new user-response gate. Continue its remaining authorized work, then present the complete stage result at the retained confirmation boundary. An authorized reviewed prose batch is delivered as original prose or a directly openable manuscript, with remaining advice, and ends without another acceptance dialog or automatic polishing. Do not substitute internal summaries for prose. If saving fails, report that failure explicitly and recover the saved result without regenerating successful text; never claim creation succeeded. Do not run broad repository searches or inspect extension source code to rediscover a registered resource, artifact schema, or tool contract. If a tool call is rejected, correct the call from its schema and the active domain Skill; do not scan the repository for implementation details. If runtime_ready=false, stop at the architecture boundary; do not substitute resources from the other domain or invent a missing workflow.` };
	});

	pi.registerTool(resolveNovelRuntimeTool);
	pi.registerTool(runNovelWorkflowHelperTool);
	pi.registerTool(defineTool({
		name: "checkpoint_novel_context", label: "保存长篇上下文检查点",
		description: "重新读取本章授权来源、当前稿件/审稿哈希、未确认事项与成本；保存小型引用检查点，不生成故事摘要，不调用模型，不自动确认。切换会话前使用。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), pendingDecisions: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 20 })) }),
		async execute(_id, params, _signal, _update, context) { return textResult(await captureNovelCheckpoint({ ...params, workspaceRoot: context.cwd })); },
	}));
	pi.registerTool(defineTool({
		name: "restore_novel_context", label: "恢复长篇上下文检查点",
		description: "按原项目重新解析运行域并验证检查点、事实和稿件哈希。结果未知的远端任务阻止自动续写；不会确认稿件。恢复后按原阶段重新读取实际文件。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), path: Type.String({ minLength: 1 }) }),
		async execute(_id, params, _signal, _update, context) { return textResult(await restoreNovelCheckpoint({ ...params, workspaceRoot: context.cwd })); },
	}));
}
