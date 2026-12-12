import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";

import { PageLayoutContext } from "@/components/layout/page-layout/page-layout-context";

type View = "All" | "Unread" | "Recent";
type Position = { view: View; offsets: Partial<Record<View, number>> };

export function createChatPositions() {
  return new Map<string, Position>();
}

// The workspace owns the position so switching tabs can unmount the message list.
export const MobileChatPosition = createContext<ReturnType<typeof createChatPositions> | null>(
  null,
);

export function useMobileChatPosition(scope: string, active: boolean, loading: boolean) {
  const saved = useContext(MobileChatPosition);
  const visible = useContext(PageLayoutContext)?.mobileView !== "content";
  const [selection, select] = useState<{ scope: string; view: View } | null>(null);
  const view = selection?.scope === scope ? selection.view : (saved?.get(scope)?.view ?? "All");
  const setView = (view: View) => select({ scope, view });
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!active || !visible) return;
    if (!saved || !list) return;
    const offsets = saved.get(scope)?.offsets ?? {};
    saved.set(scope, { view, offsets });
    if (loading) return;
    let top = offsets[view] ?? 0;
    list.scrollTop = top;
    // A hidden sidebar reports zero when the user leaves Chat from an open conversation.
    const remember = () => {
      top = list.scrollTop;
    };
    list.addEventListener("scroll", remember, { passive: true });
    return () => {
      list.removeEventListener("scroll", remember);
      saved.set(scope, { view, offsets: { ...offsets, [view]: top } });
    };
  }, [active, loading, saved, scope, view, visible]);
  return { view, setView, ref };
}
