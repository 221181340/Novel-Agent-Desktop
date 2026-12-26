import {
	ALLOWED_CROSS_SKILL_DEPENDENCIES,
	AUXILIARY_CATEGORY_TAGS,
	BRANCH_CATEGORY_TAGS,
	CATEGORY_TAGS,
	EMOTIONAL_RETRIEVAL_DIMENSIONS,
	HOOK_EFFECTIVENESS,
	HOOK_POSITIONS,
	KNOWLEDGE_DOMAINS,
	MECHANISM_CASE_KINDS,
	PRIMARY_CATEGORY_TAGS,
	PUBLISH_DECISIONS,
	STORY_TAGS,
	WRITING_SKILLS,
} from "./constants.mjs";

const text = "<required:string>";
const list = ["<required:item>"];
const yesNo = "yes/no/not_applicable";

function artifact(purpose, schema, fieldRequirements, checks = []) {
	return Object.freeze({ purpose, schema, field_requirements: Object.freeze(fieldRequirements), checks: Object.freeze(checks) });
}

export const GLOBAL_REQUIREMENTS = Object.freeze([
	"每本小说完整顺序读取全部有效章节，并建立全书连续语义状态。",
	"连续语义学习必须在同一次原文读取中为每章生成轻量索引；普通章节不得进行第二轮完整 Deep 分析。",
	"全文语义完成后，以 semantic_units 和轻量章节索引在同一阶段完成自然故事阶段、主线因果、人物弧、关系弧、读者情绪、阶段兑现和关键章节仲裁。",
	"故事与仲裁完成后必须依据已验证的全书结构写入一个宽口径主分类、零个或多个辅助分支/关系模式以及细粒度标签；豪门、校园、职场、悬疑等现代言情分支不得冒充主分类。三个字段缺失的作品不得完成、不得参与跨书编译。",
	"关键章预算按原对数公式限制为 8 至 48 章，前三章不占预算，最多额外溢出 8 章；不得降低精拆规模。",
	"前三章之外最终入选的关键章节必须重新读取完整原文并逐场景精拆；未入选候选进入可追溯的延迟精拆池。",
	"故事阶段按目标、对手、关系定义、身份资源、核心认知、问题结算或故事发动机变化自然划界，不强制固定幕式或重复窗口总结。",
	"前三章在轻量索引完成后重新读取完整原文，原有逐章、逐场景、正文微观、编辑、三章组合、机制证据、失败和修订学习不得压缩。",
	"前三章专项机制和观察必须汇入单书知识真源；专项不发布判断必须保存为独立可审计产物。",
	"作品整体高质量不代表所有维度优秀；每个知识维度独立判断正向、失败、挑战和边界价值。",
	"一本书的知识层只生成 mechanism_evidence.jsonl、single_book_observations.jsonl 和 knowledge_gaps.jsonl，不发布跨书规则。",
	"单书观察只覆盖本书有真实高价值证据的知识域，不强制覆盖17个知识域。",
	"知识缺口只允许在五书跨书编译确实缺少必要证据，或写作 Skill 实际检索发现不足时记录。",
	"归一化后的同一 primary_category 每累计五本已完成高质量作品后，使用从第一本到当前里程碑的全部证据编译一次跨书规则；历史积压里程碑同样进入幂等队列。",
	"五本规则必须由证据分布确定适用范围：证据共同落在同一辅助分支时规则必须保留该分支标签，只有真正跨分支的证据才能发布为主分类规则。",
	"不可变规则版本、当前规则视图、规则证据和规则历史分开；Markdown 只能由正式 JSONL 自动生成。",
	"同一内容只保留一个真实来源；正式规则不复制进 Skill，每个真实写作 Skill 默认只读取本地生成的独立索引。",
	"每次模型调用必须使用显式任务路由传入 provider、model、thinking、ordinary-thinking 和 critical-thinking；不得依赖当前对话模型或全局隐式默认值。",
	"每次模型调用前必须校验完整 Prompt 的上下文预算；超限时只能退回已有确定性压缩视图或停止，不得截断学习深度、删除字段或补写事实。",
	"跨 Skill 读取仅限明确依赖，必须记录 requesting_skill、source_skill_or_domain、reason、selected_rule_version_ids、selected_case_ids。",
	"连续性知识记录当前创作小说状态，不与训练语料规则混成一类。",
	"字段数量、文件体积、剧情复述长度和统计频率都不能代表学习深度。",
]);

export const FORBIDDEN_FORMAL_KNOWLEDGE = Object.freeze([
	"剧情摘要",
	"人物名单",
	"作品评价口号",
	"只根据一次案例形成的通用规律",
	"只根据关键词相似形成的规则",
	"无法对应具体 Skill 的知识",
	"无法追溯到章节和场景的知识",
	"大段原文",
	"原作专属台词",
	"原作专属人物模板",
	"原作完整事件链",
	"只有统计频率没有机制解释的结论",
	"项目工程约束冒充语料结论",
	"项目主动标准冒充语料结论",
]);

export const RETRIEVAL_SELECTION_REQUIREMENTS = Object.freeze([
	"目标 Skill",
	"当前任务",
	"故事阶段",
	"关系阶段",
	"场景任务",
	"写作问题",
	"成立条件",
	"目标读者效果",
	"强情绪章节的情绪债、私人触点、牺牲背叛反差、关系伤口、羞辱/后悔兑现、狗血升级、内外落差、情绪载体和情绪选择匹配程度",
	"主分类、辅助分类与标签的匹配程度",
	"正式规则、单书观察、成功案例与失败边界的互补性",
	"来源作品多样性",
]);

export const AGGREGATION_REQUIREMENTS = Object.freeze([
	"共同创作问题",
	"共同成立条件",
	"共同机制链",
	"共同状态变化",
	"共同读者效果",
	"不同实现变体",
	"正向证据",
	"挑战证据",
	"失败证据",
	"边界案例",
	"常见误用",
	"题材差异",
	"主分类与辅助分支的证据分布",
	"规则适用范围不得超出全部支持证据共同覆盖的范围",
	"故事阶段差异",
	"人物资源差异",
	"不得简单多数投票",
	"不得因为高频认定优质",
	"规则更新关系只允许 support、extend、challenge、split、merge、deprecate、new",
]);

export const KNOWLEDGE_REQUIREMENTS = Object.freeze({
	story_architecture: [
		"作品核心创意", "核心读者承诺", "读者进入作品时期待获得什么", "最稳定的故事发动机", "主角长期外部目标", "主角长期内在需求", "主角错误信念", "主角最大恐惧", "主角能力和资源", "主角长期人物弧", "核心关系初始矛盾", "核心关系长期变化链", "主要对手结构、目标和资源", "主要矛盾为什么持续", "主线事件因果链", "重要支线结构功能", "重大反转链", "伏笔总链", "全书情绪曲线", "中点", "最低谷", "高潮", "结局兑现", "开篇承诺是否在结局回应", "主要结构缺陷", "发动机必须说明持续矛盾、不能退出、每轮新选择和上一轮如何启动下一轮",
	],
	character: [
		"外部目标", "内在需求", "错误信念", "核心恐惧", "身份和资源", "能力与弱点", "惯用行动策略", "压力下策略变化", "最难选择", "行动代价", "主动性", "主体性", "不可妥协底线", "被迫改变原因", "关键转折", "成长行动证明", "前中后状态", "人物弧完整性", "人物弧失败位置", "与其他人物的功能差异", "成长必须记录新增能力、承担责任、放弃旧策略和建立新边界",
	],
	relationship: [
		"关系初始状态", "资源和权力差", "双方最初欲望", "吸引和排斥来源", "秘密和误读", "信任变化", "公开身份变化", "共同生活规则变化", "责任变化", "照料反向贡献", "高资源角色保留另一方自主性", "亲密互动新增关系事实", "冲突改变关系", "道歉现实代价", "修复新规则", "同意和边界", "拒绝权和二次选择", "确认后新问题", "感情线与事业家庭身份线互相触发", "关系阶段转场", "结局关系定义", "日常亲密递进为关系事实", "确认后转共同责任", "危机迫使公开站队", "误会建立双方可信证据链", "高代价信息差后保留二次选择", "照料交换主体性和反向贡献", "资源帮助保留自主性", "创伤揭露转持续行动",
	],
	stage_volume: [
		"阶段开始状态", "阶段目标", "阶段核心问题", "主要事件链", "对手升级", "冲突升级", "人物资源变化", "人物身份变化", "关系状态变化", "信息释放变化", "伏笔操作", "情绪曲线", "情绪高点", "情绪低点", "缓冲章节", "重复情绪风险", "关键选择", "关键转折", "阶段兑现", "阶段代价", "未结算问题", "下一阶段问题", "故事发动机是否改变", "没有多书卷结构证据时记录卷级知识缺口",
	],
	chapter: [
		"章节功能", "章节目标", "开篇承接上一章", "第一屏问题", "场景顺序", "人物行动链", "阻碍和反击", "冲突升级", "暂时胜负", "现实损失", "信息释放", "信息隐藏", "关系变化", "资源变化", "风险变化", "情绪积累和释放", "局部反转", "伏笔操作", "最后一次状态变化", "钩子位置", "钩子针对的题材承诺", "钩子核心刺激", "钩子前置条件", "钩子反常点", "钩子与人物人设适配", "钩子后的行动升级", "钩子开放问题", "钩子兑现方式和下一轮期待", "钩子失效原因", "钩子推动下一章原因", "静态场景", "重复章节功能", "删除损失", "推动下一章", "有效行动链为目标→阻碍→行动→反击→选择→结果→隐藏代价→下一事件", "好钩子由题材期待＋反常事件＋符合人设的人物反应＋新的未完成问题组成，不等于一句炸裂台词",
	],
	scene: [
		"场景任务", "进入状态", "人物目标", "目标冲突原因", "冲突来源", "第一行动", "对手阻止", "冲突升级", "身份资源关系信息优势", "关键选择", "暂时结果", "现实代价", "信息增量", "关系变化", "情绪变化", "资源变化", "退出状态", "推动下一场景", "场景钩子的题材承诺、反常刺激、人物反应、行动升级和开放问题", "删除损失", "重复功能", "区分很多表面动作与真正改变局面",
	],
	conflict: [
		"冲突双方目标", "目标不能同时成立原因", "先行动者", "对手反击", "资源身份差", "升级", "攻击性语言功能", "暂时胜者", "现实损失承担者", "关系信息身份资源变化", "启动下一事件", "是否依赖降智", "是否只有吵架无后果", "是否符合身份和关系阶段", "允许符合人物身份且有功能后果的辱骂、嘲讽、阴阳怪气、冤枉、公开羞辱、驱赶、能力/身份质疑、关系施压、资源威胁、反问、谐音骂人和口语攻击",
	],
	information_gap: [
		"秘密真实内容", "正确知情者", "未知者", "错误版本持有者", "读者知情量", "首次出现", "遮蔽方式", "误会双方真实证据", "错误判断原因", "未立即确认原因", "现实损失", "揭露方式", "旧行为重释", "受损信任处理", "新信息边界", "高代价欺瞒后的拒绝和二次选择", "长期不问不说不能作为优秀机制",
	],
	reversal: [
		"反转前读者认知", "反转前人物认知", "真实铺垫", "合理误导", "触发证据行动或结果", "新认知", "行动改变", "现实后果", "后续剧情改写", "公平性", "终章集中解释风险", "事后补设", "是否只揭密不改变局势",
	],
	foreshadowing: [
		"稳定 ID", "首次埋设章节", "表面功能", "真实指向", "载体", "隐藏方式", "当时读者知识", "当时人物知识", "强化", "遮蔽", "误导", "部分揭示", "完整回收", "回收方式", "回收后剧情作用", "埋设回收间隔", "完整回收", "提醒过度", "死伏笔", "事后补设", "前文支持", "操作只用埋设、强化、遮蔽、误导、部分揭示、完整回收、延期、废弃", "后文解释旧细节必须更新同一 ID",
	],
	emotion: [
		"站在读者视角感受", "触发事件", "人物最初反应", "积累过程", "具体载体", "临界点", "爆发或释放", "释放余波", "余波推动下一行动", "读者预期感受", "高强度重复", "缓冲需求", "剧情功能", "核心情绪债", "核心情绪伤口", "私人意义", "过去付出、承诺、亏欠、牺牲、羞辱、欲望、依赖、恐惧或遗憾", "过去与现在的反差", "内外情绪落差", "情绪导致的选择和现实代价", "情绪债兑现位置", "狗血升级是否建立在高价值付出、背叛剥夺、现实损失、关系撕裂和最终结算上", "旧梗至少一个改变阅读体验的差异化变量", "载体包括现实损失、公开站队、称呼、沉默、物品、职位、身份、拒绝、接受、离开、回头、身体反应、习惯变化、主动承担和关系规则", "只有情绪形容而无私人意义、行动变化或事件载体进入失败或修订案例",
	],
	prose_expression: [
		"简单词承载复杂剧情", "单句核心信息数", "长短句配合", "移动端段落", "动作替代背景说明", "动作替代心理解释", "复杂规则分散进入事件", "心理描写有效位置", "对话争夺目标", "对话控制信息", "打断", "回避", "拒绝", "讽刺", "情绪泄露", "动作称呼物品承载情绪", "转场", "段尾功能", "章节开头落笔", "章节结尾落笔", "轻喜来自人物反差和行动错位", "避免 AI 完整总结", "生活质感和不整齐反应", "五年级学生能理解主要剧情", "一句尽量一个核心信息", "复杂信息优先行动和结果", "重点写改变局面的行动", "避免先解释规则再行动", "避免长篇完整心理总结", "避免动作后重复解释心理", "避免人物同声", "避免场景结束集中总结主题",
	],
	character_voice: [
		"常用句长", "词汇难度", "口语化", "表达直接度", "称呼习惯", "先结论还是过程", "命令方式", "反问方式", "质疑方式", "拒绝方式", "回避方式", "讽刺方式", "攻击方式", "情绪泄露", "沉默方式", "受压变化", "公开和私下差异", "工作和亲密差异", "关系前中后变化", "配套动作", "不可能表达", "与其他人物差异", "多个章节证据", "只学习制造差异，不复制新人物口吻",
	],
	human_texture: [
		"非工具性生活习惯", "辨识度小动作", "不体面不完美反应", "生活环境痕迹", "熟人陌生人差异", "紧张身体习惯", "安全环境松弛", "尴尬停顿口误回避", "物品使用", "琐事处理", "声音与生活行为一致",
	],
	pacing: [
		"章节功能分布", "行动关系信息缓冲排列", "高强度冲突缓冲", "情绪高点分布", "关系推进连续重复", "同一冲突重复", "兑现延迟", "伏笔回收间隔", "章节场景数量", "实时场景与概述比例", "信息释放频率", "中段更换问题", "关系确认后防失速", "高潮前压缩支线", "结局多线结算", "统计只能辅助，频率不能直接发布规则",
	],
	failure_revision: [
		"开篇慢热", "卖点出现太晚", "主角目标不清", "主角长期被动", "场景静止", "只有聊天无状态变化", "说明过多", "动作后重复解释", "冲突无目标", "冲突无升级", "辱骂无后果", "人物只挨骂不行动", "关系互动重复", "告白后失速", "误会依赖不问不说", "人物降智", "反转无铺垫", "反转依赖终章说明", "情绪直接说明", "external_emotion_only", "缺少私人意义、前置情绪债、具体情绪载体、前后反差、选择或现实代价", "无原因出轨、反派突然变蠢、连续辱骂、凭空加坏人、不断加马甲、无前置付出的惨、无现实代价的背叛和强行巧合不得冒充狗血机制", "高强度情绪重复", "人物声音同质", "伏笔过亮", "伏笔遗忘", "死伏笔", "机械章末", "钩子只是普通日常、背景介绍、常规离婚或普通争吵", "钩子只有炸裂台词而无前置条件、人物适配、行动升级或开放问题", "钩子只告诉读者出事而未让读者亲眼看到", "钩子脱离题材承诺或人物人设", "钩子兑现后没有产生下一轮期待", "连续性错误", "关系边界倒退", "高资源人物包办", "被帮助者失去主体性", "AI 式总结", "失败案例记录症状、无效原因、读者影响、问题层级、不改核心剧情的修复和目标修订 Skill",
	],
	continuity: [
		"人物当前目标", "人物当前策略", "人物错误信念", "人物能力", "人物资源", "人物身份", "人物公开地位", "伤病", "物品", "承诺", "关系状态", "契约和期限", "秘密内容", "秘密持有者", "错误信息持有者", "时间线", "地点", "世界规则", "事业规则", "家庭规则", "未解决问题", "伏笔状态", "不可逆事件",
	],
});

export const ARTIFACT_SPECS = Object.freeze({
	semantic_unit: artifact(
		"确认连续语义单元的真实事件、人物状态、关系、信息、资源、身份话语权、风险和连续性；不发布规则。",
		{ semantic_unit_id: text, chapter_range: text, event_causal_chain: list, character_states: [{ character: text, external_goal: text, inner_need: text, obstacle: text, false_belief: text, strategy: text, key_choice: text, choice_cost: text, before_state: text, triggering_behavior: text, after_state: text }], relationship_events: [{ characters: list, before: text, event: text, after: text, new_fact_or_constraint: text }], information_changes: [{ information_id: text, truth: text, new_information: text, hidden_information: text, misread_information: text, correct_holders: list, wrong_version_holders: list, reader_knowledge: text }], resource_changes: list, identity_power_changes: list, risk_changes: list, structural_function: text, candidate_turns: list, open_questions: list, uncertainties: list, evidence_chapters: list },
		{},
		KNOWLEDGE_REQUIREMENTS.continuity,
	),
	rolling_state: artifact(
		"保存语义批次结束时的连续事实状态，供下一批核对；与本批语义分析并列返回。",
		{ characters: list, relationships: list, information_holders: list, resources: list, identities: list, injuries: list, objects: list, risks: list, promises: list, contracts_and_deadlines: list, timeline: list, locations: list, world_rules: list, foreshadowing_states: list, unresolved_questions: list, irreversible_events: list },
		{},
		KNOWLEDGE_REQUIREMENTS.continuity,
	),
	chapter_index: artifact(
		"在连续语义阅读中同步生成的轻量章节索引，只承担全书阶段分析、关键章仲裁和顺序检索，不替代关键章精拆。",
		{ chapter_id: text, chapter_index: 1, chapter_title: text, chapter_function: text, main_goal: text, key_choice: text, direct_result: text, actual_cost: text, state_change: text, reader_emotion: text, reader_payoff: text, new_information: list, remaining_question: list, next_read_driver: text, focus_tags: [{ knowledge_domain: text, case_kind: text, mechanism_hint: text, evidence_strength: 1 }] },
		{
			"focus_tags[].knowledge_domain": `只能使用：${KNOWLEDGE_DOMAINS.join("、")}`,
			"focus_tags[].case_kind": `只能使用：${MECHANISM_CASE_KINDS.join("、")}`,
		},
		["每章恰好一条", "字段只保留事实增量", "不得扩写场景链或复述正文"],
	),
	chapter_card: artifact(
		"为每个有效章节建立因果、选择、代价、状态变化和下一章驱动力，不逐动作复述。",
		{ chapter_id: text, chapter_index: 1, chapter_title: text, previous_result_cause: text, chapter_function: text, focal_character: text, current_goal: text, trigger_event: text, first_screen_problem: text, scene_order: [{ scene_id: text, task: text, entry_state: text, compressed_action_chain: text, exit_state: text, next_scene_driver: text }], obstacle: text, strategy: text, opponent_counteraction: text, conflict_escalation: list, key_choice: text, temporary_winner: text, real_loss: text, direct_result: text, hidden_cost: text, state_transition: { before: text, trigger_action: text, after: text }, goal_change: text, relationship_change: text, information_release: list, information_hidden: list, information_change: text, resource_change: text, identity_status_change: text, risk_change: text, emotion_process: { trigger: text, initial_response: text, accumulation: text, carrier: text, critical_point: text, release: text, residue: text, next_action: text, reader_effect: text, plot_function: text }, local_reversal: { prior_reader_belief: text, prior_character_belief: text, setup: text, misdirection: text, trigger_evidence_or_action: text, new_understanding: text, action_change: text, real_consequence: text, fair: yesNo }, foreshadowing_operations: [{ foreshadowing_id: text, operation: text, effect: text }], last_state_change: text, chapter_hook: { type: text, content: text, why_drives_next_chapter: text }, unresolved_questions: list, next_chapter_driver: text, compressed_scene_chain: list, static_scene_risk: text, repeated_function_risk: text, deletion_loss: text, mechanism_case_decisions: [{ knowledge_domain: text, publish_case: true, case_kind: text, reason: text }] },
		{
			"mechanism_case_decisions[].knowledge_domain": `只能使用：${KNOWLEDGE_DOMAINS.join("、")}；success、failure、challenge、boundary、revision 是 case_kind，绝对不能放入 knowledge_domain`,
			"mechanism_case_decisions[].case_kind": `无论 publish_case 为 true 或 false，都只能使用：${MECHANISM_CASE_KINDS.join("、")}；false 时填写被评估机制最接近的类型，不得填写 none、not_selected、do_not_publish 或中文值`,
			"mechanism_case_decisions[].publish_case": "true 表示进入全书候选仲裁；false 表示已评估但证据不足，不改变 case_kind 的枚举范围",
		},
		KNOWLEDGE_REQUIREMENTS.chapter,
	),
	story_arc_card: artifact(
		"按自然边界学习阶段目标、事件升级、关系信息情绪变化、结算代价和下一阶段发动。",
		{ arc_id: text, chapter_range: text, boundary_reason: text, start_state: text, stage_goal: text, core_question: text, event_chain: list, opponent_escalation: list, conflict_escalation: list, resource_changes: list, identity_changes: list, relationship_changes: list, information_release_changes: list, foreshadowing_operations: list, emotional_curve: list, emotional_highs: list, emotional_lows: list, buffer_chapters: list, repeated_emotion_risk: text, key_choice: text, key_turn: text, payoff: text, cost: text, unsettled_questions: list, next_stage_question: text, story_engine_change: text, end_state: text, volume_evidence: { status: text, evidence: text, knowledge_gap_reason: text } },
		{},
		KNOWLEDGE_REQUIREMENTS.stage_volume,
	),
	story_focus_analysis: artifact(
		"在一个阶段中汇总全书自然阶段、主线因果、人物弧、关系弧、读者情绪、阶段兑现和关键章候选。",
		{ main_causal_chain: list, character_arcs: [{ character: text, start_state: text, goal_change_chain: list, key_choices_and_costs: list, end_state: text, evidence_chapters: list }], relationship_arcs: [{ characters: list, start_state: text, change_chain: list, key_choices_and_costs: list, end_state: text, evidence_chapters: list }], reader_emotion_curve: [{ chapter_range: text, dominant_emotion: text, event_carrier: text, payoff_or_pressure: text }], core_emotional_debt: text, core_emotional_wound: text, maximum_before_after_contrast: text, dogblood_escalation_chain: list, core_emotional_carriers: list, common_tropes: list, trope_differentiation_variable: text, freshness_risk: text, stage_payoffs: [{ chapter_range: text, promised_payoff: text, delivered_payoff: text, remaining_debt: text }], focus_candidate_chapter_ids: list, focus_candidate_reasons: {} },
		{},
		["候选数量不得低于本地计算的基础预算", "候选必须排除前三章", "阶段、人物、关系、情绪和兑现结论必须有章节证据", "情绪发动机必须说明真实付出、未偿还之物、最痛伤口、前后反差、具体载体和兑现链", "常见套路必须指出至少一个角色关系、利益结构、反转方式、代价、选择或情绪矛盾的差异化变量；没有时 freshness_risk 标记题材新鲜度风险"],
	),
	mechanism_evidence: artifact(
		"保存可迁移的成功、失败、边界或修订机制；纯剧情摘要不得进入。",
		{
			case_id: text, book_id: text, chapter_id: text, scene_id: text, evidence_scope: text, chapter_ids: list, scene_ids: list, anchor_scene_id: text, case_kind: text, knowledge_domain: text, primary_skill: text, secondary_skills: list, target_skills: list, applicable_tasks: list, category_tags: list, story_stage: list, relationship_stage: list, scene_types: list, writing_problem: text, conditions: list, trigger: text, mechanism_chain: list,
			hook_mechanism_applicable: false, hook_positions: [], hook_effectiveness: "not_applicable", hook_genre_promise: "not_applicable", hook_core_stimuli: [], hook_prerequisites: [], hook_abnormality: "not_applicable", hook_character_fit: "not_applicable", hook_action_escalation: "not_applicable", hook_open_question: "not_applicable", hook_payoff_method: "not_applicable", hook_failure_reason: "not_applicable",
			emotion_mechanism_applicable: false, emotion_trigger: "not_applicable", personal_meaning: "not_applicable", emotional_debt: "not_applicable", contrast: "not_applicable", internal_hit: "not_applicable", visible_reaction: "not_applicable", choice_after_hit: "not_applicable", cost: "not_applicable", reader_payoff: "not_applicable", payoff_position: "not_applicable", emotional_dimensions: [], dogblood_assessment: { applicable: false, valid_chain: [], why_emotionally_valid: "not_applicable", intelligence_preservation: "not_applicable", invalid_shortcuts: [], settled_debt: "not_applicable" },
			character_choice: text, actual_cost: text, state_change: text, reader_effect: text, success_signals: list, failure_boundary: text, common_misuse: list, variable_slots: list, adaptable_part: list, non_reusable_part: list, validation_questions: list, anti_copy: list, evidence_locations: list, source_status: text, reliability: 0.8, dimension_quality: text,
		},
		{
			emotional_dimensions: `只能使用：${EMOTIONAL_RETRIEVAL_DIMENSIONS.join("、")}；非强情绪案例可为空数组`,
			hook_positions: `只能使用：${HOOK_POSITIONS.join("、")}；非钩子案例必须为空数组`,
			hook_effectiveness: `只能使用：${HOOK_EFFECTIVENESS.join("、")}`,
		},
		["明确写作问题", "明确成立条件", "完整机制链", "人物选择和现实代价", "具体状态变化", "读者效果", "成功信号", "失效边界", "可替换变量", "反抄袭", "具体 Skill 与任务路由", "实际验收问题", "钩子相关案例必须填写位置、题材承诺、核心刺激、前置条件、反常点、人物适配、行动升级、开放问题、兑现方式和失效原因；普通案例将 hook_mechanism_applicable 设为 false，钩子文本统一写 not_applicable，数组置空", "好钩子必须形成题材期待＋反常事件＋符合人设的人物反应＋新的未完成问题；不得把一句炸裂台词或普通出事当成完整钩子", "强情绪、背叛、复仇、追妻、关系决裂、爽点或虐点案例必须填写情绪机制链；普通案例将 emotion_mechanism_applicable 设为 false，其情绪文本字段统一写 not_applicable", "有效狗血必须来自高价值付出、极端背叛或剥夺、前后反差、现实损失、关系撕裂、读者期待和最终结算；不得把降智、连续辱骂、无代价背叛或强行巧合当作有效机制", "证据范围只能使用 single_scene、multi_scene、chapter、cross_chapter", "多场景机制必须列出所有 scene_ids，并用一个真实 anchor_scene_id 作为 scene_id", "scene_id 只是来源锚点，不限制新小说必须出现同类场景"],
	),
	focus_chapter_card: artifact(
		"前三章之外关键章节的二次精拆总卡；说明为何值得精拆以及轻量索引无法承载的机制细节。",
		{ chapter_id: text, selection_reasons: list, candidate_domains: list, expected_learning_value: text, chapter_function: text, before_state: text, trigger: text, focal_goal: text, opponent_goal: text, conflict_incompatibility: text, action_counteraction_chain: list, key_choice: text, actual_cost: text, direct_result: text, hidden_cost: text, after_state: text, reader_effect: text, hook_mechanisms: [{ position: "chapter_end", genre_promise: text, core_stimuli: list, prerequisites: list, abnormality: text, character_fit: text, action_escalation: text, open_question: text, payoff_method: text, effectiveness: "effective", failure_reason: text }], primary_private_emotional_trigger: text, why_event_personally_painful: text, past_emotional_account: text, visible_reaction: text, internal_hit: text, emotion_driven_change: text, strongest_before_after_contrast: text, external_emotion_only: false, failure_or_boundary_risks: list, deletion_loss: text, lightweight_index_insufficiency: text, evidence_locations: list, source_status: text },
		{
			"hook_mechanisms[].position": `只能使用：${HOOK_POSITIONS.join("、")}`,
			"hook_mechanisms[].effectiveness": "只能使用 effective、ineffective、mixed",
		},
		[...KNOWLEDGE_REQUIREMENTS.chapter, ...KNOWLEDGE_REQUIREMENTS.conflict, ...KNOWLEDGE_REQUIREMENTS.emotion, "每张重点章节卡至少分析一个真实钩子或明显失效的钩子机会；不得为了凑数虚构钩子", "钩子必须说明题材承诺、反常事件、人物适配反应和新的未完成问题；一句炸裂台词不能单独算钩子", "兑现方式只写原文可证实的兑现；输入未覆盖兑现位置时必须说明证据边界和待验证条件", "不要为了填写私人情绪字段增加大段心理解释；学习事件如何击中人物并改变选择", "若只有哭、怒、冷笑、发抖或脸色变化而没有私人意义和选择变化，external_emotion_only 必须为 true"],
	),
	focus_scene_card: artifact(
		"关键章节逐场景精拆；只记录真正改变局面的行动、反击、选择、代价和状态变化。",
		{ chapter_id: text, scene_id: text, scene_order: 1, selection_reason: text, scene_task: text, entry_state: text, characters: [{ character: text, goal: text }], why_goals_conflict: text, conflict_source: text, first_action: text, opponent_block: text, conflict_escalation: list, advantage_used: { identity: text, resource: text, relationship: text, information: text }, key_choice: text, temporary_result: text, actual_cost: text, information_gain: text, information_hidden: text, relationship_change: text, emotion_change: text, personal_meaning: text, emotional_debt: text, inner_outer_gap: text, emotion_driven_choice: text, resource_change: text, exit_state: text, next_scene_driver: text, hook_analysis: { applicable: false, position: "not_applicable", genre_promise: "not_applicable", core_stimuli: [], prerequisites: [], abnormality: "not_applicable", character_fit: "not_applicable", action_escalation: "not_applicable", open_question: "not_applicable", payoff_method: "not_applicable", effectiveness: "not_applicable", failure_reason: "not_applicable" }, deletion_loss: text, repeated_function: text, state_change_proof: text, mechanism_candidate_domains: list, failure_or_revision_findings: list, evidence_locations: list },
		{
			"hook_analysis.position": `适用时只能使用：${HOOK_POSITIONS.join("、")}；不适用时写 not_applicable`,
			"hook_analysis.effectiveness": `只能使用：${HOOK_EFFECTIVENESS.join("、")}`,
		},
		[...KNOWLEDGE_REQUIREMENTS.scene, ...KNOWLEDGE_REQUIREMENTS.conflict, ...KNOWLEDGE_REQUIREMENTS.emotion, "场景存在钩子或钩子失败机会时，必须分析题材承诺、反常刺激、人物适配、行动升级、开放问题和兑现；普通场景据实标记不适用", "只有外部情绪、没有私人意义且不影响行动时，不得认定为高价值情绪场景"],
	),
	focus_selection_manifest: artifact("按有效字数对数预算、自然阶段覆盖、证据完整度和机制去重形成的关键章节组合；前三章不计入普通精拆预算。", { selection_version: text, book_id: text, source_sha256: text, effective_character_count: 1, effective_chapter_count: 1, budget_formula: text, base_budget: 1, overflow_limit: 1, candidate_count: 1, selected_count: 1, selected_chapter_ids: list, coverage: { story_stages: list, knowledge_domains: list, case_kinds: list }, decisions: [{}], created_at: text }, {}, ["预算随有效字数对数增长，不按章节百分比线性增长", "同一机制重复章节只保留证据最强的组合", "阶段、知识域、成功、失败、挑战、边界和修订价值需要组合覆盖"]),
	deferred_focus_candidate: artifact("保留未进入本轮精拆的章节候选、未入选原因和以后可定向提升的条件。", { candidate_id: text, chapter_id: text, chapter_index: 1, chapter_title: text, knowledge_domains: list, case_kinds: list, mechanism_summary: text, story_stage: text, structural_roles: list, evidence_score: 1, selection_status: text, selection_reasons: list, deferred_reason: text, duplicate_of: text, promotion_conditions: list, evidence_locations: list }, {}, ["未精拆不等于删除", "单书观察、五书规则或写作 Skill 出现明确知识缺口时允许从延迟池提升"]),
	opening_chapter_card: artifact(
		"前三章逐章专项卡；按 chapter_number 应用第一章、第二章或第三章全部专项检查。",
		{ chapter_id: text, chapter_number: 1, title_synopsis_expectation: text, expectation_payoff: text, first_sentence: { text_function: text, character_or_state: text, abnormality_or_conflict: text, emotion: text, effectiveness: text }, first_paragraph_function: text, first_screen_event: text, first_500_information: list, first_1000_information: list, protagonist_entry: { method: text, identity: text, predicament: text, urgent_goal: text, weakness: text, distinctiveness: text, first_effective_action: text, agency: text }, core_character_entries: list, genre_promise_first_position: text, core_relationship_first_position: text, first_abnormality: text, first_obstacle: text, first_conflict: text, first_emotion_stimulus: text, first_small_payoff: text, first_suspense: text, background_insertion: text, concentrated_exposition: text, names_and_references_clear: text, scene_comprehension: text, entered_main_story: text, core_promise_proven: text, previous_chapter_carryover: text, legacy_problem_handling: text, conflict_expansion: text, repeated_conflict: text, new_actual_loss: text, protagonist_agency_change: text, new_relationship_fact: text, partial_promise_payoff: text, new_risk: text, new_secret: text, new_long_term_goal: text, pseudo_escalation_checks: { location_change_same_argument: text, jealousy_without_state_change: text, new_supporting_character_without_change: text, repeated_explanation: text, stronger_language_without_action_consequence: text }, pseudo_escalations: list, higher_level_question: text, long_term_core_conflict: text, first_effective_choice: text, first_counterattack: text, first_meaningful_failure: text, first_payoff: text, story_engine_running: text, relationship_sustained_tension: text, second_genre_proof: text, first_effective_reversal: text, first_emotional_release: text, later_stage_goal: text, non_repetition_proof: text, last_state_change: text, chapter_hook: { type: text, content: text, why_drives_next: text }, reader_main_question: text, editor_continue_point: text, editor_abandon_point: text, editor_long_term_space: text, unique_function: text, failure_findings: list, revision_directions: list, non_publication_decisions: list },
		{},
		[],
	),
	opening_scene_card: artifact("前三章每个场景的目标冲突、行动反击、选择代价和进出状态。", { chapter_id: text, scene_id: text, scene_order: 1, scene_task: text, entry_state: text, characters: [{ character: text, goal: text }], why_goals_conflict: text, conflict_source: text, first_action: text, opponent_block: text, conflict_escalation: list, advantage_used: { identity: text, resource: text, relationship: text, information: text }, key_choice: text, temporary_result: text, actual_cost: text, information_gain: text, information_hidden: text, relationship_change: text, emotion_change: text, resource_change: text, exit_state: text, next_scene_driver: text, deletion_loss: text, repeated_function: text, exposition_instead_of_action: text, ineffective_dialogue: text, protagonist_passivity: text, state_change_proof: text }, {}, KNOWLEDGE_REQUIREMENTS.scene),
	opening_prose_statistics: artifact("前三章正文基础统计；只作辅助证据，不直接形成效果结论或规则。", { chapter_id: text, character_count: 1, sentence_count: 1, sentence_length_distribution: [{ minimum: 1, maximum: 1, count: 1 }], average_sentence_length: 1, maximum_sentence_length: 1, paragraph_count: 1, paragraph_length_distribution: [{ minimum: 1, maximum: 1, count: 1 }], average_paragraph_length: 1, maximum_paragraph_length: 1, dialogue_character_ratio: 0.1 }, {}, ["句子长度分布", "段落长度分布", "对话比例只作辅助证据"]),
	opening_prose_case: artifact("前三章每章的程序统计和模型正文微观判断；统计不能直接成为规则。", { chapter_id: text, program_statistics: { sentence_count: 1, average_sentence_length: 1, paragraph_count: 1, average_paragraph_length: 1, dialogue_character_ratio: 0.1 }, sentence_length_effect: text, paragraph_mobile_readability: text, long_short_switch: text, dialogue_narration_switch: text, action_density_effect: text, psychology_density_effect: text, explanation_density_effect: text, background_insertion_positions: list, viewpoint_stability: text, names_and_pronouns: text, dialogue_rounds_effect: text, topic_controller: text, interruptions: list, attack_escalation: text, counterattack_execution: text, emotion_carriers: list, paragraph_end_functions: list, transitions: list, first_sentence_effect: text, first_paragraph_effect: text, first_screen_effect: text, last_paragraph_effect: text, last_sentence_effect: text, simple_words_complex_plot: text, single_sentence_information_load: text, action_replaces_explanation: text, rules_enter_events: text, dialogue_goal_control: text, avoidance_refusal_irony: text, human_texture: text, ai_summary_cases: list, action_then_explanation_cases: list, homogeneous_voice_cases: list, complete_psychology_summary_cases: list, scene_theme_summary_cases: list, positive_micro_cases: list, failure_micro_cases: list, revision_micro_cases: list, non_publication_decisions: list }, {}, KNOWLEDGE_REQUIREMENTS.prose_expression),
	opening_bundle: artifact("前三章组合因果、目标、关系、冲突、情绪、信息、主动性、卖点和发动机分析。", { chapter_1_core_question: text, chapter_2_expansion: text, chapter_3_payoff_and_upgrade: text, causal_chain: list, goal_change_chain: list, relationship_change_chain: list, conflict_escalation_chain: list, emotion_escalation_chain: list, information_release_chain: list, protagonist_agency_change: list, genre_promise_proof: list, repeated_functions: list, stable_story_engine: text, long_term_direction: text, editor_continue_reason: text, editor_reject_reason: text, reader_follow_reason: text, highest_priority_revision: text }, {}, []),
	opening_editor_review: artifact("前三章逐章编辑审稿和组合风险判断。", { chapter_reviews: [{ chapter_id: text, evidence: list, continue_points: list, abandon_points: list, confirmed_problems: list, strengths_with_boundaries: list, publication_risk: text }], bundle_rejection_risk: text, highest_priority_revision: text, editor_decision: text }, {}, KNOWLEDGE_REQUIREMENTS.failure_revision),
	book_profile: artifact("单书故事架构、读者承诺、发动机、人物长期轴、对手、因果、情绪与节奏综合。", { core_idea: text, reader_promise: text, entry_expectation: text, story_engine: { sustained_conflict: text, why_cannot_exit: text, choice_pressure: text, next_round_causality: text }, protagonist: { long_term_external_goal: text, long_term_inner_need: text, false_belief: text, greatest_fear: text, abilities_resources: list, long_term_arc: text }, core_relationship_initial_conflict: text, core_relationship_long_chain: list, main_opponents: list, why_main_conflict_sustains: text, main_causal_chain: list, subplot_functions: list, major_reversal_chain: list, foreshadowing_master_chain: list, emotional_curve: list, midpoint: text, lowest_point: text, climax: text, ending_payoff: text, opening_promise_response: text, major_structural_defects: list, pacing: { chapter_function_distribution: list, action_relationship_information_buffer_pattern: text, conflict_buffers: list, emotion_peak_distribution: list, relationship_repetition: text, conflict_repetition: text, payoff_delays: list, foreshadowing_intervals: list, scene_count_pattern: text, realtime_summary_ratio: text, information_release_frequency: text, middle_problem_change: text, post_confirmation_engine: text, pre_climax_subplot_compression: text, ending_multiline_settlement: text } }, {}, [...KNOWLEDGE_REQUIREMENTS.story_architecture, ...KNOWLEDGE_REQUIREMENTS.pacing]),
	book_synthesis: artifact(
		"综合A的单一真源：全书结构与读者体验，不发布规则，不拆成重复综合文件。",
		{ core_idea: text, reader_promise: text, entry_expectation: text, story_engine: { sustained_conflict: text, why_cannot_exit: text, choice_pressure: text, next_round_causality: text }, natural_stages: [{ arc_id: text, chapter_range: text, stage_goal: text, core_question: text, key_choice_and_cost: text, payoff: text, next_stage_driver: text }], main_causal_chain: list, character_arcs: [{ character: text, external_goal: text, inner_need: text, false_belief: text, strategy_changes: list, hardest_choice_and_cost: text, start_state: text, end_state: text, action_proof: list, evidence_chapters: list }], relationship_arcs: [{ characters: list, initial_definition: text, power_and_boundary_changes: list, trust_and_responsibility_changes: list, hardest_choice_and_cost: text, ending_definition: text, evidence_chapters: list }], pacing: { chapter_function_distribution: list, action_relationship_information_buffer_pattern: text, conflict_buffers: list, emotion_peak_distribution: list, repeated_function_risks: list, payoff_delays: list, middle_problem_change: text, post_confirmation_engine: text, pre_climax_subplot_compression: text, ending_multiline_settlement: text }, reader_emotion_curve: [{ chapter_range: text, emotion: text, event_carrier: text, reader_effect: text }], stage_payoffs: [{ arc_id: text, promise: text, payoff: text, cost: text, remaining_debt: text }], major_reversals: [{ chapter_id: text, setup: text, changed_action_and_consequence: text }], major_foreshadowing: [{ foreshadowing_id: text, setup: text, operations: list, payoff: text, plot_effect: text }], prose_and_voice_findings: list, major_structural_defects: [{ problem: text, evidence_locations: list, reader_effect: text, revision_direction: text, failure_boundary: text }] },
		{},
		["人物弧和关系弧必须由选择、代价和行动证明", "情绪必须有事件载体", "反转必须改变行动和后续局势", "结构缺陷不得为覆盖率强行生成"],
	),
	character_profile: artifact("单书主要人物的目标、策略、主体性和行动人物弧。", { character_id: text, name: text, external_goal: text, inner_need: text, false_belief: text, core_fear: text, identity_resources: list, abilities: list, weaknesses: list, habitual_strategy: text, pressure_strategy_changes: list, hardest_choice: text, action_cost: text, agency: text, subjectivity: text, non_negotiable_boundary: text, forced_change_reason: text, key_turns: list, growth_action_proof: list, early_state: text, middle_state: text, late_state: text, arc_complete: text, arc_failure_position: text, functional_difference: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.character),
	relationship_profile: artifact("单书核心关系权力、信任、责任、边界、阶段和结局定义。", { relationship_id: text, characters: list, initial_state: text, resource_power_difference: text, initial_wants: {}, attraction: text, repulsion: text, secrets_and_misreads: list, trust_changes: list, public_identity_changes: list, shared_life_rule_changes: list, responsibility_changes: list, care_reverse_contribution: text, high_resource_preserves_autonomy: text, intimacy_new_facts: list, conflict_changes: list, apology_real_cost: text, repair_new_rule: text, consent_and_boundaries: text, refusal_and_second_choice: text, post_confirmation_problem: text, career_family_identity_interaction: text, stage_transitions: list, ending_definition: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.relationship),
	voice_profile: artifact("重要人物的可区分声音档案；只学习差异机制，不复制口吻。", { character_id: text, common_sentence_length: text, vocabulary_difficulty: text, colloquiality: text, directness: text, address_habits: list, information_order: text, command_style: text, rhetorical_question_style: text, questioning_style: text, refusal_style: text, avoidance_style: text, irony_style: text, attack_style: text, emotion_leak: text, silence_style: text, pressure_change: text, public_private_difference: text, work_intimacy_difference: text, relationship_stage_changes: list, paired_actions: list, unlikely_expressions: list, differentiation: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.character_voice),
	human_texture_case: artifact("人物生活质感证据。", { character_id: text, non_instrumental_habits: list, distinctive_small_actions: list, imperfect_reactions: list, environment_traces: list, familiar_stranger_difference: text, stress_body_habit: text, safe_environment_relaxation: text, embarrassment_pauses_slips_avoidance: list, object_use: list, chores: list, voice_behavior_consistency: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.human_texture),
	information_chain: artifact("秘密、信息差和误会的完整知情与损失链。", { information_id: text, truth: text, correct_holders: list, unknown_holders: list, wrong_version_holders: list, reader_knowledge: text, first_appearance: text, concealment: text, real_evidence_seen_by_each_side: list, wrong_judgment_reason: text, no_immediate_confirmation_reason: text, actual_loss: text, reveal: text, old_behavior_reinterpretation: text, damaged_trust_handling: text, new_information_boundary: text, refusal_and_second_choice_after_deception: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.information_gap),
	reversal_record: artifact("改变人物行动和后续局势的有效反转记录；仅揭密而不改变状态不得作为高价值反转。", { reversal_id: text, chapter_id: text, scene_id: text, prior_reader_belief: text, prior_character_belief: text, true_setup: list, fair_misdirection: list, trigger_evidence_action_or_result: text, new_understanding: text, changed_character_action: text, real_consequence: text, later_plot_rewrite: text, fairness: text, terminal_explanation_dependency: text, retroactive_setup: text, information_only_without_state_change: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.reversal),
	foreshadowing_record: artifact("稳定 ID 的完整伏笔生命周期。", { foreshadowing_id: text, setup_chapter: text, surface_function: text, true_direction: text, carrier: text, concealment: text, reader_knowledge_at_setup: text, character_knowledge_at_setup: text, reinforcement: list, masking: list, misdirection: list, partial_reveal: list, full_payoff: text, payoff_method: text, post_payoff_plot_effect: text, interval: text, fully_paid_off: text, over_reminded: text, dead_foreshadowing: text, retroactive_setup: text, prior_support: text, operations: list, status: text, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.foreshadowing),
	prose_profile: artifact("单书正文表达机制综合；基础统计只作辅助，不能替代效果判断。", { simple_words_complex_plot: list, single_sentence_information_load: text, long_short_sentence_coordination: text, mobile_paragraphs: text, action_replaces_background: text, action_replaces_psychology: text, rules_distributed_into_events: text, effective_psychology_positions: list, dialogue_goal_competition: text, dialogue_information_control: text, interruptions: text, avoidance: text, refusal: text, irony: text, emotion_leak: text, emotion_carriers: list, transitions: text, paragraph_end_functions: list, chapter_opening_methods: list, chapter_ending_methods: list, light_comedy_sources: list, anti_ai_summary: text, life_texture_and_uneven_reactions: text, failure_case_ids: list, revision_case_ids: list, evidence_chapters: list }, {}, KNOWLEDGE_REQUIREMENTS.prose_expression),
	continuity_snapshot: artifact("训练作品当前事实快照；与训练规则分离。", { character_goals: {}, character_strategies: {}, false_beliefs: {}, abilities: {}, resources: {}, identities: {}, public_status: {}, injuries: {}, objects: {}, promises: list, relationship_states: {}, contracts_and_deadlines: list, secrets: {}, correct_information_holders: {}, wrong_information_holders: {}, timeline: list, locations: list, world_rules: list, career_rules: list, family_rules: list, unresolved_questions: list, foreshadowing_states: {}, irreversible_events: list }, {}, KNOWLEDGE_REQUIREMENTS.continuity),
	failure_case: artifact("优秀作品中的独立失败案例。", { case_id: text, book_id: text, chapter_id: text, scene_id: text, knowledge_domain: text, target_skills: list, symptom: text, why_ineffective: text, reader_impact: text, problem_level: text, repair_without_changing_core_plot: text, acceptance_questions: list, evidence_locations: list, source_status: text, reliability: 0.8 }, {}, KNOWLEDGE_REQUIREMENTS.failure_revision),
	revision_case: artifact("与已确认失败对应的修订案例。", { case_id: text, book_id: text, chapter_id: text, scene_id: text, knowledge_domain: text, target_skills: list, confirmed_problem: text, preserve_constraints: list, repair_mechanism: text, execution_steps: list, acceptance_questions: list, evidence_locations: list, source_status: text, reliability: 0.8 }, {}, KNOWLEDGE_REQUIREMENTS.failure_revision),
	classification: artifact("作品层级分类；一本书只保存一次，主分类只能是宽口径类型，豪门、校园、职场、悬疑等现代言情分支进入辅助分类，标签保持细粒度。", { primary_category: text, auxiliary_categories: list, tags: list, new_category_proposals: [{ category_type: text, category: text, reason: text, nearest_existing_categories: list, why_existing_categories_are_insufficient: text }] }, {}, RETRIEVAL_SELECTION_REQUIREMENTS),
	single_book_observation: artifact("一本书内部重复出现且有明确证据的观察；不得冒充跨书通用规则，也不得为知识域覆盖率生成。", { observation_id: text, book_id: text, knowledge_domain: text, primary_skill: text, secondary_skills: list, target_skills: list, applicable_tasks: list, observation_name: text, writing_problem: text, goal: text, conditions: list, inapplicable_conditions: list, mechanism_chain: list, execution_steps: list, success_signals: list, failure_boundary: text, common_misuses: list, variations: list, validation_questions: list, supporting_case_ids: list, challenge_case_ids: list, failure_case_ids: list, boundary_case_ids: list, category_tags: list, story_stage: list, relationship_stage: list, scene_types: list, knowledge_status: text, reliability: 0.8 }, {}, ["至少两个可追溯机制案例支持", "只覆盖存在真实高价值证据的知识域"]),
	non_publication_decision: artifact("专项机制或单书结论证据不足时的明确不发布决定。", { candidate_name: text, knowledge_domain: text, reason: text, missing_evidence: text, next_evidence_needed: text, status: text }, {}, []),
	rule_version: artifact("跨书规则某一具体版本的完整不可变快照；正文、版本号和谱系一经提交不得修改。", { concept_id: text, rule_version_id: text, version: 1, status: text, active: true, supersedes: list, split_from: list, merged_from: list, rule_name: text, knowledge_domain: text, primary_skill: text, secondary_skills: list, target_skills: list, category_tags: list, story_stage: list, relationship_stage: list, scene_types: list, applicable_tasks: list, writing_problem: text, goal: text, conditions: list, inapplicable_conditions: list, mechanism: text, mechanism_chain: list, execution_steps: list, success_signals: list, failure_boundary: text, common_misuses: list, variations: list, validation_questions: list, knowledge_status: text, usage_status: text, created_at: text, updated_at: text }, {}, ["rule_version_id 必须由 concept_id 和 version 唯一确定", "版本正文不可覆盖旧版本", "谱系字段必须引用真实规则版本"]),
	master_rule: artifact("正式规则当前视图；只允许 active 或 challenged 的可检索版本。", { concept_id: text, rule_version_id: text, version: 1, status: text, active: true, supersedes: list, split_from: list, merged_from: list, rule_name: text, knowledge_domain: text, primary_skill: text, secondary_skills: list, target_skills: list, category_tags: list, story_stage: list, relationship_stage: list, scene_types: list, applicable_tasks: list, writing_problem: text, goal: text, conditions: list, inapplicable_conditions: list, mechanism: text, mechanism_chain: list, execution_steps: list, success_signals: list, failure_boundary: text, common_misuses: list, variations: list, validation_questions: list, knowledge_status: text, usage_status: text, created_at: text, updated_at: text }, {}, ["同一 concept_id 默认只能有一个当前版本", "deprecated、superseded、merged 不得进入当前视图"]),
	rule_evidence: artifact("正式规则版本与真实单书机制案例之间的不可变证据关系。", { evidence_id: text, concept_id: text, rule_version_id: text, book_id: text, chapter_id: text, scene_id: text, case_id: text, evidence_type: text, evidence_summary: text, applicable_boundary: text, dimension_quality: text, support_or_challenge_reason: text, source_status: text, reliability: 0.8 }, {}, ["case_id 必须引用累计机制证据中的真实案例", "evidence_type 只允许 support、challenge、failure、boundary"]),
	rule_history: artifact("规则版本关系、演化动作、状态转换、原因和时间的不可变事件。", { history_id: text, transaction_id: text, action: text, concept_id: text, source_rule_version_ids: list, result_rule_version_ids: list, status_changes: [{ rule_version_id: text, from_status: text, to_status: text }], evidence_ids: list, reason: text, created_at: text }, {}, ["演化动作只允许 support、extend、challenge、split、merge、deprecate、new", "状态转换必须引用真实规则版本"]),
	unresolved_conflict: artifact("累计证据不足以确定规则演化方向时的待处理冲突。", { conflict_id: text, primary_category: text, source_rule_version_ids: list, evidence_ids: list, summary: text, why_unresolved: text, next_evidence_needed: text, status: text, created_at: text }, {}, ["不得强制选择新规则或旧规则"]),
	knowledge_gap: artifact("仅由跨书编译或写作 Skill 实际检索触发的知识不足记录。", { gap_id: text, trigger: text, knowledge_domain: text, requesting_skill: text, primary_category: text, request_context: text, missing_knowledge: text, why_needed: text, next_evidence_needed: text, status: text, created_at: text }, { trigger: "只能使用 cross_book_compilation 或 skill_retrieval" }, []),
	knowledge_selection: artifact("知识包粗召回后的语义复核结果；只保留职责、任务和成立条件均匹配的少量知识。", { selected_ids: list, reasons: {}, rejected: [{ id: text, reason: text }], knowledge_gaps: [{ gap_id: text, trigger: text, knowledge_domain: text, requesting_skill: text, primary_category: text, request_context: text, missing_knowledge: text, why_needed: text, next_evidence_needed: text, status: text, created_at: text }] }, {}, RETRIEVAL_SELECTION_REQUIREMENTS),
	cross_skill_request_log: artifact("每次获准跨 Skill 或跨知识域读取的可追踪记录。", { requesting_skill: text, source_skill_or_domain: text, reason: text, selected_rule_version_ids: list, selected_case_ids: list }, {}, []),
	knowledge_pack: artifact("单个写作 Skill 的紧凑知识包；必须固定到生成时使用的规则版本和索引代次。", { schema_version: text, pack_id: text, index_generation: 1, selected_rule_version_ids: list, request: {}, selected_knowledge: [{}], rejected_knowledge: list, knowledge_gaps: list, cross_domain_requests: [{}], anti_copy: text, created_at: text }, {}, RETRIEVAL_SELECTION_REQUIREMENTS),
	knowledge_application_event: artifact("规则与案例从选择、实例化、应用到编辑结果和人工反馈的可复现使用记录。", { application_id: text, event: text, pack_id: text, requesting_skill: text, knowledge_ids: list, selected_rule_version_ids: list, selected_case_ids: list, reason: text, result: text, created_at: text }, {}, []),
	model_response_metadata: artifact(
		"记录每次独立模型调用的显式路由、实际模型、上下文预算、原始响应定位和校验结果。",
		{ response_id: text, task: text, phase: text, batch_id: text, prompt_version: text, schema_version: text, model_routing_version: text, model_profile_id: text, reasoning_class: text, requested_provider: text, requested_model: text, provider: text, model: text, thinking: text, ordinary_thinking: text, critical_thinking: text, context_check_status: text, raw_response_path: text, finish_reason: text, created_at: text },
		{},
		["成功响应的 provider 和 model 必须是 Pi 返回的实际值", "失败响应也必须先写 raw response 和 metadata", "恢复保存响应前必须重新匹配任务路由与具体模型版本"],
	),
});

export const OPENING_CHAPTER_CHECKS = Object.freeze({
	1: ["书名简介读者预期", "第一章及时兑现预期", "第一句话功能", "第一段功能", "第一屏300至500字事件", "前500字信息释放", "前1000字信息释放", "主角首次登场方式", "主角身份", "主角困境", "主角紧迫目标", "主角弱点", "主角辨识度", "主角第一次有效行动", "核心人物首次登场携带冲突资源秘密或关系张力", "题材卖点首次位置", "核心关系首次位置", "第一处异常", "第一处阻碍", "第一处冲突", "第一处情绪刺激", "第一处小兑现", "第一处悬念", "背景信息进入方式", "集中说明", "人物称呼清晰", "场景易理解", "最后一次状态变化", "章末钩子", "编辑继续点", "编辑放弃点", "进入正题", "证明核心卖点", "主角主动推动能力"],
	2: ["承接第一章最后状态", "立即处理遗留问题", "扩大第一章冲突", "不重复第一章冲突", "增加现实损失", "主角更主动", "核心关系新增事实", "兑现第一章部分承诺", "新风险", "新秘密", "新长期目标", "背景嵌入行动", "伪升级判断", "最后一次状态变化", "章末钩子", "更高一级问题", "换地点继续争吵属于伪升级", "只增加吃醋属于伪升级", "只加配角局势不变属于伪升级", "重复解释属于伪升级", "只提高语言强度无行动后果属于伪升级"],
	3: ["长期核心矛盾明确", "首次有效选择", "首次反击", "首次有意义失败", "第一次小兑现", "故事发动机运行", "核心关系持续张力", "题材卖点第二次证明", "第一次有效反转", "第一次明显情绪释放", "后续阶段目标", "证明后续不重复", "最后一次状态变化", "章末钩子", "读者最想知道什么", "编辑看到长期展开空间"],
});

export const OPENING_MECHANISM_CHECKS = Object.freeze([
	"第一句话机制", "第一段机制", "第一屏机制", "主角登场机制", "困境建立机制", "题材卖点证明机制", "核心关系登场机制", "第一次冲突机制", "第一次情绪刺激机制", "第一次反击机制", "第一章钩子机制", "第二章承接机制", "第二章扩大问题机制", "第二章现实损失机制", "第三章首次兑现机制", "第三章故事发动机机制", "第三章新问题机制", "前三章连续升级机制", "前三章失败机制", "前三章修订机制", "无价值时记录不发布及原因",
]);

export const ROUTING_REQUIREMENTS = Object.freeze({
	writing_skills: WRITING_SKILLS,
	allowed_cross_skill_dependencies: ALLOWED_CROSS_SKILL_DEPENDENCIES,
	categories: CATEGORY_TAGS,
	primary_categories: PRIMARY_CATEGORY_TAGS,
	branch_categories: BRANCH_CATEGORY_TAGS,
	auxiliary_categories: AUXILIARY_CATEGORY_TAGS,
	tags: STORY_TAGS,
	knowledge_domains: KNOWLEDGE_DOMAINS,
});

export const PROMPT_RESPONSE_SPECS = Object.freeze({
	classification: Object.freeze({
		classification: {
			...ARTIFACT_SPECS.classification.schema,
			primary_category: PRIMARY_CATEGORY_TAGS[0],
			auxiliary_categories: [AUXILIARY_CATEGORY_TAGS[0]],
			tags: [STORY_TAGS[0]],
			new_category_proposals: [],
		},
	}),
	semantic_unit: Object.freeze({
		semantic_unit: ARTIFACT_SPECS.semantic_unit.schema,
		rolling_state: ARTIFACT_SPECS.rolling_state.schema,
		chapter_indexes: [{
			...ARTIFACT_SPECS.chapter_index.schema,
			focus_tags: [{ ...ARTIFACT_SPECS.chapter_index.schema.focus_tags[0], knowledge_domain: "chapter", case_kind: "success" }],
		}],
	}),
	chapter_cards: Object.freeze({
		cards: [{
			...ARTIFACT_SPECS.chapter_card.schema,
			state_transition: { before: "<required:before-state>", trigger_action: "<required:trigger-action>", after: "<required:after-state>" },
			foreshadowing_operations: [{ ...ARTIFACT_SPECS.chapter_card.schema.foreshadowing_operations[0], operation: "埋设" }],
			mechanism_case_decisions: [{ ...ARTIFACT_SPECS.chapter_card.schema.mechanism_case_decisions[0], knowledge_domain: "chapter", case_kind: "success" }],
		}],
	}),
	story_arcs: Object.freeze({ arcs: [ARTIFACT_SPECS.story_arc_card.schema] }),
	story_focus_arbitration: Object.freeze({
		analysis: ARTIFACT_SPECS.story_focus_analysis.schema,
		arcs: [ARTIFACT_SPECS.story_arc_card.schema],
	}),
	mechanism_evidence: Object.freeze({
		evidence: [{
			...ARTIFACT_SPECS.mechanism_evidence.schema,
			chapter_id: "CH0001",
			scene_id: "CH0001-S01",
			evidence_scope: "single_scene",
			chapter_ids: ["CH0001"],
			scene_ids: ["CH0001-S01"],
			anchor_scene_id: "CH0001-S01",
			case_kind: "success",
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			mechanism_chain: ["<required:item-1>", "<required:item-2>"],
		}],
		knowledge_gaps: [{ ...ARTIFACT_SPECS.knowledge_gap.schema, trigger: "cross_book_compilation", knowledge_domain: "chapter", requesting_skill: "cross_book_compiler" }],
	}),
	focus_learning: Object.freeze({
		focus_chapter_cards: [ARTIFACT_SPECS.focus_chapter_card.schema],
		focus_scene_cards: [ARTIFACT_SPECS.focus_scene_card.schema],
		mechanism_evidence: [{
			...ARTIFACT_SPECS.mechanism_evidence.schema,
			chapter_id: "CH0001",
			scene_id: "CH0001-S01",
			evidence_scope: "single_scene",
			chapter_ids: ["CH0001"],
			scene_ids: ["CH0001-S01"],
			anchor_scene_id: "CH0001-S01",
			case_kind: "success",
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			mechanism_chain: ["<required:item-1>", "<required:item-2>"],
		}],
	}),
	emotion_supplement: Object.freeze({
		story_patch: {
			core_emotional_debt: "not_applicable",
			core_emotional_wound: "not_applicable",
			maximum_before_after_contrast: "not_applicable",
			dogblood_escalation_chain: [],
			core_emotional_carriers: [],
			common_tropes: [],
			trope_differentiation_variable: "not_applicable",
			freshness_risk: "not_applicable",
		},
		focus_chapter_patches: [{
			chapter_id: "CH0001",
			primary_private_emotional_trigger: "not_applicable",
			why_event_personally_painful: "not_applicable",
			past_emotional_account: "not_applicable",
			visible_reaction: "not_applicable",
			internal_hit: "not_applicable",
			emotion_driven_change: "not_applicable",
			strongest_before_after_contrast: "not_applicable",
			external_emotion_only: false,
		}],
		focus_scene_patches: [{
			chapter_id: "CH0001",
			scene_id: "CH0001-S01",
			personal_meaning: "not_applicable",
			emotional_debt: "not_applicable",
			inner_outer_gap: "not_applicable",
			emotion_driven_choice: "not_applicable",
		}],
		mechanism_evidence_patches: [{
			case_id: "CASE-001",
			emotion_mechanism_applicable: false,
			emotion_trigger: "not_applicable",
			personal_meaning: "not_applicable",
			emotional_debt: "not_applicable",
			contrast: "not_applicable",
			internal_hit: "not_applicable",
			visible_reaction: "not_applicable",
			choice_after_hit: "not_applicable",
			cost: "not_applicable",
			reader_payoff: "not_applicable",
			payoff_position: "not_applicable",
			emotional_dimensions: [],
			dogblood_assessment: {
				applicable: false,
				valid_chain: [],
				why_emotionally_valid: "not_applicable",
				intelligence_preservation: "not_applicable",
				invalid_shortcuts: [],
				settled_debt: "not_applicable",
			},
		}],
	}),
	opening_chapter: Object.freeze({
		opening_chapter_card: ARTIFACT_SPECS.opening_chapter_card.schema,
	}),
	opening_scenes: Object.freeze({
		opening_scene_cards: [ARTIFACT_SPECS.opening_scene_card.schema],
	}),
	opening_prose: Object.freeze({
		opening_prose_cases: [ARTIFACT_SPECS.opening_prose_case.schema],
	}),
	opening_editor: Object.freeze({
		opening_editor_review: ARTIFACT_SPECS.opening_editor_review.schema,
	}),
	opening_bundle: Object.freeze({
		opening_bundle: ARTIFACT_SPECS.opening_bundle.schema,
	}),
	opening_evidence: Object.freeze({
		opening_mechanism_evidence: [{
			...ARTIFACT_SPECS.mechanism_evidence.schema,
			chapter_id: "CH0001",
			scene_id: "CH0001-S01",
			evidence_scope: "single_scene",
			chapter_ids: ["CH0001"],
			scene_ids: ["CH0001-S01"],
			anchor_scene_id: "CH0001-S01",
			case_kind: "success",
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			mechanism_chain: ["<required:item-1>", "<required:item-2>"],
		}],
		opening_failures: [{
			...ARTIFACT_SPECS.failure_case.schema,
			knowledge_domain: "failure_revision",
			target_skills: ["novel-editor", "novel-reviser"],
		}],
		opening_revisions: [{
			...ARTIFACT_SPECS.revision_case.schema,
			knowledge_domain: "failure_revision",
			target_skills: ["novel-reviser"],
		}],
		opening_observations: [{
			...ARTIFACT_SPECS.single_book_observation.schema,
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			knowledge_status: "single_book_observation",
		}],
		non_publication_decisions: [{
			...ARTIFACT_SPECS.non_publication_decision.schema,
			knowledge_domain: "chapter",
		}],
	}),
	observation_group: Object.freeze({
		observations: [{
			...ARTIFACT_SPECS.single_book_observation.schema,
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			knowledge_status: "single_book_observation",
		}],
		knowledge_gaps: [{ ...ARTIFACT_SPECS.knowledge_gap.schema, trigger: "cross_book_compilation", knowledge_domain: "chapter", requesting_skill: "cross_book_compiler" }],
	}),
	synthesis_structure_experience: Object.freeze({
		book_synthesis: ARTIFACT_SPECS.book_synthesis.schema,
	}),
	synthesis_knowledge_compilation: Object.freeze({
		single_book_observations: [{
			...ARTIFACT_SPECS.single_book_observation.schema,
			knowledge_domain: "chapter",
			primary_skill: "novel-chapter-planner",
			secondary_skills: [],
			target_skills: ["novel-chapter-planner"],
			knowledge_status: "single_book_observation",
		}],
		knowledge_gaps: [],
	}),
	cross_book_rules: Object.freeze({
		actions: [{
			action_id: "<required:action-id>",
			action: "new",
			source_rule_version_ids: [],
			proposed_rules: [{
				...ARTIFACT_SPECS.rule_version.schema,
				concept_id: "CONCEPT-EXAMPLE",
				rule_version_id: "CONCEPT-EXAMPLE:V1",
				version: 1,
				status: "active",
				active: true,
				knowledge_domain: "chapter",
				primary_skill: "novel-chapter-planner",
				secondary_skills: [],
				target_skills: ["novel-chapter-planner"],
				knowledge_status: "cross_book_rule",
			}],
			evidence: [{
				...ARTIFACT_SPECS.rule_evidence.schema,
				concept_id: "CONCEPT-EXAMPLE",
				rule_version_id: "CONCEPT-EXAMPLE:V1",
				evidence_type: "support",
			}],
			reason: "<required:reason>",
		}],
		unresolved_conflicts: [ARTIFACT_SPECS.unresolved_conflict.schema],
		knowledge_gaps: [{ ...ARTIFACT_SPECS.knowledge_gap.schema, trigger: "cross_book_compilation", knowledge_domain: "chapter", requesting_skill: "cross_book_compiler" }],
	}),
});

function walkSchema(value, prefix = "") {
	if (Array.isArray(value)) {
		if (value.length === 1 && value[0] && typeof value[0] === "object") return walkSchema(value[0], `${prefix}[]`);
		return [prefix];
	}
	if (value && typeof value === "object") {
		const entries = Object.entries(value);
		if (entries.length === 0) return [prefix];
		return entries.flatMap(([key, child]) => walkSchema(child, prefix ? `${prefix}.${key}` : key));
	}
	return [prefix];
}

export function artifactFieldPaths(name) {
	const selected = ARTIFACT_SPECS[name];
	if (!selected) throw new Error(`unknown artifact requirement: ${name}`);
	return walkSchema(selected.schema);
}

export function artifactContract(name, extraChecks = []) {
	const selected = ARTIFACT_SPECS[name];
	if (!selected) throw new Error(`unknown artifact requirement: ${name}`);
	const fieldLines = artifactFieldPaths(name).map((path) => `- ${path}`);
	const valueConstraints = Object.entries(selected.field_requirements).map(([field, requirement]) => `- ${field}: ${requirement}`);
	if ("knowledge_domain" in selected.schema) valueConstraints.push(`- knowledge_domain 只能使用：${KNOWLEDGE_DOMAINS.join("、")}`);
	if ("primary_skill" in selected.schema) valueConstraints.push(`- primary_skill 只能使用：${Object.keys(WRITING_SKILLS).join("、")}`);
	if ("secondary_skills" in selected.schema) valueConstraints.push(`- secondary_skills 只能使用：${Object.keys(WRITING_SKILLS).join("、")}`);
	if ("target_skills" in selected.schema) valueConstraints.push(`- target_skills 只能使用：${Object.keys(WRITING_SKILLS).join("、")}`);
	if ("primary_skill" in selected.schema && "secondary_skills" in selected.schema && "target_skills" in selected.schema) {
		valueConstraints.push("- target_skills 必须严格等于 primary_skill 与 secondary_skills 的去重并集；不得遗漏、不得新增，顺序不限");
	}
	if ("case_kind" in selected.schema) valueConstraints.push(`- case_kind 只能使用：${MECHANISM_CASE_KINDS.join("、")}；不得翻译或添加后缀`);
	if ("publish_decision" in selected.schema) valueConstraints.push(`- publish_decision 只能使用：${PUBLISH_DECISIONS.join("、")}`);
	if (name === "single_book_observation") valueConstraints.push("- knowledge_status 必须严格等于：single_book_observation");
	const checks = [...selected.checks, ...extraChecks];
	return `需求真源产物：${name}\n职责：${selected.purpose}\n必填字段路径：\n${fieldLines.join("\n")}\n字段值约束：\n${valueConstraints.join("\n") || "- 无额外枚举约束"}\n专项检查：\n${checks.map((check) => `- ${check}`).join("\n") || "- 无额外检查"}\nJSON Schema 示例：\n${JSON.stringify(selected.schema)}`;
}

export function responseContract(name) {
	const selected = PROMPT_RESPONSE_SPECS[name];
	if (!selected) throw new Error(`unknown prompt response requirement: ${name}`);
	return `最外层返回协议：只允许键 ${Object.keys(selected).join("、")}；不得省略最外层闭合括号。\n完整闭合的最小 JSON 示例：\n${JSON.stringify(selected, null, 2)}`;
}

export function domainContract(domains) {
	return domains.map((domain) => `知识域 ${domain}：\n${KNOWLEDGE_REQUIREMENTS[domain].map((item) => `- ${item}`).join("\n")}`).join("\n\n");
}
