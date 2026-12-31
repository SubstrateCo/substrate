import { useState, type ComponentProps, type ReactNode } from "react";

import { pagePanelId, usePageLayout } from "./page-layout-context";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences } from "@/lib/device-preferences";
import { cva } from "class-variance-authority";
import { cn } from "cn";

const width = { default: 240, min: 180, max: 360 };

const sidebarVariants = cva(
  "flex h-full min-h-0 w-full min-w-0 flex-col bg-sidebar text-sidebar-foreground max-md:bg-surface lg:rounded-xl lg:border dark:lg:border-t-foreground/20",
  {
    variants: {
      mobileView: {
        split: "max-md:h-auto max-md:max-h-1/2 max-md:shrink-0 max-md:border-b",
        sidebar: "max-md:h-auto max-md:flex-1",
        content: "max-md:hidden",
      },
    },
  },
);

const contentVariants = cva("min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-3", {
  variants: {
    variant: { list: "space-y-5", empty: "grid items-center" },
    desktopOnly: { true: "max-md:hidden" },
  },
});

export function PageSidebar({
  mobileNavigation,
  minWidth = width.min,
  "aria-label": label,
  ...props
}: Omit<ComponentProps<"aside">, "className" | "style"> & {
  "aria-label": string;
  mobileNavigation?: ReactNode;
  minWidth?: number;
}) {
  const layout = usePageLayout("PageSidebar");
  const [saved] = useState(() =>
    preferences.paneWidth({ layoutId: layout.id, pane: "sidebar" }).read(),
  );
  const desktop = useMinWidth("md");
  const covered = layout.hasAside && layout.asideCovers;
  if (!desktop && mobileNavigation) return covered ? null : mobileNavigation;
  return (
    <>
      <ResizablePanel
        id={pagePanelId(layout.id, "sidebar")}
        elementRef={(element) => layout.registerPane("sidebar", element)}
        defaultSize={Math.max(saved ?? width.default, minWidth)}
        minSize={minWidth}
        maxSize={width.max}
        groupResizeBehavior="preserve-pixel-size"
      >
        <aside
          {...props}
          data-slot="page-sidebar"
          aria-label={label}
          inert={covered || undefined}
          aria-hidden={covered || undefined}
          className={cn(
            sidebarVariants({ mobileView: layout.mobileView ?? "split" }),
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- Sidebar selection uses its own shared theme token.
            "[--row-selected:var(--sidebar-row-selected)]",
          )}
          style={undefined}
        />
      </ResizablePanel>
      <ResizableHandle aria-label={`Resize ${label.toLowerCase()} sidebar`} visibleFrom="md" />
    </>
  );
}

export function PageSidebarHeader({
  title,
  actions,
  mobileSearch,
  desktopOnly,
  leading,
}: {
  title: ReactNode;
  actions?: ReactNode;
  mobileSearch?: boolean;
  desktopOnly?: boolean;
  leading?: ReactNode;
}) {
  return (
    <PageHeader
      variant="pane"
      bordered={false}
      title={title}
      actions={actions}
      mobileSearch={mobileSearch}
      leading={leading}
      desktopOnly={desktopOnly}
    />
  );
}

export function PageSidebarGroupTitle(props: Omit<ComponentProps<"h2">, "className" | "style">) {
  return (
    // oxlint-disable-next-line design/no-native-element -- Shared sidebar heading owns its row layout; Heading does not accept layout classes.
    <h2
      {...props}
      data-slot="page-sidebar-group-title"
      className="flex h-7 min-w-0 items-center gap-2 truncate px-2 text-xs font-medium text-muted-foreground"
      style={undefined}
    />
  );
}

export function PageSidebarContent({
  variant = "list",
  desktopOnly = false,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  variant?: "list" | "empty";
  desktopOnly?: boolean;
}) {
  return (
    <div
      {...props}
      data-slot="page-sidebar-content"
      className={contentVariants({ variant, desktopOnly })}
      style={undefined}
    />
  );
}
