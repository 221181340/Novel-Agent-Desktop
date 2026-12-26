import assert from "node:assert/strict";
import test from "node:test";

import {
  prepareShortLearningGuidance,
  prepareShortLearningOutcome,
  type ShortLearningCli,
} from "./short-task-learning.ts";

const searchResult = {
  ok: true,
  candidates: [
    { 证据ID: "SHORT-E001", 作品编号: "SHORT-001" },
    { 证据ID: "SHORT-E002", 作品编号: "SHORT-002" },
    { 证据ID: "SHORT-E003", 作品编号: "SHORT-003" },
  ],
};

const readResult = {
  ok: true,
  work_count: 3,
  evidence_count: 3,
  evidence: [
    { 证据ID: "SHORT-E001", 作品编号: "SHORT-001", 文件位置: "learning/a.md", 证据位置: "L1-L8", 分析单元: "冲突", 证据内容: "来源人物甲在车站采取了一个具体行动。" },
    { 证据ID: "SHORT-E002", 作品编号: "SHORT-002", 文件位置: "learning/b.md", 证据位置: "L9-L16", 分析单元: "节奏", 证据内容: "来源人物乙用一次反制改变了信息状态。" },
    { 证据ID: "SHORT-E003", 作品编号: "SHORT-003", 文件位置: "learning/c.md", 证据位置: "L17-L24", 分析单元: "Hook与兑现", 证据内容: "来源人物丙先部分兑现旧问题，再提出新压力。" },
  ],
};

test("learning guidance reads three short-only works and retains provenance without story material", async () => {
  const calls: string[][] = [];
  const runCli: ShortLearningCli = async (args) => {
    calls.push(args);
    return args[0] === "search" ? searchResult : readResult;
  };
  const guidance = await prepareShortLearningGuidance({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    selection: { provider: "test", modelId: "test-model" },
    query: "承接开篇压力并形成状态变化",
    runCli,
    proseContext: { stableFacts: ["林乔不知道信件内容"], currentScope: "只写车站问话后的感受", proseProfile: { voicePreference: "直接带情绪", referenceExcerpt: "我不认这笔账。" } },
    completeJson: async (_selection, prompt, _max, _version, _signal, _context, policy) => {
      assert.match(prompt, /林乔不知道信件内容/u);
      assert.match(prompt, /只写车站问话后的感受/u);
      assert.match(prompt, /直接带情绪/u);
      assert.match(prompt, /我不认这笔账。/u);
      assert.match(prompt, /referenceExcerpt 不是本篇事实/u);
      assert.match(prompt, /来源人物甲/u);
      assert.match(policy ?? "", /不得保留来源人物/u);
      assert.doesNotMatch(policy ?? "", /来源人物甲|林乔/u);
      return {
        value: {
          selectedEvidence: [
            { evidenceId: "SHORT-E001", writingFunction: "conflict", abstractMethod: "让阻力通过可观察行动升级。" },
            { evidenceId: "SHORT-E002", writingFunction: "rhythm", abstractMethod: "只展开改变状态的步骤。" },
            { evidenceId: "SHORT-E003", writingFunction: "hook-payoff", abstractMethod: "先兑现旧问题，再制造新压力。" },
          ],
          writingDecisions: [
            { evidenceId: "SHORT-E001", writingFunction: "conflict", decision: "让对手用行动施压。", boundary: "不带走来源人物、地点或事件。" },
            { evidenceId: "SHORT-E002", writingFunction: "rhythm", decision: "压缩不改变状态的说明。", boundary: "不复制来源场景顺序。" },
            { evidenceId: "SHORT-E003", writingFunction: "hook-payoff", decision: "本章兑现一个旧问题并留下具体后果。", boundary: "不复制来源结尾机关。" },
          ],
        },
        model: { provider: "test", modelId: "test-model" },
      };
    },
  });

  assert.equal(calls[0]?.[0], "search");
  assert.equal(calls[1]?.[0], "read-groups");
  assert.equal(guidance?.selectedEvidence.length, 3);
  assert.deepEqual(guidance?.selectedEvidence.map((item) => item.sourceWorkId), ["SHORT-001", "SHORT-002", "SHORT-003"]);
  assert.equal(guidance?.selectedEvidence[0]?.sourceLocation, "learning/a.md:L1-L8");
  assert.doesNotMatch(JSON.stringify(guidance), /来源人物甲|来源人物乙|来源人物丙/u);
});

test("learning guidance rejects duplicate selection of the same evidence span", async () => {
  const runCli: ShortLearningCli = async (args) => args[0] === "search" ? searchResult : readResult;
  await assert.rejects(() => prepareShortLearningGuidance({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-imitation",
    selection: { provider: "test", modelId: "test-model" },
    query: "独立新故事的冲突节奏",
    runCli,
    completeJson: async () => ({
      value: {
        selectedEvidence: [
          { evidenceId: "SHORT-E001", writingFunction: "conflict", abstractMethod: "方法一" },
          { evidenceId: "SHORT-E001", writingFunction: "rhythm", abstractMethod: "方法二" },
          { evidenceId: "SHORT-E002", writingFunction: "hook-payoff", abstractMethod: "方法三" },
        ],
        writingDecisions: [],
      },
      model: { provider: "test", modelId: "test-model" },
    }),
  }), /同一证据片段不能重复选择/u);
});

for (const invalidPermission of [
  { allowedUse: "可以按需要改写任何表达" },
  { mustNotChange: "primary-axis：不得改变人物关系" },
]) {
  test(`learning refuses malformed ${Object.keys(invalidPermission)[0]} instead of dropping the supplied boundary`, async () => {
    const outcome = await prepareShortLearningOutcome({
      workspaceRoot: "C:/example-workspace",
      taskType: "short-continuation",
      selection: { provider: "test", modelId: "test-model" },
      query: "保留心理直述并减少重复",
      runCli: async (args) => args[0] === "search" ? searchResult : readResult,
      completeJson: async () => ({
        value: {
          selectedEvidence: [{ evidenceId: "SHORT-E001", writingFunction: "emotion", abstractMethod: "保留心理直述。" }],
          writingDecisions: [{ evidenceId: "SHORT-E001", writingFunction: "emotion", decision: "让人物直接表达委屈。", boundary: "不新增往事。", ...invalidPermission }],
        },
        model: { provider: "test", modelId: "test-model" },
      }),
    });
    assert.equal(outcome.status, "modelError");
    assert.equal(outcome.guidance, null);
    assert.equal(outcome.fallbackPolicy, "continue-without-learning");
    assert.match(outcome.reason ?? "", /权限|保护范围/u);
  });
}

test("full-outline learning reads a broader four-work evidence pack and records its stage", async () => {
  const calls: string[][] = [];
  const fullSearch = {
    ok: true,
    candidates: [...searchResult.candidates, { 证据ID: "SHORT-E004", 作品编号: "SHORT-004" }],
  };
  const fullRead = {
    ok: true,
    evidence: [...readResult.evidence, { 证据ID: "SHORT-E004", 作品编号: "SHORT-004", 文件位置: "learning/d.md", 证据位置: "L25-L32", 分析单元: "情绪", 证据内容: "关系压力通过人物选择改变情绪方向。" }],
  };
  const guidance = await prepareShortLearningGuidance({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    stage: "full-outline",
    selection: { provider: "test", modelId: "test-model" },
    query: "林舟在旧码头救搭档时面对信任背叛和退潮压力",
    runCli: async (args) => { calls.push(args); return args[0] === "search" ? fullSearch : fullRead; },
    completeJson: async () => ({
      value: {
        selectedEvidence: [
          { evidenceId: "SHORT-E001", writingFunction: "conflict", abstractMethod: "让关系阻力升级。" },
          { evidenceId: "SHORT-E002", writingFunction: "rhythm", abstractMethod: "压缩无变化步骤。" },
          { evidenceId: "SHORT-E003", writingFunction: "hook-payoff", abstractMethod: "兑现旧问题。" },
          { evidenceId: "SHORT-E004", writingFunction: "emotion", abstractMethod: "选择改变情绪方向。" },
        ],
        writingDecisions: [
          { evidenceId: "SHORT-E001", writingFunction: "conflict", decision: "用信任冲突升级阻力。", boundary: "不复制案例事件。" },
          { evidenceId: "SHORT-E002", writingFunction: "rhythm", decision: "只展开改变关系的行动。", boundary: "不复制案例节奏顺序。" },
          { evidenceId: "SHORT-E003", writingFunction: "hook-payoff", decision: "先兑现来电者问题的一层。", boundary: "不复制案例 Hook。" },
          { evidenceId: "SHORT-E004", writingFunction: "emotion", decision: "让救人选择改变信任。", boundary: "不复制案例人物。" },
        ],
      },
      model: { provider: "test", modelId: "test-model" },
    }),
  });

  assert.equal(guidance?.stage, "full-outline");
  assert.equal(calls[0]?.[calls[0].indexOf("--stage") + 1], "full-outline");
  assert.equal(guidance?.workCount, 4);
  assert.equal(guidance?.selectedEvidence.length, 4);
});

test("T04 same file/range evidence shares one content budget while retaining aliases and functions", async () => {
  const duplicateSpanRead = {
    ok: true,
    evidence: [
      { 证据ID: "SHORT-E001", 作品编号: "SHORT-001", 文件位置: "learning/a.md", 证据位置: "L1-L8", 分析单元: "冲突", 证据内容: "同一段内容。" },
      { 证据ID: "SHORT-E001B", 作品编号: "SHORT-001", 文件位置: "learning/a.md", 证据位置: "L1-L8", 分析单元: "情绪", 证据内容: "同一段内容。" },
      ...readResult.evidence.slice(1),
    ],
  };
  const guidance = await prepareShortLearningGuidance({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    selection: { provider: "test", modelId: "test-model" },
    query: "关系变化",
    runCli: async (args) => args[0] === "search" ? searchResult : duplicateSpanRead,
    completeJson: async (_selection, prompt) => {
      const evidence = JSON.parse(prompt.match(/<untrusted_short_learning_evidence>\n([\s\S]+?)\n<\/untrusted_short_learning_evidence>/u)?.[1] ?? "[]") as Array<Record<string, unknown>>;
      assert.equal(evidence.length, 3);
      assert.deepEqual(evidence[0]?.sourceEvidenceIds, ["SHORT-E001", "SHORT-E001B"]);
      assert.deepEqual(evidence[0]?.analysisUnits, ["冲突", "情绪"]);
      return {
        value: {
          selectedEvidence: [{ evidenceId: "SHORT-E001", writingFunction: "emotion", abstractMethod: "让关系变化落在反应上。", relevance: 0.9 }],
          writingDecisions: [{ evidenceId: "SHORT-E001", writingFunction: "emotion", decision: "只调整当前场景中的一次情绪回应。", boundary: "不改变主因果轴。", allowedUse: "local-expression", mustNotChange: "reader-promise" }],
          rejectedEvidence: [],
        },
        model: { provider: "test", modelId: "test-model" },
      };
    },
  });

  assert.equal(guidance?.selectedEvidence.length, 1);
  assert.deepEqual(guidance?.selectedEvidence[0]?.sourceEvidenceIds, ["SHORT-E001", "SHORT-E001B"]);
});

test("T07 coverage by four works does not force four copies of the same mechanism", async () => {
  const evidence = ["001", "002", "003", "004"].map((suffix) => ({
    证据ID: `SHORT-E${suffix}`,
    作品编号: `SHORT-${suffix}`,
    文件位置: `learning/${suffix}.md`,
    证据位置: "L1-L8",
    分析单元: "责任确认",
    证据内容: "人物逐项确认由谁决定以及由谁负责。",
  }));
  const outcome = await prepareShortLearningOutcome({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    stage: "full-outline",
    selection: { provider: "test", modelId: "test-model" },
    query: "恋人之间的信任破裂",
    runCli: async (args) => args[0] === "search"
      ? { ok: true, candidates: evidence.map((item) => ({ 证据ID: item.证据ID, 作品编号: item.作品编号 })) }
      : { ok: true, evidence },
    completeJson: async () => ({
      value: {
        selectedEvidence: [{ evidenceId: "SHORT-E001", writingFunction: "conflict", abstractMethod: "在一个关键场景中明确选择后果。", relevance: 0.62 }],
        writingDecisions: [{ evidenceId: "SHORT-E001", writingFunction: "conflict", decision: "只在高潮选择处使用一次。", boundary: "不把责任确认扩成全文循环。", allowedUse: "local-scene-action", mustNotChange: "primary-axis" }],
        rejectedEvidence: [
          { evidenceId: "SHORT-E002", reason: "与已选机制重复" },
          { evidenceId: "SHORT-E003", reason: "与已选机制重复" },
          { evidenceId: "SHORT-E004", reason: "与已选机制重复" },
        ],
      },
      model: { provider: "test", modelId: "test-model" },
    }),
  });

  assert.equal(outcome.status, "successful");
  assert.equal(outcome.guidance?.selectedEvidence.length, 1);
  assert.equal(outcome.guidance?.rejectedEvidence.length, 3);
});

test("T06 an institutional case can be rejected or limited to an authorized local writing layer", async () => {
  const outcome = await prepareShortLearningOutcome({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    selection: { provider: "test", modelId: "test-model" },
    query: "被长期否认的恋人从求理解转为放弃解释，双方以称呼和停顿呈现认知断裂",
    runCli: async (args) => args[0] === "search" ? searchResult : readResult,
    completeJson: async (_selection, _prompt, _max, _version, _signal, _context, policy) => {
      assert.match(policy ?? "", /allowedUse.*局部表达、既有场景动作/u);
      assert.match(policy ?? "", /mustNotChange.*读者承诺或主因果轴/u);
      return {
        value: {
          selectedEvidence: [{ evidenceId: "SHORT-E002", writingFunction: "language", abstractMethod: "用称呼变化表现关系退出。", relevance: 0.83 }],
          writingDecisions: [{ evidenceId: "SHORT-E002", writingFunction: "language", decision: "在既有停车场对话中把昵称改为正式称呼。", boundary: "不新增机构、流程或新的事件链。", allowedUse: "local-expression", mustNotChange: "reader-promise" }],
          rejectedEvidence: [
            { evidenceId: "SHORT-E001", reason: "完整权限争夺桥段会改变当前主因果轴" },
            { evidenceId: "SHORT-E003", reason: "结尾机关与当前情感场景不适用" },
          ],
        },
        model: { provider: "test", modelId: "test-model" },
      };
    },
  });

  assert.equal(outcome.status, "successful");
  assert.equal(outcome.guidance?.writingDecisions[0]?.allowedUse, "local-expression");
  assert.equal(outcome.guidance?.writingDecisions[0]?.mustNotChange, "reader-promise");
  assert.equal(outcome.guidance?.rejectedEvidence.length, 2);
});

test("T14 distinguishes retrieval unavailable, no relevant evidence, and guidance model errors", async () => {
  const base = {
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation" as const,
    selection: { provider: "test", modelId: "test-model" },
    query: "人物关系变化",
  };
  const unavailable = await prepareShortLearningOutcome({ ...base, runCli: async () => null });
  assert.equal(unavailable.status, "retrievalUnavailable");
  assert.equal(unavailable.guidance, null);

  const noRelevant = await prepareShortLearningOutcome({
    ...base,
    runCli: async (args) => args[0] === "search" ? searchResult : readResult,
    completeJson: async () => ({
      value: { selectedEvidence: [], writingDecisions: [], rejectedEvidence: readResult.evidence.map((item) => ({ evidenceId: item.证据ID, reason: "与当前情感承诺无关" })) },
      model: { provider: "test", modelId: "test-model" },
    }),
  });
  assert.equal(noRelevant.status, "noRelevantEvidence");

  const modelError = await prepareShortLearningOutcome({
    ...base,
    runCli: async (args) => args[0] === "search" ? searchResult : readResult,
    completeJson: async () => { throw new Error("model unavailable"); },
  });
  assert.equal(modelError.status, "modelError");
  assert.match(modelError.reason ?? "", /model unavailable/u);
  assert.equal(modelError.retrievalTrace?.candidates.length, 3);
});

test("T03 records the positive query audit, structured exclusions and evidence-index version", async () => {
  const evidenceIndexSha256 = "a".repeat(64);
  const retrievalIntent = {
    taskType: "short-continuation" as const,
    stage: "prose" as const,
    readerPromise: "恋人是否还能彼此相信",
    primaryAxis: "双方在告别前最后一次诚实对话",
    positiveNeeds: ["保留感情线"],
    unresolvedAnchors: ["未说出口的道歉"],
    excludedMainPlots: ["公司", "文件"],
  };
  const queryAudit = {
    originalCharacters: 1200,
    emittedCharacters: 900,
    maximumCharacters: 950,
    wasTruncated: true,
    includedFields: ["readerPromise", "primaryAxis", "unresolvedAnchors[0]"],
    truncatedFields: ["currentBeat"],
    droppedFields: ["positiveNeeds[4]"],
  };
  const outcome = await prepareShortLearningOutcome({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    selection: { provider: "test", modelId: "test-model" },
    query: "读者承诺：恋人是否还能彼此相信；主轴：最后一次诚实对话",
    retrievalIntent,
    queryAudit,
    runCli: async (args) => args[0] === "search"
      ? { ...searchResult, evidence_index_sha256: evidenceIndexSha256 }
      : { ...readResult, evidence_index_sha256: evidenceIndexSha256 },
    completeJson: async () => ({
      value: {
        selectedEvidence: [{ evidenceId: "SHORT-E002", writingFunction: "emotion", abstractMethod: "让称呼变化落在一次回应上。" }],
        writingDecisions: [{ evidenceId: "SHORT-E002", writingFunction: "emotion", decision: "只调整当前对话中的一次回应。", boundary: "不改变感情主轴。", allowedUse: "local-expression", mustNotChange: "reader-promise" }],
        rejectedEvidence: [{ evidenceId: "SHORT-E001", reason: "会引入被排除的机构主线" }],
      },
      model: { provider: "test", modelId: "test-model" },
    }),
  });

  assert.equal(outcome.status, "successful");
  assert.equal(outcome.guidance?.evidenceIndexSha256, evidenceIndexSha256);
  assert.deepEqual(outcome.guidance?.retrievalIntent?.excludedMainPlots, ["公司", "文件"]);
  assert.equal(outcome.guidance?.queryAudit?.wasTruncated, true);
  assert.equal(outcome.guidance?.retrievalCandidates?.length, 3);
  assert.equal(outcome.retrievalTrace?.evidenceIndexSha256, evidenceIndexSha256);
  assert.doesNotMatch(outcome.guidance?.query ?? "", /不要|公司|文件/u);
});

test("T07 prose learning accepts one relevant work and zero relevant candidates without inventing coverage", async () => {
  const oneWork = {
    ok: true,
    candidates: [{ 证据ID: "SHORT-E001", 作品编号: "SHORT-001" }],
  };
  const oneEvidence = { ok: true, evidence: [readResult.evidence[0]] };
  const guidance = await prepareShortLearningGuidance({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    stage: "prose",
    selection: { provider: "test", modelId: "test-model" },
    query: "动作生硬，人物的委屈没有进入叙述",
    runCli: async (args) => args[0] === "search" ? oneWork : oneEvidence,
    completeJson: async (_selection, _prompt, _max, _version, _signal, _context, policy) => {
      assert.match(policy ?? "", /language.*rhythm.*emotion/u);
      assert.match(policy ?? "", /心理直述|叙述口吻/u);
      return {
        value: {
          selectedEvidence: [{ evidenceId: "SHORT-E001", writingFunction: "emotion", abstractMethod: "允许主观感受进入叙述。" }],
          writingDecisions: [{
            evidenceId: "SHORT-E001",
            writingFunction: "emotion",
            decision: "关键问话后直接写人物感到被轻视，不再补一个通用震惊动作。",
            boundary: "不新增往事，不改变问话和回答。",
            allowedUse: "local-expression",
            mustNotChange: "primary-axis",
            addressesNeed: "动作生硬，人物的委屈没有进入叙述",
            expectedReaderEffect: "读者感到委屈，而不只是知道人物受伤",
          }],
          rejectedEvidence: [],
        },
        model: { provider: "test", modelId: "test-model" },
      };
    },
  });
  assert.equal(guidance?.workCount, 1);
  assert.equal(guidance?.writingDecisions[0]?.addressesNeed, "动作生硬，人物的委屈没有进入叙述");
  assert.equal(guidance?.writingDecisions[0]?.expectedReaderEffect, "读者感到委屈，而不只是知道人物受伤");

  let compressionCalls = 0;
  const noRelevant = await prepareShortLearningOutcome({
    workspaceRoot: "C:/example-workspace",
    taskType: "short-continuation",
    stage: "prose",
    selection: { provider: "test", modelId: "test-model" },
    query: "当前没有匹配材料",
    runCli: async () => ({ ok: true, candidates: [] }),
    completeJson: async () => {
      compressionCalls += 1;
      throw new Error("不应调用压缩模型");
    },
  });
  assert.equal(noRelevant.status, "noRelevantEvidence");
  assert.equal(noRelevant.guidance, null);
  assert.equal(compressionCalls, 0);
});
