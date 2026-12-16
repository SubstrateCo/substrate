import { useContext, useState, type ComponentProps, type ReactNode } from "react";

import { PageLayoutContext, panelId, usePageLayout } from "./page-layout-context";
import { Tag } from "@/components/feedback/badges/tag";
import { PageHeader } from "@/components/layout/page-header";
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { workspaceApps } from "@/components/workspace/apps/workspace-apps";
import { useMediaQuery } from "@/hooks/use-media-query";
import { preferences } from "@/lib/device-preferences";
import { cn } from "cn";

const width = { default: 240, min: 180, max: 360 };

export function PageSidebar({
  className,
  defaultWidth = width.default,
  mobileNavigation,
  mobileSurface = "sidebar",
  "aria-label": label,
  ...props
}: ComponentProps<"aside"> & {
  "aria-label": string;
  defaultWidth?: number;
  mobileNavigation?: ReactNode;
  mobileSurface?: "sidebar" | "surface";
}) {
  const layout = usePageLayout("PageSidebar");
  const [saved] = useState(() =>
    preferences.paneWidth({ layoutId: layout.id, pane: "sidebar" }).read(),
  );
  const desktop = useMediaQuery("(min-width: 768px)");
  const covered = layout.hasAside && layout.asideCovers;
  if (!desktop && mobileNavigation) return covered ? null : mobileNavigation;
  return (
    <>
      <ResizablePanel
        id={panelId(layout.id, "sidebar")}
        elementRef={(element) => layout.registerPane("sidebar", element)}
        defaultSize={saved ?? defaultWidth}
        minSize={width.min}
        maxSize={width.max}
        groupResizeBehavior="preserve-pixel-size"
      >
        <aside
          data-slot="page-sidebar"
          aria-label={label}
          inert={covered || undefined}
          aria-hidden={covered || undefined}
          className={cn(
            "flex h-full min-h-0 w-full min-w-0 flex-col bg-sidebar text-sidebar-foreground",
            mobileSurface === "surface" && "max-md:bg-surface",
            layout.mobileView === undefined &&
              "max-md:h-auto max-md:max-h-1/2 max-md:shrink-0 max-md:border-b",
            layout.mobileView === "sidebar" && "max-md:h-auto max-md:flex-1",
            layout.mobileView === "content" && "max-md:hidden",
            className,
          )}
          {...props}
        />
      </ResizablePanel>
      <ResizableHandle
        aria-label={`Resize ${label.toLowerCase()} sidebar`}
        className="max-md:hidden"
      />
    </>
  );
}

export function PageSidebarHeader({
  title,
  actions,
  mobileSearch,
  className,
  leading,
}: {
  title: ReactNode;
  actions?: ReactNode;
  mobileSearch?: boolean;
  className?: string;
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
      className={className}
    />
  );
}

export function PageSidebarGroupTitle({
  as: Title = "h2",
  className,
  ...props
}: ComponentProps<"h2"> & { as?: "h2" | "h3" | "p" }) {
  return (
    <Title
      data-slot="page-sidebar-group-title"
      className={cn(
        "flex h-7 min-w-0 items-center gap-2 truncate px-2 text-xs font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function PageSidebarContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="page-sidebar-content"
      className={cn("min-h-0 flex-1 space-y-5 overflow-y-auto px-2 pb-3", className)}
      {...props}
    />
  );
}
