import { useEffect, type RefObject } from "react";

import { useAsideCovers } from "@/components/layout/page-layout";

/** Moves focus to `ref` when the page aside starts to cover the main content. */
export function useFocusWhenCovered(ref: RefObject<HTMLElement | null>) {
  const covers = useAsideCovers();
  useEffect(() => {
    if (covers) ref.current?.focus();
  }, [covers, ref]);
}
