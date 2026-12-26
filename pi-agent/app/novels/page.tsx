import type { Metadata } from "next";
import { Suspense } from "react";

import { NovelProjectCenter } from "@/components/novel/NovelProjectCenter";
import { PageHydrationBoundary } from "@/components/ui/PageHydrationBoundary";

export const metadata: Metadata = {
  title: "AI 小说创作",
  description: "基于 Pi Agent Desktop 的小说智能体项目中心",
};

function NovelProjectCenterFallback() {
  return (
    <main
      className="flex h-screen items-center justify-center bg-bg text-[12px] text-text-muted"
      role="status"
      aria-live="polite"
    >
      正在打开小说工作区…
    </main>
  );
}

export default function NovelsPage() {
  return (
    <Suspense fallback={<NovelProjectCenterFallback />}>
      <PageHydrationBoundary><NovelProjectCenter /></PageHydrationBoundary>
    </Suspense>
  );
}
