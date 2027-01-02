import { useContext, type ReactNode } from "react";

import { MobileSectionActions } from "@/components/layout/navigation/mobile-section-nav";
import { usePageMobileSectionActions } from "@/components/layout/page-layout/page-layout-context";
import { MobileWorkspaceControls } from "@/components/layout/workspace/mobile-workspace-controls";
import { MobileRealtimeStatus } from "@/components/realtime/mobile-realtime-status";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { cva } from "class-variance-authority";
import { ArrowLeft } from "lucide-react";
import { Slot } from "radix-ui";

// Keep the desktop content height even so borders do not center controls on half pixels.
const headerVariants = cva(
  "flex h-12 shrink-0 items-center justify-between gap-2 px-4 in-data-[slot=page-sidebar]:shadow-sidebar-header max-md:h-auto max-md:min-h-12 max-md:py-2 md:box-content in-data-[slot=page-content]:md:bg-card",
  {
    variants: {
      bordered: { true: "border-b" },
      desktopOnly: { true: "max-md:hidden" },
    },
  },
);

const actionsVariants = cva("flex items-center", {
  variants: {
    variant: { page: "max-w-full min-w-0 flex-wrap gap-2", pane: "shrink-0 gap-0.5" },
  },
});

export function BackLink({ children }: { children: ReactNode }) {
  return (
    <span className="-ml-1.5 inline-flex shrink-0">
      <Button variant="link" size="sm" asChild>
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        <Slot.Slottable>{children}</Slot.Slottable>
      </Button>
    </span>
  );
}

export function PageHeader({
  title,
  description,
  icon,
  actions,
  mobileSearch,
  collapseToMobileNav = false,
  variant = "page",
  bordered = true,
  desktopOnly = false,
  leading,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  mobileSearch?: boolean;
  /** On narrow screens with a section nav bar, moves actions into the bar and keeps an sr-only h1. */
  collapseToMobileNav?: boolean;
  variant?: "page" | "pane";
  bordered?: boolean;
  desktopOnly?: boolean;
  leading?: ReactNode;
}) {
  const page = variant === "page";
  const desktop = useMinWidth("md");
  const hasSectionBar = usePageMobileSectionActions();
  const controls = useContext(MobileWorkspaceControls);
  const search = mobileSearch && controls.search;
  if (collapseToMobileNav && !desktop && hasSectionBar) {
    return (
      <>
        <div className="sr-only">
          <Heading level={1} variant="page">
            {title}
          </Heading>
        </div>
        {actions && <MobileSectionActions>{actions}</MobileSectionActions>}
      </>
    );
  }
  return (
    <>
      <header data-slot="page-header" className={headerVariants({ bordered, desktopOnly })}>
        {leading}
        <div className="min-w-0 flex-1 text-base font-semibold">
          <Heading level={1} variant="inherit">
            <span className="flex min-w-0 items-center gap-2">
              {icon && <span className="flex shrink-0 items-center">{icon}</span>}
              <span className="min-w-0 truncate">{title}</span>
            </span>
          </Heading>
        </div>
        {(actions || search || !desktop) && (
          <div className={actionsVariants({ variant })}>
            <MobileRealtimeStatus />
            {search}
            {actions}
          </div>
        )}
      </header>
      {page && description && (
        <div className="shrink-0 border-b px-4 py-2 text-sm wrap-anywhere text-muted-foreground">
          {description}
        </div>
      )}
    </>
  );
}
