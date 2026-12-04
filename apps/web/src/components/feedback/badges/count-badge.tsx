import type { ReactNode } from "react";

import { emphasisVariants } from "@/components/layout/emphasis";
import { cn } from "cn";

export function CountBadge({
  className,
  children,
  ...props
}: {
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
  "aria-hidden"?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs leading-none text-primary-foreground tabular-nums",
        emphasisVariants({ reason: "unread" }),
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
