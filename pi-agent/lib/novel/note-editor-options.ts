export type NoteFontFamilyOption = {
  label: string;
  value: string;
  stack: string;
};

export type NoteColorOption = {
  label: string;
  value: string;
};

export type NoteColorGroup = {
  label: string;
  colors: NoteColorOption[];
};

export const NOTE_FONT_FAMILIES: NoteFontFamilyOption[] = [
  { label: "思源黑体", value: "Noto Sans SC Variable", stack: '"Noto Sans SC Variable", sans-serif' },
  { label: "思源宋体", value: "Noto Serif SC Variable", stack: '"Noto Serif SC Variable", serif' },
  { label: "微软雅黑", value: "Microsoft YaHei", stack: '"Microsoft YaHei", sans-serif' },
  { label: "宋体", value: "SimSun", stack: 'SimSun, serif' },
  { label: "楷体", value: "KaiTi", stack: 'KaiTi, serif' },
  { label: "仿宋", value: "FangSong", stack: 'FangSong, serif' },
  { label: "黑体", value: "SimHei", stack: 'SimHei, sans-serif' },
];

export const NOTE_FONT_SIZES = ["9", "10", "10.5", "11", "12", "14", "16", "18", "20", "22", "24", "26", "28", "36", "48", "72"] as const;

export const NOTE_TEXT_COLOR_GROUPS: NoteColorGroup[] = [
  {
    label: "主题色",
    colors: [
      { label: "黑色", value: "#000000" },
      { label: "深灰", value: "#262626" },
      { label: "灰色", value: "#595959" },
      { label: "浅灰", value: "#a6a6a6" },
      { label: "白色", value: "#ffffff" },
      { label: "深蓝", value: "#1f4e78" },
      { label: "蓝色", value: "#4472c4" },
      { label: "青色", value: "#00b0f0" },
      { label: "绿色", value: "#70ad47" },
      { label: "金色", value: "#ffc000" },
    ],
  },
  {
    label: "标准色",
    colors: [
      { label: "深红", value: "#c00000" },
      { label: "红色", value: "#ff0000" },
      { label: "橙色", value: "#ed7d31" },
      { label: "黄色", value: "#ffff00" },
      { label: "亮绿", value: "#00b050" },
      { label: "青绿", value: "#00b0a6" },
      { label: "亮蓝", value: "#0070c0" },
      { label: "靛蓝", value: "#002060" },
      { label: "紫色", value: "#7030a0" },
      { label: "品红", value: "#c000c0" },
    ],
  },
  {
    label: "柔和色",
    colors: [
      { label: "浅红", value: "#f4cccc" },
      { label: "浅橙", value: "#fce5cd" },
      { label: "浅黄", value: "#fff2cc" },
      { label: "浅绿", value: "#d9ead3" },
      { label: "浅青", value: "#d0e0e3" },
      { label: "浅蓝", value: "#c9daf8" },
      { label: "浅靛", value: "#cfe2f3" },
      { label: "浅紫", value: "#d9d2e9" },
      { label: "浅粉", value: "#ead1dc" },
      { label: "暖灰", value: "#d9d2c3" },
    ],
  },
  {
    label: "深色",
    colors: [
      { label: "酒红", value: "#7f0000" },
      { label: "棕色", value: "#843c0c" },
      { label: "橄榄", value: "#7f6000" },
      { label: "深绿", value: "#385723" },
      { label: "墨绿", value: "#006100" },
      { label: "深青", value: "#134f5c" },
      { label: "海军蓝", value: "#17365d" },
      { label: "藏蓝", value: "#203864" },
      { label: "深紫", value: "#4c1130" },
      { label: "褐灰", value: "#60497a" },
    ],
  },
];

export const NOTE_HIGHLIGHT_COLOR_GROUPS: NoteColorGroup[] = [
  {
    label: "高亮色",
    colors: [
      { label: "无高亮", value: "transparent" },
      { label: "黄色高亮", value: "#fff2cc" },
      { label: "明黄高亮", value: "#ffff00" },
      { label: "橙色高亮", value: "#fce5cd" },
      { label: "粉色高亮", value: "#f4cccc" },
      { label: "玫红高亮", value: "#ead1dc" },
      { label: "绿色高亮", value: "#d9ead3" },
      { label: "亮绿高亮", value: "#b6d7a8" },
      { label: "青色高亮", value: "#d0e0e3" },
      { label: "蓝色高亮", value: "#c9daf8" },
      { label: "紫色高亮", value: "#d9d2e9" },
      { label: "灰色高亮", value: "#d9d9d9" },
      { label: "深灰高亮", value: "#a6a6a6" },
    ],
  },
];

export const NOTE_TEXT_COLORS = NOTE_TEXT_COLOR_GROUPS.flatMap((group) => group.colors);
export const NOTE_HIGHLIGHT_COLORS = NOTE_HIGHLIGHT_COLOR_GROUPS.flatMap((group) => group.colors);

export const NOTE_ALLOWED_FONT_FAMILIES = new Set(
  NOTE_FONT_FAMILIES.map((font) => font.value.toLowerCase()),
);
export const NOTE_ALLOWED_FONT_SIZES = new Set(NOTE_FONT_SIZES.map((size) => `${size}pt`));
export const NOTE_ALLOWED_TEXT_COLORS = new Set(NOTE_TEXT_COLORS.map((color) => color.value.toLowerCase()));
export const NOTE_ALLOWED_HIGHLIGHT_COLORS = new Set(
  NOTE_HIGHLIGHT_COLORS.map((color) => color.value.toLowerCase()),
);
