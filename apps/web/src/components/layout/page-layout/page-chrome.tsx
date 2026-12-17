import type { ReactNode } from "react";

import { pageSpacing } from "./page-spacing";
import { PageToolbar } from "@/components/layout/page-layout/page-body";
import { cva } from "class-variance-authority";

const headerVariants = cva("shrink-0", {
  variants: {
    variant: { page: pageSpacing.inset, pane: "" },
  },
});

const tabVariants = cva("shrink-0 overflow-x-auto border-b", {
  variants: {
    variant: { page: pageSpacing.inline, pane: "px-4" },
  },
});

const toolbarVariants = cva("shrink-0 border-b py-2", {
  variants: {
    variant: { page: pageSpacing.inline, pane: "px-4" },
  },
});

export function PageToolbarBand({
  variant = "pane",
  label,
  children,
}: {
  variant?: "page" | "pane";
  label?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="page-toolbar-band"
      role={label ? "toolbar" : undefined}
      aria-label={label}
      className={toolbarVariants({ variant })}
    >
      <PageToolbar>{children}</PageToolbar>
    </div>
  );
}

export function PageHeaderBand({
  variant = "page",
  children,
}: {
  variant?: "page" | "pane";
  children: ReactNode;
}) {
  return (
    <div data-slot="page-header-band" className={headerVariants({ variant })}>
      {children}
    </div>
  );
}

export function PageTabBar({
  variant = "pane",
  children,
}: {
  variant?: "page" | "pane";
  children: ReactNode;
}) {
  return (
    <div data-slot="page-tab-bar" className={tabVariants({ variant })}>
      <div className="grid h-10 w-max min-w-full items-center md:min-w-0">{children}</div>
    </div>
  );
}
