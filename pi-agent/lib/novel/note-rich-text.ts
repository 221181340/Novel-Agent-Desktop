import sanitizeHtml from "sanitize-html";

import {
  NOTE_ALLOWED_FONT_FAMILIES,
  NOTE_ALLOWED_FONT_SIZES,
  NOTE_ALLOWED_HIGHLIGHT_COLORS,
  NOTE_ALLOWED_TEXT_COLORS,
} from "./note-editor-options.ts";

const NOTE_IMAGE_SOURCE = /^\/api\/novel\/notes\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpe?g|gif|webp)$/iu;
const LEGACY_NOTE_TEXT_COLORS = new Set([
  "#1f2937", "#7a5c4f", "#a45f52", "#436b5c", "#456b87", "#75558a",
]);
const LEGACY_NOTE_HIGHLIGHT_COLORS = new Set([
  "#fff1a8", "#f7d7cf", "#dcebdd", "#dce8f4", "#eadff0", "transparent",
]);
const ALLOWED_NOTE_TEXT_COLORS = new Set([...NOTE_ALLOWED_TEXT_COLORS, ...LEGACY_NOTE_TEXT_COLORS]);
const ALLOWED_NOTE_HIGHLIGHT_COLORS = new Set([
  ...NOTE_ALLOWED_HIGHLIGHT_COLORS,
  ...LEGACY_NOTE_HIGHLIGHT_COLORS,
]);

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function cssColorPatterns(colors: Set<string>): RegExp[] {
  const rgb = [...colors]
    .filter((color) => color.startsWith("#"))
    .map((color) => {
      const value = color.slice(1);
      const channels = value.length === 3
        ? [...value].map((item) => Number.parseInt(`${item}${item}`, 16))
        : [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)].map((item) => Number.parseInt(item, 16));
      return `rgb\\(\\s*${channels[0]}\\s*,\\s*${channels[1]}\\s*,\\s*${channels[2]}\\s*\\)`;
    });
  return [
    new RegExp(`^(?:${[...colors].join("|")})$`, "iu"),
    new RegExp(`^(?:${rgb.join("|")})$`, "iu"),
  ];
}

const TEXT_COLOR_PATTERNS = cssColorPatterns(ALLOWED_NOTE_TEXT_COLORS);
const HIGHLIGHT_COLOR_PATTERNS = [
  ...cssColorPatterns(ALLOWED_NOTE_HIGHLIGHT_COLORS),
  /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/iu,
];
const FONT_SIZE_PATTERNS = [
  /^(?:13|16|20|26)px$/u,
  new RegExp(`^(?:${[...NOTE_ALLOWED_FONT_SIZES].map((value) => value.replace(".", "\\.")).join("|")})$`, "u"),
];

/**
 * Server-side allow-list for persisted note HTML. The editor never stores
 * arbitrary external image URLs or active HTML, so reopening a note cannot
 * execute pasted scripts or depend on a remote page remaining online.
 */
export function sanitizeNovelNoteHtml(value: unknown): string {
  const source = typeof value === "string" ? value : "";
  if (!source) return "";
  return sanitizeHtml(source, {
    allowedTags: [
      "p", "div", "br", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "strike", "del",
      "ul", "ol", "li", "blockquote", "hr", "a", "span", "font", "figure", "img",
    ],
    allowedAttributes: {
      "*": ["style"],
      a: ["href", "target", "rel"],
      font: ["size", "color", "face"],
      figure: ["data-note-image", "data-align", "style"],
      img: ["src", "alt", "data-note-image-id"],
      ol: ["start"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    allowedStyles: {
      "*": {
        "text-align": [/^(?:left|center|right)$/u],
        "font-size": FONT_SIZE_PATTERNS,
        color: TEXT_COLOR_PATTERNS,
        "background-color": HIGHLIGHT_COLOR_PATTERNS,
      },
      figure: { width: [/^(?:2[4-9]|[3-9][0-9]|100)%$/u] },
    },
    transformTags: {
      a: (_tagName, attributes) => ({
        tagName: "a",
        attribs: {
          ...(attributes.href ? { href: attributes.href } : {}),
          target: "_blank",
          rel: "noopener noreferrer",
        },
      }),
      font: (_tagName, attributes) => {
        const size = ["2", "3", "4", "5"].includes(attributes.size) ? attributes.size : undefined;
        const color = attributes.color?.toLocaleLowerCase();
        const face = attributes.face?.trim();
        return {
          tagName: "font",
          attribs: {
            ...(size ? { size } : {}),
            ...(color && ALLOWED_NOTE_TEXT_COLORS.has(color) ? { color } : {}),
            ...(face && NOTE_ALLOWED_FONT_FAMILIES.has(face.toLowerCase()) ? { face } : {}),
            ...(attributes.style ? { style: attributes.style } : {}),
          },
        };
      },
      figure: (_tagName, attributes) => ({
        tagName: "figure",
        attribs: {
          "data-note-image": "true",
          "data-align": ["left", "center", "right"].includes(attributes["data-align"])
            ? attributes["data-align"]
            : "center",
          ...(attributes.style ? { style: attributes.style } : {}),
        },
      }),
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !NOTE_IMAGE_SOURCE.test(frame.attribs.src ?? ""),
    disallowedTagsMode: "discard",
    enforceHtmlBoundary: true,
  }).trim();
}

/** Convert the stored document to the canonical plain-text search/index value. */
export function novelNoteHtmlToPlainText(value: unknown): string {
  const sanitized = sanitizeNovelNoteHtml(value)
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<hr\b[^>]*>/giu, "\n")
    .replace(/<\/(?:p|div|h1|h2|h3|li|ul|ol|blockquote|figure)>/giu, "\n");
  const text = sanitizeHtml(sanitized, { allowedTags: [], allowedAttributes: {} })
    .replace(/\u00a0/gu, " ")
    .replace(/[\u200b-\u200d\ufeff]/gu, "");
  return text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replace(/[\t ]+/gu, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** Give schema-v1 plain-text notes a safe first rendering in the new editor. */
export function plainTextToNovelNoteHtml(value: unknown): string {
  const content = typeof value === "string" ? value.replace(/\r\n?/gu, "\n") : "";
  if (!content) return "";
  return content.split("\n").map((line) => line
    ? `<p>${escapeHtml(line)}</p>`
    : "<p><br /></p>").join("");
}

/** Count visible user text only; formatting, whitespace, links and images add zero. */
export function countNovelNoteCharacters(value: unknown): number {
  const content = typeof value === "string" ? value : "";
  return [...content.replace(/\s/gu, "")].length;
}

export const NOVEL_NOTE_MAX_PLAIN_TEXT = 200_000;
export const NOVEL_NOTE_MAX_RICH_HTML = 2_000_000;
