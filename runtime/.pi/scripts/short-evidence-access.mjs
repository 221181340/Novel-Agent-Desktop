import { readShortLearningRelease } from './short-stage-learning.mjs';
import { readShortCatalogEvidenceAccess, searchShortLibraryCatalog } from './short-library-catalog.mjs';
import { isDeepStrictEqual } from 'node:util';
import { rankShortStageUnits } from './short-stage-selection.mjs';

const stages = { 'story-direction': 'direction', 'story-lead': 'title', 'full-outline': 'outline', 'chapter-outline': 'chapter', prose: 'prose', revision: 'revision', character: 'character' };

export async function loadShortEvidenceAccess({ workspaceRoot, projectDirectory, indexVersion }) {
  const release = await readShortLearningRelease(workspaceRoot, projectDirectory, true);
  const reference = release?.data?.historical_catalog;
  if (reference && reference.index_version !== indexVersion) throw new Error('short learning catalog and evidence index versions differ');
  const entries = reference ? await readShortCatalogEvidenceAccess(workspaceRoot, reference) : null;
  const binding = release ? { release_id: release.value.release_id ?? null, enabled: !release.disabled,
    manifest_sha256: release.manifest?.sha256 ?? null, catalog_sha256: reference?.sha256 ?? null,
    authorization_id: reference?.authorization_id ?? null, index_version: reference?.index_version ?? null } : null;
  const allows = (row, stage) => {
    if (!row || release?.disabled) return false;
    if (!entries) return !release && (!indexVersion || row.eligibility?.usage === 'eligible');
    const entry = entries.get(row['证据ID']);
    return Boolean(entry && (!stage || entry.stages.includes(stages[stage] ?? stage))
      && entry.source.source_span_id === row.source_span_id
      && entry.source.content_sha256 === row.content_sha256
      && entry.source.analysis_path === row['文件位置'] && entry.source.analysis_range === row['证据位置']);
  };
  return { binding, allows, async candidates({ rows, stage, query, inputs = [] }) {
    if (!reference) return null;
    const units = await searchShortLibraryCatalog({ workspaceRoot, reference, stage: stages[stage] ?? stage,
      inputs, query, explicitQuery: true });
    const ranked = rankShortStageUnits(units, { stage: stages[stage] ?? stage, inputs, query, explicitQuery: true });
    const scores = new Map(ranked.flatMap(({ unit, score }) => unit.source_binding.evidence_ids.map(id => [id, score])));
    return rows.filter(row => scores.has(row['证据ID']) && allows(row, stage))
      .map(row => ({ ...row, __catalogScore: scores.get(row['证据ID']) }));
  } };
}

export function assertShortEvidenceRelease(receipt, binding) {
  if (!isDeepStrictEqual(receipt.learning_release ?? null, binding)) {
    throw new Error('short learning release changed or missing from evidence receipt; retrieve again');
  }
}

export async function validateShortEvidenceAccess(options, receipt) {
  const access = await loadShortEvidenceAccess(options);
  assertShortEvidenceRelease(receipt, access.binding);
  return access;
}
