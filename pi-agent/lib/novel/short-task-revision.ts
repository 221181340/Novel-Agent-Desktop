import { createHash } from "node:crypto";

import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortRevisionScopeSpan {
  spanId: string;
  expectedText: string;
  sourceOccurrence?: number;
  contextBefore: string;
  contextAfter: string;
}

export interface ShortRevisionPatch {
  spanId: string;
  expectedText: string;
  replacement: string;
  /** One-based occurrence inside the selected span; required when the text repeats. */
  occurrence?: number;
}

export interface ShortSceneSelection {
  sceneId: string;
  expectedText: string;
  occurrence?: number;
}

export interface ShortSceneRevision {
  scene: ShortSceneSelection;
  diff: { before: string; after: string };
}

export function buildShortSceneRevisionScope(original: string, scene: ShortSceneSelection) {
  if (!scene || typeof scene.sceneId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(scene.sceneId)
    || typeof scene.expectedText !== "string" || !scene.expectedText.trim() || [...scene.expectedText].length > 12_000) {
    throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "请选择一个不超过 12000 字的完整场景范围");
  }
  const chapters = original.split(/(?=^(?:#{1,6}\s*)?第[零〇一二三四五六七八九十百\d]+章)/mu).filter(item => item.trim());
  if (scene.expectedText.trim() === original.trim() || chapters.some(chapter => {
    const body = chapter.replace(/^(?:#{1,6}\s*)?第[^\n]*\n/u, "").trim();
    return scene.expectedText.trim() === chapter.trim() || scene.expectedText.trim() === body;
  })) throw new ShortTaskValidationError("REVISION_SCOPE_EXCEEDED", "场景重写不能替代整章或整稿重写，请回到计划处理");
  const matches = occurrences(original, scene.expectedText);
  if (!matches.length || (matches.length > 1 && scene.occurrence === undefined)
    || (scene.occurrence !== undefined && (!Number.isSafeInteger(scene.occurrence) || scene.occurrence < 1 || scene.occurrence > matches.length))) {
    throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "场景在当前稿中不存在或不唯一，请指定出现次序");
  }
  const start = matches[(scene.occurrence ?? 1) - 1]!;
  const end = start + [...scene.expectedText].length;
  return { ...scene, start, end, contextBefore: characterSlice(original, Math.max(0, start - 300), start), contextAfter: characterSlice(original, end, end + 300) };
}

export function applyShortSceneRevision(original: string, scene: ShortSceneSelection, replacement: string) {
  const scope = buildShortSceneRevisionScope(original, scene);
  if (typeof replacement !== "string" || !replacement.trim() || [...replacement].length > 16_000) {
    throw new ShortTaskValidationError("INVALID_REVISION_PATCH", "场景替换正文为空或超过 16000 字");
  }
  replacement = preserveRevisionParagraphEdges(scene.expectedText, replacement);
  return { text: characterSlice(original, 0, scope.start) + replacement + characterSlice(original, scope.end),
    changed: replacement !== scene.expectedText, scene, diff: { before: scene.expectedText, after: replacement } };
}

function preserveRevisionParagraphEdges(expectedText: string, replacement: string): string {
  if (!expectedText.trim()) return replacement;
  const leading = /^\s*/u.exec(expectedText)![0];
  const trailing = /\s*$/u.exec(expectedText)![0];
  // These separators also separate the unselected paragraphs from this selection.
  // The model remains free to change paragraphing within the selected content.
  if (leading.includes("\n")) replacement = replacement.replace(/^\s*/u, leading);
  if (trailing.includes("\n")) replacement = replacement.replace(/\s*$/u, trailing);
  return replacement;
}

function characterSlice(value: string, start: number, end?: number): string {
  return [...value].slice(start, end).join("");
}

function characterIndexOf(haystack: string, needle: string, fromCharacter = 0): number {
  const haystackCharacters = [...haystack];
  const needleCharacters = [...needle];
  if (needleCharacters.length === 0) return -1;
  outer: for (let index = fromCharacter; index <= haystackCharacters.length - needleCharacters.length; index += 1) {
    for (let offset = 0; offset < needleCharacters.length; offset += 1) {
      if (haystackCharacters[index + offset] !== needleCharacters[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

function occurrences(haystack: string, needle: string): number[] {
  const result: number[] = [];
  let cursor = 0;
  while (cursor <= [...haystack].length) {
    const located = characterIndexOf(haystack, needle, cursor);
    if (located < 0) break;
    result.push(located);
    cursor = located + Math.max(1, [...needle].length);
  }
  return result;
}

export function shortDraftSha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function buildShortRevisionScope(
  originalText: string,
  requested: Array<{ spanId: string; expectedText: string; occurrence?: number }> = [],
): ShortRevisionScopeSpan[] {
  const automatic = requested.length === 0;
  const selected = !automatic
    ? requested
    : [{ spanId: "tail", expectedText: characterSlice(originalText, Math.max(0, [...originalText].length - 2_000)) }];
  if (selected.length > 3) throw new ShortTaskValidationError("REVISION_SCOPE_EXCEEDED", "一次最多选择三个局部修订范围");
  const seenIds = new Set<string>();
  return selected.map((item, index) => {
    const spanId = item.spanId.trim();
    const expectedText = item.expectedText;
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(spanId) || seenIds.has(spanId)) {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", `第 ${index + 1} 个修订范围 ID 无效或重复`);
    }
    seenIds.add(spanId);
    if (!expectedText || [...expectedText].length > 4_000) {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", `第 ${index + 1} 个修订范围为空或超过 4000 字`);
    }
    const matches = occurrences(originalText, expectedText);
    const sourceOccurrence = item.occurrence ?? (automatic ? matches.length : undefined);
    if (matches.length === 0 || (matches.length > 1 && !sourceOccurrence)
      || (sourceOccurrence !== undefined && (!Number.isSafeInteger(sourceOccurrence) || sourceOccurrence < 1 || sourceOccurrence > matches.length))) {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", `第 ${index + 1} 个修订范围在当前稿中不存在或不唯一`);
    }
    const start = matches[(sourceOccurrence ?? 1) - 1]!;
    const end = start + [...expectedText].length;
    return {
      spanId,
      expectedText,
      ...(matches.length > 1 ? { sourceOccurrence } : {}),
      contextBefore: characterSlice(originalText, Math.max(0, start - 300), start),
      contextAfter: characterSlice(originalText, end, end + 300),
    };
  });
}

export function applyShortTaskRevisionPatches(
  originalText: string,
  scope: ShortRevisionScopeSpan[],
  patches: ShortRevisionPatch[],
): { text: string; changed: boolean; appliedPatches: ShortRevisionPatch[] } {
  if (!Array.isArray(patches) || patches.length > 3) {
    throw new ShortTaskValidationError("INVALID_REVISION_PATCH", "一次最多应用三个局部替换补丁");
  }
  const byId = new Map(scope.map((item) => [item.spanId, item]));
  const located: Array<ShortRevisionPatch & { start: number; end: number }> = [];
  for (const [index, patch] of patches.entries()) {
    const selected = byId.get(patch.spanId);
    if (!selected) throw new ShortTaskValidationError("INVALID_REVISION_PATCH", `第 ${index + 1} 个补丁不属于已选范围`);
    if (!patch.expectedText || [...patch.expectedText].length > 4_000 || [...patch.replacement].length > 10_000) {
      throw new ShortTaskValidationError("INVALID_REVISION_PATCH", `第 ${index + 1} 个补丁内容无效`);
    }
    const localMatches = occurrences(selected.expectedText, patch.expectedText);
    const occurrence = patch.occurrence;
    if (localMatches.length === 0 || (localMatches.length > 1 && !occurrence)) {
      throw new ShortTaskValidationError("INVALID_REVISION_PATCH", `第 ${index + 1} 个补丁原文不存在或不唯一`);
    }
    if (occurrence !== undefined && (!Number.isSafeInteger(occurrence) || occurrence < 1 || occurrence > localMatches.length)) {
      throw new ShortTaskValidationError("INVALID_REVISION_PATCH", `第 ${index + 1} 个补丁 occurrence 无效`);
    }
    const sourceMatches = occurrences(originalText, selected.expectedText);
    const scopeStart = sourceMatches[(selected.sourceOccurrence ?? 1) - 1]!;
    const start = scopeStart + localMatches[(occurrence ?? 1) - 1]!;
    const end = start + [...patch.expectedText].length;
    const replacement = preserveRevisionParagraphEdges(patch.expectedText, patch.replacement);
    if (patch.expectedText === replacement) continue;
    located.push({ ...patch, replacement, start, end });
  }
  located.sort((left, right) => left.start - right.start);
  for (let index = 1; index < located.length; index += 1) {
    if (located[index]!.start < located[index - 1]!.end) {
      throw new ShortTaskValidationError("REVISION_PATCH_OVERLAP", "局部修订补丁区间重叠");
    }
  }
  if (located.length === 0) return { text: originalText, changed: false, appliedPatches: [] };
  const source = [...originalText];
  let cursor = 0;
  const output: string[] = [];
  for (const patch of located) {
    output.push(source.slice(cursor, patch.start).join(""), patch.replacement);
    cursor = patch.end;
  }
  output.push(source.slice(cursor).join(""));
  const text = output.join("");
  return {
    text,
    changed: text !== originalText,
    appliedPatches: located.map(({ spanId, expectedText, replacement, occurrence }) => ({
      spanId, expectedText, replacement,
      ...(occurrence !== undefined ? { occurrence } : {}),
    })),
  };
}

function comparableText(value: string): string {
  return value.replace(/[\s\p{P}\p{S}]/gu, "");
}

function retainedNgramShare(original: string, revised: string, width = 4): number {
  if (original.length < width) return revised.includes(original) ? 1 : 0;
  const originalGrams = new Set<string>();
  const revisedGrams = new Set<string>();
  for (let index = 0; index <= original.length - width; index += 1) originalGrams.add(original.slice(index, index + width));
  for (let index = 0; index <= revised.length - width; index += 1) revisedGrams.add(revised.slice(index, index + width));
  let retained = 0;
  for (const gram of originalGrams) if (revisedGrams.has(gram)) retained += 1;
  return retained / Math.max(1, originalGrams.size);
}

export function assertScopedShortTaskRevision(originalText: string, revisedText: string): void {
  const original = comparableText(originalText);
  const revised = comparableText(revisedText);
  if (!revised) throw new ShortTaskValidationError("EMPTY_REVISION", "修订结果为空");
  if (original === revised) throw new ShortTaskValidationError("REVISION_UNCHANGED", "修订结果没有解决任何问题");
  if (revised.includes(original)) return;
  const lengthRatio = revised.length / Math.max(1, original.length);
  const retainedShare = retainedNgramShare(original, revised);
  if (lengthRatio < 0.65 || lengthRatio > 1.35 || retainedShare < 0.55) {
    throw new ShortTaskValidationError("REVISION_SCOPE_EXCEEDED", "修订改动过大；请保留未命中段落，只修改问题位置及直接依赖的相邻句");
  }
}
