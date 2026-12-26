import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { shortLearningTerms, shortLearningQuerySources } from './short-stage-selection.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const handles = new Map();
const evidenceAccess = new WeakMap();
const searchResults = new WeakMap();
const stageMap = { 'story-direction': 'direction', 'story-lead': 'title', 'full-outline': 'outline', 'chapter-outline': 'chapter', prose: 'prose', revision: 'revision' };

const bodyFields = ['abstract_situation', 'expression_focus', 'joint_demonstration', 'followthrough', 'linkage_notes', 'analysis_text', 'expression_text'];

function bodyText(unit) {
	return bodyFields.map(field => typeof unit[field] === 'string' ? unit[field] : '').filter(Boolean).join('\n').toLowerCase();
}

function bodySecondPassScore(unit, indexScore, sources, stage) {
	const text = bodyText(unit);
	const phrases = sources.flatMap(source => source.text.split(/[。！？；\n]/u)
		.map(phrase => phrase.trim()).filter(phrase => [...phrase].length >= 4).slice(0, 32));
	const phraseHits = new Set(phrases.filter(phrase => text.includes(phrase)));
	const terms = new Set(sources.flatMap(source => source.terms));
	const bodyTerms = shortLearningTerms(text);
	const termHits = [...terms].filter(term => bodyTerms.has(term)).length;
	const expressionReference = unit.origin === 'generated_original' || unit.material_kind === 'expression_reference'
		|| typeof unit.expression_text === 'string' || typeof unit.joint_demonstration === 'string';
	const laneBoost = ['prose', 'revision'].includes(stage) && expressionReference ? 2 : 0;
	return indexScore + phraseHits.size * 3 + Math.min(termHits, 24) * 0.15 + laneBoost;
}

export function classifyHistoricalUnit(rows) {
  const heading = rows.map(row => row['分析单元']).join(' ');
  const expressionOnly = rows.some(row => row['证据层级'] === '表达' || row['来源'] === 'Reviewed Section')
    || /具体怎么表达|表达方式|人物语言|语言表达|叙事声音/u.test(heading);
  const stages = new Set(rows.flatMap(row => row['适用阶段']).map(stage => stageMap[stage]).filter(Boolean));
  if (expressionOnly) {
    for (const stage of ['direction', 'outline', 'chapter', 'character']) stages.delete(stage);
    stages.add('prose'); stages.add('revision');
  }
  if (/人物与关系|人物弧光|人物变化|人物策略|主人公.*行动/u.test(heading) && !expressionOnly) stages.add('character');
  if (/书名|标题制造|标题期待|命名|文案.*导语/u.test(heading)) stages.add('title');
  // Every authorized record is available somewhere, including explicit weak
  // examples for diagnosis. Its old review state is never upgraded by this.
  if (!stages.size) stages.add('revision');
  return { stages: [...stages], lane: expressionOnly ? 'concrete-expression' : /爽点|兑现/u.test(heading) ? 'payoff'
    : /人物|关系/u.test(heading) ? 'character-and-relationship' : /Hook|钩子/u.test(heading) ? 'hook-and-followup'
    : /开篇|导语|标题/u.test(heading) ? 'opening-and-title' : 'story-and-scene' };
}

export function createShortLibraryCatalog(path, units, metadata) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=DELETE; CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE units(id TEXT PRIMARY KEY, json TEXT NOT NULL, sha TEXT NOT NULL); CREATE TABLE stages(stage TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(stage,id)); CREATE TABLE terms(term TEXT NOT NULL,id TEXT NOT NULL,weight REAL NOT NULL,PRIMARY KEY(term,id));');
    const insertUnit = db.prepare('INSERT INTO units VALUES(?,?,?)');
    const insertStage = db.prepare('INSERT INTO stages VALUES(?,?)');
    const insertTerm = db.prepare('INSERT INTO terms VALUES(?,?,?)');
    db.exec('BEGIN');
    for (const unit of units) {
      if (unit.origin !== 'historical_user_authorized_analysis' || unit.runtime_access?.usage !== 'eligible'
        || !unit.modes?.includes('short') || unit.establishesStoryFacts !== false
        || hash(unit.analysis_text) !== unit.source_binding?.content_sha256
        || unit.runtime_access.authorization_id !== metadata.authorization_id) throw new Error('invalid authorized historical unit');
      const json = JSON.stringify(unit);
      insertUnit.run(unit.unit_id, json, hash(json));
      for (const stage of unit.stages) insertStage.run(stage, unit.unit_id);
      const content = shortLearningTerms(unit.analysis_text);
      const labels = shortLearningTerms(unit.abstract_situation + ' ' + (unit.labels ?? []).join(' '));
      for (const term of new Set([...content, ...labels])) insertTerm.run(term, unit.unit_id,
        labels.has(term) ? 1 : 1 / Math.sqrt(Math.max(1, content.size / 80)));
    }
    for (const [key, value] of Object.entries(metadata)) db.prepare('INSERT INTO meta VALUES(?,?)').run(key, JSON.stringify(value));
    db.exec('COMMIT; CREATE INDEX terms_id ON terms(id); CREATE INDEX stages_id ON stages(id); CREATE TABLE frequencies AS SELECT term,COUNT(*) AS frequency FROM terms GROUP BY term; CREATE UNIQUE INDEX frequencies_term ON frequencies(term); PRAGMA optimize;');
  } finally { db.close(); }
}

async function catalog(workspaceRoot, reference) {
  const base = await realpath(workspaceRoot), path = resolve(base, reference.path), local = relative(base, path);
  if (!local || local.startsWith('..') || isAbsolute(local) || !/^[a-f0-9]{64}$/u.test(reference.sha256)) throw new Error('invalid short library catalog path');
  let cursor = base;
  for (const part of local.split(sep)) {
    cursor = resolve(cursor, part);
    if ((await lstat(cursor)).isSymbolicLink()) throw new Error('short library catalog symlink');
  }
  const state = await stat(path, { bigint: true });
  const identity = `${state.size}:${state.mtimeNs}:${state.ctimeNs}`;
  const key = JSON.stringify([path, reference.sha256, reference.authorization_id, reference.index_version]);
  const cached = handles.get(key);
  if (cached && cached.identity === identity) return cached.db;
  if (cached) { cached.db.close(); handles.delete(key); }
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  if (digest.digest('hex') !== reference.sha256) throw new Error('short library catalog changed');
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  const metadata = Object.fromEntries(db.prepare('SELECT * FROM meta').all().map(row => [row.key, JSON.parse(row.value)]));
  if (metadata.authorization_id !== reference.authorization_id || metadata.index_version !== reference.index_version
    || metadata.domain !== 'short' || metadata.scope !== 'short_only') { db.close(); throw new Error('short library catalog authorization mismatch'); }
  handles.set(key, { identity, db });
  if (handles.size > 4) { const first = handles.keys().next().value; handles.get(first).db.close(); handles.delete(first); }
  return db;
}

export async function searchShortLibraryCatalog({ workspaceRoot, reference, stage, inputs, query, explicitQuery, limit = 60, retrievalPolicy = 'expression-v2' }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 120) throw new Error('invalid local catalog bound');
  const sources = shortLearningQuerySources({ stage, inputs, query, explicitQuery, retrievalPolicy });
  const weights = new Map();
  for (const source of sources) for (const term of source.terms) weights.set(term,
    (weights.get(term) ?? 0) + source.weight / Math.sqrt(Math.max(8, source.terms.size)));
  if (!weights.size) return [];
  const db = await catalog(workspaceRoot, reference);
  // Revalidate the catalog identity above on every call. Only reuse an exact
  // query against that same verified database; source windows are still read
  // and hashed by the caller. Copies keep downstream annotations out of cache.
  const cacheKey = JSON.stringify({ stage, inputs, query, explicitQuery, limit, retrievalPolicy, units: reference.units });
  let cachedResults = searchResults.get(db);
  if (!cachedResults) { cachedResults = new Map(); searchResults.set(db, cachedResults); }
  if (cachedResults.has(cacheKey)) return structuredClone(cachedResults.get(cacheKey));
  const queryTerms = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 256);
  // Bound parameters; the index is local and cached per immutable release.
  // SQL reads postings and bounded candidate bodies, never returns the corpus.
  const total = Number(reference.units);
  // Logarithmic IDF keeps a rare incidental name from overwhelming several
  // relevant expression matches. Legacy receipts retain their original ranking.
  const frequencies = db.prepare(`SELECT term,frequency FROM frequencies WHERE term IN (${queryTerms.map(() => '?').join(',')})`).all(...queryTerms.map(([term]) => term));
  const frequencyByTerm = new Map(frequencies.map(row => [row.term, Number(row.frequency)]));
  const weighted = queryTerms.map(([term, weight]) => [term, weight * (retrievalPolicy === 'legacy-v1'
    ? 1 + (total + 1) / (1 + (frequencyByTerm.get(term) ?? 0))
    : Math.log(1 + (total + 1) / (1 + (frequencyByTerm.get(term) ?? 0))))]);
  const score = db.prepare(`WITH wanted(term,weight) AS (VALUES ${queryTerms.map(() => '(?,?)').join(',')})
    SELECT t.id,SUM(t.weight*w.weight) AS score
    FROM wanted w JOIN terms t ON t.term=w.term JOIN frequencies f ON f.term=t.term
    JOIN stages s ON s.id=t.id AND s.stage=? GROUP BY t.id ORDER BY score DESC,t.id LIMIT ?`)
    .all(...weighted.flat(), stage, limit);
  const read = db.prepare('SELECT json,sha FROM units WHERE id=?');
  const indexed = score.map(item => {
    const stored = read.get(item.id);
    if (!stored || hash(stored.json) !== stored.sha) throw new Error('short library unit hash mismatch');
    const unit = JSON.parse(stored.json);
    if (unit.runtime_access?.usage !== 'eligible' || unit.runtime_access.authorization_id !== reference.authorization_id
      || unit.establishesStoryFacts !== false || !unit.stages.includes(stage)
      || hash(unit.analysis_text) !== unit.source_binding?.content_sha256) throw new Error('short library unit binding mismatch');
    return { unit, sha256: stored.sha, indexScore: Number(item.score) };
  });
  const reranked = indexed.map(item => ({ ...item, bodyScore: bodySecondPassScore(item.unit, item.indexScore, sources, stage) }))
    .sort((a, b) => b.bodyScore - a.bodyScore || a.unit.unit_id.localeCompare(b.unit.unit_id));
  const retrieval = {
    method: 'indexed-terms-then-complete-body-rerank',
    index_hit_count: indexed.length,
    complete_body_read_count: indexed.length,
    second_pass_candidate_count: reranked.length,
    stage,
  };
  const result = reranked.map(item => ({ ...item.unit, sha256: item.sha256, local_catalog_score: item.bodyScore,
    catalog_index_score: item.indexScore, catalog_body_score: item.bodyScore, catalog_retrieval: retrieval }));
  cachedResults.set(cacheKey, structuredClone(result));
  if (cachedResults.size > 8) cachedResults.delete(cachedResults.keys().next().value);
  return result;
}

// Read only provenance and access metadata. The same immutable catalog governs
// the stage-learning tool, evidence CLI and receipt validators.
export async function readShortCatalogEvidenceAccess(workspaceRoot, reference) {
  const db = await catalog(workspaceRoot, reference);
  if (evidenceAccess.has(db)) return evidenceAccess.get(db);
  const entries = new Map();
  for (const record of db.prepare(`SELECT id, json_extract(json,'$.source_binding') AS source,
    json_extract(json,'$.runtime_access') AS access, json_extract(json,'$.stages') AS stages FROM units`).iterate()) {
    const source = JSON.parse(record.source), access = JSON.parse(record.access), stages = JSON.parse(record.stages);
    if (access?.usage !== 'eligible' || access.authorization_id !== reference.authorization_id
      || source?.index_version !== reference.index_version || !Array.isArray(source.evidence_ids)
      || !Array.isArray(stages)) throw new Error('invalid short catalog evidence authorization');
    for (const id of source.evidence_ids) {
      if (entries.has(id)) throw new Error('duplicate short catalog evidence authorization');
      entries.set(id, { unit_id: record.id, source, stages });
    }
  }
  evidenceAccess.set(db, entries);
  return entries;
}

export function closeShortLibraryCatalogs() {
  for (const cached of handles.values()) cached.db.close();
  handles.clear();
}
