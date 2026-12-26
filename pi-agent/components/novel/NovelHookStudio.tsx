"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GenerationRequest } from "@/lib/novel/generation-request";

import { AppIcon } from "@/components/AppIcon";
import { getModuleModelPreferences } from "@/lib/model-preference-client";
import type {
  HookStudioCandidate,
  HookStudioDirection,
  HookStudioMode,
  HookStudioPosition,
  HookStudioResult,
} from "@/lib/novel/hook-studio";
import styles from "./NovelHookStudio.module.css";

type ModelOption = { id: string; name: string; provider: string };
const modelPreferences = getModuleModelPreferences("hook-studio");
type ModelCatalog = {
  modelList: ModelOption[];
  defaultModel: { provider: string; modelId: string } | null;
  savedModel?: { provider: string; modelId: string } | null;
  thinkingLevels?: Record<string, string[]>;
  modelThinkingLevels?: Record<string, string>;
  defaultThinkingLevel?: string;
};

const THINKING_LABELS: Record<string, string> = {
  off: "关闭推理",
  minimal: "快速",
  low: "较快",
  medium: "平衡",
  high: "深入",
  xhigh: "很深",
  max: "最大",
};

const DIRECTIONS: Array<{ value: HookStudioDirection; label: string; hint: string }> = [
  { value: "balanced", label: "平衡", hint: "抓力与可信度兼顾" },
  { value: "stronger", label: "更强", hint: "提高压力和不可逆感" },
  { value: "restrained", label: "更克制", hint: "用具体细节留白" },
  { value: "new_angle", label: "换角度", hint: "保留事实，改换切口" },
];

function modelKey(model: ModelOption): string {
  return `${model.provider}:${model.id}`;
}

function positionLabel(position: HookStudioPosition): string {
  return position === "opening" ? "开篇钩子" : "章末钩子";
}

function candidateButtonLabel(candidate: HookStudioCandidate): string {
  return `复制${candidate.label}`;
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function HookStudioGenerating({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(() => performance.now() - startedAt);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(performance.now() - startedAt), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  return (
    <div className={styles.loadingState}>
      <div className={styles.forgeAnimation} aria-hidden="true">
        <div className={styles.forgeOrbit}><i /><i /><i /></div>
        <div className={styles.forgeCore}><AppIcon name="quill" size={38} /></div>
        <span className={styles.forgeWord}>冲突</span>
        <span className={styles.forgeWord}>悬念</span>
        <span className={styles.forgeWord}>追问</span>
      </div>
      <div className={styles.loadingCopy} role="status">
        <span className={styles.emptyEyebrow}>HOOK IN THE MAKING</span>
        <h3>正在锻造你的钩子</h3>
        <p>把故事里的冲突与悬念，打磨成让人想翻页的那一句。</p>
      </div>
      <div className={styles.elapsedClock}>
        <span>已用时</span>
        <strong role="timer" aria-live="off" aria-label="生成已用时间">{formatElapsed(elapsed)}</strong>
      </div>
      <div className={styles.loadingTrack} aria-hidden="true"><span /></div>
      <p className={styles.loadingHint}>正在生成 3 个方案，完成后会自动显示。</p>
    </div>
  );
}

function HookStudioEmptyState({ position }: { position: HookStudioPosition }) {
  const checks = position === "opening"
    ? [
      ["01", "先有变化", "第一屏出现具体异常，而不是先交代背景。"],
      ["02", "再有选择", "人物必须立刻面对一个目标或代价。"],
      ["03", "留下问题", "读者知道下一步要确认什么，并相信后文会兑现。"],
    ]
    : [
      ["01", "先结算", "本章已经发生的承诺要先得到一个局部结果。"],
      ["02", "再变局面", "结果带来具体后果，而不是突然切黑。"],
      ["03", "留下问题", "下一章要处理的事情从本章因果里自然长出来。"],
    ];

  return (
    <div className={styles.emptyState}>
      <div className={styles.emptyIntro}>
        <div className={styles.emptyIntroTop}>
          <div className={styles.emptyIcon}><AppIcon name="quill" size={22} /></div>
          <div><span className={styles.emptyEyebrow}>HOOK CHECKLIST</span><strong>{position === "opening" ? "开篇先抓住一个具体问题" : "章末先让下一章变得必要"}</strong></div>
        </div>
        <p>不是喊“接着看”，而是让读者在这一刻自然产生一个问题，并且相信下一段真的会回答。</p>
      </div>
      <div className={styles.emptyChecklist} aria-label="钩子检查尺">
        <span className={styles.emptyChecklistTitle}>钩子检查尺</span>
        {checks.map(([number, title, detail]) => <div className={styles.emptyCheck} key={number}><span className={styles.emptyCheckNumber}>{number}</span><span><b>{title}</b><small>{detail}</small></span></div>)}
      </div>
      <div className={styles.emptyGuide}>
        <span>生成后会得到</span>
        <strong>3 个正文候选</strong>
        <small>每个都附带有效原因、读者追问和后续承接。</small>
      </div>
    </div>
  );
}

export function NovelHookStudio({ enabled = true }: { enabled?: boolean }) {
  const [mode, setMode] = useState<HookStudioMode>("setup");
  const [position, setPosition] = useState<HookStudioPosition>("opening");
  const [content, setContent] = useState("");
  const [context, setContext] = useState("");
  const [genre, setGenre] = useState("");
  const [requirements, setRequirements] = useState("");
  const [direction, setDirection] = useState<HookStudioDirection>("balanced");
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [modelSelection, setModelSelection] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState("");
  const [result, setResult] = useState<HookStudioResult | null>(null);
  const [activeCandidateIndex, setActiveCandidateIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const generationRef = useRef<GenerationRequest | null>(null);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState("");
  const [startedAt, setStartedAt] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetch(modelPreferences.url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("模型列表读取失败");
        return await response.json() as ModelCatalog;
      })
      .then((body) => {
        if (cancelled) return;
        const models = Array.isArray(body.modelList) ? body.modelList : [];
        setCatalog({ ...body, modelList: models });
        const saved = modelPreferences.preferredModel(body);
        const preferred = saved ? models.find((model) => model.provider === saved.provider && model.id === saved.modelId) : models[0];
        if (preferred) setModelSelection(modelKey(preferred));
        else if (saved) setModelSelection(`${saved.provider}:${saved.modelId}`);
        const levels = preferred ? body.thinkingLevels?.[modelKey(preferred)] ?? [] : [];
        setThinkingLevel(preferred ? modelPreferences.preferredThinkingLevel(body,
          { provider: preferred.provider, modelId: preferred.id }, levels.includes("medium") ? "medium" : levels[0] ?? "") : "");
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "模型列表读取失败");
      });
    return () => { cancelled = true; };
  }, [enabled]);

  const selectedModel = useMemo(
    () => catalog?.modelList.find((model) => modelKey(model) === modelSelection) ?? null,
    [catalog, modelSelection],
  );
  const availableThinkingLevels = selectedModel ? catalog?.thinkingLevels?.[modelKey(selectedModel)] ?? [] : [];
  const activeCandidate = result?.candidates[activeCandidateIndex];
  const placeholder = mode === "setup"
    ? "例如：女主在婚礼当天收到自己的死亡证明；她不能报警，因为寄件人是已经死去三年的父亲。"
    : "粘贴想优化的开头或章末，保留你希望继续使用的事实和语气。";

  const runGeneration = useCallback(async (overrideMaterial?: string, overrideDirection?: HookStudioDirection, overrideMode?: HookStudioMode) => {
    if (generationRef.current) return;
    const material = (overrideMaterial ?? content).trim();
    if (!material) {
      setError("请先提供设定或已有内容");
      return;
    }
    if (!selectedModel) {
      setError("暂时没有可用模型，请先在设置中配置模型");
      return;
    }
    const requestStartedAt = performance.now();
    const generation = new GenerationRequest();
    generationRef.current = generation;
    setStopping(false);
    setNotice("");
    setStartedAt(requestStartedAt);
    setElapsedMs(null);
    setLoading(true);
    setError(null);
    setCopiedId(null);
    try {
      const response = await generation.fetch("/api/novel/hooks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: overrideMode ?? mode,
          position,
          content: material,
          context: context.trim() || undefined,
          genre: genre.trim() || undefined,
          requirements: requirements.trim() || undefined,
          direction: overrideDirection ?? direction,
          provider: selectedModel.provider,
          modelId: selectedModel.id,
          thinkingLevel: thinkingLevel || undefined,
        }),
      });
      const body = await response.json() as { result?: HookStudioResult; error?: string; cancelled?: boolean };
      if (body.cancelled || generation.stopped) { setNotice("已停止，之前生成的方案保留。"); return; }
      if (!response.ok || !body.result) throw new Error(body.error || "钩子生成失败");
      setResult(body.result);
      setActiveCandidateIndex(0);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "钩子生成失败");
    } finally {
      generationRef.current = null;
      setStopping(false);
      setElapsedMs(performance.now() - requestStartedAt);
      setLoading(false);
    }
  }, [content, context, direction, genre, mode, position, requirements, selectedModel, thinkingLevel]);

  const stopGeneration = async () => {
    if (!generationRef.current || stopping) return;
    setStopping(true);
    try { await generationRef.current.stop(); }
    catch (cause) { setStopping(false); setError(cause instanceof Error ? cause.message : "停止失败，请重试"); }
  };

  const copyCandidate = useCallback(async (candidate: HookStudioCandidate) => {
    try {
      await navigator.clipboard.writeText(candidate.hookText);
      setCopiedId(candidate.id);
      window.setTimeout(() => setCopiedId((current) => current === candidate.id ? null : current), 1800);
    } catch {
      setError("浏览器未允许自动复制，请手动选择正文");
    }
  }, []);

  const refineCandidate = (candidate: HookStudioCandidate, nextDirection: HookStudioDirection) => {
    setMode("existing");
    setContent(candidate.hookText);
    setDirection(nextDirection);
    void runGeneration(candidate.hookText, nextDirection, "existing");
  };

  const changeModel = (value: string) => {
    setModelSelection(value);
    const model = catalog?.modelList.find((item) => modelKey(item) === value);
    const levels = model ? catalog?.thinkingLevels?.[modelKey(model)] ?? [] : [];
    const level = model && catalog ? modelPreferences.preferredThinkingLevel(catalog,
      { provider: model.provider, modelId: model.id }, levels.includes("medium") ? "medium" : levels[0] ?? "") : "";
    setThinkingLevel(level);
    if (model) void modelPreferences.save({ provider: model.provider, modelId: model.id }, level).catch(cause => setError(cause.message));
  };

  const changeThinkingLevel = (level: string) => {
    setThinkingLevel(level);
    if (selectedModel) void modelPreferences.save({ provider: selectedModel.provider, modelId: selectedModel.id }, level).catch(cause => setError(cause.message));
  };

  return (
    <main className={styles.hookStudioPage}>
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.eyebrow}><AppIcon name="sparkles" size={15} /> WRITING TOOL</div>
          <h1>钩子工坊</h1>
          <p>把一个设定，或一段已经写好的文字，磨成读者愿意继续翻页的具体开头。</p>
        </div>
        <div className={styles.heroNote}>
          <span className={styles.heroNoteLabel}>交付内容</span>
          <strong>3 个可直接使用的候选</strong>
          <span>正文 · 有效原因 · 读者追问 · 后续承接</span>
        </div>
      </section>

      <div className={styles.workspaceGrid}>
        <section className={styles.inputPanel} aria-label="钩子输入">
          <div className={styles.panelHeading}>
            <div><span className={styles.kicker}>01 · INPUT</span><h2>先把故事交给我</h2></div>
            <span className={styles.panelHint}>不需要完整大纲</span>
          </div>

          <div className={styles.segmented} role="tablist" aria-label="输入类型">
            <button type="button" role="tab" aria-selected={mode === "setup"} className={mode === "setup" ? styles.segmentActive : ""} onClick={() => setMode("setup")}>根据设定写</button>
            <button type="button" role="tab" aria-selected={mode === "existing"} className={mode === "existing" ? styles.segmentActive : ""} onClick={() => setMode("existing")}>优化已有内容</button>
          </div>

          <div className={styles.positionRow}>
            <button type="button" className={position === "opening" ? styles.positionActive : styles.positionButton} onClick={() => setPosition("opening")}><span>开篇钩子</span><small>让第一段就发生事</small></button>
            <button type="button" className={position === "chapter_end" ? styles.positionActive : styles.positionButton} onClick={() => setPosition("chapter_end")}><span>章末钩子</span><small>让下一章变得必要</small></button>
          </div>

          <label className={styles.fieldLabel} htmlFor="hook-material">{mode === "setup" ? "故事设定" : "已有内容"}<span>必填</span></label>
          <textarea id="hook-material" className={styles.materialInput} value={content} onChange={(event) => setContent(event.target.value)} placeholder={placeholder} maxLength={20000} />
          <div className={styles.fieldMeta}><span>{content.length.toLocaleString()} / 20,000</span><span>{mode === "setup" ? "人物、关系、异常、代价都可以写" : "保留你想要的事实，问题交给我找"}</span></div>

          <details className={styles.additionalOptions}>
            <summary>补充要求<span>可选</span></summary>
            <div className={styles.twoFields}>
              <label className={styles.fieldLabel}>题材 <input value={genre} onChange={(event) => setGenre(event.target.value)} placeholder="现实情感 / 悬疑…" maxLength={80} /></label>
              <label className={styles.fieldLabel}>补充上下文 <input value={context} onChange={(event) => setContext(event.target.value)} placeholder="前一章发生了什么" maxLength={12000} /></label>
            </div>
            <label className={styles.fieldLabel}>额外要求 <input value={requirements} onChange={(event) => setRequirements(event.target.value)} placeholder="例如：不要系统文，要像现实悬疑" maxLength={2000} /></label>
          </details>

          <div className={styles.directionBlock}>
            <div className={styles.fieldLabel}>这次想往哪边推</div>
            <div className={styles.directionGrid}>{DIRECTIONS.map((item) => <button type="button" key={item.value} className={direction === item.value ? styles.directionActive : styles.directionButton} onClick={() => setDirection(item.value)}><strong>{item.label}</strong><small>{item.hint}</small></button>)}</div>
          </div>

          <div className={styles.actionBar}>
            <div className={styles.modelFields}>
              <label>模型<select aria-label="钩子模型" value={modelSelection} onChange={(event) => changeModel(event.target.value)} disabled={!catalog?.modelList.length}>{modelSelection && !selectedModel && <option value={modelSelection}>已选模型暂不可用，请手动更换</option>}{!catalog?.modelList.length && <option value="">没有可用模型</option>}{catalog?.modelList.map((model) => <option value={modelKey(model)} key={modelKey(model)}>{model.name} · {model.provider}</option>)}</select></label>
              <label>推理<select aria-label="钩子推理强度" value={thinkingLevel} onChange={(event) => changeThinkingLevel(event.target.value)} disabled={!availableThinkingLevels.length}>{!availableThinkingLevels.length && <option value="">默认</option>}{availableThinkingLevels.map((level) => <option key={level} value={level}>{THINKING_LABELS[level] ?? level}</option>)}</select></label>
            </div>
            {loading ? <button type="button" className={styles.generateButton} onClick={() => void stopGeneration()} disabled={stopping}>{stopping ? "正在停止…" : "停止"}</button> : <button type="button" className={styles.generateButton} onClick={() => void runGeneration()}><AppIcon name="sparkles" size={16} />生成 3 个方案</button>}
          </div>
          {error && <div className={styles.error} role="alert">{error}</div>}
          {notice && <p className={styles.loadingHint} role="status">{notice}</p>}
        </section>

        <section className={styles.outputPanel} aria-label="钩子结果" aria-busy={loading}>
          <div className={styles.panelHeading}>
            <div><span className={styles.kicker}>02 · OUTPUT</span><h2>{loading ? "灵感正在成形" : result ? `${positionLabel(result.position)}候选` : "等你把素材放进来"}</h2></div>
            <div className={styles.resultMeta}>
              {result && !loading && <span className={styles.resultBadge}>已生成 3 个</span>}
              {!loading && elapsedMs !== null && <span className={styles.completedTime}>本次耗时 {formatElapsed(elapsedMs)}</span>}
            </div>
          </div>
          {!result && !loading && <HookStudioEmptyState position={position} />}
          {loading && <HookStudioGenerating key={startedAt} startedAt={startedAt} />}
          {result && activeCandidate && !loading && <>
            <div className={styles.candidatePicker} role="group" aria-label="选择钩子方向">
              {result.candidates.map((candidate, index) => (
                <button
                  type="button"
                  key={candidate.id}
                  className={styles.candidateChoice}
                  aria-pressed={activeCandidateIndex === index}
                  aria-controls="hook-active-candidate"
                  onClick={() => setActiveCandidateIndex(index)}
                >
                  <span>方向 0{index + 1}</span>
                  <strong>{candidate.label}</strong>
                </button>
              ))}
            </div>
            <article id="hook-active-candidate" className={styles.candidateCard} aria-label={`方向 ${activeCandidateIndex + 1}：${activeCandidate.label}`}>
              <div className={styles.candidateHeader}>
                <div><span className={styles.candidateIndex}>0{activeCandidateIndex + 1}</span><strong>{activeCandidate.label}</strong></div>
                <button type="button" className={styles.copyButton} aria-label={candidateButtonLabel(activeCandidate)} onClick={() => void copyCandidate(activeCandidate)}>{copiedId === activeCandidate.id ? "已复制" : "复制正文"}</button>
              </div>
              <p className={styles.hookText}>{activeCandidate.hookText}</p>
              <div className={styles.candidateFacts}>
                <div><b>为什么有效</b>{activeCandidate.whyEffective.map((item) => <span key={item}>{item}</span>)}</div>
                <div><b>具体好处</b>{activeCandidate.benefits.map((item) => <span key={item}>{item}</span>)}</div>
                <div><b>读者会追问什么</b><span>{activeCandidate.readerQuestion}</span></div>
                <div><b>后续怎么接</b><span>{activeCandidate.continuation}</span></div>
              </div>
              <div className={styles.candidateCautions}><span><b>风险</b>{activeCandidate.risk}</span><span><b>前置条件</b>{activeCandidate.setupNeeded}</span></div>
              <div className={styles.candidateFooter}><span>{activeCandidate.mechanism}</span><button type="button" onClick={() => refineCandidate(activeCandidate, "stronger")}>再强一点</button><button type="button" onClick={() => refineCandidate(activeCandidate, "restrained")}>更克制</button></div>
            </article>
            <details className={styles.inputReading}>
              <summary className={styles.readingLabel}>素材判断与建议</summary>
              <p>{result.inputReading.summary}</p>
              <div className={styles.readingColumns}><div><b>已有优势</b>{result.inputReading.strengths.map((item) => <span key={item}>{item}</span>)}</div><div><b>需要补足</b>{result.inputReading.issues.map((item) => <span key={item}>{item}</span>)}</div></div>
              <p className={styles.methodNote}>{result.methodNote}</p>
            </details>
          </>}
        </section>
      </div>
    </main>
  );
}
