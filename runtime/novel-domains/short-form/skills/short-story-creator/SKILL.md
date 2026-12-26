---
name: short-story-creator
description: Create or revise a story_mode=short project through its confirmed stages, using relevant eligible evidence only when useful. Never learn new books or use long-form resources.
metadata:
  domain: short
  scope: short_only
  transferable: false
  version: "2.4.1-batch-action-recovery"
---

# Short Story Creator

Call `resolve_novel_runtime` with the application-enforced project_id and `skill:short-story-creator`. Continue only for story_mode=short, runtime_ready=true and allowed resources. Never fall back to `.pi/skills/novel-*`, `novel-knowledge/**`, long premise/profile/volume contracts or shared writing cores. Do not invoke the learner during creation.

Read [workflow](../../workflows/SHORT-CREATION-WORKFLOW.md) and the current stage in [call map](../../learning/SHORT-CREATION-CALL-MAP.md). The resolver, these exact paths and registered tool schemas are the discovery boundary; do not search implementation source or scan the workspace for contracts.

| Stage | Prompt | Artifact |
|---|---|---|
| Direction | [story-direction](../../prompts/story-direction.md) | short_premise_contract via save_short_premise_contract |
| Full outline with reader lead | [full-outline](../../prompts/full-outline.md), then [story-lead](../../prompts/story-lead.md) | short_full_outline; standalone lead is synchronized by the saver |
| Chapter outline | [chapter-outline](../../prompts/chapter-outline.md) | short_chapter_outline |
| Prose | [prose](../../prompts/prose.md) | short_chapter_draft |
| Revision | [anti-ai-review](../../prompts/anti-ai-review.md) | revised current draft |

## Current planning contract

Genre, social setting, relationship history and plot devices come from this project's confirmed brief and open creative choices. Commercial pacing and emotional density do not imply a particular romance subtype or a prescribed moral lesson. When learning returns no relevant material, continue independent story design within those choices. Tool provenance, receipt and permission rules govern the workflow; do not turn them into actions that the fictional characters must perform.

Direction uses the complete user submission and the default creative requirements in story-direction.md, loaded by confirm_novel_creation_brief as direction_instructions. Fill blank or delegated settings within the candidates; choose a platform at random only when the user has not supplied one. Keep only explicitly reserved decisions open. Submission starts directions without a requirements dialog; candidate selection and later confirmation gates remain unchanged. Do not import later writing or review requirements as a plot template. For lead and prose expression, use [writer-policy-short-v3](../../prompts/writer-policy-short-v3.md), with explicit single-story preferences taking precedence. Do not bulk-edit historical briefs or claim user acceptance.

When developing a confirmed romance or romance-reversal direction into a story, choose pace, emotional intensity, plot devices and the role of external events based on this specific project. Quiet intimacy, daily life, high conflict and reversals are all available. A craft suggestion does not become a requirement unless the user requests it.

New direction saves and new full/chapter outlines use short-planning-v2. Older files remain readable; edit into a new version. Form the story independently from confirmed inputs first. Cases can clarify a real problem; approved continuous original excerpts preserve wording and paragraph breaks to teach expression, never supply characters, distinctive language, event chains or scene combinations for this story, and never supply this story's facts or copyable dialogue. World context is not a positive device whitelist: ordinary facts follow setting and common sense; explicit prohibitions and high-impact facts still bind.

Before prose, bind one focal character's name, role, gender/pronoun and point of view in the confirmed brief and premise. Do not infer pronouns from a name or switch 他/她 between planning artifacts and prose; if the user left gender open, make one explicit consistent choice upstream.

Follow the workflow's stage sequence and confirmation gates. Use the existing full-outline and chapter-outline formats to hand off the story. Let the actual story determine rhythm, scene structure, titles and stopping points. A chapter may end with a hook, a quiet change or a completed moment. Preserve the user’s explicitly requested effects, story facts and approved scope.

Use controlled `retrieve_short_evidence` with command retrieve-full-outline or retrieve-chapter-outline, project/chapter/version/final/query and independent `learning=enabled|disabled`. CLI equivalent: [retrieve-evidence.mjs](scripts/retrieve-evidence.mjs) with `--policy short-planning-v2`. Concrete query must bind current inputs; generic empty queries and forged receipts remain errors. All controlled search, read, planning, prose preparation and save validation use the project-bound published short learning release and its catalog authorization. The active evidence snapshot supplies immutable source identities and historical review states; it is not a separate retrieval authority. Explicitly authorized historical records can remain quarantined in that historical snapshot; never rewrite their review state or filter them out solely on that old field. Missing or corrupt active metadata fails closed. A stage-completed report is not automatically eligible. Receipts bind the release, catalog, authorization and index version; changed or missing bindings require fresh retrieval.

There is no minimum evidence or work count. Select by actual relevance and deduplicate canonical spans; do not force coverage. Explicit noRelevantEvidence and continue-without-learning are valid. Read selected evidence and submit each decision through `save_novel_artifact.shortLearningDecisions`: evidenceId, adopt/retain/not-applicable, reason. Not adopting all evidence is valid. Adopted Hook requires its real same-work payoff; scene and chapter pairs are distinct. Keep audit records outside the story text. Preserve project/input/index hashes and receipt consumption.

## Learning selection

Prefer web research for genre, platform and background information, then create independently from the complete user requirements. Local learning is low-priority and optional; default to no local materials without requiring a reason. Only when deliberately using the project-bound release, select eligible units by actual relevance. Preserve qualification and source mapping; never send the full library or copy its stories.

## Prose and revision

批次执行、集中修订和完成条件只按 [workflow](../../workflows/SHORT-CREATION-WORKFLOW.md)，输入、预览与错误恢复按 [prose](../../prompts/prose.md)。本节负责当前材料选择和参数绑定，不重复执行组合工具已完成的动作。

`catalog_sha256` 必须逐字复制本次目录的完整64位值，不能使用 checkpoint 的16位指纹、自己省略或补齐。`scene_anchor` 必须逐字取自当前章纲，修订需求使用返回的 `revision_instruction` 原文。

Relevance includes emotional stance and relationship, not just the same rebuttal function. In each selection reason distinguish what language relation transfers from what does not: an already-decided calm exit does not determine the voice of someone currently threatened or humiliated. Derive the present voice from the confirmed people and pressure. Do not turn every sharp or hurt reaction into a rational demand for evidence merely because an example does that.

Check persisted checkpoint. On first entry, after compaction or fingerprint change read confirmed brief, selected premise, lead and full outline. Always read current outline, previous chapter result and non-final next outline. Before selecting expression knowledge, establish who is present, what each person wants and already knows, what pressure or response is happening, and which result this chapter must reach. The outline gives the events and boundaries; it does not supply the dialogue, inner voice or scene prose.

Call `inspect_novel_prose_inputs` for this chapter. When it returns `shortLearningSelection`, the project has a bound version of the integrated learning results. Read the candidates' **complete_expression_reference**, including the exchange, narration/psychology, changed situation, followthrough and use boundary; do not select from IDs, previews or matched words alone. Select the few whole examples that teach the present scene. If the first bounded catalog misses the relevant historical or recent expression, rerun the same inspect tool with learningQuery describing the current people, emotional pressure and language need. Read its fresh complete examples, then submit the returned query and catalog_sha256 together in shortLearningSelection. A published result found by a separate search cannot be submitted against an unrelated catalog; use this controlled refinement rather than substituting a worse-fitting example or rebinding the whole release. No extra learning model call is needed. In each existing `reason`, explain the specific language relation in the example, why its conditions fit the current people and situation, and how it helps express the confirmed event. Use an exact continuous current-outline phrase as `scene_anchor`. Do not merely write “加强冲突/制造爽点”, prewrite the character's lines, or impose the same rebuttal on every character. Consider small releases in a reply, regained initiative or a concrete gain as well as the chapter's major payoff; repeated cheering or insults without a changed interaction do not create additional results.

Submit the returned `catalog_sha256` and selected `unit_id/scene_anchor/reason` through `prepare_novel_prose_input.shortLearningSelection`, together with `expectedOutlineSha256`. An empty selection requires `no_relevant_reason`. The backend delivers the **complete selected material and its purpose** with current facts and scope, and creates the save-binding receipt. Do not run the old retrieval/compiler again for the same packet. Use the current packet budget and preserve complete examples.

When `shortLearningSelection` is absent, proceed directly to `prepare_novel_prose_input` without local learning. The backend binds the real story inputs and creates the current save receipt. Only supply learningQuery to inspect when deliberately requesting optional local examples; absence of a catalog never requires another retrieval route. Never fall back to long-form knowledge.

When a unit returns `source_context.status=bounded_continuous_source_windows`, read its attached cited paragraphs and bounded surroundings before selection. Use the exchange across paragraphs to understand expression, not as this story's facts or copyable wording. If source context is unavailable or `analysis_only_no_expression_window`, use the analysis only and do not claim to have read original prose. The runtime receipt records index hits, complete-body reads, source snapshot hash and selected source-window count.

Submit the selection with `prepare_novel_prose_input(generateAndSave=true)` inside the approved batch. Writer receives the complete effective policy, current facts/scope and selected examples in fresh context with optional research tools; it derives this story's expression without copying examples. Do not send the whole Skill, all reports or session history. Changed planning, eligibility, policy or source hashes invalidate preparation; recovery follows prose.md.

Read anti-ai-review only after a complete draft; include it in the existing full Editor review for every chapter. An actual diagnosed issue or user request triggers revision, not the initial review. `inspect_novel_revision_draft(userInstruction=the actual diagnosed problem)` → read its fresh revision `shortLearningSelection` → submit matching selections through `revise_novel_prose(saveResult=true)` binds exact version/hash and selected spans and commits through the existing native revision saver with readback. Use the returned `revision_instruction` verbatim as `userInstruction`, with the same returned query and catalog hash; even a shortened paraphrase invalidates this revision catalog. If the requirement changes, inspect revision again. Never replace a revision catalog with a prose catalog after a rejection. Omit saveResult for preview, then use `commit_novel_prose_revision`; never revise an unsaved working result as if it were the current draft. No-op is valid. Story or ending changes return to planning. The effective independent writer policy is read from prompts/writer-policy-short-v3.md and hash-bound to the actual request. Use local patches by default; scene mode requires a user-confirmed bounded scene (up to 12000 characters), preserves every outside byte and records before/after diff. No model-controlled confirmation flag. Structural changes return plan-change-required.
