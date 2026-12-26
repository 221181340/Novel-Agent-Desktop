const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stop = new Set('人物 主角 对方 自己 故事 小说 短篇 章节 章纲 正文 场景 冲突 情绪 信息 动作 心理 对白 具体 当前 可以 不能 需要 不要 必须 这个 一个 已经 之后 然后 通过 进行 以及 但是 不是 没有 什么 怎么 他们 她们 我们 发生 结果 关系 本章 读者 事实 范围 设定 确认 使用 适用 复制 保留 真实 实际 事件 当场 现场 直接 一句 说话 可见 形成 改变 变化 继续 现在 之前 全部 整个 另一 只在 本段 来源 方式 场合 决定 写成 代替 不用 真正 以为 他的 她的 别人 规划 台词 措辞 行动 结尾 要求 目标'.split(' '));
// These labels describe almost every unit; they do not establish scene fit.
for (const term of ['条件', '能力', '兑现', '当面']) stop.add(term);

export function positiveStageText(text) {
  // Prohibitions remain in canonical story inputs; they are not positive retrieval requests.
  const value = String(text ?? '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '');
  try {
    const walk = item => typeof item === 'string' ? item : Array.isArray(item) ? item.map(walk).join('\n')
      : item && typeof item === 'object' ? Object.entries(item).filter(([key]) => !/forbidden|prohibit|negative|avoid|禁忌|禁止/u.test(key)).map(([key, child]) =>
        walk(key === 'candidate_directions' && item.selected_candidate_id ? child.filter(candidate => candidate.candidate_id === item.selected_candidate_id) : child)).join('\n') : '';
    return walk(JSON.parse(value));
  } catch {
    return value.split(/(?<=[。！？；，,\n])/u).filter(part => !/^\s*(?:[-*#]\s*)*(?:禁忌|禁止|不要|不得|不能|避免)/u.test(part)).join('');
  }
}

export function shortLearningTerms(text) {
  return new Set([...segmenter.segment(positiveStageText(text).toLowerCase())]
    .filter(part => part.isWordLike && part.segment.length >= 2 && !stop.has(part.segment))
    .map(part => part.segment));
}

/** Retrieval preferences only. The complete original brief remains unchanged
 * in the bound inputs and Writer facts, including explicit prohibitions. */
export function shortLearningReaderPreferences(text) {
  try {
    const requirements = JSON.parse(text).requirements;
    if (!requirements || typeof requirements !== 'object' || Array.isArray(requirements)) return '';
    const priority = ['genre_and_world', 'must_have_elements', 'emotional_tone_and_reader_promise',
      'protagonists_and_relationship', 'narrative_perspective', 'profession_preference', 'world_rules'];
    const ordered = Object.fromEntries([...new Set([...priority, ...Object.keys(requirements)])]
      .filter(key => requirements[key] !== undefined).map(key => [key, requirements[key]]));
    return positiveStageText(JSON.stringify(ordered));
  } catch { return ''; }
}

export function shortLearningQuerySources({ stage, inputs, query, explicitQuery = false, retrievalPolicy = 'expression-v2' }) {
  if (!['legacy-v1', 'expression-v2'].includes(retrievalPolicy)) throw new Error('unsupported short retrieval policy');
  const expressionQuery = retrievalPolicy === 'expression-v2' && explicitQuery && ['prose', 'revision'].includes(stage);
  const weights = { creation_brief: 1, premise: 1.5, story_lead: 1.5, full_outline: 2, current_chapter_outline: 8, prose_profile: 4, character_settings: 4 };
  // A controller's short query supplements the current prose scene; it must not
  // erase the confirmed outline or the user's expression preferences.
  const boundInputs = explicitQuery && ['prose', 'revision'].includes(stage)
    ? inputs.filter(input => ['current_chapter_outline', 'prose_profile'].includes(input.role))
    : [...inputs];
  // A controller query supplements every stage. Required elements remain a
  // dedicated relevance signal even when an earlier plan has become generic.
  const brief = inputs.find(input => input.role === 'creation_brief')?.text;
  const preferences = brief ? shortLearningReaderPreferences(brief) : '';
  if (preferences) boundInputs.push({ role: 'reader_preferences', text: preferences });
  if (explicitQuery && ['prose', 'revision'].includes(stage)) {
    // Short character settings live in this confirmed section, not a long-form
    // Profile. Keep their exact wording when a controller omits personality.
    // The rest of the full outline describes future events, not today's needs.
    const fullOutline = inputs.find(input => input.role === 'full_outline')?.text ?? '';
    const characterSection = fullOutline.split(/^##\s+(?:三、)?人物关系\s*$/mu)[1]?.split(/^##\s+/mu)[0].trim();
    if (characterSection) boundInputs.push({ role: 'character_settings', text: characterSection });
  }
  const sources = [
    ...(explicitQuery ? [{ role: 'explicit', text: query, weight: expressionQuery ? 10 : 8 }] : []),
    ...boundInputs.map(input => ({ ...input, weight: expressionQuery && input.role === 'current_chapter_outline' ? 3 : input.role === 'reader_preferences' ? 6 : weights[input.role] ?? 1 }))
  ];
  const queries = sources.map(source => {
    // A retrieval synonym, never a new character action or story requirement.
    const positive = positiveStageText(source.text);
    // Excluded motifs are still protected in the complete story inputs, but
    // must not become positive matches in an expression search.
    const text = (retrievalPolicy === 'legacy-v1' ? positive : positive.split(/(?<=[。！？；，,\n])/u)
      .filter(part => !/^\s*(?:[-*#]\s*)*(?:不需要|无需|不想要|排除)/u.test(part)).join(''))
      .toLowerCase().replace(/客户端/gu, '').replace(/骂人/gu, '骂人 辱骂');
    return { ...source, text, terms: shortLearningTerms(text) };
  });
  return queries;
}

export function rankShortStageUnits(units, options) {
  const { stage } = options;
  const queries = shortLearningQuerySources(options);
  const eligible = units.filter(unit => unit.modes?.includes('short') && unit.stages?.includes(stage));
  // Boundaries stay in the delivered packet; matching their prohibitions would reward forbidden motifs.
  const docs = eligible.map(unit => {
    const labels = new Set(String(unit.query_terms ?? '').toLowerCase().split(/\s+/u).filter(term => term.length >= 2 && !stop.has(term)));
    // Search the teaching itself locally. Provenance and usage prohibitions are
    // not story needs; whole selected material still goes through the controller.
    const content = new Set(['abstract_situation', 'expression_focus', 'joint_demonstration', 'followthrough', 'linkage_notes', 'analysis_text', 'expression_text']
      .flatMap(field => [...shortLearningTerms(typeof unit[field] === 'string' ? unit[field] : JSON.stringify(unit[field] ?? ''))]));
    return { unit, labels, contentWeight: 1 / Math.sqrt(Math.max(1, content.size / 80)), terms: new Set([...labels, ...content]) };
  });
  const frequencies = new Map();
  for (const doc of docs) for (const term of doc.terms) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  return docs.map(doc => {
    const matches = new Set();
    const roleScores = {};
    let score = 0;
    for (const source of queries) {
      let value = 0;
      // Two-character substrings such as 客户 inside 客户端 are false matches.
      // Longer phrases retain substring matching when the segmenter splits them.
      for (const term of doc.terms) if (source.terms.has(term) || (term.length > 2 && source.text.includes(term))) {
        matches.add(term);
        // Normalize long analyses so many incidental words do not automatically
        // outrank a focused example. Labels remain one signal, not the only text.
        value += Math.log(1 + (docs.length + 1) / (1 + frequencies.get(term)))
          * (doc.labels.has(term) ? 1 : doc.contentWeight);
      }
      // Normalize long shared inputs so repeated global plot cannot drown the current scene.
      value = value / Math.sqrt(Math.max(8, source.terms.size)) * source.weight;
      score += value;
      roleScores[source.role] = Number(value.toFixed(4));
    }
    return { unit: doc.unit, score, matchedTerms: [...matches], roleScores };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.unit.unit_id.localeCompare(b.unit.unit_id));
}

export function selectWholeShortUnits(candidates, { maxCharacters = 12000, maxUnits = 6, render, selectedIds = [], explicitSelection = false }) {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || !Number.isSafeInteger(maxUnits) || maxUnits < 1 || maxUnits > 24) throw new Error('invalid short learning packet budget');
  if (new Set(selectedIds).size !== selectedIds.length) throw new Error('duplicate short learning selection');
  const ordered = explicitSelection || selectedIds.length ? selectedIds.map(id => {
    const found = candidates.find(item => item.unit.unit_id === id);
    if (!found) throw new Error(`short learning selection not eligible or relevant: ${id}`);
    return found;
  }) : candidates;
  const selected = [], omitted = [], clusters = new Set();
  let characters = 0;
  for (const candidate of ordered) {
    const unit = candidate.unit;
    const cluster = unit.cluster_id ?? unit.unit_id;
    const size = render(unit).length + (selected.length ? 2 : 0);
    let reason;
    if (clusters.has(cluster)) reason = 'duplicate_cluster';
    else if (selected.length >= maxUnits) reason = 'unit_limit';
    else if (characters + size > maxCharacters) reason = 'whole_unit_exceeds_remaining_budget';
    if (reason) { omitted.push({ unit_id: unit.unit_id, reason }); continue; }
    selected.push(unit); characters += size; clusters.add(cluster);
  }
  if ((explicitSelection || selectedIds.length) && omitted.length) throw new Error(`selected complete short learning material cannot fit: ${omitted.map(item => `${item.unit_id}:${item.reason}`).join(', ')}; choose fewer complete units, do not silently omit them`);
  return { selected, omitted, characters };
}
