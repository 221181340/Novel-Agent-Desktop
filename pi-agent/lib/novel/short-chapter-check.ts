export interface ShortChapterCheck {
  /** This checks chapter structure only, never literary quality or scene coverage. */
  status: "matched" | "mismatch" | "unverified";
  expected: number[];
  observed: number[];
  missing: number[];
  unexpected: number[];
  duplicates: number[];
  empty: number[];
  inOrder: boolean;
}

function chapterNumber(value: string): number {
  if (/^\d+$/u.test(value)) return Number(value);
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let total = 0;
  let digit = 0;
  for (const character of value) {
    const unit = character === "十" ? 10 : character === "百" ? 100 : character === "千" ? 1000 : 0;
    if (unit) { total += (digit || 1) * unit; digit = 0; }
    else digit = digits[character] ?? 0;
  }
  return total + digit;
}

export function checkShortChapterHeadings(text: string, chapters: readonly { chapterNumber: number; title: string }[], headingPolicy: "required" | "untitled-single" = "required"): ShortChapterCheck {
  const lines = text.split(/\r?\n/u);
  const headings: Array<{ number: number; line: number }> = [];
  for (const [line, raw] of lines.entries()) {
    const title = raw.trim().replace(/^#{1,6}\s+/u, "").replace(/\s+#+$/u, "").replace(/^\*\*(.*?)\*\*$/u, "$1");
    if (title.length > 160) continue;
    const explicit = /^第([0-9零〇一二两三四五六七八九十百千]+)章(?:\s+[^。！？!?]*|[:：、][^。！？!?]*)?$/u.exec(title);
    const exact = title ? chapters.filter(chapter => chapter.title.trim() !== "" && chapter.title.trim() === title) : [];
    if (explicit) headings.push({ number: chapterNumber(explicit[1]!), line });
    else if (exact.length === 1) headings.push({ number: exact[0]!.chapterNumber, line });
  }
  const expected = chapters.map(chapter => chapter.chapterNumber);
  const observed = headings.map(heading => heading.number);
  const missing = expected.filter(number => !observed.includes(number));
  const unexpected = [...new Set(observed.filter(number => !expected.includes(number)))];
  const duplicates = [...new Set(observed.filter((number, index) => observed.indexOf(number) !== index))];
  const empty = headings.filter((heading, index) => !lines.slice(heading.line + 1, headings[index + 1]?.line).join("\n").trim()).map(heading => heading.number);
  const inOrder = observed.length === expected.length && observed.every((number, index) => number === expected[index]);
  if (headingPolicy === "untitled-single" && expected.length === 1 && !observed.length && text.trim()) {
    return { status: "matched", expected, observed, missing: [], unexpected, duplicates, empty, inOrder: true };
  }
  return { status: headingPolicy === "untitled-single" && expected.length !== 1 ? "mismatch"
    : !observed.length || !expected.length ? "unverified" : missing.length || unexpected.length || duplicates.length || empty.length || !inOrder ? "mismatch" : "matched",
    expected, observed, missing, unexpected, duplicates, empty, inOrder };
}

export function shortChapterCheckIssue(check?: ShortChapterCheck): string | null {
  if (check?.status !== "mismatch") return null;
  return `章节与已确认范围不一致：应有第 ${check.expected.join("、")} 章，识别到第 ${check.observed.join("、")} 章`
    + (check.missing.length ? `；缺少第 ${check.missing.join("、")} 章` : "")
    + (check.empty.length ? `；第 ${check.empty.join("、")} 章只有标题` : "")
    + (check.duplicates.length ? `；第 ${check.duplicates.join("、")} 章重复` : "")
    + (!check.inOrder && !check.missing.length && !check.duplicates.length ? "；章号或顺序需要核对" : "");
}
