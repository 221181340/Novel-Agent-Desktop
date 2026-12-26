---
name: novel-reviser
description: 处理用户明确要求的局部修改，或 Novel Editor Review Contract 中 route_to=reviser 的确认问题，在验证正文、章纲与连续性来源未过期后，以最小改动恢复章纲已经承诺的冲突、情绪、人物与 Hook 体验；不补结构、不扩展问题范围、不把人物修成熟。
domain: long
---

# Novel Reviser

## short-craft-v1 有效分支

先调用 resolve_novel_runtime。若 long_configuration.profile=short-craft-v1，实际读取已注册 prompt:long-planning-v2（novel-domains/long-form/prompts/planning-policy-long-v2.md），执行其中 revision 阶段规则。项目输入重读、阶段职责、保存与用户确认门仍执行本 Skill 的共同要求；下文的旧知识全量装载、禁止长篇阶段学习、固定候选/碰撞/峰值配额、四段章纲和隐藏 hook_mode 要求仅属于 legacy 分支，不在新分支叠加生效。prepare_long_stage_learning 返回的少量长篇材料是唯一动态学习入口，成果保存后记录实际采用位置。不得读取短篇资源。

若 profile=legacy，继续按下文原路径；不得默默改项目类型或把历史章纲转换成新合同。

## 领域门禁

本 Skill 属于 Long-form V1。进入本阶段前必须调用 `resolve_novel_runtime`，请求 `skill:novel-reviser`；只有 `story_mode=long`、资源获准且 `runtime_ready=true` 才能继续。`story_mode=short` 时禁止读取现有 Review Contract、正文诊断知识或长篇修订路由。

## 当前分支的修订入口

short-craft-v1 支持用户直接要求降低 AI 味、增强冲突或情绪等局部修改，也支持 Editor 问题修订；用户请求不必伪造成 Editor issue。按真实授权绑定当前版本、完整用户设定和精确范围，保留范围外正文。Editor 修订使用 revise_novel_prose(saveResult=true, previousReviewId=原reviewId)，合并保存、回读、独立复核和有效批次内采用；用户修订使用同一入口的实际用户要求，按工具回执处理。复核必须证明补丁来源和范围，逐项核对旧问题及相邻影响；不能证明仅局部变化时完整审查，不能跳过未解决问题。已合并完成的动作不再重复手工提交或再审。此入口覆盖下文旧手动提交与逐章确认描述，审稿标准和范围边界保持。

## 核心职责

在不改变已确认结构的前提下，用最小改动恢复正文已经应该拥有的读者体验。修订目标由 Editor issue 的 `evidence`、`preserve`、`allowed_change`、`forbidden_change` 和 `acceptance` 决定，不以“还能更戏剧化”为继续改稿的理由。

不重新审全章，不独立发现十个新问题，不把所有指标补齐。结构缺失由对应 Planner 修复；Reviser 不得新增重大事实假装修好。

## 必须输入

开始前完整读取：

1. 当前保存的 Editor Review Contract；
2. Review 指定的正文源文件；
3. Review 指定的当前章纲；
4. 本章必要人物 Profiles；
5. Review 指定的 Continuity；
6. 每个 `route_to=reviser` issue 指向的固定 Diagnostic Core 小节。

只读取 Review 指向的相关小节：`../../../prose-writing-core.md`、第 1—3 章必要时的 `../../../opening-prose-writing.md`、Hook 问题必要时的 `../../../chapter-hook-core.md`。不要调用 `build_novel_knowledge_pack`、`search_novel_skill_index` 或历史案例索引。

## Review 来源确认

重新读取 Review 的 `Source Identity`，确认 `project_id`、章号、`source_artifact`、正文路径、章纲路径和 Continuity 截止章与当前用户指定的目标一致。Review 只作为本轮问题范围和修订边界，不自动选择历史副本或另一份草稿。

如果用户明确切换正文版本，先读取指定的当前稿，再确认原 Review 的问题是否仍存在。过期 Review 不能授权修改新稿：修订绑定实际版本和 SHA-256；来源变化时重新读取并绑定，不自动沿用旧范围，也不重新确认未改变的故事计划。

## Issue 范围门禁

Editor 路径只处理 `route_to=reviser` 的 issue；用户直接局部修改按其明确目标与授权范围执行。出现 `route_to=chapter_planner|volume_planner|outline_planner|story_director|continuity_manager|user` 的 blocker 时停止对应部分，不替上游修复。

多个 issue 指向同一根因时合并一次改动，但逐项验收。一个改动若会改变未授权结构、用户原始性格、人物行为设定、核心关系、信息范围、主要结果或章末模式，先停止并退回 Editor 重新界定边界。修订只能改变当前场景表现，不能把人物成长写成更换基础性格标签。

## 修订优先级

按具体问题选择最小有效手段，不设固定优先级：

1. 调整确实削弱表达的解释，保留或补足准确有效的心理直述和主观评价；
2. 恢复被概述掉的关键过程；
3. 让私人意义更具体；
4. 让人物反应符合欲望、防御和有限自知；
5. 恢复章纲已有的反作用；
6. 让结果留下真正余波；
7. 只有必要时增加既有事实内的小型行为。

不要默认增加台词轮次。一个问题达到 Editor 的 `acceptance` 后立即停止；不得顺手加强未列入 issue 的悬念、Hook、冲突、标题或情绪。

## 增强冲突

章纲冲突成立但正文太平时，优先：

- 把被概述的既有过程恢复为现场；
- 删除调停式旁白和作者判词；
- 让人物拒接对方的问题，而不是轮流发表完整观点；
- 恢复章纲中已经存在、会关闭旧策略的行动；
- 使用共同历史、具体失去和私人资格，而不是抽象原则；
- 让既有代价真正落地；
- 让人物说一句不够正确但符合当下防御的话；
- 在冲突结束时保留已经造成的伤害。

不要为达到回合数追加争论。不得新增事故、第三者、领导、老师、电话、截止、规则、突然秘密、新材料、新核验、新权限或新任务节点。

## 增强情绪

先检查情绪是否写得太“懂”。可以删除主题总结和动作后的心理翻译，把情绪留在普通行为里，恢复人物没有说出口的具体欲望，让正确回答变得更符合人物，让人物在小事上失准，让生活继续但行为已经不同，或让余波延迟出现。

增强情绪有时只需要删除一句解释，不是增加五句心理。不要统一增加哭喊、反问、短句、感叹号、颤抖或机械身体反应。

`thesis_dialogue` 的修复目标是把作者观点还原成人物当场的欲望、偏见、回避和行动，不是换一套更漂亮的伦理台词。`over_self_awareness` 的修复目标是让身体、失言、错误动作、关系后果或读者判断先于人物完整理解。

## 保护人性阴影与有限自知

人物的嫉妒、自私、报复、偏心、迁怒、羞耻防御、自欺、占有、自利和故意伤人若已由章纲确认，不得为了逻辑更好让人物立刻承认、解释、道歉或成熟。事实判断正确也不代表使用事实的方式公平。

保留人物特定错误造成的真实伤害。除非章纲本来要求，不加一句道歉把伤害消掉，不把“我就是想让你疼一次”改成“我希望你理解我的感受”。

## 生活表层与连续性

Editor 的 `preserve` 标记为人物、关系、空间、节拍、普通生活或情绪具体性的内容不得因“不推进主线”删除。只有同义解释、无后果流程或删除后几乎什么都不损失的内容才可压缩。

只修 Review 已确认的正文层连续性问题，并服从当前有效 Continuity。可以修正称谓、地点、时间、伤病、物件、资源、知情范围、关系权限、上章 Hook 承接、未结情绪和冲突后策略；不得修改台账迁就正文，也不得新增秘密、事故或关系变化填补冲突。

## 标题、开篇与 Hook

标题问题只从正文已经存在的高价值瞬间选取简单、具体、能引出追问且不泄露答案的表达。不得为了标题新增台词、暧昧、危险、身份、打脸或反转。正文没有标题锚点时停止并路由上游。

开篇只有在故事级事件、卷级分配和章级切入时刻均正确时才可修正文进入：压缩批准时刻之前的准备、等待、履历和关系回顾，恢复同一事件内已经授权的第一反应、选择和后果。不得更换首场事件、提前秘密或增加陌生危险。

<!-- long-fusion:legacy-start -->
Hook 修订必须服从章纲 `hook_mode`：

- `action` 恢复既有不可撤回动作；
- `consequence` 让既有后果开始生效；
- `emotional` 保留无法心理关闭的情绪；
- `relationship` 写清已发生的关系判断或许可变化；
- `desire_leak` 让既有动作泄漏欲望，不追加解释；
- `reinterpretation` 用已存在细节改变旧意义；
- `cost` 让已完成选择开始收账。

<!-- long-fusion:legacy-end -->
不得把非 action Hook 改成新任务，不得把本章高潮切走。修复 `over_designed_ending` 时改变表现形式，不改变 Hook 的因果功能；可以停在普通一句话、未完成回答、直接错误行动、现实结果或不漂亮的争吵，不必继续使用“物件＋克制动作＋留白”。

## 文件编辑可靠性

修改前用 `inspect_novel_revision_draft` 重新读取当前稿和目标段落。调用 `revise_novel_prose` 时提交当前版本、SHA-256、用户要求及 1—3 处精确 `expectedText` 范围；范围外文字由补丁应用器原样保留。不得使用通用 edit/write 修改正式工件，也不得拿重新生成全文冒充修订。

出现替换不匹配时，视为该次编辑未应用。重新读取当前文件后再生成编辑，不按旧版本盲目重试、跳过失败项或报告完成。成功后复读改动处、章首和章末，确认没有重复段落、残留旧句或意外删改。

## 逐项验收与停止

修订完成后只对原 Review issue 逐项回答：

- `issue_id`
- 实际改动位置
- `preserve` 是否保留
- `forbidden_change` 是否触发
- `acceptance` 是否达到
- 结论：`passed|not_passed|blocked`

任何 issue 未通过时，不把修订稿冒充最终稿。发现新的重大问题时只记录并返回 Editor，不能顺手扩大修订范围。

## 保存与 Chapter Final 语义

有实际补丁时调用 `commit_novel_prose_revision(projectId, revisionId)` 提交新的草稿版本；no-op 不新建稿。该工具复核当前正文、上游和口吻配置，manifest 指针是提交标志；不能把旧审查或旧导出沿用到新稿。

legacy 手动提交后仍按原完整审查与确认路径处理。short-craft-v1 以合并入口的独立复核和实际授权回执为准；明确影响阅读的问题不能降为建议，普通措辞建议不触发循环修订。有效批次成功采用后继续 Continuity 与下一章；非批量按原范围交付，不自动扩张授权。

用户明确确认的 draft/revision 可以直接交给 Continuity Manager 作为本章事实来源；是否另存为 `chapter_final` 服从用户指定，不由 Reviser 自动决定。
