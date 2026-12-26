"use client";

import { useState } from "react";

import type { NovelStoryMode } from "@/lib/novel/project-types";
import { buildNovelCoreSettingPrompt, getNovelCoreSettingGroups } from "@/lib/novel/creation-guide";

import styles from "./NovelCreationGuide.module.css";

export function NovelCreationGuide({
  storyMode,
  onPrompt,
  onDismiss,
}: {
  storyMode: NovelStoryMode;
  onPrompt: (prompt: string) => void;
  onDismiss?: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    onDismiss?.();
  };

  const choosePrompt = (prompt: string) => {
    onPrompt(prompt);
    dismiss();
  };

  return (
    <section className={styles.guide} aria-label="新小说核心设定引导">
      <header className={styles.header}>
        <span className={styles.avatar} aria-hidden="true">AI</span>
        <div>
          <h2>{storyMode === "short" ? "短篇" : "长篇"}网络小说 · 创作核心设定</h2>
          <p>{storyMode === "short"
            ? "写下你确定的设定，其余交给 AI。平台可自行填写，留空则随机选择。发送后直接生成候选方向。"
            : "写下你确定的设定，其余交给 AI。平台可自行填写，留空则随机选择。先确认创作需求，再生成长篇方向。"}</p>
        </div>
      </header>

        <div className={styles.settings}>
          <p className={styles.sectionHint}>选一组开始，或填写全部 13 项；都可以留空。</p>
          <div className={styles.groupList} aria-label={`${storyMode === "short" ? "短篇" : "长篇"}创作设定分组`}>
            {getNovelCoreSettingGroups(storyMode).map((group) => (
              <button
                key={group.id}
                type="button"
                className={styles.groupButton}
                aria-label={`填写${group.title}`}
                onClick={() => choosePrompt(buildNovelCoreSettingPrompt(storyMode, group.id))}
              >
                <span className={styles.groupNumber} aria-hidden="true">{group.number}</span>
                <span className={styles.groupContent}>
                  <strong>{group.title}</strong>
                  <span className={styles.groupTopics}>
                    {group.topics.map((topic) => <span key={topic.title}>{topic.title}</span>)}
                  </span>
                </span>
                <span className={styles.arrow} aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        </div>

      <footer className={styles.footer}>
        <button
          type="button"
          className={styles.fullTemplate}
          onClick={() => choosePrompt(buildNovelCoreSettingPrompt(storyMode))}
        >
          填写全部设定
        </button>
        <button type="button" className={styles.dismiss} onClick={dismiss}>
          我想直接说
        </button>
      </footer>
    </section>
  );
}
