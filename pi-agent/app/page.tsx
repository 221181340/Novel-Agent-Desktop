import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { PageHydrationBoundary } from "@/components/ui/PageHydrationBoundary";

export default function Home() {
  return (
    <Suspense>
      <PageHydrationBoundary><AppShell /></PageHydrationBoundary>
    </Suspense>
  );
}
