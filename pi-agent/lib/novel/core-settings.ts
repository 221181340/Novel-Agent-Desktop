export type CoreSettingsJsonObject = Record<string, unknown>;
export type CoreSettingsPath = Array<string | number>;

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const DIRECTION_NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export function buildDirectionSelectionDraft(index: number): string {
  const directionNumber = DIRECTION_NUMERALS[index] ?? String(index + 1);
  return `采用方向${directionNumber}`;
}

function isObject(value: unknown): value is CoreSettingsJsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseCoreSettingsJson(content: string): CoreSettingsJsonObject {
  const parsed = JSON.parse(content) as unknown;
  if (!isObject(parsed)) throw new Error("核心设定文件必须是一个 JSON 对象");
  return parsed;
}

export function isShortCoreSettings(settings: CoreSettingsJsonObject): boolean {
  const schemaVersion = typeof settings.schema_version === "string" ? settings.schema_version : "";
  return schemaVersion.startsWith("short-") || Array.isArray(settings.candidate_directions);
}

export function coreSettingsStatusLabel(settings: CoreSettingsJsonObject): string {
  switch (settings.status) {
    case "confirmed": return "已确认";
    case "selected": return "已选定";
    case "draft": return "草稿";
    case "pending": return "待确认";
    default: return "核心设定";
  }
}

export function updateCoreSettingsJson(
  content: string,
  path: CoreSettingsPath,
  value: unknown,
): string {
  if (path.length === 0) throw new Error("核心设定字段路径不能为空");
  const root = parseCoreSettingsJson(content);
  let cursor: CoreSettingsJsonObject | unknown[] = root;

  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index];
    const nextSegment = path[index + 1];
    if (typeof segment === "string" && FORBIDDEN_PATH_KEYS.has(segment)) {
      throw new Error("核心设定字段路径不安全");
    }
    const existing = cursor[segment as never] as unknown;
    if (Array.isArray(existing) || isObject(existing)) {
      cursor = existing;
      continue;
    }
    const replacement: CoreSettingsJsonObject | unknown[] = typeof nextSegment === "number" ? [] : {};
    cursor[segment as never] = replacement as never;
    cursor = replacement;
  }

  const finalSegment = path[path.length - 1];
  if (typeof finalSegment === "string" && FORBIDDEN_PATH_KEYS.has(finalSegment)) {
    throw new Error("核心设定字段路径不安全");
  }
  cursor[finalSegment as never] = value as never;
  return `${JSON.stringify(root, null, 2)}\n`;
}
