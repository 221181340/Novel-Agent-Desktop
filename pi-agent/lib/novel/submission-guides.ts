export type SubmissionGuideTag = "男频" | "女频" | "短篇" | "长篇" | "免费" | "付费" | "社区";

export interface SubmissionGuideStep {
  title: string;
  detail: string;
}

export interface SubmissionGuideLink {
  label: string;
  url: string;
  kind: "submission" | "announcement";
}

export interface SubmissionGuide {
  id: string;
  name: string;
  shortName: string;
  mark: string;
  accent: string;
  tags: readonly SubmissionGuideTag[];
  summary: string;
  suitableFor: string;
  preparation: readonly string[];
  steps: readonly SubmissionGuideStep[];
  pitfalls: readonly string[];
  links: readonly SubmissionGuideLink[];
  lastVerifiedAt: string;
}

/**
 * A small, human-facing index of platform submission flows.
 *
 * The copy is deliberately a concise workflow summary, not a mirror of any
 * platform's guide. Rules, contracts and benefits change frequently, so each
 * entry points back to the platform's own writer centre or notice page.
 */
export const SUBMISSION_GUIDES: readonly SubmissionGuide[] = [
  {
    id: "qidian",
    name: "起点中文网",
    shortName: "起点",
    mark: "起",
    accent: "orange",
    tags: ["男频", "长篇", "付费"],
    summary: "适合连载型长篇，流程围绕作家专区、作品创建、持续更新和签约展开。",
    suitableFor: "玄幻、都市、历史、科幻等希望稳定连载并经营长期读者的作品。",
    preparation: ["准备书名、简介、题材和首章", "确定笔名并完成实名认证", "先备好可连续更新的章节库存"],
    steps: [
      { title: "进入作家专区", detail: "使用阅文账号登录官方作家入口，完成作者资料。" },
      { title: "创建作品", detail: "选择频道、分类和标签，填写书名与作品简介。" },
      { title: "上传并发布", detail: "按章节编辑正文，检查敏感词和排版后提交发布。" },
      { title: "保持更新", detail: "按自己的更新计划连载，关注字数、读者反馈与数据。" },
      { title: "申请签约", detail: "达到平台要求后，在作家专区查看签约提示并按页面提交。" },
    ],
    pitfalls: ["不要把签约、推荐或保底条件当作固定承诺；以当日作家专区为准。", "投稿前保留自己的原稿版本和发布时间记录。"],
    links: [
      { label: "官方作家专区", url: "https://write.qq.com/", kind: "submission" },
      { label: "阅文帮助中心", url: "https://help.yuewen.com/", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "fanqie",
    name: "番茄小说",
    shortName: "番茄",
    mark: "番",
    accent: "red",
    tags: ["男频", "女频", "长篇", "免费"],
    summary: "从创作中心创建作品，按平台分类发布，并在官方作家专区查看规则、福利和公告。",
    suitableFor: "希望免费阅读、依靠持续更新和平台活动获得曝光的长篇或短故事。",
    preparation: ["准备作品方向、标签和开篇章节", "完成账号及实名认证", "先读创作中心的规则与内容治理公告"],
    steps: [
      { title: "打开创作中心", detail: "从番茄小说官方作家专区进入创作中心。" },
      { title: "新建作品", detail: "填写书名、简介、分类、标签和封面信息。" },
      { title: "提交首章", detail: "编辑正文并发布首章，留意平台的内容审核提示。" },
      { title: "持续连载", detail: "按更新计划发布章节，使用创作中心查看数据与读者反馈。" },
      { title: "查看福利与公告", detail: "活动、签约和治理规则以官方公告页的最新版本为准。" },
    ],
    pitfalls: ["平台会持续更新标签、推荐和内容治理规则，旧攻略不能替代公告。", "不要为了追求推荐而堆砌标题党或重复表达。"],
    links: [
      { label: "官方创作中心", url: "https://fanqienovel.com/writer/zone/", kind: "submission" },
      { label: "官方公告中心", url: "https://fanqienovel.com/writer/zone/notice", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "jjwxc",
    name: "晋江文学城",
    shortName: "晋江",
    mark: "晋",
    accent: "teal",
    tags: ["女频", "长篇", "付费"],
    summary: "先注册作者笔名，再创建专栏和作品；授权、发表及签约规则需要逐项确认。",
    suitableFor: "言情、纯爱、衍生和女性向长篇，适合重视专栏经营与读者互动的作者。",
    preparation: ["注册作者笔名并阅读作者协议", "准备作品简介、标签和授权选择", "确认章节顺序与更新节奏"],
    steps: [
      { title: "注册作者", detail: "进入晋江作者管理入口，完成作者注册和登录。" },
      { title: "创建专栏与作品", detail: "建立专栏后填写作品基本资料、分类与授权说明。" },
      { title: "发布章节", detail: "按章节上传正文，检查排版后保存或发表。" },
      { title: "维护连载", detail: "管理章节、评论和读者互动，保持作品状态清晰。" },
      { title: "查看签约入口", detail: "符合条件后按站内提示申请，具体门槛以平台规则为准。" },
    ],
    pitfalls: ["晋江强调原创与授权选择，发布前先读作者注册协议和授权说明。", "不要把读者积分、榜单或活动资格理解为签约保证。"],
    links: [
      { label: "官方作者入口", url: "https://my.jjwxc.net/", kind: "submission" },
      { label: "官方帮助中心", url: "https://help.jjwxc.net/", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "qimao",
    name: "七猫中文网",
    shortName: "七猫",
    mark: "七",
    accent: "green",
    tags: ["男频", "女频", "长篇", "免费"],
    summary: "作家助手提供成为作家、作品创作、福利和公告入口，适合先了解保障政策再投稿。",
    suitableFor: "希望尝试免费阅读、全勤与保底等作家政策，并持续连载的新人作者。",
    preparation: ["确定男频或女频方向", "准备书名、简介、标签和开篇", "先阅读最新签约政策与活动公告"],
    steps: [
      { title: "进入作家助手", detail: "从七猫官方作家助手进入登录或注册流程。" },
      { title: "成为作家", detail: "按页面完成作者资料与身份信息，并阅读平台协议。" },
      { title: "创建作品", detail: "填写作品资料，选择频道和题材后开始创作。" },
      { title: "提交章节", detail: "上传正文并按更新计划连载，留意审核反馈。" },
      { title: "查看福利与签约", detail: "在作家助手中查看最新政策、活动和签约提示。" },
    ],
    pitfalls: ["保底、全勤、征文和签约政策会分阶段调整，务必打开最新公告。", "不要只看宣传标题，点击进入政策正文确认适用条件。"],
    links: [
      { label: "官方作家助手", url: "https://zhushou.qimao.com/become-author", kind: "submission" },
      { label: "七猫官方站", url: "https://www.qimao.com/", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "shuqi",
    name: "书旗小说",
    shortName: "书旗",
    mark: "旗",
    accent: "blue",
    tags: ["男频", "女频", "长篇"],
    summary: "从书旗原创创作平台登录，创建作品并查看投稿声明、版权声明等官方说明。",
    suitableFor: "希望在阿里文学生态内尝试长篇连载，并关注版权合作说明的作者。",
    preparation: ["准备笔名与实名信息", "准备作品简介、分类和首章", "阅读原创创作平台服务协议和投稿声明"],
    steps: [
      { title: "登录创作平台", detail: "进入书旗原创创作平台，注册或登录作者账号。" },
      { title: "新建作品", detail: "填写作品基础资料，选择题材并保存草稿。" },
      { title: "编辑正文", detail: "按章节录入正文，完成检查后提交发布。" },
      { title: "持续更新", detail: "根据自己的节奏发布章节，留意平台反馈。" },
      { title: "查看合作说明", detail: "签约、版权和收益以平台最新页面及协议为准。" },
    ],
    pitfalls: ["投稿声明和原创协议属于关键条款，提交前不要跳过。", "第三方攻略里的收益数字可能已经过期。"],
    links: [
      { label: "官方创作平台", url: "https://write.shuqi.com/", kind: "submission" },
      { label: "投稿声明入口", url: "https://write.shuqi.com/", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "zhihu-salt",
    name: "知乎盐选",
    shortName: "盐选",
    mark: "盐",
    accent: "indigo",
    tags: ["短篇", "社区", "付费"],
    summary: "适合短篇故事和知识型内容，通常从知乎创作中心的投稿或收益变现入口开始。",
    suitableFor: "擅长短篇叙事、反转、现实议题或知识表达，希望先验证选题的作者。",
    preparation: ["准备完整稿件或可供审核的样稿", "明确内容类型与读者问题", "先阅读社区规范和版权要求"],
    steps: [
      { title: "进入创作中心", detail: "登录知乎后打开创作中心，查看投稿和收益变现入口。" },
      { title: "选择投稿方式", detail: "按页面提示上传文档、选择已发布内容或开始创作。" },
      { title: "完善内容", detail: "补充标题、摘要、封面和必要的版权信息。" },
      { title: "提交审核", detail: "提交后等待编辑或平台审核，按反馈修改。" },
      { title: "查看合作规则", detail: "盐选资格、稿酬和内容规范以创作中心当期页面为准。" },
    ],
    pitfalls: ["盐选并非所有账号都能直接开通，入口和资格以创作中心显示为准。", "投稿前确认作品的原创权和可授权范围。"],
    links: [
      { label: "官方创作中心", url: "https://www.zhihu.com/creator", kind: "submission" },
      { label: "知乎服务条款", url: "https://www.zhihu.com/terms", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "lofter",
    name: "LOFTER",
    shortName: "LOFTER",
    mark: "乐",
    accent: "purple",
    tags: ["短篇", "社区"],
    summary: "以博客和社区发布为主，适合先公开作品、积累同好反馈，再关注创作者扶持。",
    suitableFor: "同人、短篇、随笔和兴趣向连载，重视标签、互动与社区氛围的作者。",
    preparation: ["准备博客域名与账号", "整理标题、正文和相关标签", "阅读社区规范与版权说明"],
    steps: [
      { title: "开通博客", detail: "注册或登录 LOFTER，创建自己的博客空间。" },
      { title: "发布文字作品", detail: "网页版可选择文字或长文章类型，编辑并发布内容。" },
      { title: "使用标签", detail: "为作品添加准确标签，方便同好发现和订阅。" },
      { title: "经营互动", detail: "通过评论、推荐和分享观察读者反馈。" },
      { title: "查看创作者扶持", detail: "达人认证与活动规则以官方帮助中心的最新说明为准。" },
    ],
    pitfalls: ["标签应与内容相关，避免刷屏、错配或使用引起误解的标签。", "转载、改编和商业使用前先确认作品版权许可。"],
    links: [
      { label: "官方平台", url: "https://www.lofter.com/", kind: "submission" },
      { label: "新手教程与社区规范", url: "https://www.lofter.com/beginnercourse", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
  {
    id: "chuangshi",
    name: "创世中文网",
    shortName: "创世",
    mark: "创",
    accent: "orange",
    tags: ["男频", "长篇", "付费"],
    summary: "与起点同属阅文生态，使用统一作家入口，具体频道和政策以创世相关页面为准。",
    suitableFor: "玄幻、历史、都市、游戏等偏男频长篇连载题材。",
    preparation: ["确定频道和作品卖点", "准备书名、简介、开篇章节", "了解阅文作家协议与版权说明"],
    steps: [
      { title: "登录阅文作家入口", detail: "使用官方作家专区账号进入作品管理。" },
      { title: "创建创世作品", detail: "选择创世中文网对应频道并填写作品资料。" },
      { title: "发布章节", detail: "完成正文编辑、检查和章节发布。" },
      { title: "持续连载", detail: "保持稳定更新，观察作品数据与读者反馈。" },
      { title: "查看签约提示", detail: "具体签约和福利条件以官方作家专区的最新提示为准。" },
    ],
    pitfalls: ["阅文各站点的频道、活动和合同不一定完全相同，提交前确认对应站点。", "不要用旧截图或第三方口径替代当前协议。"],
    links: [
      { label: "官方作家专区", url: "https://write.qq.com/", kind: "submission" },
      { label: "阅文帮助中心", url: "https://help.yuewen.com/", kind: "announcement" },
    ],
    lastVerifiedAt: "2026-09-01",
  },
];

export function getSubmissionGuideById(id: string): SubmissionGuide | undefined {
  return SUBMISSION_GUIDES.find((guide) => guide.id === id);
}


