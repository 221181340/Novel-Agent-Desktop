"use client";

import { useEffect, useMemo, useState } from "react";

import { SUBMISSION_GUIDES, type SubmissionGuide, type SubmissionGuideTag } from "@/lib/novel/submission-guides";
import styles from "./NovelSubmissionGuideLibrary.module.css";

type GuideFilter = "all" | "favorite" | "long" | "short" | "community";

function Icon({ name }: { name: "book" | "search" | "external" | "bookmark" | "check" | "alert" | "arrow" }) {
  const common = {
    width: 17,
    height: 17,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "book") return <svg {...common}><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v18H7.5A2.5 2.5 0 0 0 5 22.5Z" /><path d="M5 4.5v18M9 6h6M9 10h7" /></svg>;
  if (name === "search") return <svg {...common}><circle cx="10.8" cy="10.8" r="6.5" /><path d="m16 16 4.2 4.2" /></svg>;
  if (name === "external") return <svg {...common}><path d="M14 5h5v5M19 5l-8 8" /><path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;
  if (name === "bookmark") return <svg {...common}><path d="M6 4.5A2.5 2.5 0 0 1 8.5 2H18v19l-5-3-5 3V4.5Z" /></svg>;
  if (name === "check") return <svg {...common}><path d="m5 12 4 4L19 6" /></svg>;
  if (name === "alert") return <svg {...common}><path d="M12 4v8M12 16h.01" /><path d="M10.3 3.8 2.9 17a2 2 0 0 0 1.8 3h14.6a2 2 0 0 0 1.8-3L13.7 3.8a2 2 0 0 0-3.4 0Z" /></svg>;
  return <svg {...common}><path d="M5 12h13M13 6l6 6-6 6" /></svg>;
}

function tagLabel(tag: SubmissionGuideTag): string {
  return tag;
}

function guideMatchesFilter(guide: SubmissionGuide, filter: GuideFilter, favoriteIds: readonly string[]): boolean {
  if (filter === "favorite") return favoriteIds.includes(guide.id);
  if (filter === "long") return guide.tags.includes("长篇");
  if (filter === "short") return guide.tags.includes("短篇");
  if (filter === "community") return guide.tags.includes("社区");
  return true;
}

export function NovelSubmissionGuideLibrary() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<GuideFilter>("all");
  const [selectedId, setSelectedId] = useState(SUBMISSION_GUIDES[0]?.id ?? "");
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [favoritesHydrated, setFavoritesHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem("novel-submission-guide-favorites") ?? "[]") as unknown;
      if (Array.isArray(saved)) setFavoriteIds(saved.filter((id): id is string => typeof id === "string" && SUBMISSION_GUIDES.some((guide) => guide.id === id)));
    } catch {
      // A broken local preference should never block the guide library.
    }
    setFavoritesHydrated(true);
  }, []);

  useEffect(() => {
    if (favoritesHydrated) window.localStorage.setItem("novel-submission-guide-favorites", JSON.stringify(favoriteIds));
  }, [favoriteIds, favoritesHydrated]);

  const visibleGuides = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("zh-CN");
    return SUBMISSION_GUIDES.filter((guide) => guideMatchesFilter(guide, filter, favoriteIds)).filter((guide) => (
      !normalized || `${guide.name} ${guide.shortName} ${guide.summary} ${guide.tags.join(" ")}`.toLocaleLowerCase("zh-CN").includes(normalized)
    ));
  }, [favoriteIds, filter, query]);

  useEffect(() => {
    if (visibleGuides.length > 0 && !visibleGuides.some((guide) => guide.id === selectedId)) setSelectedId(visibleGuides[0].id);
  }, [selectedId, visibleGuides]);

  const selectedGuide = visibleGuides.find((guide) => guide.id === selectedId) ?? visibleGuides[0] ?? null;
  const toggleFavorite = (id: string) => setFavoriteIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.eyebrow}><span className={styles.heroMark}><Icon name="book" /></span> 写作辅助 · 平台导航</div>
          <h1>投稿攻略</h1>
          <p>把各平台的投稿入口、流程和公告放在同一张桌面上。先看清规则，再决定把作品交给谁。</p>
        </div>
        <div className={styles.heroStats}>
          <div><strong>{SUBMISSION_GUIDES.length}</strong><span>平台已整理</span></div>
          <div><strong>{favoriteIds.length}</strong><span>已收藏</span></div>
          <div><strong>09/01</strong><span>最近核验</span></div>
        </div>
      </header>

      <div className={styles.notice} role="note">
        <span className={styles.noticeIcon}><Icon name="alert" /></span>
        <span>这是面向作者的流程梳理与链接导航，不替代平台协议。签约、版权、收益和活动条件请以官方最新公告为准。</span>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.filterTabs} role="tablist" aria-label="筛选投稿平台">
          {([
            ["all", "全部平台"],
            ["favorite", "我的收藏"],
            ["long", "长篇连载"],
            ["short", "短篇故事"],
            ["community", "社区发布"],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? styles.filterTabActive : styles.filterTab} onClick={() => setFilter(value)}>
              {label}{value === "favorite" && <span>{favoriteIds.length}</span>}
            </button>
          ))}
        </div>
        <label className={styles.searchBox}>
          <Icon name="search" />
          <span className="sr-only">搜索平台或题材</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索平台、题材或流程" />
          {query && <button type="button" onClick={() => setQuery("")} aria-label="清空搜索">×</button>}
        </label>
      </div>

      <div className={styles.workspace}>
        <aside className={styles.platformRail} aria-label="投稿平台列表">
          <div className={styles.railHeading}><span>平台目录</span><small>{visibleGuides.length} 个</small></div>
          <div className={styles.platformList}>
            {visibleGuides.map((guide) => {
              const active = selectedGuide?.id === guide.id;
              const favorite = favoriteIds.includes(guide.id);
              return (
                <button key={guide.id} type="button" className={`${styles.platformItem} ${active ? styles.platformItemActive : ""}`} onClick={() => setSelectedId(guide.id)} aria-current={active ? "page" : undefined}>
                  <span className={`${styles.platformMark} ${styles[`accent_${guide.accent}`]}`}>{guide.mark}</span>
                  <span className={styles.platformCopy}><strong>{guide.name}</strong><small>{guide.tags.slice(0, 2).map(tagLabel).join(" · ")}</small></span>
                  {favorite && <span className={styles.favoriteDot} aria-label="已收藏"><Icon name="bookmark" /></span>}
                  <span className={styles.platformArrow}><Icon name="arrow" /></span>
                </button>
              );
            })}
          </div>
          {visibleGuides.length === 0 && <div className={styles.railEmpty}>没有符合条件的平台<br />换个关键词试试。</div>}
        </aside>

        {selectedGuide ? <GuideDetail guide={selectedGuide} favorite={favoriteIds.includes(selectedGuide.id)} onToggleFavorite={() => toggleFavorite(selectedGuide.id)} /> : <div className={styles.detailEmpty}><Icon name="book" /><strong>还没有收藏平台</strong><span>切换到“全部平台”，挑一个开始了解。</span></div>}
      </div>
    </div>
  );
}

function GuideDetail({ guide, favorite, onToggleFavorite }: { guide: SubmissionGuide; favorite: boolean; onToggleFavorite: () => void }) {
  return (
    <section className={styles.detail} aria-label={`${guide.name} 投稿攻略`}>
      <div className={styles.detailHeader}>
        <div className={styles.detailIdentity}>
          <span className={`${styles.detailMark} ${styles[`accent_${guide.accent}`]}`}>{guide.mark}</span>
          <div><div className={styles.detailKicker}>PLATFORM GUIDE</div><h2>{guide.name}</h2><p>{guide.summary}</p></div>
        </div>
        <button type="button" className={favorite ? styles.favoriteButtonActive : styles.favoriteButton} onClick={onToggleFavorite} aria-pressed={favorite}><Icon name="bookmark" />{favorite ? "已收藏" : "收藏平台"}</button>
      </div>

      <div className={styles.tagRow}>{guide.tags.map((tag) => <span key={tag} className={styles.tag}>{tagLabel(tag)}</span>)}<span className={styles.verified}>最后核验 {guide.lastVerifiedAt}</span></div>

      <section className={styles.callout}><div className={styles.calloutLabel}>适合什么作者</div><p>{guide.suitableFor}</p></section>

      <div className={styles.detailGrid}>
        <section className={styles.sectionCard}>
          <div className={styles.sectionHeading}><span className={styles.sectionIcon}><Icon name="check" /></span><div><h3>投稿前准备</h3><p>先把这些材料放在手边</p></div></div>
          <ul className={styles.checkList}>{guide.preparation.map((item) => <li key={item}><span><Icon name="check" /></span>{item}</li>)}</ul>
        </section>

        <section className={`${styles.sectionCard} ${styles.processCard}`}>
          <div className={styles.sectionHeading}><span className={styles.sectionIcon}><Icon name="arrow" /></span><div><h3>投稿流程</h3><p>从注册到发布的最短路径</p></div></div>
          <ol className={styles.steps}>{guide.steps.map((step, index) => <li key={step.title}><span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")}</span><div><strong>{step.title}</strong><p>{step.detail}</p></div></li>)}</ol>
        </section>
      </div>

      <section className={styles.pitfallCard}><div className={styles.pitfallTitle}><Icon name="alert" /><h3>投稿前再看一眼</h3></div><ul>{guide.pitfalls.map((item) => <li key={item}>{item}</li>)}</ul></section>

      <footer className={styles.linkFooter}>
        <div><strong>官方链接</strong><span>点击后将在浏览器中打开平台页面</span></div>
        <div className={styles.linkActions}>{guide.links.map((link) => <a key={`${link.kind}-${link.url}`} href={link.url} target="_blank" rel="noreferrer" className={link.kind === "submission" ? styles.primaryLink : styles.secondaryLink}>{link.label}<Icon name="external" /></a>)}</div>
      </footer>
    </section>
  );
}

