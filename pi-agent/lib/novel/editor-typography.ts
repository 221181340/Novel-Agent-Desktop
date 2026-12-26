export const EDITOR_FONT_SIZE_STEPS = [14, 16, 18, 20, 22, 24, 26, 28] as const;

export type EditorFontSize = (typeof EDITOR_FONT_SIZE_STEPS)[number];

export const DEFAULT_EDITOR_FONT_SIZE: EditorFontSize = 16;

export function stepEditorFontSize(
  current: EditorFontSize,
  direction: -1 | 1,
): EditorFontSize {
  const currentIndex = EDITOR_FONT_SIZE_STEPS.indexOf(current);
  const safeIndex = currentIndex >= 0 ? currentIndex : EDITOR_FONT_SIZE_STEPS.indexOf(DEFAULT_EDITOR_FONT_SIZE);
  const nextIndex = Math.min(
    EDITOR_FONT_SIZE_STEPS.length - 1,
    Math.max(0, safeIndex + direction),
  );
  return EDITOR_FONT_SIZE_STEPS[nextIndex];
}
