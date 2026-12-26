"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import { modelPreferences } from "@/lib/model-preference-client";
import { isDeepBookAnalysisReport } from "@/lib/novel/book-analysis-deep-contract";
import { formatBookAnalysisChapterLabel } from "@/lib/novel/book-analysis-labels";
import type { BookAnalysisProjectSummary } from "@/lib/novel/book-analysis-projects";
import type { BookAnalysisDetail, BookAnalysisRunPhase } from "@/lib/novel/book-analysis-runtime";
import { novelUserError } from "@/lib/novel/user-facing-error";
import { AppIcon } from "@/components/AppIcon";
import { DEEP_REPORT_SECTIONS, DeepBookAnalysisReport } from "./DeepBookAnalysisReport";
import styles from "./BookAnalysisWorkspace.module.css";

const dedupeBookAnalysisRequest = createInFlightRequestDeduper();

const STATUS_LABELS: Record<BookAnalysisProjectSummary["status"], string> = {
  awaiting_import: "等待导入原文",
  ready: "待开始深度拆书",
  running: "正在深度拆书",
  paused: "已暂停，可重新生成",
  completed: "深度拆书已完成",
  unavailable: "状态不可读取",
};

interface ModelCatalogResponse {
  modelList: Array<{ id: string; name: string; provider: string }>;
  defaultModel: { provider: string; modelId: string } | null;
  savedModel?: { provider: string; modelId: string } | null;
  thinkingLevels: Record<string, string[]>;
  modelThinkingLevels?: Record<string, string>;
  defaultThinkingLevel?: string;
}

type JsonRecord = Record<string, unknown>;

type ChapterSectionId =
  | "overview"
  | "plot"
  | "characters"
  | "conflict"
  | "hooks"
  | "world"
  | "language"
  | "study"
  | "weaknesses";

type PreviewSelection =
  | { kind: "source"; chapterId: string }
  | { kind: "summary" }
  | { kind: "chapter"; chapterId: string; section: ChapterSectionId };

type AnalysisNavigatorMode = "source" | "report";

const CHAPTER_SECTIONS: Array<{ id: ChapterSectionId; label: string }> = [
  { id: "overview", label: "本章概览" },
  { id: "plot", label: "主线、支线与剧情" },
  { id: "characters", label: "人物与关系" },
  { id: "conflict", label: "冲突、反派与情绪" },
  { id: "hooks", label: "开篇与章末钩子" },
  { id: "world", label: "世界观与信息" },
  { id: "language", label: "语言与节奏" },
  { id: "study", label: "可复用写法" },
  { id: "weaknesses", label: "问题与警惕" },
];

const THINKING_LABELS: Record<string, string> = {
  off: "关闭推理",
  minimal: "最少",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
};

const RUN_PHASE_LABELS: Record<BookAnalysisRunPhase, string> = {
  queued: "正在排队，马上开始",
  reading: "正在读取完整原文与分析规范",
  analyzing: "模型正在通读全文并深度拆解",
  saving: "正在校验并保存深度报告",
  summarizing: "正在整理深度报告",
};

const DEEP_RUN_STAGES: Array<{ phase: "reading" | "analyzing" | "saving"; label: string }> = [
  { phase: "reading", label: "通读完整原文" },
  { phase: "analyzing", label: "整本深度拆解" },
  { phase: "saving", label: "保存深度报告" },
];

function deepRunProgress(status: BookAnalysisProjectSummary["status"], phase: BookAnalysisRunPhase, ready: boolean): number {
  if (status !== "running") return ready ? 100 : 0;
  if (phase === "queued") return 5;
  if (phase === "reading") return 18;
  if (phase === "analyzing" || phase === "summarizing") return 68;
  return 94;
}

function modelKey(model: { id: string; provider: string }): string {
  return `${model.provider}\u0000${model.id}`;
}

function preferredThinkingLevel(levels: string[]): string {
  return ["low", "minimal", "off", "medium", "high", "xhigh", "max"].find((level) => levels.includes(level)) ?? "";
}

function formatCharacterCount(value: number): string {
  return `${value.toLocaleString("zh-CN")} 字`;
}

function formatElapsedTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join("；");
  const record = asRecord(value);
  if (!record) return "";
  const preferredKeys = ["description", "content", "event", "action", "result", "change", "detail", "text", "summary"];
  const preferred = preferredKeys.map((key) => record[key]).map(valueText).find(Boolean);
  if (preferred) return preferred;
  return Object.values(record).map(valueText).filter(Boolean).join("；");
}

function listText(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean);
  const text = valueText(value);
  return text ? [text] : [];
}

function hasValue(...values: unknown[]): boolean {
  return values.some((value) => listText(value).length > 0);
}

function AnalysisSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.analysisSection}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function TextBlock({ value }: { value: unknown }) {
  const text = valueText(value);
  return text ? <p className={styles.analysisParagraph}>{text}</p> : <span className={styles.resultMuted}>暂无记录</span>;
}

function BulletList({ value }: { value: unknown }) {
  const items = listText(value);
  if (!items.length) return <span className={styles.resultMuted}>暂无记录</span>;
  return (
    <ul className={styles.analysisBullets}>
      {items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
    </ul>
  );
}

function CharacterRows({ value }: { value: unknown }) {
  if (!Array.isArray(value) || value.length === 0) return <span className={styles.resultMuted}>暂无人物记录</span>;
  return (
    <div className={styles.characterRows}>
      {value.map((item, index) => {
        const character = asRecord(item);
        const name = valueText(character?.name) || valueText(character?.character) || `人物 ${index + 1}`;
        return (
          <article key={`${name}-${index}`} className={styles.characterRow}>
            <div className={styles.characterName}>{name}</div>
            <div className={styles.characterFacts}>
              {character && <>
                {hasValue(character.desire, character.goal) && <div><span>欲望</span><TextBlock value={character.desire ?? character.goal} /></div>}
                {hasValue(character.choices, character.action) && <div><span>关键选择</span><TextBlock value={character.choices ?? character.action} /></div>}
                {hasValue(character.relationshipChanges, character.relationship) && <div><span>关系变化</span><TextBlock value={character.relationshipChanges ?? character.relationship} /></div>}
                {hasValue(character.consequences, character.result) && <div><span>后果</span><TextBlock value={character.consequences ?? character.result} /></div>}
              </>}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function chapterSectionHasContent(result: unknown, section: ChapterSectionId): boolean {
  const data = asRecord(result) ?? {};
  const conflict = asRecord(data.conflict);
  const emotion = asRecord(data.emotion);
  const hooks = asRecord(data.hooks);
  const structure = asRecord(data.structure);
  const language = asRecord(data.language);
  const appeal = asRecord(data.appealPoints);
  const worldSetting = asRecord(data.worldSetting);
  const plotLines = asRecord(data.plotLines);
  if (section === "overview") return hasValue(data.overview);
  if (section === "plot") return hasValue(data.storyProgression, data.eventChain, data.plotBeats, plotLines);
  if (section === "characters") return hasValue(data.characters);
  if (section === "conflict") return hasValue(conflict, emotion, data.antagonists);
  if (section === "hooks") return hasValue(hooks);
  if (section === "world") return hasValue(worldSetting, structure?.informationRelease, structure?.scenes);
  if (section === "language") return hasValue(language, structure?.pacing);
  if (section === "study") return hasValue(appeal, data.studyPoints);
  return hasValue(data.weaknesses);
}

function ChapterSectionContent({ result, section }: { result: unknown; section: ChapterSectionId }) {
  const data = asRecord(result) ?? {};
  const conflict = asRecord(data.conflict);
  const emotion = asRecord(data.emotion);
  const hooks = asRecord(data.hooks);
  const structure = asRecord(data.structure);
  const language = asRecord(data.language);
  const appeal = asRecord(data.appealPoints);
  const worldSetting = asRecord(data.worldSetting);
  const plotLines = asRecord(data.plotLines);
  if (section === "overview") return <TextBlock value={data.overview} />;
  if (section === "plot") return <>
    <AnalysisSection title="主线推进"><TextBlock value={plotLines?.main ?? data.storyProgression} /></AnalysisSection>
    {hasValue(plotLines?.side) && <AnalysisSection title="支线变化"><BulletList value={plotLines?.side} /></AnalysisSection>}
    <AnalysisSection title="剧情节点"><BulletList value={plotLines?.beats ?? data.plotBeats ?? data.eventChain} /></AnalysisSection>
  </>;
  if (section === "characters") return <CharacterRows value={data.characters} />;
  if (section === "conflict") return <>
    <AnalysisSection title="冲突结构"><TextBlock value={conflict?.progression ?? conflict?.expression ?? conflict?.types} /></AnalysisSection>
    {hasValue(data.antagonists) && <AnalysisSection title="反派与阻力"><BulletList value={data.antagonists} /></AnalysisSection>}
    <AnalysisSection title="情绪曲线"><TextBlock value={emotion?.progression ?? emotion?.expression} /></AnalysisSection>
  </>;
  if (section === "hooks") return <div className={styles.hookGrid}>
    <div><span>开篇吸引</span><TextBlock value={hooks?.opening} /></div>
    <div><span>章末钩子</span><TextBlock value={hooks?.ending} /></div>
    <div><span>下一章兑现</span><TextBlock value={hooks?.nextChapterPayoff} /></div>
  </div>;
  if (section === "world") return <>
    <AnalysisSection title="世界信息"><TextBlock value={worldSetting?.established ?? structure?.chapterFunction} /></AnalysisSection>
    <AnalysisSection title="规则与信息释放"><BulletList value={worldSetting?.rules ?? worldSetting?.sensoryDetails ?? structure?.informationRelease ?? structure?.scenes} /></AnalysisSection>
  </>;
  if (section === "language") return <>
    <AnalysisSection title="语言与潜台词"><TextBlock value={language?.dialogue ?? language?.subtext ?? language?.emotionExpression} /></AnalysisSection>
    <AnalysisSection title="叙述节奏"><TextBlock value={structure?.pacing ?? language?.narration} /></AnalysisSection>
  </>;
  if (section === "study") return <>
    <TextBlock value={appeal?.contrast ?? appeal?.reversals ?? appeal?.pleasure} />
    <BulletList value={data.studyPoints} />
  </>;
  return <BulletList value={data.weaknesses} />;
}

function BookSummaryResult({ result }: { result: unknown }) {
  const data = asRecord(result) ?? {};
  return (
    <div className={styles.summaryDocument}>
      {hasValue(data.coreStory) && <AnalysisSection title="核心故事"><TextBlock value={data.coreStory} /></AnalysisSection>}
      {hasValue(data.causalChain) && <AnalysisSection title="主线因果"><BulletList value={data.causalChain} /></AnalysisSection>}
      {hasValue(data.structure, data.pacing) && <AnalysisSection title="结构与节奏"><TextBlock value={data.structure} /><TextBlock value={data.pacing} /></AnalysisSection>}
      {hasValue(data.conflictProgression, data.emotionProgression) && <AnalysisSection title="冲突与情绪"><TextBlock value={data.conflictProgression} /><TextBlock value={data.emotionProgression} /></AnalysisSection>}
      {hasValue(data.hookAndPayoff, data.climaxesAndRewards) && <AnalysisSection title="钩子与阅读奖励"><TextBlock value={data.hookAndPayoff} /><BulletList value={data.climaxesAndRewards} /></AnalysisSection>}
      {hasValue(data.characters) && <AnalysisSection title="人物功能"><BulletList value={data.characters} /></AnalysisSection>}
      {hasValue(data.studyGuide) && <AnalysisSection title="学习清单"><BulletList value={data.studyGuide} /></AnalysisSection>}
      {hasValue(data.weaknesses) && <AnalysisSection title="需要警惕"><BulletList value={data.weaknesses} /></AnalysisSection>}
      {!Object.keys(data).some((key) => key !== "schemaVersion" && hasValue(data[key])) && <div className={styles.resultMuted}>暂无全书总结。</div>}
    </div>
  );
}

export function BookAnalysisWorkspace({
  project,
  onChanged,
}: {
  project: BookAnalysisProjectSummary;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<BookAnalysisDetail | null>(null);
  const [chapterSource, setChapterSource] = useState<string | null>(null);
  const [chapterSourceLoading, setChapterSourceLoading] = useState(false);
  const [previewSelection, setPreviewSelection] = useState<PreviewSelection | null>(null);
  const [navigatorMode, setNavigatorMode] = useState<AnalysisNavigatorMode>("source");
  const [activeReportSection, setActiveReportSection] = useState<string>(DEEP_REPORT_SECTIONS[0].id);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [action, setAction] = useState<"start" | "stop" | "reparse" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelCatalogResponse | null>(null);
  const [modelSelection, setModelSelection] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState("");
  const [runClock, setRunClock] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewSurfaceRef = useRef<HTMLElement>(null);
  const previewScrollFrameRef = useRef<number | null>(null);
  const previousStatusRef = useRef<BookAnalysisProjectSummary["status"] | null>(null);
  const loadRequestSequence = useRef(0);
  const mutationSequence = useRef(0);
  const endpoint = `/api/novel/book-analysis/${encodeURIComponent(project.projectId)}`;
  const projectIdRef = useRef(project.projectId);
  // Keep the selected project identity current during render. A mutation can
  // finish in the same tick that the parent switches projects, before the
  // effect cleanup executes.
  projectIdRef.current = project.projectId;

  useEffect(() => {
    const sequence = ++mutationSequence.current;
    return () => {
      if (mutationSequence.current === sequence) mutationSequence.current += 1;
    };
  }, [project.projectId]);

  const isCurrentMutation = (projectId: string, sequence: number) => (
    projectIdRef.current === projectId && mutationSequence.current === sequence
  );

  const load = useCallback(async (showLoading = true, signal?: AbortSignal) => {
    const requestSequence = ++loadRequestSequence.current;
    if (showLoading) setLoading(true);
    try {
      const body = await dedupeBookAnalysisRequest(endpoint, async () => {
        const response = await fetch(endpoint, { cache: "no-store" });
        const result = await response.json().catch(() => ({})) as BookAnalysisDetail & { error?: string };
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
      });
      // Share the network request, but only let the latest project selection
      // update this mounted workspace. This prevents a slow previous project
      // response from replacing the newly selected project's detail.
      if (signal?.aborted || requestSequence !== loadRequestSequence.current) return;
      setDetail(body);
      setError(null);
    } catch (cause) {
      if (signal?.aborted || requestSequence !== loadRequestSequence.current) return;
      setError(novelUserError(cause, "拆书项目暂时无法读取，请稍后再试。"));
    } finally {
      if (!signal?.aborted && requestSequence === loadRequestSequence.current) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setPreviewSelection(null);
    setNavigatorMode("source");
    setActiveReportSection(DEEP_REPORT_SECTIONS[0].id);
    setChapterSource(null);
    previousStatusRef.current = null;
    void load(true, controller.signal);
    return () => {
      controller.abort();
      // Invalidate a response that resolves after the selected project changes.
      loadRequestSequence.current += 1;
    };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void dedupeBookAnalysisRequest("/api/models", async () => {
      const response = await fetch("/api/models", { cache: "no-store" });
        const body = await response.json().catch(() => ({})) as Partial<ModelCatalogResponse> & { error?: string };
        if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
        return {
          modelList: Array.isArray(body.modelList) ? body.modelList : [],
          defaultModel: body.defaultModel ?? null,
          savedModel: body.savedModel,
          thinkingLevels: body.thinkingLevels ?? {},
          modelThinkingLevels: body.modelThinkingLevels ?? {},
          defaultThinkingLevel: body.defaultThinkingLevel,
        } satisfies ModelCatalogResponse;
      })
      .then((catalog) => {
        if (cancelled) return;
        setModels(catalog);
        const saved = modelPreferences.preferredModel(catalog);
        const preferred = saved ? catalog.modelList.find((model) => model.provider === saved.provider && model.id === saved.modelId) : catalog.modelList[0];
        if (preferred) {
          setModelSelection(modelKey(preferred));
          setThinkingLevel(modelPreferences.preferredThinkingLevel(catalog, { provider: preferred.provider, modelId: preferred.id },
            preferredThinkingLevel(catalog.thinkingLevels[`${preferred.provider}:${preferred.id}`] ?? [])));
        } else if (saved) setModelSelection(`${saved.provider}\u0000${saved.modelId}`);
      })
      .catch((cause) => {
        if (!cancelled) setError(novelUserError(cause, "模型列表暂时无法读取，请稍后再试。"));
      });
    return () => { cancelled = true; };
  }, []);

  const state = detail?.analysis;
  const status = (state?.status ?? project.status) as BookAnalysisProjectSummary["status"];
  const selectedModel = models?.modelList.find((model) => modelKey(model) === modelSelection) ?? null;
  const availableThinkingLevels = selectedModel ? models?.thinkingLevels[`${selectedModel.provider}:${selectedModel.id}`] ?? [] : [];
  const totalCount = state?.chapters.length ?? 0;
  const deepReport = detail?.summaryResult && isDeepBookAnalysisReport(detail.summaryResult.result)
    ? detail.summaryResult.result
    : null;
  const selectedSourceChapterId = previewSelection?.kind === "source" ? previewSelection.chapterId : null;
  const selectedSourceChapter = previewSelection?.kind === "source"
    ? state?.chapters.find((chapter) => chapter.chapterId === previewSelection.chapterId) ?? null
    : null;
  const selectedChapterResult = previewSelection?.kind === "chapter"
    ? detail?.chapterResults.find((file) => file.chapterId === previewSelection.chapterId) ?? null
    : null;
  const selectedAnalysisChapter = previewSelection?.kind === "chapter"
    ? state?.chapters.find((chapter) => chapter.chapterId === previewSelection.chapterId) ?? null
    : null;
  const activeRunPhase: BookAnalysisRunPhase = state?.run?.phase
    ?? (status === "running" ? "analyzing" : "queued");
  const progress = state?.run?.progressPercent ?? deepRunProgress(status, activeRunPhase, deepReport !== null);
  const activeRunElapsed = state?.run
    ? Math.max(0, Math.floor((runClock - Date.parse(state.run.startedAt)) / 1_000))
    : 0;
  const navigatorChapter = selectedSourceChapter
    ?? selectedAnalysisChapter
    ?? state?.chapters[0]
    ?? null;

  useEffect(() => {
    if (previewSelection) return;
    if (detail?.summaryResult) {
      setNavigatorMode("report");
      setPreviewSelection({ kind: "summary" });
      return;
    }
    const firstResult = detail?.chapterResults[0];
    if (firstResult?.chapterId) {
      const firstSection = CHAPTER_SECTIONS.find((section) => chapterSectionHasContent(firstResult.result, section.id));
      setPreviewSelection({ kind: "chapter", chapterId: firstResult.chapterId, section: firstSection?.id ?? "overview" });
      return;
    }
    const firstChapter = state?.chapters[0];
    if (firstChapter) {
      setNavigatorMode("source");
      setPreviewSelection({ kind: "source", chapterId: firstChapter.chapterId });
    }
  }, [detail?.chapterResults, detail?.summaryResult, previewSelection, state?.chapters]);

  useEffect(() => () => {
    if (previewScrollFrameRef.current !== null) window.cancelAnimationFrame(previewScrollFrameRef.current);
  }, []);

  useEffect(() => {
    if (!selectedSourceChapterId) return;
    let cancelled = false;
    setChapterSourceLoading(true);
    const chapterEndpoint = `${endpoint}/chapters/${encodeURIComponent(selectedSourceChapterId)}`;
    void dedupeBookAnalysisRequest(chapterEndpoint, async () => {
      const response = await fetch(chapterEndpoint, { cache: "no-store" });
        const body = await response.json().catch(() => ({})) as { text?: string; error?: string };
        if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
        return body.text ?? "";
      })
      .then((chapterText) => {
        if (!cancelled) setChapterSource(chapterText);
      })
      .catch((cause) => {
        if (!cancelled) setError(novelUserError(cause, "原文章节暂时无法读取。"));
      })
      .finally(() => { if (!cancelled) setChapterSourceLoading(false); });
    return () => { cancelled = true; };
  }, [endpoint, selectedSourceChapterId]);

  useEffect(() => {
    if (status !== "running") return;
    const timer = window.setInterval(() => { void load(false); }, 2_000);
    return () => window.clearInterval(timer);
  }, [load, status]);

  useEffect(() => {
    if (status !== "running") {
      setRunClock(0);
      return;
    }
    setRunClock(Date.now());
    const timer = window.setInterval(() => setRunClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (previousStatusRef.current === "running" && status !== "running") onChanged();
    previousStatusRef.current = status;
  }, [onChanged, status]);

  const changeModel = (value: string) => {
    setModelSelection(value);
    const selected = models?.modelList.find((model) => modelKey(model) === value);
    const level = selected && models ? modelPreferences.preferredThinkingLevel(models, { provider: selected.provider, modelId: selected.id },
      preferredThinkingLevel(models.thinkingLevels[`${selected.provider}:${selected.id}`] ?? [])) : "";
    setThinkingLevel(level);
    if (selected) void modelPreferences.save({ provider: selected.provider, modelId: selected.id }, level).catch(cause => setError(cause.message));
  };

  const changeThinkingLevel = (level: string) => {
    setThinkingLevel(level);
    if (selectedModel) void modelPreferences.save({ provider: selectedModel.provider, modelId: selectedModel.id }, level).catch(cause => setError(cause.message));
  };

  const importFile = async (file: File) => {
    if (importing) return;
    const requestProjectId = project.projectId;
    const requestSequence = mutationSequence.current;
    setImporting(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`${endpoint}/import`, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: form });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      await load(true);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      onChanged();
    } catch (cause) {
      if (isCurrentMutation(requestProjectId, requestSequence)) {
        setError(novelUserError(cause, "原文导入失败，请检查文件后再试。"));
      }
    } finally {
      if (isCurrentMutation(requestProjectId, requestSequence)) {
        setImporting(false);
        if (inputRef.current) inputRef.current.value = "";
      }
    }
  };

  const startAnalysis = async () => {
    if (!selectedModel || action) return;
    const requestProjectId = project.projectId;
    const requestSequence = mutationSequence.current;
    setAction("start");
    setError(null);
    try {
      const response = await fetch(`${endpoint}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: selectedModel.provider,
          modelId: selectedModel.id,
          ...(thinkingLevel ? { thinkingLevel } : {}),
        }),
      });
      const body = await response.json().catch(() => ({})) as BookAnalysisDetail & { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      setDetail(body);
    } catch (cause) {
      if (isCurrentMutation(requestProjectId, requestSequence)) {
        setError(novelUserError(cause, "拆书任务暂时无法启动，请稍后再试。"));
      }
    } finally {
      if (isCurrentMutation(requestProjectId, requestSequence)) setAction(null);
    }
  };

  const stopAnalysis = async () => {
    if (action) return;
    const requestProjectId = project.projectId;
    const requestSequence = mutationSequence.current;
    setAction("stop");
    setError(null);
    try {
      const response = await fetch(`${endpoint}/run`, { method: "DELETE" });
      const body = await response.json().catch(() => ({})) as BookAnalysisDetail & { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      setDetail(body);
    } catch (cause) {
      if (isCurrentMutation(requestProjectId, requestSequence)) {
        setError(novelUserError(cause, "拆书任务暂时无法停止，请稍后再试。"));
      }
    } finally {
      if (isCurrentMutation(requestProjectId, requestSequence)) setAction(null);
    }
  };

  const reparseChapters = async () => {
    if (action) return;
    const requestProjectId = project.projectId;
    const requestSequence = mutationSequence.current;
    setAction("reparse");
    setError(null);
    try {
      const response = await fetch(`${endpoint}/reparse`, { method: "POST" });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      setPreviewSelection(null);
      await load(true);
      if (!isCurrentMutation(requestProjectId, requestSequence)) return;
      onChanged();
    } catch (cause) {
      if (isCurrentMutation(requestProjectId, requestSequence)) {
        setError(novelUserError(cause, "章节重新识别失败，请稍后再试。"));
      }
    } finally {
      if (isCurrentMutation(requestProjectId, requestSequence)) setAction(null);
    }
  };

  const selectSourceChapter = (chapterId: string) => {
    setNavigatorMode("source");
    setPreviewSelection({ kind: "source", chapterId });
    previewSurfaceRef.current?.scrollTo({ top: 0, behavior: "auto" });
  };

  const selectReport = () => {
    setNavigatorMode("report");
    setPreviewSelection({ kind: "summary" });
    window.requestAnimationFrame(() => {
      previewSurfaceRef.current?.scrollTo({ top: 0, behavior: "auto" });
    });
  };

  const scrollToReportSection = useCallback((sectionId: string) => {
    setNavigatorMode("report");
    setPreviewSelection({ kind: "summary" });
    setActiveReportSection(sectionId);

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const scrollRoot = previewSurfaceRef.current;
        const target = scrollRoot?.querySelector<HTMLElement>(`#${sectionId}`);
        if (!scrollRoot || !target) return;
        const rootTop = scrollRoot.getBoundingClientRect().top;
        const targetTop = target.getBoundingClientRect().top;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        scrollRoot.scrollTo({
          top: Math.max(0, scrollRoot.scrollTop + targetTop - rootTop - 28),
          behavior: reducedMotion ? "auto" : "smooth",
        });
      });
    });
  }, []);

  const handlePreviewScroll = useCallback(() => {
    if (previewScrollFrameRef.current !== null) return;
    previewScrollFrameRef.current = window.requestAnimationFrame(() => {
      previewScrollFrameRef.current = null;
      const scrollRoot = previewSurfaceRef.current;
      if (!scrollRoot) return;
      const activationLine = scrollRoot.getBoundingClientRect().top + Math.min(170, scrollRoot.clientHeight * 0.24);
      let nextSection: string = DEEP_REPORT_SECTIONS[0].id;
      for (const section of DEEP_REPORT_SECTIONS) {
        const element = scrollRoot.querySelector<HTMLElement>(`#${section.id}`);
        if (!element || element.getBoundingClientRect().top > activationLine) break;
        nextSection = section.id;
      }
      setActiveReportSection((current) => current === nextSection ? current : nextSection);
    });
  }, []);

  const activeReportIndex = Math.max(0, DEEP_REPORT_SECTIONS.findIndex((section) => section.id === activeReportSection));
  const activeReportProgress = Math.round(((activeReportIndex + 1) / DEEP_REPORT_SECTIONS.length) * 100);

  const selectedSection = previewSelection?.kind === "chapter"
    ? CHAPTER_SECTIONS.find((section) => section.id === previewSelection.section) ?? null
    : null;
  const previewTitle = previewSelection?.kind === "source"
    ? selectedSourceChapter ? formatBookAnalysisChapterLabel(selectedSourceChapter) : "正文原文"
    : previewSelection?.kind === "summary"
      ? deepReport ? "深度拆书报告" : "旧版全书总结"
      : selectedSection?.label ?? "拆解成果";
  const previewContext = previewSelection?.kind === "source"
    ? "正文原文"
    : previewSelection?.kind === "summary"
      ? deepReport ? "拆解成果 / 整本深度拆书" : "拆解成果 / 旧版全书总结"
      : `拆解成果 / ${selectedAnalysisChapter ? formatBookAnalysisChapterLabel(selectedAnalysisChapter) : "章节"}`;
  const statusLabel = status === "completed" && !deepReport
    ? "旧版结果可读，可生成新版"
    : STATUS_LABELS[status];

  return (
    <div className={styles.analysisPage}>
      <section className={styles.analysisHeader}>
        <div className={styles.analysisHeaderMain}>
          <div className={styles.analysisBadge} aria-hidden="true"><AppIcon name="book-analysis" size={21} /></div>
          <div className={styles.analysisIdentity}>
            <div className={styles.analysisEyebrow}>短篇深度拆书工作台</div>
            <h1>{project.projectName}</h1>
            <div className={styles.analysisMeta}><span>{state?.chapters.length ?? project.chapterCount} 章</span><span>{formatCharacterCount(state?.source?.nonWhitespaceCharacterCount ?? project.characterCount)}</span></div>
          </div>
          <span className={styles.analysisStatus} data-status={status}>{statusLabel}</span>
          {state?.source && status !== "running" && state.chapters.length === 1 && state.chapters[0]?.hasReliableHeading === false && <AppTooltip content="重新识别会清除当前拆书结果"><button type="button" className={styles.reparseButton} onClick={() => void reparseChapters()} disabled={action !== null} >{action === "reparse" ? "正在识别…" : "重新识别章节"}</button></AppTooltip>}
          {!state?.source && <>
            <input ref={inputRef} className="sr-only" type="file" accept=".txt,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); }} />
            <button type="button" onClick={() => inputRef.current?.click()} disabled={loading || importing} className={styles.importButton}>{importing ? "正在导入…" : "导入 TXT 原文"}</button>
          </>}
        </div>
        {state?.chapters.length ? <div className={styles.analysisStats}>
          <div className={styles.analysisStat}><div className={styles.analysisStatLabel}>原文导航段</div><div className={styles.analysisStatValue}>{state.chapters.length}</div></div>
          <div className={styles.analysisStat}><div className={styles.analysisStatLabel}>深度报告</div><div className={styles.analysisStatValue}>{deepReport ? "已生成" : "待生成"}</div></div>
          <div className={styles.analysisStat}><div className={styles.analysisStatLabel}>原文规模</div><div className={styles.analysisStatValue}>{formatCharacterCount(state.source?.nonWhitespaceCharacterCount ?? 0)}</div></div>
        </div> : null}
      </section>

      {error && <div className={styles.analysisError}>{error}</div>}
      {loading ? <div className={styles.analysisState}>正在读取拆书项目…</div> : !state?.source ? <section className={styles.analysisEmpty}><div><div>先导入一部 TXT 小说</div><p>导入后保留章节或分段作为原文导航；模型会通读完整文本，一次生成整本深度拆书报告。</p></div></section> : <>
        <details className={styles.runOptions} key={status === "running" ? "running" : "idle"} open><summary>分析设置与任务进度{status === "running" ? " · 正在生成" : ""}</summary><section className={styles.runPanel}>
          <div className={styles.runPanelHeader}><div><div className={styles.panelEyebrow}>当前模式 · 整本深度拆书</div><h2>{status === "running" ? (deepReport ? "正在重新生成，当前显示上次报告" : "正在通读全文并拆解") : deepReport ? "深度报告已就绪" : "从完整故事出发，贴着原文学习写法"}</h2><p>章节仅用于原文导航，不再机械地逐章填表。每次任务只调用模型一次，同时分析事件、人物选择、情绪推进、信息差与可迁移写法。</p></div><div className={styles.runPanelAction}>{status === "running" ? <button type="button" onClick={() => void stopAnalysis()} disabled={action !== null} className={styles.analysisButton}>{action === "stop" ? "正在停止…" : "暂停当前任务"}</button> : deepReport ? <span className={styles.analysisComplete}>报告已生成</span> : null}</div></div>
          {status === "running" && state.run && <div className={styles.liveRunStatus} role="status" aria-live="polite" aria-atomic="true">
            <span className={styles.liveRunPulse} aria-hidden="true" />
            <div className={styles.liveRunCopy}>
              <strong>正在生成整本深度拆书</strong>
              <span>{state.run.activity === "writing"
                ? `正在生成第 ${Math.max(1, state.run.currentReportSection ?? 1)}/10 部分 · 已生成 ${formatCharacterCount(state.run.generatedCharacters ?? 0)}`
                : state.run.activity === "thinking"
                  ? "正在梳理全文证据与关键事件"
                  : RUN_PHASE_LABELS[activeRunPhase]} · 已用时 {formatElapsedTime(activeRunElapsed)}</span>
            </div>
            <span className={styles.liveRunCount}>整本 · 1 次模型调用</span>
            <ol className={styles.liveRunStages} aria-label="拆解过程">
              {DEEP_RUN_STAGES.map((stage, index) => {
                const activeIndex = activeRunPhase === "queued" ? 0 : activeRunPhase === "summarizing" ? 1 : DEEP_RUN_STAGES.findIndex((item) => item.phase === activeRunPhase);
                const stageState = index < activeIndex ? "done" : index === activeIndex ? "active" : "pending";
                return <li key={stage.phase} data-state={stageState}><span aria-hidden="true">{index + 1}</span>{stage.label}</li>;
              })}
            </ol>
          </div>}
          <div className={styles.analysisProgress}>
            <div className={styles.analysisProgressLabels}><span>整本深度拆书 · {status === "running" ? RUN_PHASE_LABELS[activeRunPhase] : deepReport ? "报告已完成" : "等待开始"}</span><span>{progress}%</span></div>
            <div className={styles.analysisProgressTrack} role="progressbar" aria-label="整本深度拆书进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <div className={styles.analysisProgressFill} style={{ width: `${progress}%` }} />
              {status === "running" && <span className={styles.analysisProgressActivity} aria-hidden="true" />}
            </div>
          </div>
          <div className={styles.analysisControls}><select aria-label="拆书模型" value={modelSelection} onChange={(event) => changeModel(event.target.value)} disabled={status === "running" || !models?.modelList.length} className={styles.analysisSelect}>{modelSelection && !selectedModel && <option value={modelSelection}>已选模型暂不可用，请手动更换</option>}{!models?.modelList.length && <option value="">没有可用模型</option>}{models?.modelList.map((model) => <option key={modelKey(model)} value={modelKey(model)}>{model.name} · {model.provider}</option>)}</select><select aria-label="推理强度" value={thinkingLevel} onChange={(event) => changeThinkingLevel(event.target.value)} disabled={status === "running" || availableThinkingLevels.length === 0} className={styles.analysisSelect}>{availableThinkingLevels.length === 0 && <option value="">默认强度</option>}{availableThinkingLevels.map((level) => <option key={level} value={level}>{THINKING_LABELS[level] ?? level}</option>)}</select><button type="button" onClick={() => void startAnalysis()} disabled={status === "running" || action !== null || !selectedModel} className={styles.analysisButton} data-primary="true">{action === "start" ? "正在启动…" : deepReport ? "重新生成深度拆书" : "生成整本深度拆书"}</button></div>
          {state.lastError && <div className={styles.analysisLastError}>{state.lastError.message}</div>}
        </section></details>

        <div className={styles.analysisWorkspace}>
          <aside className={styles.analysisOutline} aria-label="分析导航">
            <div className={styles.analysisPanelHeader}>
              <div><span className={styles.panelEyebrow}>阅读目录</span><h2>分析导航</h2></div>
              <span className={styles.analysisCount}>{navigatorMode === "report" && deepReport ? `${DEEP_REPORT_SECTIONS.length} 节` : `${totalCount} 章`}</span>
            </div>
            <div className={styles.navigatorTabs} role="group" aria-label="原文与拆书报告切换">
              <button
                type="button"
                data-active={navigatorMode === "source"}
                onClick={() => navigatorChapter && selectSourceChapter(navigatorChapter.chapterId)}
              >原文目录</button>
              <button
                type="button"
                data-active={navigatorMode === "report"}
                disabled={!detail?.summaryResult}
                onClick={selectReport}
              >拆书报告</button>
            </div>

            {navigatorMode === "source" ? <>
              {navigatorChapter && <section className={styles.chapterNavigatorSummary} aria-label="当前章节快捷操作">
                <div className={styles.chapterNavigatorLabel}>当前章节</div>
                <strong>{formatBookAnalysisChapterLabel(navigatorChapter)}</strong>
                <span>{formatCharacterCount(navigatorChapter.characterCount)} · 原文导航</span>
                <div>
                  <button type="button" onClick={() => selectSourceChapter(navigatorChapter.chapterId)}>查看原文</button>
                </div>
              </section>}
              <nav className={styles.resultTree} aria-label="原文章节目录">
                <div className={styles.treeItems}>
                  {state.chapters.map((chapter) => <button type="button" aria-controls="analysis-preview" key={`source-${chapter.chapterId}`} className={styles.treeItem} data-active={previewSelection?.kind === "source" && previewSelection.chapterId === chapter.chapterId} onClick={() => selectSourceChapter(chapter.chapterId)}>
                    <span className={styles.treeDocumentIcon} aria-hidden="true" />
                    <span>{formatBookAnalysisChapterLabel(chapter)}</span>
                    <small className={styles.treeItemMeta}>{formatCharacterCount(chapter.characterCount)}</small>
                  </button>)}
                </div>
              </nav>
            </> : deepReport ? <>
              <nav className={styles.reportNavigation} aria-label="拆书报告导航">
                {DEEP_REPORT_SECTIONS.map((section) => <button
                  type="button"
                  key={section.id}
                  data-active={activeReportSection === section.id}
                  aria-current={activeReportSection === section.id ? "location" : undefined}
                  onClick={() => scrollToReportSection(section.id)}
                >
                  <span>{section.number}</span>
                  <strong>{section.title}</strong>
                </button>)}
              </nav>
              <div className={styles.reportNavigationProgress} aria-label={`报告阅读进度 ${activeReportProgress}%`}>
                <div><span>阅读进度</span><strong>{activeReportIndex + 1} / {DEEP_REPORT_SECTIONS.length}</strong></div>
                <div aria-hidden="true"><span style={{ width: `${activeReportProgress}%` }} /></div>
              </div>
            </> : <nav className={styles.resultTree} aria-label="旧版拆书成果导航">
              {detail?.summaryResult && <button type="button" aria-controls="analysis-preview" className={styles.treeItem} data-active={previewSelection?.kind === "summary"} onClick={selectReport}><span className={styles.treeSummaryIcon} aria-hidden="true" /><span>旧版全书总结</span></button>}
              <div className={styles.treeChapters}>
                {(detail?.chapterResults.length ?? 0) > 0 && <div className={styles.legacyResultLabel}>旧版逐章成果</div>}
                {detail?.chapterResults.map((file, index) => {
                  const chapter = state.chapters.find((item) => item.chapterId === file.chapterId);
                  const isSelectedChapter = previewSelection?.kind === "chapter" && previewSelection.chapterId === file.chapterId;
                  return <details key={file.chapterId ?? index} className={styles.treeChapter} open={isSelectedChapter || undefined}>
                    <summary><span className={styles.treeChevron} aria-hidden="true">›</span><span>{chapter ? formatBookAnalysisChapterLabel(chapter) : `第 ${index + 1} 章`}</span></summary>
                    <div className={styles.treeSectionItems}>
                      {CHAPTER_SECTIONS.filter((section) => chapterSectionHasContent(file.result, section.id)).map((section) => <button type="button" aria-controls="analysis-preview" key={section.id} className={styles.treeSubItem} data-active={isSelectedChapter && previewSelection.section === section.id} onClick={() => file.chapterId && setPreviewSelection({ kind: "chapter", chapterId: file.chapterId, section: section.id })}>{section.label}</button>)}
                    </div>
                  </details>;
                })}
                {!detail?.summaryResult && (detail?.chapterResults.length ?? 0) === 0 && <div className={styles.treeEmpty}>完成整本深度拆书后，这里会出现十段式学习报告。</div>}
              </div>
            </nav>}
          </aside>

          <main
            ref={previewSurfaceRef}
            className={styles.previewSurface}
            id="analysis-preview"
            tabIndex={-1}
            data-analysis-scroll-root
            onScroll={previewSelection?.kind === "summary" && deepReport ? handlePreviewScroll : undefined}
          >
            <article className={styles.previewDocument} data-report-kind={previewSelection?.kind === "summary" && deepReport ? "deep" : undefined}>
              {!(previewSelection?.kind === "summary" && deepReport) && <header className={styles.previewHeader}>
                <div className={styles.previewBreadcrumb}>{previewContext}</div>
                <h1>{previewTitle}</h1>
                <div className={styles.previewMeta}>
                  {selectedSourceChapter && <span>{formatCharacterCount(selectedSourceChapter.characterCount)}</span>}
                  {selectedAnalysisChapter && <span>{formatBookAnalysisChapterLabel(selectedAnalysisChapter)}</span>}
                  {previewSelection?.kind === "summary" && <span>{deepReport ? "一次通读完整原文生成" : "旧版逐章结果汇总"}</span>}
                  {selectedChapterResult?.usage && <span>{selectedChapterResult.usage.totalTokens?.toLocaleString("zh-CN") ?? "—"} tokens</span>}
                </div>
              </header>}
              <div className={styles.previewContent}>
                {previewSelection?.kind === "source" && (chapterSourceLoading ? <div className={styles.sourceLoading}>正在读取原文章节…</div> : <pre className={styles.sourceText}>{chapterSource ?? "选择左侧章节后查看原文。"}</pre>)}
                {previewSelection?.kind === "summary" && deepReport && <>
                  <DeepBookAnalysisReport report={deepReport} />
                  <nav className={styles.reportPager} aria-label="拆书报告翻页">
                    <button type="button" disabled={activeReportIndex === 0} onClick={() => scrollToReportSection(DEEP_REPORT_SECTIONS[activeReportIndex - 1]?.id ?? DEEP_REPORT_SECTIONS[0].id)}>
                      <span>上一节</span>
                      <strong>{DEEP_REPORT_SECTIONS[activeReportIndex - 1]?.title ?? "已经是开头"}</strong>
                    </button>
                    <span>{activeReportIndex + 1} / {DEEP_REPORT_SECTIONS.length}</span>
                    <button type="button" disabled={activeReportIndex === DEEP_REPORT_SECTIONS.length - 1} onClick={() => scrollToReportSection(DEEP_REPORT_SECTIONS[activeReportIndex + 1]?.id ?? DEEP_REPORT_SECTIONS.at(-1)!.id)}>
                      <span>下一节</span>
                      <strong>{DEEP_REPORT_SECTIONS[activeReportIndex + 1]?.title ?? "已经读完"}</strong>
                    </button>
                  </nav>
                </>}
                {previewSelection?.kind === "summary" && detail?.summaryResult && !deepReport && <BookSummaryResult result={detail.summaryResult.result} />}
                {previewSelection?.kind === "chapter" && selectedChapterResult && <ChapterSectionContent result={selectedChapterResult.result} section={previewSelection.section} />}
                {!previewSelection && <div className={styles.previewEmpty}>从左侧目录选择正文或拆解成果。</div>}
              </div>
            </article>
          </main>
        </div>
      </>}
    </div>
  );
}
