import type { NovelStoryMode } from "./project-types.ts";

export const SHORT_CORE_SETTING_GROUPS = [
  {
    id: "positioning", title: "作品定位", number: "01",
    topics: [
      { title: "1. 题材与风格", fields: ["题材 / 标签", "目标平台", "主风格", "目标读者 / 平台特殊要求"] },
      { title: "2. 核心创意", fields: ["一句话故事想法", "核心卖点 / 希望区别于同类作品的地方"] },
    ],
  },
  {
    id: "characters", title: "人物与背景", number: "02",
    topics: [
      { title: "3. 主角", fields: ["身份与背景", "性格、行为特点与内在矛盾", "目标、欲望或执念", "弱点、困境或秘密"] },
      { title: "4. 重要人物与关系", fields: ["重要配角 / 主要对手", "各自的目标与立场", "初始关系、主要矛盾与期待的关系变化"] },
      { title: "5. 故事背景与规则", fields: ["时代、地点与社会环境", "特殊能力、世界规则与限制"] },
    ],
  },
  {
    id: "story", title: "核心故事构想", number: "03",
    topics: [
      { title: "6. 开局", fields: ["主角最初的处境", "引发故事的事件 / 想呈现的开篇"] },
      { title: "7. 核心冲突", fields: ["主要矛盾、主线目标与阻碍", "失败的代价"] },
      { title: "8. 关键剧情", fields: ["已经想到的事件、秘密、反转或名场面", "希望 AI 重点发挥的方向"] },
      { title: "9. 看点与情绪", fields: ["想突出的爽点、甜点、悬念或情感", "希望读者获得的体验 / 偏好的兑现方式"] },
      { title: "10. 结局方向", fields: ["结局类型 / 人物命运与关系", "需要兑现的期待 / 想表达的主题"] },
    ],
  },
  {
    id: "preferences", title: "创作偏好", number: "04",
    topics: [
      { title: "11. 叙事风格", fields: ["视角", "语言风格、氛围与节奏 / 重点描写内容"] },
      { title: "12. 预计篇幅", fields: ["预计总字数", "预计章节数"] },
      { title: "13. 要求与边界", fields: ["必须保留", "明确不要", "希望 AI 自由发挥的部分 / 其他补充"] },
    ],
  },
] as const;

export const LONG_CORE_SETTING_GROUPS = [
  {
    id: "positioning", title: "作品定位", number: "01",
    topics: [
      { title: "1. 题材、平台与风格", fields: ["主要题材", "细分类型 / 作品标签", "目标平台", "作品主风格（可多选或自由填写）", "目标读者群体", "平台适配的特殊要求"] },
      { title: "2. 核心创意与卖点", fields: ["一句话故事构想", "核心设定、脑洞或故事看点", "希望区别于同类作品的特色", "持续吸引追读的核心悬念或期待"] },
    ],
  },
  {
    id: "characters", title: "人物与世界观", number: "02",
    topics: [
      { title: "3. 主角设定", fields: ["身份、出身与初始处境", "性格、行为特点与价值观", "目标、欲望或执念", "能力、优势或特殊机遇", "弱点、缺陷、困境或秘密", "期望的人物成长或命运变化"] },
      { title: "4. 重要人物与关系", fields: ["重要配角 / 主要对手 / 核心势力", "各自的目标、诉求或立场", "初始关系与主要矛盾", "希望发展的情感关系、利益纠葛或阵营变化", "希望着重塑造的人物或群像"] },
      { title: "5. 背景与世界观", fields: ["时代、地点与社会环境", "世界格局、主要势力或社会秩序", "力量体系、系统、能力或特殊规则", "资源、等级、身份或其他重要限制", "希望后续展开的世界、领域或隐藏设定", "必须遵守的背景规则与限制"] },
    ],
  },
  {
    id: "story", title: "核心故事与长线发展", number: "03",
    topics: [
      { title: "6. 故事开局", fields: ["主角最初的处境", "引发故事的事件或命运转折", "初期面临的主要问题", "想呈现的开篇冲突、悬念、爽点或名场面"] },
      { title: "7. 核心冲突与长期主线", fields: ["贯穿全书的核心矛盾或主要问题", "主角最终的长期目标", "主要对手、敌对势力或核心阻碍", "失败的后果或代价", "希望故事逐步发展的主要方向"] },
      { title: "8. 关键剧情与阶段发展", fields: ["已经想到的重要事件或片段", "重要成长阶段、冒险、任务或人生转折", "希望出现的支线、势力冲突或关系变化", "长期伏笔、隐藏秘密或重大反转", "想呈现的高潮、名场面或人物互动", "希望 AI 重点发挥的剧情方向"] },
      { title: "9. 看点与追读吸引力", fields: ["希望突出的爽点、情感、悬念或其他看点", "主要情绪体验", "成长、实力提升、事业发展或关系推进方式", "重点呈现的冲突升级、局势变化或阶段高潮", "希望读者长期期待或关注的内容"] },
      { title: "10. 结局与主题", fields: ["最终结局类型", "主角最终的命运、成就或成长结果", "主要人物、重要关系或核心势力的最终走向", "结局要回应的核心矛盾、伏笔或情感期待", "希望表达的主题或思想"] },
    ],
  },
  {
    id: "preferences", title: "创作偏好", number: "04",
    topics: [
      { title: "11. 叙事风格与节奏", fields: ["叙事视角", "语言风格与整体氛围", "节奏偏好", "希望重点描写的内容", "其他叙事偏好"] },
      { title: "12. 篇幅与连载规模", fields: ["预计总字数", "预计总章节数", "预计分卷数量", "单章目标字数", "篇幅、分卷或连载方面的特殊要求"] },
      { title: "13. 要求与边界", fields: ["必须保留的设定、人物、情节或特殊要求", "明确不要的套路、情节或写法", "不希望触及的题材、内容或创作边界", "希望 AI 自由发挥的部分"] },
    ],
  },
] as const;

export function getNovelCoreSettingGroups(storyMode: NovelStoryMode) {
  return storyMode === "short" ? SHORT_CORE_SETTING_GROUPS : LONG_CORE_SETTING_GROUPS;
}

export function buildNovelCoreSettingPrompt(storyMode: NovelStoryMode, groupId?: typeof SHORT_CORE_SETTING_GROUPS[number]["id"]): string {
  const introduction = storyMode === "short"
    ? "只填写已经想好的内容，未填写的部分由 AI 合理补充；也可以直接写“全部随机”。目标平台由我填写，留空时由 AI 随机选择。提交后直接生成候选方向，待我选择后继续。"
    : "已明确的内容请优先尊重；未填写的部分由 AI 合理补充，也可以写“全部随机”。目标平台由我填写，留空时由 AI 随机选择。重要设定存在多种可能时，可在候选方向中提出不同方案，不要擅自改变已确定的核心设定。请先整理需求供我确认，再生成方向。";
  return `# ${storyMode === "short" ? "短篇" : "长篇"}网络小说 · 核心设定

${introduction}

${getNovelCoreSettingGroups(storyMode).filter((group) => !groupId || group.id === groupId)
  .map((group) => `## ${group.title}\n${group.topics.map((topic) => `${topic.title}\n${topic.fields.map((field) => `${field}：`).join("\n")}`).join("\n\n")}`)
  .join("\n\n")}
`;
}
