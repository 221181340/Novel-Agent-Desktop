---
name: short-story-learner
description: Audit newly added short-story source files, preserve stable SHORT IDs, and complete the validated three-stage short-only learning workflow into traceable Case artifacts. Use when users add excellent short-fiction samples or ask to resume, audit, or validate short-story learning. Do not use for writing fiction, classification, Pattern/Knowledge compilation, or long-form learning.
metadata:
  domain: short
  scope: short_only
  transferable: false
  version: "2.1.0-unified-expression"
---

# Short Story Learner

Learn each real short-story source independently and preserve a cumulative, searchable, traceable Case Library. This Skill governs the learning process and quality gates; it does not supply literary rules.

## Hard boundary

- All inputs, prompts, intermediate files, and outputs are `domain: short`, `scope: short_only`, `transferable: false`.
- Never load `.pi/skills/novel-*`, `novel-knowledge/**`, long-form prompts, volume rules, Story Director, Outline, Prose, or other long resources.
- Do not create categories, Pattern, Knowledge, writing Skills, universal rules, or cross-domain promotions.
- Do not modify original stories. Do not delete or renumber completed Cases.
- If a task asks for writing, classification, cross-book synthesis, Pattern/Knowledge compilation, or long-form learning, stop at this Skill boundary.

## Required references

仅采用作者在当前工作区提交并授权的要求。

For every stage actually required by the manifest, read its complete protocol before analyzing the story:

- Stage A: [../../learning/SHORT-LEARNING-PROTOCOL.md](../../learning/SHORT-LEARNING-PROTOCOL.md)
- Stage B: [../../learning/FOCUSED-INCREMENTAL-PROTOCOL.md](../../learning/FOCUSED-INCREMENTAL-PROTOCOL.md)
- Stage C: [../../learning/FINAL-COMPLETION-PROTOCOL.md](../../learning/FINAL-COMPLETION-PROTOCOL.md)

Do not replace these references with a summary. Read the original numbered story view again in every stage; previous artifacts are supporting inputs, not substitutes for the source.

## Execution

Run from the workspace root.

1. Scan without writing:

```powershell
node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs audit
```

2. Review every `needs_source_review` item. Only a human or the active agent after reading the file may accept it as `story_text`. Never infer acceptance from `.txt` alone.

3. Register accepted sources, create faithful UTF-8 corpus mirrors and `[P####]` views, and preserve existing IDs/statuses:

```powershell
node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs prepare --accept <relative-file-1> --accept <relative-file-2>
```

4. Read each new numbered view and confirm the Source Audit. Use exact real chapter markers, or explicitly record that none exist:

```powershell
node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs confirm-source --id SHORT-066 --completeness complete --narrative-person first --main-characters "人物甲,人物乙" --chapter-boundaries "P0003=1;P0102=2"

node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs confirm-source --id SHORT-067 --completeness uncertain --narrative-person third --main-characters "人物甲" --no-chapters
```

5. Inspect the returned stage queue. Process each work independently in A → B → C order. Write only to the canonical Stage A/B/C paths in the operating contract. Multiple works may run concurrently only if state writes remain atomic and each model receives only that work's short-domain inputs.

6. After writing a stage artifact, validate it:

```powershell
node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs validate --ids SHORT-066
```

The validator reports the next missing stage and rejects missing evidence, invented chapters, out-of-range paragraph anchors, forbidden universal claims, or missing preservation artifacts.

7. Finish with:

```powershell
node novel-domains/short-form/skills/short-story-learner/scripts/short-story-learner.mjs batch-audit
```

Report only new/continued works, three-stage completion, incomplete sources, unmarked works, real chapters covered by Chapter-End Hook and reverse outline, and failures/evidence gaps. Candidate findings may be listed as future comparison questions only.

## Model isolation

When invoking a model for analysis, supply only:

- the current work's numbered short-story view;
- manifest facts for that work;
- the protocol for the current stage;
- earlier artifacts for the same work when the stage requires them.

Disable context files, extensions, skills, prompt templates, and tools for the isolated analysis process unless a required local reader is unavailable. Never expose gateway credentials in prompts, output, logs, or artifacts.

## Completion condition

A work is complete only when the original/corpus entry, complete Case, Focused Incremental Study, and Final Completion Study all exist and pass validation. Preserve `uncertain` and `unavailable`; never repair a truncated source by invention. Stop after the batch audit.

## Creation eligibility

For the unified expression patch, use the current operating-contract supplement: separately preserve bounded continuous source quotations with their original paragraph breaks, analysis and optional migration examples. Read the actual source before approving the span. Publish through the existing atomic index generator; never rewrite historical reports or expand this repair into whole-library relearning.

Three-stage completion records structural status only. Run `quality-audit` for read-only substantive-duplicate and source-availability review. Source support, function support and creation eligibility are separate. Read source positions before marking supported, leave unavailable/unchecked honestly, and publish limited reviewed sections through the versioned index builder. Existing reports remain unchanged. Every stage re-reads the numbered source; the runners validate any source-view-v2 overlay without renumbering. The current protocol explains concrete dialogue exchange and emotion analysis; no fixed emotion/action template is implied.
