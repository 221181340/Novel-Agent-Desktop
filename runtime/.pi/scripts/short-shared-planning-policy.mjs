import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Read the same creative guidance used by short creation, without its tool protocol. */
export async function loadShortSharedPlanningPolicy(workspaceRoot, stage, taskType) {
  if (!['direction', 'outline'].includes(stage)) throw new Error('unsupported shared planning stage');
  const selections = stage === 'direction'
    ? [['story-direction.md', ['direction']]]
    : [['full-outline.md', ['outline', 'outline-check']], ['chapter-outline.md', ['chapter']]];
  const bindings = [];
  const parts = [];
  for (const [file, sections] of selections) {
    const path = `novel-domains/short-form/prompts/${file}`;
    const text = await readFile(resolve(workspaceRoot, path), 'utf8');
    for (const section of sections) {
      const begin = `<!-- short-shared:${section}:start -->`;
      const end = `<!-- short-shared:${section}:end -->`;
      if (text.split(begin).length !== 2 || text.split(end).length !== 2) throw new Error(`shared planning section missing or duplicated: ${path}:${section}`);
      const start = text.indexOf(begin) + begin.length;
      const stop = text.indexOf(end);
      if (stop <= start || !text.slice(start, stop).trim()) throw new Error(`empty shared planning section: ${path}:${section}`);
      const content = text.slice(start, stop).trim();
      parts.push(content);
      bindings.push({ path, section, fileSha256: createHash('sha256').update(text).digest('hex'), contentSha256: createHash('sha256').update(content).digest('hex') });
    }
  }
  const boundary = taskType === 'short-continuation'
    ? '续写承接授权原文的事实、人物、关系与认知；未揭开的谜团按本次范围自主构思，不将全部未知都强制结案。'
    : '仿写分析用户指定的参考作品，仅按用户选定的目标迁移表达方法或阅读体验；新人物、动机、事件因果与结局独立构思，不逐项配对参考桥段。参考作品与可选本地学习库分别处理。';
  const policy = ['## 共用短篇创作指导', ...parts,
    '## 独立任务适配', boundary,
    '上述创作指导中的用户需求、方向、大纲和章纲对应本次已提供的任务资料。优先依据本篇人物和要求自主构思，本地学习仅可选辅助，可以全部不采用。',
    '保留主要场面的情绪力度。让人物的实际经历、选择和关系变化提供推进，节奏和手法按本篇需要安排。',
    '本次候选数量、章节范围、JSON字段和保存由调用方合同规定；共用文本中的项目文件、工具名与确认方式不适用于独立任务，不另建项目或增加调用、审稿轮次。用户明确指定的题材、篇幅、基调和范围优先。',
  ].join('\n\n');
  return { policy, bindings, sha256: createHash('sha256').update(policy).digest('hex') };
}
