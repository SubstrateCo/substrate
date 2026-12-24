import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { Progress as ProgressPrimitive } from "radix-ui";

const indicatorVariants = cva(
  "size-full flex-1 transition-transform data-[state=indeterminate]:motion-safe:animate-pulse",
  {
    variants: {
      tone: {
        primary: "bg-primary",
        warning: "bg-warning",
        destructive: "bg-destructive",
      },
    },
  },
);

function Progress({
  value,
  tone = "primary",
  ...props
}: Omit<React.ComponentProps<typeof ProgressPrimitive.Root>, "className" | "style"> &
  VariantProps<typeof indicatorVariants>) {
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
        className={indicatorVariants({ tone })}
        style={{ transform: `translateX(-${100 - (value ?? 100)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
