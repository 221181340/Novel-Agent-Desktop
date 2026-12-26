import { renderChapters } from "../source.mjs";

export const JSON_ONLY = "只输出一个严格 JSON 对象，不写 Markdown，不补写原文未提供的事实，不引用大段原文。所有 <required:string> 必须是非空字符串；事实未出现、无明确证据、不适用或不确定时，按真实情况明确写“未出现”“无明确证据”“不适用”或“不确定：原因”，禁止输出空字符串或 null。";

export function sourceBlock(chapters) {
	return renderChapters(chapters);
}

export const QUALITY_DISCIPLINE = `
作品整体高质量不代表每个维度都优秀。商战、人物主体性、关系边界、反转铺垫、正文重复、中段节奏、伏笔和角色智力必须分别判断。
禁止用字段数量、文件体积、剧情复述长度或统计频率代表学习深度。
所有结论必须能追溯到章节或场景；不确定时记录不确定项或知识缺口，不得补写。
项目工程标准与语料结论分开，项目主动标准不得冒充语料证据。`;
