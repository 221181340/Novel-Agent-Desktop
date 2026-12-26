import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');

async function readBoundSourceFile(root, entry) {
  const base = await realpath(root);
  const target = resolve(base, entry.path);
  const local = relative(base, target);
  if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('short source context path escapes workspace');
  let cursor = base;
  for (const part of local.split(sep)) {
    cursor = resolve(cursor, part);
    if ((await lstat(cursor)).isSymbolicLink()) throw new Error('short source context symlink');
  }
  const bytes = await readFile(target);
  if (bytes.length > 4000000 || hash(bytes) !== entry.sha256) throw new Error('short source context changed');
  return bytes.toString('utf8');
}

export function selectSourceWindows(text, analysis, { maxCharacters = 2800, maxWindows = 3, contextParagraphs = 4 } = {}) {
  const paragraphs = [...text.matchAll(/^\[P(\d{4,})\]([^]*?)(?=^\[P\d{4,}\]|$(?![^]))/gmu)]
    .map(match => ({ id: Number(match[1]), text: match[0].trimEnd() }));
  const known = new Set(paragraphs.map(paragraph => paragraph.id));
  const references = [...analysis.matchAll(/\[P(\d{4,})(?:\s*[-—–]\s*P?(\d{4,}))?\](?:\s*[-—–]\s*\[P(\d{4,})\])?/gu)]
    .map(match => ({ from: Number(match[1]), to: Number(match[2] ?? match[3] ?? match[1]), offset: match.index }));
  const windows = [], used = new Set(), unresolved = [];
  let characters = 0;
  for (const ref of references) {
    if (!known.has(ref.from) || !known.has(ref.to) || ref.to < ref.from) {
      unresolved.push({ from: ref.from, to: ref.to, reason: 'paragraph_reference_unavailable' }); continue;
    }
    const broadRange = ref.to - ref.from > 32;
    const focusPoints = broadRange
      ? [{ focus: ref.from, rangeEnd: ref.from }, { focus: ref.to, rangeEnd: ref.to }]
      : [{ focus: ref.from, rangeEnd: ref.to }];
    for (const point of focusPoints) {
      const { focus, rangeEnd } = point;
      if (windows.length >= maxWindows || used.has(focus)) continue;
      const start = Math.max(paragraphs[0].id, focus - contextParagraphs);
      const end = Math.min(paragraphs.at(-1).id, rangeEnd + contextParagraphs);
      const selected = paragraphs.filter(paragraph => paragraph.id >= start && paragraph.id <= end);
      const content = selected.map(paragraph => paragraph.text).join('\n');
      if (content.length + characters > maxCharacters) {
        unresolved.push({ from: ref.from, to: ref.to, focus, reason: 'whole_window_exceeds_budget' }); continue;
      }
      if (selected.some(paragraph => paragraph.text.includes('\ufffd'))) {
        unresolved.push({ from: ref.from, to: ref.to, focus, reason: 'source_window_contains_replacement_character' }); continue;
      }
      windows.push({ from: `P${String(selected[0].id).padStart(4, '0')}`, to: `P${String(selected.at(-1).id).padStart(4, '0')}`,
        cited_from: ref.from, cited_to: ref.to, focus, range_focus: broadRange ? (focus === ref.from ? 'start' : 'end') : 'exact',
        text: content, sha256: hash(content), characters: content.length });
      characters += content.length;
      for (const paragraph of selected) used.add(paragraph.id);
    }
  }
  return { windows, unresolved, characters };
}

export async function attachShortSourceWindows({ workspaceRoot, reference, units }) {
  if (!reference) return units;
  const manifest = JSON.parse(await readBoundSourceFile(workspaceRoot, reference));
  if (manifest.schema_version !== 'short-source-snapshot-v1' || manifest.domain !== 'short' || manifest.scope !== 'short_only') throw new Error('invalid short source snapshot');
  const texts = new Map();
  const enriched = [];
  for (const unit of units) {
    if (!['historical_user_authorized_analysis', 'historical_reviewed_analysis'].includes(unit.origin)) { enriched.push(unit); continue; }
    const work = /\bSHORT-\d{3,}\b/u.exec(unit.source_binding?.analysis_path ?? '')?.[0];
    const entry = manifest.entries.find(item => item.work_id === work);
    if (!entry) { enriched.push({ ...unit, source_context: { status: 'unavailable', work_id: work ?? null } }); continue; }
    if (!texts.has(work)) texts.set(work, await readBoundSourceFile(workspaceRoot, entry));
    const result = selectSourceWindows(texts.get(work), unit.analysis_text);
    enriched.push({ ...unit, source_windows: result.windows, source_context: {
      status: result.windows.length ? 'bounded_continuous_source_windows' : 'analysis_only_no_expression_window',
      work_id: work, path: entry.path, view_sha256: entry.sha256, snapshot_sha256: reference.sha256,
      windows: result.windows.map(({ text, ...window }) => window), unresolved: result.unresolved,
      characters: result.characters, establishes_story_facts: false,
    } });
  }
  return enriched;
}
