"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";

export const PageHydrationContext = createContext<((pathname: string) => () => void) | null>(null);

/** Must live inside the page's Suspense boundary, alongside its interactive tree. */
export function PageHydrationBoundary({ children }: { children: ReactNode }) {
  const registerPage = useContext(PageHydrationContext);
  const pathname = usePathname();
  useEffect(() => registerPage?.(pathname), [pathname, registerPage]);
  return children;
}
