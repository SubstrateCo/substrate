import type { ComponentProps } from "react";

import { cn } from "cn";
import { Slot } from "radix-ui";

export function FilterControlShell({
  asChild = false,
  className,
  ...props
}: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      className={cn(
        "flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-control-border bg-card text-xs",
        className,
      )}
      {...props}
    />
  );
}
