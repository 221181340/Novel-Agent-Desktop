import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { prepareShortStageLearning, SHORT_STAGE_POLICY } from './short-stage-learning.mjs';
import { resolveNovelRuntime } from './novel-domain-router.mjs';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function resolveShortProseSceneAnchor(outline, value) {
  if (typeof value !== 'string' || value.trim().length < 4) throw new Error('learning scene anchor must quote the current confirmed chapter outline');
  const anchor = value.trim();
  if (outline.includes(anchor)) return anchor;
  // A model sometimes ends a copied clause with a full stop while the outline
  // continues with a comma. Keep the exact source words; never fuzzy-match or
  // repair a changed event, person, negation or internal punctuation.
  const clause = anchor.replace(/[。！？!?；;]$/u, '');
  const position = clause.length >= 4 && clause !== anchor ? outline.indexOf(clause) : -1;
  if (position >= 0 && outline.indexOf(clause, position + 1) < 0) return clause;
  throw new Error('learning scene anchor is outside the current confirmed chapter outline; copy an exact scene_anchors entry from inspect_novel_prose_inputs and correct this unpaid preparation');
}

export async function inspectShortProseLearning(options) {
	if (!options.learningQuery && !options.shortLearningSelection) return null;
  const runtime = resolveNovelRuntime(options);
  if (runtime.story_mode !== 'short') return null;
  const stage = options.stage ?? 'prose';
  if (!['prose', 'revision'].includes(stage)) throw new Error('invalid expression selection stage');
  const query = options.learningQuery ?? (stage === 'revision' ? options.userInstruction : undefined);
  const found = await prepareShortStageLearning({ ...options, stage, query, operation: 'search', persistReceipt: false, includeFullReferences: true });
  if (!found.enabled) return null;
  const catalog = { binding: found.receipt, candidates: found.candidates, ...(stage === 'revision' ? { instruction_sha256: hash(options.userInstruction) } : {}) };
  const outline = await readFile(runtime.persisted_checkpoint.artifact_paths.chapter_outlines[String(options.chapter)], 'utf8');
  const scene_anchors = outline.split(/\r?\n/u).map(line => line.trim().replace(/^(?:[-*]|\d+[.、])\s+/u, ''))
    .filter(line => line.length >= 4 && line.length <= 500 && !/^(?:#|planning_contract_version:|chapter:|is_final:)/u.test(line));
  return { catalog_sha256: hash(catalog), ...(query === undefined ? {} : { query }), ...(stage === 'revision' ? { revision_instruction: options.userInstruction } : {}), candidates: found.candidates, scene_anchors,
    next_step: '阅读候选完整材料，围绕本章关键场面的具体表达需要选用。题材、职业、人名和道具不必相似；看人物在意什么、彼此的回应怎样使情绪与处境发生变化，是否能帮助本场展开，而非只贴“加强冲突”的标签。参照不提供本书事实，不搬用原句或事件。每项用 scene_anchor 引用章纲原句，reason 简述帮助与适用原因，不替 Writer 预写台词。目录不适合可按具体需要重检索，沿用返回的 query 和 catalog_sha256；已有合适材料就继续，不为覆盖情绪类型反复检索。只选有帮助的完整材料，允许空选并说明原因，不凑数量。通过 prepare_novel_prose_input.shortLearningSelection 提交，Writer 收到完整材料，无需额外学习模型调用。' };
}

export async function bindShortProseLearningSelection(options, selection) {
	if (selection === undefined) return;
  const runtime = resolveNovelRuntime(options);
  if (runtime.story_mode !== 'short') {
    if (selection !== undefined) throw new Error('short learning selection is unavailable for long fiction');
    return;
  }
  const learningQuery = selection?.query ?? options.learningQuery;
  const catalog = await inspectShortProseLearning({ ...options, learningQuery, shortLearningSelection: selection });
  if (!catalog) {
    if (selection !== undefined) throw new Error('short learning is disabled');
    return;
  }
  if (!selection || selection.catalog_sha256 !== catalog.catalog_sha256) throw new Error(options.stage === 'revision'
    ? 'read inspect_novel_revision_draft and submit its current shortLearningSelection catalog; use revision_instruction as userInstruction exactly unchanged, with the same query and current bound inputs; changed instructions require a fresh revision inspect, not a prose catalog'
    : 'read inspect_novel_prose_inputs and submit its current shortLearningSelection catalog');
  if (!Array.isArray(selection.selections) || selection.selections.length > SHORT_STAGE_POLICY[options.stage ?? 'prose'].maxUnits) throw new Error('invalid short learning selection');
  if (!selection.selections.length && !selection.no_relevant_reason?.trim()) throw new Error('explain why no material fits the current scene');
  const outlinePath = runtime.persisted_checkpoint.artifact_paths.chapter_outlines[String(options.chapter)];
  const outline = await readFile(outlinePath, 'utf8');
  const decisions = selection.selections.map(decision => {
    if (!catalog.candidates.some(item => item.unit_id === decision.unit_id)) throw new Error('selection not in current short learning catalog');
    if (typeof decision.reason !== 'string' || !decision.reason.trim()) throw new Error('concrete expression purpose required');
    return { ...decision, scene_anchor: resolveShortProseSceneAnchor(outline, decision.scene_anchor) };
  });
  const selected = await prepareShortStageLearning({ ...options, stage: options.stage ?? 'prose', query: learningQuery ?? (options.stage === 'revision' ? options.userInstruction : undefined), selections: decisions });
  // The legacy evidence receipt binds story facts; its query is not the
  // expression search. Keep the latter unchanged in the selected packet.
  return { ...selected, evidenceQuery: outline.slice(0, 2000) };
}
