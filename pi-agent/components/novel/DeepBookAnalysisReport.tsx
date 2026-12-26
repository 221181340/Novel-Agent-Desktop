import type {
  DeepBookAnalysisCritiqueItem,
  DeepBookAnalysisReport as DeepBookAnalysisReportData,
} from "@/lib/novel/book-analysis-deep-contract";

import styles from "./DeepBookAnalysisReport.module.css";

export const DEEP_REPORT_SECTIONS = [
  { id: "report-01", number: "01", title: "一眼看懂这篇文" },
  { id: "report-02", number: "02", title: "导语与开头" },
  { id: "report-03", number: "03", title: "全文结构地图" },
  { id: "report-04", number: "04", title: "关键原文精读" },
  { id: "report-05", number: "05", title: "人物为什么成立" },
  { id: "report-06", number: "06", title: "冲突与情绪是怎么推起来的" },
  { id: "report-07", number: "07", title: "信息差与期待值" },
  { id: "report-08", number: "08", title: "前后呼应与隐藏设计" },
  { id: "report-09", number: "09", title: "这篇哪里写得不够好" },
  { id: "report-10", number: "10", title: "真正值得偷走的写法" },
] as const;

function Empty({ children = "原文中没有形成明确内容。" }: { children?: string }) {
  return <p className={styles.empty}>{children}</p>;
}

function Paragraphs({ items }: { items: string[] }) {
  if (!items.length) return <Empty />;
  return <div className={styles.paragraphs}>{items.map((item, index) => <p key={`${index}-${item}`}>{item}</p>)}</div>;
}

function Bullets({ items }: { items: string[] }) {
  if (!items.length) return <Empty />;
  return <ul className={styles.bullets}>{items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>;
}

function Tags({ items }: { items: string[] }) {
  if (!items.length) return <span className={styles.inlineEmpty}>原文中未形成明确项</span>;
  return <div className={styles.tags}>{items.map((item, index) => <span key={`${index}-${item}`}>{item}</span>)}</div>;
}

function Fact({ label, children }: { label: string; children: string }) {
  return <div className={styles.fact}><span>{label}</span><p>{children || "原文中未形成明确内容"}</p></div>;
}

function SectionHeading({ number, title, lead }: { number: string; title: string; lead?: string }) {
  return <header className={styles.sectionHeading}>
    <span>{number}</span>
    <div><h2>{title}</h2>{lead && <p>{lead}</p>}</div>
  </header>;
}

function CritiqueGroup({ title, items, tone }: {
  title: string;
  items: DeepBookAnalysisCritiqueItem[];
  tone: "clear" | "possible" | "improve";
}) {
  return <section className={styles.critiqueGroup} data-tone={tone}>
    <h3>{title}<span>{items.length}</span></h3>
    {items.length ? <div className={styles.cardStack}>{items.map((item, index) => <article className={styles.critiqueCard} key={`${index}-${item.issue}`}>
      <h4>{item.issue}</h4>
      <Fact label="原文依据">{item.evidence}</Fact>
      <Fact label="实际影响">{item.impact}</Fact>
      <Fact label="调整建议">{item.suggestion}</Fact>
    </article>)}</div> : <Empty>没有足够原文依据，不强行挑错。</Empty>}
  </section>;
}

export function DeepBookAnalysisReport({ report }: { report: DeepBookAnalysisReportData }) {
  const protagonist = report.characters.protagonist;

  return <div className={styles.report}>
    <header className={styles.reportIntro}>
      <span className={styles.kicker}>SHORT FICTION · DEEP READING</span>
      <h1>《{report.workTitle}》深度拆书</h1>
      <p>以下判断以当前提供原文为边界，章节只用于定位；真正的拆解单位是事件、选择、关系、信息与情绪变化。</p>
    </header>

    <section className={styles.reportSection} id="report-01" data-report-section>
      <SectionHeading number="01" title="一眼看懂这篇文" lead="先看作品真正卖什么，再进入局部技巧。" />
      <dl className={styles.overviewGrid}>
        <div><dt>题材 / 赛道</dt><dd><Tags items={report.overview.genres} /></dd></div>
        <div><dt>核心卖点</dt><dd><Tags items={report.overview.coreSellingPoints} /></dd></div>
        <div className={styles.wideFact}><dt>一句话故事</dt><dd>{report.overview.oneSentenceStory}</dd></div>
        <div className={styles.wideFact}><dt>核心阅读期待</dt><dd><Bullets items={report.overview.coreReadingExpectations} /></dd></div>
        <div className={styles.wideFact}><dt>当前分析范围</dt><dd>{report.overview.analysisScope}</dd></div>
      </dl>
      <div className={styles.subsection}><h3>这篇真正吸引人的东西</h3><Paragraphs items={report.overview.attractionAnalysis} /></div>
      {report.overview.themes.length > 0 && <div className={styles.subsection}><h3>从故事中长出来的主题</h3><Bullets items={report.overview.themes} /></div>}
    </section>

    <section className={styles.reportSection} id="report-02" data-report-section>
      <SectionHeading number="02" title="导语与开头" lead="重点看信息以什么顺序出现，以及它何时形成值得继续读的问题。" />
      <div className={styles.threeColumn}>
        <article className={styles.infoCard}><span>标题</span><h3>{report.opening.title.observation}</h3><p>{report.opening.title.evidence}</p></article>
        <article className={styles.infoCard}><span>导语</span><h3>{report.opening.prologue.exists ? "存在独立导语" : "本文没有独立导语"}</h3><Paragraphs items={report.opening.prologue.analysis} />
          {report.opening.prologue.hookQuote && <blockquote>{report.opening.prologue.hookQuote}</blockquote>}
          <Fact label="建立的期待">{report.opening.prologue.expectation}</Fact><Fact label="正文兑现">{report.opening.prologue.fulfillment}</Fact>
        </article>
        <article className={styles.infoCard}><span>正文开头</span><h3>{report.opening.bodyOpening.firstEffectiveQuestion || "开头尚未形成明确问题"}</h3><ol className={styles.sequence}>{report.opening.bodyOpening.informationSequence.map((item, index) => <li key={`${index}-${item}`}><span>{index + 1}</span>{item}</li>)}</ol><Paragraphs items={report.opening.bodyOpening.analysis} /></article>
      </div>
      <div className={styles.subsection}><h3>开头建立的阅读期待</h3><Bullets items={report.opening.establishedExpectations} /></div>
    </section>

    <section className={styles.reportSection} id="report-03" data-report-section>
      <SectionHeading number="03" title="全文结构地图" lead="不套固定结构，只追踪每次真正发生的变化。" />
      <div className={styles.eventChain}>{report.structureMap.eventChain.length ? report.structureMap.eventChain.map((item, index) => <span key={`${index}-${item}`}>{item}</span>) : <Empty />}</div>
      <div className={styles.cardStack}>{report.structureMap.events.map((event, index) => <article className={styles.eventCard} key={`${index}-${event.title}`}>
        <header><span>事件 {String(index + 1).padStart(2, "0")}</span><h3>{event.title}</h3><em>{event.progression}</em></header>
        <p className={styles.eventSummary}>{event.whatHappens}</p>
        <blockquote><strong>原文依据</strong>{event.sourceEvidence}</blockquote>
        <div className={styles.changeGrid}><Fact label="之前的状态">{event.beforeState}</Fact><Fact label="之后的变化">{event.afterChange}</Fact></div>
        <Fact label="为什么放在这里">{event.placementReason}</Fact>
        <Fact label={`${event.progression}，而非机械重复`}>{event.progressionReason}</Fact>
        <Tags items={event.functions} />
      </article>)}</div>
      {!report.structureMap.events.length && <Empty>原文中没有足够事件变化可组成结构地图。</Empty>}
      <div className={styles.summaryCallout}><strong>作者真正使用的结构</strong><p>{report.structureMap.overallPattern}</p><p>{report.structureMap.pacingAnalysis}</p></div>
    </section>

    <section className={styles.reportSection} id="report-04" data-report-section>
      <SectionHeading number="04" title="关键原文精读" lead="只精拆真正值得学习的位置，不逐句机械批注。" />
      <div className={styles.cardStack}>{report.closeReadings.map((reading, index) => <article className={styles.readingCard} key={`${index}-${reading.title}`}>
        <header><span>精读 {String(index + 1).padStart(2, "0")}</span><h3>{reading.title}</h3><small>{reading.location}</small></header>
        <blockquote className={styles.quote}>{reading.quote}</blockquote>
        <Fact label="这一处在写什么">{reading.surface}</Fact>
        <Fact label="这一处真正完成了什么">{reading.accomplishment}</Fact>
        <Fact label="为什么放在这里">{reading.placementReason}</Fact>
        <div className={styles.subBlock}><strong>前后关联</strong><Bullets items={reading.connections} /></div>
        <div className={styles.lesson}><strong>可以学什么</strong><p>{reading.lesson}</p></div>
        {reading.risks.length > 0 && <div className={styles.risks}><strong>问题 / 风险</strong><Bullets items={reading.risks} /></div>}
      </article>)}</div>
      {!report.closeReadings.length && <Empty>当前原文没有足够明确的关键片段可精拆。</Empty>}
    </section>

    <section className={styles.reportSection} id="report-05" data-report-section>
      <SectionHeading number="05" title="人物为什么成立" lead="不堆性格词，只看人物为什么这样做、又实际做了什么。" />
      <article className={styles.characterHero}>
        <header><span>主角</span><h3>{protagonist.name}</h3><p>{protagonist.arc}</p></header>
        <div className={styles.characterFacts}>
          <Fact label="核心欲望">{protagonist.coreDesire}</Fact><Fact label="阻力">{protagonist.resistance}</Fact>
          <Fact label="初始做事逻辑">{protagonist.initialLogic}</Fact><Fact label="人物变化">{protagonist.change}</Fact>
        </div>
        <div className={styles.subBlock}><strong>关键选择</strong><Bullets items={protagonist.keyChoices} /></div>
        <div className={styles.subBlock}><strong>原文依据</strong><Bullets items={protagonist.evidence} /></div>
        <p className={styles.boundary}>{protagonist.interpretationBoundary}</p>
      </article>
      <div className={styles.characterGrid}>{report.characters.supporting.map((character, index) => <article className={styles.supportingCard} key={`${index}-${character.name}`}>
        <header><h3>{character.name}</h3>{character.isToolCharacter && <span>工具化风险</span>}</header>
        <Fact label="故事功能">{character.storyFunction}</Fact><Fact label="可能动机">{character.motivation}</Fact>
        <div className={styles.subBlock}><strong>关键行动</strong><Bullets items={character.keyActions} /></div>
        <div className={styles.subBlock}><strong>原文依据</strong><Bullets items={character.evidence} /></div>
        <p className={styles.boundary}>{character.interpretationBoundary}</p>
      </article>)}</div>
      <div className={styles.evidenceBoundary}><strong>事实与解释的边界</strong><p>{report.characters.evidenceBoundary}</p></div>
    </section>

    <section className={styles.reportSection} id="report-06" data-report-section>
      <SectionHeading number="06" title="冲突与情绪是怎么推起来的" lead="事件 → 人物理解 → 情绪变化 → 产生行动" />
      <ol className={styles.emotionFlow}>{report.conflictEmotion.nodes.map((node, index) => <li key={`${index}-${node.event}`}>
        <span className={styles.nodeNumber}>{String(index + 1).padStart(2, "0")}</span>
        <div className={styles.emotionSteps}><Fact label="发生了什么">{node.event}</Fact><Fact label="人物怎么理解">{node.characterUnderstanding}</Fact><Fact label="因此产生什么感受">{node.feeling}</Fact><Fact label="推动了什么行动">{node.action}</Fact></div>
        <p className={styles.newChange}><strong>相比前面新增：</strong>{node.newComparedWithPrevious}</p>
      </li>)}</ol>
      {!report.conflictEmotion.nodes.length && <Empty>原文中没有形成清晰的情绪推进链。</Empty>}
      <div className={styles.summaryCallout}><strong>推进总结</strong><p>{report.conflictEmotion.summary}</p></div>
    </section>

    <section className={styles.reportSection} id="report-07" data-report-section>
      <SectionHeading number="07" title="信息差与期待值" lead="明确谁知道什么、读者在等什么答案，以及文本目前回答到哪里。" />
      <div className={styles.cardStack}>{report.informationGaps.map((gap, index) => <article className={styles.gapCard} key={`${index}-${gap.question}`}>
        <header><span>阅读问题 {String(index + 1).padStart(2, "0")}</span><em>{gap.status}</em></header>
        <h3>{gap.question}</h3>
        <div className={styles.knowledgeGrid}><Fact label="主角知道">{gap.protagonistKnows}</Fact><div className={styles.fact}><span>对手 / 配角知道</span><div><Bullets items={gap.othersKnow} /></div></div><Fact label="读者知道">{gap.readerKnows}</Fact></div>
        <Fact label="为什么让人继续读">{gap.appeal}</Fact>
      </article>)}</div>
      {!report.informationGaps.length && <Empty>当前文本没有形成可确认的重要信息差。</Empty>}
    </section>

    <section className={styles.reportSection} id="report-08" data-report-section>
      <SectionHeading number="08" title="前后呼应与隐藏设计" lead="区分伏笔、母题、关系习惯、对比支点与普通重复。" />
      <div className={styles.echoGrid}>{report.echoes.map((echo, index) => <article className={styles.echoCard} key={`${index}-${echo.element}`}>
        <header><span>{echo.category}</span><em>{echo.classification}</em></header><h3>{echo.element}</h3>
        <Fact label="第一次出现">{echo.firstAppearance}</Fact><Fact label="后续出现">{echo.laterAppearance}</Fact>
        <Fact label="意义怎样变化">{echo.meaningChange}</Fact><Fact label="是否完成回收">{echo.payoff}</Fact>
      </article>)}</div>
      {!report.echoes.length && <Empty>当前原文中没有足够证据支持明确的前后呼应。</Empty>}
    </section>

    <section className={styles.reportSection} id="report-09" data-report-section>
      <SectionHeading number="09" title="这篇哪里写得不够好" lead="只在原文证据足够时判断，不为显示专业而强行挑错。" />
      <div className={styles.critiqueGrid}>
        <CritiqueGroup title="明确问题" items={report.critique.clearProblems} tone="clear" />
        <CritiqueGroup title="疑似问题" items={report.critique.suspectedProblems} tone="possible" />
        <CritiqueGroup title="可以优化" items={report.critique.optimizations} tone="improve" />
      </div>
    </section>

    <section className={styles.reportSection} id="report-10" data-report-section>
      <SectionHeading number="10" title="真正值得偷走的写法" lead="迁移底层机制，不复制表面桥段。" />
      <div className={styles.cardStack}>{report.transferableMethods.map((method, index) => <article className={styles.methodCard} key={`${index}-${method.name}`}>
        <header><span>{String(index + 1).padStart(2, "0")}</span><h3>{method.name}</h3></header>
        <Fact label="原文是怎么做的">{method.sourceExecution}</Fact><Fact label="底层原理">{method.mechanism}</Fact><Fact label="为什么有效">{method.whyEffective}</Fact>
        <div className={styles.subBlock}><strong>适合场景</strong><Tags items={method.scenarios} /></div>
        <div className={styles.avoid}><strong>不要照抄</strong><p>{method.avoidCopying}</p></div>
      </article>)}</div>
      {!report.transferableMethods.length && <Empty>当前报告没有提炼出足够可靠的迁移方法。</Empty>}
      <div className={styles.bestLesson}><span>这篇最值得学的一件事</span><p>{report.bestLesson}</p></div>
    </section>
  </div>;
}
