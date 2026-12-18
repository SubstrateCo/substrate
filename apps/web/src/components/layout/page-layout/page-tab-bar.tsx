import type { ReactNode } from "react";

import { cva } from "class-variance-authority";

const barVariants = cva("shrink-0 overflow-x-auto border-b", {
  variants: {
    variant: {
      pane: "px-4",
      inline: "",
    },
  },
});

export function PageTabBar({
  variant = "pane",
  children,
}: {
  variant?: "pane" | "inline";
  children: ReactNode;
}) {
  return (
    <div data-slot="page-tab-bar" className={barVariants({ variant })}>
      <div className="grid h-10 w-max min-w-full items-center md:min-w-0">{children}</div>
    </div>
  );
}
