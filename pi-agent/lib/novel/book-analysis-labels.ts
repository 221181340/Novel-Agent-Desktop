const CHINESE_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;
const CHINESE_UNITS = ["千", "百", "十", ""] as const;

function chineseOrdinal(value: number): string {
  const ordinal = Math.max(1, Math.trunc(value));
  if (ordinal > 9_999) return ordinal.toLocaleString("zh-CN");
  const padded = String(ordinal).padStart(4, "0");
  let result = "";
  let needsZero = false;
  for (let index = 0; index < padded.length; index += 1) {
    const digit = Number(padded[index]);
    if (digit === 0) {
      if (result && /[1-9]/u.test(padded.slice(index + 1))) needsZero = true;
      continue;
    }
    if (needsZero) {
      result += "零";
      needsZero = false;
    }
    const unit = CHINESE_UNITS[index];
    if (!(digit === 1 && unit === "十" && result === "")) result += CHINESE_DIGITS[digit];
    result += unit;
  }
  return result || CHINESE_DIGITS[1];
}

function stripChapterPrefix(value: string): string {
  return value
    .replace(/^第\s*[零〇一二三四五六七八九十百千万两0-9]+\s*[章节回篇]\s*[.、．:：—-]?\s*/u, "")
    .replace(/^chapter\s*\d+\s*[.、．:：—-]?\s*/iu, "")
    .replace(/^\d{1,4}\s*[.、．:：]\s*/u, "")
    .trim();
}

export function formatBookAnalysisChapterLabel(chapter: { ordinal: number; title: string }): string {
  const title = chapter.title.normalize("NFKC").trim();
  if (/^(?:全文|序章|楔子|引子|前言)$/u.test(title)) return title;
  const label = `第${chineseOrdinal(chapter.ordinal)}章`;
  const meaningfulTitle = stripChapterPrefix(title);
  return meaningfulTitle ? `${label} · ${meaningfulTitle}` : label;
}
