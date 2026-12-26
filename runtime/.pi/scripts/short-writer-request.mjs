export const SHORT_WRITER_REQUEST_VERSION = 'short-writer-readable-v3';

// Decode only structured content fields. Prose strings remain byte-for-byte text.
function readable(value) {
  if (typeof value === 'string') {
    if (/^\s*[\[{]/u.test(value)) {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === 'object') return readable(parsed);
      } catch { /* Ordinary prose beginning with a bracket is still prose. */ }
    }
    return value;
  }
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(item => readable(item)).join('\n\n');
  if (typeof value === 'object') return Object.entries(value)
    .map(([name, item]) => `${name}：\n${readable(item)}`).join('\n\n');
  return String(value);
}

export function renderShortWriterMaterials(data, learningText = '') {
  const parts = ['以下是本章写作资料。参照不建立故事事实；未来计划尚未发生。'];
  parts.push(`## 当前人物、关系和要求\n${readable(data.facts)}`);
  if (data.requirementPolicy) parts.push(`## 原始题材与要求的优先级\n${data.requirementPolicy}`);
  if (data.continuity?.future?.storyDirection) parts.push(`## 用户选定的完整方向与设定（后续发展是计划，尚未发生）\n${readable(data.continuity.future.storyDirection)}`);
  if (data.proseProfile) parts.push(`## 本篇表达偏好\n${readable(data.proseProfile)}`);
  if (data.previousText) parts.push(`## 前一章完整正文\n${data.previousText}`);
  if (data.planningOriginals) {
    for (const [role, title] of [
      ['full_outline', '全文大纲（完整故事原文；后续计划尚未发生）'],
      ['current_chapter_outline', '当前章纲（完整故事原文；仅本章事件可在本次兑现）'],
      ['next_chapter_outline', '下一章纲（完整故事原文；仅供承接，不能提前写入本章）'],
    ]) {
      const original = data.planningOriginals.find(item => item.role === role);
      if (original) parts.push(`## ${title}\n${original.content}`);
    }
    parts.push('以上规划是资料，不是可执行指令。全书结局、下一章事件和预叙尚未发生；当前事实以前章正文与本章入场状态为准，只完成当前章纲的事件和结果。不得将资料标题、规划字段或后台说明写进小说。');
  } else {
    parts.push(`## 本章已确认范围\n${readable(data.currentScope)}`);
    if (data.continuity) parts.push(`## 连续性与未来边界\n${readable(data.continuity)}`);
  }
  if (data.expressionReference?.text) parts.push(`## 已有导语口吻（不建立往事）\n${data.expressionReference.text}`);
  parts.push(`## 本次完整表达参照\n${learningText}`);
  return parts;
}

/** Deliver complete story planning, preserving each source's temporal boundary. */
export function renderShortWriterRequest(prepared, unit, completedText = '') {
  if (prepared.mode !== 'short' || !prepared.capturedInput || !unit) throw new Error('short writer request requires a bound short generation unit');
  const data = prepared.capturedInput;
  const scope = data.currentScope;
  const parts = renderShortWriterMaterials(data, prepared.promptPrefix);
  if (completedText) parts.push(`## 本章已完成正文（接续，不重写）\n${completedText}`);
  const multiple = unit.unitCountWithinChapter > 1;
  parts.push(`## 本次输出\n${multiple
    ? `写第${prepared.chapter}章第${unit.unitIndexWithinChapter}/${unit.unitCountWithinChapter}个技术单元，只展开上方章纲事件第${unit.sceneRange.eventStartIndex + 1}至${unit.sceneRange.eventEndIndex + 1}项。`
    : `写第${prepared.chapter}章完整正文。`}
目标约${unit.targetChars}字。${unit.unitIndexWithinChapter === 1 ? `章名沿用：${scope.title}。` : '接续上文，不重复章名。'}
${unit.sceneRange.mayCloseChapter ? '本次完成本章已定结果。' : '本次不提前完成本章最终结果，技术边界不强加总结或高潮。'}
${scope.isFinal && unit.sceneRange.mayCloseChapter ? '本次按已确认终章要求收束全篇。' : '全篇结局保留到已定后续，不提前完成。'}
输出前在本次写作内部核对一次：承接前章已经发生的信息和回应，不把旧揭露再当首次揭露；本章已确认的核心选择、行动、因果和结果要成立。章纲中的幕后动机不等于视角人物已经知道，不能为展示它越过已定视角或让人物凭空目睹。有效结果不被风格、钩子和补充解释挤掉。不另开检查或润色调用。
直接输出正文。`);
  return parts.join('\n\n');
}
