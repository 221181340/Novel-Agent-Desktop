import { AUXILIARY_CATEGORY_TAGS, BRANCH_CATEGORY_TAGS, PRIMARY_CATEGORY_TAGS, STORY_TAGS } from "../constants.mjs";
import { artifactContract, responseContract } from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

export function classificationPrompt(context) {
	return `根据已经验证的全书故事结构与阶段信息，对作品执行多标签题材分类。${JSON_ONLY}

${artifactContract("classification")}

分类规则：
- primary_category 只能有一个，表示宽口径题材；优先从以下主分类选择：${PRIMARY_CATEGORY_TAGS.join("、")}。
- ${BRANCH_CATEGORY_TAGS.join("、")} 都是现代言情的辅助分支，绝对不能作为 primary_category；作品命中时 primary_category 必须写现代言情，并把对应分支写入 auxiliary_categories。
- auxiliary_categories 可以有多个，记录明显影响核心关系或长期剧情推进的题材分支与关系模式；优先从以下辅助分类选择：${AUXILIARY_CATEGORY_TAGS.join("、")}。
- tags 可以有多个，只记录可检索的细粒度剧情或人物元素；优先从以下标签选择：${STORY_TAGS.join("、")}。
- 一本书只分类一次，不得因为具有多个特征而复制作品或创建固定组合分类。
- 现有词表确实无法表达重要特征时才允许提出新词；每项 proposal 的 category_type 必须是 primary_category、auxiliary_category 或 tag，并说明与最近现有词的差异。不得把已配置的辅助分支重新提议为主分类。
- 不得根据书名关键词猜测；必须依据主线发动机、人物目标、核心关系、主要冲突、故事阶段和兑现方式分类。
- 不得把偶发场景、无关人物属性或单次桥段列为辅助分类或标签。

${responseContract("classification")}
已验证分类上下文：${JSON.stringify(context)}`;
}
