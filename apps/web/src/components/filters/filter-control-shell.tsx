import type { ComponentProps } from "react";

import { cn } from "cn";

export function FilterControlShell({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-control-border bg-card text-xs",
        className,
      )}
      {...props}
    />
  );
}
