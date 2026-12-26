# 当前小说创作生产流程

## 领域身份与运行时门禁

本文件是 `Long-form V1`，注册资源为 `workflow:long-v1`，`domain: long`。现有全部 Story Innovation、Premise、Story Director、Outline、Volume、Chapter、Prose、Editor、Reviser 与 Continuity 流程都属于长篇域，不得被视为通用小说流程。

任何小说创建、续写、规划、正文、审核或知识检索开始前，外层 Pi 必须先以应用绑定的 `project_id` 调用 `resolve_novel_runtime`。只有 `story_mode=long`、`allowed_domains` 包含 `long`、请求资源获准且 `runtime_ready=true` 时，才能进入本文件。旧项目没有 `story_mode` 时由 Router 兼容解析为 `long`。

`story_mode=short` 时不得进入本文件，也不得借用其中任一阶段、Prompt、知识或 artifact 合同。当前 short 域为空时必须停在架构边界，等待未来通过 `learning_domain=short` 建立独立资源；不得回落到 long，也不得由模型自行补写短篇规则。

## 使用原则

正常使用小说系统时先遵循本文件。Pi 在启动时读取根目录 `AGENTS.md`，并自动发现 `.pi/skills/`；外层 Pi 会话负责按本文件依次调用各 Skill。单个 Skill 的职责边界只表示该阶段不能越权，不表示整个“创建一部小说”请求应停在该阶段。

本流程不建立新的自动编排器、artifact 状态机或自动 Final。每一步只有在前一步产物真实生成并保存后才能继续。交互暂停点以用户当前明确确认的流程为准，不得为了自动接续而越过。

## short-craft-v1 的阶段内容分支

仅当本次 resolver 返回 long_configuration.profile=short-craft-v1，实际读取 `prompt:long-planning-v2` 并按其中本阶段规则与 Skill 共同职责生成。本文所有阶段顺序、需求/候选/Premise/人物大纲/卷纲/章纲/正文确认门、磁盘输入重读及 Continuity 职责仍有效；标注的 legacy 内容装载与旧输出格式不进入新请求。旧项目 profile=legacy 保持原规则，短篇不得读本文件。

各阶段完整读取用户原始设定与本阶段输入，优先联网获取题材、平台与背景资料，再独立创作。本地学习是低优先级可选参考，可以不用；主动调用 `prepare_long_stage_learning` 后才记录采用位置。方向直接完成并展示五个，学习按需参考，不新增检查、补强或确认点。

本分支方向按 `prompt:long-planning-v2` 展示全部五个故事核心及后续发展，依据用户题材和人物行动构思，确认节点不变。

新 Chapter 在原章纲阶段一次直接规划确认的整卷范围，保存六项 Markdown 与同源 planned sidecar，展示后等待原章纲确认门；无分卷时使用已确认全书范围，跳过卷纲不变。批准映射只批准章纲，不批准未来正文。后续章纲已经覆盖、且紧邻前章正文已确认并更新 Continuity 时，复核当前批准版本与入场事实后写下一章，不重复重做章纲；有事实偏移才返回本阶段补丁。已确认启动的本卷正文批次中，成功章按本文件批次边界继续，不逐章等待用户回应。

新 Writer 的正常新章直接使用 `run_long_prose_stage`；已批准批次可只传projectId、chapter，程序读取原目标和真实批准章纲，当前明确篇幅可传targetChars。一个动作完成原输入重读、准备、Writer、原文保存、独立Editor和授权内采用，不在外层重复inspect/prepare/generate/save/review。Writer使用本域精简版 `writer-policy-long-v2` 与已展开的完整素材；来源、哈希、UTF-16切片和重复事实/计划索引留在程序审计层。自然表达复用短篇机制，不强制比较三种结尾或循环自查，不另调用guidance或反AI模型。旧准备沿原ID恢复，兼容generate入口在有效批次内也连续保存与审稿；已有待审稿直接使用独立审稿入口。人物事实、已确认事件、章末钩子与Continuity更新顺序保留。

应用绑定的小说会话禁止通用终端。下文和各 Skill 的固定脚本在这类会话中统一通过 `run_novel_workflow_helper` 调用，不得因没有终端而跳过或虚构执行结果：

| 原脚本 | helper |
| --- | --- |
| `.pi/scripts/resolve-story-brief.mjs` | `resolve_story_brief` |
| Story Innovation 的 `sample-innovation-inputs.mjs` | `story_innovation` |
| Outline 的 `sample-stage-innovation.mjs` | `outline_innovation` |
| Volume 的 `sample-volume-innovation.mjs` | `volume_innovation` |

传入绑定的 `projectId` 和原命令参数组成的 `parameters`（键名不带 `--`，ID 列表可用字符串数组），不传 `project-dir`、工作目录或自定义来源。工具执行原脚本并返回原结果及执行来源；解析 Story Brief 后仍必须实际 `read selected.path`。原 Skill 的阶段、候选顺序、兼容筛选和确认规则保持有效。未绑定且可使用终端的旧入口仍可直接运行原命令。

`resolve_story_brief` 的 `consumer` 仅接受 `default` 或 `chapter`，也可省略；Outline、Volume、Prose、Editor 均省略或用 `default`，不要把阶段名直接当参数值。

## 自然语言调度与自动接续

用户只需要描述想写、继续、修改、审核或确认什么，不需要知道 Skill 名称、知识文件、artifact 类型或内部阶段。外层 Pi 根据用户自然语言和当前项目已保存产物判断当前阶段，自动选择对应 Skill。

新初始化且尚无 Premise、大纲或章节产物的项目，进入 Story Innovation 前先执行创作需求门禁。前端按作品定位、人物与世界观、核心故事与长线发展、创作偏好四组提供 13 项可选填写内容，也接受直接描述。整理前读取已获准的 `.pi/skills/novel-story-innovation/SKILL.md` 中“长篇网络小说默认创作要求”，此时只整理需求，不提前运行候选生成、抽样或审计。完整读取用户输入和补充；用户已经提交设定或“全部随机”时不重复展示问卷或逐项追问空白。未填项允许合理补充，平台未填随机选择并标明系统补充；用户明确待定的项保持开放，不擅改已确定核心设定。平台、主风格、长期主线、人物成长、世界拓展、连载及单章篇幅等信息在现有 Creation Brief 字段中完整保留，无对应字段的已填细节记入 `otherConstraints`；不得只凭项目标题开始。调用 `confirm_novel_creation_brief` 把整理结果显示在原有交互确认窗口中。只有工具返回 `confirmed=true`，才能把同一份内容保存为当前项目的 `planning/creation-brief.json` 并在本轮进入 Story Innovation。取消、关闭、超时或没有交互 UI 时不保存、不抽取 seed、不生成故事候选，而是回到需求补充并停止。

已有 Premise、大纲或章节产物的历史项目不强制补做这道新书门禁。应用已经为会话绑定 `project_id` 时始终复用该绑定，不再次调用 `initialize_novel_project`；只有尚未建立项目的未绑定旧流程才使用初始化工具。

用户的总体创作意图只在当前已获批准的阶段内持续有效。Story Director 完成人物设定后，外层流程在同一轮继续 Outline，确保 Story Brief、Character Prose Profiles、内部全书大纲和投稿大纲一起完成；除此之外不得跨过下述暂停点串行进入下一阶段。

长篇候选展示后，外层必须等待用户自然语言选择；用户明确选择后先保存 `story_candidate_selection`（候选 ID 与用户选择原话），再保存 Premise draft。没有该确认记录不得写 Premise；“全部不采用”、含糊回复、取消或沉默都返回候选重做/需求补充，不自动代选。

新书创作需求使用上述交互确认窗口作为单独的前置回复门；它只授权进入 Story Innovation，不代表用户选择了候选或确认了 Premise。以下后续节点仍必须等待用户自然语言回复：故事候选选择；故事方案/Premise 确认；Story Brief、Character Prose Profiles、内部全书大纲与投稿大纲完成后；可选卷纲完成后；整批章纲完成后。正文在已获批准批次内按下文直接采用、连续写完并交付；非批量任务按原范围确认。用户说“确认”“采用这一版”“就按这个继续”“确定这版”或同等明确意思时，外层流程只继续一个阶段；不要求用户说内部 Skill 名称。

用户在基础设定中明确“不分卷”“不需要卷纲”或同等意思时，人物设定与两份全书大纲确认后直接进入 Chapter Planner，不调用 Volume Planner。未明确取消分卷时，按正常路径生成卷纲并等待确认。

## Story Brief 与 Character Prose Profiles 解析

所有下游通过工作区根目录 `.pi/scripts/resolve-story-brief.mjs` 解析 Story Brief，不再假定文件必为 `planning/story-brief.md`：

1. 用户明确指定版本时读取指定版本；
2. 否则选择当前项目中版本号最高、内容有效且包含 `Character Prose Profiles` 的 `planning/story-brief-vNN.md`；新 Profile 验证 `user / library / model / mixed` 来源、用户原始设定、可区分的系统补充和人物行为设定，不要求任何详细语言画像；
3. 没有有效版本化文件时才兼容 `planning/story-brief.md`；
4. `--consumer chapter` 作为兼容参数保留，但各消费者使用同一 Profile 最低结构；找不到人物事实或 Profiles 时返回 Story Director。历史旧格式由 resolver 明确标记 `legacy_profile`，新保存不得继续生成旧语言块。

解析结果中的准确路径必须作为本轮 Profile 来源进入下游调用与审稿来源记录。

## 总流程

```text
新项目展示创作需求清单
  ↓
用户描述基础设定与目标篇幅
  ↓
交互窗口确认并保存 Creation Brief
  ↓
Novel Story Innovation
  ↓
用户选择故事候选
  ↓
Premise Contract 草稿
  ↓
用户确认故事方案
  ↓
Novel Story Director
  ↓
Story Brief + Character Prose Profiles + Opening Dramatic Contract
  ↓
Novel Outline Planner
  ↓
内部全书大纲 + 投稿大纲
  ↓
用户确认人物设定与两份全书大纲
  ↓
├─ 需要分卷：Novel Volume Planner → 待确认卷纲 → 用户确认卷纲
└─ 明确不分卷：跳过 Volume Planner
  ↓
Novel Chapter Planner
  ↓
本批全部完整 Chapter Outlines（默认当前整卷）
  ↓
展示整批章纲，用户确认启动对应正文批次
  ↓
Novel Prose Writer
  ↓
完整 Chapter Draft（自然表达诊断由后置 Editor 按需执行）
  ↓
Novel Editor
  ↓
必要时 Novel Reviser；否则保留当前 Draft
  ↓
有效批次内按真实授权采用；非批量按原范围确认
  ↓
Novel Continuity Manager
  ↓
本批尚有章节：按已批准章纲写下一章；批次全部完成：核验、导出、交付并停止
```

## 0. Novel Learner：可选离线能力

`novel-learner` 负责离线学习与知识编译，不直接创作当前小说，也不是每次生产运行的起点。正常创作不自动重跑学习流程。

## 1. Novel Story Innovation

新项目先完成并实际读取已确认的 `planning/creation-brief.json`，再调用 `novel-story-innovation`。已有 Premise、大纲或章节产物的历史项目按现有产物判断阶段，不倒退补做 Creation Brief。Creation Brief 原文是用户约束真相，不得近似映射成 P1 或 locked trope ID。

直接根据完整 Creation Brief 与用户原文生成五个完整长篇方向，保存并展示全部五个。没有方向检查、评分、淘汰、弱项诊断、P1/Atom 抽样、Mutation 或 stale audit 阶段。模型自主构思，学习可选辅助，联网能力保留。

用 save_story_innovation_trace(projectId, candidates) 保存五项，每项为 candidate_id、title、core_story、continuation_source。工具只核验保存格式；不要求两轮候选、固定阶段数、字数或多样性评分。向用户直接展示同一组五个故事及后续发展，等待选择；第四、第五项同样可以选择。下游只读用户选中并确认的 Premise，不读取未选方向来增加约束。

Creation Brief 中的目标篇幅、章节数与分卷偏好按用户原文进入 `downstreamLockedFacts`。用户选择后保存只含故事事实的 `premise-contract-b4` draft；正式 Premise 不保存 seed、sampling、P1/DAT/MUT ID、库版本或淘汰过程。展示 draft 后再次等待；只有用户明确确认，才把同一 draft 原样变为 confirmed 并交给 Story Director。

## 2. Novel Story Director

硬输入是 confirmed Premise Contract。Story Director 不读取 `planning/innovation-trace.json` 或任何 seed/P1/Atom/Mutation/淘汰信息。用户性格描述充分时完整保留原文，不读取词库，来源为 `user`；信息明显不足时保留原文，再按身份、经历、欲望、恐惧、关系和成长方向从 `character-trait-lexicon.md` 筛兼容候选并少量补充，来源为 `mixed`；性格不足或交给系统时也允许模型选择库外性格，分别保存真实词库补充与模型补充。留白或交给系统时按实际来源填写 `library`、`model` 或 `mixed`。系统补充不得覆盖、重命名、同义替换或强制映射用户描述。

输出并保存 Story Brief、Character Prose Profiles 与 Opening Dramatic Contract。每份新 Profile 保存性格来源、用户信息状态、用户原始设定、系统补充和简洁人物行为设定；不生成准确 token、大段语言语义、人物口语画像、声音校准句或等价语言预测结构。`character-trait-language-semantics.md` 保留为历史资产但退出全部生产链。Story Director 完成后把控制权交还外层 Pi；当前“人物设定与全书大纲”阶段仍未完成，因此外层继续调用 Outline Planner，不越过 Outline 后的用户确认。

<!-- long-fusion:legacy-start -->
本轮冻结 Story Director 第 11 条：不恢复 `build_novel_knowledge_pack`、`search_novel_skill_index`、历史 `story_architecture` / `relationship` 动态召回或旧案例召回，也不新建 Story Director Core。
<!-- long-fusion:legacy-end -->

## 3. Novel Outline Planner

调用 `novel-outline-planner`，读取 confirmed Premise、Story Brief 和同一组 Character Prose Profiles。只用人物行为设定判断选择和剧情合理性，不读取性格库或语言语义，不重新随机人物性格。

进入 Outline 后重新运行 Story Brief 解析器并实际打开其选中的文件；Story Director 同一会话里刚生成过 Profiles 不能替代本阶段读取。

输出并保存：

- 内部全书大纲：基本信息、主要人物、主线与感情线、完整故事梗概、全书详细剧情、主要伏笔与关键反转、完整结局；
- 投稿大纲：题材与核心卖点、主要人物、完整故事梗概、完整结局。

<!-- long-fusion:legacy-start -->
Outline 的创作规则、知识、审计、开篇字段和脚本保持现状。
<!-- long-fusion:legacy-end -->

Story Brief、Character Prose Profiles、内部全书大纲和投稿大纲全部真实保存后，必须向用户展示完成情况并停止。只有用户自然语言确认当前人物设定与大纲后，外层流程才能根据“是否分卷”进入 Volume Planner 或 Chapter Planner。

## 4. Novel Volume Planner

只有用户需要分卷且已经确认人物设定与两份全书大纲时，才调用 `novel-volume-planner`，读取 Premise、Story Brief、完整内部大纲、Character Prose Profiles、当前 Story State 和本 Skill 固定知识。用户明确不分卷时跳过本阶段。

<!-- long-fusion:legacy-start -->
关系链按 ORIGINAL 合同调用：先读 `references/volume-story-relationship-chain-index.jsonl`，根据当前人物状态、关系状态和卷级任务形成约 4—7 个兼容候选 ID；再按 ID 精确读取 `references/volume-story-relationship-chains.jsonl` 的完整记录。候选知识规模不是正式小说桥段配额，不适用者可以舍弃，禁止复制训练故事、专名和具体场景。

情绪链同样先读 `references/volume-emotion-chain-index.jsonl`，形成约 5—10 个候选 ID，再按 ID 精确读取 `references/volume-emotion-chains.jsonl`。这些记录提供积累、兑现、关系影响、余波、失败模式和迁移规则，不要求全部写入卷纲。

重要阶段末与卷末扫描 `novel-knowledge/modern-romance-hook-writing.md` 的案例标题，只选少量功能相近经验并读取对应内容。Volume 使用该固定 Hook 知识；Chapter 继续使用 `chapter-hook-core.md`，两层不互相替换。
<!-- long-fusion:legacy-end -->

卷纲先保存待确认草稿，沿用原有卷纲确认逻辑。只有用户明确确认当前卷纲后，才能按 Volume Skill 原规则更新正式 Story State。

该 Story State 是卷末规划快照，须标明“状态用途：卷级规划”。确认规划不等于正文已经发生；Chapter 用它约束未来路线，Prose/Editor/Reviser 的当前事实只使用对应章节的已发生状态，不能提前继承卷末的秘密、关系或情绪终点。

## 5. Novel Chapter Planner

调用 `novel-chapter-planner`。分卷项目输入已确认卷纲；明确不分卷的项目输入用户已确认的内部全书大纲。两条路径都输入当前 Character Profiles 中的人物事实、经历、目标、欲望、恐惧、关系、用户原始性格、明确区分的系统补充与人物行为设定，以及当前关系、Story State/Continuity、上一章结果和 Chapter Knowledge。这些资料只用于人物选择和剧情合理性，不生成、复制或恢复人物语言中转。

进入 Chapter 后重新运行 Story Brief 解析器并实际打开其选中的 Profile 文件，同时重新读取本章所需卷纲与状态；上游阶段的旧上下文不算本次读取。

<!-- long-fusion:legacy-start -->
Chapter Planner 按 `chapter-outline-core.md` 设计具体因果、人物选择与变化、场景节奏、伏笔反转和读者回报，并按 `chapter-hook-core.md` 在结算本章后留下具体好奇心问题。最终 Chapter Outline 只保留核心事件、人物变化、场景与节奏、功能与钩子四部分。保存待确认 Chapter Outline 后停止；只有用户自然语言确认当前章纲，外层流程才能进入 Prose Writer。

用户有明确单章目标篇幅，或能够从全书总篇幅与章节数估算柔性目标时，Chapter Planner 在内部检查事件容量。容量不足就从现有主因果补足冲突升级、人物试探、误判或选择、信息变化、高潮余波、Hook 前置或真实行动过程，再自然写回上述四部分；不增加最终章纲字段，不为字数制造无关事故或支线。

固定知识的规范路径位于工作区根目录：`<workspace_root>/chapter-outline-core.md`、`<workspace_root>/chapter-hook-core.md`，第 1—3 章追加 `<workspace_root>/opening-three-chapters.md`；不得先尝试 `.pi/skills/` 内的同名错误路径，也不得用全盘搜索碰运气。
<!-- long-fusion:legacy-end -->

## 6. Novel Prose Writer

调用 `novel-prose-writer`，输入已确认 Chapter Outline、resolver 选中的当前 Character Profiles、Continuity 与必要 Story State。Prose Writer 使用用户原始性格、明确的系统补充、人物行为设定、经历、欲望、恐惧和关系，再结合当前状态、情绪、目的、场景与压力，现场推理口语、动作、心理、回避、隐瞒、停顿和爆发。不得机械翻译性格词，也不经过 Chapter Outline 中转人物语言。

每次进入正文阶段由原受控输入装配重新运行 `.pi/scripts/resolve-story-brief.mjs`，实际打开返回的 Story Brief/Profile 文件，并从磁盘读取章纲、关系/Continuity 和必要 Story State。新分支的 `run_long_prose_stage` 已在内部执行这些读取，外层无需再调用 inspect 重复回传整份材料。上游旧读取不能替代本次读取。旧项目可用有效 Continuity 承担状态输入；第1章初始事实可来自 Story Brief。台账须标明截止章，缺失或落后先交回 Continuity Manager；回看旧章只使用对应历史状态，不注入后文事实。

short-craft-v1的新章按上面的复合入口完成生成、保存和审稿；已有准备通过原preparationId恢复。以下低层步骤仅属于legacy，不在新分支再次逐项调用：

<!-- long-fusion:legacy-start -->
1. 建立本章 story ontology；
2. `prepare_novel_prose_input` 将完整 `prose-generative-core.md` 加入独立正文请求，前三章追加 `opening-prose-generative.md`；每章同时原样装入 `prose-writing-core.md` 第二、五、七、十三节的冲突攻防、强情绪现场、场景升级、回报兑现写法，并返回 `writingKnowledge` 小节读取凭据；没有表达需要或可选学习失败也不能跳过这些固定写法；
3. `generate_novel_prose` 写完整第一稿，通过原 `save_novel_artifact` 的 `proseSource={preparationId, attemptId, sha256}` 引用完整工作稿，保存并回读 `chapter_draft`，不由外层模型重新抄写全文；部分工作单元不作整章保存；
4. 调用 `run_novel_prose_review` 进入独立 Editor worker；它内部调用 `prepare_novel_prose_review`，不要再把 prepare 的完整结果带回外层重复审稿；worker 固定执行轻量 ANTI-AI 终检，实际读取 `prose-writing-core.md` 的 `## 十六、ANTI-AI与高频俗套边界`、Editor 规则和相邻结尾；
5. worker 用当前正文原句支持检查结论，经既有 `record_novel_prose_review` 合同保存；其他 Diagnostic Core 仍按症状选读；不要把整段正文复制进外层 `record_novel_prose_review` 调用；
<!-- long-fusion:legacy-end -->

共同后续：

1. 只有明确影响阅读/事实的实际问题或用户提出具体要求才局部修订。新分支用 `revise_novel_prose(saveResult=true,previousReviewId=原reviewId)` 合并原修订、提交与独立复核；证明上游未变且当前稿仅含绑定局部补丁后，复审检查原问题和修改影响，完整当前稿仍可核对。证明不成立时完整审稿；普通建议不启动此步骤。
2. 已获真实批次启动确认时，采用成功章、更新本域连续性并继续本批下一章；整批完成后核验并直接交付原文，不再弹验收确认。单章和不分卷原路径仍展示后等待。

ANTI-AI 必检不进入第一稿生成上下文，也不能变成第二次重写。没有问题不改；有问题优先删除解释与主题总结、恢复人物专属说法、有限自知、生活表层和关系对象差异。不得统一改成碎句、省略号、故作克制、文艺留白或过度口语。

第一稿完成后按目标篇幅计数。约 3000 字时理想约 2800—3400，低于约 2700 时检查是否概述了关键过程；其他目标按统一柔性比例计算。篇幅偏差是诊断信息，不自动重生成凑数。确需补强时优先恢复已确认因果中的行动、冲突、情绪余波和信息前置，禁止重复心理、同义复述、装饰环境、慢动作或无关新场景。

## 7. Novel Editor

`long / short-craft-v1` 日常首审使用独立worker的紧凑政策，完整正文、确认事实、当前章纲、前章及连续性来源仍须读取和绑定。主要查核心因果、人物动机/知识、用户硬性要求、跨章事实和显著重复空转；可合理推断的小动作省略、普通道具位移及轻微措辞问题只列建议。关键证据、关键物件、伤亡、身份、关系、秘密权限等实质事实冲突仍不可忽略。不为幻想术语联网，不重做规划或扩写审稿长报告。反AI仍检查明显批量模板化或人物表达失真，不将自然表达差异当作必改。

调用 `novel-editor`，输入明确选中的 Draft 或 Revision、已确认 Chapter Outline、同一组 Character Prose Profiles、Continuity 和必要项目事实。

进入 Editor 后通过受控复审入口重新运行 Story Brief 解析器并实际打开其选中的 Profile 文件，同时重新读取本轮正文、章纲与对应时期状态；Prose 阶段刚读过不能替代审稿来源读取。

保留 Round 3 的 STRUCTURAL MISSING / PERFORMANCE FAILURE / HEALTHY VARIATION 三分流、`thesis_dialogue`、`over_self_awareness`、人物阴影保护和多模式 Hook。每次 Review 额外固定执行 `ANTI-AI / VOICE SPECIFICITY` 轴；没有问题时该轴为 pass，不制造 issue。

Editor 必须把正文语言与 Profiles 的表达边界、关系对象差异、防御和有限自知对照，判断台词与动作是否属于这个人物，而不是只给出抽象“像 AI”的结论。Review 保存成功后再路由。

## 8. Novel Reviser

只有 Editor 的确认问题需要正文层修复时才调用 `novel-reviser`。Reviser 保持当前最小充分修订、只修被路由问题、保护人物特定错误与人性阴影的规则，不自行补结构，不自动决定正式正文。

若 Editor 为 pass，则不为走流程强行调用 Reviser。用户可继续审阅当前 Draft。

## 9. 用户正文确认与 Continuity

非批次任务由用户决定何时确认正式正文。已确认启动的整卷正文批次使用下述批次授权采用与整批直接交付。非批次任务中，用户通过自然语言明确说“确定这版”“确定这个草稿”“以这一版为正式正文”或同等明确意思时，该指定 Draft / Revision 即可作为当前正式版本；不增加额外交互确认，不建立自动 Final。

随后调用 `novel-continuity-manager`。事实来源可以是已保存正式正文，也可以是用户明确确认的当前 Draft / Revision，不要求预先保存成 `chapter_final`。Continuity 只记录已发生事实，并保留人物刚犯过的错误、未结情绪、防御状态、冲突后策略变化、欲望暴露、关系判断、关系伤害和尚未支付的后果。

## 返工路由

- 故事候选或 Premise 根本不成立：返回 Story Innovation。
- Story Brief 的长篇发动机或 Profiles 缺失：返回 Story Director。
- 全书阶段因果、结局或跨卷顺序错误：返回 Outline Planner。
- 卷内大事、卷级关系/情绪知识调用或卷末设计错误：返回 Volume Planner。
- 单章结构缺失：返回 Chapter Planner。
- 章纲成立但正文表演失败：交给 Reviser。
- Continuity 缺失或落后：停止当前后续章，先更新 Continuity。

## 确认与保存边界

- 新项目的 Creation Brief 必须由 `confirm_novel_creation_brief` 的交互结果确认；工具未返回 `confirmed=true` 时不得写入 `planning/creation-brief.json`，也不得进入 Story Innovation。
- Creation Brief 的确认只批准开始设计故事候选，不替代后续候选选择或 Premise 确认。
- Premise Contract 必须由用户确认后才能交给 Story Director。
- Story Brief、Character Prose Profiles、内部全书大纲和投稿大纲必须全部保存并由用户确认，才能进入卷纲或章纲。
- 卷纲沿用原有用户确认逻辑；未确认卷纲不能更新正式 Story State。
- 用户明确不分卷时不生成卷纲；已确认人物设定与全书大纲直接作为 Chapter Planner 的上游规划输入。
- 当前卷全部 Chapter Outline 保存并展示后必须等待用户确认启动正文；未获本批次确认不能进入 Prose Writer。单章及明确不分卷原路径按原范围确认。
- Editor 与 Reviser 不自动决定正式正文。
- 非批次正式正文由用户逐次确认；已确认启动的本卷批次按下述范围采用并直接交付整批原文，不新增故事计划确认或自动 Final → Continuity 状态机；现有版本与哈希复核只保护本轮选稿和来源，不能冒充文学验收。
- 聊天输出不等于持久化产物；工具真实保存成功后才能报告已保存。

## 稳定基线

本文件中的阶段顺序、职责边界、上下游输入输出、上述用户回复节点、可选分卷分支和自然语言调用方式是稳定基线。以后可以为提高小说质量更新各阶段内容知识，但不得借知识更新随意改变流程顺序、把职责移给其他 Skill、要求用户点名内部能力、越过回复节点或擅自改变分卷分支。

## 整卷章纲与正文确认边界

分卷长篇先完成当前已确认卷内全部章节的完整章纲并保存，不在成功保存单章后停下，也不交替写一章章纲、一章正文。全部章纲展示后必须等待用户确认启动本卷正文；长篇明确不分卷与显式单章请求保留原范围和原确认路径。

用户实际同意启动后，调用既有 confirm_novel_prose_review，传 batchAction=start、projectId、volume、chapterStart、chapterEnd，完成真实界面批次确认并绑定当前全部章纲版本。取消、沉默、无人值守偏好或章纲修改请求都不等于正文启动授权。章纲变化须重新展示整批并确认。

已批准批次内逐章执行原 Writer、审稿、必要局部修订及复审。新分支正常新章优先 `run_long_prose_stage`，成功章在该动作内用原 reviewId 与原 confirm 合同依据实际批次授权采用；已有稿的独立审稿与合并修订也可依同一授权采用，不再多发一次外层模型仅决定调用确认工具。该采用不表示用户逐章读过正文；继续原 Continuity 职责后再写下一章。真实阻断按现有纠错和来源规则处理，不越过错误章，也不因批次扩大修订权限。

本卷全部完成后展示正文与剩余建议，调用 confirm_novel_prose_review(batchAction=finish, projectId, batchId) 核验本批当前版本并直接导出交付，不再弹验收确认；展示正文原文或可打开的整本文稿后结束，用户之后可直接提出修改，内部压缩摘要不向作者展示。到卷末结束本批，不自动进入下一卷。此例外仅调整成功批次内的逐章等待，不改变前期门禁、审稿判断、事实/版本/范围检查或用户的暂停要求。
