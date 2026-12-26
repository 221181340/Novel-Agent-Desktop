import {
	artifactContract,
	domainContract,
	GLOBAL_REQUIREMENTS,
	OPENING_CHAPTER_CHECKS,
	OPENING_MECHANISM_CHECKS,
	responseContract,
} from "../requirements.mjs";
import { WRITING_SKILLS } from "../constants.mjs";
import { JSON_ONLY, sourceBlock } from "./common.mjs";

const shared = `前三章专项只能在连续语义学习和轻量章节索引完成后重新读取完整原文。分析内容、深度、流程和专项产物不得压缩。位置不保证质量；成功、失败、边界、修订和不发布分别判断。\n${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}`;

export function openingChapterPrompt({ bookId, chapterNumber, title, synopsis, chapter, chapterIndex }) {
	return `对开篇第${chapterNumber}章执行最高等级逐章卡学习。${JSON_ONLY}
作品：${bookId}。${shared}

${artifactContract("opening_chapter_card", OPENING_CHAPTER_CHECKS[chapterNumber])}

${responseContract("opening_chapter")}
书名：${title || "未提供"}
简介：${synopsis || "未提供"}
轻量章节索引：${JSON.stringify(chapterIndex)}
完整原文：
${sourceBlock([chapter])}`;
}

export function openingScenePrompt({ bookId, chapters, openingChapterCards }) {
	const chapterIds = chapters.map((chapter) => chapter.chapter_id).join(", ");
	return `对前三章每一个真实场景做逐场景精拆。${JSON_ONLY}
作品：${bookId}。${shared}
chapter_id contract: every output chapter_id must exactly equal one of [${chapterIds}]. Do not merge or concatenate chapter IDs; for a scene crossing a chapter boundary, assign the scene to the chapter where it starts.
先根据时空、目标和主要对手变化划分场景，不按段落机械切分；区分表面动作和真正改变局面。

${artifactContract("opening_scene_card")}

${responseContract("opening_scenes")}
opening_scene_cards 数组每项严格符合真源。
逐章专项卡：${JSON.stringify(openingChapterCards)}
前三章完整原文：
${sourceBlock(chapters)}`;
}

export function openingProsePrompt({ bookId, chapters, programStatistics }) {
	return `对前三章执行正文微观学习。${JSON_ONLY}
作品：${bookId}。${shared}
程序统计只作证据，实际效果依据正文判断；统计频率不得直接发布规则。

${artifactContract("opening_prose_case")}

程序统计真源：
${artifactContract("opening_prose_statistics")}

正文表达和生活质感需求真源：
${domainContract(["prose_expression", "character_voice", "human_texture"])}

${responseContract("opening_prose")}
opening_prose_cases 恰好三项且每章一项。
程序统计：${JSON.stringify(programStatistics)}
前三章完整原文：
${sourceBlock(chapters)}`;
}

export function openingEditorPrompt({ bookId, chapters, chapterCards, sceneCards, proseCases }) {
	return `模拟编辑逐章审稿前三章。${JSON_ONLY}
作品：${bookId}。${shared}
每个问题必须给出原文定位证据、读者影响、问题层级、不改核心剧情的修复和验收问题；禁止空泛评价。

${artifactContract("opening_editor_review")}

失败与修订需求真源：
${domainContract(["failure_revision"])}

${responseContract("opening_editor")}
逐章卡：${JSON.stringify(chapterCards)}
场景卡：${JSON.stringify(sceneCards)}
正文案例：${JSON.stringify(proseCases)}
原文：
${sourceBlock(chapters)}`;
}

export function openingBundlePrompt({ bookId, chapterCards, sceneCards, editorReview }) {
	return `执行前三章组合学习，不再读取或复述原文。${JSON_ONLY}
作品：${bookId}。

${artifactContract("opening_bundle")}

${responseContract("opening_bundle")}
逐章卡：${JSON.stringify(chapterCards)}
场景卡：${JSON.stringify(sceneCards)}
编辑审稿：${JSON.stringify(editorReview)}`;
}

export function openingEvidencePrompt({ bookId, chapterCards, sceneCards, proseCases, editorReview, bundle, categoryTags = [] }) {
	return `只从前三章专项产物编译专项机制证据、失败案例、修订案例、单书观察和不发布决定。${JSON_ONLY}
作品：${bookId}。作品分类：${categoryTags.join("、") || "未分类"}。不得强制每本书为每项生成规则；纯剧情摘要不得进入机制证据。

专项机制逐项判断真源：
${OPENING_MECHANISM_CHECKS.map((item) => `- ${item}`).join("\n")}

${artifactContract("mechanism_evidence")}

${artifactContract("failure_case")}

${artifactContract("revision_case")}

${artifactContract("single_book_observation")}

${artifactContract("non_publication_decision")}

		目标 Skills 只能使用以下完整、区分大小写的 Skill ID：${Object.keys(WRITING_SKILLS).join("、")}。
		严禁把知识域、能力词或自造名称拼接成 Skill ID；例如 novel-relationship、novel-character、relationship 都是非法值。
		每个 mechanism_evidence 和 single_book_observation 的 primary_skill、secondary_skills、target_skills 都必须从上述完整 ID 中逐字选择；target_skills 必须严格等于 primary_skill 与 secondary_skills 的去重并集。
		每条 opening_observation 必须由本次 opening_mechanism_evidence 中至少两个不同 case_id 支持；supporting_case_ids、challenge_case_ids、failure_case_ids、boundary_case_ids 只能引用本次输出的 opening_mechanism_evidence.case_id，不得引用 opening_failures 或 opening_revisions 的 case_id。
		机制证据按真实跨度定位：单场景用 single_scene；同章多场景用 multi_scene 并列出全部 scene_ids；整章结构用 chapter；跨前三章用 cross_chapter。scene_id 必须等于 anchor_scene_id，且锚点必须来自上方真实场景卡；不得把场景范围字符串塞进 scene_id。
${responseContract("opening_evidence")}
逐章卡：${JSON.stringify(chapterCards)}
场景卡：${JSON.stringify(sceneCards)}
正文案例：${JSON.stringify(proseCases)}
编辑审稿：${JSON.stringify(editorReview)}
三章组合：${JSON.stringify(bundle)}`;
}
