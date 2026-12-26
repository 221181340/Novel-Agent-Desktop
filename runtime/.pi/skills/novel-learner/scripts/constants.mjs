export const PIPELINE_VERSION = "2.0.0";
export const SCHEMA_VERSION = "2.0.0";
export const PROMPT_VERSION = "2.0.32";
export const RULE_SCHEMA_VERSION = "3.0.0";
export const RULE_EVOLUTION_VERSION = "1.0.0";
export const DEFAULT_LEARNING_SOURCE_DIRECTORY = "learning-sources";

export const BATCH_PLAN_VERSION = "1.0.0";
export const DEFAULT_SEMANTIC_BATCH_CHARACTERS = 18_000;
export const DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS = 12;
export const DEFAULT_CHAPTER_BATCH_CHARACTERS = 14_000;
export const DEFAULT_CHAPTER_BATCH_MAX_CHAPTERS = 5;
export const DEFAULT_CHAPTER_OUTPUT_TOKEN_BUDGET = 18_000;
export const DEFAULT_CHAPTER_OUTPUT_TOKENS_PER_CARD = 1_300;
export const DEFAULT_FOCUS_BATCH_CHARACTERS = 12_000;
export const DEFAULT_FOCUS_BATCH_MAX_CHAPTERS = 2;
export const STORY_STAGE_WINDOW_CHAPTERS = 80;
export const STORY_STAGE_WINDOW_OVERLAP = 4;

export const FOCUS_SELECTION_VERSION = "2.0.0";
export const FOCUS_BUDGET_CHARACTER_UNIT = 100_000;
export const FOCUS_BUDGET_BASE = 6;
export const FOCUS_BUDGET_LOG_FACTOR = 8;
export const FOCUS_BUDGET_MINIMUM = 8;
export const FOCUS_BUDGET_MAXIMUM = 48;
export const FOCUS_BUDGET_OVERFLOW = 8;

export const WRITING_SKILLS = Object.freeze({
	"novel-story-director": ["story_architecture", "character", "relationship"],
	"novel-outline-planner": [
		"story_architecture",
		"stage_volume",
		"character",
		"relationship",
		"information_gap",
		"reversal",
		"foreshadowing",
		"emotion",
		"pacing",
	],
	"novel-volume-planner": ["stage_volume", "relationship", "foreshadowing", "emotion", "pacing"],
	"novel-chapter-planner": [
		"chapter",
		"scene",
		"conflict",
		"information_gap",
		"reversal",
		"foreshadowing",
		"emotion",
		"pacing",
	],
	"novel-prose-writer": ["scene", "conflict", "emotion", "prose_expression", "character_voice", "human_texture"],
	"novel-editor": [
		"story_architecture",
		"character",
		"relationship",
		"stage_volume",
		"chapter",
		"scene",
		"conflict",
		"information_gap",
		"reversal",
		"foreshadowing",
		"emotion",
		"prose_expression",
		"character_voice",
		"human_texture",
		"pacing",
		"failure_revision",
		"continuity",
	],
	"novel-reviser": ["failure_revision"],
	"novel-continuity-manager": ["continuity", "information_gap", "foreshadowing"],
});

export const KNOWLEDGE_DOMAINS = Object.freeze([
	"story_architecture",
	"character",
	"relationship",
	"stage_volume",
	"chapter",
	"scene",
	"conflict",
	"information_gap",
	"reversal",
	"foreshadowing",
	"emotion",
	"prose_expression",
	"character_voice",
	"human_texture",
	"pacing",
	"failure_revision",
	"continuity",
]);

export const PRIMARY_CATEGORY_TAGS = Object.freeze([
	"现代言情",
	"古代言情",
	"年代言情",
	"幻想言情",
]);

export const BRANCH_CATEGORY_TAGS = Object.freeze([
	"豪门总裁",
	"校园言情",
	"职场言情",
	"悬疑言情",
]);

export const AUXILIARY_CATEGORY_TAGS = Object.freeze([
	...BRANCH_CATEGORY_TAGS,
	"豪门世家",
	"职场情缘",
	"校园青春",
	"先婚后爱",
	"契约婚姻",
	"追妻火葬场",
	"破镜重圆",
	"暗恋成真",
	"强取豪夺",
	"甜宠",
	"虐恋",
	"双向救赎",
	"欢喜冤家",
	"久别重逢",
]);

export const STORY_TAGS = Object.freeze([
	"重生",
	"复仇",
	"真假千金",
	"打脸",
	"反转",
	"女强",
	"虐渣",
	"事业逆袭",
	"马甲",
	"商战",
	"犯罪心理",
	"悬疑推理",
	"娱乐圈",
	"医学",
	"电竞",
	"身世秘密",
	"都市异能",
	"系统",
	"穿书",
]);

export const CATEGORY_TAGS = Object.freeze([
	...PRIMARY_CATEGORY_TAGS,
	...AUXILIARY_CATEGORY_TAGS,
	...STORY_TAGS,
]);

export const EVIDENCE_TYPES = Object.freeze(["support", "challenge", "failure", "boundary"]);
export const EVIDENCE_SCOPES = Object.freeze(["single_scene", "multi_scene", "chapter", "cross_chapter"]);
export const MECHANISM_CASE_KINDS = Object.freeze(["success", "failure", "challenge", "boundary", "revision"]);
export const EMOTIONAL_RETRIEVAL_DIMENSIONS = Object.freeze([
	"emotional_debt",
	"personal_trigger",
	"sacrifice_betrayal_contrast",
	"relationship_wound",
	"humiliation_payoff",
	"regret_payoff",
	"dogblood_escalation",
	"inner_outer_conflict",
	"emotional_carrier",
	"emotional_choice",
]);
export const HOOK_POSITIONS = Object.freeze(["opening", "scene", "chapter_end", "stage"]);
export const HOOK_EFFECTIVENESS = Object.freeze(["effective", "ineffective", "mixed", "not_applicable"]);
export const PUBLISH_DECISIONS = Object.freeze(["publish", "do_not_publish"]);
export const FORESHADOWING_OPERATIONS = Object.freeze(["埋设", "强化", "遮蔽", "误导", "部分揭示", "完整回收", "延期", "废弃"]);
export const RULE_RELATIONS = Object.freeze(["support", "extend", "challenge", "split", "merge", "deprecate", "new"]);
export const RULE_STATUSES = Object.freeze(["candidate", "active", "challenged", "superseded", "deprecated", "merged"]);
export const RETRIEVABLE_RULE_STATUSES = Object.freeze(["active", "challenged"]);
export const PIPELINE_STAGES = Object.freeze([
	"semantic_learning",
	"story_focus_arbitration",
	"book_classification",
	"focus_chapter_learning",
	"opening_super_learning",
	"synthesis_structure_experience",
	"synthesis_knowledge_compilation",
	"completed",
]);

export const ALLOWED_CROSS_SKILL_DEPENDENCIES = Object.freeze({
	"novel-outline-planner": ["novel-story-director"],
	"novel-volume-planner": ["novel-outline-planner"],
	"novel-chapter-planner": ["novel-volume-planner", "novel-outline-planner", "novel-continuity-manager"],
	"novel-prose-writer": ["novel-chapter-planner", "novel-continuity-manager"],
	"novel-editor": Object.keys(WRITING_SKILLS).filter((skill) => skill !== "novel-editor"),
	"novel-reviser": ["novel-editor"],
	"novel-story-director": [],
	"novel-continuity-manager": [],
});
