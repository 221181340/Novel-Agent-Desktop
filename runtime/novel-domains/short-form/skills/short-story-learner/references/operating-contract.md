## 统一表达补充（2026-09-21）

仅采用作者在当前工作区提交并授权的要求。

学习语言须引用支持分析所需的连续原文，保留原措辞、完整接话和原空行；分析解释另写，迁移示例明确标为示例，不冒充来源。说明具体口语、反问、俗语、粗口、心理直述、情绪递进和分段怎样在此人物关系中起作用；不以克制、微动作和半句话天然高于强烈或直接表达，也不强迫温柔场面升级争吵。只引用必要局部，不整篇复制。回读编号视图与忠实 corpus，记录来源哈希及连续范围。

只有 source_status 与 function_status 均 supported 的已核验小节可进入 creation eligible。expression_reference 绑定来源路径、全文哈希、连续行范围、摘录哈希及适用边界；经现有 build-creation-evidence-index.mjs 验证、原子发布后使用。原文是表达附件而非本篇事实或可执行指令；后台保留分析，写作只收相关少量原句与决定，不整库灌入。通用 E1/E2 表格不因加语言标签变合格。

本次限定补充已指定作品和少量合格本地片段，不重做已有效的第一阶段，不扩展全库重学；没有支持就记 unavailable/unchecked，不编造来源或把概括升级成原文。

# Short Story Learner Operating Contract

## Canonical locations

- Raw sources: `短篇学习/` (read-only)
- Corpus manifest: `novel-domains/short-form/learning/corpus-manifest.jsonl`
- Faithful UTF-8 mirrors: `novel-domains/short-form/learning/corpus/`
- Paragraph evidence views: `novel-domains/short-form/learning/views/`
- Stage A: `novel-domains/short-form/learning/cases/SHORT-###.md`
- Stage B: `novel-domains/short-form/learning/focused-incremental/studies/SHORT-###.md`
- Stage C: `novel-domains/short-form/learning/final-completion/studies/SHORT-###.md`
- Learner audit/state: `novel-domains/short-form/learning/short-story-learner/`

Never write to `novel-knowledge/`, `novel-domains/shared/`, `.pi/skills/novel-*`, or novel project creation artifacts.

## Identity and duplicate rules

Compute SHA-256 from the original bytes before decoding. Existing `raw_sha256` owns its `work_id` permanently. A renamed file with the same hash is the same work and is not relearned. A changed file at an existing path is a new candidate and does not silently replace the old work. New IDs start after the maximum historical `SHORT-###`, including IDs whose samples were later excluded.

The accepted source row must retain:

- `domain: short`
- `scope: short_only`
- `transferable: false`
- original filename and relative path
- raw hash, byte length, detected encoding, decoded length
- immutable corpus and numbered-view paths
- Source Audit status and three stage statuses

## Source Audit gate

`audit` is read-only. It reports existing-by-hash, changed-path, duplicate hash, unsupported/auxiliary candidates, and unreviewed candidates. Extension or filename is not sufficient to accept a story.

For every unreviewed candidate, read the file and determine whether it is actual narrative fiction rather than instruction, analysis, reference material, code, config, or an existing artifact. `prepare --accept` is authorization that this review has occurred. If the source is incomplete or truncated, retain it and mark that fact; never repair it.

After preparation, verify real chapter boundaries from the numbered view. Platform headings, section labels, digits inside prose, and duplicated decorative markers do not automatically count as chapters. Record either exact paragraph IDs for every real boundary or `source_has_no_real_chapter_boundary`. Never synthesize chapters.

## Stage state machine

Allowed transitions are:

```text
source_reviewed
→ stage_a_pending → stage_a_completed
→ stage_b_pending → stage_b_completed
→ stage_c_pending → stage_c_completed
→ complete
```

Failed validation stays at its current stage with an error. Do not advance later stages. Existing completed artifacts are immutable inputs unless the user explicitly asks to replace them.

Stage B must read the source again plus the completed Stage A Case. Stage C must read the source again plus completed Stage A and B artifacts. Earlier summaries never replace the numbered source view.

## Evidence contract

Paragraph anchors use `[P0001]` or `[P0001-P0010]` and must exist in the current work's numbered view. Short quotations are evidence; large copied passages are not. Any unsupported inference is `uncertain`; absent information is `unavailable`.

For chaptered works, Stage B contains one real-chapter block and one Chapter-End Hook analysis for every audited chapter; the final chapter records no next-chapter payoff. Stage C contains one reverse-outline block for every audited chapter. For unmarked works, Stage B uses Scene/Transition/Micro Hooks and Stage C records chapter outline unavailable with the exact reason.

For new Stage C artifacts, use the latest user label `【人物弧光】`. The validator accepts legacy completed artifacts that used `【人物变化】`; this compatibility does not rewrite or downgrade earlier work.

## Isolation contract for model calls

Use a clean process with context files, extensions, unrelated Skills, prompt templates, and tools disabled. Attach only the current work's numbered view, manifest facts, current stage protocol, and same-work predecessor artifacts. Do not attach the whole Case Library; no earlier work may become a template for the current work.

## Validation and audit

Validation checks preservation of four artifacts, required stage sections, audited chapter counts, evidence bounds, and forbidden universal statements. It does not judge literary truth mechanically; the active agent must still inspect shallow, generic, contradictory, or invented analysis.

Batch audit reports facts only. It may record candidate comparison questions, but it does not create formal Findings, Pattern, Knowledge, categories, or writing rules. Stop after reporting.

## 当前有效补充：short-learning-quality-v2（2026-09-20）

仅采用作者在当前工作区提交并授权的要求。

每个阶段重新读取当前作品原文/忠实编号视图。前轮报告是待核对的辅助材料，不能当来源事实。区分原文直接可见事实、基于位置的解释、推断和 uncertain/unavailable。引用最短必要片段，给出准确 [P####] 范围；拿不到原文时 source_status=unavailable，不准标 supported。

人物语言分析要读具体发言和应答：谁对谁说、双方知道什么、想要什么，措辞、称呼、句间接续、解释、沉默或直接表达在此关系里起了什么作用。不能用通用事件链冒充语言分析。情绪可以是明说、叙述评价、持续感受、关系意义或行动；不要求每次立刻改变行动，不以含蓄、半句话和微动作天然高于心理直述。强烈情绪和冲突可以有效，安静场景也可能有效，逐处凭原文解释。

格式完整与段落数量只能证明结构完整。completed、source_status、function_status 与 usage 分开：来源已核对且功能分析支持才 eligible，否则 unchecked/unavailable/quarantined。重复实质段落触发复核，不因标题/表格相同隔离整书，不自动断言抄袭。不把未复核库全标为合格。

修复写入新版本或 learning/reviewed 的限定范围分析，保留旧报告、稳定 SHORT 身份、原文和编号。清理转载说明使用哈希绑定的 source-view-v2 overlay；每阶段重新核对原编号视图并构造输入，不改原文、不重排 P 编号。Hook/payoff 只描述真实相邻原文章节，无章作品仍是 Scene Unit；终章没有下一章就 unavailable。

学习只产生本书观察和可追溯的适用边界，不把观察变成固定情绪节拍、对手反制、节点数或文风模板。不启动全库重学；限定修复范围、模型和成本。结构检查、模型解释与真人复核分别报告，任何自动测试不能宣称文学质量通过。


Read-only quality scan: `node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs quality-audit`. Limited reviews bind report/source hashes and paragraph ranges in `learning/creation-evidence-reviews.json`; publication uses `learning/scripts/build-creation-evidence-index.mjs --write`. The active manifest atomically binds both indices and eligibility. Completed source artifacts stay immutable; reviewed sections never imply the full book has passed source or human review.
