import { useEffect, type RefObject } from "react";

import { usePageAsideCovers } from "@/components/layout/page-layout";

/** Moves focus to `ref` when the page aside starts to cover the main content. */
export function useFocusWhenCovered(ref: RefObject<HTMLElement | null>) {
  const covers = usePageAsideCovers();
  useEffect(() => {
    if (covers) ref.current?.focus();
  }, [covers, ref]);
}
