import type { ReactNode } from "react";

import { PageBody } from "@/components/layout/page-layout/page-body";
import { cva } from "class-variance-authority";

const gridVariants = cva("grid min-h-0 min-w-0 flex-1 gap-6", {
  variants: {
    layout: {
      single: "grid-rows-1",
      split: "grid-rows-2 @3xl/overview:grid-cols-3 @3xl/overview:grid-rows-1",
      asideFirst:
        "auto-rows-max grid-cols-1 content-start overflow-y-auto overscroll-contain @4xl/overview:auto-rows-auto @4xl/overview:grid-cols-5 @4xl/overview:grid-rows-1 @4xl/overview:overflow-hidden",
    },
  },
});

const mainVariants = cva("flex min-h-0 min-w-0 flex-col gap-4", {
  variants: {
    layout: {
      single: "",
      split: "@3xl/overview:col-span-2",
      asideFirst: "@4xl/overview:col-span-3",
    },
  },
});

const resultsVariants = cva("min-w-0", {
  variants: {
    asideFirst: {
      true: "@4xl/overview:min-h-0 @4xl/overview:flex-1 @4xl/overview:overflow-y-auto @4xl/overview:overscroll-contain",
      false: "min-h-0 flex-1 overflow-y-auto overscroll-contain",
    },
  },
});

const asideVariants = cva("flex min-h-0 min-w-0 flex-col", {
  variants: {
    asideFirst: {
      true: "order-first border-b pb-4 @4xl/overview:order-none @4xl/overview:col-span-2 @4xl/overview:border-b-0 @4xl/overview:border-l @4xl/overview:pb-0 @4xl/overview:pl-6",
      false:
        "border-t pt-4 @3xl/overview:border-t-0 @3xl/overview:border-l @3xl/overview:pt-0 @3xl/overview:pl-6",
    },
  },
});

/**
 * Responsive two-column overview page: a `PageBody` header above a primary column (toolbar,
 * scrollable results, optional pager footer) paired with an optional secondary rail that stacks on
 * narrow viewports and sits beside the feed on wide screens.
 */
export function SplitOverviewLayout({
  label,
  header,
  mainLabel,
  resultsLabel,
  toolbar,
  footer,
  aside,
  asideFirstOnMobile = false,
  children,
}: {
  label?: string;
  header: ReactNode;
  mainLabel?: string;
  resultsLabel: string;
  toolbar?: ReactNode;
  footer?: ReactNode;
  aside?: ReactNode;
  asideFirstOnMobile?: boolean;
  children: ReactNode;
}) {
  const Main = mainLabel ? "section" : "div";
  let layout: "single" | "split" | "asideFirst" = "single";
  if (aside) layout = asideFirstOnMobile ? "asideFirst" : "split";
  return (
    <section
      data-slot="split-overview-layout"
      aria-label={label}
      className="@container/overview flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody width="full" scroll="content" header={header}>
        <div className={gridVariants({ layout })}>
          <Main aria-label={mainLabel} className={mainVariants({ layout })}>
            {toolbar && <div className="shrink-0 space-y-4 border-b pb-4">{toolbar}</div>}
            <section
              aria-label={resultsLabel}
              tabIndex={0}
              className={resultsVariants({ asideFirst: asideFirstOnMobile })}
            >
              {children}
            </section>
            {footer && <div className="shrink-0 border-t pt-4">{footer}</div>}
          </Main>
          {aside && (
            <div className={asideVariants({ asideFirst: asideFirstOnMobile })}>{aside}</div>
          )}
        </div>
      </PageBody>
    </section>
  );
}
