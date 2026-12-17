import type { ReactNode } from "react";

import { pageSpacing } from "./page-spacing";
import { cva } from "class-variance-authority";

const tabVariants = cva("shrink-0 overflow-x-auto border-b", {
  variants: {
    variant: { page: pageSpacing.inline, pane: "px-4" },
  },
});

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
