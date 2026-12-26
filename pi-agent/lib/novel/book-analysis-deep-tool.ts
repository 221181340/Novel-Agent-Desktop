import { StringEnum, type Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox";

import {
  DEEP_BOOK_ANALYSIS_REPORT_TYPE,
  DEEP_BOOK_ANALYSIS_SCHEMA_VERSION,
  DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME,
} from "./book-analysis-deep-contract.ts";

const text = Type.String();
const textList = Type.Array(Type.String(), { maxItems: 5 });
const objectOptions = { additionalProperties: false } as const;

const factCard = (properties: Record<string, ReturnType<typeof Type.String>>) => Type.Object(properties, objectOptions);

export const DEEP_BOOK_ANALYSIS_SCHEMA_TOOL: Tool = {
  name: DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME,
  description: "提交一次通读完整短篇后形成的十段式深度拆书报告。不得提交剧情续写或未在原文中出现的事实。",
  parameters: Type.Object({
    schemaVersion: Type.Literal(DEEP_BOOK_ANALYSIS_SCHEMA_VERSION),
    reportType: Type.Literal(DEEP_BOOK_ANALYSIS_REPORT_TYPE),
    workTitle: text,
    overview: Type.Object({
      genres: textList,
      oneSentenceStory: text,
      coreSellingPoints: textList,
      coreReadingExpectations: textList,
      analysisScope: text,
      attractionAnalysis: Type.Array(Type.String(), { maxItems: 4 }),
      themes: textList,
    }, objectOptions),
    opening: Type.Object({
      title: factCard({ observation: text, evidence: text }),
      prologue: Type.Object({
        exists: Type.Boolean(),
        analysis: textList,
        hookQuote: text,
        expectation: text,
        fulfillment: text,
      }, objectOptions),
      bodyOpening: Type.Object({
        informationSequence: textList,
        analysis: textList,
        firstEffectiveQuestion: text,
      }, objectOptions),
      establishedExpectations: textList,
    }, objectOptions),
    structureMap: Type.Object({
      eventChain: textList,
      events: Type.Array(Type.Object({
        title: text,
        whatHappens: text,
        sourceEvidence: text,
        beforeState: text,
        afterChange: text,
        placementReason: text,
        functions: textList,
        progression: StringEnum(["建立", "升级", "转折", "回收", "重复", "缓冲", "收束"] as const),
        progressionReason: text,
    }, objectOptions), { maxItems: 8 }),
      pacingAnalysis: text,
      overallPattern: text,
    }, objectOptions),
    closeReadings: Type.Array(Type.Object({
      title: text,
      quote: text,
      location: text,
      surface: text,
      accomplishment: text,
      placementReason: text,
      connections: textList,
      lesson: text,
      risks: textList,
    }, objectOptions), { maxItems: 6 }),
    characters: Type.Object({
      protagonist: Type.Object({
        name: text,
        coreDesire: text,
        resistance: text,
        initialLogic: text,
        keyChoices: textList,
        change: text,
        arc: text,
        evidence: textList,
        interpretationBoundary: text,
      }, objectOptions),
      supporting: Type.Array(Type.Object({
        name: text,
        storyFunction: text,
        motivation: text,
        keyActions: textList,
        evidence: textList,
        isToolCharacter: Type.Boolean(),
        interpretationBoundary: text,
      }, objectOptions), { maxItems: 4 }),
      evidenceBoundary: text,
    }, objectOptions),
    conflictEmotion: Type.Object({
      nodes: Type.Array(Type.Object({
        event: text,
        characterUnderstanding: text,
        feeling: text,
        action: text,
        newComparedWithPrevious: text,
      }, objectOptions), { maxItems: 8 }),
      summary: text,
    }, objectOptions),
    informationGaps: Type.Array(Type.Object({
      question: text,
      protagonistKnows: text,
      othersKnow: textList,
      readerKnows: text,
      appeal: text,
      status: StringEnum([
        "已建立", "持续强化", "部分回答", "已兑现", "已转化为新的问题", "当前文本未回答", "不适用",
      ] as const),
    }, objectOptions), { maxItems: 6 }),
    echoes: Type.Array(Type.Object({
      element: text,
      category: StringEnum(["规则", "习惯", "物件", "台词", "时间", "动作", "场景", "称呼", "承诺", "其他"] as const),
      firstAppearance: text,
      laterAppearance: text,
      meaningChange: text,
      payoff: text,
      classification: StringEnum(["伏笔", "母题", "关系习惯", "对比支点", "记忆点", "普通重复", "其他"] as const),
    }, objectOptions), { maxItems: 5 }),
    critique: Type.Object({
      clearProblems: Type.Array(factCard({ issue: text, evidence: text, impact: text, suggestion: text }), { maxItems: 3 }),
      suspectedProblems: Type.Array(factCard({ issue: text, evidence: text, impact: text, suggestion: text }), { maxItems: 3 }),
      optimizations: Type.Array(factCard({ issue: text, evidence: text, impact: text, suggestion: text }), { maxItems: 3 }),
    }, objectOptions),
    transferableMethods: Type.Array(Type.Object({
      name: text,
      sourceExecution: text,
      mechanism: text,
      whyEffective: text,
      scenarios: textList,
      avoidCopying: text,
    }, objectOptions), { maxItems: 5 }),
    bestLesson: text,
  }, objectOptions),
  constrainedSampling: { type: "json_schema", strict: "prefer" },
};

export const DEEP_BOOK_ANALYSIS_GRAMMAR_TERMINATOR = "\n<END_OF_DEEP_BOOK_ANALYSIS_REPORT>";

const JSON_LARK_GRAMMAR = String.raw`
start: report "\n<END_OF_DEEP_BOOK_ANALYSIS_REPORT>"
report: "{" schema_version "," report_type "," work_title "," overview "," opening "," structure_map "," close_readings "," characters "," conflict_emotion "," information_gaps "," echoes "," critique "," transferable_methods "," best_lesson "}"
schema_version: "\"schemaVersion\"" ":" "\"2.0\""
report_type: "\"reportType\"" ":" "\"short-fiction-deep-analysis\""
work_title: "\"workTitle\"" ":" ESCAPED_STRING
overview: "\"overview\"" ":" overview_object
overview_object: "{" "\"genres\"" ":" string_list "," "\"oneSentenceStory\"" ":" ESCAPED_STRING "," "\"coreSellingPoints\"" ":" string_list "," "\"coreReadingExpectations\"" ":" string_list "," "\"analysisScope\"" ":" ESCAPED_STRING "," "\"attractionAnalysis\"" ":" string_list "," "\"themes\"" ":" string_list "}"
opening: "\"opening\"" ":" opening_object
opening_object: "{" "\"title\"" ":" title_object "," "\"prologue\"" ":" prologue_object "," "\"bodyOpening\"" ":" body_opening_object "," "\"establishedExpectations\"" ":" string_list "}"
title_object: "{" "\"observation\"" ":" ESCAPED_STRING "," "\"evidence\"" ":" ESCAPED_STRING "}"
prologue_object: "{" "\"exists\"" ":" boolean "," "\"analysis\"" ":" string_list "," "\"hookQuote\"" ":" ESCAPED_STRING "," "\"expectation\"" ":" ESCAPED_STRING "," "\"fulfillment\"" ":" ESCAPED_STRING "}"
body_opening_object: "{" "\"informationSequence\"" ":" string_list "," "\"analysis\"" ":" string_list "," "\"firstEffectiveQuestion\"" ":" ESCAPED_STRING "}"
structure_map: "\"structureMap\"" ":" structure_map_object
structure_map_object: "{" "\"eventChain\"" ":" string_list "," "\"events\"" ":" event_list "," "\"pacingAnalysis\"" ":" ESCAPED_STRING "," "\"overallPattern\"" ":" ESCAPED_STRING "}"
event: "{" "\"title\"" ":" ESCAPED_STRING "," "\"whatHappens\"" ":" ESCAPED_STRING "," "\"sourceEvidence\"" ":" ESCAPED_STRING "," "\"beforeState\"" ":" ESCAPED_STRING "," "\"afterChange\"" ":" ESCAPED_STRING "," "\"placementReason\"" ":" ESCAPED_STRING "," "\"functions\"" ":" string_list "," "\"progression\"" ":" progression "," "\"progressionReason\"" ":" ESCAPED_STRING "}"
close_readings: "\"closeReadings\"" ":" close_reading_list
close_reading: "{" "\"title\"" ":" ESCAPED_STRING "," "\"quote\"" ":" ESCAPED_STRING "," "\"location\"" ":" ESCAPED_STRING "," "\"surface\"" ":" ESCAPED_STRING "," "\"accomplishment\"" ":" ESCAPED_STRING "," "\"placementReason\"" ":" ESCAPED_STRING "," "\"connections\"" ":" string_list "," "\"lesson\"" ":" ESCAPED_STRING "," "\"risks\"" ":" string_list "}"
characters: "\"characters\"" ":" characters_object
characters_object: "{" "\"protagonist\"" ":" protagonist_object "," "\"supporting\"" ":" supporting_list "," "\"evidenceBoundary\"" ":" ESCAPED_STRING "}"
protagonist_object: "{" "\"name\"" ":" ESCAPED_STRING "," "\"coreDesire\"" ":" ESCAPED_STRING "," "\"resistance\"" ":" ESCAPED_STRING "," "\"initialLogic\"" ":" ESCAPED_STRING "," "\"keyChoices\"" ":" string_list "," "\"change\"" ":" ESCAPED_STRING "," "\"arc\"" ":" ESCAPED_STRING "," "\"evidence\"" ":" string_list "," "\"interpretationBoundary\"" ":" ESCAPED_STRING "}"
supporting_character: "{" "\"name\"" ":" ESCAPED_STRING "," "\"storyFunction\"" ":" ESCAPED_STRING "," "\"motivation\"" ":" ESCAPED_STRING "," "\"keyActions\"" ":" string_list "," "\"evidence\"" ":" string_list "," "\"isToolCharacter\"" ":" boolean "," "\"interpretationBoundary\"" ":" ESCAPED_STRING "}"
conflict_emotion: "\"conflictEmotion\"" ":" conflict_emotion_object
conflict_emotion_object: "{" "\"nodes\"" ":" emotion_node_list "," "\"summary\"" ":" ESCAPED_STRING "}"
emotion_node: "{" "\"event\"" ":" ESCAPED_STRING "," "\"characterUnderstanding\"" ":" ESCAPED_STRING "," "\"feeling\"" ":" ESCAPED_STRING "," "\"action\"" ":" ESCAPED_STRING "," "\"newComparedWithPrevious\"" ":" ESCAPED_STRING "}"
information_gaps: "\"informationGaps\"" ":" information_gap_list
information_gap: "{" "\"question\"" ":" ESCAPED_STRING "," "\"protagonistKnows\"" ":" ESCAPED_STRING "," "\"othersKnow\"" ":" string_list "," "\"readerKnows\"" ":" ESCAPED_STRING "," "\"appeal\"" ":" ESCAPED_STRING "," "\"status\"" ":" information_status "}"
echoes: "\"echoes\"" ":" echo_list
echo: "{" "\"element\"" ":" ESCAPED_STRING "," "\"category\"" ":" echo_category "," "\"firstAppearance\"" ":" ESCAPED_STRING "," "\"laterAppearance\"" ":" ESCAPED_STRING "," "\"meaningChange\"" ":" ESCAPED_STRING "," "\"payoff\"" ":" ESCAPED_STRING "," "\"classification\"" ":" echo_classification "}"
critique: "\"critique\"" ":" critique_object
critique_object: "{" "\"clearProblems\"" ":" critique_list "," "\"suspectedProblems\"" ":" critique_list "," "\"optimizations\"" ":" critique_list "}"
critique_item: "{" "\"issue\"" ":" ESCAPED_STRING "," "\"evidence\"" ":" ESCAPED_STRING "," "\"impact\"" ":" ESCAPED_STRING "," "\"suggestion\"" ":" ESCAPED_STRING "}"
transferable_methods: "\"transferableMethods\"" ":" method_list
method: "{" "\"name\"" ":" ESCAPED_STRING "," "\"sourceExecution\"" ":" ESCAPED_STRING "," "\"mechanism\"" ":" ESCAPED_STRING "," "\"whyEffective\"" ":" ESCAPED_STRING "," "\"scenarios\"" ":" string_list "," "\"avoidCopying\"" ":" ESCAPED_STRING "}"
best_lesson: "\"bestLesson\"" ":" ESCAPED_STRING
string_list: "[]" | "[" ESCAPED_STRING ["," ESCAPED_STRING] ["," ESCAPED_STRING] ["," ESCAPED_STRING] ["," ESCAPED_STRING] "]"
event_list: "[]" | "[" event ["," event] ["," event] ["," event] ["," event] ["," event] ["," event] ["," event] "]"
close_reading_list: "[]" | "[" close_reading ["," close_reading] ["," close_reading] ["," close_reading] ["," close_reading] ["," close_reading] "]"
supporting_list: "[]" | "[" supporting_character ["," supporting_character] ["," supporting_character] ["," supporting_character] "]"
emotion_node_list: "[]" | "[" emotion_node ["," emotion_node] ["," emotion_node] ["," emotion_node] ["," emotion_node] ["," emotion_node] ["," emotion_node] ["," emotion_node] "]"
information_gap_list: "[]" | "[" information_gap ["," information_gap] ["," information_gap] ["," information_gap] ["," information_gap] ["," information_gap] "]"
echo_list: "[]" | "[" echo ["," echo] ["," echo] ["," echo] ["," echo] "]"
critique_list: "[]" | "[" critique_item ["," critique_item] ["," critique_item] "]"
method_list: "[]" | "[" method ["," method] ["," method] ["," method] ["," method] "]"
boolean: "true" | "false"
progression: "\"建立\"" | "\"升级\"" | "\"转折\"" | "\"回收\"" | "\"重复\"" | "\"缓冲\"" | "\"收束\""
information_status: "\"已建立\"" | "\"持续强化\"" | "\"部分回答\"" | "\"已兑现\"" | "\"已转化为新的问题\"" | "\"当前文本未回答\"" | "\"不适用\""
echo_category: "\"规则\"" | "\"习惯\"" | "\"物件\"" | "\"台词\"" | "\"时间\"" | "\"动作\"" | "\"场景\"" | "\"称呼\"" | "\"承诺\"" | "\"其他\""
echo_classification: "\"伏笔\"" | "\"母题\"" | "\"关系习惯\"" | "\"对比支点\"" | "\"记忆点\"" | "\"普通重复\"" | "\"其他\""
ESCAPED_STRING: /"(\\["\\\/bfnrt]|[^"\\\x00-\x1f]){1,60}"/
`.trim();

export const DEEP_BOOK_ANALYSIS_GRAMMAR_TOOL: Tool = {
  name: DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME,
  description: "提交一次通读完整短篇后形成的十段式深度拆书报告。严格按约定根字段顺序写一个完整 JSON 对象，并以语法要求的结束标记收尾；不得提交剧情续写或未在原文中出现的事实。",
  parameters: Type.Object({ report: Type.String() }, objectOptions),
  constrainedSampling: {
    type: "grammar",
    variants: { openai_lark: JSON_LARK_GRAMMAR },
  },
};

export function deepBookAnalysisToolForModel(supportsOpenAIGrammarTools: boolean): {
  tool: Tool;
  resultArgument: "report" | null;
} {
  return supportsOpenAIGrammarTools
    ? { tool: DEEP_BOOK_ANALYSIS_GRAMMAR_TOOL, resultArgument: "report" }
    : { tool: DEEP_BOOK_ANALYSIS_SCHEMA_TOOL, resultArgument: null };
}
