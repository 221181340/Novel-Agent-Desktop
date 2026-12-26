export type NovelEditorFormatAction =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bold"
  | "underline"
  | "strike"
  | "bulletList"
  | "orderedList"
  | "indent"
  | "outdent";

export interface NovelEditorFormatResult {
  content: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface NovelEditorFrontmatterParts {
  frontmatter: string;
  body: string;
}

/**
 * Keep machine-readable Markdown frontmatter out of the author-facing canvas.
 * The exact prefix is returned so callers can put it back before saving.
 */
export function splitNovelEditorFrontmatter(content: string): NovelEditorFrontmatterParts {
  const match = content.match(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u);
  if (!match) return { frontmatter: "", body: content };
  return { frontmatter: match[0], body: content.slice(match[0].length) };
}

export function joinNovelEditorFrontmatter(frontmatter: string, body: string): string {
  return frontmatter ? frontmatter + body : body;
}

function escapeEditorHtml(value: string) {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function markdownInlineToHtml(value: string) {
  return escapeEditorHtml(value)
    .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/giu, "<u>$1</u>")
    .replace(/`([^`\n]+)`/gu, "<code>$1</code>")
    .replace(/\*\*([^*\n]+?)\*\*/gu, "<strong>$1</strong>")
    .replace(/__([^_\n]+?)__/gu, "<strong>$1</strong>")
    .replace(/~~([^~\n]+?)~~/gu, "<s>$1</s>")
    .replace(/\*([^*\n]+?)\*/gu, "<em>$1</em>");
}

/** Render the supported Markdown subset into safe HTML for the visual editor. */
export function markdownToEditorHtml(content: string) {
  const lines = content.replace(/\r\n?/gu, "\n").split("\n");
  const blocks: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      blocks.push("<div><br></div>");
      index += 1;
      continue;
    }

    const heading = line.match(/^[\t ]*(#{1,6})[\t ]+(.*)$/u);
    if (heading) {
      blocks.push(`<h${heading[1].length}>${markdownInlineToHtml(heading[2])}</h${heading[1].length}>`);
      index += 1;
      continue;
    }

    const unordered = line.match(/^[\t ]*[-*+][\t ]+(.*)$/u);
    const ordered = line.match(/^[\t ]*\d+[.)][\t ]+(.*)$/u);
    if (unordered || ordered) {
      const orderedList = Boolean(ordered);
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index].match(orderedList
          ? /^[\t ]*\d+[.)][\t ]+(.*)$/u
          : /^[\t ]*[-*+][\t ]+(.*)$/u);
        if (!item) break;
        items.push(`<li>${markdownInlineToHtml(item[1])}</li>`);
        index += 1;
      }
      const tag = orderedList ? "ol" : "ul";
      blocks.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    if (/^[\t ]*>[\t ]?/u.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^[\t ]*>[\t ]?/u.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^[\t ]*>[\t ]?/u, ""));
        index += 1;
      }
      blocks.push(`<blockquote>${quoteLines.map(markdownInlineToHtml).join("<br>")}</blockquote>`);
      continue;
    }

    blocks.push(`<div>${markdownInlineToHtml(line)}</div>`);
    index += 1;
  }

  return blocks.join("");
}

function decodeEditorHtml(value: string) {
  return value
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, "\"")
    .replace(/&#39;|&#x27;/giu, "'")
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)));
}

function serializeEditorInline(value: string) {
  return value
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/giu, "**$2**")
    .replace(/<(u)\b[^>]*>([\s\S]*?)<\/\1>/giu, "<u>$2</u>")
    .replace(/<(s|strike|del)\b[^>]*>([\s\S]*?)<\/\1>/giu, "~~$2~~")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/giu, "*$2*")
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/giu, "`$1`")
    .replace(/<span\b[^>]*>([\s\S]*?)<\/span>/giu, "$1")
    .replace(/<(?!\/?u\b)[^>]+>/gu, "");
}

function serializeEditorList(body: string, ordered: boolean) {
  const items = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/giu)];
  return items.map((item, index) => {
    const value = serializeEditorInline(item[1]).replace(/\n+/gu, " ").trim();
    return `${ordered ? `${index + 1}.` : "-"} ${value}`;
  }).join("\n");
}

/** Convert the visual editor's allow-listed HTML subset back to Markdown for storage and AI context. */
export function editorHtmlToMarkdown(content: string) {
  const source = content.replace(/\r\n?/gu, "\n");
  const blocks: string[] = [];
  const blockPattern = /<(h([1-6])|ul|ol|p|div|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/giu;
  for (const match of source.matchAll(blockPattern)) {
    const tag = match[1].toLowerCase();
    const body = match[3];
    if (tag === "ul" || tag === "ol") {
      blocks.push(serializeEditorList(body, tag === "ol"));
      continue;
    }
    if (tag.startsWith("h")) {
      blocks.push(`${"#".repeat(Number(match[2]))} ${serializeEditorInline(body).trim()}`);
      continue;
    }
    const value = serializeEditorInline(body).trim();
    blocks.push(tag === "blockquote" && value
      ? value.split("\n").map((line) => `> ${line}`).join("\n")
      : value);
  }

  if (blocks.length === 0) {
    blocks.push(serializeEditorInline(source));
  }
  return decodeEditorHtml(blocks.join("\n"))
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

const INLINE_MARKERS = {
  bold: ["**", "**"],
  underline: ["<u>", "</u>"],
  strike: ["~~", "~~"],
} as const;

function clampSelection(content: string, start: number, end: number) {
  const safeStart = Math.max(0, Math.min(start, content.length));
  const safeEnd = Math.max(safeStart, Math.min(end, content.length));
  return { start: safeStart, end: safeEnd };
}

function applyInlineFormat(
  content: string,
  start: number,
  end: number,
  action: keyof typeof INLINE_MARKERS,
): NovelEditorFormatResult {
  const [open, close] = INLINE_MARKERS[action];
  const selected = content.slice(start, end);

  if (
    start >= open.length
    && content.slice(start - open.length, start) === open
    && content.slice(end, end + close.length) === close
  ) {
    const nextContent = content.slice(0, start - open.length)
      + selected
      + content.slice(end + close.length);
    return {
      content: nextContent,
      selectionStart: start - open.length,
      selectionEnd: end - open.length,
    };
  }

  if (selected.startsWith(open) && selected.endsWith(close) && selected.length >= open.length + close.length) {
    const inner = selected.slice(open.length, selected.length - close.length);
    const nextContent = content.slice(0, start) + inner + content.slice(end);
    return {
      content: nextContent,
      selectionStart: start,
      selectionEnd: start + inner.length,
    };
  }

  const nextContent = content.slice(0, start) + open + selected + close + content.slice(end);
  return {
    content: nextContent,
    selectionStart: start + open.length,
    selectionEnd: end + open.length,
  };
}

function lineRange(content: string, start: number, end: number) {
  const rangeStart = content.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const effectiveEnd = end > start && content[end - 1] === "\n" ? end - 1 : end;
  const nextBreak = content.indexOf("\n", effectiveEnd);
  const rangeEnd = nextBreak === -1 ? content.length : nextBreak;
  return { rangeStart, rangeEnd };
}

function headingLine(line: string, level: 0 | 1 | 2 | 3): string {
  const indent = line.match(/^[\t ]*/u)?.[0] ?? "";
  const body = line.slice(indent.length).replace(/^#{1,6}(?:[\t ]+|$)/u, "");
  if (level === 0) return indent + body;
  return `${indent}${"#".repeat(level)} ${body}`;
}

function listLineParts(line: string) {
  const match = line.match(/^([\t ]*)(?:(?:[-*+]\s+)|(?:\d+[.)]\s+))?(.*)$/u);
  return {
    indent: match?.[1] ?? "",
    body: match?.[2] ?? line,
  };
}

function transformLines(lines: string[], action: Exclude<NovelEditorFormatAction, keyof typeof INLINE_MARKERS>) {
  if (action === "paragraph") return lines.map((line) => headingLine(line, 0));
  if (action === "heading1") return lines.map((line) => headingLine(line, 1));
  if (action === "heading2") return lines.map((line) => headingLine(line, 2));
  if (action === "heading3") return lines.map((line) => headingLine(line, 3));

  if (action === "indent") {
    return lines.map((line) => line.length > 0 ? `　　${line}` : line);
  }

  if (action === "outdent") {
    return lines.map((line) => line
      .replace(/^　　/u, "")
      .replace(/^ {1,2}/u, "")
      .replace(/^\t/u, ""));
  }

  if (action === "bulletList") {
    const populated = lines.filter((line) => line.trim().length > 0);
    const alreadyBulleted = populated.length > 0
      && populated.every((line) => /^[\t ]*[-*+]\s+/u.test(line));
    return lines.map((line) => {
      if (line.trim().length === 0) return line;
      const { indent, body } = listLineParts(line);
      return alreadyBulleted ? `${indent}${body}` : `${indent}- ${body}`;
    });
  }

  const populated = lines.filter((line) => line.trim().length > 0);
  const alreadyOrdered = populated.length > 0
    && populated.every((line) => /^[\t ]*\d+[.)]\s+/u.test(line));
  let order = 0;
  return lines.map((line) => {
    if (line.trim().length === 0) return line;
    const { indent, body } = listLineParts(line);
    order += 1;
    return alreadyOrdered ? `${indent}${body}` : `${indent}${order}. ${body}`;
  });
}

export function applyNovelEditorFormat(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  action: NovelEditorFormatAction,
): NovelEditorFormatResult {
  const { start, end } = clampSelection(content, selectionStart, selectionEnd);
  if (action === "bold" || action === "underline" || action === "strike") {
    return applyInlineFormat(content, start, end, action);
  }

  const { rangeStart, rangeEnd } = lineRange(content, start, end);
  const original = content.slice(rangeStart, rangeEnd);
  const transformed = transformLines(original.split("\n"), action).join("\n");
  const nextContent = content.slice(0, rangeStart) + transformed + content.slice(rangeEnd);

  if (start === end) {
    const delta = transformed.length - original.length;
    const nextCaret = Math.max(rangeStart, Math.min(rangeStart + transformed.length, start + delta));
    return { content: nextContent, selectionStart: nextCaret, selectionEnd: nextCaret };
  }

  return {
    content: nextContent,
    selectionStart: rangeStart,
    selectionEnd: rangeStart + transformed.length,
  };
}
