import { useContext, useRef, useState, type ReactNode } from "react";

import {
  PageLayoutContext,
  panelId,
  type PageLayoutContextValue,
  type PagePane,
} from "./page-layout-context";
import { ResizablePanelGroup } from "@/components/ui/resizable";
import { useMediaQuery } from "@/hooks/use-media-query";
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
  className,
  children,
}: {
  id: string;
  "aria-label": string;
  mobileView?: "sidebar" | "content";
  onMobileBack?: () => void;
  mobileNavigation?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const parent = useContext(PageLayoutContext);
  const [hasAside, setHasAside] = useState(false);
  const [mobileActions, setMobileActions] = useState<HTMLElement | null>(null);
  const wide = useMediaQuery("(min-width: 1024px)");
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
      const key = panelId(id, pane);
      if (key in layout)
        preferences
          .paneWidth({ layoutId: id, pane })
          .write(Math.round((layout[key] / 100) * available));
    }
  };
  return (
    <PageLayoutContext.Provider value={context}>
      <section
        data-slot="page-layout"
        data-mobile-navigation={mobileNavigation || undefined}
        aria-label={label}
        className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", className)}
      >
        <ResizablePanelGroup
          id={`page-layout-${id}`}
          orientation="horizontal"
          onLayoutChanged={saveWidths}
          className={cn(
            "min-h-0 min-w-0 flex-1",
            hasAside
              ? "max-lg:contents! max-lg:*:data-panel:*:contents! max-lg:*:data-panel:contents!"
              : "max-md:contents! max-md:*:data-panel:*:contents! max-md:*:data-panel:contents!",
          )}
        >
          {children}
        </ResizablePanelGroup>
      </section>
    </PageLayoutContext.Provider>
  );
}
