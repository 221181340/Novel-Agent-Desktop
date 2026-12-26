import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileShortStageLearning } from './short-stage-learning.mjs';
import { renderShortWriterMaterials, SHORT_WRITER_REQUEST_VERSION } from './short-writer-request.mjs';
import { loadShortEditorPolicies, renderShortEditorContext } from './short-editor-context.mjs';
import { saveShortProseResult } from './short-prose-save-sequence.mjs';
import { sourceExclusion } from '../../novel-domains/short-form/skills/short-story-creator/scripts/retrieve-evidence.mjs';
import { SHORT_REQUIREMENT_POLICY } from './short-requirement-policy.mjs';
import { loadShortSharedPlanningPolicy } from './short-shared-planning-policy.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
export const SHORT_TASK_BACKEND_VERSION = 'short-task-shared-backend-v1';

export async function executeShortTaskRuntime(request) {
  const workspaceRoot = await realpath(resolve(fileURLToPath(new URL('../..', import.meta.url))));
  if (request.workspaceRoot && await realpath(request.workspaceRoot) !== workspaceRoot) throw new Error('short task runtime workspace mismatch');
  const taskRoot = await realpath(request.taskRoot);
  const local = relative(resolve(workspaceRoot, 'data/projects'), taskRoot);
  if (!/^(?:short-continuation|short-imitation)[\\/][^\\/]+$/u.test(local) || isAbsolute(local)) throw new Error('invalid standalone short task root');
  const manifest = JSON.parse(await readFile(resolve(taskRoot, 'manifest.json'), 'utf8'));
  if (manifest.taskId !== request.taskId || manifest.taskType !== request.taskType || manifest.domain !== 'short' || manifest.scope !== 'short_only') throw new Error('short task binding mismatch');
  if (request.operation === 'verify-save') {
    const saved = request.saved;
    const target = await realpath(resolve(taskRoot, request.relativePath));
    const path = relative(taskRoot, target);
    if (path.startsWith('..') || isAbsolute(path)) throw new Error('short save readback escapes task');
    const draft = JSON.parse(await readFile(target, 'utf8'));
    const prosePath = await realpath(resolve(taskRoot, request.relativePath.replace(/\.json$/u, '.md')));
    const proseLocal = relative(taskRoot, prosePath);
    if (proseLocal.startsWith('..') || isAbsolute(proseLocal)) throw new Error('short prose readback escapes task');
    const text = await readFile(prosePath, 'utf8');
    const verified = await saveShortProseResult({ status: 'working-draft', sha256: request.sha256, version: request.version },
      async () => ({ sha256: saved.sha256 }),
      async () => ({ text, sha256: hash(text), draftVersion: draft.draftVersion }));
    return { ...verified, backendVersion: SHORT_TASK_BACKEND_VERSION };
  }
  const registry = JSON.parse(await readFile(resolve(workspaceRoot, 'novel-domains/resource-registry.json'), 'utf8'));
  const resources = registry.resources;
  const prose = resources.find(resource => resource.id === 'prompt:short-prose');
  const review = resources.find(resource => resource.id === 'prompt:short-anti-ai-review');
  if (prose?.domain !== 'short' || review?.domain !== 'short') throw new Error('short runtime policies unavailable');
  const writerPath = prose.paths.find(path => path.endsWith('/writer-policy-short-v3.md'));
  if (!writerPath) throw new Error('current short writer policy is not registered');
  if (request.operation === 'review-policy') {
    const policies = await loadShortEditorPolicies(workspaceRoot, [...review.paths, writerPath]);
    const taskPolicy = request.taskType === 'short-continuation'
      ? '当前仅执行独立续写任务审稿。授权原文与来源状态分析是事实来源，confirmed_plan.userPlotBrief及约束覆盖是用户要求，已确认续写计划与其chapters是本次大纲。原文未知保持未知，未来安排不是已发生事实。'
      : '当前仅执行独立仿写任务审稿。new_story_contract及其chapters是已确认新故事的事实、要求与大纲；reference_analysis和参考全文仅用于分析表达机制、核验原创性，不是新故事事实。';
    const adapter = `${taskPolicy}\n以下共用规则中的Creation Brief、方向、全文大纲和章纲按上述本任务来源对应理解，不要求本任务创建小说项目的同名文件；整份稿按已提供的chapters逐章核对，缺少必要依据时指出真实缺口，不向其他模块查找资料。本次输出只使用调用方附带的原生审查字段与editorReview；规则里的reviewStatus、revisionRequests、advisory按本次原生合同表达，不输出或调用小说项目专用的调度工具。独立任务由服务器调度保存、确认与导出，本审稿只诊断，不启动正文、不新增确认点或自动修改。`;
    return { backendVersion: SHORT_TASK_BACKEND_VERSION, policy: `${renderShortEditorContext(policies, request.learningText)}\n\n## 独立任务合同映射（本次调用优先）\n${adapter}`, resources: policies.map(({ content, ...binding }) => binding) };
  }
  const input = request.input;
  if (!input || (request.taskType === 'short-imitation' && input.authorizedSourceText)) throw new Error('imitation prose must exclude reference full text');
  const roles = [
    { role: 'creation_brief', text: JSON.stringify({ requirements: input.requirements ?? input.currentScope }) },
    { role: 'premise', text: JSON.stringify(input.stableFacts) },
    { role: 'full_outline', text: JSON.stringify(input.currentScope) },
    { role: 'current_chapter_outline', text: JSON.stringify(input.currentScope) },
    { role: 'prose_profile', text: JSON.stringify({ proseProfile: input.proseProfile, expressionNeeds: input.expressionNeeds ?? [] }) },
  ].map(item => ({ ...item, sha256: hash(item.text) }));
  const exclusion = request.learning === 'enabled' && request.sourceRelativePath ? await sourceExclusion({ source_relative_path: request.sourceRelativePath, source_prefix_characters: request.sourcePrefixCharacters ?? 12000 }) : { excluded_work_ids: [] };
  const packet = request.learning === 'enabled' ? await compileShortStageLearning({ workspaceRoot, bindingDirectory: taskRoot, inputs: roles,
    stage: request.stage ?? 'prose', excludedWorkIds: exclusion.excluded_work_ids })
    : { enabled: false, model_text: '', reason: 'Local learning is optional and was not requested' };
  const learningText = packet.model_text ?? '';
  const planning = ['direction', 'outline'].includes(request.stage)
    ? await loadShortSharedPlanningPolicy(workspaceRoot, request.stage, request.taskType) : null;
  const prompt = [
    input.effectivePolicy,
    input.originalUserRequirements,
    ...renderShortWriterMaterials({ facts: input.stableFacts, currentScope: input.currentScope, continuity: input.continuity,
      requirementPolicy: SHORT_REQUIREMENT_POLICY, proseProfile: input.proseProfile, previousText: input.previousText }, learningText),
    `## 原创与授权边界\n${input.originalityBoundary ?? ''}`,
    input.expressionNeeds?.length ? `## 本次表达需要\n${input.expressionNeeds.join('\n')}` : '',
    input.projectContext ? `## 关联项目只读资料\n以下资料不代表未来事件已经发生，事实截止位置以任务授权原文和已确认计划为准。\n${JSON.stringify(input.projectContext.artifacts?.map(({ role, text }) => ({ role, text })))}` : '',
    input.doNotCopy?.length ? `## 不可复制清单\n${JSON.stringify(input.doNotCopy)}` : '',
    input.authorizedSourceText ? `## 本篇授权原文（从截止位置承接）\n${input.authorizedSourceText}` : '',
    `## 本次输出\n${input.structureRequirement ?? ''}`,
  ].filter(Boolean).join('\n\n');
  return { backendVersion: SHORT_TASK_BACKEND_VERSION, writerRequestVersion: SHORT_WRITER_REQUEST_VERSION, prompt, learningText,
    ...(planning ? { planningPolicy: planning.policy, planningPolicyBindings: planning.bindings, planningPolicySha256: planning.sha256 } : {}),
    receipt: { enabled: packet.enabled, reason: packet.reason ?? null, ...packet.receipt, source_exclusion: exclusion },
    releaseBinding: packet.release_binding ?? null };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      if (Buffer.byteLength(input) > 8 * 1024 * 1024) throw new Error('short task input exceeds runtime limit');
    }
    process.stdout.write(JSON.stringify(await executeShortTaskRuntime(JSON.parse(input))));
  } catch (error) {
    process.stderr.write(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}
