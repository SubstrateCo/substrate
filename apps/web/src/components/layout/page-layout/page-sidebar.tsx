import { useContext, useState, type ComponentProps, type ReactNode } from "react";

import { PageLayoutContext, pagePanelId, usePageLayout } from "./page-layout-context";
import { Tag } from "@/components/feedback/badges/tag";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { workspaceApps } from "@/components/workspace/apps/workspace-apps";
import { useMinWidth } from "@/hooks/media/use-min-width";
import { preferences } from "@/lib/device-preferences";
import { cva } from "class-variance-authority";

const width = { default: 240, min: 180, max: 360 };

const sidebarVariants = cva(
  "flex h-full min-h-0 w-full min-w-0 flex-col bg-sidebar text-sidebar-foreground",
  {
    variants: {
      mobileSurface: { sidebar: "", surface: "max-md:bg-surface" },
      mobileView: {
        split: "max-md:h-auto max-md:max-h-1/2 max-md:shrink-0 max-md:border-b",
        sidebar: "max-md:h-auto max-md:flex-1",
        content: "max-md:hidden",
      },
    },
  },
);

const contentVariants = cva("min-h-0 flex-1 overflow-y-auto px-2 pb-3", {
  variants: {
    variant: { list: "space-y-5", empty: "grid items-center" },
    desktopOnly: { true: "max-md:hidden" },
  },
});

export function PageSidebar({
  defaultWidth = width.default,
  mobileNavigation,
  mobileSurface = "sidebar",
  "aria-label": label,
  ...props
}: Omit<ComponentProps<"aside">, "className" | "style"> & {
  "aria-label": string;
  defaultWidth?: number;
  mobileNavigation?: ReactNode;
  mobileSurface?: "sidebar" | "surface";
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
        defaultSize={saved ?? defaultWidth}
        minSize={width.min}
        maxSize={width.max}
        groupResizeBehavior="preserve-pixel-size"
      >
        <aside
          {...props}
          data-slot="page-sidebar"
          aria-label={label}
          inert={covered || undefined}
          aria-hidden={covered || undefined}
          className={sidebarVariants({ mobileSurface, mobileView: layout.mobileView ?? "split" })}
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
  const layout = useContext(PageLayoutContext);
  const app = workspaceApps.find((app) => app.id === layout?.id);
  const experimental = app !== undefined && isExperimentalApp(app.id);
  return (
    <PageHeader
      variant="pane"
      bordered={false}
      title={
        experimental ? (
          <span className="inline-flex max-w-full items-center gap-2">
            <span className="truncate">{title}</span>
            <Tag size="sm" className="shrink-0">
              Experimental
            </Tag>
          </span>
        ) : (
          title
        )
      }
      actions={actions}
      mobileSearch={mobileSearch}
      leading={leading}
      desktopOnly={desktopOnly}
    />
  );
}

export function PageSidebarGroupTitle({
  as: Title = "h2",
  ...props
}: Omit<ComponentProps<"h2">, "className" | "style"> & { as?: "h2" | "h3" | "p" }) {
  return (
    <Title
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
