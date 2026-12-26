import { createHash } from 'node:crypto';
import { positiveStageText } from './short-stage-selection.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const stageMap = { 'full-outline': 'outline', 'chapter-outline': 'chapter', prose: 'prose', revision: 'revision' };
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

// Offline inheritance only. Runtime reads the resulting immutable units, never this research index.
export async function buildShortLegacyStageUnits({ rows, indexVersion, readAnalysis, releaseId }) {
  if (!/^[a-f0-9]{64}$/u.test(indexVersion)) throw new Error('historical index version required');
  const groups = new Map();
  for (const row of rows) {
    const state = row.eligibility;
    if (state?.usage !== 'eligible' || state.source_status !== 'supported' || state.function_status !== 'supported') continue;
    if (!row.source_span_id || !row.content_sha256) throw new Error('historical content binding required');
    const group = groups.get(row.source_span_id) ?? [];
    group.push(row);
    groups.set(row.source_span_id, group);
  }
  const units = [];
  for (const [span, grouped] of groups) {
    const row = grouped[0];
    if (grouped.some(item => item['文件位置'] !== row['文件位置'] || item['证据位置'] !== row['证据位置'] || item.content_sha256 !== row.content_sha256)) throw new Error('historical canonical span conflict');
    const report = await readAnalysis(row['文件位置']);
    const range = /^L(\d+)-L(\d+)$/u.exec(row['证据位置']);
    const lines = report.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
    if (!range || Number(range[1]) < 1 || Number(range[2]) < Number(range[1]) || Number(range[2]) > lines.length) throw new Error('historical analysis range invalid');
    const analysis = lines.slice(Number(range[1]) - 1, Number(range[2])).join('\n');
    if (hash(analysis) !== row.content_sha256) throw new Error('historical analysis content changed');
    const reference = row.expression_reference;
    if (reference && (reference.establishesStoryFacts !== false || hash(reference.text) !== reference.textSha256 || !analysis.includes(reference.text))) throw new Error('historical expression binding invalid');
    const stages = [...new Set(grouped.flatMap(item => item['适用阶段']).map(stage => stageMap[stage]).filter(Boolean))];
    if (!stages.length) continue;
    const terms = [...new Set([...segmenter.segment(positiveStageText(analysis))].filter(part => part.isWordLike && part.segment.length >= 2).map(part => part.segment))];
    units.push({ unit_id: `legacy-${reference ? 'expression' : 'analysis'}-${span.slice(0, 16)}`, release_id: releaseId,
      origin: reference ? 'historical_reviewed_expression' : 'historical_reviewed_analysis', status: 'published', modes: ['short'], stages,
      cluster_id: span, labels: [...new Set(grouped.flatMap(item => item['检索标签']))], query_terms: terms.join(' '),
      abstract_situation: row['分析单元'], analysis_text: analysis,
      ...(reference ? { expression_text: reference.text } : {}),
      use_boundary: reference?.applicability ?? analysis.split('\n').find(line => line.startsWith('适用边界：')) ?? '仅限此已核验范围，不建立本篇事实。',
      establishesStoryFacts: false, historical_eligibility: { ...row.eligibility },
      source_binding: { index_version: indexVersion, evidence_ids: grouped.map(item => item['证据ID']), source_span_id: span,
        analysis_path: row['文件位置'], analysis_range: row['证据位置'], content_sha256: row.content_sha256, ...(reference ?? {}) },
      inheritance_state: 'reuse', literary_acceptance: 'not_claimed' });
  }
  return { units, coverage: { indexed_sections: rows.length, indexed_works: new Set(rows.map(row => row['作品编号'])).size,
    eligible_sections: [...groups.values()].reduce((sum, group) => sum + group.length, 0), inherited_units: units.length,
    inherited_works: new Set([...groups.values()].map(group => group[0]['作品编号'])).size,
    deferred_sections: rows.length - [...groups.values()].reduce((sum, group) => sum + group.length, 0),
    boundary: 'Indexed sections are not learned-book counts. Existing unchecked states remain unchanged; inheritance does not claim new study or human approval.' } };
}
