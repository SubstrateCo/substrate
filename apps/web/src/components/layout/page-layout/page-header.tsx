import { useContext, type ComponentProps, type ReactNode } from "react";

import { MobileSectionActions } from "@/components/layout/navigation/mobile-section-nav";
import { usePageMobileSectionActions } from "@/components/layout/page-layout/page-layout-context";
import { MobileWorkspaceControls } from "@/components/layout/workspace/mobile-workspace-controls";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { cva } from "class-variance-authority";
import { ArrowLeft } from "lucide-react";
import { Slot } from "radix-ui";

const headerVariants = cva("flex shrink-0 justify-between", {
  variants: {
    variant: {
      page: "flex-wrap items-start gap-x-4 gap-y-2",
      pane: "h-12 items-center gap-2 px-4 max-md:h-auto max-md:min-h-12 max-md:py-2",
    },
    bordered: { true: "" },
    desktopOnly: { true: "max-md:hidden" },
  },
  compoundVariants: [{ variant: "pane", bordered: true, class: "border-b" }],
});

const contentVariants = cva("min-w-0", {
  variants: {
    variant: {
      // A short phone title keeps its actions beside it; a long one wraps them below.
      page: "flex-1 basis-60 space-y-1 max-sm:basis-auto",
      pane: "flex items-center gap-2",
    },
    leading: { true: "flex-1" },
  },
});

const headingVariants = cva("min-w-0", {
  variants: { variant: { page: "wrap-anywhere", pane: "" } },
});

const titleVariants = cva("min-w-0", {
  variants: {
    variant: { page: "", pane: "flex items-center gap-2 truncate" },
    icon: { true: "flex items-center gap-2" },
  },
});

const titleTextVariants = cva("", {
  variants: { variant: { page: "min-w-0", pane: "truncate max-md:block max-md:min-w-0" } },
});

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

export function ResponsivePageHeader(props: Omit<ComponentProps<typeof PageHeader>, "variant">) {
  const desktop = useMinWidth("md");
  return (
    <div className="shrink-0 md:p-6">
      <PageHeader {...props} variant={desktop ? "page" : "pane"} />
    </div>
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
  const search = useContext(MobileWorkspaceControls).search;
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
    <header data-slot="page-header" className={headerVariants({ variant, bordered, desktopOnly })}>
      {leading}
      <div className={contentVariants({ variant, leading: Boolean(leading) })}>
        <div className={headingVariants({ variant })}>
          <Heading level={1} variant={page ? "page" : "title"}>
            <span className={titleVariants({ variant, icon: Boolean(icon) })}>
              {icon}
              <span className={titleTextVariants({ variant })}>{title}</span>
            </span>
          </Heading>
        </div>
        {page && description && (
          <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
        )}
      </div>
      {(actions || (mobileSearch && search)) && (
        <div className={actionsVariants({ variant })}>
          {mobileSearch && search}
          {actions}
        </div>
      )}
    </header>
  );
}
