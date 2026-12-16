import * as React from "react";

import { Progress as ProgressPrimitive } from "radix-ui";

function Progress({
  value,
  ...props
}: Omit<React.ComponentProps<typeof ProgressPrimitive.Root>, "className" | "style">) {
  return (
    <ProgressPrimitive.Root
      value={value}
      {...props}
      data-slot="progress"
      className="relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-muted"
      style={undefined}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="size-full flex-1 bg-primary transition-transform data-[state=indeterminate]:motion-safe:animate-pulse"
        style={{ transform: `translateX(-${100 - (value ?? 100)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
