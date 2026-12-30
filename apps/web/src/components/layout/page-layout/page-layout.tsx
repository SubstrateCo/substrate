import { useContext, useRef, useState, type ReactNode } from "react";

import {
  PageLayoutContext,
  pagePanelId,
  type PageLayoutContextValue,
  type PagePane,
} from "./page-layout-context";
import { ResizablePanelGroup } from "@/components/ui/resizable";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences } from "@/lib/device-preferences";
import { cn } from "cn";
import type { Layout, LayoutChangedMeta } from "react-resizable-panels";

const savedPanes: PagePane[] = ["sidebar", "aside"];

export function PageLayout({
  id,
  "aria-label": label,
  mobileView,
  onMobileBack,
  mobileNavigation = false,
  children,
}: {
  id: string;
  "aria-label": string;
  mobileView?: PageLayoutContextValue["mobileView"];
  onMobileBack?: () => void;
  mobileNavigation?: boolean;
  children: ReactNode;
}) {
  const parent = useContext(PageLayoutContext);
  const [hasAside, setHasAside] = useState(false);
  const [mobileActions, setMobileActions] = useState<HTMLElement | null>(null);
  const wide = useMinWidth("lg");
  const panes = useRef(new Map<PagePane, HTMLDivElement>());
  const registerPane = (pane: PagePane, element: HTMLDivElement | null) => {
    if (element) panes.current.set(pane, element);
    else panes.current.delete(pane);
  };
  const context: PageLayoutContextValue = {
    id,
    depth: parent ? parent.depth + 1 : 0,
    mobileView,
    // A nested layout, such as a pane with a thread aside, still returns to the outer list.
    onMobileBack: onMobileBack ?? parent?.onMobileBack,
    hasAside,
    asideCovers: !wide,
    setHasAside,
    registerPane,
    mobileActions,
    setMobileActions,
  };
  const saveWidths = (layout: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction) return;
    // Layout values are percentages of the combined panel widths, which a drag does not change.
    let available = 0;
    for (const element of panes.current.values()) available += element.offsetWidth;
    if (!available) return;
    for (const pane of savedPanes) {
      const key = pagePanelId(id, pane);
      const width = layout[key];
      if (width !== undefined)
        preferences.paneWidth({ layoutId: id, pane }).write(Math.round((width / 100) * available));
    }
  };
  return (
    <PageLayoutContext.Provider value={context}>
      <section
        data-slot="page-layout"
        data-page-root={!parent ? "" : undefined}
        data-mobile-navigation={mobileNavigation || undefined}
        aria-label={label}
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Scope the shared border token to the workspace, not dialogs and menus.
          !parent && "bg-surface [--border:var(--page-border)] md:bg-background lg:bg-rail lg:p-2",
          // Only the outer panels have their own borders and a gutter between them.
          !parent &&
            "lg:*:*:data-[slot=resizable-handle]:w-2 lg:*:*:data-[slot=resizable-handle]:bg-transparent lg:*:*:data-[slot=resizable-handle]:before:h-full lg:*:*:data-[slot=resizable-handle]:before:w-0.5 lg:*:*:data-[slot=resizable-handle]:hover:before:bg-ring lg:*:*:data-[slot=resizable-handle]:focus-visible:before:bg-ring lg:*:*:data-[slot=resizable-handle]:active:before:bg-ring",
        )}
      >
        <ResizablePanelGroup
          id={`page-layout-${id}`}
          orientation="horizontal"
          onLayoutChanged={saveWidths}
          flattenBelow={hasAside ? "lg" : "md"}
        >
          {children}
        </ResizablePanelGroup>
      </section>
    </PageLayoutContext.Provider>
  );
}
