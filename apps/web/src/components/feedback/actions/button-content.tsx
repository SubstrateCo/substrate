import type { ReactNode } from "react";

import { cn } from "cn";

/** Native button content that inherits the enclosing Button size gap. */
export function ButtonContent({
  orientation = "row",
  className,
  children,
}: {
  orientation?: "row" | "column";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap.
        "flex min-w-0 items-center gap-[inherit]",
        orientation === "column" ? "flex-col" : "w-full",
        className,
      )}
    >
      {children}
    </span>
  );
}
