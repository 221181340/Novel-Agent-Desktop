"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { NovelCommandPalette } from "./NovelCommandPalette";
import { InteractionHelp } from "./InteractionHelp";
import { FeedbackDialog } from "../FeedbackDialog";
import { PageHydrationContext } from "../ui/PageHydrationBoundary";

export function NovelUiProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [hydratedPage, setHydratedPage] = useState<{ pathname: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const registerPage = useCallback((pagePathname: string) => {
    const page = { pathname: pagePathname };
    setHydratedPage(page);
    // A late cleanup from the old route must not revoke the new page's readiness.
    return () => setHydratedPage(current => current === page ? null : current);
  }, []);
  const pageReady = hydratedPage?.pathname === pathname;
  useEffect(() => { const show = () => setHelp(true); window.addEventListener("novel-interaction-help", show); return () => window.removeEventListener("novel-interaction-help", show); }, []);
  useEffect(() => { const show = () => setFeedback(true); window.addEventListener("novel-feedback-open", show); return () => window.removeEventListener("novel-feedback-open", show); }, []);
  // A global overlay may receive a request while the page is still dehydrated.
  // Radix hideOthers() must not mutate that page's SSR attributes before commit.
  return <PageHydrationContext.Provider value={registerPage}>
    {children}
    <NovelCommandPalette pageReady={pageReady} />
    {pageReady && help && <InteractionHelp onClose={() => setHelp(false)} />}
    <FeedbackDialog open={pageReady && feedback} onClose={() => setFeedback(false)} />
  </PageHydrationContext.Provider>;
}
