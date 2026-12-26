---
name: novel-learner
description: 完整顺序阅读训练小说，在连续语义学习中同步生成轻量章节索引，统一完成故事阶段、层级分类与关键章仲裁，保留关键章精拆和前三章超级深拆；单书只写可追溯机制证据与观察，归一化主分类每五本编译带分支范围的跨书规则并建立 Skill 隔离索引。
domain: long
---

# Novel Learner

## 领域门禁

本 Skill 与现有全部 Prompt、Schema、索引和产物路径均属于 Long-form V1。CLI 预留统一参数 `--learning-domain long|short`，省略时为 `long`。当前 `short` 学习管线尚未注册；传入 `--learning-domain short` 必须在读取样本和写入任何产物前失败，禁止回落到 `novel-knowledge`，也禁止自动写入 `shared`。

## 固定原则

- 全文必须按原书顺序完整阅读，不能抽样或只读关键章节。
- 连续语义学习在同一次原文读取中同步生成每章轻量索引；普通章节不再进行第二轮完整 Deep 分析。
- 语义完成后只调用一次故事与仲裁任务，同时形成自然阶段、主线因果、人物弧、关系弧、读者情绪、阶段兑现和关键章候选；最终名单由本地程序按原预算、覆盖和去重规则确定。
- 故事与仲裁完成后必须按已验证的全书结构自动生成一个宽口径 `primary_category`、零个或多个 `auxiliary_categories` 以及 `tags`；豪门总裁、校园言情、职场言情、悬疑言情属于现代言情辅助分支，不能作为主分类。任一字段缺失时不得进入完成状态。`compatible_categories` 只作为旧数据兼容别名，不再作为新学习契约。
- 普通关键章预算仍按 `round(6 + 8 * log2(1 + 有效字数 / 10万))` 计算，限制为 8 至 48 章；前三章不占预算，不可替代的新机制最多额外溢出 8 章。
- 入选关键章重新读取完整原文，在同一次分析中完成章节结构、逐场景变化、选择与现实代价、冲突、信息差、反转、伏笔、情绪、正文声音、成功/失败机制、修订、成立条件、失效边界和反抄袭要求。
- 前三章继续重新读取完整原文。逐章、逐场景、正文微观、程序统计、编辑审稿、三章组合、机制证据、失败、修订、观察和不发布判断的内容、深度、流程及专项产物不压缩。
- 单书综合只调用两组：综合A生成 `book_synthesis.json`；综合B只编译有真实高价值证据的单书观察。
- 单书知识真源只有 `mechanism_evidence.jsonl`、`single_book_observations.jsonl`、`knowledge_gaps.jsonl`。单书不得发布正式跨书规则。
- 不强制覆盖17个知识域。知识缺口只由五书跨书编译器确实缺少必要证据时，或写作 Skill 实际检索发现不足时记录。
- 旧分类在编译和索引时通过确定性视图归一化，不批量改写既有单书产物；历史上已达到五本的归一化主分类进入同一幂等里程碑队列。
- 同一归一化 `primary_category` 每累计五本完成作品，跨书编译器只读取各书机制证据和单书观察，生成或更新 `master_rules.jsonl`、`rule_evidence.jsonl`、`rule_history.jsonl`。五本证据共享同一辅助分支时，规则必须保留该分支范围；只有真正跨分支时才能发布为主分类规则。
- 跨书规则 Prompt 使用确定性编译视图：保留累计全部高价值单书观察及其显式引用的全部机制案例；全量规范证据仍逐条执行追溯性预检并留在本地真源，不得任意截断字段或按篇幅随机抽样。
- 机制证据允许 `single_scene`、`multi_scene`、`chapter`、`cross_chapter` 四种跨度。多场景案例必须列出真实 `scene_ids` 并指定一个 `anchor_scene_id`；场景 ID 只用于来源追溯，不限制新小说复用机制。
- 正式规则只保存一份。Skill 不保存规则副本；本地程序按路由字段生成独立索引。
- 每次模型原始响应和 Token 元数据必须先保存。JSON、Schema 或任务级校验失败后停止；不补写事实、不跳过错误、不自动完整重跑。
- 模型按任务自动路由：`semantic_unit` 使用 `openai-codex/gpt-5.6-luna` 和 `xhigh`；故事仲裁、关键章、前三章与两组综合使用 `openai-codex/gpt-5.6-sol` 和 `high`；正式跨书规则写入单独使用 `openai-codex/gpt-5.6-sol` 和 `xhigh`。不得用当前对话模型或全局 CLI 参数覆盖任务路由。
- 每次调用显式携带 provider、model、thinking、ordinary-thinking、critical-thinking，并在调用前检查完整 Prompt 的上下文预算；只允许使用已有确定性压缩视图，禁止截断学习字段或补写事实。
- 模型之间不共享聊天历史；只通过已验证的语义、轻量索引、关键章、开篇和综合产物交接上下文。
- 旧流程书籍保持原文件不动。2.0.0 状态机拒绝恢复旧版本书籍，避免清空或重跑既有学习产物。
- 需要在指定书完成并执行规则聚合检查后先审核、再学习下一本时，使用监督器参数 `-StopAfterBookId <book-id>`；监督器必须等待该书学习命令完全退出后停止，不能仅凭单书状态提前切书。

## 命令

```powershell
npx tsx .pi/skills/novel-learner/scripts/cli.mjs learn "小说.txt" --book-id B0001 --primary-category 现代言情 --auxiliary-categories 豪门世家,先婚后爱 --tags 重生,打脸
npx tsx .pi/skills/novel-learner/scripts/cli.mjs resume B0001
npx tsx .pi/skills/novel-learner/scripts/cli.mjs status B0001
npx tsx .pi/skills/novel-learner/scripts/cli.mjs calibrate-opening "learning-sources/小说.txt" --book-id CAL-OPENING
npx tsx .pi/skills/novel-learner/scripts/cli.mjs aggregate
npx tsx .pi/skills/novel-learner/scripts/cli.mjs repair-completed
npx tsx .pi/skills/novel-learner/scripts/cli.mjs reindex
npx tsx .pi/skills/novel-learner/scripts/cli.mjs pack --target-skill novel-chapter-planner --task "误会揭露后产生现实损失" --writing-problem "只有解释没有行动后果"
```

## 阶段与核心产物

1. 切章、编码、SHA256 与固定语义批次计划。
2. `semantic_units.jsonl` 与 `lightweight_chapter_index.jsonl` 同批生成。
3. `story_focus_analysis.json`、`story_arc_cards.jsonl`、`focus_selection_manifest.json` 和 `deferred_focus_candidates.jsonl` 在统一仲裁阶段生成。
4. 全书结构分类写入 `metadata.json`；作品只保存一次，主分类、辅助分类和标签共同参与检索，旧 `compatible_categories` 与辅助分类保持同值以兼容已有程序。
5. `focus_chapter_cards.jsonl`、`focus_scene_cards.jsonl` 与规范化机制证据由入选关键章全文精拆生成。
6. `opening_*` 保持前三章超级深拆的专项职责；专项机制和观察同时汇入单书知识真源，不发布决定写入 `opening_non_publication_decisions.jsonl`。
7. 综合A写 `book_synthesis.json`；综合B只新增有多案例支持的 `single_book_observations.jsonl`。
8. 完成前由本地程序校验分类、开篇专项合并和不发布产物，再生成 `skill-indexes/<skill>.jsonl`。

轻量章节索引至少包含：

```text
chapter_id, chapter_function, main_goal, key_choice, direct_result,
actual_cost, state_change, reader_emotion, reader_payoff,
new_information, remaining_question, next_read_driver, focus_tags
```

每条机制证据必须包含用户指定的案例定位、证据跨度、真实章节/场景 ID、路由、适用任务、写作问题、条件、机制链、选择、现实代价、状态变化、读者效果、成功信号、失效边界、验收问题、反抄袭、证据位置和可靠度字段。

## Skill 调用链

本地索引使用 `primary_skill`、`secondary_skills`、`target_skills`、`knowledge_domain`、`applicable_tasks`、`category_tags`、`story_stage`、`relationship_stage`、`scene_types`。

写作 Skill 运行时先调用 `build_novel_knowledge_pack`，按主分类、辅助分类、标签、当前任务和知识域，从自己的索引组合召回少量正式规则、单书观察、成功案例、失败/挑战/边界/修订案例和验收问题；相关候选充足时必须保持知识类型与来源作品多样性。明确依赖时才允许跨 Skill，并记录原因、规则 ID 和案例 ID。实例化、应用、编辑结果与人工反馈通过 `record_novel_knowledge_application` 写入使用记录。

强情绪章节调用知识包时可传 `strongEmotion=true`，并按需选择 `emotional_debt`、`personal_trigger`、`sacrifice_betrayal_contrast`、`relationship_wound`、`humiliation_payoff`、`regret_payoff`、`dogblood_escalation`、`inner_outer_conflict`、`emotional_carrier`、`emotional_choice`。这些维度只提高相关性排序，不增加知识包条数，也不得为了字段覆盖塞入无关知识。

知识包只能复用机制、变量槽、成立条件、失败边界和验收问题，不能复制原作人物、专名、台词、完整事件链或场景顺序。
