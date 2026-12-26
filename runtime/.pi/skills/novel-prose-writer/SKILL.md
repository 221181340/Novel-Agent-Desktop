---
name: novel-prose-writer
description: 根据已确认章纲生成、保存并独立审查长篇章节；已批准批次连续完成当前章后交接连续性，已有准备沿原ID恢复，实际问题才局部修订。
domain: long
---

# 长篇正文控制器

## short-craft-v1 有效分支

先调用 resolve_novel_runtime。若 long_configuration.profile=short-craft-v1，按下文“新分支正常入口”执行。后端从磁盘加载本域 writer-policy-long-v2、当前人物与事实、章纲和必要相邻计划，并在发送给Writer前校验来源、展开引用；外层不重复搬运整份规则和故事材料。长篇自然表达规则已提炼复用短篇机制，运行时仍只加载本域资源。旧知识全量装载、固定候选/碰撞/峰值配额、四段章纲和隐藏 hook_mode 仅属于legacy，不叠加。长篇少量阶段学习仍由原准备流程绑定，不另起学习调用，不读取短篇资源。

若 profile=legacy，继续按下文原路径；不得默默改项目类型或把历史章纲转换成新合同。

## 领域与确认边界

先调用 `resolve_novel_runtime`，使用应用绑定的项目 ID，请求 `skill:novel-prose-writer`。仅 `story_mode=long` 且 `runtime_ready=true` 可继续。不得读取短篇原文、短篇分析或短篇知识，不重新初始化已绑定项目。

必须已有用户确认的创作要求、当前人物档案和当前章纲。章纲决定已确认事件、因果和结果；正文选择台词、心理、动作与叙述实现方式。不能以写法偏好新增重大事实、改写用户人物设定或偷渡后续剧情。

用户原始性格优先；系统补充仅按档案明确的来源使用。依据当前 Profile 与关系、情绪、目的、场景推理言语和行为，不把性格词映射为固定句式。人物资料直接来自 resolver 所选 Profile，不要求章纲中转，不读取全局性格语言语义库。历史 `legacy_profile` 保持等价事实读取；新档案缺少必要事实则返回上游补齐。

`genre_ontology`、`story_ontology`、`pov_private_want`、`emotional_subtext`、`relationship_tension`、`dialogue_need` 仍为可选：字段缺失时依据现有事实推断，不报错，不要求批量重写历史项目。

## 新分支正常入口（short-craft-v1）

1. 已批准整卷内的新章，直接调用 `run_long_prose_stage(projectId, chapter)`。后端从真实批准记录读取章纲哈希、原篇幅目标和稳定动作ID；用户明确变更篇幅时，先沿原章纲变更流程更新已确认目标，再传 `targetChars`。没有已确认目标就使用用户已有要求，不临时猜一个数字。非批次任务提供已确认参数并保持原范围。
2. 该动作已经执行来源重读、准备、独立Writer、逐字保存与回读、独立Editor，以及既有授权范围内的采用。不要再另调inspect、prepare、generate、read、save、record来重复这些步骤。工具返回的审稿状态决定后续，保存成功不等于审稿通过。
3. 已有preparationId或工作稿时沿原ID调用 `generate_novel_prose` 恢复，不能为切换入口另起Writer。有效批次内该兼容入口也会连续保存、独立审稿和授权内采用；只有明确只看工作预览时传 `saveAndReview=false`。网络结果未知时核对已有记录，不换ID购买同一章。
4. 只有已保存稿待审时直接调用 `run_novel_prose_review`。不要先prepare_review再手写record；独立Editor自己读取完整正文、人物、事实和相邻结尾。每章的反AI诊断在这一次审稿里按实际读者问题进行，不另加一次反AI模型，也不在首稿逐句执行终检清单。
5. 实质问题才用 `revise_novel_prose(saveResult=true, previousReviewId=原reviewId)`。原选区权限保留，提交后按证据进行定向或完整独立复核；普通建议不生成修改任务。采用成功后执行原Continuity，完成前不写下一章。没有批次或自动采用授权时沿原确认流程。

`inspect_novel_prose_inputs` 和 `prepare_novel_prose_review` 保留为诊断工具；本分支默认只返回绑定，确需人工检查原文时传 `includeMaterial=true`。外层不需要把素材重新送给Writer。旧控制器调用record时，兼容入口会执行或恢复真实Editor，不采用其手写pass。

<!-- long-fusion:legacy-start -->
## legacy 分支的低层生产入口

仅当profile=legacy时执行本节，不与上面的新分支连续重复执行。

1. `inspect_novel_prose_inputs(projectId, chapter, isFinal)`：受控 resolver 实际回读当前 Story Brief/Profile、章纲、状态与前章内容；第 5 章起 Continuity 必须明确截至紧邻上一章，缺失、落后或矛盾都停止。旧项目可使用有效 Continuity 承担状态，不虚构 Story State。回看旧章时读取对应历史台账，禁止后文状态泄露；前章 draft 须有台账记录的用户确认及准确来源。检查用户指定版本是否与结果一致，不能将旧会话读取当作本次输入。
2. `prepare_novel_prose_input(projectId, chapter, version, isFinal, expectedOutlineSha256, targetChars, expressionNeeds?)`：`expectedOutlineSha256` 使用上一步当前章纲哈希。目标篇幅优先采用本轮明确要求，其次采用确认规划；不要临时建立与用户要求不同的篇幅。
3. `generate_novel_prose(projectId, preparationId)`：使用当前用户所选模型、新建无工具消息执行独立生成，不在外层会话写第一稿。生成前后都会复核最新输入和资源哈希。大章按真实模型容量拆为技术单元；返回 `working-segment` 时使用同一 preparationId 继续，直到 `working-draft`。技术边界不改文学章节，不另加悬念、总结或高潮；不能把部分单元当完整章保存。已绑定单元不因换模型重划分。
4. 回读工具返回的工作稿，调用既有 `save_novel_artifact(artifactType=chapter_draft, projectId, chapter, version, proseSource)` 保存同一正文。`proseSource={preparationId, attemptId, sha256}` 原样采用完整 `working-draft` 的返回值，不再把全文抄入 `content`，两者不得同时提供。保存入口在原项目锁内复核完整生成记录、工作稿哈希与当前上游，逐字节保存；部分单元、失败尝试或过期输入不能保存。回读成功才报告已保存。工作稿不是正式稿，只有用户确认后才能另存 `chapter_final` 并交接连续性维护。
5. 调用 `prepare_novel_prose_review` 交接 Editor。每章固定完成轻量 ANTI-AI / VOICE SPECIFICITY 检查，使用返回的规则、完整稿、Profiles、状态和相邻结尾。通过 `record_novel_prose_review` 保存带原文依据的结论；无问题不改稿，有确认问题才交给修订。

<!-- long-fusion:legacy-end -->

工具不可用、版本不符或必需人物事实缺失时明确停止，不开放 Shell、任意路径读写或用普通聊天生成冒充新入口。工作稿仍由现有保存协议接管，不能把工具返回成功误称为用户已验收。

卷纲确认产生的 Story State 是卷末规划，受控输入会排除它；不要从外层上下文重新塞回事实。第一章使用 Story Brief 的开篇事实，后续章节使用已确认正文的当前连续状态。纯正文的 Story State 必须与当前章节截止点一致；卷级规划不能替代缺失台账。

## 表达与学习

正文执行时可用“题材期待＋反常事件＋符合人设的人物反应＋新的未完成问题”核对读者动力；它只是一项检查框架，不是统一句式、动作配额或强行反转规则。

正文落地时检查第一句、第一段、第一屏、场景出口和章末是否兑现本章已确认的读者动力；这不是固定结构或长度配额。

表达需要来自用户原话、可定位的编辑问题或本章实际需要，最多 6 条。笼统“AI 感”不能自动翻译成“抽象过多”。没有具体需要可以不学习。

<!-- long-fusion:legacy-start -->
每章独立正文请求完整加载 `prose-generative-core.md`，第 1—3 章追加 `opening-prose-generative.md`。固定生成规则不依赖表达需要，不压缩进可选建议。章纲决定必须埋下或推进什么伏笔，正文决定其具体表现。

每章还从 `prose-writing-core.md` 原样装入第二、五、七、十三节：冲突攻防、强情绪现场、场景升级、回报兑现。准备结果的 `writingKnowledge` 给出实际小节、行号与哈希；缺节停止，不用概括建议替代。这些是按场景使用的写法，不是争吵次数、情绪强度或回报种类配额；ANTI-AI 和编辑诊断仍不进入第一稿。

准备工具只允许本域学习知识，压缩为最多 4 条、总计约 800 字的可选决定；重复、无关或不够保真的决定可以不选。实际正文模型不接收完整知识库、历史聊天、候选比较或诊断清单。不重新学习全部作品。

<!-- long-fusion:legacy-end -->
心理直述、主观评价、对白、动作、概括、留白和强烈情绪都允许；不规定动作密度、每段压力、身体反应或情绪立即改变行动。人物知情、关系、既定结果和来源原创性边界仍须保留。

## 失败与修订

`length`、取消、网络中断或空响应不能当作完整稿；保留尝试及已知/未知费用，不自动无限重试。篇幅偏差是诊断信息，不用反复生成凑数。

只有用户要求或存在可定位问题时才启动修订；每章审查仍为必经步骤。先用 `inspect_novel_revision_draft` 读取当前稿，再用 `revise_novel_prose` 绑定版本、哈希及1—3处精确范围。新分支按上面的合并修订入口，集中处理本轮实质问题，普通建议不循环润色；legacy沿原单轮自动局部修订及commit入口。允许no-op或返回规划修改，保留父稿与范围外文字。旧审查与旧导出不能证明新稿通过，实际修订后仍须必要独立复核。不能用再次生成替代修订。

已确认启动的整卷批次内，成功章保存与审稿后沿原confirm_novel_prose_review采用，再交接Continuity并继续下一章，不逐章等待。整卷完成后核验并直接交付原文，不再弹验收确认。显式单章和不分卷旧路径仍按原确认范围执行。没有真人盲读，不宣称“真人感已解决”。历史说明位于 references，仅供维护者追溯，不属于正文或编辑模型输入。

## 本卷批次入口

整卷章纲全部完成并展示、用户实际同意开始正文后，使用confirm_novel_prose_review的batchAction=start与projectId、volume、chapterStart、chapterEnd记录真实批次启动确认。成功章仍传reviewId沿原校验采用，记录批次依据而非逐章真人阅读；本卷全部完成后用batchAction=finish、projectId、batchId核验整批当前版本并直接导出交付，不再要求验收；展示原文或可打开的整本文稿后结束，用户之后可直接提出修改。没有有效批次授权不据此跨章，取消或版本变化须回原确认门；阻断、修订权限、连续性及卷末停止边界不变。
