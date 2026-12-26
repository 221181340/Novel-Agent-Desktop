import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortGenerationUnitV1 {
  generationUnitId: string;
  chapterIndex: number;
  chapterNumber: number;
  unitIndexWithinChapter: number;
  unitCountWithinChapter: number;
  targetChars: number;
  targetRange: [number, number];
  sceneRange?: { confirmedScene: string; confirmedEvents: string[]; startProgress: number; endProgress: number; mayCloseChapter: boolean };
}

/** Engineering capacity, not a literary chapter or emotion quota. */
export function resolveShortGenerationUnits(
  chapters: readonly { chapterNumber: number; targetChars: number; centralScene?: string; conflictEscalation?: string }[],
  existing?: { expectedSegments: number; generationUnits?: ShortGenerationUnitV1[] } | null,
  maximumUnitChars = 8_000,
): ShortGenerationUnitV1[] {
  const invalid = () => new ShortTaskValidationError("INVALID_GENERATION_UNITS", "生成单元与已确认文学章节不一致，不能混用旧运行");
  if (!Number.isSafeInteger(maximumUnitChars) || maximumUnitChars < 1 || !chapters.length
    || chapters.some((chapter) => !Number.isSafeInteger(chapter.targetChars) || chapter.targetChars < 1)) throw invalid();
  if (existing?.generationUnits) {
    const units = existing.generationUnits;
    if (!Array.isArray(units) || units.length !== existing.expectedSegments) throw invalid();
    for (const [chapterIndex, chapter] of chapters.entries()) {
      const selected = units.filter((unit) => unit.chapterIndex === chapterIndex);
      let cursor = 0;
      for (const [index, unit] of selected.entries()) {
        if (unit.chapterNumber !== chapter.chapterNumber || unit.unitIndexWithinChapter !== index + 1
          || unit.unitCountWithinChapter !== selected.length || !Array.isArray(unit.targetRange)
          || !Number.isSafeInteger(unit.targetChars) || unit.targetChars < 1
          || unit.targetRange[0] !== cursor || unit.targetRange[1] !== cursor + unit.targetChars
          || unit.generationUnitId !== `chapter-${chapter.chapterNumber}-unit-${index + 1}`) throw invalid();
        cursor += unit.targetChars;
      }
      if (cursor !== chapter.targetChars) throw invalid();
    }
    if (units.some((unit, index) => !chapters[unit.chapterIndex] || (index > 0 && unit.chapterIndex < units[index - 1]!.chapterIndex))) throw invalid();
    return units;
  }
  // Old runs have no recorded unit plan. Preserve their original partition exactly.
  if (existing && (!Number.isSafeInteger(existing.expectedSegments) || existing.expectedSegments < 1
    || (chapters.length > 1 && existing.expectedSegments !== chapters.length))) throw invalid();
  return chapters.flatMap((chapter, chapterIndex) => {
    const count = existing ? chapters.length === 1 ? existing.expectedSegments : 1 : Math.ceil(chapter.targetChars / maximumUnitChars);
    return Array.from({ length: count }, (_, index) => {
      const followsScene = !existing && typeof chapter.centralScene === "string";
      const start = followsScene ? index * maximumUnitChars : Math.floor(index * chapter.targetChars / count);
      const end = followsScene ? Math.min(chapter.targetChars, start + maximumUnitChars) : Math.floor((index + 1) * chapter.targetChars / count);
      return {
        generationUnitId: existing ? `legacy-segment-${chapterIndex + index + 1}` : `chapter-${chapter.chapterNumber}-unit-${index + 1}`,
        chapterIndex, chapterNumber: chapter.chapterNumber, unitIndexWithinChapter: index + 1,
        unitCountWithinChapter: count, targetChars: end - start, targetRange: [start, end] as [number, number],
        ...(followsScene ? { sceneRange: { confirmedScene: chapter.centralScene!, confirmedEvents: chapter.conflictEscalation ? [chapter.conflictEscalation] : [],
          startProgress: start / chapter.targetChars, endProgress: end / chapter.targetChars, mayCloseChapter: index === count - 1 } } : {}),
      };
    });
  });
}
