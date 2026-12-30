import type { ComponentProps } from "react";

import { pagePanelId, usePageLayout } from "./page-layout-context";
import { ResizablePanel } from "@/components/ui/resizable";
import { cva } from "class-variance-authority";

const minWidth = 320;

const contentVariants = cva("@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", {
  variants: {
    hasAside: { true: "lg:h-full", false: "md:h-full" },
    mobileView: { sidebar: "max-md:hidden", content: "" },
    root: { true: "lg:rounded-xl lg:border lg:bg-surface dark:lg:border-t-foreground/20" },
  },
});

export function PageContent({
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style">) {
  const layout = usePageLayout("PageContent");
  const covered = layout.hasAside && layout.asideCovers;
  return (
    <ResizablePanel
      id={pagePanelId(layout.id, "content")}
      elementRef={(element) => layout.registerPane("content", element)}
      minSize={minWidth}
    >
      <div
        {...props}
        data-slot="page-content"
        data-page-outlet={layout.depth === 0 ? "" : undefined}
        inert={covered || undefined}
        aria-hidden={covered || undefined}
        className={contentVariants({
          hasAside: layout.hasAside,
          mobileView: layout.mobileView,
          root: layout.depth === 0,
        })}
        style={undefined}
      >
        {children}
      </div>
    </ResizablePanel>
  );
}
